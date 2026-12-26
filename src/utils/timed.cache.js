// Remembers the result of `load` for `maxAgeMs`. Requests that arrive while it is
// loading share that one load. A failed load is not remembered.
function createTimedCache(load, maxAgeMs, now = Date.now) {
  let entry = null;

  return function get() {
    if (entry && now() - entry.startedAt < maxAgeMs) return entry.value;

    const current = { startedAt: now(), value: load() };
    entry = current;
    current.value.catch(() => {
      if (entry === current) entry = null;
    });
    return current.value;
  };
}

module.exports = { createTimedCache };
