const test = require("node:test");
const assert = require("node:assert/strict");
const { EventEmitter } = require("node:events");
const fs = require("node:fs");
const path = require("node:path");

// Prevent any real Firebase Admin initialization during offline unit tests
const firebaseConfigPath = require.resolve("../src/config/firebase");
require.cache[firebaseConfigPath] = {
  id: firebaseConfigPath,
  filename: firebaseConfigPath,
  loaded: true,
  exports: {
    db: {},
    bucket: {},
    admin: {},
  },
};

const { createAddAnswerHandler } = require("../src/controllers/question.controller");
const { createFileController, sanitizeFileName } = require("../src/controllers/file.controller");
const { createProfileUploadController } = require("../src/controllers/profile.upload.controller");
const {
  createAssignWeekTopicHandler,
  MAX_BATCH_OPS,
} = require("../src/controllers/assign.week.topic.controller");
const { createUpdateLoginStatusHandler } = require("../src/controllers/login.status.controller");
const {
  createMarkSeenHandlers,
  createSendTopicNotificationHandler,
  createGetNotificationsByRoleV2Handler,
  extractRegistrationTimestampSec,
} = require("../src/controllers/notification.controller");
const { createDeleteQuestionHandler } = require("../src/controllers/delete.question.controller");
const { createLeadController } = require("../src/controllers/lead.controller");

function createMockRes() {
  return {
    statusCode: 200,
    headersSent: false,
    body: null,
    status(code) {
      this.statusCode = code;
      return this;
    },
    json(payload) {
      this.body = payload;
      this.headersSent = true;
      return this;
    },
  };
}

test("1. src/config/firebase.js uses safe try/catch app('mainApp') lookup instead of admin.apps.length === 0", () => {
  const src = fs.readFileSync(
    path.join(__dirname, "../src/config/firebase.js"),
    "utf8"
  );
  assert.equal(src.includes("admin.apps.length === 0"), false);
  assert.equal(src.includes('admin.app("mainApp")'), true);
  assert.equal(src.includes("catch"), true);
});

test("2. addAnswer returns 404 for missing question (no null crash) and falls back to questionData.phone", async () => {
  const questions = new Map([
    [
      "q1",
      {
        content: "Help with notice?",
        phone: "9876543210",
        userRole: "client",
      },
    ],
  ]);

  const db = {
    collection(col) {
      assert.equal(col, "questions");
      return {
        doc(id) {
          return {
            async get() {
              const exists = questions.has(id);
              return {
                exists,
                data: () => (exists ? { ...questions.get(id) } : undefined),
              };
            },
            async update(data) {
              questions.set(id, { ...questions.get(id), ...data });
            },
          };
        },
      };
    },
  };

  const notified = [];
  const addAnswer = createAddAnswerHandler({
    getDb: () => db,
    notify: async (payload) => {
      notified.push(payload);
    },
  });

  // Missing question -> 404 (previously crashed with TypeError 500)
  const missingRes = createMockRes();
  await addAnswer(
    {
      params: { questionId: "does_not_exist" },
      body: { content: "Reply", answeredBy: "Adv", role: "advocate" },
    },
    missingRes
  );
  assert.equal(missingRes.statusCode, 404);

  // Existing question without questionOwnerPhone in body -> falls back to questionData.phone
  const okRes = createMockRes();
  await addAnswer(
    {
      params: { questionId: "q1" },
      body: { content: "Detailed answer", answeredBy: "Adv Rao", role: "advocate" },
    },
    okRes
  );
  assert.equal(okRes.statusCode, 200);
  assert.equal(notified.length, 1);
  assert.equal(notified[0].phone, "9876543210");
  assert.equal(notified[0].user_role, "client");
});

