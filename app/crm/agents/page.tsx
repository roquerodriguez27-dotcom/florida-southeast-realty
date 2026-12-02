import Link from "next/link";
import { requireCrmBroker } from "@/lib/crm/auth";
import { createSupabaseServerClient } from "@/lib/supabase/server";
import type { AgentProfile } from "@/lib/agent-profile";
import ProfileManager from "./ProfileManager";

export const metadata = { title: "Agent websites | Broker CRM", robots: { index: false, follow: false } };
export const dynamic = "force-dynamic";

export default async function AgentProfilesPage() {
  await requireCrmBroker();
  const supabase = await createSupabaseServerClient();
  const [profilesResult, teamResult] = await Promise.all([
    supabase.from("agent_profiles").select("*").order("display_name"),
    supabase.from("crm_users").select("email,display_name,active").order("display_name"),
  ]);
  if (teamResult.error) throw new Error("The CRM team could not be loaded.");
  const team = teamResult.data ?? [];
  return (
    <div className="min-h-screen bg-keystone pt-28 pb-20">
      <div className="container-fsre max-w-5xl space-y-7">
        <Link href="/crm" className="text-base font-medium text-tide underline underline-offset-4">Back to CRM</Link>
        <div>
          <p className="font-mono text-sm uppercase tracking-widest text-hibiscus">Broker management</p>
          <h1 className="mt-3 font-display text-4xl text-tide">Agent websites</h1>
          <p className="mt-4 max-w-3xl text-base leading-relaxed text-ink/75">Give each authorized agent a personal FSR page. Inquiries from that page go to the agent&apos;s private CRM, with brokerage oversight. Property search uses FSR&apos;s shared website.</p>
        </div>
        {profilesResult.error ? <div role="alert" className="rounded-sm border border-hibiscus/25 bg-white p-6"><h2 className="font-display text-2xl text-tide">Agent page setup is unavailable.</h2><p className="mt-3 text-base text-ink/75">Please try again later. Existing team access and CRM records remain available in the CRM.</p></div> : <ProfileManager profiles={profilesResult.data as AgentProfile[]} team={team} />}
      </div>
    </div>
  );
}
