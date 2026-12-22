// ==========================================================================
// OliyFizika.uz — Cloud Functions
//
// telegramAuth: Telegram Mini App ichida kirish.
//   Brauzer Telegram bergan initData ni yuboradi -> server bot tokeni bilan imzoni tekshiradi
//   -> Firebase custom token qaytaradi -> sayt signInWithCustomToken() qiladi.
//
// Rejimlar (POST JSON { initData, mode }):
//   login  — Telegram hisobi saytdagi hisobga bog'langan bo'lsa, o'sha hisobga kiradi.
//            Bog'lanmagan bo'lsa { status: "unlinked" } qaytaradi (hech narsa yaratilmaydi).
//   create — yangi hisob ochadi (uid = "tg_<telegram id>"), ismi Telegram'dan olinadi.
//   link   — foydalanuvchi email bilan kirgan bo'lsa (Authorization: Bearer <ID token>),
//            Telegram hisobini o'sha hisobga bog'laydi. Progress va kirish bayroqlari
//            (mockTestsAccess, attestationAccess ...) o'sha uid da qoladi.
//   link-code — brauzerdagi foydalanuvchi (Google yoki email, Authorization: Bearer) uchun bir martalik
//            bot havolasi; initData kerak emas. Ulash botda tasdiqlanadi (telegram-link.js).
//
// Bot tokeni faqat Secret Manager'da: `firebase functions:secrets:set TELEGRAM_BOT_TOKEN`.
// Bog'lanishlar: telegramLinks/{telegramId} = { uid, ... } — faqat server o'qiydi/yozadi.
// ==========================================================================

"use strict";

const crypto = require("node:crypto");
const { onRequest } = require("firebase-functions/v2/https");
const { onSchedule } = require("firebase-functions/v2/scheduler");
const { defineSecret } = require("firebase-functions/params");
const logger = require("firebase-functions/logger");
const { initializeApp } = require("firebase-admin/app");
const { getAuth } = require("firebase-admin/auth");
const { getFirestore, FieldValue, Timestamp } = require("firebase-admin/firestore");
const { verifyInitData } = require("./telegram-init-data.js");
const { createBot, DEFAULT_BOT } = require("./telegram-bot.js");
const { createNotifier } = require("./bot-notify.js");
const { CODE_TTL_MS, isTelegramUid, createLinkCode, linkTelegram } = require("./telegram-link.js");
const { ACCESS_FLAGS } = require("./payments-core.js");

initializeApp();

const TELEGRAM_BOT_TOKEN = defineSecret("TELEGRAM_BOT_TOKEN");
// To'lov boti tokeni: Mini App ochiladigan bot bilan bir xil bot bo'lsa — o'sha token, alohida bot bo'lsa — uning tokeni.
const TELEGRAM_PAY_BOT_TOKEN = defineSecret("TELEGRAM_PAY_BOT_TOKEN");
const TELEGRAM_WEBHOOK_SECRET = defineSecret("TELEGRAM_WEBHOOK_SECRET");

const ALLOWED_ORIGINS = ["https://oliyfizika.uz", "https://www.oliyfizika.uz"];
const MODES = new Set(["login", "create", "link", "link-code"]);

function clip(value, max) {
  return String(value || "").replace(/\s+/g, " ").trim().slice(0, max);
}

function telegramFullName(user) {
  const name = clip([user.first_name, user.last_name].filter(Boolean).join(" "), 100);
  return name || clip(user.username, 100) || "Telegram foydalanuvchisi";
}

function send(res, code, body) {
  res.status(code).json(body);
}

async function uidFromBearer(req) {
  const header = req.get("Authorization") || "";
  const match = header.match(/^Bearer (.+)$/);
  if (!match) return null;
  try {
    const decoded = await getAuth().verifyIdToken(match[1]);
    return decoded.uid;
  } catch {
    return null;
  }
}

