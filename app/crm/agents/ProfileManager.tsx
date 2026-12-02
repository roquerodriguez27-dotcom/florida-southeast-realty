"use client";

import { useState } from "react";
import type { AgentProfile } from "@/lib/agent-profile";
import ProfileEditor from "./ProfileEditor";

interface Props {
  profiles: AgentProfile[];
  team: { email: string; display_name: string; active: boolean }[];
}

/** Keep one editor per persisted id while server revalidation refreshes the list. */
export default function ProfileManager({ profiles, team }: Props) {
  const [savedProfiles, setSavedProfiles] = useState<Record<string, AgentProfile>>({});
  const [creating, setCreating] = useState(profiles.length === 0);
  const [newEditorKey, setNewEditorKey] = useState(0);
  const merged = new Map(profiles.map((profile) => [profile.id, profile]));
  for (const profile of Object.values(savedProfiles)) {
    const remote = merged.get(profile.id);
    if (!remote || profile.updated_at >= remote.updated_at) merged.set(profile.id, profile);
  }
  const remember = (profile: AgentProfile) => setSavedProfiles((previous) => ({ ...previous, [profile.id]: profile }));
  return (
    <div className="space-y-7">
      {[...merged.values()].sort((a, b) => a.display_name.localeCompare(b.display_name)).map((profile) => <ProfileEditor key={profile.id} profile={profile} team={team} onSaved={remember} />)}
      {creating ? <>
        <ProfileEditor key={`new-${newEditorKey}`} team={team} onSaved={(profile) => {
          remember(profile);
          setCreating(false);
          setNewEditorKey((value) => value + 1);
        }} />
        {merged.size > 0 && <button type="button" onClick={() => setCreating(false)} className="text-base text-tide underline underline-offset-4">Cancel new page</button>}
      </> : <button type="button" onClick={() => setCreating(true)} className="rounded-sm border border-tide/30 bg-white px-5 py-3 text-base font-medium text-tide">Create another agent page</button>}
    </div>
  );
}
