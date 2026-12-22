"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const { Timestamp } = require("firebase-admin/firestore");
const { createBot } = require("../telegram-bot.js");
const { createNotifier } = require("../bot-notify.js");
const { fakeDb } = require("./fake-db.js");

const HOUR = 3600000;
const DAY = 24 * HOUR;
const NOON = Date.UTC(2026, 11, 23, 7, 0); // 12:00 Toshkent
const ts = (t) => Timestamp.fromMillis(t);

async function setup(fail = {}) {
  const db = fakeDb();
  const calls = [];
  const clock = { t: NOON };
  const fetchImpl = async (url, opts) => {
    const body = JSON.parse(opts.body);
    const bad = fail[body.chat_id]?.shift?.();
    if (bad) return { json: async () => ({ ok: false, ...bad }) };
    calls.push({ method: url.split("/").pop(), ...body });
    return { json: async () => ({ ok: true, result: { message_id: calls.length } }) };
  };
  const user = async (uid, tg, data, linkedTo = uid) => {
    await db.collection("users").doc(uid).set({ telegramId: tg, ...data });
    await db.collection("telegramLinks").doc(String(tg)).set({ uid: linkedTo });
  };
  await user("ali", 1, { mockTestsAccess: true });
  await user("vali", 2, { mockTestsAccess: true });
  await user("guest", 3, { mockTestsAccess: false });
  await user("owner", 4, { role: "admin", adminRole: "owner" });
  await user("spoof", 5, { mockTestsAccess: true }, "boshqa"); // telegramId boshqa hisobga ulangan
  const logger = { warn() {}, error(...a) { throw new Error(a.join(" ")); }, info() {} };
  const now = () => clock.t;
  const bot = createBot({ db, token: "T", fetchImpl, now, logger });
  const waits = [];
  const n = createNotifier({ db, api: bot.api, now, logger, sleep: async (t) => { waits.push(t); } });
  const session = (id, data) => db.collection("msMockSessions").doc(id).set({
    testId: "mock-test-32", testNumber: 7, testTitle: "Haqiqiy imtihon №7 (18.01.2026)", status: "scheduled", durationMinutes: 180,
    opensAt: ts(NOON), closesAt: ts(NOON + 12 * HOUR), ...data,
  });
  const to = () => calls.map((c) => c.chat_id).sort();
  return { db, bot, n, calls, clock, session, to, waits };
}
const msg = (from, text) => ({ message: { chat: { id: from, type: "private" }, from: { id: from }, text } });

test("sessiya ochilganda ruxsati borlar va owner'ga bir marta xabar ketadi", async () => {
  const { n, calls, clock, session, to } = await setup();
  await session("s1");
  clock.t = NOON - 1;
  await n.runSessions();
  assert.equal(calls.length, 0);
  clock.t = NOON + 60000;
  await n.runSessions();
  assert.deepEqual(to(), [1, 2, 4]);
  assert.match(calls[0].text, /Haqiqiy imtihon №7/);
  assert.match(calls[0].text, /24\.12, 00:00/);
  assert.equal(calls[0].disable_notification, false);
  assert.equal(calls[0].reply_markup.inline_keyboard[0][0].web_app.url, "https://oliyfizika.uz/milliy-sertifikat/mock-testlar/test.html?id=mock-test-32&session=s1");
  await n.runSessions();
  assert.equal(calls.length, 3);
});

test("yopilishiga 1 soat qolganda faqat boshlamaganlarga; tunda ovozsiz; qisqa sessiyada yo'q", async () => {
  const { db, n, clock, calls, session, to } = await setup();
  await session("s1");
  await session("short", { opensAt: ts(NOON + 10 * HOUR), closesAt: ts(NOON + 12 * HOUR) });
  await db.collection("botJobs").doc("short__open").set({ sent: 0 });
  await db.collection("msMockAttempts").doc("s1__ali").set({ uid: "ali", sessionId: "s1", status: "in_progress" });
  clock.t = NOON + 11.5 * HOUR;
  await n.runSessions();
  assert.deepEqual(to(), [2, 4]);
  assert.match(calls[0].text, /yopilishiga oz qoldi/);
  assert.equal(calls[0].disable_notification, true);
});

test("natija: har kimga o'zining bali, qayta hisoblansa ham takrorlanmaydi, eski natijalar yuborilmaydi", async () => {
  const { db, n, clock, calls, session, to } = await setup();
  await session("s1", { status: "finalized", finalizedAt: ts(NOON) });
  await session("old", { status: "finalized", finalizedAt: ts(NOON - 3 * DAY) });
  const att = (sid, uid, result) => db.collection("msMockAttempts").doc(`${sid}__${uid}`).set({ uid, sessionId: sid, testId: "mock-test-32", status: "published", publishedAt: ts(NOON), result });
  await att("s1", "ali", { score: 62.43, level: "B+", rank: 1, participants: 2, raw: 40, maxRaw: 55, certNo: "OF26-123456" });
  await att("s1", "guest", { score: 40, level: null, rank: 2, participants: 2, raw: 12, maxRaw: 55 });
  await att("s1", "vali", { score: null, level: null, excluded: true });
  await att("old", "vali", { score: 50, level: "C+", rank: 1, participants: 2, raw: 20, maxRaw: 55 });
  clock.t = NOON + 60000;
  await n.runSessions();
  assert.deepEqual(to(), [1, 3]);
  const ali = calls.find((c) => c.chat_id === 1);
  assert.match(ali.text, /62,4/);
  assert.match(ali.text, /B\+/);
  assert.match(ali.reply_markup.inline_keyboard[1][0].web_app.url, /sertifikat\.html\?cert=OF26-123456/);
  const guest = calls.find((c) => c.chat_id === 3);
  assert.match(guest.text, /berilmadi/);
  assert.equal(guest.reply_markup.inline_keyboard.length, 1);
  await db.collection("msMockSessions").doc("s1").update({ finalizedAt: ts(clock.t) });
  await n.runSessions();
  assert.equal(calls.length, 2);
});

