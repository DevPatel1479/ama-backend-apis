const MAX_RESULTS_PER_QUERY = 50;
const PHONE_FIELDS = ["mobile", "phone", "number"];

/**
 * Runs the searches for one lead lookup and returns their snapshots.
 * - Only digits and phone symbols (4+ digits): phone fields only.
 * - Letters, or fewer than 4 digits: name only.
 * - Letters with 4+ digits: both, so mixed searches still find everything.
 */
function runLeadSearch(createBaseQuery, search) {
  const queries = [];
  const run = (query) =>
    queries.push(query.limit(MAX_RESULTS_PER_QUERY).get());

  const searchLower = search.toLowerCase().trim();
  const digits = searchLower.replace(/\D/g, "");
  const searchPhones = digits.length >= 4;
  const isPhoneOnly = searchPhones && /^[\d\s+().-]+$/.test(searchLower);

  if (searchPhones) {
    const num = Number(digits);
    // Phones are stored as numbers in some leads and as text in others.
    PHONE_FIELDS.forEach((field) =>
      run(createBaseQuery().where(field, "==", num)),
    );

    if (digits.length < 10) {
      const scale = Math.pow(10, 10 - digits.length);
      const min = num * scale;
      PHONE_FIELDS.forEach((field) =>
        run(
          createBaseQuery()
            .where(field, ">=", min)
            .where(field, "<=", min + scale - 1),
        ),
      );
    }

    PHONE_FIELDS.forEach((field) =>
      run(
        createBaseQuery()
          .where(field, ">=", digits)
          .where(field, "<=", digits + "\uf8ff"),
      ),
    );
  }

  if (!isPhoneOnly) {
    const terms = new Set([
      search,
      searchLower,
      searchLower.charAt(0).toUpperCase() + searchLower.slice(1),
      searchLower.toUpperCase(),
    ]);
    terms.forEach((term) =>
      run(
        createBaseQuery()
          .where("name", ">=", term)
          .where("name", "<=", term + "\uf8ff"),
      ),
    );
  }

  return Promise.all(queries);
}

module.exports = { runLeadSearch };
