"use client";

import { useActionState, useId, useState } from "react";
import Link from "next/link";
import { saveAgentProfile } from "./actions";
import { agentProfileValues, type AgentProfile, type AgentProfileField, type AgentProfileState } from "@/lib/agent-profile";

interface Props {
  profile?: AgentProfile;
  team: { email: string; display_name: string; active: boolean }[];
  onSaved?: (profile: AgentProfile) => void;
}

export default function ProfileEditor({ profile, team, onSaved }: Props) {
  const [values, setValues] = useState(() => agentProfileValues(profile));
  const [state, action, pending] = useActionState<AgentProfileState, FormData>(async (previous, form) => {
    const next = await saveAgentProfile(previous, form);
    if (next.saved && !next.error) onSaved?.(next.saved);
    return next;
  }, { saved: profile });
  const savedProfile = state.saved ?? profile;
  const change = (name: AgentProfileField, value: string) => setValues((previous) => ({ ...previous, [name]: value }));
  const id = useId();
  const fieldClass = "mt-1 block w-full rounded-sm border border-ink/20 bg-white px-3 py-2.5 text-base text-ink normal-case tracking-normal focus:border-tide";
  const textField = (name: AgentProfileField, label: string, maxLength: number, required = false, placeholder = "") => (
    <label key={name} className="text-sm font-medium text-ink/80" htmlFor={`${id}-${name}`}>{label}{required ? " *" : ""}
      <input id={`${id}-${name}`} name={name} required={required} maxLength={maxLength} value={values[name]} onChange={(event) => change(name, event.target.value)} placeholder={placeholder} className={fieldClass} type={name === "public_email" ? "email" : name === "public_phone" ? "tel" : "text"} />
    </label>
  );
  return (
    <form action={action} className="space-y-5 rounded-sm border border-ink/15 bg-white p-5 md:p-7">
      <input type="hidden" name="profile_id" value={savedProfile?.id ?? ""} />
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h3 className="font-display text-2xl text-tide">{savedProfile?.display_name ?? "New agent page"}</h3>
        {savedProfile && <span className="rounded-sm bg-keystone px-3 py-1 text-sm text-tide">{savedProfile.published ? "Published" : "Draft"}</span>}
      </div>
      <fieldset disabled={pending} className="space-y-5 disabled:opacity-75">
      <div className="grid gap-4 md:grid-cols-2">
        <label htmlFor={`${id}-agent`} className="text-sm font-medium text-ink/80">CRM team member *
          <select id={`${id}-agent`} name="agent_email" required value={values.agent_email} onChange={(event) => change("agent_email", event.target.value)} className={fieldClass}>
            <option value="" disabled>Select a team member</option>
            {team.map((member) => <option key={member.email} value={member.email}>{member.display_name} · {member.email}{member.active ? "" : " (inactive)"}</option>)}
          </select>
        </label>
        {textField("slug", "Page address after /agents/", 80, true, "first-last")}
        {textField("display_name", "Public name", 120, true)}
        {textField("professional_title", "Professional title", 80, true)}
        {textField("public_email", "Public contact email", 254, true)}
        {textField("public_phone", "Public phone", 40)}
        {textField("license_number", "Florida license number", 80)}
        {textField("service_areas", "Service areas", 300, false, "Boynton Beach, Lake Worth Beach")}
      </div>
      <label htmlFor={`${id}-bio`} className="block text-sm font-medium text-ink/80">Biography<textarea id={`${id}-bio`} name="biography" rows={5} maxLength={4000} value={values.biography} onChange={(event) => change("biography", event.target.value)} className={fieldClass} /></label>
      {textField("photo_url", "Photo URL or existing image path (optional)", 1500, false, "https://…")}
      <p className="text-sm leading-relaxed text-ink/65">Confirm the public contact details and license number before publishing. An unpublished page or a page for an inactive team member is unavailable to visitors. Changing the address also changes the link agents should share.</p>
      {state.error && <p role="alert" className="rounded-sm border border-hibiscus/30 bg-hibiscus/5 p-3 text-base text-hibiscus">{state.error}</p>}
      {state.message && <p role="status" className="rounded-sm border border-seagrass/30 bg-seagrass/10 p-3 text-base text-tide">{state.message}</p>}
      <div className="flex flex-wrap gap-3">
        <button type="submit" name="intent" value="publish" disabled={pending} className="rounded-sm bg-tide px-5 py-3 text-base font-medium text-white disabled:opacity-60">{pending ? "Saving…" : savedProfile?.published ? "Save published page" : "Publish page"}</button>
        <button type="submit" name="intent" value="draft" disabled={pending} className="rounded-sm border border-tide/30 px-5 py-3 text-base font-medium text-tide disabled:opacity-60">{savedProfile?.published ? "Unpublish and save" : "Save draft"}</button>
        {savedProfile?.published && <Link href={`/agents/${savedProfile.slug}`} target="_blank" className="px-2 py-3 text-base font-medium text-tide underline underline-offset-4">View agent page</Link>}
      </div>
      </fieldset>
    </form>
  );
}
