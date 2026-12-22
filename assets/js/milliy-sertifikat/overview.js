// ==========================================================================
// Milliy sertifikat — umumiy sahifa (milliy-sertifikat/milliy-sertifikat.html).
// Faqat ikonlar va haqiqiy sonlar: testlar soni mock-testlar/data/tests.json va import qilingan
// (draft bo'lmagan) testlar ro'yxatidan olinadi (savollar bu sahifada YUKLANMAYDI). Ruxsat tekshiruvi — mavjud milliy-sertifikat-access.js.
// ==========================================================================

import { icon } from "../ui/icons.js";
import { t, currentLang } from "../core/i18n.js";
import { KINDS, testKind, visibleEntries } from "../../../milliy-sertifikat/mock-testlar/js/test-kind.js";
import { listImportedTests } from "../../../milliy-sertifikat/mock-testlar/js/remote-test.js";

document.querySelectorAll("[data-icon]").forEach((el) => { el.innerHTML = icon(el.dataset.icon); });

const KIND_TEXT = {
  real: { icon: "clipboard", title: () => t("ms.kind.real", "Haqiqiy imtihonda tushgan testlar"), lead: () => t("ms.kind.realLead", "Milliy sertifikat imtihonlarida tushgan savollar, o‘tkazilgan sanasi bilan.") },
  expert: { icon: "certificate", title: () => t("ms.kind.expert", "Mutaxassislar tomonidan tayyorlangan testlar"), lead: () => t("ms.kind.expertLead", "Imtihon formatida tuzilgan mashq testlari.") },
};

/** Test turlari kartalari: har biri katalogni shu tur tanlangan holda ochadi. */
function renderKinds(list) {
  const box = document.querySelector("[data-test-kinds]");
  box.innerHTML = KINDS.map((kind) => {
    const n = list.filter((x) => testKind(x) === kind).length;
    const text = KIND_TEXT[kind];
    return n ? `
    <li><a class="of-card of-ms-kind of-ms-kind--${kind}" href="mock-testlar/?tur=${kind}" data-kind="${kind}">
      <span class="of-ms-card__icon" aria-hidden="true">${icon(text.icon)}</span>
      <span class="of-ms-kind__body"><b>${text.title()}</b><span>${text.lead()}</span></span>
      <span class="of-badge of-badge--${kind === "real" ? "green" : "blue"}">${t("ms.cat.count", `${n} ta test`, { n })}</span>
      ${icon("chevronRight")}
    </a></li>` : "";
  }).join("");
  box.hidden = false;
}

async function renderSummary() {
  const box = document.querySelector("[data-tests-summary]");
  try {
    const res = await fetch(new URL("mock-testlar/data/tests.json", location.href), { cache: "no-cache" });
    if (!res.ok) throw new Error(String(res.status));
    const data = await res.json();
    const repo = Array.isArray(data?.tests) ? data.tests : [];
    const imported = (await listImportedTests().catch(() => [])).filter((m) => !repo.some((x) => x.id === m.id));
    const list = [...visibleEntries(repo), ...imported];
    if (!list.length) { box.textContent = t("ms.summary.none", "Hozircha interaktiv testlar yo‘q."); return; }
    box.textContent = t("ms.summary.count", `${list.length} ta interaktiv mock test mavjud. Natijalar va javoblaringiz shu qurilmada saqlanadi.`, { n: list.length });
    const facts = document.querySelector("[data-solve-facts]");
    const li = document.createElement("li");
    li.innerHTML = t("ms.fact.tests", `<b>${list.length}</b> ta test`, { n: list.length });
    facts.prepend(li);
    renderKinds(list);
  } catch (error) {
    console.error("[milliy-sertifikat] testlar ro'yxati:", error);
    box.textContent = t("ms.summary.error", "Testlar ro‘yxatini yuklab bo‘lmadi.");
  }
}

renderSummary();

// Ruxsat xabarlari milliy-sertifikat-access.js tomonidan o'zbekcha yoziladi (u fayl o'zgartirilmaydi);
// bu yerda faqat ko'rinadigan matn tanlangan tilga o'giriladi.
if (currentLang !== "uz") {
  const msg = document.querySelector("#mockTestsAccessMessage");
  const MAP = {
    "Mock testlar uchun tizimga kiring va ruxsatga ega bo‘ling.": "ms.access.login",
    "Mock testlar faqat ruxsat berilgan foydalanuvchilar uchun ochiq.": "ms.access.denied",
    "Ruxsatni tekshirib bo‘lmadi. Iltimos, keyinroq urinib ko‘ring.": "ms.access.error",
  };
  if (msg) {
    new MutationObserver(() => {
      const key = MAP[msg.textContent.trim()];
      if (key) msg.textContent = t(key, msg.textContent);
    }).observe(msg, { childList: true, characterData: true, subtree: true });
  }
}
