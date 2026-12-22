"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const { createBot } = require("../telegram-bot.js");
const { createNotifier } = require("../bot-notify.js");
const { fakeDb } = require("./fake-db.js");

const OWNER = 1;
async function setup() {
  const db = fakeDb();
  const calls = [];
  const clock = { t: Date.UTC(2026, 11, 23, 7, 0), step: 0 };
  const blocked = new Set();
  const fetchImpl = async (url, opts) => {
    clock.t += clock.step;
    const body = JSON.parse(opts.body);
    if (blocked.has(body.chat_id)) return { json: async () => ({ ok: false, error_code: 403, description: "Forbidden" }) };
    calls.push({ method: url.split("/").pop(), ...body });
    return { json: async () => ({ ok: true, result: { message_id: calls.length } }) };
  };
  const user = async (uid, tg, data) => {
    await db.collection("users").doc(uid).set({ telegramId: tg, ...data });
    await db.collection("telegramLinks").doc(String(tg)).set({ uid });
  };
  await user("owner", OWNER, { role: "admin", adminRole: "owner" });
  await user("ali", 2, { mockTestsAccess: true });
  await user("vali", 3, {});
  await user("muted", 4, { mockTestsAccess: true });
  await db.collection("botPrefs").doc("4").set({ muted: true });
  await db.collection("botPrefs").doc("5").set({ blocked: false }); // faqat /start bosgan, hisobi yo'q
  const logger = { warn() {}, error() {}, info() {} };
  const now = () => clock.t;
  const bot = createBot({ db, token: "T", fetchImpl, now, logger });
  const n = createNotifier({ db, api: bot.api, now, logger, sleep: async () => {} });
  const send = (from, extra) => bot.handleUpdate({ message: { message_id: 50, chat: { id: from, type: "private" }, from: { id: from }, ...extra } });
  const tap = (from, data) => bot.handleUpdate({ callback_query: { id: "c", from: { id: from }, data, message: { message_id: 9, chat: { id: from } } } });
  const buttons = () => calls.filter((c) => c.reply_markup?.inline_keyboard).at(-1).reply_markup.inline_keyboard.flat();
  const copies = () => calls.filter((c) => c.method === "copyMessage" && c.from_chat_id === OWNER).map((c) => c.chat_id);
  /** e'londan tasdiqlash oynasigacha */
  const prepare = async (audience = "all") => {
    await send(OWNER, { text: "/elon" });
    await send(OWNER, { text: "Ertaga yangi test!" });
    await tap(OWNER, buttons().find((b) => b.callback_data.startsWith(`ba:${audience}:`)).callback_data);
    const id = buttons()[0].callback_data.slice(3);
    calls.length = 0;
    return id;
  };
  return { db, calls, clock, blocked, n, send, tap, buttons, copies, prepare };
}

test("e'lon: ko'rib chiqish, tasdiq, tarqatish, hisobot; takrorlanmaydi", async () => {
  const x = await setup();
  await x.send(OWNER, { text: "/elon" });
  await x.send(OWNER, { photo: [{ file_id: "p" }], caption: "Rasm" });
  assert.deepEqual(x.copies(), [OWNER]);
  assert.match(x.buttons()[0].text, /Hammaga \(4\)/);
  assert.match(x.buttons()[1].text, /\(2\)/);
  await x.tap(OWNER, x.buttons()[0].callback_data);
  assert.match(x.calls.at(-1).text, /<b>4<\/b> kishiga yuborilsinmi/);
  await x.n.runBroadcasts();
  assert.equal(x.copies().length, 1, "tasdiqsiz yuborilmaydi");
  await x.tap(OWNER, x.buttons()[0].callback_data);
  x.calls.length = 0;
  x.blocked.add(5);
  await x.n.runBroadcasts();
  assert.deepEqual(x.copies(), [1, 2, 3]);
  assert.match(x.calls.at(-1).text, /<b>3<\/b> kishiga yetdi, 1 kishiga yetmadi/);
  x.calls.length = 0;
  await x.n.runBroadcasts();
  assert.equal(x.calls.length, 0);
});

test("faqat Mock ruxsati borlarga; navbatdagi e'lonni to'xtatish", async () => {
  const x = await setup();
  const id = await x.prepare("mock");
  await x.tap(OWNER, `bs:${id}`);
  await x.tap(OWNER, `bx:${id}`);
  await x.n.runBroadcasts();
  assert.deepEqual(x.copies(), []);
  const id2 = await x.prepare("mock");
  await x.tap(OWNER, `bs:${id2}`);
  await x.n.runBroadcasts();
  assert.deepEqual(x.copies(), [1, 2]);
});

test("vaqt chegarasida to'xtab, keyingi safar o'sha yerdan davom etadi", async () => {
  const x = await setup();
  const id = await x.prepare();
  await x.tap(OWNER, `bs:${id}`);
  x.clock.step = 3 * 60000;
  await x.n.runBroadcasts();
  assert.deepEqual(x.copies(), [1, 2]);
  assert.equal(x.db._store.get(`botBroadcasts/${id}`).status, "sending");
  x.clock.step = 0;
  await x.n.runBroadcasts();
  assert.deepEqual(x.copies(), [1, 2, 3, 5]);
  assert.match(x.calls.at(-1).text, /<b>4<\/b> kishiga/);
});

test("oddiy foydalanuvchi e'lon yubora olmaydi va tugmani ko'rmaydi; bekor qilingach matn e'lon bo'lmaydi", async () => {
  const x = await setup();
  await x.send(2, { text: "/elon" });
  assert.ok(!x.buttons().some((b) => b.callback_data === "bn"));
  assert.equal(x.db._store.has("botAdmin/2"), false);
  await x.tap(2, "bn");
  assert.match(x.calls.at(-1).text, /faqat sayt egasi/);
  const id = await x.prepare();
  await x.tap(2, `bs:${id}`);
  assert.equal(x.db._store.get(`botBroadcasts/${id}`).status, "draft");

  await x.send(OWNER, { text: "/start" });
  assert.ok(x.buttons().some((b) => b.callback_data === "bn"));
  await x.tap(OWNER, "bn");
  await x.tap(OWNER, "bx:draft");
  await x.send(OWNER, { text: "salom" });
  assert.deepEqual(x.copies(), []);
  await x.tap(OWNER, "bn");
  await x.send(OWNER, { photo: [{ file_id: "p" }], media_group_id: "g" });
  assert.match(x.calls.at(-1).text, /albom/);
});
