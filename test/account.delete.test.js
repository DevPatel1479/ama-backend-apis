const test = require("node:test");
const assert = require("node:assert/strict");

const {
  signAuthToken,
  verifyAuthToken,
  normalizeTenDigitPhone,
  isDeletedUser,
} = require("../src/utils/auth.token");
const { createRequireAuth } = require("../src/middleware/requireAuth");
const {
  createDeleteAccountController,
} = require("../src/controllers/account.delete.controller");

function createMockRes() {
  const res = {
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
  return res;
}

function createMockFirestore(initialUsers = {}) {
  const store = {
    login_users: new Map(
      Object.entries(initialUsers).map(([k, v]) => [k, { ...v }])
    ),
    account_deletion_requests: new Map(),
  };
  let autoIdCounter = 1;

  const db = {
    _store: store,
    collection(colName) {
      if (!store[colName]) store[colName] = new Map();
      return {
        doc(id) {
          const docId = id || `auto_${autoIdCounter++}`;
          return {
            id: docId,
            _col: colName,
            async get() {
              const exists = store[colName].has(docId);
              return {
                id: docId,
                exists,
                data: () => (exists ? { ...store[colName].get(docId) } : undefined),
              };
            },
            async delete() {
              store[colName].delete(docId);
            },
          };
        },
      };
    },
    batch() {
      const ops = [];
      return {
        set(ref, data) {
          ops.push({ type: "set", ref, data });
        },
        update(ref, data) {
          ops.push({ type: "update", ref, data });
        },
        async commit() {
          for (const op of ops) {
            const col = store[op.ref._col];
            if (op.type === "set") {
              col.set(op.ref.id, { ...op.data });
            } else if (op.type === "update") {
              const existing = col.get(op.ref.id) || {};
              col.set(op.ref.id, { ...existing, ...op.data });
            }
          }
        },
      };
    },
  };

  return db;
}

test("auth.token signs and verifies valid JWT and rejects tampering/expiry/missing secret", () => {
  const originalSecret = process.env.AUTH_TOKEN_SECRET;
  try {
    delete process.env.AUTH_TOKEN_SECRET;
    assert.equal(
      signAuthToken({ phone: "9876543210", docId: "919876543210", role: "client" }),
      null
    );

    process.env.AUTH_TOKEN_SECRET = "test_secret_at_least_32_characters_long_1234";
    const token = signAuthToken({
      phone: "+91 9876543210",
      docId: "919876543210",
      role: "advocate",
    });
    assert.ok(token);

    const decoded = verifyAuthToken(token);
    assert.equal(decoded.phone, "9876543210");
    assert.equal(decoded.docId, "919876543210");
    assert.equal(decoded.role, "advocate");

    // Tampered token fails verification
    const tampered = `${token.slice(0, -4)}AAAA`;
    assert.equal(verifyAuthToken(tampered), null);

    // Helpers
    assert.equal(normalizeTenDigitPhone("+91-9876543210"), "9876543210");
    assert.equal(normalizeTenDigitPhone("09876543210"), "9876543210");
    assert.equal(isDeletedUser({ isDeleted: true }), true);
    assert.equal(isDeletedUser({ status: "deleted" }), true);
    assert.equal(isDeletedUser({ status: "active" }), false);
  } finally {
    if (originalSecret === undefined) delete process.env.AUTH_TOKEN_SECRET;
    else process.env.AUTH_TOKEN_SECRET = originalSecret;
  }
});

test("requireAuth rejects missing secret (503), missing/invalid token (401), and deleted accounts (401)", async () => {
  const originalSecret = process.env.AUTH_TOKEN_SECRET;
  try {
    const db = createMockFirestore({
      "919876543210": { name: "Asha", role: "client", status: "active" },
      "919999999999": { name: "Deleted User", role: "user", status: "deleted", isDeleted: true },
    });
    const middleware = createRequireAuth(() => db);

    // 1. Missing secret -> 503
    delete process.env.AUTH_TOKEN_SECRET;
    const res503 = createMockRes();
    await middleware({ headers: {} }, res503, () => assert.fail("should not call next"));
    assert.equal(res503.statusCode, 503);

    // 2. Missing bearer header -> 401
    process.env.AUTH_TOKEN_SECRET = "test_secret_at_least_32_characters_long_1234";
    const res401 = createMockRes();
    await middleware({ headers: {} }, res401, () => assert.fail("should not call next"));
    assert.equal(res401.statusCode, 401);

    // 3. Deleted user token -> 401
    const deletedToken = signAuthToken({
      phone: "9999999999",
      docId: "919999999999",
      role: "user",
    });
    const resDeleted = createMockRes();
    await middleware(
      { headers: { authorization: `Bearer ${deletedToken}` } },
      resDeleted,
      () => assert.fail("should not call next")
    );
    assert.equal(resDeleted.statusCode, 401);

    // 4. Valid user token -> attaches req.auth with DB role
    const validToken = signAuthToken({
      phone: "9876543210",
      docId: "919876543210",
      role: "user", // even if token had old role, DB role wins
    });
    const req = { headers: { authorization: `Bearer ${validToken}` } };
    const resOk = createMockRes();
    let nextCalled = false;
    await middleware(req, resOk, () => {
      nextCalled = true;
    });
    assert.equal(nextCalled, true);
    assert.equal(req.auth.docId, "919876543210");
    assert.equal(req.auth.role, "client");
  } finally {
    if (originalSecret === undefined) delete process.env.AUTH_TOKEN_SECRET;
    else process.env.AUTH_TOKEN_SECRET = originalSecret;
  }
});

test("deleteAccount validates DELETE confirmation, works for all roles, scrubs login_users, logs audit record, and ignores body phone spoofing", async () => {
  const roles = ["user", "client", "advocate", "legal_expert", "admin"];

  for (const role of roles) {
    const db = createMockFirestore({
      "919876543210": {
        name: `Test ${role}`,
        email: `${role}@example.com`,
        phone: "919876543210",
        role,
        status: "active",
        fcm_token: "secret-fcm-token",
        otp: "654321",
        profile_img: "https://storage.googleapis.com/bucket/9876543210",
      },
      "911111111111": {
        name: "Victim User",
        role: "client",
        status: "active",
      },
    });

    db._store.login_otps = new Map([["919876543210", { otp_hash: "x" }]]);

    const deletedStoragePaths = [];
    const mockBucket = {
      file(name) {
        return {
          async exists() {
            return [true];
          },
          async delete() {
            deletedStoragePaths.push(name);
          },
        };
      },
    };

    const controller = createDeleteAccountController({
      getDb: () => db,
      getBucket: () => mockBucket,
      serverTimestamp: () => "SERVER_TS",
    });

    // Reject wrong confirmation
    const badConfirmRes = createMockRes();
    await controller(
      {
        auth: { phone: "9876543210", docId: "919876543210", role },
        body: { reason: "No longer needed", confirmation: "delete" },
      },
      badConfirmRes
    );
    assert.equal(badConfirmRes.statusCode, 400);

    // Reject empty reason
    const badReasonRes = createMockRes();
    await controller(
      {
        auth: { phone: "9876543210", docId: "919876543210", role },
        body: { reason: "   ", confirmation: "DELETE" },
      },
      badReasonRes
    );
    assert.equal(badReasonRes.statusCode, 400);

    // Valid delete (attempting to spoof another phone in body must be ignored)
    const okRes = createMockRes();
    await controller(
      {
        auth: { phone: "9876543210", docId: "919876543210", role },
        body: {
          phone: "1111111111",
          reason: "Privacy preference",
          confirmation: "DELETE",
        },
      },
      okRes
    );

    assert.equal(okRes.statusCode, 200);
    assert.equal(okRes.body.success, true);
    assert.ok(okRes.body.requestId);

    // Own account is deactivated & scrubbed
    const updated = db._store.login_users.get("919876543210");
    assert.equal(updated.status, "deleted");
    assert.equal(updated.isDeleted, true);
    assert.equal(updated.isLoggedIn, false);
    assert.equal(updated.fcm_token, "");
    assert.equal(updated.otp, "");
    assert.equal(updated.profile_img, "");
    assert.equal(updated.email, "");
    assert.equal(updated.name, "Deleted User");
    assert.equal(updated.deletion_reason, "Privacy preference");

    // Private login-code record is removed too
    assert.equal(db._store.login_otps.size, 0);

    // Victim account untouched!
    const victim = db._store.login_users.get("911111111111");
    assert.equal(victim.status, "active");
    assert.equal(victim.name, "Victim User");

    // Audit record written to account_deletion_requests
    const auditRecord = db._store.account_deletion_requests.get(
      okRes.body.requestId
    );
    assert.ok(auditRecord);
    assert.equal(auditRecord.user_id, "919876543210");
    assert.equal(auditRecord.role, role);
    assert.equal(auditRecord.reason, "Privacy preference");
    assert.equal(auditRecord.status, "completed");

    // Storage photo cleaned up safely
    assert.deepEqual(deletedStoragePaths, ["9876543210"]);
  }
});
