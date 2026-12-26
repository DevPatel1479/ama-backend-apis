// Query pages, community search, the weekly client count and user lookup.
const test = require("node:test");
const assert = require("node:assert/strict");
const { createFakeFirestore } = require("./helpers/fake.firestore");
const { createTimedCache } = require("../src/utils/timed.cache");
const { createQuestionSearch } = require("../src/utils/question.search");
const { findUserByPhone } = require("../src/utils/find.user");

// Newest first: q00 (time 100), then q01-q05 in one second, q06-q08 in another...
const times = [100, 90, 90, 90, 90, 90, 80, 80, 80, 70, 60, 50];
const queries = Object.fromEntries(
  times.map((submitted_at, i) => [
    `q${String(i).padStart(2, "0")}`,
    { submitted_at, status: i % 2 ? "resolved" : "pending", query: `query ${i}` },
  ]),
);
const main = createFakeFirestore({
  allQueries: queries,
  "queries/919000000001/userQueries": queries,
  login_users: {
    919000000001: { role: "client", phone: "919000000001", start_date: "2026-01-03" },
    919000000002: { role: "client", phone: "919000000002", start_date: "2026-01-10" },
    919000000003: { role: "client", phone: "919000000003", start_date: "bad date" },
    919000000004: { role: "client", phone: "919000000004" },
  },
});
function mock(path, exports) {
  const id = require.resolve(path);
  require.cache[id] = { id, filename: id, loaded: true, exports };
}
mock("../src/config/firebase", { db: main, bucket: {}, admin: {} });
mock("../src/config/crmFirebase", { getCrmDb: () => main });
mock("../src/config/amaFirebase", { getAmaDb: () => main });

let server;
let base;
test.before(async () => {
  server = require("../index").listen(0);
  await new Promise((resolve) => server.once("listening", resolve));
  base = `http://127.0.0.1:${server.address().port}/api`;
});
test.after(() => server.close());

test("every query appears exactly once, whatever the page size", async () => {
  for (const who of ["", "&role=client&phone=9000000001"]) {
    for (const status of ["", "pending", "resolved"]) {
      const expected = Object.keys(queries)
        .filter((id) => !status || queries[id].status === status)
        .sort();
      for (let limit = 1; limit <= 13; limit += 1) {
        const seen = [];
        let cursor = null;
        do {
          const url =
            `${base}/query/get-query?limit=${limit}${who}` +
            (status ? `&status=${status}` : "") +
            (cursor ? `&lastSubmittedAt=${cursor}` : "");
          const page = await (await fetch(url)).json();
          // The app treats a page shorter than its limit as the last one.
          if (page.nextPageCursor) assert.ok(page.queries.length >= limit);
          assert.ok(page.queries.length > 0);
          seen.push(...page.queries.map((q) => q.id));
          cursor = page.nextPageCursor;
        } while (cursor);
        assert.deepEqual([...seen].sort(), expected, `${who} ${status} ${limit}`);
        const order = seen.map((id) => queries[id].submitted_at);
        assert.deepEqual(order, [...order].sort((a, b) => b - a));
      }
    }
  }
});

test("search finds words anywhere, in any case, newest first", async () => {
  let time = 1_000_000;
  const db = createFakeFirestore({
    questions: {
      a: { content: "How do I settle my loan?", timestamp: 1, answer: null },
      b: { content: "LOAN harassment calls", timestamp: 3, answer: null },
      c: { content: "Can I settle a credit card?", timestamp: 2, answer: null },
      d: { timestamp: 4 },
    },
  });
  const search = createQuestionSearch(() => db, () => time);
  const ids = async (term, limit = 10, afterId) =>
    (await search({ term, limit, afterId })).results.map((q) => q.id);

  assert.deepEqual(await ids("How"), ["a"]);
  assert.deepEqual(await ids("loan"), ["b", "a"]);
  assert.deepEqual(await ids("  LOAN   settle "), ["a"]);
  assert.deepEqual(await ids("nothing"), []);

  const first = await search({ term: "loan", limit: 1 });
  assert.deepEqual([first.results[0].id, first.hasMore], ["b", true]);
  const second = await search({ term: "loan", limit: 1, afterId: "b" });
  assert.deepEqual([second.results[0].id, second.hasMore], ["a", false]);

  // New questions, new answers and deletions show up at once.
  const questions = db.collection("questions");
  await questions.doc("e").set({ content: "New loan question", timestamp: 5 });
  await questions.doc("a").update({ answer: { content: "Like this" } });
  await questions.doc("b").delete();
  const { results } = await search({ term: "loan", limit: 2 });
  assert.deepEqual(results.map((q) => q.id), ["e", "a"]);
  assert.equal(results[1].answer.content, "Like this");

  // The full list is read once, then again only after 30 minutes.
  const fullReads = () => db.reads.filter((r) => r.filters.length === 0).length;
  assert.equal(fullReads(), 1);
  time += 31 * 60 * 1000;
  await ids("loan");
  assert.equal(fullReads(), 2);
});

test("the weekly count is right and is read once for many requests", async () => {
  const get = async () =>
    (await fetch(`${base}/clients/week-count`, { method: "POST" })).json();
  const [one, two] = await Promise.all([get(), get()]);
  assert.deepEqual(one.total_clients_by_week, {
    first_week: 1,
    second_week: 1,
    third_week: 0,
    fourth_week: 1,
  });
  assert.deepEqual(two, one);
  const reads = main.reads.filter((r) => r.path === "login_users" && r.fields);
  assert.equal(reads.length, 1);
});

test("the cache expires, and does not remember a failure", async () => {
  let time = 0;
  let loads = 0;
  let fail = true;
  const get = createTimedCache(
    async () => {
      loads += 1;
      if (fail) throw new Error("offline");
      return loads;
    },
    100,
    () => time,
  );
  await assert.rejects(get(), /offline/);
  fail = false;
  assert.equal(await get(), 2);
  time = 99;
  assert.equal(await get(), 2);
  time = 100;
  assert.equal(await get(), 3);
});

test("users are found directly, or by their phone field", async () => {
  const db = createFakeFirestore({
    login_users: {
      919000000001: { phone: "919000000001", name: "Direct" },
      oldRecord: { phone: "919000000002", name: "Other ID" },
      919000000003: { phone: "919999999999", name: "Different phone" },
    },
  });
  assert.equal((await findUserByPhone(db, "919000000001")).data().name, "Direct");
  assert.equal(db.reads.length, 0);
  assert.equal((await findUserByPhone(db, "919000000002")).data().name, "Other ID");
  assert.equal(await findUserByPhone(db, "919000000003"), null);
  assert.equal(await findUserByPhone(db, "91/x/y"), null);
});