test("3. upload controllers check user before GCS access, sanitize names, and catch async finish/makePublic errors cleanly", async () => {
  assert.equal(sanitizeFileName("../../evil/a b.png"), "a_b.png");

  const users = new Map([["919876543210", { name: "Karan", status: "active" }]]);
  const db = {
    collection() {
      return {
        doc(id) {
          return {
            async get() {
              return {
                exists: users.has(id),
                data: () => users.get(id),
              };
            },
            async update(data) {
              users.set(id, { ...users.get(id), ...data });
            },
          };
        },
      };
    },
  };

  let gcsTouched = false;
  const failingMakePublicBucket = {
    name: "test-bucket",
    file(fileName) {
      gcsTouched = true;
      return {
        name: fileName,
        async exists() {
          return [false];
        },
        async delete() { },
        createWriteStream() {
          const stream = new EventEmitter();
          stream.end = () => {
            process.nextTick(() => stream.emit("finish"));
          };
          return stream;
        },
        async makePublic() {
          throw new Error("Simulated GCS ACL failure");
        },
      };
    },
  };

  // Profile upload rejects unknown user BEFORE touching GCS
  const profileCtrl = createProfileUploadController({
    getDb: () => db,
    getBucket: () => failingMakePublicBucket,
    uploadMiddleware: (req, res, cb) => cb(null),
  });

  const missingUserRes = createMockRes();
  await new Promise((resolve) => {
    const wrappedRes = {
      ...missingUserRes,
      status(c) {
        missingUserRes.status(c);
        return this;
      },
      json(p) {
        missingUserRes.json(p);
        resolve();
        return this;
      },
    };
    profileCtrl.updateProfilePhoto(
      {
        body: { phone: "1111111111", role: "user" },
        file: { mimetype: "image/jpeg", buffer: Buffer.from("img") },
      },
      wrappedRes
    );
  });
  assert.equal(missingUserRes.statusCode, 404);
  assert.equal(gcsTouched, false);

  // When makePublic throws after stream finish, returns clean 500 instead of unhandled rejection
  const failRes = createMockRes();
  await new Promise((resolve) => {
    const wrappedRes = {
      ...failRes,
      status(c) {
        failRes.status(c);
        return this;
      },
      json(p) {
        failRes.json(p);
        resolve();
        return this;
      },
    };
    profileCtrl.uploadProfilePhoto(
      {
        body: { phone: "9876543210", role: "user" },
        file: { mimetype: "image/png", buffer: Buffer.from("img") },
      },
      wrappedRes
    );
  });
  assert.equal(failRes.statusCode, 500);
  assert.equal(gcsTouched, true);

  // file.controller also catches makePublic rejection cleanly
  const fileCtrl = createFileController({
    getDb: () => db,
    getBucket: () => failingMakePublicBucket,
  });
  const fileFailRes = createMockRes();
  await fileCtrl.uploadFile(
    {
      body: { phone: "9876543210", role: "user" },
      file: {
        originalname: "../doc.pdf",
        mimetype: "application/pdf",
        buffer: Buffer.from("pdf"),
      },
    },
    fileFailRes
  );
  assert.equal(fileFailRes.statusCode, 500);
});

test("4. assignWeekTopicToClients chunks 1,000 clients safely below Firestore's 500-op batch limit", async () => {
  const docs = Array.from({ length: 1000 }, (_, i) => ({
    id: `91900000${String(i).padStart(4, "0")}`,
    data: () => ({
      start_date: i % 2 === 0 ? "2026-01-05" : "2026-01-25",
    }),
  }));

  const batchSizes = [];
  const db = {
    collection() {
      return {
        where() {
          return {
            select() {
              return {
                async get() {
                  return {
                    empty: false,
                    forEach: (cb) => docs.forEach(cb),
                  };
                },
              };
            },
          };
        },
        doc(id) {
          return { id };
        },
      };
    },
    batch() {
      let count = 0;
      return {
        update() {
          count++;
        },
        async commit() {
          assert.ok(count <= 500, `Batch exceeded 500 ops: ${count}`);
          assert.ok(count <= MAX_BATCH_OPS);
          batchSizes.push(count);
        },
      };
    },
  };

  const handler = createAssignWeekTopicHandler(() => db);
  const res = createMockRes();
  await handler({}, res);

  assert.equal(res.statusCode, 200);
  assert.equal(res.body.total_updated, 1000);
  assert.deepEqual(batchSizes, [450, 450, 100]);
});

