const test = require("node:test");
const assert = require("node:assert/strict");

const {
  getReviewDemoConfig,
  isReviewDemoPhone,
  verifyReviewDemoOtp,
  sanitizeDemoRole,
} = require("../src/utils/review.demo");
const { createLoginHandlers } = require("../src/controllers/login.controller");
const { createOtpService } = require("../src/services/otp.service");
const { createOtpControllers } = require("../src/controllers/otp.controller");
const { createRequireAuth } = require("../src/middleware/requireAuth");
const {
  createDeleteAccountController,
} = require("../src/controllers/account.delete.controller");

function withEnv(overrides, fn) {
  const keys = Object.keys(overrides);
  const previous = {};
  for (const key of keys) {
    previous[key] = process.env[key];
    if (overrides[key] === undefined) delete process.env[key];
    else process.env[key] = overrides[key];
  }
  const restore = () => {
    for (const key of keys) {
      if (previous[key] === undefined) delete process.env[key];
      else process.env[key] = previous[key];
    }
  };
  try {
    const result = fn();
    if (result && typeof result.then === "function") {
      return result.finally(restore);
    }
    restore();
    return result;
  } catch (err) {
    restore();
    throw err;
  }
}

function createMockRes() {
  return {
    statusCode: 200,
    body: null,
    status(code) {
      this.statusCode = code;
      return this;
    },
    json(payload) {
      this.body = payload;
      return this;
    },
  };
}

function createEmptyMockDb(usersByPhone = {}) {
  let batchCommits = 0;
  return {
    getBatchCommits: () => batchCommits,
    collection(name) {
      return {
        where(_field, _op, value) {
          return {
            limit() {
              return {
                async get() {
                  const found =
                    name === "login_users" ? usersByPhone[value] : undefined;
                  if (!found) return { empty: true, docs: [] };
                  return {
                    empty: false,
                    docs: [{ id: value, data: () => ({ ...found }) }],
                  };
                },
              };
            },
          };
        },
        doc(id) {
          return {
            id: id || "auto_1",
            async get() {
              const found =
                name === "login_users" ? usersByPhone[id] : undefined;
              return {
                id,
                exists: Boolean(found),
                data: () => (found ? { ...found } : undefined),
              };
            },
            async update() {
              assert.fail("Firestore update must NOT be called for demo user");
            },
          };
        },
      };
    },
    batch() {
      return {
        set() {},
        update() {},
        async commit() {
          batchCommits++;
        },
      };
    },
  };
}

test("review.demo is off by default and strictly enforces 10-digit phone, 6-digit OTP, and user/client role cap", () => {
  withEnv(
    {
      REVIEW_DEMO_ENABLED: undefined,
      REVIEW_DEMO_PHONE: "9999900001",
      REVIEW_DEMO_OTP: "246810",
      REVIEW_DEMO_ROLE: "admin",
    },
    () => {
      assert.equal(getReviewDemoConfig(), null);
      assert.equal(isReviewDemoPhone("9999900001"), false);
      assert.equal(verifyReviewDemoOtp("9999900001", "246810"), false);
    }
  );

  // Admin / advocate / legal_expert roles are hard-blocked and fall back to "user"
  withEnv(
    {
      REVIEW_DEMO_ENABLED: "true",
      REVIEW_DEMO_PHONE: "+91 9999900001",
      REVIEW_DEMO_OTP: "246810",
      REVIEW_DEMO_ROLE: "admin",
    },
    () => {
      const cfg = getReviewDemoConfig();
      assert.ok(cfg);
      assert.equal(cfg.phone, "9999900001");
      assert.equal(cfg.docId, "919999900001");
      assert.equal(cfg.role, "user");
      assert.equal(sanitizeDemoRole("advocate"), "user");
      assert.equal(sanitizeDemoRole("legal_expert"), "user");
      assert.equal(sanitizeDemoRole("client"), "client");
      assert.equal(verifyReviewDemoOtp("9999900001", "246810"), true);
      assert.equal(verifyReviewDemoOtp("9999900001", "000000"), false);
    }
  );
});

