// ==========================================================================
// Bot xabarlari (jadval bo'yicha, functions/index.js):
//   runSessions() — har 5 daqiqada, Milliy sertifikat mock sessiyalari (msMockSessions):
//     open    — sessiya ochilganda: Mock Test Access bor (bot ulangan) foydalanuvchilar va owner'ga
//     closing — yopilishiga 1 soat qolganda: hali boshlamaganlarga (3 soatdan qisqa sessiyada yuborilmaydi)
//     results — admin natijani e'lon qilgach (24 soat ichida): har bir ishtirokchiga o'z bali, darajasi va o'rni
//   runExpiry()   — har kuni 10:00, ruxsat muddati 3 kun ichida tugaydiganlarga
//
// Takror yuborilmasligi uchun (faqat server o'qiydi/yozadi, Rules'da mos match yo'q — clientga yopiq):
//   botJobs/{sessionId}__{bosqich}      — bosqich tugagan
//   botNotifications/{kalit}__{tgId}    — shu odamga yuborilgan (xabardan OLDIN yoziladi: ikki marta ketgandan ko'ra ketmagani yaxshi)
//   botPrefs/{tgId} { muted, blocked }  — eslatmani o'chirgan / botni bloklagan
// ==========================================================================
"use strict";

const { FieldValue, Timestamp } = require("firebase-admin/firestore");
const { ACCESS_FLAGS, DAY_MS, escapeHtml, formatDate } = require("./payments-core.js");

const SITE_URL = "https://oliyfizika.uz/";
const MOCK_URL = `${SITE_URL}milliy-sertifikat/mock-testlar/`;
const MIN = 60 * 1000;
const HOUR = 60 * MIN;
const TZ_MS = 5 * HOUR; // Toshkent, UTC+5
const CLOSING_BEFORE_MS = HOUR;
const CLOSING_MIN_LENGTH_MS = 3 * HOUR;
const RESULT_WINDOW_MS = DAY_MS;
const EXPIRY_BEFORE_MS = 3 * DAY_MS;
const SEND_GAP_MS = 50; // Telegram chegarasi: sekundiga ~30 xabar
const FLAG_LABEL = { mockTestsAccess: "Milliy sertifikat mock testlari", attestationAccess: "Attestatsiya testlari" };

const comma = (v, d = 1) => (Number.isFinite(v) ? String(Math.round(v * 10 ** d) / 10 ** d).replace(".", ",") : "—");
const ms = (ts) => (ts && typeof ts.toMillis === "function" ? ts.toMillis() : 0);
const pad = (n) => String(n).padStart(2, "0");
/** "23.12, 18:00" (Toshkent vaqti) */
function when(t) {
  const d = new Date(t + TZ_MS);
  return `${pad(d.getUTCDate())}.${pad(d.getUTCMonth() + 1)}, ${pad(d.getUTCHours())}:${pad(d.getUTCMinutes())}`;
}
/** 23:00–07:00 (Toshkent) — xabar ovozsiz keladi */
function isNight(t) {
  const h = new Date(t + TZ_MS).getUTCHours();
  return h >= 23 || h < 7;
}
const sessionName = (s) => (/^Haqiqiy imtihon/.test(s.testTitle || "") ? s.testTitle : `Mock №${s.testNumber ?? "?"}`);
const testUrl = (s) => `${MOCK_URL}test.html?id=${encodeURIComponent(s.testId)}&session=${encodeURIComponent(s.id)}`;
const MUTE_ROW = [{ text: "🔕 Eslatmalarni o‘chirish", callback_data: "nt:off" }];

/** "62,4 ball, B+, 3-o‘rin (41 kishidan)" */
function resultLine(r) {
  return [`<b>${comma(r.score)}</b> ball`, r.level ? `daraja <b>${escapeHtml(r.level)}</b>` : "darajasiz",
    r.rank ? `${r.rank}-o‘rin (${r.participants} kishidan)` : ""].filter(Boolean).join(", ");
}

