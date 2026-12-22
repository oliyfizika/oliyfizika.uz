"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const { Timestamp } = require("firebase-admin/firestore");
const { createBot } = require("../telegram-bot.js");
const { fakeDb } = require("./fake-db.js");

const NOW = 1_766_000_000_000;
const OWNER_TG = 111;
const USER_TG = 222;

async function setup() {
  const db = fakeDb();
  const calls = [];
  const fetchImpl = async (url, opts) => {
    const method = url.split("/").pop();
    const body = JSON.parse(opts.body);
    calls.push({ method, ...body });
    return { json: async () => ({ ok: true, result: { message_id: calls.length } }) };
  };
  await db.collection("users").doc("owner1").set({ role: "admin", adminRole: "owner", fullName: "Sarvar", telegramId: OWNER_TG });
  await db.collection("telegramLinks").doc(String(OWNER_TG)).set({ uid: "owner1" });
  await db.collection("users").doc("tg_222").set({ fullName: "Ali", mockTestsAccess: false, telegramId: USER_TG });
  await db.collection("telegramLinks").doc(String(USER_TG)).set({ uid: "tg_222" });
  await db.collection("paymentProducts").doc("prod123456").set({ title: "Mock testlar", price: 150000, durationDays: 30, grants: "mockTestsAccess", active: true });
  await db.collection("paymentSettings").doc("main").set({ cardNumber: "8600 1234 5678 9012", cardHolder: "S. Amirov" });
  const bot = createBot({ db, token: "T", fetchImpl, now: () => NOW, logger: { warn() {}, error() {}, info() {} } });
  return { db, bot, calls };
}

const msg = (from, extra) => ({ message: { chat: { id: from, type: "private" }, from: { id: from, first_name: "Ali", username: "ali" }, ...extra } });

test("to'liq oqim: /start pay -> chek -> owner tasdiqlaydi -> ruxsat muddat bilan ochiladi", async () => {
  const { db, bot, calls } = await setup();

  await bot.handleUpdate(msg(USER_TG, { text: "/start pay_prod123456" }));
  const pay = calls.at(-1);
  assert.equal(pay.chat_id, USER_TG);
  assert.match(pay.text, /8600 1234 5678 9012/);
  assert.match(pay.text, /150 000/);

  await bot.handleUpdate(msg(USER_TG, { photo: [{ file_id: "small", file_size: 10 }, { file_id: "big", file_size: 100 }] }));
  const toAdmin = calls.find((c) => c.method === "sendPhoto");
  assert.equal(toAdmin.chat_id, OWNER_TG);
  assert.equal(toAdmin.photo, "big");
  const reqId = toAdmin.reply_markup.inline_keyboard[0][0].callback_data.split(":")[1];
  assert.equal(db._store.get(`paymentRequests/${reqId}`).status, "pending");
  assert.equal(db._store.has(`telegramSessions/${USER_TG}`), false);

  await bot.handleUpdate({ callback_query: { id: "cb1", from: { id: OWNER_TG }, data: `ap:${reqId}` } });
  const user = db._store.get("users/tg_222");
  assert.equal(user.mockTestsAccess, true);
  assert.equal(user.mockTestsAccessUntil.toMillis(), NOW + 30 * 86400000);
  assert.equal(db._store.get(`paymentRequests/${reqId}`).status, "approved");
  assert.ok(calls.some((c) => c.method === "sendMessage" && c.chat_id === USER_TG && /tasdiqlandi/.test(c.text)));
  assert.ok(calls.some((c) => c.method === "editMessageCaption" && c.chat_id === OWNER_TG));

  // Qayta bosilsa — ikkinchi marta uzaytirilmaydi.
  await bot.handleUpdate({ callback_query: { id: "cb2", from: { id: OWNER_TG }, data: `ap:${reqId}` } });
  assert.equal(db._store.get("users/tg_222").mockTestsAccessUntil.toMillis(), NOW + 30 * 86400000);
});

