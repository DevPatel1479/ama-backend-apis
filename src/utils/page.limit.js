const MAX_PAGE_LIMIT = 50;

// Turns the `limit` sent by the caller into a safe page size.
function clampLimit(value, fallback = 10, max = MAX_PAGE_LIMIT) {
  const parsed = parseInt(value, 10);
  if (!Number.isFinite(parsed) || parsed <= 0) return fallback;
  return Math.min(parsed, max);
}

module.exports = { clampLimit, MAX_PAGE_LIMIT };
