// ==========================================================================
// To'lov boti: Mini App'dan kelgan foydalanuvchi chekni botga yuboradi, owner Telegram'ning
// o'zida «Ruxsat berish / Rad etish» tugmasini bosadi, ruxsat muddat bilan ochiladi.
//
//   /start pay_<mahsulotId>  — mahsulot tanlanadi, rekvizit yuboriladi, chek kutiladi
//   chek (rasm yoki PDF)     — paymentRequests/{id} (pending) + owner'ga tugmalar bilan xabar
//   ap:<id> / rj:<id>        — owner tasdiqlaydi / rad etadi (faqat adminRole == "owner")
//
// Firestore (faqat server yozadi, qoidalarda client uchun yopiq):
//   telegramLinks/{telegramId}   -> { uid }                    (telegramAuth yozadi)
//   telegramSessions/{telegramId}-> { productId, uid, createdAt } (chek kutilmoqda)
//   paymentRequests/{id}         -> so'rov va qaror tarixi
// Admin boshqaradi: paymentProducts/{id}, paymentSettings/main (admin/tolovlar.html).
// ==========================================================================

"use strict";

const { FieldValue, Timestamp } = require("firebase-admin/firestore");
const {
  ACCESS_FLAGS, escapeHtml, parseCommand, parsePayArg, nextAccess,
  formatPrice, formatDate, durationText, adminCaption,
} = require("./payments-core.js");

const SITE_URL = "https://oliyfizika.uz/";
const DEFAULT_BOT = "Oliy_fizikaBot";
const SESSION_TTL_MS = 24 * 60 * 60 * 1000;
const MAX_PENDING_PER_USER = 3;
const MAX_FILE_BYTES = 10 * 1024 * 1024;
const SUPPORT = "@oliyfizika_uz";

