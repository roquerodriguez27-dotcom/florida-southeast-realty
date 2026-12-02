import type { Metadata } from "next";
import Image from "next/image";
import Link from "next/link";
import { notFound } from "next/navigation";
import LeadForm from "@/components/LeadForm";
import { AGENT_PROFILE_FORM, agentPhoneHref } from "@/lib/agent-profile";
import { getPublicAgentProfile } from "@/lib/agent-profiles";
import { SITE } from "@/lib/site-config";

export const dynamic = "force-dynamic";

type Props = { params: Promise<{ slug: string }> };

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const { slug } = await params;
  const agent = await getPublicAgentProfile(slug);
  if (!agent) return { title: "Agent page unavailable", robots: { index: false, follow: false } };
  return {
    title: `${agent.display_name} | ${SITE.shortName}`,
    description: `Connect with ${agent.display_name} at ${SITE.shortName}.${agent.service_areas ? ` Serving ${agent.service_areas}.` : ""}`,
    alternates: { canonical: `/agents/${agent.slug}` },
  };
}

export default async function AgentPage({ params }: Props) {
  const { slug } = await params;
  const agent = await getPublicAgentProfile(slug);
  if (!agent) notFound();
  return (
    <div className="pb-20">
      <section className="bg-tide pt-32 pb-16 md:pt-40 md:pb-24">
        <div className="container-fsre grid items-center gap-10 md:grid-cols-[minmax(0,1fr)_280px]">
          <div>
            <p className="font-mono text-sm uppercase tracking-[0.16em] text-brass">{SITE.name}</p>
            <h1 className="mt-5 font-display text-4xl text-sand md:text-6xl">{agent.display_name}</h1>
            <p className="mt-4 text-lg text-sand/85">{agent.professional_title}</p>
            {agent.service_areas && <p className="mt-2 max-w-xl text-base leading-relaxed text-sand/75">Serving {agent.service_areas}</p>}
            <div className="mt-8 flex flex-wrap gap-3">
              <a href="#contact-agent" className="rounded-sm bg-hibiscus px-6 py-3 text-base font-medium text-white hover:bg-hibiscus-dark">Contact {agent.display_name.split(" ")[0]}</a>
              <Link href="/properties" className="rounded-sm border border-sand/35 px-6 py-3 text-base font-medium text-sand hover:bg-white/10">Search FSR homes</Link>
            </div>
            <p className="mt-5 text-sm text-sand/65">Florida license: {agent.license_number}</p>
          </div>
          {agent.photo_url ? <Image src={agent.photo_url} alt={agent.display_name} width={560} height={700} unoptimized priority className="aspect-[4/5] w-full max-w-[280px] rounded-sm object-cover" /> : <div aria-hidden="true" className="hidden aspect-[4/5] items-center justify-center rounded-sm border border-sand/20 bg-white/5 font-display text-7xl text-brass md:flex">{agent.display_name.split(/\s+/).slice(0, 2).map((part) => part[0]).join("")}</div>}
        </div>
      </section>

      <section className="container-fsre grid gap-12 py-16 lg:grid-cols-[0.85fr_1.15fr]" id="contact-agent">
        <div>
          <p className="font-mono text-sm uppercase tracking-widest text-hibiscus">Your local connection</p>
          <h2 className="mt-3 font-display text-3xl text-tide">Let&apos;s talk about your next move.</h2>
          {agent.biography && <p className="mt-5 whitespace-pre-wrap text-base leading-relaxed text-ink/75">{agent.biography}</p>}
          <div className="mt-8 space-y-3 border-t border-ink/15 pt-6 text-base">
            {agent.public_phone && <p><a href={agentPhoneHref(agent.public_phone)} className="text-tide underline underline-offset-4">{agent.public_phone}</a></p>}
            <p><a href={`mailto:${agent.public_email}`} className="break-words text-tide underline underline-offset-4">{agent.public_email}</a></p>
            <p className="text-sm leading-relaxed text-ink/65">Messages sent using this form are assigned to {agent.display_name} in the FSR CRM. The brokerage also has access to inquiries for supervision and support.</p>
          </div>
          <div className="mt-8 rounded-sm border border-ink/10 bg-keystone p-5">
            <h3 className="font-display text-xl text-tide">Explore South Florida homes</h3>
            <p className="mt-2 text-base leading-relaxed text-ink/70">Use the brokerage&apos;s shared property search, then return here to ask {agent.display_name} about a home.</p>
            <Link href="/properties" className="mt-4 inline-block text-base font-medium text-tide underline underline-offset-4">Open FSR property search</Link>
          </div>
        </div>
        <LeadForm
          formName={AGENT_PROFILE_FORM}
          hiddenContext={{ source: "agent-profile", agent_slug: agent.slug }}
          submitLabel={`Send to ${agent.display_name.split(" ")[0]}`}
          successMessage={`Your inquiry is saved and assigned to ${agent.display_name}. You can also contact the agent directly using the details on this page.`}
          fields={[
            { name: "name", label: "Your name", type: "text", required: true },
            { name: "email", label: "Email", type: "email", required: true },
            { name: "phone", label: "Phone (optional)", type: "tel", colSpan: 2 },
            { name: "message", label: "How can I help?", type: "textarea", required: true, colSpan: 2, placeholder: "Share a property address, your plans, or a question." },
          ]}
        />
      </section>
    </div>
  );
}
