// Ta'lim yangiliklari sahifasi: yangiliklar/data/news.json ni o'qib, xulosalarni chiqaradi.
// Ma'lumot tuzilmasi: { digests: [{ id, date: "YYYY-MM-DD", slot: "ertalabki"|"kechki", items: [{ title, summary, points[], simple, sources[{ name, url }] }] }] }

const OYLAR = ["yanvar", "fevral", "mart", "aprel", "may", "iyun", "iyul", "avgust", "sentabr", "oktabr", "noyabr", "dekabr"];
const SLOT = { ertalabki: "Ertalabki son", kechki: "Kechki son" };

const list = document.querySelector("[data-news-list]");
const days = document.querySelector("[data-news-days]");
const meta = document.querySelector("[data-news-meta]");

function el(tag, cls, text) {
  const node = document.createElement(tag);
  if (cls) node.className = cls;
  if (text != null) node.textContent = text;
  return node;
}

function fmtDate(iso) {
  const [y, m, d] = iso.split("-").map(Number);
  return `${d}-${OYLAR[m - 1]}, ${y}`;
}

function safeUrl(url) {
  try {
    const u = new URL(url);
    return u.protocol === "https:" || u.protocol === "http:" ? u.href : null;
  } catch { return null; }
}

function renderItem(item, index) {
  const card = el("article", "of-card of-card--pad of-news-item");
  const h = el("h3", "of-news-item__title");
  h.append(el("span", "of-news-item__num", String(index + 1)), document.createTextNode(item.title));
  card.append(h);
  if (item.summary) card.append(el("p", "of-news-item__summary", item.summary));
  if (item.points?.length) {
    const ul = el("ul", "of-news-item__points");
    item.points.forEach((p) => ul.append(el("li", null, p)));
    card.append(ul);
  }
  if (item.simple) {
    const box = el("p", "of-news-item__simple");
    box.append(el("strong", null, "Qisqasi: "), document.createTextNode(item.simple));
    card.append(box);
  }
  if (item.sources?.length) {
    const src = el("p", "of-news-item__sources");
    src.append(el("span", null, "Manbalar: "));
    item.sources.forEach((s, i) => {
      const href = safeUrl(s.url);
      if (!href) return;
      if (i) src.append(document.createTextNode(", "));
      const a = el("a", null, s.name);
      a.href = href; a.target = "_blank"; a.rel = "noopener noreferrer";
      src.append(a);
    });
    card.append(src);
  }
  return card;
}

function renderDigest(digest) {
  const wrap = el("section", "of-news-digest");
  wrap.id = digest.id;
  wrap.append(el("h2", "of-news-digest__head", `${fmtDate(digest.date)} · ${SLOT[digest.slot] || digest.slot}`));
  digest.items.forEach((item, i) => wrap.append(renderItem(item, i)));
  return wrap;
}

function show(digests, date) {
  list.replaceChildren(...digests.filter((d) => !date || d.date === date).map(renderDigest));
  days.querySelectorAll("button").forEach((b) => b.setAttribute("aria-pressed", String(b.dataset.date === (date || ""))));
}

async function init() {
  try {
    const res = await fetch(new URL("../../../yangiliklar/data/news.json", import.meta.url), { cache: "no-cache" });
    if (!res.ok) throw new Error(res.status);
    const data = await res.json();
    const digests = [...(data.digests || [])].sort((a, b) => b.id.localeCompare(a.id));
    if (!digests.length) { list.replaceChildren(el("p", null, "Hozircha yangiliklar yo‘q.")); return; }

    const dates = [...new Set(digests.map((d) => d.date))].slice(0, 14);
    const chip = (label, date) => {
      const li = el("li");
      const b = el("button", "of-chip", label);
      b.type = "button"; b.dataset.date = date;
      b.addEventListener("click", () => show(digests.slice(0, date ? digests.length : 6), date));
      li.append(b);
      return li;
    };
    days.replaceChildren(chip("So‘nggi", ""), ...dates.map((d) => chip(fmtDate(d), d)));

    const last = digests[0];
    meta.textContent = `Oxirgi yangilanish: ${fmtDate(last.date)}, ${(SLOT[last.slot] || "").toLowerCase()}`;
    show(digests.slice(0, 6), "");
  } catch {
    list.replaceChildren(el("p", null, "Yangiliklarni yuklab bo‘lmadi. Sahifani yangilab ko‘ring."));
  } finally {
    list.setAttribute("aria-busy", "false");
  }
}

init();
