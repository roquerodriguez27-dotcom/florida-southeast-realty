import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import vm from 'node:vm';
import ts from 'typescript';

const require = createRequire(import.meta.url);
const compile = (name) => ts.transpileModule(readFileSync(new URL(name, import.meta.url), 'utf8'), {
  compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, jsx: ts.JsxEmit.ReactJSX },
}).outputText;
function evaluate(name, imports = {}) {
  const loaded = { exports: {} };
  vm.runInNewContext(compile(name), {
    module: loaded, exports: loaded.exports, URL, Date, Map,
    require(name) { return Object.hasOwn(imports, name) ? imports[name] : require(name); },
  });
  return loaded.exports;
}
const schema = evaluate('../lib/agent-profile.ts');
const ID = '00000000-0000-4000-8000-000000000001';
const fixture = {
  id: ID, slug: 'fixture-agent', agent_email: 'agent@fixture.localhost',
  display_name: 'Fixture Agent', professional_title: 'Real Estate Agent',
  biography: 'Original biography.', service_areas: 'Boynton Beach',
  public_email: 'public@fixture.localhost', public_phone: '', license_number: 'TEST-123',
  photo_url: '', published: false, updated_at: '2026-12-02T16:00:00.000Z',
};
const team = [{ email: fixture.agent_email, display_name: fixture.display_name, active: true }];
function form(profile, intent = 'draft', id = '') {
  const data = new FormData();
  for (const key of schema.AGENT_PROFILE_FIELDS) data.set(key, profile[key] ?? '');
  data.set('profile_id', id); data.set('intent', intent);
  return data;
}

test('new profile saves a draft, then publishes and edits the same persisted row', async () => {
  const records = new Map(), mutations = [], paths = [];
  let failMutation = false;
  const action = evaluate('../app/crm/agents/actions.ts', {
    'next/cache': { revalidatePath: (path) => paths.push(path) },
    '@/lib/crm/auth': { requireCrmBroker: async () => ({ role: 'broker' }) },
    '@/lib/agent-profile': schema,
    '@/lib/supabase/server': { createSupabaseServerClient: async () => ({ from(table) {
      let kind = 'select', values, id;
      const builder = {
        select() { return builder; },
        eq(column, value) { if (column === 'id') id = value; return builder; },
        insert(next) { kind = 'insert'; values = next; return builder; },
        update(next) { kind = 'update'; values = next; return builder; },
        async single() {
          if (table === 'crm_users') return { data: team[0], error: null };
          if (kind === 'select') return { data: records.get(id) ?? null, error: null };
          mutations.push(kind);
          if (failMutation) return { data: null, error: { code: 'network' } };
          const key = kind === 'insert' ? ID : id;
          if (kind === 'insert' && records.has(key)) return { data: null, error: { code: '23505' } };
          const data = { ...values, id: key };
          records.set(key, data);
          return { data, error: null };
        },
      };
      return builder;
    } }) },
  }).saveAgentProfile;
  const draft = await action({}, form(fixture));
  assert.equal(draft.saved.id, ID);
  assert.equal(draft.saved.published, false);
  const published = await action(draft, form(fixture, 'publish', draft.saved.id));
  assert.equal(published.saved.id, ID);
  assert.equal(published.saved.published, true);
  const renamed = await action(published, form({ ...fixture, slug: 'updated-agent' }, 'publish', published.saved.id));
  assert.equal(renamed.saved.slug, 'updated-agent');
  assert.deepEqual(mutations, ['insert', 'update', 'update']);
  assert.equal(records.size, 1);
  assert.ok(paths.includes('/agents/fixture-agent'));
  assert.ok(paths.includes('/agents/updated-agent'));
  failMutation = true;
  const failure = await action(renamed, form({ ...fixture, slug: 'not-saved' }, 'draft', ID));
  assert.match(failure.error, /could not be saved/);
  assert.equal(failure.saved.id, ID);
  assert.equal(failure.saved.slug, 'updated-agent');
  assert.equal(failure.saved.published, true);
  const invalid = await action(failure, form({ ...fixture, license_number: '' }, 'publish', ID));
  assert.match(invalid.error, /license number/);
  assert.equal(invalid.saved.id, ID);
});

