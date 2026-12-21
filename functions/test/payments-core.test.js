"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const { parseCommand, parsePayArg, nextAccess, formatPrice, escapeHtml, adminCaption, DAY_MS } = require("../payments-core.js");

const NOW = 1_766_000_000_000;

test("parseCommand: /start argument bilan", () => {
  assert.deepEqual(parseCommand("/start pay_abc123"), { command: "/start", arg: "pay_abc123" });
  assert.deepEqual(parseCommand("/start@Oliy_fizikaBot"), { command: "/start", arg: "" });
  assert.deepEqual(parseCommand("salom"), { command: "", arg: "" });
});

test("parsePayArg: faqat to'g'ri id", () => {
  assert.equal(parsePayArg("pay_AbC123xyz"), "AbC123xyz");
  assert.equal(parsePayArg("pay_../x"), null);
  assert.equal(parsePayArg("pay_ab"), null);
  assert.equal(parsePayArg("other"), null);
});

test("nextAccess: yangi foydalanuvchi — hozirdan boshlab", () => {
  const r = nextAccess(NOW, { flagOn: false, untilMs: null }, 30);
  assert.deepEqual(r, { change: "set", untilMs: NOW + 30 * DAY_MS });
});

test("nextAccess: faol muddat uzaytiriladi", () => {
  const until = NOW + 5 * DAY_MS;
  assert.deepEqual(nextAccess(NOW, { flagOn: true, untilMs: until }, 30), { change: "set", untilMs: until + 30 * DAY_MS });
});

test("nextAccess: muddati o'tgan bo'lsa hozirdan boshlanadi", () => {
  assert.deepEqual(nextAccess(NOW, { flagOn: true, untilMs: NOW - DAY_MS }, 10), { change: "set", untilMs: NOW + 10 * DAY_MS });
});

test("nextAccess: muddatsiz ruxsat bor — o'zgarmaydi", () => {
  assert.deepEqual(nextAccess(NOW, { flagOn: true, untilMs: null }, 30), { change: "none" });
});

test("nextAccess: muddatsiz mahsulot", () => {
  assert.deepEqual(nextAccess(NOW, { flagOn: false, untilMs: null }, 0), { change: "permanent" });
});

test("formatPrice va escapeHtml", () => {
  assert.equal(formatPrice(150000), "150 000 so‘m");
  assert.equal(escapeHtml("<b>&\"x\""), "&lt;b&gt;&amp;&quot;x&quot;");
});

test("adminCaption: foydalanuvchi matni HTML'dan tozalanadi", () => {
  const text = adminCaption({ tgName: "<i>Ali</i>", tgUsername: "ali", tgId: 5, uid: "tg_5", productTitle: "Mock", price: 1000, durationDays: 30 });
  assert.ok(!text.includes("<i>"));
  assert.ok(text.includes("@ali"));
});