test("5. login-status and mark-seen/admin-mark-seen never create ghost documents for missing/deleted users", async () => {
  const users = new Map([
    ["919876543210", { name: "Active User", role: "user", status: "active" }],
    ["919999999999", { name: "Deleted User", status: "deleted", isDeleted: true }],
  ]);

  const db = {
    collection() {
      return {
        doc(id) {
          return {
            async get() {
              return {
                exists: users.has(id),
                data: () => (users.has(id) ? { ...users.get(id) } : undefined),
              };
            },
            async set() {
              assert.fail("Must use update() on verified existing user, never set(merge)");
            },
            async update(data) {
              assert.ok(users.has(id));
              users.set(id, { ...users.get(id), ...data });
            },
          };
        },
      };
    },
  };

  const updateLoginStatus = createUpdateLoginStatusHandler(() => db);
  const { updateLastOpenedNotificationTime, adminUpdateLastOpenedNotificationTime } =
    createMarkSeenHandlers(() => db);

  // Missing user -> 404, zero ghost doc created
  const r1 = createMockRes();
  await updateLoginStatus({ body: { phone: "1234567890", logout: false } }, r1);
  assert.equal(r1.statusCode, 404);
  assert.equal(users.has("911234567890"), false);

  const r2 = createMockRes();
  await updateLastOpenedNotificationTime({ body: { phone: "1234567890" } }, r2);
  assert.equal(r2.statusCode, 404);

  // Deleted user -> 404
  const r3 = createMockRes();
  await adminUpdateLastOpenedNotificationTime({ body: { phone: "9999999999" } }, r3);
  assert.equal(r3.statusCode, 404);

  // Existing user with 91 prefix -> normalized cleanly, updated with 200
  const r4 = createMockRes();
  await updateLoginStatus({ body: { phone: "919876543210", logout: false } }, r4);
  assert.equal(r4.statusCode, 200);
  assert.equal(users.get("919876543210").isLoggedIn, true);

  const r5 = createMockRes();
  await updateLastOpenedNotificationTime({ body: { phone: "919876543210" } }, r5);
  assert.equal(r5.statusCode, 200);
  assert.ok(users.get("919876543210").lastOpenedNotificationTime > 0);
});

test("6. deleteQuestion cascade-deletes all comments subcollection docs before deleting parent question", async () => {
  const comments = new Map([
    ["c1", { content: "First" }],
    ["c2", { content: "Second" }],
    ["c3", { content: "Third" }],
  ]);
  let parentDeleted = false;

  const db = {
    collection(col) {
      assert.equal(col, "questions");
      return {
        doc(qid) {
          return {
            async get() {
              return { exists: qid === "q1" && !parentDeleted };
            },
            collection(sub) {
              assert.equal(sub, "comments");
              return {
                limit(n) {
                  return {
                    async get() {
                      const entries = Array.from(comments.keys()).slice(0, n);
                      return {
                        empty: entries.length === 0,
                        docs: entries.map((cid) => ({
                          id: cid,
                          ref: { _commentId: cid },
                        })),
                      };
                    },
                  };
                },
              };
            },
            async delete() {
              assert.equal(comments.size, 0, "Comments must be deleted before parent");
              parentDeleted = true;
            },
          };
        },
      };
    },
    batch() {
      const toDelete = [];
      return {
        delete(ref) {
          toDelete.push(ref._commentId);
        },
        async commit() {
          for (const cid of toDelete) comments.delete(cid);
        },
      };
    },
  };

  const deleteQuestion = createDeleteQuestionHandler(() => db);
  const res = createMockRes();
  await deleteQuestion({ body: { questionId: "q1", role: "admin" } }, res);

  assert.equal(res.statusCode, 200);
  assert.equal(res.body.deletedComments, 3);
  assert.equal(comments.size, 0);
  assert.equal(parentDeleted, true);
});

