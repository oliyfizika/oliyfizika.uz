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
//
// Bot tokeni faqat Secret Manager'da: `firebase functions:secrets:set TELEGRAM_BOT_TOKEN`.
// Bog'lanishlar: telegramLinks/{telegramId} = { uid, ... } — faqat server o'qiydi/yozadi.
// ==========================================================================

"use strict";

const { onRequest } = require("firebase-functions/v2/https");
const { defineSecret } = require("firebase-functions/params");
const logger = require("firebase-functions/logger");
const { initializeApp } = require("firebase-admin/app");
const { getAuth } = require("firebase-admin/auth");
const { getFirestore, FieldValue } = require("firebase-admin/firestore");
const { verifyInitData } = require("./telegram-init-data.js");

initializeApp();

const TELEGRAM_BOT_TOKEN = defineSecret("TELEGRAM_BOT_TOKEN");

const ALLOWED_ORIGINS = ["https://oliyfizika.uz", "https://www.oliyfizika.uz"];
const MODES = new Set(["login", "create", "link"]);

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
        return send(res, 200, { status: "ok", token });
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
      if (linkedUid && !linkedUid.startsWith("tg_")) {
        return send(res, 409, { error: "linked-to-other-account" });
      }
      if (uid.startsWith("tg_")) return send(res, 200, { status: "ok", linked: false });
      await db.runTransaction(async (tx) => {
        tx.set(linkRef, { uid, ...tgInfo, linkedAt: FieldValue.serverTimestamp() });
        tx.set(db.collection("users").doc(uid), tgInfo, { merge: true });
      });
      logger.info("Telegram hisobi bog'landi", { tgId, uid, previous: linkedUid || null });
      return send(res, 200, { status: "ok", linked: true });
    } catch (error) {
      logger.error("telegramAuth xatosi", error);
      return send(res, 500, { error: "internal" });
    }
  }
);
