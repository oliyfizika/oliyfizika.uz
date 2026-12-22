// ==========================================================================
// Google hisobni Telegram'ga ulash: Sozlamalar → Telegram va Mini App yo'riqnomasi.
//   python3 tools/attestatsiya-fizika/e2e/mock_server.py --port 8804 &
//   E2E_PORT=8804 node tools/attestatsiya-fizika/e2e/e2e_telegram_link.mjs
// telegramAuth va Telegram SDK soxta. Rasmlar: _private/attestatsiya-fizika/e2e/tg-*.png
// ==========================================================================
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const { chromium } = await import(process.env.PLAYWRIGHT || "/opt/npm-tools/node_modules/playwright/index.mjs");
const HERE = path.dirname(fileURLToPath(import.meta.url));
const OUT = path.join(HERE, "../../../_private/attestatsiya-fizika/e2e");
fs.mkdirSync(OUT, { recursive: true });
const B = `http://127.0.0.1:${process.env.E2E_PORT || 8804}/`;
let failed = 0;
const ok = (name, cond, detail = "") => { if (!cond) failed += 1; console.log(`${cond ? "PASS" : "FAIL"} ${name}${detail ? ` — ${detail}` : ""}`); };
const post = (p, body) => fetch(B + p, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
const person = (uid, extra = {}) => ({ fullName: "Ali Valiyev", firstName: "Ali", lastName: "Valiyev", email: `${uid}@example.com`, xp: 0, level: 1, fullAccess: false, createdAt: { __ts: [1766000000, 0] }, ...extra });
const seed = (docs) => post("__mock/seed", { docs });
const LINK = `https://t.me/Oliy_fizikaBot?start=link_${"a".repeat(32)}`;

await post("__mock/reset", {});
await seed({ "users/google1": person("google1"), "users/tg_222": person("tg_222", { telegramId: 222 }) });

const browser = await chromium.launch();
async function open({ uid = null, telegram = false, theme = "light", width = 1280, answer }) {
  const ctx = await browser.newContext({ viewport: { width, height: 860 } });
  const calls = [];
  const tme = [];
  await ctx.route(/fonts\.(googleapis|gstatic)\.com/, (r) => r.abort());
  await ctx.route(/www\.gstatic\.com\/firebasejs\//, (r) => r.fulfill({ contentType: "application/javascript", body: fs.readFileSync(path.join(HERE, "sdk", r.request().url().split("/").pop())) }));
  await ctx.route(/t\.me/, (r) => { tme.push(r.request().url()); return r.fulfill({ contentType: "text/html", body: "tg" }); });
  await ctx.route(/telegram-web-app\.js/, (r) => r.fulfill({ contentType: "application/javascript", body: `
    window.__opened = [];
    window.Telegram = { WebApp: { initData: "x", platform: "ios", colorScheme: "${theme}", initDataUnsafe: { user: { id: 222, first_name: "Ali" } },
      ready() {}, expand() {}, openLink(u) { window.__opened.push(u); }, openTelegramLink(u) { window.__opened.push(u); } } };` }));
  await ctx.route(/cloudfunctions\.net\/telegramAuth/, (r) => {
    const headers = { "Access-Control-Allow-Origin": "*", "Access-Control-Allow-Headers": "*" };
    if (r.request().method() === "OPTIONS") return r.fulfill({ status: 204, headers });
    const { mode } = r.request().postDataJSON();
    calls.push({ mode, bearer: Boolean(r.request().headers().authorization) });
    const [status, body] = answer(mode);
    return r.fulfill({ status, headers, contentType: "application/json", body: JSON.stringify(body) });
  });
  await ctx.addInitScript(([u, th, tg]) => {
    if (!sessionStorage.getItem("seeded")) {
      sessionStorage.setItem("seeded", "1");
      if (u) localStorage.setItem("mock-auth", JSON.stringify({ uid: u, email: `${u}@example.com`, displayName: "Ali Valiyev" }));
      if (tg) sessionStorage.setItem("oliyfizika:tg", "1");
    }
    localStorage.setItem("oliyfizika:theme", JSON.stringify(th));
  }, [uid, theme, telegram]);
  const page = await ctx.newPage();
  const errors = [];
  page.on("pageerror", (e) => errors.push(e.message));
  return { ctx, page, calls, tme, errors };
}
const overflow = (page) => page.evaluate(() => document.documentElement.scrollWidth - innerWidth);
const uidNow = (page) => page.evaluate(() => JSON.parse(localStorage.getItem("mock-auth") || "{}").uid);
const comeBack = (page) => page.evaluate(() => document.dispatchEvent(new Event("visibilitychange")));

for (const [theme, width] of [["light", 1280], ["dark", 390]]) {
  const { ctx, page, calls, tme, errors } = await open({ uid: "google1", theme, width, answer: () => [200, { status: "ok", url: LINK }] });
  await page.goto(`${B}dashboard/settings.html#telegram`);
  await page.waitForSelector("[data-tg-link]:not([disabled])");
  ok(`${theme}: ulash tugmasi`, (await page.textContent("[data-tg-label]")) === "Telegram’ni ulash");
  ok(`${theme}: yon tomonga chiqmaydi`, (await overflow(page)) <= 0);
  await page.screenshot({ path: path.join(OUT, `tg-settings-${theme}.png`) });
  await page.click("[data-tg-link]");
  await page.waitForURL(/t\.me/);
  ok(`${theme}: bot havolasi ochiladi`, tme[0] === LINK && calls[0].mode === "link-code" && calls[0].bearer);
  ok(`${theme}: JS xato yo'q`, !errors.length, errors.join("; "));
  await ctx.close();
}
{
  const { ctx, page } = await open({ uid: "google1", answer: () => [400, { error: "bad-mode" }] });
  await page.goto(`${B}dashboard/settings.html`);
  await page.click("[data-tg-link]:not([disabled])");
  await page.waitForSelector("[data-tg-msg]:not([hidden])");
  ok("funksiya hali yangilanmagan: tushunarli xabar", /hozircha ishga tushmagan/.test(await page.textContent("[data-tg-msg]")));
  await ctx.close();
}
{
  await seed({ "users/google1": person("google1", { telegramId: 222, telegramUsername: "ali" }) });
  const { ctx, page } = await open({ uid: "google1", answer: () => [200, {}] });
  await page.goto(`${B}dashboard/settings.html`);
  await page.waitForSelector("[data-tg-link]:not([disabled])");
  ok("ulangan holat username bilan", /Ulangan: @ali/.test(await page.textContent("[data-tg-text]")));
  await ctx.close();
}
for (const theme of ["light", "dark"]) {
  let linked = false;
  const { ctx, page, errors } = await open({ telegram: true, theme, width: 390, answer: () => [200, linked ? { status: "ok", token: "mock:google1", uid: "google1" } : { status: "unlinked" }] });
  await page.goto(`${B}index.html`);
  await page.waitForSelector(".of-modal");
  await page.waitForTimeout(500); // ochilish animatsiyasi
  await page.screenshot({ path: path.join(OUT, `tg-welcome-${theme}.png`) });
  await page.click("text=Google hisobim bor");
  await page.waitForSelector(".of-tg-guide");
  await page.waitForTimeout(500); // ochilish animatsiyasi
  await page.screenshot({ path: path.join(OUT, `tg-guide-${theme}.png`) });
  await page.click("text=Brauzerda ochish");
  ok(`Mini App ${theme}: brauzerda sozlamalar ochiladi`, (await page.evaluate(() => window.__opened[0])) === "https://oliyfizika.uz/dashboard/settings.html#telegram");
  linked = true;
  await Promise.all([page.waitForNavigation(), comeBack(page)]);
  ok(`Mini App ${theme}: qaytganda Google profilga kiradi`, (await uidNow(page)) === "google1");
  ok(`Mini App ${theme}: JS xato yo'q`, !errors.length, errors.join("; "));
  await ctx.close();
}
{
  const { ctx, page } = await open({ telegram: true, width: 390, answer: () => [200, { status: "unlinked" }] });
  await page.goto(`${B}index.html`);
  await page.click(".of-modal >> text=Email bilan kirish");
  await page.click(".of-google-btn");
  await page.waitForSelector(".of-tg-guide");
  ok("kirish oynasidagi Google tugmasi yo'riqnoma ochadi", (await page.locator(".of-modal").count()) === 1);
  await ctx.close();
}
{
  const { ctx, page, calls } = await open({ uid: "tg_222", telegram: true, width: 390, answer: () => [200, { status: "ok", token: "mock:google1", uid: "google1" }] });
  await page.goto(`${B}index.html`);
  await page.waitForFunction(() => JSON.parse(localStorage.getItem("mock-auth") || "{}").uid === "google1");
  await page.waitForTimeout(1500);
  ok("saqlangan tg_ sessiya ulangan hisobga o'tadi, takrorlanmaydi", calls.filter((c) => c.mode === "login").length === 1, JSON.stringify(calls));
  await ctx.close();
}
{
  const { ctx, page } = await open({ uid: "tg_222", telegram: true, width: 390, answer: () => [200, { status: "ok", token: "mock:tg_222", uid: "tg_222" }] });
  await page.goto(`${B}dashboard/settings.html`);
  await page.click("[data-tg-link]:not([disabled])");
  await page.waitForSelector(".of-tg-guide");
  ok("tg_ hisob: sozlamalarda ham yo'riqnoma ochiladi", (await uidNow(page)) === "tg_222");
  await ctx.close();
}
// Botdagi «Milliy sertifikat testlari» tugmasi: bo'lim sahifasi to'g'ridan-to'g'ri ochiladi va kirish ishlaydi
{
  const { ctx, page, calls, errors } = await open({ width: 390, answer: () => [200, { status: "unlinked" }] });
  await page.goto(`${B}milliy-sertifikat/milliy-sertifikat.html#tgWebAppData=x&tgWebAppVersion=8.0&tgWebAppPlatform=ios`);
  await page.waitForFunction(() => document.documentElement.classList.contains("of-tg") && !location.hash);
  await page.waitForSelector("[data-i18n='ms.kind.real']");
  for (let i = 0; i < 20 && !calls.length; i++) await page.waitForTimeout(100);
  ok("bo'lim sahifasi: Telegram orqali kirish chaqiriladi", calls[0]?.mode === "login");
  await page.waitForTimeout(500);
  await page.screenshot({ path: path.join(OUT, "tg-milliy.png") });
  ok("bo'lim sahifasi: JS xato yo'q, yon tomonga chiqmaydi", !errors.length && (await overflow(page)) <= 0, errors.join("; "));
  await ctx.close();
}

// Bot xabaridan test sahifasi to'g'ridan-to'g'ri ochilganda: kirish + bir marta qayta yuklash («Saytga kiring» da qolib ketmaydi)
{
  const { ctx, page, calls, errors } = await open({ width: 390, answer: () => [200, { status: "ok", token: "google1", uid: "google1" }] });
  let loads = 0;
  page.on("load", () => { loads += 1; });
  await page.goto(`${B}milliy-sertifikat/mock-testlar/test.html?id=mock-test-1&session=s1#tgWebAppData=x&tgWebAppVersion=8.0&tgWebAppPlatform=ios`);
  for (let i = 0; i < 80 && loads < 2; i++) await page.waitForTimeout(100);
  await page.waitForTimeout(1500);
  const text = await page.textContent("main.shell");
  ok("test sahifasi: kirgach bir marta qayta yuklanadi", loads === 2 && calls.length === 1, `loads=${loads} calls=${calls.length}`);
  ok("test sahifasi: «Saytga kiring» qolmaydi, manzil saqlanadi", !/Saytga kiring/.test(text) && page.url().includes("session=s1") && !errors.length, errors.join("; "));
  await ctx.close();
}

await browser.close();
console.log(failed ? `${failed} ta xato` : "Hammasi o'tdi");
process.exit(failed ? 1 : 0);
