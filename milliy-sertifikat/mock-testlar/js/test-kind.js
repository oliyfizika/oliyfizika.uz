// Mock testlar turi (katalog va admin uchun yagona manba):
//   "real"   — haqiqiy imtihonda tushgan testlar
//   "expert" — mutaxassislar tomonidan tayyorlangan testlar
// Repodagi testlar: data/tests.json yozuvidagi "kind" va "hidden" maydonlari ("hidden" — katalogdan yashirilgan takror test).
// Import qilingan testlar: sourceVariant «Haqiqiy imtihon» bilan boshlansa — "real" (Firestore meta maydonlari o'zgarmaydi).
export const KINDS = ["real", "expert"];

export function testKind({ kind, sourceVariant } = {}) {
  if (KINDS.includes(kind)) return kind;
  return /^haqiqiy imtihon/i.test(String(sourceVariant || "").trim()) ? "real" : "expert";
}

/** Katalogda ko'rinadigan (yashirilmagan) yozuvlar. */
export const visibleEntries = (entries) => (entries || []).filter((e) => e.hidden !== true);
