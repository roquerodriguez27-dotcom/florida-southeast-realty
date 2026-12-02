"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import { requireCrmBroker } from "@/lib/crm/auth";
import { createSupabaseServerClient } from "@/lib/supabase/server";
import { AGENT_PROFILE_FIELDS, agentProfileSchema, type AgentProfile, type AgentProfileState } from "@/lib/agent-profile";

export async function saveAgentProfile(previousState: AgentProfileState, form: FormData): Promise<AgentProfileState> {
  await requireCrmBroker();
  const failure = (error: string): AgentProfileState => ({ saved: previousState.saved, error });
  if (!["publish", "draft"].includes(String(form.get("intent")))) return failure("Choose whether to save a draft or publish the page.");
  const raw = Object.fromEntries(AGENT_PROFILE_FIELDS.map((name) => [name, String(form.get(name) ?? "").trim()]));
  const result = agentProfileSchema.safeParse({ ...raw, published: form.get("intent") === "publish" });
  if (!result.success) return failure(result.error.issues[0]?.message ?? "Review the profile details.");
  const existingId = String(form.get("profile_id") ?? "");
  if (existingId && !z.uuid().safeParse(existingId).success) return failure("This profile could not be identified. Refresh and try again.");
  try {
  const supabase = await createSupabaseServerClient();
  const { data: member, error: memberError } = await supabase.from("crm_users").select("email,active").eq("email", result.data.agent_email).single();
  if (memberError || !member) return failure("Authorize this agent in Team access before creating a page.");
  if (result.data.published && !member.active) return failure("Reactivate this agent in Team access before publishing their page.");
  let previousSlug: string | undefined;
  if (existingId) {
    const { data: previous, error } = await supabase.from("agent_profiles").select("slug").eq("id", existingId).single();
    if (error || !previous) return failure("This profile is unavailable. Refresh and try again.");
    previousSlug = previous.slug;
  }
  const values = { ...result.data, updated_at: new Date().toISOString() };
  const mutation = existingId
    ? supabase.from("agent_profiles").update(values).eq("id", existingId)
    : supabase.from("agent_profiles").insert(values);
  const { data: saved, error } = await mutation.select("*").single();
  if (error || !saved) return failure(error?.code === "23505" ? "This page address or agent already has a profile. Edit the existing profile or choose a different address." : "The page could not be saved. Your entries are still here; please try again.");
  revalidatePath("/crm/agents");
  revalidatePath(`/agents/${values.slug}`);
  if (previousSlug && previousSlug !== values.slug) revalidatePath(`/agents/${previousSlug}`);
  return { saved: saved as AgentProfile, message: values.published ? "Agent page published. Use the page link below to review it." : "Draft saved. This page is not visible to the public." };
  } catch {
    return failure("The page could not be saved. Your entries are still here; please try again.");
  }
}
