// Checks which APIs are open. A new API must be added to OPEN on purpose.
const test = require("node:test");
const assert = require("node:assert/strict");
const { createFakeFirestore } = require("./helpers/fake.firestore");

const db = createFakeFirestore({});
function mock(path, exports) {
  const id = require.resolve(path);
  require.cache[id] = { id, filename: id, loaded: true, exports };
}
mock("../src/config/firebase", { db, bucket: {}, admin: {} });
mock("../src/config/crmFirebase", { getCrmDb: () => db });
mock("../src/config/amaFirebase", { getAmaDb: () => db });

const closedApi = require("../src/middleware/closedApi");

// Used by the current app, except where noted.
const OPEN = `
POST /account/delete
GET /ama-leads
GET /ama-leads/admin
GET /billCut-leads
GET /billCut-leads/admin
GET /clients/check-service-type
GET /clients/remarks
POST /clients/week-count
POST /fcm/store-fcm-token
PUT /fcm/update-fcm-token
POST /feedback/submit
POST /file-dispute
POST /get-complete-info
GET /leads/:phone
PUT /leads/update
POST /login
POST /login-status
POST /notification/advocate/send
POST /notifications/admin/last-seen
POST /notifications/admin/mark-seen
GET /notifications/get-notification/:role
GET /notifications/get-notification/v2/:role
GET /notifications/history/:user_id
POST /notifications/last-seen
POST /notifications/mark-seen
POST /notifications/schedule
POST /notifications/send-topic-notification
POST /otp/send-otp
POST /otp/verify-otp
POST /profile/get-photo
POST /profile/update-profile
POST /profile/upload-profile
GET /query/get-query
POST /query/raise-query
POST /query/resolved
PATCH /query/update/remarks
POST /question/add/:questionId/answer
POST /question/comment/add
DELETE /question/comment/delete-comment
POST /question/comment/get
GET /question/comment/get/:questionId/count
POST /question/create
DELETE /question/delete-question
GET /question/get
GET /question/search-questions
POST /register
GET /team/data
`.trim().split("\n");
// /notifications/get-notification/:role is used only by app 1.0.4 and older.

// Reads every API from the route files, with the address index.js gives it.
function listApis() {
  const fs = require("node:fs");
  const path = require("node:path");
  const source = fs.readFileSync(path.join(__dirname, "../index.js"), "utf8");
  const files = Object.fromEntries(
    [...source.matchAll(/const (\w+) = require\("(\.\/src\/routes\/[^"]+)"\)/g)].map(
      (m) => [m[1], m[2]],
    ),
  );
  const mounts = [...source.matchAll(/app\.use\("\/api([^"]*)", (\w+)\)/g)];
  assert.equal(mounts.length, fs.readdirSync(path.join(__dirname, "../src/routes")).length);
  return mounts.flatMap(([, prefix, name]) =>
    require(path.join(__dirname, "..", files[name])).stack.flatMap(({ route }) =>
      Object.keys(route.methods).map((method) => ({
        method: method.toUpperCase(),
        path: prefix.replace(/\/$/, "") + route.path,
        closed: route.stack[0].handle === closedApi,
        guards: route.stack.filter((layer) => layer.handle === closedApi).length,
      })),
    ),
  );
}

const apis = listApis();
const closed = apis.filter((api) => api.closed);

test("only the APIs the app uses are open", () => {
  const open = apis.filter((api) => !api.closed);
  assert.deepEqual(open.map((a) => `${a.method} ${a.path}`).sort(), [...OPEN].sort());
  assert.equal(closed.length, 36);
  // The guard must come first, or the real code could run before it.
  assert.ok(open.every((api) => api.guards === 0));
});

test("closed APIs do nothing, and their log never shows a phone number", async (t) => {
  const logs = [];
  t.mock.method(console, "warn", (line) => logs.push(line));
  const server = require("../index").listen(0);
  await new Promise((resolve) => server.once("listening", resolve));
  t.after(() => server.close());
  const base = `http://127.0.0.1:${server.address().port}/api`;

  for (const { method, path } of closed) {
    const url = path.replace(/:\w+/g, "9876543210");
    // Also try spellings that Express treats as the same address.
    for (const address of [url, `${url}/`, url.toUpperCase()]) {
      const response = await fetch(`${base}${address}?phone=9876543210`, {
        method,
        headers: { "Content-Type": "application/json" },
        body: method === "GET" ? undefined : JSON.stringify({ phone: "9876543210" }),
      });
      assert.equal(response.status, 410, `${method} ${address}`);
      assert.equal((await response.json()).success, false);
    }
  }
  assert.equal(logs.length, closed.length * 3);
  assert.ok(logs.every((line) => !line.includes("9876543210")));
  assert.equal(db.reads.length, 0);
});
