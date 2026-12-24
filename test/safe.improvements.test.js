// Runs the real API over HTTP with fake databases and a fake push service.
const test = require("node:test");
const assert = require("node:assert/strict");
const { createFakeFirestore } = require("./helpers/fake.firestore");

const numbered = (count, build) =>
  Object.fromEntries(
    Array.from({ length: count }, (_, i) => [
      `d${String(i).padStart(3, "0")}`,
      build(i),
    ]),
  );
const time = (ms) => ({ toMillis: () => ms, valueOf: () => ms });

const main = createFakeFirestore({
  login_users: {
    919000000001: { role: "client", start_date: "2026-01-03", name: "A" },
    919000000002: { role: "client", start_date: "2026-01-10", name: "B" },
    919000000003: { role: "client", start_date: "2026-01-11", name: "C" },
    919000000004: { role: "client", start_date: "2026-01-20", name: "D" },
    919000000005: { role: "client", start_date: "2026-01-28", name: "E" },
    919000000006: { role: "client", name: "No start date" },
    919000000007: { role: "advocate", start_date: "2026-01-01" },
  },
  questions: numbered(80, (i) => ({ content: `q${i}`, timestamp: i, userId: "u1" })),
  "questions/d000/comments": numbered(80, (i) => ({ content: "c", timestamp: i })),
  "notifications/client/messages": numbered(80, (i) => ({
    n_title: `t${i}`,
    timestamp: i + 1,
    phone: "GLOBAL",
  })),
  "notification_history/919000000001/messages": numbered(80, (i) => ({
    n_title: `t${i}`,
    timestamp: i,
  })),
});
const lead = (extra) => ({ assigned_to: "Asha", ...extra });
const crm = createFakeFirestore({
  ama_leads: {
    asNumber: lead({ name: "Rahul Verma", mobile: 9876543210, synced_at: time(3) }),
    asText: lead({ name: "rahul sen", phone: "9876500000", synced_at: time(2) }),
    other: lead({ name: "Meera", number: 9123456789, synced_at: time(1) }),
  },
  billcutLeads: numbered(80, (i) => lead({ name: `Lead ${i}`, synced_date: time(i) })),
});
const team = createFakeFirestore({
  users: {
    t1: { role: "tech", sort: 1, name: "Tech One", salary: 1 },
    l2: { role: "lawyer", sort: 2, name: "Lawyer Two", image: "x", position: "p" },
    l1: { role: "lawyer", sort: 1, name: "Lawyer One" },
    z1: { role: "other", sort: 1, name: "Not listed" },
  },
});

const pushes = [];
function mock(path, exports) {
  const id = require.resolve(path);
  require.cache[id] = { id, filename: id, loaded: true, exports };
}
mock("../src/config/firebase", {
  db: main,
  bucket: {},
  admin: { messaging: () => ({ send: async (msg) => pushes.push(msg) }) },
});
let crmConnections = 0;
mock("../src/config/crmFirebase", {
  getCrmDb: () => {
    crmConnections += 1;
    return crm;
  },
});
mock("../src/config/amaFirebase", { getAmaDb: () => team });

const app = require("../index");
const crmConnectionsAtStart = crmConnections;

let server;
let base;
test.before(async () => {
  server = app.listen(0);
  await new Promise((resolve) => server.once("listening", resolve));
  base = `http://127.0.0.1:${server.address().port}/api`;
});
test.after(() => server.close());

