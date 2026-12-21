// ==========================================================================
// OliyFizika.uz — Telegram Mini App rejimi
//
// Sayt Telegram bot ichida (Mini App) ochilganda:
//   • telegram-web-app.js ulanadi, ilova to'liq balandlikka yoyiladi;
//   • Telegram sarlavha/fon ranglari sayt tokenlariga (--of-*) moslanadi,
//     foydalanuvchi tema tanlamagan bo'lsa Telegram'ning yorug'/qorong'i rejimi olinadi;
//   • Telegram «Orqaga» tugmasi brauzer tarixi bilan ishlaydi;
//   • tashqi havolalar Telegram orqali ochiladi (t.me — Telegram ichida, qolgani brauzerda);
//   • kirish: initData serverda (Cloud Function `telegramAuth`) tekshiriladi va
//     Firebase custom token bilan kiriladi. Email hisob, progress va kirish bayroqlari o'zgarmaydi:
//     email bilan kirgan foydalanuvchining Telegram hisobi o'sha hisobga bog'lanadi.
//
// Oddiy brauzerda bu modul hech narsa qilmaydi (SDK ham yuklanmaydi).
// ==========================================================================

import { tr } from "../core/i18n.js";
import { applyTheme, readPref } from "../core/prefs.js";
import { loadFirebase, onSession, refreshProfile } from "../core/session.js";

export const TELEGRAM_AUTH_URL = "https://europe-west1-oliy-fizika.cloudfunctions.net/telegramAuth";
const SDK_URL = "https://telegram.org/js/telegram-web-app.js";
const FLAG_KEY = "oliyfizika:tg";
const SCHEME_KEY = "oliyfizika:tgScheme";
const ASKED_KEY = "oliyfizika:tgAsked";
const LINK_TRIED_KEY = "oliyfizika:tgLinkTried";

const ss = {
  get(k) { try { return sessionStorage.getItem(k); } catch { return null; } },
  set(k, v) { try { sessionStorage.setItem(k, v); } catch { /* ignore */ } },
};

