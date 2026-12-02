import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';

const { PGlite } = await import(process.env.FSR_PGLITE_MODULE || '@electric-sql/pglite');
const migrations = new URL('../supabase/migrations/', import.meta.url);

test('agent pages require broker approval and route inquiries without exposing private records', async (t) => {
  const db = new PGlite();
  const sql = async (query, args = []) => (await db.query(query, args)).rows;
  const broker = 'roque@floridasoutheastrealty.com';
  const agent = 'agent-one@fixture.localhost';
  const otherAgent = 'agent-two@fixture.localhost';
  const claims = (email) => JSON.stringify(email ? { email, sub: '00000000-0000-0000-0000-000000000001' } : {});
  async function as(role, email, work) {
    await db.exec('begin');
    try {
      await sql("select set_config('request.jwt.claims',$1,true)", [claims(email)]);
      await db.exec(`set local role ${role}`);
      const value = await work();
      await db.exec('commit');
      return value;
    } catch (error) { await db.exec('rollback'); throw error; }
  }
  const pub = (slug) => as('anon', null, async () => (await sql('select public.get_public_agent_profile($1) as profile', [slug]))[0].profile);
  const capture = (slug, email = 'customer@fixture.localhost', message = 'Please help with my move.', consent = true) => as('anon', null, async () => (await sql('select public.capture_agent_inquiry($1,$2,$3,$4,$5,$6) as stored', [slug, 'Fixture Client', email, '', message, consent]))[0].stored);
  const rejected = (fn, code) => assert.rejects(fn, (error) => { assert.equal(error.code, code); return true; });
  try {
    await db.exec(`
      create role anon; create role authenticated;
      create schema auth;
      grant usage on schema auth to anon, authenticated;
      create function auth.jwt() returns jsonb language sql stable as $$ select coalesce(nullif(current_setting('request.jwt.claims',true),''),'{}')::jsonb $$;
      create function auth.uid() returns uuid language sql stable as $$ select nullif(auth.jwt()->>'sub','')::uuid $$;
    `);
    for (const filename of [
      '20260816180000_create_crm_core.sql',
      '20260816193000_create_saved_search_alerts.sql',
      '20260821120000_finish_crm_security_and_followups.sql',
      '20260821123000_harden_crm_policy_grants.sql',
      '20260821210000_add_crm_team_access.sql',
      '20261202154550_add_agent_profile_pages.sql',
    ]) await db.exec(await readFile(new URL(filename, migrations), 'utf8'));
    await sql("insert into public.crm_users(email,display_name,role) values($1,'Fixture One','agent'),($2,'Fixture Two','agent')", [agent, otherAgent]);

    await t.test('only an active broker can create or publish agent pages', async () => {
      const insert = () => sql("insert into public.agent_profiles(agent_email,slug,display_name,public_email,license_number) values($1,'fixture-one','Fixture One','public-one@fixture.localhost','TEST-LICENSE')", [agent]);
      await rejected(() => as('anon', null, insert), '42501');
      await rejected(() => as('authenticated', agent, insert), '42501');
      await as('authenticated', broker, insert);
      assert.equal(await pub('fixture-one'), null);
      await rejected(() => capture('fixture-one'), '22023');
      await as('authenticated', broker, () => sql("update public.agent_profiles set published=true where slug='fixture-one'"));
      const publicData = await pub('fixture-one');
      assert.equal(publicData.display_name, 'Fixture One');
      assert.equal(publicData.public_email, 'public-one@fixture.localhost');
      assert.ok(!('agent_email' in publicData));
      assert.ok(!('id' in publicData));
      assert.ok(!('published' in publicData));
      const updated = await as('authenticated', agent, () => sql("update public.agent_profiles set public_email='changed@fixture.localhost' where slug='fixture-one' returning id"));
      assert.deepEqual(updated, []);
      await rejected(() => as('anon', null, () => sql('select agent_email from public.agent_profiles')), '42501');
    });

    await t.test('a public submission assigns the lead and its follow-up task to the published agent', async () => {
      assert.equal(await capture('fixture-one'), true);
      const [lead] = await sql("select * from public.crm_leads where form_name='agent-profile-inquiry'");
      assert.equal(lead.assigned_to, agent);
      assert.equal(lead.fields.agent_slug, 'fixture-one');
      assert.equal(lead.form_name, 'agent-profile-inquiry');
      const [task] = await sql('select assigned_to from public.crm_tasks where lead_id=$1', [lead.id]);
      assert.equal(task.assigned_to, agent);
      const own = await as('authenticated', agent, () => sql('select id from public.crm_leads'));
      const others = await as('authenticated', otherAgent, () => sql('select id from public.crm_leads'));
      assert.deepEqual(own.map((row) => row.id), [lead.id]);
      assert.deepEqual(others, []);
      await rejected(() => as('anon', null, () => sql('select id from public.crm_leads')), '42501');
      assert.equal(await capture('fixture-one'), true);
      assert.equal((await sql('select count(*)::int as count from public.crm_leads'))[0].count, 1);
    });

    await t.test('the same customer can contact another agent without reassigning an existing lead', async () => {
      await as('authenticated', broker, () => sql("insert into public.agent_profiles(agent_email,slug,display_name,public_email,license_number,published) values($1,'fixture-two','Fixture Two','public-two@fixture.localhost','TEST-LICENSE',true)", [otherAgent]));
      assert.equal(await capture('fixture-two'), true);
      const leads = await sql("select assigned_to from public.crm_leads where email='customer@fixture.localhost' order by id");
      assert.deepEqual(leads.map((row) => row.assigned_to), [agent, otherAgent]);
    });

    await t.test('unpublished, unknown, and inactive pages cannot receive new inquiries', async () => {
      assert.equal(await pub('missing-profile'), null);
      await rejected(() => capture('missing-profile'), '22023');
      await as('authenticated', broker, () => sql("update public.agent_profiles set published=false where slug='fixture-two'"));
      assert.equal(await pub('fixture-two'), null);
      await rejected(() => capture('fixture-two'), '22023');
      await sql('update public.crm_users set active=false where email=$1', [agent]);
      assert.equal(await pub('fixture-one'), null);
      await rejected(() => capture('fixture-one'), '22023');
      assert.deepEqual(await as('authenticated', agent, () => sql('select id from public.crm_leads')), []);
      await sql('update public.crm_users set active=true where email=$1', [agent]);
    });

    await t.test('invalid contact details and missing consent do not create records', async () => {
      const before = (await sql('select count(*)::int as count from public.crm_leads'))[0].count;
      await rejected(() => capture('fixture-one', 'bad-email'), '22023');
      await rejected(() => capture('fixture-one', 'valid@fixture.localhost', '', true), '22023');
      await rejected(() => capture('fixture-one', 'valid@fixture.localhost', 'Help', false), '22023');
      assert.equal((await sql('select count(*)::int as count from public.crm_leads'))[0].count, before);
    });
  } finally { await db.close(); }
});
