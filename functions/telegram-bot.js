// ==========================================================================
// To'lov boti: Mini App'dan kelgan foydalanuvchi chekni botga yuboradi, owner Telegram'ning
// o'zida «Ruxsat berish / Rad etish» tugmasini bosadi, ruxsat muddat bilan ochiladi.
//
//   /milliy                  — Milliy sertifikat testlari sahifasini ilovada ochadigan tugma (/start xabarida ham bor)
//   /dtm                     — DTM variantlari sahifasini ilovada ochadigan tugma (/start va «Testlar» da ham bor)
//   /elon                    — hammaga e'lon, faqat owner (bot-broadcast.js)
//   Pastdagi doimiy menyu     — Testlar, Natijalarim, Ruxsat olish, Yordam (MENU); nt:on / nt:off — eslatmalarni yoqish/o‘chirish
//   Jadval bo‘yicha xabarlar  — bot-notify.js
//   /start pay_<mahsulotId>  — mahsulot tanlanadi, rekvizit yuboriladi, chek kutiladi
//   /start link_<kod>        — saytdagi (Google yoki email) hisobni shu Telegram'ga ulash, tugma bilan tasdiqlanadi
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
const { isTelegramUid, parseLinkArg, maskEmail, findLinkCode, linkTelegram } = require("./telegram-link.js");

const { createNotifier, sessionName, testUrl, resultLine, when, ms } = require("./bot-notify.js");
const { createBroadcastUi, BROADCAST_BUTTON } = require("./bot-broadcast.js");