/** Exercise actual editor callbacks with persistent hook state between renders. */
function hookHarness() {
  const states = []; let cursor = 0;
  const hooks = {
    useId: () => 'editor-fixture',
    useState(initial) {
      const index = cursor++;
      if (!(index in states)) states[index] = typeof initial === 'function' ? initial() : initial;
      return [states[index], (value) => { states[index] = typeof value === 'function' ? value(states[index]) : value; }];
    },
    useActionState(action, initial) {
      const index = cursor++;
      if (!(index in states)) states[index] = initial;
      return [states[index], async (form) => { states[index] = await action(states[index], form); }, false];
    },
  };
  return { hooks, render(Component, props) { cursor = 0; return Component(props); } };
}
function nodes(root) {
  if (!root || typeof root !== 'object') return [];
  if (Array.isArray(root)) return root.flatMap(nodes);
  return [root, ...nodes(root.props?.children)];
}

test('editor preserves controlled entries through failed saves and uses saved identity and URL after success', async () => {
  const h = hookHarness();
  let succeed = false;
  const Link = () => null;
  const Component = evaluate('../app/crm/agents/ProfileEditor.tsx', {
    react: h.hooks, 'next/link': { default: Link }, '@/lib/agent-profile': schema,
    './actions': { saveAgentProfile: async (previous) => succeed
      ? { saved: { ...fixture, published: true }, message: 'Published.' }
      : { saved: previous.saved, error: 'Connection failed.' } },
  }).default;
  const props = { team };
  let tree = h.render(Component, props);
  for (const [name, value] of Object.entries({ display_name: 'Unsaved name', biography: 'Keep this exact biography.', slug: 'edited-address' })) {
    nodes(tree).find((node) => node.props?.name === name).props.onChange({ target: { value } });
    tree = h.render(Component, props);
  }
  await tree.props.action(form(fixture));
  tree = h.render(Component, props);
  assert.equal(nodes(tree).find((node) => node.props?.name === 'display_name').props.value, 'Unsaved name');
  assert.equal(nodes(tree).find((node) => node.props?.name === 'biography').props.value, 'Keep this exact biography.');
  assert.equal(nodes(tree).find((node) => node.props?.name === 'slug').props.value, 'edited-address');
  for (const node of nodes(tree).filter((node) => ['input', 'select', 'textarea'].includes(node.type))) {
    assert.ok(Object.hasOwn(node.props, 'value'), `${node.props.name} must stay controlled across automatic form resets`);
    assert.ok(!Object.hasOwn(node.props, 'defaultValue'));
  }
  succeed = true;
  await tree.props.action(form(fixture, 'publish'));
  tree = h.render(Component, props);
  assert.equal(nodes(tree).find((node) => node.props?.name === 'profile_id').props.value, ID);
  assert.equal(nodes(tree).find((node) => node.type === Link).props.href, '/agents/fixture-agent');
  // Unsaved address edits must never change the actual published-page link.
  nodes(tree).find((node) => node.props?.name === 'slug').props.onChange({ target: { value: 'not-published-yet' } });
  succeed = false;
  await tree.props.action(form(fixture));
  tree = h.render(Component, props);
  assert.equal(nodes(tree).find((node) => node.props?.name === 'slug').props.value, 'not-published-yet');
  assert.equal(nodes(tree).find((node) => node.props?.name === 'profile_id').props.value, ID);
  assert.equal(nodes(tree).find((node) => node.type === Link).props.href, '/agents/fixture-agent');
});

test('manager promotes a new draft into one stable existing editor across revalidation', () => {
  const h = hookHarness();
  const Editor = () => null;
  const Manager = evaluate('../app/crm/agents/ProfileManager.tsx', {
    react: h.hooks, './ProfileEditor': { default: Editor },
  }).default;
  let tree = h.render(Manager, { profiles: [], team });
  nodes(tree).find((node) => node.type === Editor).props.onSaved(fixture);
  tree = h.render(Manager, { profiles: [], team });
  let editors = nodes(tree).filter((node) => node.type === Editor);
  assert.equal(editors.length, 1);
  assert.equal(editors[0].props.profile.id, ID);
  assert.equal(editors[0].key, ID);
  tree = h.render(Manager, { profiles: [{ ...fixture }], team });
  editors = nodes(tree).filter((node) => node.type === Editor);
  assert.equal(editors.length, 1);
  assert.equal(editors[0].key, ID);
});