async function call(method, path, body) {
  const response = await fetch(base + path, {
    method,
    headers: { "Content-Type": "application/json" },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  return {
    status: response.status,
    headers: response.headers,
    body: await response.json(),
  };
}

// Collects everything the server logs while `run` is working.
async function captureLogs(t, run) {
  const lines = [];
  const mocks = ["log", "warn", "error"].map((name) =>
    t.mock.method(console, name, (...args) =>
      lines.push(args.map((a) => (a instanceof Error ? a.stack : String(a))).join(" ")),
    ),
  );
  await run();
  mocks.forEach((m) => m.mock.restore());
  return lines.join("\n");
}

test("responses carry security headers and hide the server type", async () => {
  const { headers } = await call("GET", "/team/data");
  assert.equal(headers.get("x-content-type-options"), "nosniff");
  assert.equal(headers.get("x-powered-by"), null);
  assert.equal(headers.get("cross-origin-resource-policy"), null);
});

test("sign-up rejects blank or invalid details and saves nothing", async () => {
  const good = {
    name: "Test User",
    email: "test@example.com",
    phone: "9111111111",
    state: "Delhi",
    query: "",
    source: "Google",
    role: "user",
  };
  const usersBefore = main.all("login_users").length;
  const bad = [
    {},
    { ...good, name: "  " },
    { ...good, email: "not-an-email" },
    { ...good, phone: "" },
    { ...good, phone: "12345" },
    { ...good, name: "x".repeat(101) },
    { ...good, query: { nested: true } },
  ];
  for (const body of bad) {
    for (const path of ["/register", "/register/v2"]) {
      const result = await call("POST", path, body);
      assert.equal(result.status, 400, `${path} ${JSON.stringify(body)}`);
      assert.ok(result.body.message);
    }
  }
  assert.equal((await call("POST", "/register")).status, 400);
  assert.equal(main.all("login_users").length, usersBefore);
  assert.equal(main.all("leads").length, 0);

  assert.equal((await call("POST", "/register", good)).status, 201);
  assert.equal((await call("POST", "/register", good)).status, 409);
  const v2 = { ...good, phone: "919222222222" };
  assert.equal((await call("POST", "/register/v2", v2)).status, 201);
  assert.equal(main.all("leads").length, 2);
});

test("advocate alerts appear in the in-app notification list", async () => {
  const alert = { user_id: "client_9000000001", n_title: "New query", n_body: "Hi" };
  for (const [path, user_id] of [
    ["/notification/advocate/send", "client_9000000001"],
    ["/notification/advocate/send/v2", "client_919000000001"],
  ]) {
    const sent = await call("POST", path, { ...alert, user_id });
    assert.equal(sent.status, 200);
  }
  assert.equal(pushes.length, 2);

  const list = await call(
    "GET",
    "/notifications/get-notification/v2/advocate?phone=9000000007",
  );
  assert.deepEqual(
    list.body.data.map((n) => n.title),
    ["New query", "New query"],
  );
});

test("an invalid schedule date gets a clear message", async () => {
  const body = { user_id: "admin_1", topic: "all_users", n_title: "t", n_body: "b" };
  const bad = await call("POST", "/notifications/schedule", {
    ...body,
    scheduled_at_utc: "tomorrow-ish",
  });
  assert.equal(bad.status, 400);
  assert.match(bad.body.message, /valid date/);
  assert.equal(main.all("scheduled_notifications").length, 0);

  const good = await call("POST", "/notifications/schedule", {
    ...body,
    scheduled_at_utc: "2026-12-30T10:00:00Z",
  });
  assert.equal(good.status, 201);
});

test("no list returns more than 50 records, and normal pages still work", async () => {
  const size = async (method, path, key, body) =>
    (await call(method, path, body)).body[key].length;

  for (const [limit, expected] of [["1000", 50], ["20", 20], ["abc", null], ["-5", null]]) {
    const q = `limit=${limit}`;
    assert.equal(await size("GET", `/question/get?${q}`, "questions"), expected ?? 10);
    assert.equal(await size("GET", `/question/user/u1?${q}`, "questions"), expected ?? 10);
    assert.equal(
      await size("POST", "/question/comment/get", "comments", {
        limit,
        questionId: "d000",
      }),
      expected ?? 10,
    );
    assert.equal(
      await size("GET", `/billCut-leads/admin?role=admin&${q}`, "data"),
      expected ?? 20,
    );
    assert.equal(
      await size("GET", `/billCut-leads?name=Asha&${q}`, "data"),
      expected ?? 20,
    );
    assert.equal(
      await size("GET", `/notifications/get-notification/v2/client?phone=1&${q}`, "data"),
      expected ?? 10,
    );
    assert.equal(
      await size("GET", `/notifications/get-notification/client?${q}`, "data"),
      expected ?? 20,
    );
  }
  assert.equal(
    await size("GET", "/notifications/history/client_9000000001?pageSize=1000", "data"),
    50,
  );
});

test("paging through all leads returns each one exactly once", async () => {
  const seen = [];
  let cursor = "";
  let more = true;
  while (more) {
    const { body } = await call(
      "GET",
      `/billCut-leads/admin?role=admin&limit=20${cursor && `&cursorId=${cursor}`}`,
    );
    seen.push(...body.data.map((d) => d.id));
    cursor = body.nextCursorId;
    more = body.hasMore;
  }
  assert.equal(seen.length, 80);
  assert.equal(new Set(seen).size, 80);
});

test("lead search uses phone fields for numbers and names for letters", async () => {
  const search = async (text) => {
    const from = crm.reads.length;
    const { body } = await call(
      "GET",
      `/ama-leads/admin?role=admin&search=${encodeURIComponent(text)}`,
    );
    const fields = crm.reads.slice(from).map((r) => r.filters[0][0]);
    return { ids: body.data.map((d) => d.id), fields };
  };

  const phone = await search("9876543210");
  assert.deepEqual(phone.ids, ["asNumber"]);
  assert.ok(!phone.fields.includes("name"));

  assert.deepEqual((await search("98765")).ids, ["asNumber", "asText"]);
  assert.deepEqual((await search("98765 43210")).ids, ["asNumber"]);

  const name = await search("rahul");
  assert.deepEqual(name.ids, ["asNumber", "asText"]);
  assert.ok(name.fields.every((field) => field === "name"));

  // Mixed text still searches both.
  assert.deepEqual((await search("Mr 9123456789")).ids, ["other"]);
});

test("the weekly count is right and loads only start dates", async () => {
  const { body } = await call("POST", "/clients/week-count", {});
  assert.deepEqual(body.total_clients_by_week, {
    first_week: 1,
    second_week: 2,
    third_week: 1,
    fourth_week: 1,
  });
  assert.deepEqual(main.reads.at(-1).fields, ["start_date"]);
});

test("the team list keeps its order and is cached for 5 minutes", async () => {
  const { createGetTeamMembers } = require("../src/controllers/team.controller");
  let clock = 0;
  const handler = createGetTeamMembers(() => team, () => clock);
  const get = async (query) => {
    const res = { status: () => res, json: (body) => (res.body = body) };
    await handler({ query }, res);
    return res.body;
  };

  const from = team.reads.length;
  const first = await get({ page: "1", limit: "2" });
  assert.deepEqual(first.data.map((m) => m.id), ["l1", "l2"]);
  assert.deepEqual([first.total, first.totalPages], [3, 2]);
  assert.deepEqual((await get({ page: "2", limit: "2" })).data, [
    { id: "t1", image: "", name: "Tech One", position: "" },
  ]);
  assert.equal(team.reads.length - from, 3);

  clock = 5 * 60 * 1000;
  await get({});
  assert.equal(team.reads.length - from, 6);
});

test("old notification list reads one page and keeps its totals", async () => {
  const { body } = await call(
    "GET",
    "/notifications/get-notification/client?page=4&limit=25",
  );
  assert.equal(main.reads.at(-1).returned, 5);
  assert.deepEqual(body.pagination, {
    currentPage: 4,
    totalPages: 4,
    totalDocs: 80,
    hasMore: false,
    nextPage: null,
  });
});

test("internal errors and phone numbers stay out of responses and logs", async (t) => {
  const secret = "WATI said 919000000001 code 123456";
  const { createOtpControllers } = require("../src/controllers/otp.controller");
  const run = async (message, handler) => {
    const fail = async () => {
      throw new Error(message);
    };
    const controllers = createOtpControllers({
      sendOTP: fail,
      verifyOTP: fail,
      sendOTPV2: fail,
      verifyOTPV2: fail,
    });
    const res = { status: () => res, json: (body) => (res.body = body) };
    await controllers[handler]({ body: { phone: "1", role: "user", otp: "1" } }, res);
    return res.body.message;
  };

  await captureLogs(t, async () => {
    for (const handler of [
      "sendOtpController",
      "verifyOtpController",
      "sendOtpControllerV2",
      "verifyOtpControllerV2",
    ]) {
      assert.doesNotMatch(await run(secret, handler), /WATI|9190|1234/);
      for (const known of ["User not found", "Invalid OTP"]) {
        assert.equal(await run(known, handler), known);
      }
    }
  });

  const logs = await captureLogs(t, async () => {
    const response = await fetch(`${base}/otp/verify-otp`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: '9000000001 "otp" 123456',
    });
    const text = await response.text();
    assert.equal(response.status, 500);
    assert.doesNotMatch(text, /9000000001|123456|JSON/);
  });
  assert.match(logs, /entity\.parse\.failed/);
  assert.doesNotMatch(logs, /9000000001|123456/);
});

test("starting the API does not connect to the CRM project", () => {
  assert.equal(crmConnectionsAtStart, 0);
});