const SITE_URL = "https://oliyfizika.uz/";
const MS_URL = `${SITE_URL}milliy-sertifikat/milliy-sertifikat.html`;
const DTM_URL = `${SITE_URL}dtm-variantlari/`;
const DEFAULT_BOT = "Oliy_fizikaBot";
const SESSION_TTL_MS = 24 * 60 * 60 * 1000;
const MAX_PENDING_PER_USER = 3;
const MAX_FILE_BYTES = 10 * 1024 * 1024;
const SUPPORT = "@oliyfizika_uz";
// Doimiy menyu tugmalari. web_app emas, matn: Telegram klaviatura tugmasidan ochilgan ilovaga kirish ma'lumotini (initData) bermaydi.
const MENU = { tests: "📝 Testlar", results: "📊 Natijalarim", pay: "💳 Ruxsat olish", help: "ℹ️ Yordam" };
const MENU_MARKUP = {
  keyboard: [
    [{ text: MENU.tests, style: "success" }, { text: MENU.results, style: "primary" }],
    [{ text: MENU.pay, style: "primary" }, { text: MENU.help, style: "primary" }],
  ],
  resize_keyboard: true,
  is_persistent: true,
};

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

  // Tugma rangi (Bot API `style`): success — yashil, primary — ko‘k, danger — qizil. Eski ilovalarda oddiy ko‘rinadi.
  const openAppMarkup = (text = "OliyFizika.uz ni ochish") => ({ inline_keyboard: [[{ text, style: "primary", web_app: { url: SITE_URL } }]] });
  // Milliy sertifikat bo‘limi (3 ta tugmali sahifa) to‘g‘ridan-to‘g‘ri ochiladi
  const msRow = [{ text: "🏅 Milliy sertifikat testlari", style: "success", web_app: { url: MS_URL } }];
  const dtmRow = [{ text: "🎯 DTM variantlari", style: "success", web_app: { url: DTM_URL } }];
  const say = (chatId, text, extra = {}) => api("sendMessage", { chat_id: chatId, text, parse_mode: "HTML", disable_web_page_preview: true, ...extra });

  async function settings() {
    const snap = await db.collection("paymentSettings").doc("main").get();
    return snap.exists ? snap.data() : {};
  }

  // ------------------------------------------------------------ foydalanuvchi
  async function onWelcome(chatId, tgId) {
    const owner = await ownerUid(tgId);
    await say(chatId,
      "Assalomu alaykum! <b>OliyFizika.uz</b> — fizika bo‘yicha darslar, testlar va milliy sertifikatga tayyorgarlik.",
      { reply_markup: MENU_MARKUP });
    await say(chatId,
      "Testlar va sayt shu yerning o‘zida, Telegram ichida ochiladi. Kerakli tugmani bosing.",
      { reply_markup: { inline_keyboard: [
        msRow,
        dtmRow,
        ...openAppMarkup().inline_keyboard,
        [{ text: "Ruxsat olish (to‘lov)", callback_data: "pl" }],
        ...(owner ? [BROADCAST_BUTTON] : []),
      ] } });
  }

  /** Ochiq va kelgusi mock sessiyalar */
  async function onTests(chatId) {
    const snap = await db.collection("msMockSessions").where("status", "==", "scheduled").get();
    const list = snap.docs.map((d) => ({ ...d.data(), id: d.id })).sort((a, b) => ms(a.opensAt) - ms(b.opensAt));
    const open = list.filter((s) => ms(s.opensAt) <= now() && now() < ms(s.closesAt)).slice(0, 5);
    const next = list.filter((s) => ms(s.opensAt) > now()).slice(0, 5);
    const lines = [
      ...(open.length ? ["<b>Hozir ochiq:</b>", ...open.map((s) => `• ${escapeHtml(sessionName(s))}, ${when(ms(s.closesAt))} gacha`), ""] : []),
      ...(next.length ? ["<b>Tez orada:</b>", ...next.map((s) => `• ${escapeHtml(sessionName(s))}, ${when(ms(s.opensAt))} da ochiladi`), ""] : []),
      open.length || next.length ? "Vaqtlar Toshkent bo‘yicha." : "Hozircha ochiq mock test yo‘q. Mock Test ruxsatingiz bo‘lsa, yangi test ochilganda xabar beraman.",
    ];
    await say(chatId, lines.join("\n"), { reply_markup: { inline_keyboard: [
      ...open.map((s) => [{ text: `▶️ ${sessionName(s)}`.slice(0, 60), style: "success", web_app: { url: testUrl(s) } }]),
      msRow,
      dtmRow,
      ...openAppMarkup("Boshqa testlar va darslar").inline_keyboard,
    ] } });
  }

  /** Foydalanuvchining e'lon qilingan oxirgi 5 ta mock natijasi */
  async function onResults(from, chatId) {
    const link = await db.collection("telegramLinks").doc(String(from.id)).get();
    if (!link.exists) return say(chatId, "Natijalaringizni ko‘rsatishim uchun avval ilovani ochib, hisobingizga kiring.", { reply_markup: openAppMarkup() });
    const attempts = (await db.collection("msMockAttempts").where("uid", "==", link.get("uid")).get()).docs.map((d) => d.data());
    const done = attempts.filter((a) => a.status === "published" && Number.isFinite(a.result?.score))
      .sort((a, b) => ms(b.publishedAt) - ms(a.publishedAt)).slice(0, 5);
    const waiting = attempts.filter((a) => a.status !== "published").length;
    if (!done.length && !waiting) return say(chatId, "Hali mock test natijangiz yo‘q. Test topshirganingizdan so‘ng natija shu yerda ko‘rinadi.", { reply_markup: { inline_keyboard: [msRow] } });
    const sessions = await Promise.all(done.map(async (a) => {
      const s = await db.collection("msMockSessions").doc(a.sessionId).get();
      return { testId: a.testId, testNumber: String(a.testId).replace(/\D+/g, ""), ...(s.exists ? s.data() : {}), id: a.sessionId };
    }));
    const lines = done.map((a, i) => `• ${escapeHtml(sessionName(sessions[i]))}: ${resultLine(a.result)}`);
    if (waiting) lines.push(`${done.length ? "\n" : ""}Natijasi kutilayotgan testlar: ${waiting} ta. E’lon qilinganda xabar beraman.`);
    await say(chatId, `<b>Mock test natijalarim</b>\n\n${lines.join("\n")}`, { reply_markup: { inline_keyboard: [
      ...sessions.slice(0, 3).map((s) => [{ text: `📖 ${sessionName(s)}`.slice(0, 60), style: "success", web_app: { url: testUrl(s) } }]),
      msRow,
    ] } });
  }

  async function helpMessage(tgId) {
    const prefs = await db.collection("botPrefs").doc(String(tgId)).get();
    const muted = prefs.exists && prefs.get("muted") === true;
    return {
      parse_mode: "HTML",
      text: "<b>Yordam</b>\n\n" +
        "• <b>Testlar</b>: ochiq va kelgusi mock testlar.\n" +
        "• <b>Natijalarim</b>: ball, daraja va o‘rningiz, yechimlar.\n" +
        "• <b>Ruxsat olish</b>: to‘lov va chek yuborish.\n" +
        "• Saytga Google yoki email bilan kirgan bo‘lsangiz, saytda <b>Sozlamalar → Telegram</b> orqali hisobingizni ulang.\n\n" +
        `Eslatmalar: <b>${muted ? "o‘chirilgan" : "yoqilgan"}</b> (test ochilishi va yopilishi, ruxsat muddati, e’lonlar). Natijalaringiz har doim yuboriladi.\n\n` +
        `Savol bo‘lsa: ${SUPPORT}`,
      reply_markup: { inline_keyboard: [
        [muted ? { text: "🔔 Eslatmalarni yoqish", style: "success", callback_data: "nt:on" } : { text: "🔕 Eslatmalarni o‘chirish", callback_data: "nt:off" }],
        ...openAppMarkup().inline_keyboard,
      ] },
    };
  }

  async function onMilliy(chatId) {
    await say(chatId,
      "<b>Milliy sertifikat</b>: haqiqiy imtihon savollari, mutaxassislar tayyorlagan testlar va video yechimlar.",
      { reply_markup: { inline_keyboard: [msRow] } });
  }

  // ------------------------------------------------------------ hisobni ulash
  const LINK_EXPIRED = "Bu havolaning muddati tugagan yoki u ishlatilgan. Saytda <b>Sozlamalar → Telegram</b> bo‘limidan yangi havola oling.";

  async function onLinkStart(from, chatId, code) {
    const uid = code && await findLinkCode({ db, code, now: now() });
    const user = uid ? await db.collection("users").doc(uid).get() : null;
    if (!user?.exists) return say(chatId, LINK_EXPIRED, { reply_markup: openAppMarkup() });
    const link = await db.collection("telegramLinks").doc(String(from.id)).get();
    const current = link.exists ? link.get("uid") : null;
    const who = [user.get("fullName"), maskEmail(user.get("email"))].filter(Boolean).map(escapeHtml).join(", ") || "OliyFizika.uz hisobi";
    if (current === uid) return say(chatId, `Telegram’ingiz allaqachon shu hisobga ulangan: <b>${who}</b>.`, { reply_markup: openAppMarkup("Ochish") });

    const note = !current ? ""
      : isTelegramUid(current)
        ? "\n\nTelegram orqali ochilgan alohida hisobingizdagi faol ruxsatlar shu hisobga ko‘chadi, test natijalari esa ko‘chmaydi."
        : "\n\nHozir Telegram’ingiz saytdagi boshqa hisobga ulangan, uning o‘rniga shu hisob ulanadi.";
    await say(chatId,
      `Telegram’ingiz shu hisobga ulansinmi?\n<b>${who}</b>${note}\n\nBu so‘rovni saytda o‘zingiz boshlagan bo‘lsangizgina tasdiqlang.`,
      { reply_markup: { inline_keyboard: [[
        { text: "✅ Ha, ulash", style: "success", callback_data: `lk:${code}` },
        { text: "Bekor qilish", callback_data: "lx" },
      ]] } });
  }

  async function onLinkConfirm(cb, code, answer) {
    const chatId = cb.message?.chat?.id || cb.from.id;
    const finish = async (text, markup) => {
      const body = { parse_mode: "HTML", reply_markup: markup };
      const edited = cb.message && await safe(api("editMessageText", { chat_id: chatId, message_id: cb.message.message_id, text, ...body }), "ulash xabari");
      if (!edited) await say(chatId, text, { reply_markup: markup });
    };
    const uid = await findLinkCode({ db, code, now: now() });
    const out = uid
      ? await linkTelegram({
        db, uid, code, replace: true, now: now(),
        tgInfo: { telegramId: cb.from.id, telegramUsername: String(cb.from.username || "").slice(0, 64) },
      })
      : { error: "expired" };
    if (out.error) {
      await answer("Ulanmadi.");
      return finish(LINK_EXPIRED, openAppMarkup());
    }
    logger.info("[bot] Telegram hisobi ulandi", { uid, previous: out.previous });
    await answer("Ulandi.");
    await finish("✅ Telegram’ingiz ulandi. Endi ilova shu hisobingiz bilan ochiladi, qayta kirish shart emas." +
      (out.previous && !isTelegramUid(out.previous) ? "\n\nIlova eski hisobda ochilsa, undan chiqib, qayta oching." : ""), openAppMarkup("Ochish"));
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
        style: "success",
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
          { text: "✅ Ruxsat berish", style: "success", callback_data: `ap:${ref.id}` },
          { text: "❌ Rad etish", style: "danger", callback_data: `rj:${ref.id}` },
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
      // Chek yuborilgach Telegram asosiy hisobga ulangan bo'lsa — ruxsat o'sha hisobga beriladi.
      let targetUid = req.uid;
      if (isTelegramUid(req.uid)) {
        const link = await tx.get(db.collection("telegramLinks").doc(String(req.tgId)));
        if (link.exists) targetUid = link.get("uid");
      }
      const userRef = db.collection("users").doc(targetUid);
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
    if (await broadcast.onCallback(cb, answer)) return;
    if (cb.data === "nt:on" || cb.data === "nt:off") {
      const muted = cb.data === "nt:off";
      await db.collection("botPrefs").doc(String(cb.from.id)).set({ muted }, { merge: true });
      return answer(muted ? "Eslatmalar o‘chirildi. Qayta yoqish: «Yordam» tugmasi." : "Eslatmalar yoqildi.", true);
    }
    const pick = String(cb.data || "").match(/^pp:([A-Za-z0-9]{6,40})$/);
    if (pick) {
      await answer("");
      return onPayStart(cb.from, cb.message?.chat?.id || cb.from.id, pick[1]);
    }
    const link = String(cb.data || "").match(/^lk:([A-Za-z0-9_-]{32})$/);
    if (link) return onLinkConfirm(cb, link[1], answer);
    if (cb.data === "lx") {
      await answer("Bekor qilindi.");
      if (cb.message) await safe(api("editMessageText", { chat_id: cb.message.chat.id, message_id: cb.message.message_id, text: "Ulash bekor qilindi." }), "ulash xabari");
      return;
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

  const broadcast = createBroadcastUi({ db, api, say, now, ownerUid, siteUrl: SITE_URL, recipients: createNotifier({ db, api, now, logger }).recipients });

  // ------------------------------------------------------------ kirish nuqtasi
  async function handleUpdate(update) {
    if (update?.callback_query) return onCallback(update.callback_query);
    const m = update?.message;
    if (!m || m.chat?.type !== "private" || !m.from || m.from.is_bot) return;
    const chatId = m.chat.id;
    if (typeof m.text === "string") {
      const pressed = Object.keys(MENU).find((k) => MENU[k] === m.text.trim());
      if (pressed === "tests") return onTests(chatId);
      if (pressed === "results") return onResults(m.from, chatId);
      if (pressed === "pay") return onPayList(chatId);
      if (pressed === "help") return api("sendMessage", { chat_id: chatId, ...(await helpMessage(m.from.id)) });
      const { command, arg } = parseCommand(m.text);
      if (command === "/pay") return onPayList(chatId);
      if (command === "/milliy") return onMilliy(chatId);
      if (command === "/id") return say(chatId, `Sizning Telegram ID: <code>${m.from.id}</code>`);
      if (command === "/start") {
        // Botni bloklab, qayta ishga tushirgan bo'lishi mumkin — xabarlar yana keladi (bot-notify.js)
        await safe(db.collection("botPrefs").doc(String(m.from.id)).set({ blocked: false }, { merge: true }), "botPrefs");
        if (arg.startsWith("link_")) return onLinkStart(m.from, chatId, parseLinkArg(arg));
        const productId = parsePayArg(arg);
        return productId ? onPayStart(m.from, chatId, productId) : onWelcome(chatId, m.from.id);
      }
      if (command === "/dtm") return say(chatId, "<b>DTM variantlari</b>: har urinishda bo‘limlar bo‘yicha tasodifiy 25 ta savol, 50 ball.", { reply_markup: { inline_keyboard: [dtmRow] } });
      if (command === "/elon" && await ownerUid(m.from.id)) return broadcast.begin(m.from, chatId);
      if (command) return onWelcome(chatId, m.from.id);
    }
    if (await broadcast.onMessage(m)) return;
    if (typeof m.text === "string") return onWelcome(chatId, m.from.id);
    if (m.photo || m.document) return onReceipt(m.from, chatId, m);
  }

  return { handleUpdate, decide, api };
}

module.exports = { createBot, SITE_URL, DEFAULT_BOT };
