// ==========================================================================
// Saytdagi (Google yoki email) hisobni Telegram'ga ulash.
//
// Google oynasi Telegram ichida ochilmaydi, shuning uchun ulash brauzerda boshlanadi:
//   1) sayt: telegramAuth { mode: "link-code" } + Firebase ID token -> bir martalik kod (10 daqiqa);
//   2) https://t.me/<bot>?start=link_<kod> -> bot qaysi hisob ekanini ko'rsatib, tasdiq so'raydi;
//   3) foydalanuvchi tasdiqlaydi -> telegramLinks/{telegramId} = { uid } va kod o'chiriladi.
// Shundan keyin Mini App shu hisobga o'zi kiradi.
//
// telegramLinkCodes/{uid} = { hash, expiresAt } — kodning o'zi saqlanmaydi (faqat SHA-256), har hisobda bitta faol kod.
// ==========================================================================

"use strict";

const crypto = require("node:crypto");
const { FieldValue, Timestamp } = require("firebase-admin/firestore");
const { ACCESS_FLAGS } = require("./payments-core.js");

const CODE_TTL_MS = 10 * 60 * 1000;
const CODE_RE = /^[A-Za-z0-9_-]{32}$/;
const isTelegramUid = (uid) => String(uid || "").startsWith("tg_");
const sha256 = (value) => crypto.createHash("sha256").update(value).digest("hex");

/** "link_<kod>" -> kod yoki null. */
function parseLinkArg(arg) {
  const m = String(arg || "").match(/^link_(.+)$/);
  return m && CODE_RE.test(m[1]) ? m[1] : null;
}

/** "sarvar@gmail.com" -> "sa***@gmail.com" */
function maskEmail(email) {
  const [name, domain] = String(email || "").split("@");
  return name && domain ? `${name.slice(0, 2)}***@${domain}` : "";
}

async function createLinkCode({ db, uid, now = Date.now() }) {
  const code = crypto.randomBytes(24).toString("base64url");
  await db.collection("telegramLinkCodes").doc(uid).set({ hash: sha256(code), expiresAt: Timestamp.fromMillis(now + CODE_TTL_MS) });
  return code;
}

/** Amaldagi kod egasining uid si yoki null. */
async function findLinkCode({ db, code, now = Date.now() }) {
  if (!CODE_RE.test(String(code || ""))) return null;
  const snap = await db.collection("telegramLinkCodes").where("hash", "==", sha256(code)).limit(1).get();
  const doc = snap.docs[0];
  return doc && doc.get("expiresAt").toMillis() > now ? doc.id : null;
}

/** Telegram bilan ochilgan vaqtinchalik hisobdagi faol ruxsatlarni asosiy hisobga ko'chirish (uzunroq muddat qoladi). */
function movedAccess(from, to, now) {
  const add = {};
  const clear = {};
  for (const flag of ACCESS_FLAGS) {
    const until = (u) => (u[`${flag}Until`] ? u[`${flag}Until`].toMillis() : Infinity);
    const active = (u) => u[flag] === true && until(u) > now;
    if (!active(from)) continue;
    clear[flag] = false;
    clear[`${flag}Until`] = FieldValue.delete();
    if (active(to) && until(to) >= until(from)) continue;
    add[flag] = true;
    add[`${flag}Until`] = until(from) === Infinity ? FieldValue.delete() : from[`${flag}Until`];
  }
  return { add, clear };
}

/**
 * Telegram hisobini uid ga bog'laydi.
 * @param {string} [args.code]  berilsa — shu tranzaksiyada qayta tekshiriladi va o'chiriladi (bir martalik)
 * @param {boolean} [args.replace]  boshqa sayt hisobiga bog'langan bo'lsa ham almashtirish (faqat foydalanuvchi tasdiqlaganda)
 * @returns {Promise<{ ok: true, previous: string|null } | { error: "expired"|"no-user"|"linked-to-other-account" }>}
 */
async function linkTelegram({ db, uid, tgInfo, code, replace = false, now = Date.now() }) {
  const linkRef = db.collection("telegramLinks").doc(String(tgInfo.telegramId));
  const userRef = db.collection("users").doc(uid);
  const codeRef = db.collection("telegramLinkCodes").doc(uid);
  return db.runTransaction(async (tx) => {
    const linkSnap = await tx.get(linkRef);
    const userSnap = await tx.get(userRef);
    const previous = linkSnap.exists ? linkSnap.get("uid") : null;
    const changed = Boolean(previous) && previous !== uid;
    const prevRef = changed ? db.collection("users").doc(previous) : null;
    const prevSnap = prevRef ? await tx.get(prevRef) : null;
    if (code) {
      const codeSnap = await tx.get(codeRef);
      if (!codeSnap.exists || codeSnap.get("hash") !== sha256(code) || codeSnap.get("expiresAt").toMillis() <= now) return { error: "expired" };
      if (!userSnap.exists) return { error: "no-user" };
    }
    if (changed && !isTelegramUid(previous) && !replace) return { error: "linked-to-other-account" };

    let access = {};
    if (prevSnap?.exists) {
      const patch = {};
      if (isTelegramUid(previous)) {
        const moved = movedAccess(prevSnap.data(), userSnap.exists ? userSnap.data() : {}, now);
        access = moved.add;
        Object.assign(patch, moved.clear);
      } else if (prevSnap.get("telegramId") === tgInfo.telegramId) {
        patch.telegramId = FieldValue.delete();
        patch.telegramUsername = FieldValue.delete();
      }
      if (Object.keys(patch).length) tx.update(prevRef, patch);
    }
    tx.set(linkRef, { uid, ...tgInfo, linkedAt: FieldValue.serverTimestamp() });
    tx.set(userRef, { ...tgInfo, ...access }, { merge: true });
    if (code) tx.delete(codeRef);
    return { ok: true, previous };
  });
}

module.exports = { CODE_TTL_MS, isTelegramUid, parseLinkArg, maskEmail, createLinkCode, findLinkCode, linkTelegram };
