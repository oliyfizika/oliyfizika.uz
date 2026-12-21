// To'lov tizimining sof (Firebase'ga bog'liq bo'lmagan) mantiqi — alohida testlanadi.
"use strict";

const DAY_MS = 24 * 60 * 60 * 1000;

// Ruxsat bayroqlari. `<bayroq>Until` — muddat (Firestore Timestamp); maydon yo'q bo'lsa — muddatsiz.
const ACCESS_FLAGS = ["mockTestsAccess", "attestationAccess"];

function escapeHtml(value) {
  return String(value ?? "").replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]));
}

/** "/start pay_abc" -> { command: "/start", arg: "pay_abc" } ("/start@Bot" ham qabul qilinadi). */
function parseCommand(text) {
  const m = String(text || "").trim().match(/^(\/[A-Za-z0-9_]+)(?:@\w+)?(?:\s+(.*))?$/s);
  if (!m) return { command: "", arg: "" };
  return { command: m[1].toLowerCase(), arg: (m[2] || "").trim() };
}

const PRODUCT_ID_RE = /^[A-Za-z0-9]{6,40}$/;
function parsePayArg(arg) {
  const m = String(arg || "").match(/^pay_([A-Za-z0-9]{6,40})$/);
  return m ? m[1] : null;
}

/**
 * Tasdiqlangandan keyingi muddat.
 * @param {number} nowMs
 * @param {{ flagOn: boolean, untilMs: number|null }} current  foydalanuvchidagi hozirgi holat
 * @param {number} durationDays  0 yoki bo'sh — muddatsiz
 * @returns {{ change: "none"|"set"|"permanent", untilMs?: number }}
 */
function nextAccess(nowMs, current, durationDays) {
  const days = Number(durationDays) || 0;
  const active = current.flagOn && (current.untilMs == null || current.untilMs > nowMs);
  // Muddatsiz ruxsat allaqachon bor — hech narsa o'zgarmaydi.
  if (active && current.untilMs == null) return { change: "none" };
  if (days <= 0) return { change: "permanent" };
  const base = active ? current.untilMs : nowMs;
  return { change: "set", untilMs: base + days * DAY_MS };
}

function formatPrice(n) {
  const v = Math.round(Number(n) || 0);
  return `${String(v).replace(/\B(?=(\d{3})+(?!\d))/g, " ")} so‘m`;
}

function formatDate(ms) {
  return new Intl.DateTimeFormat("uz-UZ", { timeZone: "Asia/Tashkent", day: "2-digit", month: "2-digit", year: "numeric" })
    .format(new Date(ms)).replace(/\//g, ".");
}

function durationText(days) {
  const d = Number(days) || 0;
  return d > 0 ? `${d} kun` : "muddatsiz";
}

/** Admin chatidagi chek xabarining matni (holat qatori bilan). */
function adminCaption(req, statusLine = "") {
  const who = [req.tgName, req.tgUsername ? `@${req.tgUsername}` : ""].filter(Boolean).join(" ");
  const lines = [
    "<b>Yangi to‘lov cheki</b>",
    `Mahsulot: <b>${escapeHtml(req.productTitle)}</b>`,
    `Narx: ${escapeHtml(formatPrice(req.price))} · Muddat: ${escapeHtml(durationText(req.durationDays))}`,
    `Foydalanuvchi: ${escapeHtml(who || "—")}`,
    `Telegram ID: <code>${escapeHtml(req.tgId)}</code>`,
    `Hisob: <code>${escapeHtml(req.uid)}</code>`,
  ];
  if (statusLine) lines.push("", statusLine);
  return lines.join("\n");
}

module.exports = {
  ACCESS_FLAGS, DAY_MS, PRODUCT_ID_RE,
  escapeHtml, parseCommand, parsePayArg, nextAccess, formatPrice, formatDate, durationText, adminCaption,
};
