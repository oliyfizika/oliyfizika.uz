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

/**
 * Haqiqiy imtihon testlariga tartib raqami beradi (joyida): sanasi eng birinchisi №1, bir kunda — smena bo'yicha.
 * Raqam faqat ko'rsatish uchun: id (mock-test-NN), natijalar va import fayllari raqami o'zgarmaydi.
 * Ro'yxatda DRAFT testlar ham bo'lishi shart, aks holda draft olinganda raqamlar siljiydi. Yashirilgan (takror) testlar sanalmaydi.
 * Bosh sahifa karuseli (index.html) raqamlari qo'lda yozilgan — eskiroq imtihon qo'shilsa, ularni ham yangilang.
 * @param {{kind: string, hidden?: boolean, exam?: {sort: number}|null, no?: number}[]} tests
 */
export function numberExams(tests) {
  tests.filter((x) => x.kind === "real" && !x.hidden && x.exam)
    .sort((a, b) => a.exam.sort - b.exam.sort)
    .forEach((x, i) => { x.no = i + 1; });
  return tests;
}

/** «Haqiqiy imtihon №4 (13.05.2025, 1-smena)»; raqam noma'lum bo'lsa — raqamsiz. */
export function examTitle({ exam, no }, t = (key, uz) => uz) {
  const name = no ? t("ms.exam.num", `Haqiqiy imtihon №${no}`, { n: no }) : t("ms.exam.noNum", "Haqiqiy imtihon");
  const shift = exam.shift ? `, ${t("ms.exam.shift", `${exam.shift}-smena`, { n: exam.shift })}` : "";
  return `${name} (${exam.date}${shift})`;
}