/** Sahifa Telegram Mini App ichida ochilganmi (SDK yuklanmasdan oldin ham ishlaydi). */
export function looksLikeTelegram() {
  return /[#&]tgWebApp(Data|Version|Platform)=/.test(location.hash) || ss.get(FLAG_KEY) === "1";
}

function loadSdk() {
  if (window.Telegram?.WebApp) return Promise.resolve(window.Telegram.WebApp);
  return new Promise((resolve, reject) => {
    const s = document.createElement("script");
    s.src = SDK_URL;
    s.async = true;
    s.onload = () => (window.Telegram?.WebApp ? resolve(window.Telegram.WebApp) : reject(new Error("no WebApp")));
    s.onerror = () => reject(new Error("Telegram SDK yuklanmadi"));
    document.head.append(s);
  });
}

function cssColor(name, fallback) {
  const v = getComputedStyle(document.documentElement).getPropertyValue(name).trim();
  return /^#[0-9a-f]{6}$/i.test(v) ? v : fallback;
}

function syncColors(wa) {
  try {
    const dark = document.documentElement.dataset.theme === "dark";
    const surface = cssColor("--of-surface", dark ? "#131a28" : "#ffffff");
    const bg = cssColor("--of-bg", dark ? "#0c111c" : "#f8fafc");
    wa.setHeaderColor?.(surface);
    wa.setBackgroundColor?.(bg);
    wa.setBottomBarColor?.(surface);
  } catch { /* eski Telegram versiyalari */ }
}

function applyTelegramTheme(wa) {
  const scheme = wa.colorScheme === "dark" ? "dark" : "light";
  ss.set(SCHEME_KEY, scheme);
  // Foydalanuvchi saytda tema tanlagan bo'lsa — uning tanlovi ustun (prefs.getThemePref).
  if (readPref("theme", null) === null) applyTheme();
  syncColors(wa);
}

function isHome() {
  const root = new URL("../../../", import.meta.url).pathname;
  return location.pathname === root || location.pathname === `${root}index.html`;
}

function bindBackButton(wa) {
  const bb = wa.BackButton;
  if (!bb) return;
  if (isHome()) { bb.hide(); return; }
  bb.show();
  bb.onClick(() => {
    if (history.length > 1) history.back();
    else location.assign(new URL("../../../index.html", import.meta.url).href);
  });
}

function bindLinks(wa) {
  document.addEventListener("click", (event) => {
    if (event.defaultPrevented || event.button !== 0 || event.metaKey || event.ctrlKey) return;
    const a = event.target.closest?.("a[href]");
    if (!a || a.hasAttribute("download")) return;
    let url;
    try { url = new URL(a.href, location.href); } catch { return; }
    if (!/^https?:$/.test(url.protocol)) return;
    if (url.origin === location.origin) {
      // Mini App ichida yangi oyna ochilmaydi — o'sha oynada davom etamiz.
      if (a.target === "_blank") { event.preventDefault(); location.assign(url.href); }
      return;
    }
    event.preventDefault();
    if (url.hostname === "t.me" || url.hostname === "telegram.me") wa.openTelegramLink(url.href);
    else wa.openLink(url.href);
  }, true);
}

// --------------------------------------------------------------------------
// Kirish
// --------------------------------------------------------------------------
async function callAuth(wa, mode, idToken) {
  const headers = { "Content-Type": "application/json" };
  if (idToken) headers.Authorization = `Bearer ${idToken}`;
  const res = await fetch(TELEGRAM_AUTH_URL, {
    method: "POST",
    headers,
    body: JSON.stringify({ initData: wa.initData, mode }),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw Object.assign(new Error(data.error || `HTTP ${res.status}`), { code: data.error, status: res.status });
  return data;
}

async function signInWithToken(token) {
  const fb = await loadFirebase();
  await fb.authSdk.signInWithCustomToken(fb.auth, token);
}

async function askHowToContinue(wa) {
  if (ss.get(ASKED_KEY) === "1") return;
  ss.set(ASKED_KEY, "1");
  const [{ openModal }, { toast }] = await Promise.all([import("../ui/modal.js"), import("../ui/feedback.js")]);
  const name = wa.initDataUnsafe?.user?.first_name || "";
  openModal({
    title: name ? tr("Xush kelibsiz, {name}!", { name }) : tr("Xush kelibsiz!"),
    text: tr("Natijalaringiz saqlanishi uchun hisobga kiring. Saytda hisobingiz bo‘lsa, email va parol bilan kiring — Telegram shu hisobga bog‘lanadi."),
    iconName: "telegram",
    actions: [
      {
        label: tr("Telegram orqali davom etish"),
        variant: "primary",
        onClick: async (event, api) => {
          const btn = event.currentTarget;
          btn.disabled = true;
          try {
            const data = await callAuth(wa, "create");
            await signInWithToken(data.token);
            api.close("done");
            toast(tr("Xush kelibsiz!"));
          } catch (error) {
            console.warn("[telegram] create:", error);
            btn.disabled = false;
            toast(tr("Kirib bo‘lmadi. Birozdan so‘ng qayta urinib ko‘ring."));
          }
        },
      },
      {
        label: tr("Email bilan kirish"),
        onClick: (event, api) => {
          api.close("email");
          window.OFShell?.openAuth("login");
        },
      },
    ],
  });
}

async function linkCurrentAccount(wa, state) {
  const user = state.user;
  if (!user || user.uid.startsWith("tg_")) return;
  if (state.profile?.telegramId === wa.initDataUnsafe?.user?.id) return;
  const key = `${LINK_TRIED_KEY}:${user.uid}`;
  if (ss.get(key) === "1") return;
  ss.set(key, "1");
  try {
    const data = await callAuth(wa, "link", await user.getIdToken());
    if (data.linked) refreshProfile().catch(() => {});
  } catch (error) {
    if (error.code === "linked-to-other-account") {
      const { toast } = await import("../ui/feedback.js");
      toast(tr("Bu Telegram hisobi saytdagi boshqa hisobga bog‘langan."));
    } else {
      console.warn("[telegram] link:", error?.code || error);
    }
  }
}

function bindAuth(wa) {
  if (!wa.initData) return;
  let guestHandled = false;
  onSession(async (state) => {
    if (state.status === "guest" && !guestHandled) {
      guestHandled = true;
      try {
        const data = await callAuth(wa, "login");
        if (data.status === "ok" && data.token) await signInWithToken(data.token);
        else if (data.status === "unlinked") await askHowToContinue(wa);
      } catch (error) {
        console.warn("[telegram] login:", error?.code || error);
      }
    } else if (state.status === "authenticated" && state.profileLoaded) {
      linkCurrentAccount(wa, state);
    }
  });
}

// --------------------------------------------------------------------------
export async function initTelegramMiniApp() {
  if (!looksLikeTelegram()) return null;
  let wa;
  try {
    wa = await loadSdk();
  } catch (error) {
    console.warn("[telegram]", error);
    return null;
  }
  // Haqiqiy Telegram muhiti emas (masalan, havola qo'lda yozilgan) — hech narsa qilmaymiz.
  if (!wa.initData && wa.platform === "unknown") return null;

  ss.set(FLAG_KEY, "1");
  document.documentElement.classList.add("of-tg");
  // URL'dagi #tgWebAppData=... ni tozalaymiz (SDK uni sessionStorage'da saqlab olgan).
  if (/tgWebApp/.test(location.hash)) {
    try { history.replaceState(history.state, "", location.pathname + location.search); } catch { /* ignore */ }
  }

  wa.ready();
  wa.expand?.();
  wa.disableVerticalSwipes?.(); // simulyatsiyalarda sudrash ilovani yopib yubormasin
  applyTelegramTheme(wa);
  wa.onEvent?.("themeChanged", () => applyTelegramTheme(wa));
  document.addEventListener("of:themechange", () => syncColors(wa));

  bindBackButton(wa);
  bindLinks(wa);
  bindAuth(wa);
  return wa;
}
