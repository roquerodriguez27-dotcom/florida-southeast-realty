import { z } from "zod";

export const AGENT_PROFILE_FORM = "agent-profile-inquiry";
export const agentSlugSchema = z.string().trim().min(3).max(80).regex(/^[a-z0-9]+(?:-[a-z0-9]+)*$/, "Use lowercase letters, numbers, and single hyphens in the page address.");

const photoSchema = z.string().trim().max(1500).refine((value) => {
  if (!value) return true;
  if (/^\/[a-zA-Z0-9][a-zA-Z0-9/_\-.]*$/.test(value)) return true;
  try {
    const url = new URL(value);
    return url.protocol === "https:" && !url.username && !url.password;
  } catch { return false; }
}, "Use an HTTPS photo URL or an existing website image path.");

export const agentProfileSchema = z.object({
  slug: agentSlugSchema,
  agent_email: z.email().max(254).transform((value) => value.toLowerCase()),
  display_name: z.string().trim().min(1, "Enter the agent's public name.").max(120),
  professional_title: z.string().trim().min(1).max(80),
  biography: z.string().trim().max(4000),
  service_areas: z.string().trim().max(300),
  public_email: z.email().max(254),
  public_phone: z.string().trim().max(40).refine((value) => !value || value.replace(/\D/g, "").length >= 7, "Enter a complete phone number or leave it blank."),
  license_number: z.string().trim().max(80),
  photo_url: photoSchema,
  published: z.boolean(),
}).refine((value) => !value.published || value.license_number.length > 0, { message: "Add the verified Florida license number before publishing.", path: ["license_number"] });

export type PublicAgentProfile = Omit<z.infer<typeof agentProfileSchema>, "agent_email" | "published">;
export type AgentProfile = z.infer<typeof agentProfileSchema> & { id: string; updated_at: string };
export type AgentProfileState = { error?: string; message?: string; saved?: AgentProfile };

export const AGENT_PROFILE_FIELDS = ["slug", "agent_email", "display_name", "professional_title", "biography", "service_areas", "public_email", "public_phone", "license_number", "photo_url"] as const;
export type AgentProfileField = (typeof AGENT_PROFILE_FIELDS)[number];

export function agentProfileValues(profile?: AgentProfile): Record<AgentProfileField, string> {
  return Object.fromEntries(AGENT_PROFILE_FIELDS.map((name) => [name, profile?.[name] ?? (name === "professional_title" ? "Real Estate Agent" : "")])) as Record<AgentProfileField, string>;
}

export function agentPhoneHref(phone: string) {
  return `tel:${phone.replace(/[^+\d]/g, "")}`;
}
