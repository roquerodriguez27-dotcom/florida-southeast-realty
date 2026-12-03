/** Fixed form identifiers keep visitor text out of analytics and routing decisions. */
export const PLANNING_FORM_NAMES = [
  "planning-seller-proceeds", "planning-seller-timing", "planning-seller-preparation",
  "planning-seller-offers", "planning-seller-report", "planning-buyer-checklist",
  "planning-buyer-relocation", "planning-buyer-tour", "planning-buyer-loans",
  "planning-owner-calendar", "planning-voice-question",
] as const;

export const FACEBOOK_RECRUITING_SOURCE = "agent-recruiting-facebook";

export function recruitingLeadSource(value: unknown): string {
  return value === FACEBOOK_RECRUITING_SOURCE ? FACEBOOK_RECRUITING_SOURCE : "join-page";
}

export function isPlanningForm(formName: string): boolean {
  return (PLANNING_FORM_NAMES as readonly string[]).includes(formName);
}

export function usesFlexibleContact(formName: string): boolean {
  return formName === "property-inquiry" || formName === "buyer-tools-review" || isPlanningForm(formName);
}

/** Split complete reports into existing per-field limits without dropping content. */
export function planReportFields(report: string): Record<string, string> {
  const fields: Record<string, string> = {};
  let part = 0;
  for (let index = 0; index < report.length;) {
    let end = Math.min(index + 4000, report.length);
    // Keep UTF-16 surrogate pairs intact for Postgres JSON and email delivery.
    if (end < report.length && /[\uD800-\uDBFF]/.test(report[end - 1])) end--;
    part++;
    fields[part === 1 ? "plan_summary" : `plan_summary_part_${part}`] = report.slice(index, end);
    index = end;
  }
  return fields;
}

export function contactValidationError(formName: string, fields: Record<string, string>): string | null {
  const email = fields.email?.trim() ?? "";
  const phone = fields.phone?.trim() ?? "";
  if ((fields.name?.trim().length ?? 0) > 120) return "Enter a name with no more than 120 characters.";
  if (usesFlexibleContact(formName) && !email && !phone) return "Enter an email address or phone number so Roque can follow up.";
  if (email && (email.length > 254 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email))) return "Enter a valid email address.";
  if (phone.length > 40) return "Enter a phone number with no more than 40 characters.";
  if (formName === "agent-recruiting") {
    if (!fields.name?.trim()) return "Enter your full name.";
    if (!email) return "Enter an email address for your confidential inquiry.";
    if (phone.replace(/\D/g, "").length < 7) return "Enter a phone number with at least 7 digits.";
    if (!["active-florida", "inactive-florida", "licensing", "out-of-state"].includes(fields.license_status)) return "Choose your Florida license status.";
    if (!["new", "1-2", "3-5", "6-10", "10-plus"].includes(fields.experience)) return "Choose your real estate experience.";
    if (!["", "0", "1-5", "6-12", "13-24", "25-plus"].includes(fields.recent_production ?? "")) return "Choose a supported production range.";
    if (!["", "email", "call"].includes(fields.preferred_contact ?? "")) return "Choose email or phone for your reply.";
    if (!["", "weekday-morning", "weekday-afternoon", "weekday-evening", "flexible"].includes(fields.interview_window ?? "")) return "Choose a supported conversation window.";
    if (!fields.goals?.trim()) return "Tell us what you are looking for in your next brokerage.";
  }
  if (formName === "agent-profile-inquiry") {
    if (!fields.name?.trim() || !email || !fields.message?.trim()) return "Enter your name, email and a short message.";
    if (!/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(fields.agent_slug ?? "") || fields.agent_slug.length > 80) return "Choose a published agent page before sending an inquiry.";
  }
  if (usesFlexibleContact(formName) && !email && phone.replace(/\D/g, "").length < 7) return "Enter a phone number with at least 7 digits, or use your email address.";
  if (isPlanningForm(formName)) {
    const preference = fields.preferred_contact ?? "";
    if (!["", "any", "email", "call", "text"].includes(preference)) return "Choose a supported reply method.";
    if (preference === "email" && !email) return "Add an email address for your preferred reply method.";
    if ((preference === "call" || preference === "text") && phone.replace(/\D/g, "").length < 7) return "Add a phone number for your preferred reply method.";
    if (!fields.plan_summary?.trim()) return "Add your plan or question before sending it.";
  }
  return null;
}
