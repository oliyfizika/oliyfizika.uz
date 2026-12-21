// ==========================================================================
// «Ruxsat olish» oynasi: foydalanuvchi aynan nima uchun to'lashini ko'radi (mahsulotlar admin panelda boshqariladi),
// keyin Telegram botga o'tib, rekvizitni oladi va chekni yuboradi. Ruxsatni owner Telegram'da tasdiqlaydi.
// Ruxsat tizimining o'zi (mockTestsAccess / attestationAccess) o'zgarmaydi — bu faqat «ruxsat yo'q» holatidagi tugma.
// ==========================================================================

import { tr } from "../core/i18n.js";
import { openModal } from "../ui/modal.js";
import { whenReady, loadFirebase } from "../core/session.js";

const DEFAULT_BOT = "Oliy_fizikaBot";

function priceText(n) {
  return `${Math.round(Number(n) || 0).toString().replace(/\B(?=(\d{3})+(?!\d))/g, " ")} ${tr("so‘m")}`;
}
function durationText(days) {
  return days > 0 ? tr("{n} kun", { n: days }) : tr("muddatsiz");
}

function openBot(botUsername, productId) {
  const url = `https://t.me/${botUsername}?start=pay_${productId}`;
  const wa = window.Telegram?.WebApp;
  if (wa?.initData && typeof wa.openTelegramLink === "function") wa.openTelegramLink(url);
  else window.open(url, "_blank", "noopener");
}

/** @param {{ grants?: "mockTestsAccess"|"attestationAccess"|null }} opts  grants — faqat shu ruxsatni beradigan mahsulotlar */
export async function openAccessOffer({ grants = null } = {}) {
  const state = await whenReady();
  if (!state.user) {
    window.OFShell?.openAuth?.("login");
    return;
  }

  let products = [];
  let botUsername = DEFAULT_BOT;
  try {
    const fb = await loadFirebase();
    const { collection, query, where, getDocs, doc, getDoc } = fb.fsSdk;
    const [snap, settings] = await Promise.all([
      getDocs(query(collection(fb.db, "paymentProducts"), where("active", "==", true))),
      getDoc(doc(fb.db, "paymentSettings", "main")),
    ]);
    products = snap.docs.map((d) => ({ id: d.id, ...d.data() })).filter((p) => !grants || p.grants === grants)
      .sort((a, b) => (a.order ?? 0) - (b.order ?? 0));
    if (settings.exists() && /^[A-Za-z0-9_]{5,32}$/.test(settings.data().botUsername || "")) botUsername = settings.data().botUsername;
  } catch (error) {
    console.error("[payments] mahsulotlarni o'qib bo'lmadi:", error);
  }

  const content = document.createElement("div");
  content.className = "of-offer";
  if (!products.length) {
    const p = document.createElement("p");
    p.textContent = tr("Hozircha to‘lov uchun mahsulot yo‘q. Savollar uchun Telegram: @oliyfizika_uz");
    content.append(p);
    openModal({ title: tr("Ruxsat olish"), content, iconName: "key", actions: [{ label: tr("Yopish"), onClick: (e, api) => api.close() }] });
    return;
  }

  let selected = products[0].id;
  const list = document.createElement("div");
  list.setAttribute("role", "radiogroup");
  list.className = "of-offer__list";
  products.forEach((p, i) => {
    const label = document.createElement("label");
    label.className = "of-offer__item";
    label.style.cssText = "display:flex;gap:10px;align-items:flex-start;padding:12px;border:1px solid var(--of-border);border-radius:12px;margin-bottom:8px;cursor:pointer";
    const input = document.createElement("input");
    input.type = "radio";
    input.name = "of-offer";
    input.value = p.id;
    input.checked = i === 0;
    input.addEventListener("change", () => { selected = p.id; });
    const text = document.createElement("span");
    const title = document.createElement("b");
    title.textContent = p.title;
    const meta = document.createElement("span");
    meta.style.cssText = "display:block;color:var(--of-text-2);font-size:.9em";
    meta.textContent = `${priceText(p.price)} · ${tr("ruxsat muddati")}: ${durationText(p.durationDays)}`;
    text.append(title, meta);
    if (p.description) {
      const desc = document.createElement("span");
      desc.style.cssText = "display:block;font-size:.9em";
      desc.textContent = p.description;
      text.append(desc);
    }
    label.append(input, text);
    list.append(label);
  });
  const how = document.createElement("p");
  how.style.cssText = "color:var(--of-text-2);font-size:.9em;margin-top:8px";
  how.textContent = tr("Tugmani bossangiz, Telegram bot ochiladi: u to‘lov rekvizitini yuboradi. To‘lovdan so‘ng chek rasmini botga yuboring — tekshirilgach, ruxsat ochiladi.");
  content.append(list, how);

  openModal({
    title: tr("Ruxsat olish"),
    text: tr("Nima uchun to‘layotganingizni tanlang."),
    iconName: "key",
    content,
    actions: [
      { label: tr("Botga o‘tish va chekni yuborish"), variant: "primary", onClick: () => openBot(botUsername, selected) },
      { label: tr("Yopish"), onClick: (e, api) => api.close() },
    ],
  });
}

/** «Ruxsat yo'q» xabari yoniga tugma qo'shadi. */
export function mountAccessOfferButton(container, { grants = null } = {}) {
  if (!container || container.querySelector("[data-access-offer]")) return null;
  const btn = document.createElement("button");
  btn.type = "button";
  btn.className = "of-btn of-btn--primary";
  btn.dataset.accessOffer = "";
  btn.textContent = tr("Ruxsat olish");
  btn.addEventListener("click", () => openAccessOffer({ grants }));
  container.append(btn);
  return btn;
}
