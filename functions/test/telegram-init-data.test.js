"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const { verifyInitData, computeHash } = require("../telegram-init-data.js");

const TOKEN = "123456:TEST-token-for-unit-tests";

function sign(fields, token = TOKEN) {
  const params = new URLSearchParams(fields);
  params.set("hash", computeHash(params, token));
  return params.toString();
}

const NOW = 1_766_000_000_000;
const base = {
  query_id: "AAE",
  user: JSON.stringify({ id: 42, first_name: "Ali", last_name: "Valiyev", username: "ali" }),
  auth_date: String(NOW / 1000 - 60),
  signature: "abc",
};

test("to'g'ri imzo qabul qilinadi", () => {
  const { user } = verifyInitData(sign(base), TOKEN, { now: NOW });
  assert.equal(user.id, 42);
  assert.equal(user.first_name, "Ali");
});

test("boshqa token bilan imzolangan rad etiladi", () => {
  assert.throws(() => verifyInitData(sign(base, "999:other"), TOKEN, { now: NOW }), { code: "bad-hash" });
});

test("o'zgartirilgan foydalanuvchi rad etiladi", () => {
  const params = new URLSearchParams(sign(base));
  params.set("user", JSON.stringify({ id: 1, first_name: "Admin" }));
  assert.throws(() => verifyInitData(params.toString(), TOKEN, { now: NOW }), { code: "bad-hash" });
});

test("eskirgan initData rad etiladi", () => {
  const old = { ...base, auth_date: String(NOW / 1000 - 2 * 86400) };
  assert.throws(() => verifyInitData(sign(old), TOKEN, { now: NOW }), { code: "expired" });
});

test("hash yo'q bo'lsa rad etiladi", () => {
  assert.throws(() => verifyInitData(new URLSearchParams(base).toString(), TOKEN, { now: NOW }), { code: "bad-hash" });
});
