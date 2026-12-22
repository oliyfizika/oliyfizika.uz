"use strict";
// Sinov uchun oddiy xotiradagi Firestore (faqat bot ishlatadigan metodlar).
const { FieldValue } = require("firebase-admin/firestore");

const DEL = FieldValue.delete();
const isDel = (v) => v && typeof v.isEqual === "function" && v.isEqual(DEL);
const isTs = (v) => v && typeof v.isEqual === "function" && !isDel(v) && v.constructor && v.constructor.name.includes("ServerTimestamp");

function fakeDb() {
  const store = new Map(); // "col/id" -> data
  let seq = 0;
  const snap = (path, data) => ({
    id: path.split("/")[1], exists: data !== undefined, data: () => (data === undefined ? undefined : structuredClone2(data)),
    get: (k) => (data === undefined ? undefined : data[k]),
  });
  const structuredClone2 = (o) => Object.fromEntries(Object.entries(o).map(([k, v]) => [k, v]));
  const apply = (cur, patch, merge) => {
    const out = merge ? { ...cur } : {};
    for (const [k, v] of Object.entries(patch)) {
      if (isDel(v)) delete out[k];
      else out[k] = isTs(v) ? { toMillis: () => Date.now(), _server: true } : v;
    }
    return out;
  };
  const docRef = (col, id) => {
    const path = `${col}/${id}`;
    return {
      id, path,
      get: async () => snap(path, store.get(path)),
      set: async (d, o = {}) => { store.set(path, apply(store.get(path) || {}, d, o.merge === true)); },
      create: async (d) => { if (store.has(path)) throw Object.assign(new Error("already exists"), { code: 6 }); store.set(path, apply({}, d, false)); },
      update: async (d) => { if (!store.has(path)) throw new Error("no doc " + path); store.set(path, apply(store.get(path), d, true)); },
      delete: async () => { store.delete(path); },
    };
  };
  const query = (col, filters = [], lim = Infinity) => ({
    where: (f, op, v) => query(col, [...filters, [f, op, v]], lim),
    limit: (n) => query(col, filters, n),
    get: async () => {
      const docs = [...store.entries()].filter(([p]) => p.startsWith(col + "/"))
        .filter(([, d]) => filters.every(([f, op, v]) => {
          if (op === "==") return d[f] === v;
          if (op === "in") return v.includes(d[f]);
          const [a, b] = [d[f]?.toMillis?.(), v?.toMillis?.()];
          if (a === undefined || b === undefined) return false;
          return op === ">=" ? a >= b : op === ">" ? a > b : op === "<=" ? a <= b : false;
        }))
        .slice(0, lim).map(([p, d]) => snap(p, d));
      return { docs, size: docs.length, empty: !docs.length };
    },
  });
  return {
    _store: store,
    collection: (col) => ({
      doc: (id) => docRef(col, id || `auto${String(++seq).padStart(12, "0")}`),
      where: (f, op, v) => query(col, [[f, op, v]]),
      get: () => query(col).get(),
    }),
    runTransaction: async (fn) => {
      const writes = [];
      const tx = {
        get: (ref) => ref.get(),
        update: (ref, d) => writes.push(() => ref.update(d)),
        set: (ref, d, o) => writes.push(() => ref.set(d, o)),
        delete: (ref) => writes.push(() => ref.delete()),
      };
      const out = await fn(tx);
      for (const w of writes) await w();
      return out;
    },
  };
}
module.exports = { fakeDb };
