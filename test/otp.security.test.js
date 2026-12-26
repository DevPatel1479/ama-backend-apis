const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");

const { createOtpService } = require("../src/services/otp.service");
const { createOtpControllers } = require("../src/controllers/otp.controller");
const {
  OTP_COLLECTION,
  OTP_TTL_MS,
  MAX_WRONG_ATTEMPTS,
  RESEND_COOLDOWN_MS,
  SEND_WINDOW_MS,
  MAX_SENDS_PER_WINDOW,
} = require("../src/services/otp.store");

process.env.AUTH_TOKEN_SECRET = "test-secret-for-otp-hashing";

const PHONE = "9876543210";
const DOC_ID = `91${PHONE}`;

function createMockDb(users) {
  const store = {
    login_users: new Map(Object.entries(users)),
    [OTP_COLLECTION]: new Map(),
  };
  const snapshot = (col, id) => {
    const value = store[col].get(id);
    return {
      exists: value !== undefined,
      data: () => (value ? { ...value } : undefined),
    };
  };
  let queue = Promise.resolve();
  return {
    store,
    collection: (col) => ({
      doc: (id) => ({
        col,
        id,
        get: async () => snapshot(col, id),
        update: async (patch) => {
          store[col].set(id, { ...store[col].get(id), ...patch });
        },
      }),
    }),
    // One at a time, like Firestore's isolation of conflicting transactions.
    runTransaction(fn) {
      const run = queue.then(async () => {
        const writes = [];
        const result = await fn({
          get: async (ref) => snapshot(ref.col, ref.id),
          set: (ref, data) => writes.push([ref, data]),
        });
        writes.forEach(([ref, data]) => store[ref.col].set(ref.id, data));
        return result;
      });
      queue = run.catch(() => {});
      return run;
    },
  };
}

function setup({ user = { role: "client", otp: "" }, sendWhatsapp } = {}) {
  const db = createMockDb({ [DOC_ID]: user });
  const clock = { now: 1_800_000_000_000 };
  const sent = [];
  const service = createOtpService({
    getDb: () => db,
    nowMs: () => clock.now,
    sendWhatsapp:
      sendWhatsapp || (async (number, otp) => sent.push({ number, otp })),
  });
  const controllers = createOtpControllers(service);
  const call = async (handler, body) => {
    const res = {
      statusCode: 200,
      status(code) {
        this.statusCode = code;
        return this;
      },
      json(payload) {
        this.body = payload;
        return this;
      },
    };
    await controllers[handler]({ body }, res);
    return res;
  };
  return {
    db,
    clock,
    sent,
    send: () => call("sendOtpController", { phone: PHONE, role: "client" }),
    verify: (otp) =>
      call("verifyOtpController", { phone: PHONE, role: "client", otp }),
    call,
  };
}

const wrongCode = (otp) => (otp === "111111" ? "222222" : "111111");

test("OTP is stored only as a hash in the private collection, and old readable codes are cleared", async () => {
  const t = setup({ user: { role: "client", name: "Asha", otp: "123456" } });
  assert.equal((await t.send()).statusCode, 200);

  assert.equal(t.sent[0].number, DOC_ID);
  assert.match(t.sent[0].otp, /^\d{6}$/);
  assert.deepEqual(t.db.store.login_users.get(DOC_ID), {
    role: "client",
    name: "Asha",
    otp: "",
  });
  const record = t.db.store[OTP_COLLECTION].get(DOC_ID);
  assert.equal(JSON.stringify(record).includes(t.sent[0].otp), false);

  // A code left in login_users by the old backend no longer logs anyone in.
  assert.equal((await t.verify("123456")).statusCode, 400);
});

test("OTP hashes always depend on a server secret, with the Firebase key as fallback", async () => {
  const saved = {
    AUTH_TOKEN_SECRET: process.env.AUTH_TOKEN_SECRET,
    FIREBASE_PRIVATE_KEY: process.env.FIREBASE_PRIVATE_KEY,
  };
  try {
    delete process.env.AUTH_TOKEN_SECRET;
    process.env.FIREBASE_PRIVATE_KEY = "test-firebase-key";
    const t = setup();
    await t.send();
    const { otp } = t.sent[0];
    process.env.FIREBASE_PRIVATE_KEY = "another-key";
    assert.equal((await t.verify(otp)).statusCode, 400);
    process.env.FIREBASE_PRIVATE_KEY = "test-firebase-key";
    assert.equal((await t.verify(otp)).statusCode, 200);

    // With no secret at all, no code is stored or sent.
    delete process.env.FIREBASE_PRIVATE_KEY;
    const bare = setup();
    assert.equal((await bare.send()).statusCode, 500);
    assert.equal(bare.sent.length, 0);
    assert.equal(bare.db.store[OTP_COLLECTION].size, 0);
  } finally {
    for (const [key, value] of Object.entries(saved)) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
  }
});

test("a correct OTP works exactly once", async () => {
  const t = setup();
  await t.send();
  const { otp } = t.sent[0];
  const results = await Promise.all([t.verify(otp), t.verify(otp)]);
  assert.deepEqual(results.map((r) => r.statusCode).sort(), [200, 400]);
});

