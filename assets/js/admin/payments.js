// Admin: To'lovlar (admin/tolovlar.html) — mahsulotlar, rekvizitlar, so'nggi cheklar.
// Cheklarni tasdiqlash — Telegram'da (bot owner'ga tugmalar bilan yuboradi); bu sahifa tarixni ko'rsatadi.
// Xavfsizlik — firestore.rules: paymentProducts / paymentSettings ('kirish-huquqlari'), paymentRequests (o'qish — shu bo'lim).
import { requireAdmin, $, esc, fillIcons, stateBox, errorText, confirmAction, formatDateTime, num } from "./admin-common.js";
import { toast } from "../ui/feedback.js";

fillIcons($("#adminPage"));
const { fb } = await requireAdmin({ section: "kirish-huquqlari" });
const { collection, doc, getDoc, getDocs, setDoc, addDoc, deleteDoc, query, orderBy, limit, serverTimestamp } = fb.fsSdk;

const GRANT_LABEL = { mockTestsAccess: "Mock Test Access", attestationAccess: "Attestatsiya — Fizika" };
const STATUS = { pending: ["Kutilmoqda", "of-badge--warning"], approved: ["Tasdiqlangan", "of-badge--success"], rejected: ["Rad etilgan", "of-badge--danger"] };

function setMsg(el, text, type = "success") {
  if (!text) { el.hidden = true; return; }
  el.hidden = false;
  el.className = `of-alert ${type === "error" ? "of-alert--error" : "of-alert--success"}`;
  el.textContent = text;
}

// ------------------------------------------------------------ rekvizitlar
const settingsForm = $("[data-settings-form]");
const settingsMsg = $("[data-settings-msg]");
const settingsRef = doc(fb.db, "paymentSettings", "main");

async function loadSettings() {
  try {
    const snap = await getDoc(settingsRef);
    const s = snap.exists() ? snap.data() : {};
    $("#cardNumber").value = s.cardNumber || "";
    $("#cardHolder").value = s.cardHolder || "";
    $("#payNote").value = s.note || "";
    $("#botUsername").value = s.botUsername || "Oliy_fizikaBot";
  } catch (error) {
    setMsg(settingsMsg, errorText(error), "error");
  }
}

settingsForm.addEventListener("submit", async (e) => {
  e.preventDefault();
  const botUsername = $("#botUsername").value.trim().replace(/^@/, "");
  if (botUsername && !/^[A-Za-z0-9_]{5,32}$/.test(botUsername)) {
    setMsg(settingsMsg, "Bot nomi noto‘g‘ri (faqat lotin harflari, raqam va _).", "error");
    return;
  }
  try {
    await setDoc(settingsRef, {
      cardNumber: $("#cardNumber").value.trim(),
      cardHolder: $("#cardHolder").value.trim(),
      note: $("#payNote").value.trim(),
      ...(botUsername ? { botUsername } : {}),
      updatedAt: serverTimestamp(),
    });
    setMsg(settingsMsg, "Rekvizitlar saqlandi.");
    toast("Rekvizitlar saqlandi.");
  } catch (error) {
    setMsg(settingsMsg, errorText(error, "Saqlab bo‘lmadi."), "error");
  }
});

// ------------------------------------------------------------ mahsulotlar
const productList = $("[data-product-list]");
const productState = $("[data-product-state]");
const form = $("[data-product-form]");
const formMsg = $("[data-product-msg]");
const submitBtn = $("[data-product-submit]");
const cancelBtn = $("[data-product-cancel]");
let editingId = null;
let products = new Map();

function productItem(id, p) {
  const days = p.durationDays > 0 ? `${p.durationDays} kun` : "muddatsiz";
  return `<li class="of-admin-list__item" data-id="${esc(id)}">
    <div class="of-admin-list__who"><b>${esc(p.title)}</b>
      <span class="of-admin-note">${esc(num(p.price))} so‘m · ${esc(days)} · ${esc(GRANT_LABEL[p.grants] || p.grants)} · ${p.active ? "sotuvda" : "o‘chirilgan"}</span>
      ${p.description ? `<span class="of-admin-note">${esc(p.description)}</span>` : ""}</div>
    <div class="of-admin-list__actions">
      <button type="button" class="of-btn of-btn--ghost of-btn--sm" data-edit>Tahrirlash</button>
      <button type="button" class="of-btn of-btn--soft of-btn--sm of-admin-revoke" data-delete data-name="${esc(p.title)}">O‘chirish</button>
    </div></li>`;
}

async function loadProducts() {
  productList.setAttribute("aria-busy", "true");
  try {
    const snap = await getDocs(query(collection(fb.db, "paymentProducts"), orderBy("order"), limit(100)));
    products = new Map(snap.docs.map((d) => [d.id, d.data()]));
    productList.innerHTML = snap.docs.map((d) => productItem(d.id, d.data())).join("");
    productState.innerHTML = snap.empty ? stateBox("empty", "Hali mahsulot yo‘q. Pastdagi shakldan qo‘shing.") : "";
  } catch (error) {
    productState.innerHTML = stateBox("error", "Mahsulotlarni yuklab bo‘lmadi.", errorText(error));
  } finally {
    productList.setAttribute("aria-busy", "false");
  }
}

