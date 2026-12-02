-- Broker-approved agent pages. Private routing identities never appear in the
-- public profile response. No existing CRM inquiry capture or policy is changed.
create table public.agent_profiles (
  id uuid primary key default gen_random_uuid(),
  agent_email text not null unique references public.crm_users(email),
  slug text not null unique check (char_length(slug) between 3 and 80 and slug ~ '^[a-z0-9]+(-[a-z0-9]+)*$'),
  display_name text not null check (char_length(btrim(display_name)) between 1 and 120),
  professional_title text not null default 'Real Estate Agent' check (char_length(btrim(professional_title)) between 1 and 80),
  biography text not null default '' check (char_length(biography) <= 4000),
  service_areas text not null default '' check (char_length(service_areas) <= 300),
  public_email text not null check (char_length(public_email) <= 254 and public_email ~ '^[^[:space:]@]+@[^[:space:]@]+[.][^[:space:]@]+$'),
  public_phone text not null default '' check (char_length(public_phone) <= 40),
  license_number text not null default '' check (char_length(license_number) <= 80),
  photo_url text not null default '' check (char_length(photo_url) <= 1500 and (photo_url = '' or photo_url ~ '^https://' or photo_url ~ '^/[[:alnum:]][[:alnum:]/_.-]*$')),
  published boolean not null default false,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  check (not published or char_length(btrim(license_number)) > 0)
);

alter table public.agent_profiles enable row level security;
revoke all on public.agent_profiles from public, anon, authenticated;
grant select, insert, update on public.agent_profiles to authenticated;
create policy "brokers and owners read agent profiles" on public.agent_profiles
for select to authenticated using (
  (select auth.uid()) is not null and (
    (select crm_private.is_crm_broker())
    or (agent_email = lower(coalesce((select auth.jwt())->>'email', '')) and (select crm_private.current_crm_role()) = 'agent')
  )
);
create policy "brokers create agent profiles" on public.agent_profiles
for insert to authenticated with check ((select auth.uid()) is not null and (select crm_private.is_crm_broker()));
create policy "brokers update agent profiles" on public.agent_profiles
for update to authenticated
using ((select auth.uid()) is not null and (select crm_private.is_crm_broker()))
with check ((select auth.uid()) is not null and (select crm_private.is_crm_broker()));

-- Intentionally public read-only RPC: return a fixed whitelist of public fields,
-- never the CRM email, id, unpublished records, or team access information.
create function public.get_public_agent_profile(p_slug text)
returns jsonb language sql stable security definer set search_path = '' as $$
  select jsonb_build_object(
    'slug', p.slug,
    'display_name', p.display_name,
    'professional_title', p.professional_title,
    'biography', p.biography,
    'service_areas', p.service_areas,
    'public_email', p.public_email,
    'public_phone', p.public_phone,
    'license_number', p.license_number,
    'photo_url', p.photo_url
  )
  from public.agent_profiles p
  join public.crm_users u on u.email = p.agent_email and u.active = true
  where p.slug = p_slug and p.published = true
    and char_length(p_slug) between 3 and 80
    and p_slug ~ '^[a-z0-9]+(-[a-z0-9]+)*$';
$$;
revoke all on function public.get_public_agent_profile(text) from public, anon, authenticated;
grant execute on function public.get_public_agent_profile(text) to anon, authenticated;

-- Intentionally public write-only RPC. The caller supplies a published page
-- slug, never a role, CRM assignee, lead id, arbitrary fields, or form name.
-- Inserting a fresh inquiry avoids moving an established client between agents.
create function public.capture_agent_inquiry(
  p_slug text, p_full_name text, p_email text, p_phone text,
  p_message text, p_consent boolean
)
returns boolean language plpgsql security definer set search_path = '' as $$
declare
  clean_slug text := btrim(coalesce(p_slug, ''));
  clean_name text := btrim(coalesce(p_full_name, ''));
  clean_email text := lower(btrim(coalesce(p_email, '')));
  clean_phone text := nullif(btrim(coalesce(p_phone, '')), '');
  clean_message text := btrim(coalesce(p_message, ''));
  assigned_email text;
  public_name text;
  safe_fields jsonb;
begin
  if char_length(clean_slug) not between 3 and 80 or clean_slug !~ '^[a-z0-9]+(-[a-z0-9]+)*$'
    or char_length(clean_name) not between 1 and 120
    or char_length(clean_email) not between 3 and 254
    or clean_email !~ '^[^[:space:]@]+@[^[:space:]@]+[.][^[:space:]@]+$'
    or char_length(coalesce(clean_phone, '')) > 40
    or char_length(clean_message) not between 1 and 5000
    or not coalesce(p_consent, false) then
    raise exception 'Invalid agent inquiry.' using errcode = '22023';
  end if;

  -- Lock the approval/active rows through insertion. A concurrent unpublish or
  -- deactivation cannot race ahead of this authorization check.
  select p.agent_email, p.display_name into assigned_email, public_name
  from public.agent_profiles p
  join public.crm_users u on u.email = p.agent_email and u.active = true
  where p.slug = clean_slug and p.published = true
  for share of p, u;
  if assigned_email is null then
    raise exception 'This agent page is unavailable.' using errcode = '22023';
  end if;

  safe_fields := jsonb_build_object(
    'name', clean_name, 'email', clean_email, 'phone', coalesce(clean_phone, ''),
    'message', clean_message, 'agent_slug', clean_slug,
    'source', 'agent-profile', 'contact_consent', 'yes'
  );
  perform pg_advisory_xact_lock(hashtextextended('fsr-agent-inquiry:' || clean_slug || ':' || clean_email, 0));
  if exists (
    select 1 from public.crm_leads
    where form_name = 'agent-profile-inquiry'
      and assigned_to = assigned_email and email = clean_email
      and fields = safe_fields and created_at > now() - interval '2 minutes'
  ) then return true; end if;

  insert into public.crm_leads (
    full_name, email, phone, source, form_name, property_interest, message,
    consent, fields, assigned_to
  ) values (
    clean_name, clean_email, clean_phone, 'website', 'agent-profile-inquiry',
    'Inquiry for ' || public_name, clean_message, true, safe_fields, assigned_email
  );
  return true;
end;
$$;
revoke all on function public.capture_agent_inquiry(text,text,text,text,text,boolean) from public, anon, authenticated;
grant execute on function public.capture_agent_inquiry(text,text,text,text,text,boolean) to anon, authenticated;

comment on table public.agent_profiles is 'Broker-approved public agent page details and private CRM routing identity. Only explicit public RPC projections are available anonymously.';
comment on function public.capture_agent_inquiry(text,text,text,text,text,boolean) is 'Write-only agent inquiry capture; resolves active published page assignment internally and returns only success, never private CRM records.';
