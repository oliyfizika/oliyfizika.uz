// ==========================================================================
// Hammaga e'lon (faqat owner): /elon yoki /start dagi «📣 E’lon yuborish» tugmasi.
//   1) botAdmin/{tgId} { step: "await" } — e'lon xabari kutilmoqda (1 soat)
//   2) owner xabar yuboradi (matn, rasm, video, fayl) — bot aynan qanday ko'rinishini qaytarib ko'rsatadi
//   3) kimga (hammaga / Mock Test ruxsati borlarga) -> tasdiqlash -> botBroadcasts/{id} status "queued"
//   4) notifySessions funksiyasi 5 daqiqa ichida tarqatadi (bot-notify.js runBroadcasts), tugagach owner'ga hisobot
// Tugmalar: bn (yangi), ba:<all|mock>:<id> (kimga), bs:<id> (yuborish), bx:<id> (bekor qilish yoki to'xtatish).
// ==========================================================================
"use strict";

const { FieldValue, Timestamp } = require("firebase-admin/firestore");

const AWAIT_MS = 60 * 60 * 1000;
const AUDIENCES = { all: "Hammaga", mock: "Mock Test ruxsati borlarga" };
const BROADCAST_BUTTON = [{ text: "📣 E’lon yuborish", style: "primary", callback_data: "bn" }];
/** E'lon ostidagi tugmalar */
const broadcastMarkup = (siteUrl) => ({ inline_keyboard: [
  [{ text: "OliyFizika.uz ni ochish", style: "primary", web_app: { url: siteUrl } }],
  [{ text: "🔕 Eslatmalarni o‘chirish", callback_data: "nt:off" }],
] });