exports.telegramAuth = onRequest(
  {
    region: "europe-west1",
    cors: ALLOWED_ORIGINS,
    secrets: [TELEGRAM_BOT_TOKEN],
    maxInstances: 10,
    memory: "256MiB",
  },
  async (req, res) => {
    if (req.method !== "POST") return send(res, 405, { error: "method-not-allowed" });

    const { initData, mode = "login" } = req.body || {};
    if (!MODES.has(mode)) return send(res, 400, { error: "bad-mode" });

    if (mode === "link-code") {
      const uid = await uidFromBearer(req);
      if (!uid) return send(res, 401, { error: "no-session" });
      if (isTelegramUid(uid)) return send(res, 400, { error: "telegram-account" });
      try {
        const db = getFirestore();
        const code = await createLinkCode({ db, uid });
        const settings = await db.collection("paymentSettings").doc("main").get();
        const bot = (settings.exists && settings.get("botUsername")) || DEFAULT_BOT;
        return send(res, 200, { status: "ok", url: `https://t.me/${bot}?start=link_${code}`, expiresInSec: CODE_TTL_MS / 1000 });
      } catch (error) {
        logger.error("link-code xatosi", error);
        return send(res, 500, { error: "internal" });
      }
    }

    let tgUser;
    try {
      tgUser = verifyInitData(initData, TELEGRAM_BOT_TOKEN.value()).user;
    } catch (error) {
      logger.warn("initData rad etildi", { code: error.code });
      return send(res, 401, { error: error.code || "bad-init-data" });
    }

    const db = getFirestore();
    const tgId = String(tgUser.id);
    const linkRef = db.collection("telegramLinks").doc(tgId);
    const tgInfo = {
      telegramId: tgUser.id,
      telegramUsername: clip(tgUser.username, 64),
    };

    try {
      const linkSnap = await linkRef.get();
      const linkedUid = linkSnap.exists ? linkSnap.get("uid") : null;

      if (mode === "login") {
        if (!linkedUid) return send(res, 200, { status: "unlinked" });
        const token = await getAuth().createCustomToken(linkedUid, { tg: true });
        return send(res, 200, { status: "ok", token, uid: linkedUid });
      }

      if (mode === "create") {
        // Avval bog'langan bo'lsa — o'sha hisobga kiradi (dublikat yaratilmaydi).
        const uid = linkedUid || `tg_${tgId}`;
        if (!linkedUid) {
          const userRef = db.collection("users").doc(uid);
          await db.runTransaction(async (tx) => {
            const userSnap = await tx.get(userRef);
            if (!userSnap.exists) {
              tx.set(userRef, {
                fullName: telegramFullName(tgUser),
                firstName: clip(tgUser.first_name, 100),
                lastName: clip(tgUser.last_name, 100),
                email: "",
                xp: 0,
                level: 1,
                fullAccess: false,
                createdAt: FieldValue.serverTimestamp(),
                lastActiveAt: FieldValue.serverTimestamp(),
                ...tgInfo,
              });
            }
            tx.set(linkRef, { uid, ...tgInfo, linkedAt: FieldValue.serverTimestamp() });
          });
        }
        const token = await getAuth().createCustomToken(uid, { tg: true });
        return send(res, 200, { status: "ok", token, created: !linkedUid });
      }

      // mode === "link"
      const uid = await uidFromBearer(req);
      if (!uid) return send(res, 401, { error: "no-session" });
      if (linkedUid === uid) return send(res, 200, { status: "ok", linked: true });
      // Boshqa haqiqiy (email) hisobga bog'langan bo'lsa — jim o'zgartirilmaydi.
      if (linkedUid && !isTelegramUid(linkedUid)) return send(res, 409, { error: "linked-to-other-account" });
      if (isTelegramUid(uid)) return send(res, 200, { status: "ok", linked: false });
      const result = await linkTelegram({ db, uid, tgInfo });
      if (result.error) return send(res, 409, { error: result.error });
      logger.info("Telegram hisobi bog'landi", { tgId, uid, previous: linkedUid || null });
      return send(res, 200, { status: "ok", linked: true });
    } catch (error) {
      logger.error("telegramAuth xatosi", error);
      return send(res, 500, { error: "internal" });
    }
  }
);

// ==========================================================================
// telegramWebhook: to'lov boti (chek qabul qilish, owner tugmalari). setWebhook — functions/scripts/set-webhook.sh.
// Telegram har so'rovda X-Telegram-Bot-Api-Secret-Token yuboradi; mos kelmasa — 401.
// Telegram qayta-qayta urinmasligi uchun ichki xatoda ham 200 qaytariladi (xato jurnalga yoziladi).
// ==========================================================================
function safeEqual(a, b) {
  const x = Buffer.from(String(a));
  const y = Buffer.from(String(b));
  return x.length === y.length && crypto.timingSafeEqual(x, y);
}