test("end-to-end reviewer demo login -> send-otp (no WATI, no otp leak) -> verify-otp (JWT) -> deleteAccount (non-destructive)", async () => {
  await withEnv(
    {
      AUTH_TOKEN_SECRET: "test_secret_at_least_32_characters_long_5678",
      REVIEW_DEMO_ENABLED: "true",
      REVIEW_DEMO_PHONE: "9999900001",
      REVIEW_DEMO_OTP: "246810",
      REVIEW_DEMO_ROLE: "user",
      REVIEW_DEMO_NAME: "Store Reviewer",
      REVIEW_DEMO_EMAIL: "reviewer@amalegalsolutions.com",
    },
    async () => {
      // Even with zero Firestore docs (no DB seeding required!)
      const db = createEmptyMockDb();
      let watiCalled = 0;

      const { loginUser } = createLoginHandlers(() => db);
      const otpService = createOtpService({
        getDb: () => db,
        sendWhatsapp: async () => {
          watiCalled++;
        },
      });
      const { sendOtpController, verifyOtpController } =
        createOtpControllers(otpService);
      const requireAuth = createRequireAuth(() => db);
      const deleteAccount = createDeleteAccountController({
        getDb: () => db,
        getBucket: () => {
          assert.fail("GCS bucket must not be modified for demo account");
        },
        serverTimestamp: () => "SERVER_TS",
      });

      // 1. Login returns safe demo profile without needing a Firestore doc
      const loginRes = createMockRes();
      await loginUser({ body: { phone: "9999900001" } }, loginRes);
      assert.equal(loginRes.statusCode, 200);
      assert.equal(loginRes.body.role, "user");
      assert.equal(loginRes.body.name, "Store Reviewer");
      assert.equal(loginRes.body.email, "reviewer@amalegalsolutions.com");

      // 2. send-otp skips WATI and NEVER exposes otp in response
      const sendRes = createMockRes();
      await sendOtpController(
        { body: { phone: "9999900001", role: "user" } },
        sendRes
      );
      assert.equal(sendRes.statusCode, 200);
      assert.equal(sendRes.body.success, true);
      assert.equal("otp" in sendRes.body, false);
      assert.equal(watiCalled, 0);

      // 3. verify-otp rejects wrong OTP
      const badOtpRes = createMockRes();
      await verifyOtpController(
        { body: { phone: "9999900001", role: "user", otp: "111111" } },
        badOtpRes
      );
      assert.equal(badOtpRes.statusCode, 400);

      // 4. verify-otp succeeds on exact demo OTP and returns real signed JWT
      const okOtpRes = createMockRes();
      await verifyOtpController(
        { body: { phone: "9999900001", role: "user", otp: "246810" } },
        okOtpRes
      );
      assert.equal(okOtpRes.statusCode, 200);
      assert.equal(okOtpRes.body.success, true);
      assert.ok(okOtpRes.body.token);

      // 5. requireAuth validates the demo JWT and deleteAccount still enforces DELETE + reason
      const req = {
        headers: { authorization: `Bearer ${okOtpRes.body.token}` },
        body: { reason: "Testing deletion", confirmation: "DELETE" },
      };
      const authRes = createMockRes();
      let passedAuth = false;
      await requireAuth(req, authRes, () => {
        passedAuth = true;
      });
      assert.equal(passedAuth, true);
      assert.equal(req.auth.isDemo, true);
      assert.equal(req.auth.role, "user");

      const delRes = createMockRes();
      await deleteAccount(req, delRes);
      assert.equal(delRes.statusCode, 200);
      assert.equal(delRes.body.success, true);
      assert.equal(delRes.body.isDemo, true);
      assert.equal(db.getBatchCommits(), 0);
    }
  );
});

test("reviewer demo login caps Firestore admin doc down to safe demo role", async () => {
  await withEnv(
    {
      REVIEW_DEMO_ENABLED: "true",
      REVIEW_DEMO_PHONE: "9999900001",
      REVIEW_DEMO_OTP: "246810",
      REVIEW_DEMO_ROLE: "user",
    },
    async () => {
      const db = createEmptyMockDb({
        "919999900001": {
          name: "Accidental Admin Doc",
          email: "accidental@example.com",
          role: "admin",
          status: "active",
        },
      });
      const { loginUser } = createLoginHandlers(() => db);
      const res = createMockRes();
      await loginUser({ body: { phone: "9999900001" } }, res);
      assert.equal(res.statusCode, 200);
      assert.equal(res.body.role, "user");
    }
  );
});

test("sendOtpController and sendOtpControllerV2 never expose plaintext otp in HTTP response", async () => {
  const { sendOtpController, sendOtpControllerV2 } = createOtpControllers({
    sendOTP: async () => "654321",
    sendOTPV2: async () => "987654",
    verifyOTP: async () => ({ phone: "9876543210", docId: "919876543210", role: "user" }),
    verifyOTPV2: async () => ({ phone: "9876543210", docId: "919876543210", role: "user" }),
  });

  const res1 = createMockRes();
  await sendOtpController({ body: { phone: "9876543210", role: "user" } }, res1);
  assert.equal(res1.statusCode, 200);
  assert.deepEqual(res1.body, { success: true, message: "OTP sent successfully" });
  assert.equal("otp" in res1.body, false);

  const res2 = createMockRes();
  await sendOtpControllerV2({ body: { phone: "919876543210", role: "user" } }, res2);
  assert.equal(res2.statusCode, 200);
  assert.deepEqual(res2.body, { success: true, message: "OTP sent successfully" });
  assert.equal("otp" in res2.body, false);
});