function createBroadcastUi({ db, api, say, now, recipients, ownerUid, siteUrl }) {
  const stateRef = (tgId) => db.collection("botAdmin").doc(String(tgId));
  const jobRef = (id) => db.collection("botBroadcasts").doc(id);

  async function begin(from, chatId) {
    await stateRef(from.id).set({ step: "await", at: Timestamp.fromMillis(now()) });
    await say(chatId,
      "<b>E’lon yuborish</b>\n\nE’lonni shu yerga bitta xabar qilib yuboring: matn, izohli rasm, video yoki fayl. " +
      "Avval qanday ko‘rinishini ko‘rsataman, tasdiqlaganingizdan keyingina tarqatiladi.",
      { reply_markup: { inline_keyboard: [[{ text: "Bekor qilish", callback_data: "bx:draft" }]] } });
  }

  /** E'lon kutilayotgan bo'lsa — xabarni qabul qiladi. @returns {Promise<boolean>} */
  async function onMessage(m) {
    const state = await stateRef(m.from.id).get();
    if (!state.exists || now() - state.get("at").toMillis() > AWAIT_MS) return false;
    if (!(await ownerUid(m.from.id))) return false;
    const chatId = m.chat.id;
    if (m.media_group_id) {
      await say(chatId, "Bir nechta rasmli albomni yubora olmayman. Bitta rasm yoki matn yuboring.");
      return true;
    }
    try {
      await api("copyMessage", { chat_id: chatId, from_chat_id: chatId, message_id: m.message_id, reply_markup: broadcastMarkup(siteUrl) });
    } catch {
      await say(chatId, "Bu turdagi xabarni tarqatib bo‘lmaydi. Matn, rasm, video yoki fayl yuboring.");
      return true;
    }
    await stateRef(m.from.id).delete();
    const ref = db.collection("botBroadcasts").doc();
    await ref.set({ status: "draft", fromChatId: chatId, messageId: m.message_id, createdBy: m.from.id, createdAt: FieldValue.serverTimestamp() });
    const [all, mock] = await Promise.all([recipients("all"), recipients("mock")]);
    await say(chatId, "☝️ E’lon shunday ko‘rinadi. Kimga yuboramiz?", { reply_markup: { inline_keyboard: [
      [{ text: `${AUDIENCES.all} (${all.length})`, style: "primary", callback_data: `ba:all:${ref.id}` }],
      [{ text: `${AUDIENCES.mock} (${mock.length})`, style: "primary", callback_data: `ba:mock:${ref.id}` }],
      [{ text: "Bekor qilish", callback_data: `bx:${ref.id}` }],
    ] } });
    return true;
  }

  /** @returns {Promise<boolean>} e'lon tugmasi bo'lsa — true */
  async function onCallback(cb, answer) {
    const data = String(cb.data || "");
    const m = data.match(/^(?:(bn)|(bs|bx):([A-Za-z0-9]{5,40})|(ba):(all|mock):([A-Za-z0-9]{10,40}))$/);
    if (!m) return false;
    if (!(await ownerUid(cb.from.id))) { await answer("Bu amal faqat sayt egasi uchun.", true); return true; }
    const chatId = cb.message?.chat?.id || cb.from.id;
    const show = (text, rows = []) => (cb.message
      ? api("editMessageText", { chat_id: chatId, message_id: cb.message.message_id, text, parse_mode: "HTML", reply_markup: { inline_keyboard: rows } })
      : say(chatId, text, { reply_markup: { inline_keyboard: rows } }));

    if (m[1]) { await answer(""); await begin(cb.from, chatId); return true; }

    if (m[2] === "bx") {
      if (m[3] === "draft") {
        await stateRef(cb.from.id).delete();
        await answer("Bekor qilindi.");
        await show("E’lon bekor qilindi.");
        return true;
      }
      const stopped = await db.runTransaction(async (tx) => {
        const snap = await tx.get(jobRef(m[3]));
        if (!snap.exists || !["draft", "queued", "sending"].includes(snap.get("status"))) return null;
        tx.update(jobRef(m[3]), { status: "cancelled" });
        return snap.get("status");
      });
      await answer(stopped ? "To‘xtatildi." : "Bu e’lon allaqachon tugagan.", !stopped);
      if (stopped) await show(stopped === "sending" ? "E’lon to‘xtatildi. Shu paytgacha yuborilganlari qaytarilmaydi." : "E’lon bekor qilindi, hech kimga yuborilmadi.");
      return true;
    }

    const id = m[3] || m[6];
    if (m[4]) {
      const n = (await recipients(m[5])).length;
      const ok = await db.runTransaction(async (tx) => {
        const snap = await tx.get(jobRef(id));
        if (!snap.exists || snap.get("status") !== "draft") return false;
        tx.update(jobRef(id), { audience: m[5] });
        return true;
      });
      await answer(ok ? "" : "Bu e’lon allaqachon yuborilgan yoki bekor qilingan.", !ok);
      if (ok) {
        await show(`E’lon <b>${n}</b> kishiga yuborilsinmi? (${AUDIENCES[m[5]]})\n\nYuborilgan xabarni qaytarib bo‘lmaydi.`, [
          [{ text: "✅ Ha, yuborish", style: "success", callback_data: `bs:${id}` }, { text: "Bekor qilish", callback_data: `bx:${id}` }],
        ]);
      }
      return true;
    }

    const ok = await db.runTransaction(async (tx) => {
      const snap = await tx.get(jobRef(id));
      if (!snap.exists || snap.get("status") !== "draft" || !AUDIENCES[snap.get("audience")]) return false;
      tx.update(jobRef(id), { status: "queued", queuedAt: FieldValue.serverTimestamp() });
      return true;
    });
    await answer(ok ? "Navbatga qo‘yildi." : "Bu e’lon allaqachon yuborilgan yoki bekor qilingan.", !ok);
    if (ok) {
      await show("📣 E’lon 5 daqiqa ichida tarqatila boshlaydi. Tugagach, hisobot yuboraman. E’lon xabaringizni shu chatdan o‘chirmang.", [
        [{ text: "⛔ To‘xtatish", style: "danger", callback_data: `bx:${id}` }],
      ]);
    }
    return true;
  }

  return { begin, onMessage, onCallback };
}

module.exports = { createBroadcastUi, broadcastMarkup, BROADCAST_BUTTON };