test("an OTP stops working after 5 minutes", async () => {
  const t = setup();
  await t.send();
  t.clock.now += OTP_TTL_MS - 1;
  assert.equal((await t.verify(wrongCode(t.sent[0].otp))).statusCode, 400);
  t.clock.now += 1;
  const res = await t.verify(t.sent[0].otp);
  assert.equal(res.statusCode, 400);
  assert.match(res.body.message, /expired/);
});

test("five wrong guesses cancel the OTP, even when sent at the same time", async () => {
  const t = setup();
  await t.send();
  const { otp } = t.sent[0];
  const results = await Promise.all(
    Array.from({ length: MAX_WRONG_ATTEMPTS }, () => t.verify(wrongCode(otp)))
  );
  assert.equal(results.filter((r) => r.statusCode === 400).length, 4);
  assert.equal(results.filter((r) => r.statusCode === 429).length, 1);
  assert.equal((await t.verify(otp)).statusCode, 400);

  // A new code works again.
  t.clock.now += RESEND_COOLDOWN_MS;
  await t.send();
  assert.equal((await t.verify(t.sent[1].otp)).statusCode, 200);
});

test("a newer OTP replaces the earlier one", async () => {
  const t = setup();
  await t.send();
  t.clock.now += RESEND_COOLDOWN_MS;
  await t.send();
  if (t.sent[0].otp !== t.sent[1].otp) {
    assert.equal((await t.verify(t.sent[0].otp)).statusCode, 400);
  }
  assert.equal((await t.verify(t.sent[1].otp)).statusCode, 200);
});

test("sending is limited to once every 30 seconds and to a daily maximum", async () => {
  const t = setup();
  const both = await Promise.all([t.send(), t.send()]);
  assert.deepEqual(both.map((r) => r.statusCode).sort(), [200, 429]);
  assert.equal(t.sent.length, 1);

  for (let i = 1; i < MAX_SENDS_PER_WINDOW; i++) {
    t.clock.now += RESEND_COOLDOWN_MS;
    assert.equal((await t.send()).statusCode, 200);
  }
  t.clock.now += RESEND_COOLDOWN_MS;
  assert.equal((await t.send()).statusCode, 429);
  assert.equal(t.sent.length, MAX_SENDS_PER_WINDOW);

  t.clock.now += SEND_WINDOW_MS;
  assert.equal((await t.send()).statusCode, 200);
});

test("a failed WhatsApp send is reported, hides the details, and can be retried at once", async () => {
  let fail = true;
  const sent = [];
  const t = setup({
    sendWhatsapp: async (_number, otp) => {
      if (fail) throw new Error("WATI API error 401 secret-detail");
      sent.push(otp);
    },
  });
  const res = await t.send();
  assert.equal(res.statusCode, 502);
  assert.equal(res.body.success, false);
  assert.equal(res.body.message.includes("secret-detail"), false);

  fail = false;
  assert.equal((await t.send()).statusCode, 200);
  assert.equal((await t.verify(sent[0])).statusCode, 200);
});

test("missing WhatsApp settings are reported as a failed send", async () => {
  const saved = process.env.WATI_API_KEY;
  delete process.env.WATI_API_KEY;
  try {
    const db = createMockDb({ [DOC_ID]: { role: "client" } });
    const service = createOtpService({ getDb: () => db });
    await assert.rejects(service.sendOTP(PHONE, "client"), { status: 502 });
  } finally {
    if (saved !== undefined) process.env.WATI_API_KEY = saved;
  }
});

test("v1 and v2 share the same limits for the same user", async () => {
  const t = setup();
  await t.send();
  const res = await t.call("sendOtpControllerV2", {
    phone: DOC_ID,
    role: "client",
  });
  assert.equal(res.statusCode, 429);
  const ok = await t.call("verifyOtpControllerV2", {
    phone: DOC_ID,
    role: "client",
    otp: t.sent[0].otp,
  });
  assert.equal(ok.statusCode, 200);
});

test("unknown, deleted and malformed numbers never get an OTP", async () => {
  const t = setup({ user: { role: "client", isDeleted: true } });
  assert.equal((await t.send()).statusCode, 403);
  for (const phone of ["911111111111", "a/b/c"]) {
    const res = await t.call("sendOtpControllerV2", { phone, role: "client" });
    assert.equal(res.statusCode, 404);
  }
  assert.equal(t.sent.length, 0);
  assert.equal(t.db.store[OTP_COLLECTION].size, 0);
});

test("routes that exposed or reset login codes are gone", () => {
  const root = path.join(__dirname, "..");
  const sources = [
    "index.js",
    ...fs.readdirSync(path.join(root, "src/routes")).map((f) => `src/routes/${f}`),
  ].map((f) => fs.readFileSync(path.join(root, f), "utf8"));
  for (const source of sources) {
    assert.doesNotMatch(source, /get-profile|clear-otp/);
  }
});
