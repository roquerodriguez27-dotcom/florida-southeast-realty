import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import vm from "node:vm";
import ts from "typescript";

const realRequire = createRequire(import.meta.url);
const compile = path => ts.transpileModule(readFileSync(new URL(path, import.meta.url), "utf8"), {
  compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
}).outputText;
const routeCode = compile("../app/api/lead/route.ts");
const notificationCode = compile("../lib/broker-notification.ts");
const plain = value => JSON.parse(JSON.stringify(value));

function loadModule(path, globals = {}) {
  const exported = { exports: {} };
  vm.runInNewContext(compile(path), {
    module: exported, exports: exported.exports, URL, TextEncoder,
    require(name) {
      if (name === "server-only") return {};
      throw new Error("Unexpected pure-module dependency: " + name);
    },
    ...globals,
  });
  return exported.exports;
}

const contact = loadModule("../lib/lead-contact.ts");
const requestParser = loadModule("../lib/api/request.ts");
const SITE = loadModule("../lib/site-config.ts").SITE;
const recruitingFields = {
  name: "Test Recruiting Applicant",
  email: "applicant@example.test",
  phone: "772-555-0123",
  license_status: "active-florida",
  experience: "3-5",
  goals: "Compare brokerage costs and discuss support.",
  contact_consent: "yes",
};

// Execute the production route, validation, origin checks and response serialization.
// Every DB call, notification and webhook is intercepted; this suite cannot send email.
function routeHarness({
  rpcResult = { data: true, error: null },
  rpcThrows = false,
  notification = { configured: true, delivered: true },
  webhookConfigured = true,
} = {}) {
  const rpcCalls = [], notifications = [], webhooks = [], order = [], errors = [];
  const exported = { exports: {} };
  vm.runInNewContext(routeCode, {
    module: exported, exports: exported.exports, AbortSignal,
    process: { env: { ...(webhookConfigured ? { LEAD_WEBHOOK_URL: "https://webhook.example.test/leads" } : {}) } },
    console: { error: (...args) => errors.push(args) },
    fetch: async (url, options) => {
      webhooks.push({ url, options });
      order.push("webhook");
      return { ok: true };
    },
    require(name) {
      if (name === "next/server" || name === "zod") return realRequire(name);
      if (name === "@/lib/api/request") return requestParser;
      if (name === "@/lib/lead-contact") return contact;
      if (name === "@/lib/supabase/public") return { createSupabasePublicClient: () => ({
        rpc: async (functionName, args) => {
          rpcCalls.push({ functionName, args: plain(args) });
          order.push("store");
          if (rpcThrows) throw new Error("Simulated unavailable CRM");
          return rpcResult;
        },
      }) };
      if (name === "@/lib/broker-notification") return { sendBrokerNotification: async payload => {
        notifications.push(plain(payload));
        order.push("notify-broker");
        return notification;
      } };
      throw new Error("Unexpected lead route dependency: " + name);
    },
  });
  return {
    rpcCalls, notifications, webhooks, order, errors,
    async submit(fields = {}, options = {}) {
      const body = {
        formName: options.formName ?? "agent-recruiting",
        fields: { ...recruitingFields, ...fields },
        ...(options.honeypot === undefined ? {} : { honeypot: options.honeypot }),
      };
      const request = new Request("https://brokerage.example.test/api/lead", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          host: "brokerage.example.test",
          origin: options.origin ?? "https://brokerage.example.test",
        },
        body: JSON.stringify(body),
      });
      const response = await exported.exports.POST(request);
      return { status: response.status, body: await response.json() };
    },
  };
}

test("recruiting requires name, email, phone, license, experience and goals at the server boundary", async () => {
  for (const field of ["name", "email", "phone", "license_status", "experience", "goals"]) {
    for (const missing of [undefined, "", "   "]) {
      const h = routeHarness();
      const result = await h.submit({ [field]: missing });
      assert.equal(result.status, 400, `${field}: ${String(missing)}`);
      assert.equal(result.body.delivered, false);
      assert.equal(h.rpcCalls.length, 0);
      assert.equal(h.notifications.length, 0);
      assert.equal(h.webhooks.length, 0);
    }
  }
});

test("malformed contact details and forged recruiting select options are rejected before storage", async () => {
  for (const fields of [
    { email: "invalid-address" }, { phone: "1234" }, { name: "N".repeat(121) },
    { license_status: "automatically-approved" }, { experience: "expert" },
    { recent_production: "unlimited" }, { preferred_contact: "text" },
    { interview_window: "now" },
  ]) {
    const h = routeHarness();
    const result = await h.submit(fields);
    assert.equal(result.status, 400, JSON.stringify(fields));
    assert.equal(h.rpcCalls.length, 0);
    assert.equal(h.notifications.length, 0);
    assert.equal(h.webhooks.length, 0);
  }
});