exports.telegramWebhook = onRequest(
  { region: "europe-west1", secrets: [TELEGRAM_PAY_BOT_TOKEN, TELEGRAM_WEBHOOK_SECRET], maxInstances: 5, memory: "256MiB" },
  async (req, res) => {
    if (req.method !== "POST") return send(res, 405, { error: "method-not-allowed" });
    if (!safeEqual(req.get("X-Telegram-Bot-Api-Secret-Token") || "", TELEGRAM_WEBHOOK_SECRET.value().trim())) {
      return send(res, 401, { error: "bad-secret" });
    }
    try {
      const bot = createBot({ db: getFirestore(), token: TELEGRAM_PAY_BOT_TOKEN.value().trim(), logger });
      await bot.handleUpdate(req.body);
    } catch (error) {
      logger.error("telegramWebhook xatosi", error);
    }
    res.status(200).send("ok");
  }
);

// ==========================================================================
// expireAccess: har kuni 03:00 (Toshkent) muddati tugagan ruxsatlarni o'chiradi.
// Sayt va Rules'dagi hamma tekshiruvlar oddiy bool bayroqqa tayanadi (mockTestsAccess, attestationAccess) —
// shu sabab ular o'zgarmaydi: muddat tugaganda funksiya bayroqni false qiladi va <bayroq>Until ni o'chiradi.
// Muddatsiz ruxsatda <bayroq>Until maydoni yo'q — unga tegilmaydi.
// ==========================================================================
exports.expireAccess = onSchedule(
  { region: "europe-west1", schedule: "every day 03:00", timeZone: "Asia/Tashkent", secrets: [TELEGRAM_PAY_BOT_TOKEN] },
  async () => {
    const db = getFirestore();
    const bot = createBot({ db, token: TELEGRAM_PAY_BOT_TOKEN.value().trim(), logger });
    for (const flag of ACCESS_FLAGS) {
      const snap = await db.collection("users").where(`${flag}Until`, "<=", Timestamp.now()).limit(400).get();
      for (const doc of snap.docs) {
        await doc.ref.update({ [flag]: false, [`${flag}Until`]: FieldValue.delete() });
        const tgId = doc.get("telegramId");
        if (Number.isSafeInteger(tgId)) {
          await bot.api("sendMessage", {
            chat_id: tgId, parse_mode: "HTML",
            text: "Ruxsat muddatingiz tugadi. Davom ettirish uchun ilovada «Ruxsat olish» tugmasi orqali qayta to‘lov qiling.",
            reply_markup: { inline_keyboard: [[{ text: "OliyFizika.uz ni ochish", web_app: { url: "https://oliyfizika.uz/" } }]] },
          }).catch(() => {});
        }
        logger.info("Ruxsat muddati tugadi", { uid: doc.id, flag });
      }
    }
  }
);

// ==========================================================================
// Bot xabarlari (bot-notify.js): mock sessiya ochildi / yopilmoqda / natija e'lon qilindi — har 5 daqiqada tekshiriladi;
// ruxsat muddati 3 kun ichida tugaydi — har kuni 10:00 (Toshkent).
// ==========================================================================
function notifier() {
  const db = getFirestore();
  const bot = createBot({ db, token: TELEGRAM_PAY_BOT_TOKEN.value().trim(), logger });
  return createNotifier({ db, api: bot.api, logger });
}

exports.notifySessions = onSchedule(
  { region: "europe-west1", schedule: "every 5 minutes", timeZone: "Asia/Tashkent", secrets: [TELEGRAM_PAY_BOT_TOKEN], maxInstances: 1, timeoutSeconds: 540, memory: "256MiB" },
  async () => {
    const n = notifier();
    await n.runSessions();
    await n.runBroadcasts();
  }
);

exports.remindExpiry = onSchedule(
  { region: "europe-west1", schedule: "every day 10:00", timeZone: "Asia/Tashkent", secrets: [TELEGRAM_PAY_BOT_TOKEN], maxInstances: 1, timeoutSeconds: 540, memory: "256MiB" },
  () => notifier().runExpiry()
);