test("eslatma o'chirilsa — faqat natija keladi; bloklagan odam belgilanadi; 429 da kutib qayta yuboradi", async () => {
  const { db, bot, n, calls, session, to, waits } = await setup({
    2: [{ error_code: 403, description: "Forbidden: bot was blocked by the user" }],
    4: [{ error_code: 429, description: "Too Many Requests", parameters: { retry_after: 3 } }],
  });
  await bot.handleUpdate({ callback_query: { id: "c", from: { id: 1 }, data: "nt:off" } });
  calls.length = 0;
  await session("s1");
  await n.runSessions();
  assert.deepEqual(to(), [4]);
  assert.ok(waits.includes(3000));
  assert.equal(db._store.get("botPrefs/2").blocked, true);
  await bot.handleUpdate(msg(2, "/start"));
  assert.equal(db._store.get("botPrefs/2").blocked, false);
  calls.length = 0;
  await session("s2", { status: "finalized", finalizedAt: ts(NOON) });
  await db.collection("msMockAttempts").doc("s2__ali").set({ uid: "ali", sessionId: "s2", status: "published", result: { score: 50, level: "C+", rank: 1, participants: 1, raw: 1, maxRaw: 2 } });
  await n.runSessions();
  assert.deepEqual(to(), [1]);
});

test("ruxsat muddati: 3 kun qolganda bir marta, uzaytirilgach yangi muddat uchun qayta", async () => {
  const { db, n, calls, clock, to } = await setup();
  await db.collection("paymentProducts").doc("prod123456").set({ title: "Mock", active: true, grants: "mockTestsAccess" });
  await db.collection("users").doc("ali").update({ mockTestsAccessUntil: ts(NOON + 2.5 * DAY) });
  await db.collection("users").doc("vali").update({ mockTestsAccessUntil: ts(NOON + 5 * DAY) });
  await n.runExpiry();
  await n.runExpiry();
  assert.deepEqual(to(), [1]);
  assert.match(calls[0].text, /3 kun qoldi/);
  assert.equal(calls[0].reply_markup.inline_keyboard[0][0].callback_data, "pp:prod123456");
  await db.collection("users").doc("ali").update({ mockTestsAccessUntil: ts(NOON + 32.5 * DAY) });
  clock.t = NOON + 30 * DAY;
  await n.runExpiry();
  assert.equal(calls.filter((c) => c.chat_id === 1).length, 2);
});

test("doimiy menyu: Testlar, Natijalarim, Ruxsat olish, Yordam", async () => {
  const { db, bot, calls, session } = await setup();
  await bot.handleUpdate(msg(1, "📝 Testlar"));
  assert.match(calls.at(-1).text, /ochiq mock test yo‘q/);
  await session("s1", { opensAt: ts(NOON - HOUR) });
  await session("s2", { testNumber: 16, testTitle: "Fizika mock", opensAt: ts(NOON + DAY), closesAt: ts(NOON + 2 * DAY) });
  await bot.handleUpdate(msg(1, "📝 Testlar"));
  assert.match(calls.at(-1).text, /Hozir ochiq:.*№7[\s\S]*Tez orada:[\s\S]*Mock №16, 24\.12, 12:00/s);
  assert.match(calls.at(-1).reply_markup.inline_keyboard[0][0].web_app.url, /session=s1$/);

  await bot.handleUpdate(msg(1, "📊 Natijalarim"));
  assert.match(calls.at(-1).text, /Hali mock test natijangiz yo‘q/);
  await db.collection("msMockAttempts").doc("s1__ali").set({ uid: "ali", sessionId: "s1", testId: "mock-test-32", status: "published", publishedAt: ts(NOON), result: { score: 55.5, level: "B", rank: 3, participants: 41 } });
  await db.collection("msMockAttempts").doc("s0__ali").set({ uid: "ali", sessionId: "s0", testId: "mock-test-20", status: "submitted" });
  await bot.handleUpdate(msg(1, "📊 Natijalarim"));
  assert.match(calls.at(-1).text, /№7 \(18\.01\.2026\): <b>55,5<\/b> ball, daraja <b>B<\/b>, 3-o‘rin \(41 kishidan\)/);
  assert.match(calls.at(-1).text, /kutilayotgan testlar: 1 ta/);
  await bot.handleUpdate(msg(77, "📊 Natijalarim"));
  assert.match(calls.at(-1).text, /avval ilovani ochib/);

  await bot.handleUpdate(msg(1, "💳 Ruxsat olish"));
  assert.match(calls.at(-1).text, /sotuvda mahsulot yo‘q/);
  await bot.handleUpdate(msg(1, "ℹ️ Yordam"));
  assert.match(calls.at(-1).text, /yoqilgan/);
  await bot.handleUpdate({ callback_query: { id: "c", from: { id: 1 }, data: "nt:off" } });
  await bot.handleUpdate(msg(1, "ℹ️ Yordam"));
  assert.match(calls.at(-1).text, /o‘chirilgan/);
  assert.equal(calls.at(-1).reply_markup.inline_keyboard[0][0].callback_data, "nt:on");
});