test("supported recruiting options and omitted optional preferences remain valid", () => {
  const choices = {
    license_status: ["active-florida", "inactive-florida", "licensing", "out-of-state"],
    experience: ["new", "1-2", "3-5", "6-10", "10-plus"],
    recent_production: [undefined, "", "0", "1-5", "6-12", "13-24", "25-plus"],
    preferred_contact: [undefined, "", "email", "call"],
    interview_window: [undefined, "", "weekday-morning", "weekday-afternoon", "weekday-evening", "flexible"],
  };
  for (const [field, values] of Object.entries(choices)) {
    for (const value of values) {
      assert.equal(contact.contactValidationError("agent-recruiting", { ...recruitingFields, [field]: value }), null, `${field}: ${value}`);
    }
  }
});

test("recruiting preferences are preserved and confidential notifications skip configured webhooks", async () => {
  const h = routeHarness();
  const fields = {
    name: "  Test Recruiting Applicant  ",
    preferred_contact: "email",
    interview_window: "weekday-evening",
    recent_production: "6-12",
    current_brokerage: "Private Current Brokerage",
    brokerOnly: "false",
  };
  const result = await h.submit(fields);
  assert.equal(result.status, 200);
  assert.equal(h.rpcCalls.length, 1);
  assert.equal(h.rpcCalls[0].functionName, "capture_crm_lead");
  const args = h.rpcCalls[0].args;
  assert.equal(args.p_form_name, "agent-recruiting");
  assert.equal(args.p_full_name, "Test Recruiting Applicant");
  assert.equal(args.p_message, recruitingFields.goals);
  assert.equal(args.p_consent, true);
  assert.equal(args.p_fields.preferred_contact, "email");
  assert.equal(args.p_fields.interview_window, "weekday-evening");
  assert.equal(args.p_fields.current_brokerage, fields.current_brokerage);
  assert.equal(h.notifications.length, 1);
  assert.equal(h.notifications[0].brokerOnly, true, "Only trusted server routing may choose confidential notification handling.");
  assert.equal(h.notifications[0].replyTo, recruitingFields.email);
  assert.equal(h.notifications[0].title, "Confidential agent recruiting inquiry");
  assert.equal(h.webhooks.length, 0, "Configured general lead integrations must not receive recruiting applications.");
  assert.deepEqual(h.order, ["store", "notify-broker"]);
  assert.deepEqual(result.body, {
    delivered: true, stored: true, destination: "crm",
    notificationConfigured: true, notificationDelivered: true, webhookDelivered: false,
  });
});

test("only the fixed Facebook recruiting source is accepted and remains private", async () => {
  for (const [source, expected] of [
    ["agent-recruiting-facebook", "agent-recruiting-facebook"],
    ["arbitrary campaign with applicant@example.test", "join-page"],
    [undefined, "join-page"],
  ]) {
    const h = routeHarness();
    assert.equal((await h.submit({ source })).status, 200);
    assert.equal(h.rpcCalls[0].args.p_fields.source, expected);
    assert.equal(h.notifications[0].fields.source, expected);
    assert.equal(h.notifications[0].brokerOnly, true);
    assert.equal(h.webhooks.length, 0);
  }
});

test("a failed, false or unavailable CRM save never reports delivery or sends notifications", async () => {
  for (const options of [
    { rpcResult: { data: false, error: null } },
    { rpcResult: { data: null, error: { message: "database failure" } } },
    { rpcThrows: true },
  ]) {
    const h = routeHarness(options);
    const result = await h.submit();
    assert.equal(result.status, 503);
    assert.deepEqual(result.body, { delivered: false, stored: false, reason: "crm_storage_error" });
    assert.equal(h.notifications.length, 0);
    assert.equal(h.webhooks.length, 0);
  }
});

test("a saved application reports unsuccessful or unconfigured email delivery honestly", async () => {
  for (const notification of [
    { configured: true, delivered: false },
    { configured: false, delivered: false },
  ]) {
    const h = routeHarness({ notification });
    const result = await h.submit();
    assert.equal(result.status, 200);
    assert.equal(result.body.stored, true);
    assert.equal(result.body.destination, "crm");
    assert.equal(result.body.notificationConfigured, notification.configured);
    assert.equal(result.body.notificationDelivered, false);
    assert.equal(result.body.webhookDelivered, false);
  }
});

test("consent, origin and honeypot checks stop side effects before lead capture", async () => {
  for (const fields of [{ contact_consent: undefined }, { contact_consent: "no" }]) {
    const h = routeHarness();
    assert.equal((await h.submit(fields)).status, 400);
    assert.equal(h.rpcCalls.length + h.notifications.length + h.webhooks.length, 0);
  }
  const crossOrigin = routeHarness();
  assert.equal((await crossOrigin.submit({}, { origin: "https://unrelated.example.test" })).status, 403);
  assert.equal(crossOrigin.rpcCalls.length + crossOrigin.notifications.length + crossOrigin.webhooks.length, 0);
  const bot = routeHarness();
  const result = await bot.submit({}, { honeypot: "spam" });
  assert.equal(result.body.reason, "spam");
  assert.equal(result.body.stored, false);
  assert.equal(bot.rpcCalls.length + bot.notifications.length + bot.webhooks.length, 0);
});

