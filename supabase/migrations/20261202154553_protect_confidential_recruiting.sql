-- Recruiting inquiries contain confidential career and current-brokerage details.
-- Keep the existing CRM role and assignment policies, with a restrictive privacy
-- rule in addition to them. Assignment alone must never grant an agent access.

create function crm_private.recruiting_parent_visible(p_lead_id bigint)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select p_lead_id is null
    or coalesce((select form_name <> 'agent-recruiting'
      from public.crm_leads where id = p_lead_id), false)
    or (select crm_private.is_crm_broker());
$$;

revoke all on function crm_private.recruiting_parent_visible(bigint) from public, anon, authenticated;
grant execute on function crm_private.recruiting_parent_visible(bigint) to authenticated;

-- Existing SECURITY DEFINER outcome RPCs use this helper rather than table RLS.
-- Apply the same recruiting restriction without changing ordinary assignment or
-- the existing broker/agent role lookup functions. CREATE OR REPLACE retains ACLs.
create or replace function crm_private.can_access_crm_lead_id(requested_lead_id bigint)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1 from public.crm_leads
    where id = requested_lead_id
      and (select crm_private.can_access_crm_lead(assigned_to))
      and (form_name <> 'agent-recruiting' or (select crm_private.is_crm_broker()))
  );
$$;

create policy "recruiting leads stay with brokers"
on public.crm_leads as restrictive for all to authenticated
using (form_name <> 'agent-recruiting' or (select crm_private.is_crm_broker()))
with check (form_name <> 'agent-recruiting' or (select crm_private.is_crm_broker()));

create policy "recruiting activities stay with brokers"
on public.crm_activities as restrictive for all to authenticated
using ((select crm_private.recruiting_parent_visible(lead_id)))
with check ((select crm_private.recruiting_parent_visible(lead_id)));

create policy "recruiting tasks stay with brokers"
on public.crm_tasks as restrictive for all to authenticated
using ((select crm_private.recruiting_parent_visible(lead_id)))
with check ((select crm_private.recruiting_parent_visible(lead_id)));

create policy "recruiting saved searches stay with brokers"
on public.saved_searches as restrictive for all to authenticated
using ((select crm_private.recruiting_parent_visible(lead_id)))
with check ((select crm_private.recruiting_parent_visible(lead_id)));

-- Do not allow a form-type edit to remove confidentiality while retaining the
-- original fields and activity history. New inquiries and ordinary lead edits
-- keep their existing behavior. New recruiting submissions stay with Roque.
create function crm_private.protect_recruiting_lead()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if tg_op = 'UPDATE' and old.form_name = 'agent-recruiting'
    and new.form_name is distinct from old.form_name then
    raise exception 'Confidential recruiting inquiries cannot change form type.' using errcode = '42501';
  end if;
  if new.form_name = 'agent-recruiting' then
    new.assigned_to := 'roque@floridasoutheastrealty.com';
  end if;
  return new;
end;
$$;

revoke all on function crm_private.protect_recruiting_lead() from public, anon, authenticated;
create trigger protect_recruiting_lead
before insert or update on public.crm_leads
for each row execute function crm_private.protect_recruiting_lead();

-- A confidential task or activity must not become visible by moving it to a
-- different lead or detaching its parent. This also covers old completed tasks.
create function crm_private.protect_recruiting_parent()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if old.lead_id is distinct from new.lead_id
    and exists (select 1 from public.crm_leads
      where id = old.lead_id and form_name = 'agent-recruiting') then
    raise exception 'Confidential recruiting records cannot change their inquiry.' using errcode = '42501';
  end if;
  return new;
end;
$$;

revoke all on function crm_private.protect_recruiting_parent() from public, anon, authenticated;
create trigger protect_recruiting_task_parent
before update of lead_id on public.crm_tasks
for each row execute function crm_private.protect_recruiting_parent();
create trigger protect_recruiting_activity_parent
before update of lead_id on public.crm_activities
for each row execute function crm_private.protect_recruiting_parent();
create trigger protect_recruiting_search_parent
before update of lead_id on public.saved_searches
for each row execute function crm_private.protect_recruiting_parent();

comment on function crm_private.recruiting_parent_visible(bigint)
is 'Additional confidentiality restriction for related recruiting records; ordinary CRM assignment policies still apply.';
