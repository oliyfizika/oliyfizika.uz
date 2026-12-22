// ==========================================================================
// Interaktiv mock testlar katalogi (milliy-sertifikat/mock-testlar/index.html) — OliyFizika 2.0 qobig'ida.
//
// Test engine'iga TEGILMAYDI. Katalog mavjud modullardan faqat o'qiydi:
//   config.js       — CATALOG_URL (data/tests.json)
//   access-gate.js  — checkMockAccess() (engine bilan bir xil ruxsat mantig'i, REQUIRE_MOCK_ACCESS)
//   storage.js      — loadState() (qurilmadagi urinish holati: davom etmoqda / yakunlangan)
//   scoring.js      — itemCount(), countFilledItems() (band sonlari)
// Kartadagi sonlar test JSON faylining o'zidan hisoblanadi (eski catalog.js dagi kabi).
// Mehmon "Kirish va boshlash" ni bossa — saytning mavjud kirish oynasi; kirgandan so'ng aynan shu testga qaytadi.
// ==========================================================================

import { icon } from "../ui/icons.js";
import { revealOnScroll } from "../ui/reveal.js";
import { bindProtectedLinks } from "../auth/auth-gate.js";
import { CATALOG_URL } from "../../../milliy-sertifikat/mock-testlar/js/config.js";
import { checkMockAccess } from "../../../milliy-sertifikat/mock-testlar/js/access-gate.js";
import { loadState } from "../../../milliy-sertifikat/mock-testlar/js/storage.js";
import { itemCount, countFilledItems } from "../../../milliy-sertifikat/mock-testlar/js/scoring.js";
import { fetchOverlay, applyOverlay } from "../../../milliy-sertifikat/mock-testlar/js/i18n-content.js";
import { t } from "../core/i18n.js";
import * as ss from "../../../milliy-sertifikat/mock-testlar/js/session-service.js";
import { listImportedTests } from "../../../milliy-sertifikat/mock-testlar/js/remote-test.js";
import { testKind, examDate, numberExams } from "../../../milliy-sertifikat/mock-testlar/js/test-kind.js";

