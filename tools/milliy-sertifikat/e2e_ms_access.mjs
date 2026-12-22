// ==========================================================================
// Mock testlar faqat Mock Test Access bilan: katalog, test sahifasi va avvalgi natijalar.
//   python3 tools/attestatsiya-fizika/e2e/mock_server.py --port 8806 &
//   E2E_PORT=8806 node tools/milliy-sertifikat/e2e_ms_access.mjs
// ==========================================================================
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

const { chromium } = await import(process.env.PLAYWRIGHT || "/opt/npm-tools/node_modules/playwright/index.mjs");
const HERE = path.dirname(fileURLToPath(import.meta.url));
const SDK = path.resolve(HERE, "../attestatsiya-fizika/e2e/sdk");
const OUT = process.env.E2E_OUT || fs.mkdtempSync(path.join(os.tmpdir(), "ms-access-"));
fs.mkdirSync(OUT, { recursive: true });
const B = `http://127.0.0.1:${process.env.E2E_PORT || 8806}/`;
const DIR = `${B}milliy-sertifikat/mock-testlar/`;
let failed = 0;
const ok = (name, cond, detail = "") => { if (!cond) failed += 1; console.log(`${cond ? "PASS" : "FAIL"} ${name}${detail ? ` — ${detail}` : ""}`); };
const post = (p, body) => fetch(B + p, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
const T0 = new Date(); // brauzer va soxta server vaqti bir xil
const ts = (h) => ({ __ts: [Math.floor(T0.getTime() / 1000) + h * 3600, 0] });
const session = (n, from, to, status = "scheduled") => ({ testId: `mock-test-${n}`, testNumber: n, testTitle: `Fizika Mock Test №${n}`, opensAt: ts(from), closesAt: ts(to), durationMinutes: 180, status, createdBy: "ms" });

await post("__mock/reset", {});
await post("__mock/clock", { iso: T0.toISOString() });
await post("__mock/seed", { docs: {
  "users/free": { fullName: "Ali Valiyev", email: "free@example.com" },
  "users/paid": { fullName: "Vali Aliyev", email: "paid@example.com", mockTestsAccess: true },
  "users/ms": { fullName: "Bo‘lim Admini", email: "ms@example.com", role: "admin", adminSections: ["milliy-sertifikat"] },
  "msMockSettings/config": { practiceTests: ["mock-test-1"] },
  "msMockSessions/open3": session(3, -1, 6),
  "msMockSessions/old4": session(4, -72, -60, "finalized"),
  "msMockAttempts/old4__free": { uid: "free", name: "Ali Valiyev", sessionId: "old4", testId: "mock-test-4", status: "published", startedAt: ts(-71), submittedAt: ts(-69), updatedAt: ts(-69), answers: {}, result: { score: 51.5, level: "C+", percent: 73.6, raw: 20, maxRaw: 55 }, publishedAt: ts(-59) },
  "paymentProducts/ms30": { title: "Milliy sertifikat — 30 kun", price: 50000, durationDays: 30, grants: "mockTestsAccess", active: true, order: 1 },
} });

const browser = await chromium.launch();
const WAIT = { timeout: 10000 };
async function open(uid, url, { theme = "light", width = 1280 } = {}) {
  const ctx = await browser.newContext({ viewport: { width, height: 860 } });
  await ctx.route(/fonts\.(googleapis|gstatic)\.com/, (r) => r.abort());
  await ctx.route(/www\.gstatic\.com\/firebasejs\//, (r) => r.fulfill({ contentType: "application/javascript", body: fs.readFileSync(path.join(SDK, r.request().url().split("/").pop())) }));
  await ctx.addInitScript(([u, th]) => {
    localStorage.setItem("mock-auth", JSON.stringify({ uid: u, email: `${u}@example.com`, displayName: u }));
    localStorage.setItem("oliyfizika:theme", JSON.stringify(th));
  }, [uid, theme]);
  const page = await ctx.newPage();
  page.errs = [];
  page.on("pageerror", (e) => page.errs.push(e.message));
  await page.goto(url);
  return { ctx, page };
}
const cardOf = (page, n) => page.locator(`article[aria-labelledby="mock-mock-test-${n}"]`);

for (const [theme, width] of [["light", 1280], ["dark", 390]]) {
  const { ctx, page } = await open("free", `${DIR}index.html`, { theme, width });
  await page.waitForSelector("[data-mock-offer]");
  ok(`${theme}: ochiq sessiya — «Ruxsat olish»`, await cardOf(page, 3).locator("[data-mock-offer]").count() === 1);
  ok(`${theme}: erkin mashq testi ham yopiq`, await cardOf(page, 1).locator("[data-mock-offer]").count() === 1);
  ok(`${theme}: avvalgi natija ochiq`, /Natijani ko‘rish/.test(await cardOf(page, 4).textContent()));
  ok(`${theme}: yon tomonga chiqmaydi`, await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
  await page.waitForTimeout(700);
  await page.screenshot({ path: path.join(OUT, `katalog-${theme}.png`) });
  await cardOf(page, 3).locator("[data-mock-offer]").click();
  await page.waitForSelector(".of-offer__item");
  ok(`${theme}: to'lov oynasida mahsulot`, /30 kun/.test(await page.textContent(".of-offer")));
  ok(`${theme}: JS xato yo'q`, !page.errs.length, page.errs.join("; "));
  await ctx.close();
}
for (const [theme, width] of [["light", 1280], ["dark", 390]]) {
  const { ctx, page } = await open("free", `${DIR}test.html?id=mock-test-3&session=open3`, { theme, width });
  const btn = page.getByRole("button", { name: "Ruxsat olish" });
  await btn.waitFor();
  ok(`${theme}: to'g'ridan-to'g'ri havola — ruxsat talab qilinadi`, await page.locator("#examScreen").isHidden());
  await page.screenshot({ path: path.join(OUT, `test-${theme}.png`) });
  await btn.click();
  await page.waitForSelector(".of-offer__item");
  await page.waitForTimeout(500);
  await page.screenshot({ path: path.join(OUT, `oyna-${theme}.png`) });
  ok(`${theme}: test sahifasida to'lov oynasi`, !page.errs.length, page.errs.join("; "));
  await ctx.close();
}
{
  const { ctx, page } = await open("free", `${DIR}test.html?id=mock-test-1`);
  await page.getByRole("button", { name: "Ruxsat olish" }).waitFor();
  ok("erkin mashq: ruxsatsiz ochilmaydi", true);
  await page.goto(`${DIR}test.html?id=mock-test-4`);
  await page.waitForSelector("#resultScreen:not([hidden])", WAIT);
  ok("avvalgi natija ruxsatsiz ham ko'rinadi", /51,5/.test(await page.textContent("#resultScreen")));
  await ctx.close();
}
for (const uid of ["paid", "ms"]) {
  const { ctx, page } = await open(uid, `${DIR}index.html`);
  await page.waitForSelector("[data-mock-start]");
  ok(`${uid}: katalogda qulf yo'q`, await page.locator("[data-mock-offer]").count() === 0);
  await page.goto(`${DIR}test.html?id=mock-test-3&session=open3`);
  await page.waitForSelector("#startScreen:not([hidden])", WAIT);
  ok(`${uid}: ochiq sessiyada test boshlanadi`, await page.getByRole("button", { name: "Ruxsat olish" }).count() === 0);
  await ctx.close();
}
await browser.close();
console.log(failed ? `${failed} ta xato` : `Hammasi o'tdi — ${OUT}`);
process.exit(failed ? 1 : 0);
