// Telegram Mini App initData tekshiruvi (rasmiy algoritm, faqat Node `crypto`).
// https://core.telegram.org/bots/webapps#validating-data-received-via-the-mini-app
//
//   data_check_string = "hash" dan boshqa barcha maydonlar, kalit bo'yicha saralangan,
//                       "key=value" ko'rinishida "\n" bilan ulangan ("signature" ham kiradi)
//   secret_key        = HMAC_SHA256(key = "WebAppData", msg = bot_token)
//   hash              = hex(HMAC_SHA256(key = secret_key, msg = data_check_string))

"use strict";

const crypto = require("node:crypto");

const DEFAULT_MAX_AGE_SEC = 24 * 60 * 60;

class InitDataError extends Error {
  constructor(code, message) {
    super(message || code);
    this.code = code;
  }
}

function computeHash(params, botToken) {
  const dataCheckString = [...params.entries()]
    .filter(([key]) => key !== "hash")
    .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
    .map(([key, value]) => `${key}=${value}`)
    .join("\n");
  const secret = crypto.createHmac("sha256", "WebAppData").update(botToken).digest();
  return crypto.createHmac("sha256", secret).update(dataCheckString).digest("hex");
}

/**
 * initData satrini tekshiradi va foydalanuvchini qaytaradi.
 * @returns {{ user: {id:number, first_name?:string, last_name?:string, username?:string}, authDate: number }}
 */
function verifyInitData(initData, botToken, { maxAgeSec = DEFAULT_MAX_AGE_SEC, now = Date.now() } = {}) {
  if (typeof initData !== "string" || !initData || initData.length > 4096) {
    throw new InitDataError("bad-init-data");
  }
  if (!botToken) throw new InitDataError("no-bot-token");

  const params = new URLSearchParams(initData);
  const hash = params.get("hash");
  if (!hash || !/^[0-9a-f]{64}$/i.test(hash)) throw new InitDataError("bad-hash");

  const expected = computeHash(params, botToken);
  const ok = crypto.timingSafeEqual(Buffer.from(expected, "hex"), Buffer.from(hash.toLowerCase(), "hex"));
  if (!ok) throw new InitDataError("bad-hash");

  const authDate = Number(params.get("auth_date"));
  if (!Number.isFinite(authDate) || authDate <= 0) throw new InitDataError("bad-auth-date");
  const ageSec = now / 1000 - authDate;
  if (ageSec > maxAgeSec || ageSec < -300) throw new InitDataError("expired");

  let user;
  try {
    user = JSON.parse(params.get("user") || "null");
  } catch {
    throw new InitDataError("bad-user");
  }
  if (!user || !Number.isSafeInteger(user.id) || user.id <= 0) throw new InitDataError("bad-user");
  return { user, authDate };
}

module.exports = { verifyInitData, computeHash, InitDataError };