const BASE = new URL("../../../milliy-sertifikat/mock-testlar/", import.meta.url);
const resolve = (p) => new URL(p, BASE).href;
const $ = (s, r = document) => r.querySelector(s);
const $$ = (s, r = document) => [...r.querySelectorAll(s)];
const esc = (v) => String(v ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const norm = (t) => String(t || "").toLowerCase().replace(/[‘’ʻʼ`´']/g, "'").replace(/№/g, " ").replace(/\s+/g, " ").trim();

const state = { tests: [], uid: null, hasAccess: true, query: "", group: new URLSearchParams(location.search).get("tur") || "all", sessions: [], practice: [], myAttempts: [] };

const fmtDate = (ms) => ss.fmtTashkent(ms, { year: false });
const comma = (v) => (Number.isFinite(Number(v)) ? String(Math.round(Number(v) * 100) / 100).replace(".", ",") : "—");

/**
 * Yopiq rejim (sessiyalar): { kind, label, tone, href, open } yoki null.
 *   open — ochiq sessiya; mine — foydalanuvchi qatnashgan (natija kutilmoqda / e'lon qilingan); upcoming — keyingi sessiya.
 */
function sessionInfo(test) {
  const list = state.sessions.filter((s) => s.testId === test.id);
  const open = list.find((s) => ss.sessionPhase(s) === "open");
  const mine = state.myAttempts.filter((a) => a.testId === test.id)
    .map((a) => ({ a, s: list.find((s) => s.id === a.sessionId) })).filter((x) => x.s)
    .sort((x, y) => ss.toMs(y.s.opensAt) - ss.toMs(x.s.opensAt));
  const href = (s) => `test.html?id=${encodeURIComponent(test.id)}&session=${encodeURIComponent(s.id)}`;
  if (open) {
    const my = mine.find((x) => x.s.id === open.id);
    if (my && my.a.status !== "in_progress") return { kind: "pending", label: "Topshirildi • natija kutilmoqda", tone: "blue", href: href(open), cta: "Holatni ko‘rish" };
    return { kind: "open", label: `Ochiq • ${fmtDate(ss.toMs(open.closesAt))} gacha`, tone: "green", href: href(open), cta: my ? "Davom ettirish" : "Testni boshlash", open: true };
  }
  if (mine.length) {
    const { a, s } = mine[0];
    if (a.status === "published" && a.result) return { kind: "published", label: `Natija: ${comma(a.result.score)} ball${a.result.level ? ` • ${a.result.level}` : ""}`, tone: "green", href: href(s), cta: "Natijani ko‘rish" };
    return { kind: "pending", label: "Natija kutilmoqda", tone: "blue", href: href(s), cta: "Holatni ko‘rish" };
  }
  const up = list.filter((s) => ss.sessionPhase(s) === "upcoming").sort((x, y) => ss.toMs(x.opensAt) - ss.toMs(y.opensAt))[0];
  if (up) return { kind: "upcoming", label: `Ochiladi: ${fmtDate(ss.toMs(up.opensAt))}`, tone: "orange", href: `test.html?id=${encodeURIComponent(test.id)}`, cta: "Batafsil" };
  return null;
}

/** Qurilmadagi urinish holati (eski catalog.js bilan bir xil qoidalar). */
function attemptStatus(test) {
  if (!state.uid || test.imported) return null;
  const saved = loadState(test.id, state.uid);
  if (!saved || !saved.attemptId) return null;
  if (saved.submitted) return { kind: "done", label: t("ms.card.done", "Yakunlangan") };
  if (Date.now() < saved.deadlineTs) {
    const n = countFilledItems(test.questions, saved.answers || {});
    return { kind: "progress", label: t("ms.card.progress", `Davom etmoqda • ${n}/${itemCount(test.questions)}`, { a: n, b: itemCount(test.questions) }) };
  }
  return { kind: "expired", label: t("ms.card.expired", "Vaqti tugagan") };
}

/** Haqiqiy imtihon testi — imtihon sanasi bilan nomlanadi, qolganlari — o'z nomi bilan. */
function titleOf(test) {
  if (!test.exam) return test.title;
  const { date, shift } = test.exam;
  return shift ? t("ms.exam.titleShift", `${date} imtihoni, ${shift}-smena`, { d: date, n: shift }) : t("ms.exam.title", `${date} imtihoni`, { d: date });
}

function card(test) {
  // Import qilingan test (Firestore): savollar yopiq — sonlar metadan
  const total = test.imported ? test.questionCount : test.questions.length;
  const mcq = test.imported ? test.mcqCount : test.questions.filter((q) => q.type === "mcq").length;
  const bands = test.imported ? test.itemCount : itemCount(test.questions);
  const sess = sessionInfo(test);
  const practice = !test.imported && state.practice.includes(test.id);
  const local = attemptStatus(test);
  // Yopiq rejim: sessiya holati ustun; aks holda erkin mashq yoki avvalgi (saqlangan) mashq natijasi; qolgani — yopiq.
  let st = sess || (practice ? local : local?.kind === "done" ? local : null);
  if (!st && !practice) st = { kind: "closed", label: "Yopiq" };
  if (practice && !sess) st = st ? { ...st, label: `Mashq • ${st.label}` } : { kind: "practice", label: "Erkin mashq" };
  const href = sess?.href || `test.html?id=${encodeURIComponent(test.id)}`;
  const saved = state.uid && !test.imported ? loadState(test.id, state.uid) : null;
  const label = !state.uid ? t("ms.card.login", "Kirish va boshlash")
    : sess ? sess.cta
      : saved?.submitted ? t("ms.card.result", "Natijani ko‘rish")
        : !practice ? "Batafsil"
          : saved && saved.attemptId ? t("ms.card.resume", "Davom ettirish") : t("ms.card.start", "Testni boshlash");
  // Ruxsat yo'q: natijasi yoki boshlangan sessiyasi bor testdan boshqasida — «Ruxsat olish»
  const locked = Boolean(state.uid) && !state.hasAccess && !saved?.submitted && !state.myAttempts.some((a) => a.testId === test.id);
  const tone = st?.tone || (st?.kind === "done" ? "green" : st?.kind === "progress" ? "blue" : st?.kind === "closed" ? "gray" : "orange");
  const title = titleOf(test);
  const numLabel = test.exam ? (test.no ? t("ms.exam.num", `Haqiqiy imtihon №${test.no}`, { n: test.no }) : t("ms.exam.noNum", "Haqiqiy imtihon"))
    : t("ms.card.num", `Mock test №${test.number}`, { n: test.number });
  const search = [title, numLabel, ...(test.exam ? [] : [test.title, `mock test ${test.number}`, test.number]), test.sourceVariant, test.subtitle].join(" ");
  return `
    <li data-search-text="${esc(search)}">
      <article class="of-card of-mock" aria-labelledby="mock-${esc(test.id)}">
        <div class="of-mock__top">
          <span class="of-mock__num">${esc(numLabel)}</span>
          ${st ? `<span class="of-badge of-badge--${tone}">${esc(st.label)}</span>` : ""}
        </div>
        <h3 class="of-mock__title" id="mock-${esc(test.id)}">${esc(title)}</h3>
        ${test.sourceVariant && !test.exam ? `<p class="of-mock__variant">${esc(test.sourceVariant)}</p>` : ""}
        <ul class="of-mock__meta" aria-label="${esc(t("ms.card.meta", "Test tarkibi"))}">
          <li>${t("ms.card.questions", `<b>${total}</b> ta savol`, { n: total })}</li>
          <li>${t("ms.card.minutes", `<b>${esc(test.durationMinutes)}</b> daqiqa`, { n: esc(test.durationMinutes) })}</li>
          <li>${t("ms.card.kinds", `<b>${mcq} + ${total - mcq}</b> test / ochiq`, { a: mcq, b: total - mcq })}</li>
          <li>${t("ms.card.bands", `<b>${bands}</b> ta band`, { n: bands })}</li>
        </ul>
        ${locked ? `<button type="button" class="of-btn of-btn--soft of-mock__cta" data-mock-offer aria-label="${esc(`${t("ms.card.getAccess", "Ruxsat olish")}: ${title}`)}">${icon("lock")} ${esc(t("ms.card.getAccess", "Ruxsat olish"))}</button>`
    : `<a class="of-btn ${st?.kind === "open" || (practice && st?.kind !== "done") ? "of-btn--primary" : "of-btn--soft"} of-mock__cta" href="${esc(href)}" data-mock-start
           aria-label="${esc(`${label}: ${title}`)}">${esc(label)} ${icon("arrowRight")}</a>`}
      </article>
    </li>`;
}

// Guruhlar tartibi: haqiqiy imtihon testlari → mutaxassislar testlari → arxiv.
// Arxiv — katalogdan yashirilgan (takror) testlar; faqat shu testda natijasi yoki sessiyasi bor foydalanuvchiga ko'rinadi.
const GROUPS = [
  { id: "real", title: () => t("ms.kind.real", "Haqiqiy imtihon savollari"), chip: () => t("ms.kind.realShort", "Haqiqiy imtihon"),
    lead: () => t("ms.kind.realLead", "Milliy sertifikat imtihonlarida tushgan savollar, o‘tkazilgan sanasi bilan.") },
  { id: "expert", title: () => t("ms.kind.expert", "Mutaxassislar tomonidan tayyorlangan testlar"), chip: () => t("ms.kind.expertShort", "Mutaxassislar testlari"),
    lead: () => t("ms.kind.expertLead", "Milliy sertifikat to‘plamidagi va imtihon formatida tuzilgan boshqa mock testlar.") },
  { id: "archive", title: () => t("ms.kind.archive", "Arxivdagi testlaringiz"), chip: () => t("ms.kind.archiveShort", "Arxiv"),
    lead: () => t("ms.kind.archiveLead", "Bu testlar katalogdan olingan, natijalaringiz saqlangan.") },
];
const groupOf = (test) => (test.hidden ? "archive" : test.kind);

function renderGroups() {
  const groups = GROUPS.map((g) => ({ ...g, tests: state.tests.filter((x) => groupOf(x) === g.id) })).filter((g) => g.tests.length);
  if (!groups.some((g) => g.id === state.group)) state.group = "all";
  const chips = [{ id: "all", label: t("ms.kind.all", "Hammasi"), n: state.tests.length }, ...groups.map((g) => ({ id: g.id, label: g.chip(), n: g.tests.length }))];
  $("[data-mock-groups]").innerHTML = `
    <div class="of-chips of-mock-chips" role="group" aria-label="${esc(t("ms.kind.filter", "Test turi"))}">
      ${chips.map((c) => `<button type="button" class="of-chip" data-group-chip="${c.id}" aria-pressed="${c.id === state.group}">${esc(c.label)} <small>${c.n}</small></button>`).join("")}
    </div>
    ${groups.map((g) => `
    <section class="of-mock-group" data-mock-group="${g.id}" aria-labelledby="mockGroup-${g.id}">
      <h2 class="of-mock-group__title" id="mockGroup-${g.id}">${esc(g.title())}</h2>
      <p class="of-mock-group__lead">${esc(g.lead())}</p>
      <ul class="of-mock-grid" data-mock-list>${g.tests.map(card).join("")}</ul>
    </section>`).join("")}`;
  $$("[data-group-chip]").forEach((b) => b.addEventListener("click", () => {
    state.group = b.dataset.groupChip;
    $$("[data-group-chip]").forEach((x) => x.setAttribute("aria-pressed", String(x === b)));
    applyFilter();
  }));
}

function applyFilter() {
  let visible = 0;
  $$("[data-mock-group]").forEach((group) => {
    const inGroup = state.group === "all" || group.dataset.mockGroup === state.group;
    let shown = 0;
    $$("[data-mock-list] > li", group).forEach((li) => {
      const ok = inGroup && (!state.query || norm(li.dataset.searchText).includes(state.query));
      li.hidden = !ok;
      if (ok) shown++;
    });
    group.hidden = !shown;
    visible += shown;
  });
  const total = state.tests.length;
  $("[data-mock-count]").textContent = visible === total ? t("ms.cat.count", `${total} ta test`, { n: total }) : t("ms.cat.countOf", `${visible} / ${total} ta test`, { a: visible, b: total });
  let note = $("[data-mock-groups] > .of-search-empty");
  if (!visible) {
    if (!note) {
      note = document.createElement("p");
      note.className = "of-search-empty of-subtle";
      note.setAttribute("role", "status");
      $("[data-mock-groups]").append(note);
    }
    note.textContent = t("ms.cat.empty", "Qidiruv bo‘yicha mock test topilmadi.");
  } else note?.remove();
  return visible;
}

function setupSearch() {
  const apply = () => window.OFShell?.setSearch({
    placeholder: t("ms.cat.placeholder", "Mock testni qidirish…"),
    label: t("ms.cat.searchLabel", "Mock testlar bo‘yicha qidirish"),
    onQuery: (q) => { state.query = norm(q); return state.tests.length ? applyFilter() : 0; },
  });
  if (window.OFShell) apply();
  else document.addEventListener("of:shell-ready", apply, { once: true });
}

function openOffer() {
  import("../payments/access-offer.js").then((m) => m.openAccessOffer({ grants: "mockTestsAccess" })).catch((e) => console.error("[ms] ruxsat oynasi:", e));
}

function showError(text) {
  const list = $("[data-mock-groups]");
  list.innerHTML = `<div class="of-alert of-alert--error" role="alert">${icon("alert")}<span>${esc(text)}</span></div>`;
}

async function init() {
  $$("[data-icon]").forEach((el) => { el.innerHTML = icon(el.dataset.icon); });
  setupSearch();

  const access = await checkMockAccess();
  const hint = $("[data-user-hint]");
  if (access.allowed) {
    state.uid = access.session.uid;
    hint.textContent = t("ms.cat.hintIn", `Siz ${access.session.name} sifatida kirgansiz. Natijalar shu nom bilan saqlanadi.`, { name: access.session.name });
    hint.hidden = false;
  } else if (access.reason === "login") {
    hint.textContent = t("ms.cat.hintLogin", "Testni boshlash uchun saytdagi akkauntingiz bilan kiring — ism va familiya profilingizdan olinadi.");
    hint.hidden = false;
  } else if (access.reason === "access") {
    // Katalog ko'rinadi, testlar esa yopiq; avval qatnashgan testlar natijasi ochiladi.
    state.uid = access.session.uid;
    state.hasAccess = false;
    hint.textContent = t("ms.cat.noAccess", "Mock testlarni yechish uchun ruxsat kerak. Avval yechgan testlaringiz natijasi ochiq qoladi.");
    hint.hidden = false;
  } else {
    showError(t("ms.cat.accessFail", "Ruxsatni tekshirib bo‘lmadi. Sahifani yangilang."));
    return;
  }

  try {
    const catalog = await fetch(resolve(CATALOG_URL), { cache: "no-cache" }).then((r) => {
      if (!r.ok) throw new Error(`Katalog yuklanmadi (${r.status})`);
      return r.json();
    });
    const results = await Promise.allSettled(catalog.tests.map(async (entry) => {
      const [test, overlay] = await Promise.all([
        fetch(resolve(entry.file), { cache: "no-cache" }).then((r) => {
          if (!r.ok) throw new Error(`${entry.file}: ${r.status}`);
          return r.json();
        }),
        fetchOverlay(entry.file),
      ]);
      return { ...applyOverlay(test, overlay), exam: examDate(test.sourceVariant), kind: testKind({ kind: entry.kind, sourceVariant: test.sourceVariant }), hidden: entry.hidden === true };
    }));
    results.filter((r) => r.status === "rejected").forEach((r) => console.error("Test yuklanmadi:", r.reason));
    state.tests = results.filter((r) => r.status === "fulfilled").map((r) => r.value);
    // Raqamlash uchun draft testlar ham kerak; ro'yxatga esa faqat draft bo'lmaganlari chiqadi.
    let numbered = true;
    const imported = await listImportedTests({ includeDrafts: true, strict: true }).catch((e) => {
      console.warn("[ms] import qilingan testlar:", e?.code || e);
      numbered = false;
      return [];
    });
    imported.forEach((m) => {
      const t = { id: m.id, number: m.number, title: m.title, sourceVariant: m.sourceVariant || null, subtitle: m.subtitle || "", durationMinutes: m.durationMinutes,
        questionCount: m.questionCount, mcqCount: m.mcqCount, itemCount: m.itemCount, imported: true, draft: m.draft === true, kind: testKind(m) };
      const i = state.tests.findIndex((x) => x.id === m.id);
      if (i >= 0) state.tests[i] = { ...t, kind: state.tests[i].kind, hidden: state.tests[i].hidden }; else state.tests.push(t);
    });
    state.tests.sort((a, b) => (a.number || 0) - (b.number || 0));
    const [settings, sessions, mine] = await Promise.all([
      ss.getSettings(),
      ss.listSessions().catch((e) => { console.warn("[ms] sessiyalar:", e?.code || e); return []; }),
      state.uid ? ss.listMyAttempts(state.uid).catch((e) => { console.warn("[ms] urinishlar:", e?.code || e); return []; }) : [],
    ]);
    state.practice = settings.practiceTests || [];
    state.sessions = sessions;
    state.myAttempts = mine;
    state.tests.forEach((x) => { x.exam = x.kind === "real" ? x.exam || examDate(x.sourceVariant) : null; });
    if (numbered) numberExams(state.tests);
    state.tests = state.tests.filter((x) => !x.draft && (!x.hidden || sessionInfo(x) || attemptStatus(x)));
  } catch (error) {
    console.error("Mock testlar katalogini yuklab bo‘lmadi:", error);
    showError(t("ms.cat.loadFail", "Testlarni yuklab bo‘lmadi. Sahifani yangilab ko‘ring."));
    return;
  }

  // Ochiq yoki natijasi kutilayotgan sessiya birinchi; qolgani: haqiqiy imtihonlar — sanasi bo'yicha (№1 dan), boshqalar — raqami bo'yicha.
  const rank = (x) => (["open", "pending"].includes(sessionInfo(x)?.kind) ? 0 : 1);
  state.tests.sort((a, b) => rank(a) - rank(b) || (a.exam?.sort || 0) - (b.exam?.sort || 0) || (a.number || 0) - (b.number || 0));
  const list = $("[data-mock-groups]");
  renderGroups();
  list.removeAttribute("aria-busy");
  list.addEventListener("click", (e) => { if (e.target.closest("[data-mock-offer]")) openOffer(); });
  if (!state.uid) bindProtectedLinks(list, "a[data-mock-start]");
  applyFilter();
  $$("[data-mock-list]", list).forEach((ul) => revealOnScroll(ul.children, { maxIndex: 6 }));
}

init();
