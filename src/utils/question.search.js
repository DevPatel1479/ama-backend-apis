const { createTimedCache } = require("./timed.cache");

const RELOAD_MS = 30 * 60 * 1000;
const CLOCK_MARGIN_MS = 60 * 1000; // server clocks can differ slightly

const toEntry = (doc) => {
  const { content, timestamp } = doc.data();
  return {
    id: doc.id,
    text: String(content || "").toLowerCase(),
    timestamp: Number(timestamp) || 0,
  };
};
const newestFirst = (a, b) =>
  b.timestamp - a.timestamp || (a.id < b.id ? 1 : -1);

// Firestore can't search inside text, so the text of every question is kept in
// memory and searched there. New questions are added before each search, and
// results are read from the database, so answers are current and deleted
// questions never appear.
function createQuestionSearch(getDb, now = Date.now) {
  const questions = () => getDb().collection("questions");

  const loadAll = createTimedCache(
    async () => {
      const snapshot = await questions().select("content", "timestamp").get();
      return new Map(snapshot.docs.map((doc) => [doc.id, toEntry(doc)]));
    },
    RELOAD_MS,
    now,
  );

  async function addNew(entries) {
    const newest = Math.max(0, ...[...entries.values()].map((e) => e.timestamp));
    const snapshot = await questions()
      .where("timestamp", ">=", Math.min(newest, now()) - CLOCK_MARGIN_MS)
      .select("content", "timestamp")
      .get();
    snapshot.docs.forEach((doc) => entries.set(doc.id, toEntry(doc)));
  }

  /** Finds questions containing every word of `term`, newest first. */
  return async function search({ term, limit, afterId }) {
    const entries = await loadAll();
    await addNew(entries);

    const words = term.toLowerCase().split(/\s+/).filter(Boolean);
    let matches = [...entries.values()]
      .filter((entry) => words.every((word) => entry.text.includes(word)))
      .sort(newestFirst);
    if (afterId) {
      const position = matches.findIndex((entry) => entry.id === afterId);
      matches = position < 0 ? [] : matches.slice(position + 1);
    }

    const results = [];
    while (results.length < limit && matches.length > 0) {
      const batch = matches.splice(0, limit - results.length);
      const docs = await Promise.all(
        batch.map((entry) => questions().doc(entry.id).get()),
      );
      docs.forEach((doc) => {
        if (doc.exists) results.push({ id: doc.id, ...doc.data() });
        else entries.delete(doc.id);
      });
    }
    return { results, hasMore: matches.length > 0 };
  };
}

module.exports = { createQuestionSearch };