test("7. leads get & update handle both 10-digit and 91-prefixed phones consistently and atomically", async () => {
  const leads = new Map([
    [
      "lead_1",
      { phone: "919876543210", name: "Old Name", email: "old@test.com", state: "Delhi" },
    ],
  ]);
  const loginUsers = new Map([
    [
      "919876543210",
      { phone: "919876543210", name: "Old Name", email: "old@test.com", status: "active" },
    ],
  ]);

  const db = {
    collection(colName) {
      const store = colName === "leads" ? leads : loginUsers;
      return {
        where(field, _op, value) {
          return {
            limit() {
              return {
                async get() {
                  for (const [id, data] of store.entries()) {
                    if (data[field] === value) {
                      return { empty: false, docs: [{ id, data: () => ({ ...data }) }] };
                    }
                  }
                  return { empty: true, docs: [] };
                },
              };
            },
          };
        },
        doc(id) {
          return {
            id,
            _col: colName,
            async get() {
              return {
                exists: store.has(id),
                data: () => (store.has(id) ? { ...store.get(id) } : undefined),
              };
            },
          };
        },
      };
    },
    batch() {
      const ops = [];
      return {
        update(ref, data) {
          ops.push({ ref, data });
        },
        async commit() {
          for (const { ref, data } of ops) {
            const store = ref._col === "leads" ? leads : loginUsers;
            store.set(ref.id, { ...store.get(ref.id), ...data });
          }
        },
      };
    },
  };

  const { getLeadByPhone, updateUserData } = createLeadController(() => db);

  // GET works with both 10-digit AND 91-prefixed phone
  const g1 = createMockRes();
  await getLeadByPhone({ params: { phone: "9876543210" } }, g1);
  assert.equal(g1.statusCode, 200);
  assert.equal(g1.body.data.id, "lead_1");

  const g2 = createMockRes();
  await getLeadByPhone({ params: { phone: "919876543210" } }, g2);
  assert.equal(g2.statusCode, 200);
  assert.equal(g2.body.data.id, "lead_1");

  // PUT update works with 10-digit phone (previously 404!) and atomically updates BOTH leads & login_users
  const u1 = createMockRes();
  await updateUserData(
    { body: { phone: "9876543210", name: "New Name", state: "Maharashtra" } },
    u1
  );
  assert.equal(u1.statusCode, 200);
  assert.equal(leads.get("lead_1").name, "New Name");
  assert.equal(leads.get("lead_1").state, "Maharashtra");
  assert.equal(loginUsers.get("919876543210").name, "New Name");
  assert.equal(loginUsers.get("919876543210").state, undefined);
});

