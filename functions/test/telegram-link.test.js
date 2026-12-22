"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const { Timestamp } = require("firebase-admin/firestore");
const { createBot } = require("../telegram-bot.js");
const { CODE_TTL_MS, createLinkCode, findLinkCode, linkTelegram, maskEmail, parseLinkArg } = require("../telegram-link.js");
const { fakeDb } = require("./fake-db.js");

const NOW = 1_766_000_000_000;
const DAY = 86400000;
const TG = 222;

async function setup() {
  const db = fakeDb();
  const calls = [];
  const clock = { now: NOW };
  const fetchImpl = async (url, opts) => {
    calls.push({ method: url.split("/").pop(), ...JSON.parse(opts.body) });
    return { json: async () => ({ ok: true, result: { message_id: calls.length } }) };
  };
  await db.collection("users").doc("google1").set({ fullName: "Ali <Valiyev>", email: "alivaliyev@gmail.com", mockTestsAccess: false });
  const bot = createBot({ db, token: "T", fetchImpl, now: () => clock.now, logger: { warn() {}, error() {}, info() {} } });
  const start = (code) => bot.handleUpdate({ message: { chat: { id: TG, type: "private" }, from: { id: TG, first_name: "Ali", username: "ali" }, text: `/start link_${code}` } });
  const press = (data, from = TG) => bot.handleUpdate({ callback_query: { id: "cb", from: { id: from, username: "ali" }, data, message: { message_id: 5, chat: { id: from } } } });
  return { db, bot, calls, clock, start, press, get: (p) => db._store.get(p) };
}

test("yordamchilar: havola argumenti va email niqobi", () => {
  assert.equal(parseLinkArg(`link_${"a".repeat(32)}`), "a".repeat(32));
  assert.equal(parseLinkArg("link_qisqa"), null);
  assert.equal(parseLinkArg("pay_abcdef"), null);
  assert.equal(maskEmail("alivaliyev@gmail.com"), "al***@gmail.com");
  assert.equal(maskEmail(""), "");
});

test("Google hisob: kod -> bot tasdiq so'raydi -> ulanadi, kod qayta ishlamaydi", async () => {
  const { db, calls, start, press, get } = await setup();
  const code = await createLinkCode({ db, uid: "google1", now: NOW });
  assert.ok(`link_${code}`.length <= 64);
  assert.ok(!JSON.stringify(get("telegramLinkCodes/google1")).includes(code), "kod ochiq saqlanmaydi");

  await start(code);
  const ask = calls.at(-1);
  assert.match(ask.text, /al\*\*\*@gmail\.com/);
  assert.match(ask.text, /Ali &lt;Valiyev&gt;/);
  assert.doesNotMatch(ask.text, /alivaliyev/);
  assert.equal(get(`telegramLinks/${TG}`), undefined, "tasdiqsiz ulanmaydi");
  const data = ask.reply_markup.inline_keyboard[0][0].callback_data;
  assert.ok(Buffer.byteLength(data) <= 64);

  await press(data);
  assert.equal(get(`telegramLinks/${TG}`).uid, "google1");
  assert.equal(get("users/google1").telegramId, TG);
  assert.equal(get("users/google1").email, "alivaliyev@gmail.com");
  assert.equal(get("telegramLinkCodes/google1"), undefined);

  await press(data, 333);
  assert.equal(get("telegramLinks/333"), undefined);
});

test("muddati o'tgan yoki yangilangan kod ishlamaydi", async () => {
  const { db, calls, clock, start, press, get } = await setup();
  const old = await createLinkCode({ db, uid: "google1", now: NOW });
  const code = await createLinkCode({ db, uid: "google1", now: NOW });
  assert.equal(await findLinkCode({ db, code: old, now: NOW }), null);
  clock.now = NOW + CODE_TTL_MS + 1;
  await start(code);
  assert.match(calls.at(-1).text, /muddati tugagan/);
  await press(`lk:${code}`);
  assert.equal(get(`telegramLinks/${TG}`), undefined);
});

