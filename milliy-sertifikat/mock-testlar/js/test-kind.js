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

const MONTHS = ["yanvar", "fevral", "mart", "aprel", "may", "iyun", "iyul", "avgust", "sentabr", "oktabr", "noyabr", "dekabr"];

/** Imtihon sanasi: «Haqiqiy imtihon: 13.05.2025, 1-smena» yoki «30-sentabr 2026, 1-smena» → { date: "13.05.2025", shift: 1, sort } yoki null. */
export function examDate(sourceVariant) {
  const text = String(sourceVariant || "").toLowerCase();
  const num = text.match(/(\d{2})\.(\d{2})\.(\d{4})/);
  const word = text.match(/(\d{1,2})-([a-z]+) (\d{4})/);
  const month = word ? MONTHS.indexOf(word[2]) + 1 : 0;
  if (!num && !month) return null;
  const [d, m, y] = num ? num.slice(1) : [word[1].padStart(2, "0"), String(month).padStart(2, "0"), word[3]];
  const shift = Number(text.match(/(\d)-smena/)?.[1]) || 0;
  return { date: `${d}.${m}.${y}`, shift, sort: Number(`${y}${m}${d}${shift}`) };
}

/** Katalogda ko'rinadigan (yashirilmagan) yozuvlar. */
export const visibleEntries = (entries) => (entries || []).filter((e) => e.hidden !== true);
