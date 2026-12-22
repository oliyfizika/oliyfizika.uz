// ==========================================================================
// Sozlamalar → Telegram: saytdagi hisobni (Google yoki email) Telegram'ga ulash.
//
// Brauzerda: telegramAuth { mode: "link-code" } bir martalik t.me havolasini beradi, bot tasdiq so'raydi.
// Mini App ichida Telegram bilan ochilgan (tg_) hisobda: ulash brauzerda bajariladi — yo'riqnoma ochiladi.
// users/{uid} ga client hech narsa yozmaydi (telegramId ni faqat Cloud Function yozadi).
// ==========================================================================

import { getSessionState, refreshProfile } from "../core/session.js";
import { TELEGRAM_AUTH_URL, looksLikeTelegram, openGoogleGuide } from "./mini-app.js";

const ERRORS = {
  "bad-mode": "Telegram’ni ulash hozircha ishga tushmagan. Birozdan so‘ng qayta urinib ko‘ring.",
  "no-session": "Sessiya muddati tugagan. Hisobdan chiqib, qayta kiring.",
};

async function requestLink(user) {
  const res = await fetch(TELEGRAM_AUTH_URL, {
    method: "POST",
    headers: { "Content-Type": "application/json", Authorization: `Bearer ${await user.getIdToken()}` },
    body: JSON.stringify({ mode: "link-code" }),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok || !/^https:\/\/t\.me\//.test(data.url || "")) throw Object.assign(new Error(data.error || `HTTP ${res.status}`), { code: data.error });
  return data.url;
}

/** @param {{ section: HTMLElement, setMessage: Function, setLoading: Function }} opts */
export function initTelegramSection({ section, setMessage, setLoading }) {
  const text = section.querySelector("[data-tg-text]");
  const button = section.querySelector("[data-tg-link]");
  const label = section.querySelector("[data-tg-label]");
  const msg = section.querySelector("[data-tg-msg]");
  const isTemp = (state) => Boolean(state.user?.uid.startsWith("tg_"));
  let waiting = false;

  button.addEventListener("click", async () => {
    const state = getSessionState();
    if (state.status !== "authenticated" || !state.user) return;
    setMessage(msg, "");
    if (isTemp(state)) { openGoogleGuide(); return; }
    setLoading(button, true);
    try {
      const url = await requestLink(state.user);
      waiting = true;
      setMessage(msg, "Telegram’da bot ochiladi: «Start», so‘ng «Ha, ulash» tugmasini bosing. Havola 10 daqiqa amal qiladi.", "info");
      location.assign(url);
    } catch (error) {
      console.warn("[telegram] link-code:", error?.code || error);
      setMessage(msg, ERRORS[error?.code] || "Havola olinmadi. Internet aloqasini tekshirib, qayta urinib ko‘ring.", "error");
    } finally {
      setLoading(button, false);
    }
  });

  // Botda tasdiqlab qaytganda holat yangilanadi
  document.addEventListener("visibilitychange", async () => {
    if (document.visibilityState !== "visible" || !waiting) return;
    await refreshProfile().catch(() => {});
    if (getSessionState().profile?.telegramId) {
      waiting = false;
      setMessage(msg, "Telegram ulandi. Endi bot ichidagi ilova shu hisobingiz bilan ochiladi.", "success");
    }
  });

  return function render(state) {
    const authed = state.status === "authenticated" && Boolean(state.user);
    button.disabled = !authed || !state.profileLoaded;
    // Mini App ichida oddiy hisob o'zi ulanadi — tugma kerak emas.
    button.hidden = authed && !isTemp(state) && looksLikeTelegram();
    if (!authed) {
      waiting = false;
      setMessage(msg, "");
    }
    const linked = authed && Boolean(state.profile?.telegramId);
    const username = state.profile?.telegramUsername;
    if (authed && isTemp(state)) {
      text.textContent = "Siz Telegram orqali ochilgan alohida hisobdasiz. Saytda Google hisobingiz bo‘lsa, uni ulang: natijalaringiz va ruxsatlaringiz shu yerda ham ochiladi.";
      label.textContent = "Google hisobimni ulash";
    } else if (linked) {
      text.textContent = `Ulangan${username ? `: @${username}` : ""}. Bot ichidagi ilova shu hisobingiz bilan ochiladi.`;
      label.textContent = "Boshqa Telegram’ni ulash";
    } else {
      text.textContent = "Bir marta ulang, keyin bot ichidagi ilova shu hisobingiz bilan parolsiz ochiladi.";
      label.textContent = "Telegram’ni ulash";
    }
  };
}
