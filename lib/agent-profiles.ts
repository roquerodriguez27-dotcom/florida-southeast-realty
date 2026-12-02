import "server-only";
import { cache } from "react";
import { createSupabasePublicClient } from "@/lib/supabase/public";
import { agentSlugSchema, type PublicAgentProfile } from "@/lib/agent-profile";

/** Render-scope deduplication only; public visibility is checked on every request. */
export const getPublicAgentProfile = cache(async (slug: string): Promise<PublicAgentProfile | null> => {
  if (!agentSlugSchema.safeParse(slug).success) return null;
  const supabase = createSupabasePublicClient();
  const { data, error } = await supabase.rpc("get_public_agent_profile", { p_slug: slug });
  if (error) throw new Error("The agent page could not be loaded.");
  return data as PublicAgentProfile | null;
});
