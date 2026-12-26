// A small in-memory stand-in for Firestore, enough to run the real API offline.
// Every query is recorded in `reads`, with how many documents it returned.

function compare(a, b) {
  if (typeof a !== typeof b) return typeof a < typeof b ? -1 : 1;
  return a < b ? -1 : a > b ? 1 : 0;
}

function createFakeFirestore(seed = {}) {
  const collections = new Map(
    Object.entries(seed).map(([path, docs]) => [
      path,
      new Map(Object.entries(docs)),
    ]),
  );
  const reads = [];
  let nextId = 1;

  const docsIn = (path) => {
    if (!collections.has(path)) collections.set(path, new Map());
    return collections.get(path);
  };

  const snapshotOf = (ref, data) => ({
    id: ref.id,
    ref,
    exists: data !== undefined,
    data: () => (data === undefined ? undefined : { ...data }),
    get: (field) => (data ? data[field] : undefined),
  });

  function docRef(path, id) {
    const ref = {
      id,
      path: `${path}/${id}`,
      get: async () => snapshotOf(ref, docsIn(path).get(id)),
      set: async (data, options = {}) => {
        const old = options.merge ? docsIn(path).get(id) : {};
        docsIn(path).set(id, { ...old, ...data });
      },
      update: async (data) => {
        if (!docsIn(path).has(id)) throw new Error(`NOT_FOUND: ${path}/${id}`);
        docsIn(path).set(id, { ...docsIn(path).get(id), ...data });
      },
      delete: async () => docsIn(path).delete(id),
      collection: (name) => query(`${path}/${id}/${name}`),
    };
    return ref;
  }

  function query(path, state = { filters: [], orders: [] }) {
    const extend = (change) => query(path, { ...state, ...change });

    const matches = () => {
      const valueOf = (id, data, field) =>
        field === "__name__" ? id : data[field];
      let rows = [...docsIn(path)].filter(([id, data]) =>
        state.filters.every(([field, op, expected]) => {
          const value = valueOf(id, data, field);
          if (op === "in") return expected.includes(value);
          // Like Firestore, text never matches a number.
          if (value === undefined || typeof value !== typeof expected) {
            return false;
          }
          const order = compare(value, expected);
          return op === "==" ? order === 0 : op === ">=" ? order >= 0 : order <= 0;
        }),
      );
      rows = rows.filter(([id, data]) =>
        state.orders.every(([field]) => valueOf(id, data, field) !== undefined),
      );
      rows.sort(([idA, a], [idB, b]) => {
        for (const [field, direction] of state.orders) {
          const order = compare(valueOf(idA, a, field), valueOf(idB, b, field));
          if (order) return direction === "desc" ? -order : order;
        }
        return 0;
      });
      const position = (id, data, bound) => {
        for (let i = 0; i < bound.length; i += 1) {
          const [field, direction] = state.orders[i];
          const order = compare(valueOf(id, data, field), bound[i]);
          if (order) return direction === "desc" ? -order : order;
        }
        return 0;
      };
      const { after, from, to } = state;
      rows = rows.filter(
        ([id, data]) =>
          (!after || position(id, data, after) > 0) &&
          (!from || position(id, data, from) >= 0) &&
          (!to || position(id, data, to) <= 0),
      );
      return rows;
    };

    return {
      doc: (id) => docRef(path, id || `auto_${nextId++}`),
      add: async (data) => {
        const ref = docRef(path, `auto_${nextId++}`);
        await ref.set(data);
        return ref;
      },
      where: (...filter) => extend({ filters: [...state.filters, filter] }),
      orderBy: (field, direction = "asc") =>
        extend({ orders: [...state.orders, [field, direction]] }),
      limit: (limit) => {
        if (!Number.isInteger(limit)) throw new Error("limit must be an integer");
        return extend({ limit });
      },
      offset: (offset) => extend({ offset }),
      select: (...fields) => extend({ fields }),
      startAt: (...from) => extend({ from }),
      endAt: (...to) => extend({ to }),
      startAfter: (...after) => {
        const first = after[0];
        const values =
          first && typeof first.data === "function"
            ? state.orders.map(([field]) => first.get(field))
            : after;
        return extend({ after: values });
      },
      count: () => ({
        get: async () => {
          const count = matches().length;
          return { data: () => ({ count }) };
        },
      }),
      get: async () => {
        const start = state.offset || 0;
        const end = state.limit === undefined ? undefined : start + state.limit;
        const docs = matches()
          .slice(start, end)
          .map(([id, data]) => {
            const picked = state.fields
              ? Object.fromEntries(
                  state.fields.filter((f) => f in data).map((f) => [f, data[f]]),
                )
              : data;
            return snapshotOf(docRef(path, id), picked);
          });
        reads.push({ path, ...state, returned: docs.length });
        return {
          docs,
          size: docs.length,
          empty: docs.length === 0,
          forEach: (fn) => docs.forEach(fn),
        };
      },
    };
  }

  return {
    collection: (name) => query(name),
    all: (path) => [...docsIn(path)].map(([id, data]) => ({ id, ...data })),
    reads,
  };
}

module.exports = { createFakeFirestore };
