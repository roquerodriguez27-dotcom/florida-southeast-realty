import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';

const { PGlite } = await import(process.env.FSR_PGLITE_MODULE || '@electric-sql/pglite');
const migrationRoot = new URL('../supabase/migrations/', import.meta.url);
const broker = 'roque@floridasoutheastrealty.com';
const agent = 'agent@recruiting-fixture.localhost';
const otherAgent = 'other@recruiting-fixture.localhost';

test('confidential recruiting capture and CRM row permissions', async (t) => {
  const db = new PGlite();
  const sql = async (query, params = []) => (await db.query(query, params)).rows;
  const denied = (work) => assert.rejects(work, (error) => {
    assert.equal(error.code, '42501', error.message);
    return true;
  });
  const as = async (role, email, work) => {
    assert.ok(['anon', 'authenticated'].includes(role));
    await db.exec('BEGIN');
    try {
      await sql("SELECT set_config('request.jwt.claims', $1, true)", [JSON.stringify(email ? {
        sub: email === broker ? '00000000-0000-0000-0000-000000000001' : '00000000-0000-0000-0000-000000000002',
        email,
      } : {})]);
      await db.exec(`SET LOCAL ROLE ${role}`);
      const result = await work();
      await db.exec('COMMIT');
      return result;
    } catch (error) {
      await db.exec('ROLLBACK');
      throw error;
    }
  };
  const owner = (work) => as('authenticated', broker, work);
  const team = (work) => as('authenticated', agent, work);
  const apply = async (filename) => db.exec(await readFile(new URL(filename, migrationRoot), 'utf8'));

  try {
    await db.exec(`
      CREATE ROLE anon; CREATE ROLE authenticated; CREATE ROLE service_role;
      CREATE SCHEMA auth; GRANT USAGE ON SCHEMA auth TO anon, authenticated;
      CREATE FUNCTION auth.jwt() RETURNS jsonb LANGUAGE sql STABLE AS $$
        SELECT coalesce(nullif(current_setting('request.jwt.claims',true),''),'{}')::jsonb
      $$;
      CREATE FUNCTION auth.uid() RETURNS uuid LANGUAGE sql STABLE AS $$ SELECT nullif(auth.jwt()->>'sub','')::uuid $$;
      CREATE SCHEMA vault;
      CREATE TABLE vault.secrets(id uuid PRIMARY KEY DEFAULT gen_random_uuid(), name text, secret text, created_at timestamptz DEFAULT now());
      CREATE VIEW vault.decrypted_secrets AS SELECT id,name,secret AS decrypted_secret,created_at FROM vault.secrets;
      CREATE FUNCTION vault.create_secret(new_secret text,new_name text,new_description text)
        RETURNS uuid LANGUAGE plpgsql AS $$ DECLARE result uuid; BEGIN
        INSERT INTO vault.secrets(name,secret) VALUES(new_name,new_secret) RETURNING id INTO result; RETURN result; END; $$;
      CREATE SCHEMA net;
      CREATE FUNCTION net.http_post(url text,body jsonb DEFAULT '{}',params jsonb DEFAULT '{}',
        headers jsonb DEFAULT '{}',timeout_milliseconds integer DEFAULT 1000)
        RETURNS bigint LANGUAGE plpgsql AS $$ BEGIN RAISE EXCEPTION 'Outbound calls are prohibited in recruiting tests'; END; $$;
    `);
    for (const filename of [
      '20260816180000_create_crm_core.sql',
      '20260816193000_create_saved_search_alerts.sql',
      '20260821120000_finish_crm_security_and_followups.sql',
      '20260821123000_harden_crm_policy_grants.sql',
      '20260821210000_add_crm_team_access.sql',
      '20261110044752_allow_phone_only_planning_requests.sql',
      '20261117034507_add_reviewed_initial_followups.sql',
    ]) await apply(filename);
    await sql(`INSERT INTO public.crm_users(email,display_name,role,active) VALUES
      ($1,'Fixture Agent','agent',true),($2,'Other Fixture Agent','agent',true)`, [agent, otherAgent]);

    // Represent a historically misassigned confidential inquiry and an ordinary
    // lead. The migration must protect existing data without rewriting it.
    const legacy = (await sql(`INSERT INTO public.crm_leads
      (full_name,email,form_name,assigned_to,consent,fields)
      VALUES('Legacy Applicant','legacy@recruiting-fixture.invalid','agent-recruiting',$1,true,
        '{"current_brokerage":"Confidential firm","contact_consent":"yes"}') RETURNING id`, [agent]))[0].id;
    const ordinary = (await sql(`INSERT INTO public.crm_leads
      (full_name,email,form_name,assigned_to) VALUES('Ordinary Buyer','buyer@recruiting-fixture.invalid','contact',$1)
      RETURNING id`, [agent]))[0].id;
    await sql("INSERT INTO public.crm_activities(lead_id,kind,body) VALUES($1,'note','Confidential career goals')", [legacy]);
    const legacyTask = (await sql('SELECT id FROM public.crm_tasks WHERE lead_id=$1', [legacy]))[0].id;
    const legacySearch = (await sql(`INSERT INTO public.saved_searches(lead_id,full_name,email,criteria)
      VALUES($1,'Legacy Applicant','legacy@recruiting-fixture.invalid','{"private_note":"confidential"}') RETURNING id`, [legacy]))[0].id;
    await apply('20261202154553_protect_confidential_recruiting.sql');

    await t.test('legacy recruiting rows and their children remain broker-only despite agent assignment', async () => {
      assert.equal((await sql('SELECT assigned_to FROM public.crm_leads WHERE id=$1', [legacy]))[0].assigned_to, agent,
        'do not rewrite historical records to obtain privacy');
      for (const table of ['crm_leads', 'crm_activities', 'crm_tasks', 'saved_searches']) {
        const column = table === 'crm_leads' ? 'id' : 'lead_id';
        assert.deepEqual(await team(() => sql(`SELECT * FROM public.${table} WHERE ${column}=$1`, [legacy])), [], table);
        assert.ok((await owner(() => sql(`SELECT * FROM public.${table} WHERE ${column}=$1`, [legacy]))).length > 0, table);
        await denied(() => as('anon', null, () => sql(`SELECT * FROM public.${table} WHERE ${column}=$1`, [legacy])));
      }
      assert.deepEqual(await team(() => sql('UPDATE public.crm_leads SET priority=$1 WHERE id=$2 RETURNING id', ['urgent', legacy])), []);
      assert.deepEqual(await team(() => sql('UPDATE public.crm_tasks SET completed_at=now() WHERE id=$1 RETURNING id', [legacyTask])), []);
      await denied(() => team(() => sql("INSERT INTO public.crm_activities(lead_id,kind,body) VALUES($1,'note','Unauthorized note')", [legacy])));
      await denied(() => team(() => sql("SELECT public.record_followup_outcome($1,'conversation','phone','Unauthorized outcome')", [legacy])));
    });

    await t.test('public capture preserves qualifications and schedules a private broker reminder without an email draft', async () => {
      const fields = {
        name: 'New Applicant', email: 'new@recruiting-fixture.invalid', phone: '5615550100',
        license_status: 'active-florida', experience: '3-5', recent_production: '6-12',
        current_brokerage: 'Keep this firm confidential', primary_market: 'Palm Beach County',
        goals: 'Please discuss the transaction fee privately.', preferred_contact: 'email',
        preferred_time: 'Afternoons Eastern', contact_consent: 'yes', source: 'agent-recruiting-facebook',
      };
      const capture = () => as('anon', null, () => sql(`SELECT public.capture_crm_lead($1,$2,$3,$4,$5,$6,$7::jsonb,$8) AS saved`, [
        fields.name, fields.email, fields.phone, 'agent-recruiting', null, fields.goals, JSON.stringify(fields), true,
      ]));
      assert.equal((await capture())[0].saved, true);
      assert.equal((await capture())[0].saved, true, 'duplicate retries are idempotent');
      const leads = await sql('SELECT * FROM public.crm_leads WHERE email=$1', [fields.email]);
      assert.equal(leads.length, 1);
      const lead = leads[0];
      assert.equal(lead.assigned_to, broker);
      assert.equal(lead.message, fields.goals);
      assert.equal(lead.fields.source, 'agent-recruiting-facebook');
      assert.deepEqual(lead.fields, fields);
      const tasks = await sql('SELECT * FROM public.crm_tasks WHERE lead_id=$1', [lead.id]);
      assert.equal(tasks.length, 1);
      assert.equal(tasks[0].assigned_to, broker);
      assert.equal(tasks[0].automation_key, 'lead_follow_up');
      assert.equal(new Date(tasks[0].due_at) - new Date(lead.created_at), 15 * 60 * 1000);
      assert.deepEqual(await sql('SELECT id FROM public.crm_followups WHERE lead_id=$1', [lead.id]), [],
        'recruiting is not enrolled into the consumer initial-reply worker');
      assert.deepEqual(await team(() => sql('SELECT * FROM public.crm_leads WHERE id=$1', [lead.id])), []);
      await owner(() => sql('UPDATE public.crm_leads SET assigned_to=$1,priority=$2 WHERE id=$3', [agent, 'high', lead.id]));
      assert.equal((await sql('SELECT assigned_to FROM public.crm_leads WHERE id=$1', [lead.id]))[0].assigned_to, broker);
      assert.equal((await sql('SELECT assigned_to FROM public.crm_tasks WHERE lead_id=$1', [lead.id]))[0].assigned_to, broker);
    });

    await t.test('classification and child-link edits cannot expose confidential history', async () => {
      await denied(() => owner(() => sql('UPDATE public.crm_leads SET form_name=$1 WHERE id=$2', ['contact', legacy])));
      await denied(() => owner(() => sql('UPDATE public.crm_tasks SET lead_id=null WHERE id=$1', [legacyTask])));
      await denied(() => owner(() => sql('UPDATE public.crm_tasks SET lead_id=$1 WHERE id=$2', [ordinary, legacyTask])));
      await denied(() => owner(() => sql('UPDATE public.saved_searches SET lead_id=$1 WHERE id=$2', [ordinary, legacySearch])));
      // The activity table is append-only for app roles, but a privileged repair
      // must not accidentally declassify its parent relationship either.
      await denied(() => sql('UPDATE public.crm_activities SET lead_id=$1 WHERE lead_id=$2', [ordinary, legacy]));
      await owner(() => sql('UPDATE public.crm_tasks SET assigned_to=$1,completed_at=now() WHERE id=$2', [agent, legacyTask]));
      assert.deepEqual(await team(() => sql('SELECT * FROM public.crm_tasks WHERE id=$1', [legacyTask])), [],
        'task assignment and completion do not bypass its parent privacy');
      assert.ok((await owner(() => sql('SELECT completed_at FROM public.crm_tasks WHERE id=$1', [legacyTask])))[0].completed_at);
      assert.equal((await owner(() => sql('UPDATE public.crm_leads SET priority=$1 WHERE id=$2 RETURNING priority', ['urgent', legacy])))[0].priority, 'urgent');
    });

    await t.test('ordinary agent CRM access and standalone task transitions keep working', async () => {
      assert.equal((await team(() => sql('SELECT id FROM public.crm_leads WHERE id=$1', [ordinary]))).length, 1);
      assert.deepEqual(await as('authenticated', otherAgent, () => sql('SELECT id FROM public.crm_leads WHERE id=$1', [ordinary])), []);
      await team(() => sql('UPDATE public.crm_leads SET priority=$1 WHERE id=$2', ['high', ordinary]));
      await team(() => sql("INSERT INTO public.crm_activities(lead_id,kind,body,created_by) VALUES($1,'note','Buyer conversation',$2)", [ordinary, agent]));
      assert.equal((await team(() => sql("SELECT public.record_followup_outcome($1,'attempted','call','Ordinary contact attempt') AS outcome", [ordinary])))[0].outcome.ok, true);
      const task = (await team(() => sql(`INSERT INTO public.crm_tasks(lead_id,title,assigned_to)
        VALUES($1,'Ordinary follow-up',$2) RETURNING id`, [ordinary, agent])))[0].id;
      await team(() => sql('UPDATE public.crm_tasks SET lead_id=null WHERE id=$1', [task]));
      assert.equal((await team(() => sql('SELECT lead_id FROM public.crm_tasks WHERE id=$1', [task])))[0].lead_id, null);
      await denied(() => team(() => sql('UPDATE public.crm_tasks SET lead_id=$1 WHERE id=$2', [legacy, task])));
      await denied(() => team(() => sql('UPDATE public.crm_leads SET form_name=$1 WHERE id=$2', ['agent-recruiting', ordinary])));
      assert.equal((await sql('SELECT form_name FROM public.crm_leads WHERE id=$1', [ordinary]))[0].form_name, 'contact');
    });

    await t.test('a broker-classified recruiting inquiry immediately hides existing agent-visible history', async () => {
      await owner(() => sql('UPDATE public.crm_leads SET form_name=$1 WHERE id=$2', ['agent-recruiting', ordinary]));
      for (const table of ['crm_leads', 'crm_activities', 'crm_tasks']) {
        const column = table === 'crm_leads' ? 'id' : 'lead_id';
        assert.deepEqual(await team(() => sql(`SELECT * FROM public.${table} WHERE ${column}=$1`, [ordinary])), [], table);
      }
      assert.equal((await sql('SELECT assigned_to FROM public.crm_leads WHERE id=$1', [ordinary]))[0].assigned_to, broker);
      await denied(() => owner(() => sql('UPDATE public.crm_leads SET form_name=$1 WHERE id=$2', ['contact', ordinary])));
    });

    await t.test('consumer draft queues still work and require broker review before sending', async () => {
      const lead = (await sql(`INSERT INTO public.crm_leads(full_name,email,form_name,assigned_to,consent,fields)
        VALUES('Consumer Buyer','consumer@recruiting-fixture.localhost','contact',$1,true,'{"contact_consent":"yes"}') RETURNING id`, [agent]))[0].id;
      const jobs = await sql('SELECT id,state FROM public.crm_followups WHERE lead_id=$1', [lead]);
      assert.equal(jobs.length, 1);
      assert.equal(jobs[0].state, 'queued');
      await denied(() => team(() => sql('SELECT public.prepare_followup_send($1,0)', [jobs[0].id])));
      assert.equal((await owner(() => sql('SELECT public.prepare_followup_send($1,0) AS result', [jobs[0].id])))[0].result.ok, false,
        'a broker still cannot send an undrafted/unreviewed queue item');
    });
  } finally {
    await db.close();
  }
});