function createNotifier({ db, api, now = () => Date.now(), logger = console, sleep = (t) => new Promise((r) => setTimeout(r, t)) }) {
  /** Bir odamga bir marta. @returns {Promise<boolean>} yuborildimi */
  async function sendOnce(key, tgId, body, { reminder }) {
    const prefsRef = db.collection("botPrefs").doc(String(tgId));
    const prefs = await prefsRef.get();
    if (prefs.exists && (prefs.get("blocked") || (reminder && prefs.get("muted")))) return false;
    try {
      await db.collection("botNotifications").doc(`${key}__${tgId}`).create({ at: FieldValue.serverTimestamp() });
    } catch (error) {
      if (error.code === 6) return false; // ALREADY_EXISTS
      throw error;
    }
    const send = () => api("sendMessage", { chat_id: tgId, parse_mode: "HTML", disable_web_page_preview: true, disable_notification: isNight(now()), ...body });
    try {
      try {
        await send();
      } catch (error) {
        const wait = error.telegram?.parameters?.retry_after;
        if (!wait || wait > 60) throw error;
        await sleep(wait * 1000);
        await send();
      }
      await sleep(SEND_GAP_MS);
      return true;
    } catch (error) {
      const code = error.telegram?.error_code;
      if (code === 403 || (code === 400 && /chat not found/i.test(error.message))) await prefsRef.set({ blocked: true }, { merge: true });
      else logger.warn(`[xabar] ${key}:`, error.message);
      return false;
    }
  }

  /** uid -> tgId, faqat haqiqiy bog'lanish (telegramLinks — server yozadi) tasdiqlasa. */
  async function linkedTelegram(user) {
    const tgId = user.exists ? user.get("telegramId") : null;
    if (!Number.isSafeInteger(tgId)) return null;
    const link = await db.collection("telegramLinks").doc(String(tgId)).get();
    return link.exists && link.get("uid") === user.id ? tgId : null;
  }

  /** Mock yecha oladiganlar: ruxsati borlar + owner. */
  async function testTakers() {
    const users = db.collection("users");
    const [access, owners] = await Promise.all([
      users.where("mockTestsAccess", "==", true).get(),
      users.where("adminRole", "==", "owner").get(),
    ]);
    return [...new Map([...access.docs, ...owners.docs].map((d) => [d.id, d])).values()];
  }

  /** Bosqich bir marta bajariladi; o'rtada uzilsa, keyingi safar qolganlarga davom etadi. */
  async function once(session, stage, work) {
    const ref = db.collection("botJobs").doc(`${session.id}__${stage}`);
    if ((await ref.get()).exists) return;
    const sent = await work();
    await ref.set({ sent, at: FieldValue.serverTimestamp() });
    logger.info("[xabar] yuborildi", { session: session.id, stage, sent });
  }

  async function toTakers(s, stage, body, skipStarted) {
    let sent = 0;
    for (const user of await testTakers()) {
      const tgId = await linkedTelegram(user);
      if (!tgId) continue;
      if (skipStarted && (await db.collection("msMockAttempts").doc(`${s.id}__${user.id}`).get()).exists) continue;
      if (await sendOnce(`${s.id}__${stage}`, tgId, body, { reminder: true })) sent += 1;
    }
    return sent;
  }

  const startMarkup = (s) => ({ inline_keyboard: [[{ text: "📝 Testni boshlash", style: "success", web_app: { url: testUrl(s) } }], MUTE_ROW] });

  function announceOpen(s) {
    return toTakers(s, "open", {
      text: `📝 <b>${escapeHtml(sessionName(s))}</b> ochildi!\n\n` +
        `Yopiladi: <b>${when(ms(s.closesAt))}</b> (Toshkent vaqti)\nTest vaqti: ${s.durationMinutes} daqiqa\n\n` +
        "Natija sessiya yakunlangach shu yerga yuboriladi.",
      reply_markup: startMarkup(s),
    }, false);
  }

  function announceClosing(s) {
    return toTakers(s, "closing", {
      text: `⏰ <b>${escapeHtml(sessionName(s))}</b> yopilishiga oz qoldi: <b>${when(ms(s.closesAt))}</b> gacha boshlash mumkin. Siz hali boshlamagansiz.`,
      reply_markup: startMarkup(s),
    }, true);
  }

  async function sendResults(s) {
    const snap = await db.collection("msMockAttempts").where("sessionId", "==", s.id).get();
    let sent = 0;
    for (const doc of snap.docs) {
      const a = doc.data();
      const r = a.result;
      if (a.status !== "published" || !r || r.excluded || !Number.isFinite(r.score)) continue;
      const tgId = await linkedTelegram(await db.collection("users").doc(a.uid).get());
      if (!tgId) continue;
      const rows = [[{ text: "📖 Natija va yechimlarni ko‘rish", style: "success", web_app: { url: testUrl(s) } }]];
      if (r.certNo) rows.push([{ text: "🎓 Sertifikat", style: "primary", web_app: { url: `${MOCK_URL}sertifikat.html?cert=${encodeURIComponent(r.certNo)}` } }]);
      const ok = await sendOnce(`${s.id}__results`, tgId, {
        text: [
          `🏁 <b>${escapeHtml(sessionName(s))}</b> natijasi e’lon qilindi.`, "",
          `Ball: <b>${comma(r.score)}</b> (75 dan)`,
          `Daraja: <b>${r.level ? escapeHtml(r.level) : "berilmadi"}</b>`,
          `O‘rin: <b>${r.rank}</b> (${r.participants} kishidan)`,
          `To‘g‘ri javoblar: ${r.raw} / ${r.maxRaw}`,
        ].join("\n"),
        reply_markup: { inline_keyboard: rows },
      }, { reminder: false });
      if (ok) sent += 1;
    }
    return sent;
  }

  async function runSessions() {
    const t = now();
    const col = db.collection("msMockSessions");
    const [scheduled, finalized] = await Promise.all([
      col.where("status", "==", "scheduled").get(),
      col.where("finalizedAt", ">=", Timestamp.fromMillis(t - RESULT_WINDOW_MS)).get(),
    ]);
    const list = (snap) => snap.docs.map((d) => ({ ...d.data(), id: d.id }));
    // Natijalar birinchi: ko'p kutilgani shu. Bitta sessiyadagi xato boshqalarini to'xtatmaydi.
    const jobs = list(finalized).filter((s) => s.status === "finalized").map((s) => [s, "results", sendResults]);
    for (const s of list(scheduled)) {
      const opens = ms(s.opensAt);
      const left = ms(s.closesAt) - t;
      if (t < opens || left < 5 * MIN) continue;
      if (left <= CLOSING_BEFORE_MS && ms(s.closesAt) - opens >= CLOSING_MIN_LENGTH_MS) jobs.push([s, "closing", announceClosing]);
      else jobs.push([s, "open", announceOpen]);
    }
    for (const [s, stage, work] of jobs) {
      try {
        await once(s, stage, () => work(s));
      } catch (error) {
        logger.error(`[xabar] ${s.id} ${stage}:`, error);
      }
    }
  }

  async function runExpiry() {
    const t = now();
    const products = (await db.collection("paymentProducts").where("active", "==", true).get()).docs;
    for (const flag of ACCESS_FLAGS) {
      const snap = await db.collection("users")
        .where(`${flag}Until`, ">", Timestamp.fromMillis(t))
        .where(`${flag}Until`, "<=", Timestamp.fromMillis(t + EXPIRY_BEFORE_MS)).get();
      const mine = products.filter((p) => p.get("grants") === flag);
      for (const user of snap.docs) {
        if (user.get(flag) !== true) continue;
        const tgId = await linkedTelegram(user);
        if (!tgId) continue;
        const until = ms(user.get(`${flag}Until`));
        await sendOnce(`expiry__${user.id}__${flag}__${until}`, tgId, {
          text: `⏳ <b>${FLAG_LABEL[flag]}</b> uchun ruxsatingiz <b>${formatDate(until)}</b> da tugaydi (${Math.ceil((until - t) / DAY_MS)} kun qoldi).\n\n` +
            "Hozir uzaytirsangiz, yangi muddat qolgan kunlaringiz ustiga qo‘shiladi.",
          reply_markup: { inline_keyboard: [
            [{ text: "💳 Uzaytirish", style: "success", callback_data: mine.length === 1 ? `pp:${mine[0].id}` : "pl" }],
            MUTE_ROW,
          ] },
        }, { reminder: true });
      }
    }
  }

  return { runSessions, runExpiry };
}

module.exports = { createNotifier, sessionName, testUrl, resultLine, when, ms };
