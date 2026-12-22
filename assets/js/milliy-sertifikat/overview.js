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

/** Har bir tur kartasida testlar soni (topilmasa — yorliq ko'rsatilmaydi). */
async function renderCounts() {
  try {
    const res = await fetch(new URL("mock-testlar/data/tests.json", location.href), { cache: "no-cache" });
    if (!res.ok) throw new Error(String(res.status));
    const data = await res.json();
    const repo = Array.isArray(data?.tests) ? data.tests : [];
    const imported = (await listImportedTests().catch(() => [])).filter((m) => !repo.some((x) => x.id === m.id));
    const list = [...visibleEntries(repo), ...imported];
    KINDS.forEach((kind) => {
      const n = list.filter((x) => testKind(x) === kind).length;
      const box = document.querySelector(`[data-kind-facts="${kind}"]`);
      if (!n || !box) return;
      box.innerHTML = `<li>${t("ms.fact.tests", `<b>${n}</b> ta test`, { n })}</li>`;
      box.hidden = false;
    });
  } catch (error) {
    console.error("[milliy-sertifikat] testlar ro'yxati:", error);
  }
}

renderCounts();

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