test("11. sendTopicNotification deduplicates retries by scheduled_id, blocks concurrent in-flight dispatch, and preserves manual sends", async () => {
  const loginUsers = new Map([["918700343611", { name: "Admin" }]]);
  const dispatches = new Map();
  const storedNotifications = [];
  const storedHistory = [];
  const fcmSent = [];

  const makeDispatchRef = (id) => ({
    id,
    async get() {
      const exists = dispatches.has(id);
      return {
        exists,
        data: () => (exists ? { ...dispatches.get(id) } : undefined),
      };
    },
    async set(data, opts) {
      const prev = opts?.merge && dispatches.has(id) ? dispatches.get(id) : {};
      dispatches.set(id, { ...prev, ...data });
    },
  });

  const db = {
    collection(colName) {
      if (colName === "login_users") {
        return {
          doc(id) {
            return {
              async get() {
                return {
                  exists: loginUsers.has(id),
                  data: () => loginUsers.get(id),
                };
              },
            };
          },
        };
      }
      if (colName === "scheduled_notification_dispatches") {
        return { doc: makeDispatchRef };
      }
      if (colName === "notifications") {
        return {
          doc(role) {
            return {
              collection() {
                return {
                  async add(docData) {
                    storedNotifications.push({ role, ...docData });
                    return { id: `notif_${storedNotifications.length}` };
                  },
                };
              },
            };
          },
        };
      }
      if (colName === "notification_history") {
        return {
          doc(id) {
            return {
              collection() {
                return {
                  async add(docData) {
                    storedHistory.push({ id, ...docData });
                    return { id: `hist_${storedHistory.length}` };
                  },
                };
              },
            };
          },
        };
      }
      throw new Error(`Unexpected collection: ${colName}`);
    },
    async runTransaction(fn) {
      const tx = {
        get: (ref) => ref.get(),
        set: (ref, data, opts) => ref.set(data, opts),
      };
      return fn(tx);
    },
  };

  let failFcm = false;
  const messaging = {
    async send(msg) {
      if (failFcm) {
        throw new Error("Transient FCM error");
      }
      fcmSent.push(msg);
      return `msg_${fcmSent.length}`;
    },
  };

  let clock = 1797571811000;
  const handler = createSendTopicNotificationHandler({
    getDb: () => db,
    getMessaging: () => messaging,
    nowMs: () => clock,
  });

  const payload = {
    scheduled_id: "wwDdc8GULPFqEfATZ1VK",
    user_id: "admin_8700343611",
    topic: ["all_advocates", "all_clients", "all_users"],
    n_title: "Morning Legal Reminder",
    n_body: "Meet deadlines!",
    send_weekly: false,
  };

  // 1) Pre-FCM failure resets lock to "failed" so a later retry succeeds
  failFcm = true;
  const errRes = createMockRes();
  await handler({ body: payload }, errRes);
  failFcm = false;
  assert.equal(errRes.statusCode, 500);
  assert.equal(dispatches.get("wwDdc8GULPFqEfATZ1VK").status, "failed");
  assert.equal(fcmSent.length, 0);

  // 2) Concurrent in-flight lock returns 409 without sending FCM
  dispatches.set("inflight_job", {
    scheduled_id: "inflight_job",
    status: "dispatching",
    fcm_dispatched: false,
    started_at_ms: clock,
  });
  const inFlightRes = createMockRes();
  await handler({ body: { ...payload, scheduled_id: "inflight_job" } }, inFlightRes);
  assert.equal(inFlightRes.statusCode, 409);
  assert.equal(fcmSent.length, 0);

  // 3) First successful scheduled dispatch sends once and writes once
  const okRes1 = createMockRes();
  await handler({ body: payload }, okRes1);
  assert.equal(okRes1.statusCode, 200);
  assert.equal(okRes1.body.deduplicated, undefined);
  assert.equal(fcmSent.length, 3);
  assert.equal(storedNotifications.length, 3);
  assert.equal(storedHistory.length, 1);

  // 4) Retry / duplicate call with same scheduled_id is deduplicated (zero extra FCM/DB writes)
  clock += 8000;
  const okRes2 = createMockRes();
  await handler({ body: payload }, okRes2);
  assert.equal(okRes2.statusCode, 200);
  assert.equal(okRes2.body.deduplicated, true);
  assert.equal(fcmSent.length, 3);
  assert.equal(storedNotifications.length, 3);
  assert.equal(storedHistory.length, 1);

  // 5) Manual send (no scheduled_id) still sends normally every time
  const manualBody = {
    user_id: "admin_8700343611",
    topic: ["all_users"],
    n_title: "Manual Announcement",
    n_body: "Hello everyone",
  };
  const m1 = createMockRes();
  const m2 = createMockRes();
  await handler({ body: manualBody }, m1);
  await handler({ body: manualBody }, m2);
  assert.equal(m1.statusCode, 200);
  assert.equal(m2.statusCode, 200);
  assert.equal(fcmSent.length, 5);
});