test("agent profile inquiries use only slug-based capture and never client-selected assignment IDs", async () => {
  const h = routeHarness();
  const result = await h.submit({
    name: "  Website Visitor  ", email: "  visitor@example.test  ", phone: " 772-555-0123 ",
    message: "  Please help with a home search.  ", agent_slug: "example-agent",
    assigned_to: "attacker-user-id", assigned_agent_id: "another-agent-id", p_slug: "another-agent",
  }, { formName: "agent-profile-inquiry" });
  assert.equal(result.status, 200);
  assert.equal(h.rpcCalls.length, 1);
  assert.equal(h.rpcCalls[0].functionName, "capture_agent_inquiry");
  assert.deepEqual(h.rpcCalls[0].args, {
    p_slug: "example-agent", p_full_name: "Website Visitor", p_email: "visitor@example.test",
    p_phone: "772-555-0123", p_message: "Please help with a home search.", p_consent: true,
  });
  assert.ok(h.rpcCalls.every(call => call.functionName !== "capture_crm_lead"));
});

test("profile inquiry rejects invalid slugs and incomplete messages before database access", async () => {
  for (const fields of [
    { agent_slug: undefined }, { agent_slug: "" }, { agent_slug: "../private" },
    { agent_slug: "Example-Agent" }, { agent_slug: "agent--name" }, { agent_slug: "a".repeat(81) },
    { name: " " }, { email: "" }, { message: " " },
  ]) {
    const h = routeHarness();
    const result = await h.submit({ agent_slug: "example-agent", message: "Please contact me.", ...fields }, { formName: "agent-profile-inquiry" });
    assert.equal(result.status, 400, JSON.stringify(fields));
    assert.equal(h.rpcCalls.length + h.notifications.length + h.webhooks.length, 0);
  }
});

test("a failed profile capture never falls back to unassigned generic lead capture", async () => {
  const h = routeHarness({ rpcResult: { data: false, error: null } });
  const result = await h.submit({ agent_slug: "unpublished-agent", message: "Please contact me." }, { formName: "agent-profile-inquiry" });
  assert.equal(result.status, 503);
  assert.equal(h.rpcCalls.length, 1);
  assert.equal(h.rpcCalls[0].functionName, "capture_agent_inquiry");
  assert.equal(h.notifications.length, 0);
  assert.equal(h.webhooks.length, 0);
});

function notificationHarness({ configured = true, responseOk = true, throws = false } = {}) {
  const requests = [], errors = [];
  const exported = { exports: {} };
  vm.runInNewContext(notificationCode, {
    module: exported, exports: exported.exports, URL, AbortSignal,
    process: { env: {
      ...(configured ? { RESEND_API_KEY: "mock-key-no-real-credential" } : {}),
      RESEND_TO_EMAIL: " shared@example.test, outside@example.test ",
    } },
    console: { error: (...args) => errors.push(args) },
    fetch: async (url, options) => {
      requests.push({ url, body: JSON.parse(options.body), headers: plain(options.headers) });
      if (throws) throw new Error("Simulated mail provider failure");
      return { ok: responseOk, status: responseOk ? 200 : 503 };
    },
    require(name) {
      if (name === "server-only") return {};
      if (name === "node:crypto") return realRequire(name);
      if (name === "@/lib/site-config") return { SITE };
      throw new Error("Unexpected notification dependency: " + name);
    },
  });
  return {
    requests, errors,
    send: (options = {}) => exported.exports.sendBrokerNotification({
      kind: "lead", title: "Confidential agent recruiting inquiry",
      fields: recruitingFields, replyTo: recruitingFields.email, brokerOnly: true, ...options,
    }),
  };
}

test("confidential notification delivers only to SITE.email despite a broad RESEND_TO_EMAIL", async () => {
  const h = notificationHarness();
  assert.deepEqual(plain(await h.send()), { configured: true, delivered: true });
  assert.equal(h.requests.length, 1);
  assert.equal(h.requests[0].url, "https://api.resend.com/emails");
  assert.deepEqual(h.requests[0].body.to, [SITE.email]);
  assert.equal(h.requests[0].body.reply_to, recruitingFields.email);
  assert.equal(h.requests[0].body.cc, undefined);
  assert.equal(h.requests[0].body.bcc, undefined);
});

test("ordinary broker notifications retain their configured recipient behavior", async () => {
  const h = notificationHarness();
  await h.send({ brokerOnly: false });
  assert.deepEqual(h.requests[0].body.to, ["shared@example.test", "outside@example.test"]);
});

test("notification reports missing configuration and provider failures without claiming delivery", async () => {
  const unconfigured = notificationHarness({ configured: false });
  assert.deepEqual(plain(await unconfigured.send()), { configured: false, delivered: false });
  assert.equal(unconfigured.requests.length, 0);
  for (const options of [{ responseOk: false }, { throws: true }]) {
    const h = notificationHarness(options);
    assert.deepEqual(plain(await h.send()), { configured: true, delivered: false });
    assert.equal(h.requests.length, 1);
  }
});