test("owner bo'lmagan odam tugmani bosa olmaydi", async () => {
  const { db, bot, calls } = await setup();
  await db.collection("paymentRequests").doc("req1234567890").set({ status: "pending", uid: "tg_222", grants: "mockTestsAccess", durationDays: 30, tgId: USER_TG, productTitle: "x", price: 1 });
  await bot.handleUpdate({ callback_query: { id: "cb", from: { id: USER_TG }, data: "ap:req1234567890" } });
  assert.equal(db._store.get("users/tg_222").mockTestsAccess, false);
  assert.equal(db._store.get("paymentRequests/req1234567890").status, "pending");
  assert.match(calls.at(-1).text, /faqat sayt egasi/);
});

test("rad etish ruxsat bermaydi", async () => {
  const { db, bot } = await setup();
  await db.collection("paymentRequests").doc("req1234567890").set({ status: "pending", uid: "tg_222", grants: "mockTestsAccess", durationDays: 30, tgId: USER_TG, productTitle: "x", price: 1, adminMessages: [] });
  await bot.handleUpdate({ callback_query: { id: "cb", from: { id: OWNER_TG }, data: "rj:req1234567890" } });
  assert.equal(db._store.get("users/tg_222").mockTestsAccess, false);
  assert.equal(db._store.get("paymentRequests/req1234567890").status, "rejected");
});

test("ulanmagan foydalanuvchi ilovaga yo'naltiriladi; sessiyasiz chek qabul qilinmaydi", async () => {
  const { db, bot, calls } = await setup();
  await bot.handleUpdate(msg(999, { text: "/start pay_prod123456" }));
  assert.match(calls.at(-1).text, /avval ilovani oching/i);
  await bot.handleUpdate(msg(USER_TG, { photo: [{ file_id: "p", file_size: 5 }] }));
  assert.match(calls.at(-1).text, /Avval ilovada/);
  assert.equal([...db._store.keys()].some((k) => k.startsWith("paymentRequests/")), false);
});

test("/pay mahsulotlar tugmasini beradi, tugma bosilsa rekvizit keladi", async () => {
  const { bot, calls } = await setup();
  await bot.handleUpdate(msg(USER_TG, { text: "/pay" }));
  const list = calls.at(-1);
  const btn = list.reply_markup.inline_keyboard[0][0];
  assert.match(btn.text, /Mock testlar/);
  assert.equal(btn.callback_data, "pp:prod123456");
  await bot.handleUpdate({ callback_query: { id: "c1", data: btn.callback_data, from: { id: USER_TG }, message: { chat: { id: USER_TG } } } });
  assert.match(calls.at(-1).text, /8600 1234 5678 9012/);
});

test("Milliy sertifikat tugmasi: /start va /milliy bo'lim sahifasini ilovada ochadi", async () => {
  const { bot, calls } = await setup();
  await bot.handleUpdate(msg(USER_TG, { text: "/start" }));
  await bot.handleUpdate(msg(USER_TG, { text: "/milliy" }));
  const url = "https://oliyfizika.uz/milliy-sertifikat/milliy-sertifikat.html";
  assert.equal(calls[0].reply_markup.keyboard.flat().length, 4);
  const [welcome, milliy] = calls.slice(1).map((c) => c.reply_markup.inline_keyboard);
  assert.equal(welcome[0][0].web_app.url, url);
  assert.equal(welcome[1][0].web_app.url, "https://oliyfizika.uz/dtm-variantlari/");
  assert.equal(welcome[2][0].web_app.url, "https://oliyfizika.uz/");
  assert.equal(welcome[3][0].callback_data, "pl");
  assert.equal(welcome.length, 4);
  assert.deepEqual([welcome[0][0].style, welcome[2][0].style], ["success", "primary"]);
  assert.equal(milliy[0][0].web_app.url, url);
});