test("12. getNotificationsByRoleV2 filters notifications by user registration date across number and Firestore Timestamp formats", async () => {
  assert.equal(extractRegistrationTimestampSec({ created_at: 1797571800 }), 1797571800);
  assert.equal(extractRegistrationTimestampSec({ created_at: 1797571800000 }), 1797571800);
  assert.equal(extractRegistrationTimestampSec({ created_at: { _seconds: 1766142418 } }), 1766142418);
  assert.equal(extractRegistrationTimestampSec({ created_at: { toMillis: () => 1766142418999 } }), 1766142418);
  assert.equal(extractRegistrationTimestampSec({ start_date: "2026-12-18" }), Math.floor(Date.parse("2026-12-18") / 1000));
  assert.equal(extractRegistrationTimestampSec({}), null);

  const loginUsers = new Map([
    ["919999000001", { role: "user", created_at: 1797571800, isDeleted: false }],
    ["7001471834", { role: "client", created_at: { _seconds: 1797571815 }, isDeleted: false }],
    ["918888000002", { role: "user", isDeleted: false }],
  ]);

  const allMessages = [
    { id: "m_old", phone: "GLOBAL", n_title: "Old Tip", n_body: "Old", timestamp: 1797485400 },
    { id: "m_mid", phone: "GLOBAL", n_title: "Mid Tip", n_body: "Mid", timestamp: 1797571811 },
    { id: "m_new", phone: "GLOBAL", n_title: "New Tip", n_body: "New", timestamp: 1797571819 },
    { id: "m_direct_client", phone: "7001471834", n_title: "Direct", n_body: "Hi", timestamp: 1797571820 },
  ];

  const makeMessagesQuery = (filters = [], limitVal = 10) => ({
    where(field, op, val) {
      return makeMessagesQuery([...filters, { field, op, val }], limitVal);
    },
    orderBy() {
      return makeMessagesQuery(filters, limitVal);
    },
    limit(n) {
      return makeMessagesQuery(filters, n);
    },
    startAfter() {
      return makeMessagesQuery(filters, limitVal);
    },
    async get() {
      let rows = allMessages.filter((m) => {
        for (const f of filters) {
          if (f.field === "phone" && f.op === "in" && !f.val.includes(m.phone)) {
            return false;
          }
          if (f.field === "timestamp" && f.op === ">=" && m.timestamp < f.val) {
            return false;
          }
        }
        return true;
      });
      rows = rows.sort((a, b) => b.timestamp - a.timestamp).slice(0, limitVal);
      return {
        empty: rows.length === 0,
        docs: rows.map((r) => ({ id: r.id, data: () => ({ ...r }) })),
      };
    },
  });

  const db = {
    collection(colName) {
      if (colName === "login_users") {
        return {
          doc(id) {
            return {
              async get() {
                return {
                  exists: loginUsers.has(id),
                  data: () => (loginUsers.has(id) ? { ...loginUsers.get(id) } : undefined),
                };
              },
            };
          },
        };
      }
      if (colName === "notifications") {
        return {
          doc() {
            return {
              collection() {
                return {
                  where(field, op, val) {
                    return makeMessagesQuery([{ field, op, val }]);
                  },
                };
              },
            };
          },
        };
      }
      throw new Error(`Unexpected collection: ${colName}`);
    },
  };

  const handler = createGetNotificationsByRoleV2Handler(() => db);

  // 1) New user (registered at 1797571800) only sees m_mid and m_new, NOT m_old
  const resUser = createMockRes();
  await handler({ params: { role: "user" }, query: { phone: "9999000001" } }, resUser);
  assert.equal(resUser.statusCode, 200);
  assert.deepEqual(resUser.body.data.map((d) => d.id), ["m_new", "m_mid"]);

  // 2) Client with 10-digit doc ID & Timestamp._seconds (1797571815) only sees >= 1797571815
  const resClient = createMockRes();
  await handler({ params: { role: "client" }, query: { phone: "7001471834" } }, resClient);
  assert.equal(resClient.statusCode, 200);
  assert.deepEqual(resClient.body.data.map((d) => d.id), ["m_direct_client", "m_new"]);

  // 3) Legacy user without created_at/start_date sees all messages (no regression)
  const resLegacy = createMockRes();
  await handler({ params: { role: "user" }, query: { phone: "8888000002" } }, resLegacy);
  assert.equal(resLegacy.statusCode, 200);
  assert.deepEqual(resLegacy.body.data.map((d) => d.id), ["m_new", "m_mid", "m_old"]);
});