function createBot({ db, token, fetchImpl = fetch, now = () => Date.now(), logger = console }) {
  async function api(method, body) {
    const res = await fetchImpl(`https://api.telegram.org/bot${token}/${method}`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
    });
    const data = await res.json().catch(() => ({}));
    if (!data.ok) throw Object.assign(new Error(`Telegram ${method}: ${data.description || res.status}`), { telegram: data });
    return data.result;
  }

  // Xatoni yutadi (foydalanuvchi botni bloklagan bo'lishi mumkin) — qolgan ish davom etadi.
  async function safe(promise, label) {
    try { return await promise; } catch (error) { logger.warn(`[bot] ${label}:`, error.message); return null; }
  }

  const openAppMarkup = (text = "OliyFizika.uz ni ochish") => ({ inline_keyboard: [[{ text, web_app: { url: SITE_URL } }]] });
  const say = (chatId, text, extra = {}) => api("sendMessage", { chat_id: chatId, text, parse_mode: "HTML", disable_web_page_preview: true, ...extra });

  async function settings() {
    const snap = await db.collection("paymentSettings").doc("main").get();
    return snap.exists ? snap.data() : {};
  }

  // ------------------------------------------------------------ foydalanuvchi
  async function onWelcome(chatId) {
    await say(chatId,
      "Assalomu alaykum! <b>OliyFizika.uz</b> — fizika bo‘yicha darslar, testlar va milliy sertifikatga tayyorgarlik.\n\n" +
      "Saytni Telegram ichida ochish uchun pastdagi tugmani bosing.",
      { reply_markup: { inline_keyboard: [
        ...openAppMarkup().inline_keyboard,
        [{ text: "Ruxsat olish (to‘lov)", callback_data: "pl" }],
      ] } });
  }

  // «Ruxsat olish»: faol mahsulotlar ro'yxati (tugmalar) — /pay buyrug'i va BotFather menyusi uchun
  async function onPayList(chatId) {
    const snap = await db.collection("paymentProducts").where("active", "==", true).get();
    const items = snap.docs.map((d) => ({ id: d.id, ...d.data() }))
      .sort((a, b) => (a.order || 0) - (b.order || 0)).slice(0, 10);
    if (!items.length) return say(chatId, `Hozircha sotuvda mahsulot yo‘q. Savol bo‘lsa ${SUPPORT} ga yozing.`, { reply_markup: openAppMarkup() });
    await say(chatId, "<b>Ruxsat olish.</b> Nima uchun to‘lamoqchi ekaningizni tanlang:", {
      reply_markup: { inline_keyboard: items.map((p) => [{
        text: `${p.title} — ${formatPrice(p.price)}, ${durationText(p.durationDays)}`.slice(0, 60),
        callback_data: `pp:${p.id}`,
      }]) },
    });
  }

  async function onPayStart(from, chatId, productId) {
    const link = await db.collection("telegramLinks").doc(String(from.id)).get();
    if (!link.exists) {
      return say(chatId,
        "To‘lovni rasmiylashtirish uchun avval ilovani oching va hisobingizga kiring. So‘ng «Ruxsat olish» tugmasini qayta bosing.",
        { reply_markup: openAppMarkup() });
    }
    const product = await db.collection("paymentProducts").doc(productId).get();
    if (!product.exists || product.get("active") !== true) {
      return say(chatId, "Bu mahsulot topilmadi yoki hozir sotuvda emas. Ilovadan qaytadan tanlang.", { reply_markup: openAppMarkup() });
    }
    const p = product.data();
    const s = await settings();
    if (!s.cardNumber) {
      return say(chatId, `To‘lov rekvizitlari hali kiritilmagan. Iltimos, ${SUPPORT} ga yozing.`);
    }
    await db.collection("telegramSessions").doc(String(from.id)).set({
      productId, uid: link.get("uid"), createdAt: Timestamp.fromMillis(now()),
    });
    const lines = [
      `<b>${escapeHtml(p.title)}</b>`,
      p.description ? escapeHtml(p.description) : "",
      `Narxi: <b>${escapeHtml(formatPrice(p.price))}</b>`,
      `Ruxsat muddati: ${escapeHtml(durationText(p.durationDays))}`,
      "",
      `To‘lov kartasi: <code>${escapeHtml(s.cardNumber)}</code>`,
      s.cardHolder ? `Qabul qiluvchi: ${escapeHtml(s.cardHolder)}` : "",
      s.note ? escapeHtml(s.note) : "",
      "",
      "To‘lovdan so‘ng <b>chek rasmini</b> (skrinshot yoki PDF) shu yerga yuboring. Chek tekshirilgach, ruxsat ochiladi va sizga xabar keladi.",
    ];
    await say(chatId, lines.join("\n").replace(/\n{3,}/g, "\n\n"));
  }

  function receiptFile(message) {
    if (Array.isArray(message.photo) && message.photo.length) {
      const best = message.photo[message.photo.length - 1];
      return { fileId: best.file_id, kind: "photo", size: best.file_size || 0 };
    }
    const d = message.document;
    if (d && (/^image\//.test(d.mime_type || "") || d.mime_type === "application/pdf")) {
      return { fileId: d.file_id, kind: "document", size: d.file_size || 0 };
    }
    return null;
  }

  async function adminTargets() {
    const snap = await db.collection("users").where("adminRole", "==", "owner").get();
    return snap.docs.map((d) => d.data()).filter((u) => u.role === "admin" && Number.isSafeInteger(u.telegramId));
  }

  async function onReceipt(from, chatId, message) {
    const file = receiptFile(message);
    if (!file) return say(chatId, "Chek sifatida rasm (skrinshot) yoki PDF fayl yuboring.");
    if (file.size > MAX_FILE_BYTES) return say(chatId, "Fayl juda katta (10 MB gacha). Skrinshot yuboring.");

    const sessionRef = db.collection("telegramSessions").doc(String(from.id));
    const session = await sessionRef.get();
    const fresh = session.exists && now() - session.get("createdAt").toMillis() < SESSION_TTL_MS;
    if (!fresh) {
      return say(chatId, "Avval ilovada kerakli mahsulotni tanlab, «Chekni botga yuborish» tugmasini bosing.", { reply_markup: openAppMarkup() });
    }
    const product = await db.collection("paymentProducts").doc(session.get("productId")).get();
    if (!product.exists || product.get("active") !== true) {
      await sessionRef.delete();
      return say(chatId, "Bu mahsulot endi sotuvda emas. Ilovadan qaytadan tanlang.", { reply_markup: openAppMarkup() });
    }
    const pending = await db.collection("paymentRequests").where("tgId", "==", from.id).where("status", "==", "pending").limit(MAX_PENDING_PER_USER).get();
    if (pending.size >= MAX_PENDING_PER_USER) {
      return say(chatId, "Sizda tekshirilayotgan cheklar ko‘p. Iltimos, avvalgilari ko‘rib chiqilishini kuting.");
    }

    const p = product.data();
    const ref = db.collection("paymentRequests").doc();
    const req = {
      uid: session.get("uid"),
      tgId: from.id,
      tgUsername: from.username || "",
      tgName: [from.first_name, from.last_name].filter(Boolean).join(" ").slice(0, 100),
      productId: product.id,
      productTitle: String(p.title || "").slice(0, 120),
      price: Number(p.price) || 0,
      durationDays: Number(p.durationDays) || 0,
      grants: p.grants,
      fileId: file.fileId,
      fileKind: file.kind,
      status: "pending",
      adminMessages: [],
      createdAt: FieldValue.serverTimestamp(),
    };
    await ref.set(req);
    await sessionRef.delete();

    const targets = await adminTargets();
    const adminMessages = [];
    const method = file.kind === "photo" ? "sendPhoto" : "sendDocument";
    const key = file.kind === "photo" ? "photo" : "document";
    for (const admin of targets) {
      const sent = await safe(api(method, {
        chat_id: admin.telegramId,
        [key]: file.fileId,
        caption: adminCaption(req),
        parse_mode: "HTML",
        reply_markup: { inline_keyboard: [[
          { text: "✅ Ruxsat berish", callback_data: `ap:${ref.id}` },
          { text: "❌ Rad etish", callback_data: `rj:${ref.id}` },
        ]] },
      }), "admin xabari");
      if (sent) adminMessages.push({ chatId: admin.telegramId, messageId: sent.message_id });
    }
    if (adminMessages.length) await ref.update({ adminMessages });
    else logger.error("[bot] chek admin'ga yetkazilmadi: owner'da telegramId yo‘q", { request: ref.id });

    await say(chatId, "Chekingiz qabul qilindi. Tekshirilgach, natijani shu yerda yozaman.");
  }

  // ------------------------------------------------------------ owner qarori
  async function ownerUid(tgId) {
    const link = await db.collection("telegramLinks").doc(String(tgId)).get();
    if (!link.exists) return null;
    const user = await db.collection("users").doc(link.get("uid")).get();
    if (!user.exists || user.get("role") !== "admin" || user.get("adminRole") !== "owner") return null;
    return { uid: user.id, name: user.get("fullName") || "Admin" };
  }

  async function decide(requestId, decision, owner) {
    const reqRef = db.collection("paymentRequests").doc(requestId);
    return db.runTransaction(async (tx) => {
      const reqSnap = await tx.get(reqRef);
      if (!reqSnap.exists) return { error: "not-found" };
      const req = reqSnap.data();
      if (req.status !== "pending") return { already: req.status, req };
      const decided = { decidedAt: FieldValue.serverTimestamp(), decidedBy: owner.uid, decidedByName: owner.name };

      if (decision === "reject") {
        tx.update(reqRef, { ...decided, status: "rejected" });
        return { status: "rejected", req };
      }
      const flag = req.grants;
      if (!ACCESS_FLAGS.includes(flag)) return { error: "bad-product" };
      const userRef = db.collection("users").doc(req.uid);
      const userSnap = await tx.get(userRef);
      if (!userSnap.exists) return { error: "no-user" };
      const u = userSnap.data();
      const until = u[`${flag}Until`];
      const result = nextAccess(now(), { flagOn: u[flag] === true, untilMs: until ? until.toMillis() : null }, req.durationDays);
      const patch = {};
      if (result.change === "set") {
        patch[flag] = true;
        patch[`${flag}Until`] = Timestamp.fromMillis(result.untilMs);
      } else if (result.change === "permanent") {
        patch[flag] = true;
        patch[`${flag}Until`] = FieldValue.delete();
      }
      if (Object.keys(patch).length) tx.update(userRef, patch);
      tx.update(reqRef, { ...decided, status: "approved", accessUntil: result.change === "set" ? Timestamp.fromMillis(result.untilMs) : null });
      return { status: "approved", req, untilMs: result.untilMs ?? null, change: result.change };
    });
  }

  async function onCallback(cb) {
    const answer = (text, alert = false) => safe(api("answerCallbackQuery", { callback_query_id: cb.id, text, show_alert: alert }), "callback javobi");
    if (cb.data === "pl") {
      await answer("");
      return onPayList(cb.message?.chat?.id || cb.from.id);
    }
    const pick = String(cb.data || "").match(/^pp:([A-Za-z0-9]{6,40})$/);
    if (pick) {
      await answer("");
      return onPayStart(cb.from, cb.message?.chat?.id || cb.from.id, pick[1]);
    }
    const m = String(cb.data || "").match(/^(ap|rj):([A-Za-z0-9]{10,40})$/);
    if (!m) return answer("Noma’lum amal.");
    const owner = await ownerUid(cb.from.id);
    if (!owner) return answer("Bu amal faqat sayt egasi uchun.", true);

    const decision = m[1] === "ap" ? "approve" : "reject";
    const out = await decide(m[2], decision, owner);
    if (out.error) return answer(out.error === "not-found" ? "So‘rov topilmadi." : "Bajarib bo‘lmadi: " + out.error, true);
    if (out.already) return answer(`Bu so‘rov allaqachon: ${out.already === "approved" ? "tasdiqlangan" : "rad etilgan"}.`, true);

    const { req } = out;
    const approved = out.status === "approved";
    const statusLine = approved
      ? `✅ <b>Tasdiqlandi</b> (${escapeHtml(owner.name)}, ${escapeHtml(formatDate(now()))})` +
        (out.change === "set" ? `\nRuxsat: ${escapeHtml(formatDate(out.untilMs))} gacha` : out.change === "permanent" ? "\nRuxsat: muddatsiz" : "\nFoydalanuvchida muddatsiz ruxsat bor edi.")
      : `❌ <b>Rad etildi</b> (${escapeHtml(owner.name)}, ${escapeHtml(formatDate(now()))})`;
    // Barcha admin xabarlaridagi tugmalarni olib tashlab, holatni yozamiz.
    for (const am of req.adminMessages || []) {
      await safe(api("editMessageCaption", {
        chat_id: am.chatId, message_id: am.messageId, caption: adminCaption(req, statusLine), parse_mode: "HTML",
        reply_markup: { inline_keyboard: [] },
      }), "admin xabarini yangilash");
    }
    await answer(approved ? "Ruxsat berildi." : "Rad etildi.");
    if (approved) {
      const until = out.change === "set" ? `\nRuxsat muddati: <b>${escapeHtml(formatDate(out.untilMs))}</b> gacha.` : "";
      await safe(say(req.tgId, `✅ To‘lovingiz tasdiqlandi: <b>${escapeHtml(req.productTitle)}</b>.${until}\n\nO‘qishni boshlashingiz mumkin.`,
        { reply_markup: openAppMarkup("Ochish") }), "foydalanuvchiga xabar");
    } else {
      await safe(say(req.tgId, `❌ Chekingiz tasdiqlanmadi (${escapeHtml(req.productTitle)}). Savol bo‘lsa ${SUPPORT} ga yozing yoki to‘g‘ri chekni qayta yuboring.`),
        "foydalanuvchiga xabar");
    }
  }

  // ------------------------------------------------------------ kirish nuqtasi
  async function handleUpdate(update) {
    if (update?.callback_query) return onCallback(update.callback_query);
    const m = update?.message;
    if (!m || m.chat?.type !== "private" || !m.from || m.from.is_bot) return;
    const chatId = m.chat.id;
    if (typeof m.text === "string") {
      const { command, arg } = parseCommand(m.text);
      if (command === "/pay") return onPayList(chatId);
      if (command === "/id") return say(chatId, `Sizning Telegram ID: <code>${m.from.id}</code>`);
      if (command === "/start") {
        const productId = parsePayArg(arg);
        return productId ? onPayStart(m.from, chatId, productId) : onWelcome(chatId);
      }
      return onWelcome(chatId);
    }
    if (m.photo || m.document) return onReceipt(m.from, chatId, m);
  }

  return { handleUpdate, decide, api };
}

module.exports = { createBot, SITE_URL, DEFAULT_BOT };