function resetForm() {
  editingId = null;
  form.reset();
  $("#pDays").value = 30;
  $("#pOrder").value = products.size + 1;
  $("#pActive").checked = true;
  $("[data-product-form-title]").textContent = "Yangi mahsulot";
  submitBtn.textContent = "Mahsulotni qo‘shish";
  cancelBtn.hidden = true;
}

productList.addEventListener("click", async (e) => {
  const li = e.target.closest("[data-id]");
  if (!li) return;
  const id = li.dataset.id;
  if (e.target.closest("[data-edit]")) {
    const p = products.get(id);
    editingId = id;
    $("#pTitle").value = p.title || "";
    $("#pDesc").value = p.description || "";
    $("#pPrice").value = p.price ?? 0;
    $("#pDays").value = p.durationDays ?? 0;
    $("#pGrants").value = p.grants;
    $("#pOrder").value = p.order ?? 1;
    $("#pActive").checked = p.active === true;
    $("[data-product-form-title]").textContent = "Mahsulotni tahrirlash";
    submitBtn.textContent = "Saqlash";
    cancelBtn.hidden = false;
    form.scrollIntoView({ behavior: "smooth", block: "center" });
  } else if (e.target.closest("[data-delete]")) {
    const ok = await confirmAction({ title: "Mahsulotni o‘chirasizmi?", text: `«${li.querySelector("[data-delete]").dataset.name}» ro‘yxatdan o‘chiriladi. Berilgan ruxsatlar o‘zgarmaydi.`, confirmLabel: "O‘chirish", danger: true });
    if (!ok) return;
    try {
      await deleteDoc(doc(fb.db, "paymentProducts", id));
      toast("Mahsulot o‘chirildi.");
      await loadProducts();
    } catch (error) {
      setMsg(formMsg, errorText(error, "O‘chirib bo‘lmadi."), "error");
    }
  }
});

cancelBtn.addEventListener("click", () => { resetForm(); setMsg(formMsg, ""); });

form.addEventListener("submit", async (e) => {
  e.preventDefault();
  const title = $("#pTitle").value.trim();
  const price = Number($("#pPrice").value);
  const durationDays = Number($("#pDays").value);
  if (!title) return setMsg(formMsg, "Mahsulot nomini kiriting.", "error");
  if (!Number.isFinite(price) || price <= 0) return setMsg(formMsg, "Narxni to‘g‘ri kiriting.", "error");
  if (!Number.isInteger(durationDays) || durationDays < 0 || durationDays > 3650) return setMsg(formMsg, "Muddat 0 dan 3650 gacha butun son bo‘lishi kerak.", "error");
  const data = {
    title,
    description: $("#pDesc").value.trim(),
    price: Math.round(price),
    durationDays,
    grants: $("#pGrants").value,
    active: $("#pActive").checked,
    order: Math.round(Number($("#pOrder").value) || 1),
    updatedAt: serverTimestamp(),
  };
  submitBtn.disabled = true;
  try {
    if (editingId) await setDoc(doc(fb.db, "paymentProducts", editingId), data);
    else await addDoc(collection(fb.db, "paymentProducts"), data);
    toast(editingId ? "Mahsulot saqlandi." : "Mahsulot qo‘shildi.");
    setMsg(formMsg, "");
    await loadProducts();
    resetForm();
  } catch (error) {
    setMsg(formMsg, errorText(error, "Saqlab bo‘lmadi."), "error");
  } finally {
    submitBtn.disabled = false;
  }
});

// ------------------------------------------------------------ cheklar tarixi
const requestList = $("[data-request-list]");
const requestState = $("[data-request-state]");

async function loadRequests() {
  try {
    const snap = await getDocs(query(collection(fb.db, "paymentRequests"), orderBy("createdAt", "desc"), limit(30)));
    requestList.innerHTML = snap.docs.map((d) => {
      const r = d.data();
      const [label, cls] = STATUS[r.status] || [r.status, ""];
      const who = [r.tgName, r.tgUsername ? `@${r.tgUsername}` : ""].filter(Boolean).join(" ") || r.uid;
      const decided = r.status !== "pending" && r.decidedByName ? ` · ${esc(r.decidedByName)}, ${esc(formatDateTime(r.decidedAt))}` : "";
      const until = r.accessUntil ? ` · ruxsat: ${esc(formatDateTime(r.accessUntil))} gacha` : "";
      return `<li class="of-admin-list__item"><div class="of-admin-list__who"><b>${esc(who)}</b>
        <span class="of-admin-note">${esc(r.productTitle)} · ${esc(num(r.price))} so‘m · ${esc(formatDateTime(r.createdAt))}${decided}${until}</span></div>
        <div class="of-admin-list__actions"><span class="of-badge ${cls}">${esc(label)}</span>
        <a class="of-btn of-btn--ghost of-btn--sm" href="user.html?id=${encodeURIComponent(r.uid)}">Foydalanuvchi</a></div></li>`;
    }).join("");
    requestState.innerHTML = snap.empty ? stateBox("empty", "Hali chek kelmagan.") : "";
  } catch (error) {
    requestState.innerHTML = stateBox("error", "Cheklarni yuklab bo‘lmadi.", errorText(error));
  } finally {
    requestList.setAttribute("aria-busy", "false");
  }
}

await Promise.all([loadSettings(), loadProducts(), loadRequests()]);
resetForm();