test("bekor qilish hech narsa ulamaydi", async () => {
  const { db, start, press, get } = await setup();
  await start(await createLinkCode({ db, uid: "google1", now: NOW }));
  await press("lx");
  assert.equal(get(`telegramLinks/${TG}`), undefined);
});

test("tg_ hisobdagi pullik ruxsat Google hisobga ko'chadi", async () => {
  const { db, press, get } = await setup();
  const until = Timestamp.fromMillis(NOW + 20 * DAY);
  await db.collection("users").doc(`tg_${TG}`).set({ telegramId: TG, mockTestsAccess: true, mockTestsAccessUntil: until });
  await db.collection("telegramLinks").doc(String(TG)).set({ uid: `tg_${TG}` });
  await press(`lk:${await createLinkCode({ db, uid: "google1", now: NOW })}`);
  assert.equal(get("users/google1").mockTestsAccess, true);
  assert.equal(get("users/google1").mockTestsAccessUntil.toMillis(), until.toMillis());
  assert.equal(get(`users/tg_${TG}`).mockTestsAccess, false);
  assert.equal(get(`users/tg_${TG}`).mockTestsAccessUntil, undefined);
});

test("muddatsiz ruxsat qisqarmaydi, muddati o'tgani ko'chmaydi", async () => {
  const { db, press, get } = await setup();
  await db.collection("users").doc("google1").set({ email: "a@b.uz", mockTestsAccess: true });
  await db.collection("users").doc(`tg_${TG}`).set({
    mockTestsAccess: true, mockTestsAccessUntil: Timestamp.fromMillis(NOW + DAY),
    attestationAccess: true, attestationAccessUntil: Timestamp.fromMillis(NOW - DAY),
  });
  await db.collection("telegramLinks").doc(String(TG)).set({ uid: `tg_${TG}` });
  await press(`lk:${await createLinkCode({ db, uid: "google1", now: NOW })}`);
  assert.equal(get("users/google1").mockTestsAccess, true);
  assert.equal(get("users/google1").mockTestsAccessUntil, undefined);
  assert.equal(get("users/google1").attestationAccess, undefined);
});

test("boshqa sayt hisobiga ulangan: jim almashtirilmaydi, tasdiq bilan almashadi", async () => {
  const { db, calls, start, press, get } = await setup();
  await db.collection("users").doc("email9").set({ email: "x@y.uz", telegramId: TG, telegramUsername: "ali", mockTestsAccess: true });
  await db.collection("telegramLinks").doc(String(TG)).set({ uid: "email9" });
  const silent = await linkTelegram({ db, uid: "google1", tgInfo: { telegramId: TG, telegramUsername: "ali" }, now: NOW });
  assert.equal(silent.error, "linked-to-other-account");
  const code = await createLinkCode({ db, uid: "google1", now: NOW });
  await start(code);
  assert.match(calls.at(-1).text, /boshqa hisobga ulangan/);
  await press(`lk:${code}`);
  assert.equal(get(`telegramLinks/${TG}`).uid, "google1");
  assert.equal(get("users/email9").telegramId, undefined);
  assert.equal(get("users/email9").mockTestsAccess, true, "boshqa sayt hisobining ruxsati olinmaydi");
  assert.equal(get("users/google1").mockTestsAccess, false);
});

test("chek kutilayotganda ulangan bo'lsa, ruxsat Google hisobga beriladi", async () => {
  const { db, bot, get } = await setup();
  await db.collection("users").doc(`tg_${TG}`).set({ telegramId: TG });
  await db.collection("telegramLinks").doc(String(TG)).set({ uid: "google1" });
  await db.collection("paymentRequests").doc("req1234567890").set({ status: "pending", uid: `tg_${TG}`, tgId: TG, grants: "mockTestsAccess", durationDays: 30 });
  await bot.decide("req1234567890", "approve", { uid: "owner1", name: "S" });
  assert.equal(get("users/google1").mockTestsAccess, true);
  assert.equal(get(`users/tg_${TG}`).mockTestsAccess, undefined);
});
