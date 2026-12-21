/* =====================================================================
   WS2 — Accounting & Reports module (ac_ prefix on ALL globals)
   Inlined into pos-base.html by the integrator (see accounting.INTEGRATION.md).
   Features: cheque management, journal transfers, formal cash book,
   day book, trial balance / balance sheet / P&L, profit sheets,
   area ledger + payable/receivable, advance profit breakdown.
   Offline-first: every record gets id (uid()) + ts (Date.now());
   deletes go through recordDelete(). Money is integer Rupees.
   ===================================================================== */

/* ---------------- state (all ac_ prefixed) ---------------- */
let ac_tab = "cheques";
let ac_cqStatus = "all", ac_cqParty = "all", ac_cqQ = "";
let ac_chequeEditId = null, ac_cqFormType = "customer";
let ac_journalQ = "", ac_journalEditId = null;
let ac_cashDate = todayStr();
let ac_cashQ = "";
let ac_dayDate = todayStr();
let ac_dayQ = "";
let ac_tbDate = todayStr();
let ac_bsDate = todayStr();
let ac_plFrom = todayStr().slice(0, 7) + "-01", ac_plTo = todayStr();
let ac_psFrom = todayStr().slice(0, 7) + "-01", ac_psTo = todayStr(), ac_psDrill = null;
let ac_areaSort = "amount", ac_areaFilter = "all", ac_areaType = "all", ac_areaQ = "", ac_areaZero = false;
let ac_prTab = "recv", ac_prAccType = "all", ac_prLedgerType = "all", ac_prArea = "all", ac_prQ = "";
let ac_paFrom = todayStr().slice(0, 7) + "-01", ac_paTo = todayStr(), ac_paQ = "";

const ac_TABS = [
  { id: "cheques", label: "Cheques" },
  { id: "journals", label: "Journal Entries" },
  { id: "cashbook", label: "Cash Book" },
  { id: "daybook", label: "Day Book" },
  { id: "trial", label: "Trial Balance" },
  { id: "balancesheet", label: "Balance Sheet" },
  { id: "pl", label: "Profit & Loss" },
  { id: "profitsheet", label: "Profit Sheets" },
  { id: "arealedger", label: "Area Ledger" },
  { id: "payrecv", label: "Payable / Receivable" },
  { id: "profitanalysis", label: "Profit Analysis" }
];

/* ---------------- small helpers ---------------- */
function ac_cheques() { return DB.cheques || []; }
function ac_journals() { return DB.journals || []; }
function ac_partyName(id) {
  if (!id) return "—";
  if (id === "CASH") return "Cash in Hand";
  const c = custById(id); if (c) return c.name;
  const s = supById(id); if (s) return s.name;
  return "—";
}
function ac_partyKind(id) {
  if (id === "CASH") return "cash";
  if (custById(id)) return "customer";
  if (supById(id)) return "supplier";
  return null;
}
function ac_addDays(ds, n) { const d = new Date((ds || todayStr()) + "T00:00:00"); d.setDate(d.getDate() + n); return todayStr(d); }
/* Malformed date -> null (never NaN): callers render "—" / "date ghalat"
   instead of "Due in NaN days". */
function ac_daysBetween(a, b) {
  const da = new Date((a || "") + "T00:00:00"), db = new Date((b || "") + "T00:00:00");
  if (isNaN(da.getTime()) || isNaN(db.getTime())) return null;
  return Math.round((db - da) / 86400000);
}
function ac_sum(list, f) { return Math.round(list.reduce((a, x) => a + (Number(f(x)) || 0), 0)); }
/* Canonical area key: one chak, one key, however the village was typed —
   "Chak No 173TDA", "CHAK NO 173 /TDA" and "173/TDA" all key to "173tda".
   Look-alikes stay separate ON PURPOSE, never auto-merged: "a173tda"
   (A173TDA / Chak A73TDA — probably typos), "173atda" (173-A — possibly
   a real sub-chak), bare "173", and "512" vs "512tda". The owner merges
   those via the rename tool, never the code. */
function ac_normArea(v) {
  let s = String(v || "").trim().replace(/\s+/g, " ").toLowerCase();
  if (!s) return "";
  s = s.replace(/\bchak\b/g, "").replace(/\bno\b/g, "");
  s = s.replace(/[.\/\s]/g, "");
  return s;
}
/* Most common raw spelling in a list of rows — the display label for a
   canonical area group. Ties keep the first spelling seen. (No hardcoded
   area list: every shop has its own areas; standardisation is the
   normalizer key + the admin rename tool, never a per-shop table.) */
function ac_areaLabel(rows) {
  const counts = {};
  let best = "", bestN = 0;
  rows.forEach(r => {
    const raw = String((r && r.areaRaw) || "").trim() || "— No area —";
    const n = (counts[raw] = (counts[raw] || 0) + 1);
    if (n > bestN) { bestN = n; best = raw; }
  });
  return best || "— No area —";
}
/* Bank reports key a cleared cheque payment on its CLEAR date, not the
   issue date (M-S21). Legacy cleared cheque payments without a
   clearedDate fall back to the issue date. */
function ac_bankDate(p) {
  if (p && p.method === "cheque" && p.status === "cleared" && p.clearedDate) return p.clearedDate;
  return (p && p.date) || "";
}
/* Other income: ONLY an explicitly-marked income receipt counts.
   Loans, capital injections and hold advances are liabilities /
   customer advances, never profit — even when they arrive with no
   accountId and no category (the old rule counted any such receipt).
   Live data 8 Dec 2026: "Brother Loan (Nov 10 tak wapis)" Rs 330,000
   and "New Invest" Rs 35,000 were both counted as income.
   NOTE: the payment form offers no income category yet (pos-base.html
   openPayment, type "in" only offers "Dasti Advance") — until it does,
   genuine income must say so in its purpose (e.g. "Commission"). */
const ac_INCOME_CATEGORIES = ["Other Income", "Commission", "Discount Received", "Interest Received", "Rent Received", "Sale of Scrap", "Misc Income"];
const ac_NON_INCOME_RE = /loan|qarz|borrow|capital|invest|sarmaya|hold advance/i;
const ac_INCOME_PURPOSE_RE = /income|commission|discount received|interest received|rent received|scrap|misc income/i;
function ac_isOtherIncome(p) {
  if (!p || p.type !== "in" || p.status === "pending") return false;
  if (p.accountId) return false;
  if (p.category === "Dasti Advance") return false;
  const txt = ((p.purpose || "") + " " + (p.notes || "") + " " + (p.ref || "") + " " + (p.accountName || ""));
  if (ac_NON_INCOME_RE.test(txt)) return false;
  if (p.category) return ac_INCOME_CATEGORIES.indexOf(p.category) >= 0;
  return ac_INCOME_PURPOSE_RE.test((p.purpose || "") + " " + (p.notes || ""));
}
/* Cheque date rules: YYYY-MM-DD, due >= issue; future issue date is a
   warning, not a block. Pure function so tests can call it directly. */
function ac_validateChequeDates(issueDate, dueDate) {
  const re = /^\d{4}-\d{2}-\d{2}$/;
  if (!re.test(issueDate || "")) return { ok: false, msg: "Issue date sahi tareekh (YYYY-MM-DD) me likhein." };
  if (!re.test(dueDate || "")) return { ok: false, msg: "Due date sahi tareekh (YYYY-MM-DD) me likhein." };
  if (dueDate < issueDate) return { ok: false, msg: "Due date issue date se pehle nahi ho sakti." };
  if (issueDate > todayStr()) return { ok: true, warn: "Issue date aaj se aage hai — future date check karein." };
  return { ok: true };
}
/* sale ko kholna: desktop bridge ka viewSaleModal ho to wahi, warna bill print */
function ac_openSale(id) {
  if (typeof viewSaleModal === "function") { viewSaleModal(id); return; }
  printSale(id);
}
function ac_openPayment(id) {
  if (isAdmin()) { editPayment(id); return; }
  printPayment(id);
}
function ac_print(title, sub, body) { doPrint(title, receiptHeader(sub) + body, true); }
function ac_tblHead(cols) { return "<table><tr>" + cols.map(c => "<th" + (c.num ? ' style="text-align:right"' : "") + ">" + c.t + "</th>").join("") + "</tr>"; }

/* =====================================================================
   1. CHEQUES
   Model: a cheque is a post-dated payment promise. Saving a cheque
   creates a LINKED payment (method 'cheque', status 'pending').
   - Pending payments already count in khata (custBalance/supBalance
     have no status filter) but NOT in cash (cashInHand skips pending
     and non-cash methods) — so a received cheque reduces the
     customer's udhaar at once, cash only moves on clearing (to bank).
   - Clear: linked payment status -> 'cleared' (money now in bank).
   - Bounce/Return: linked payment is DELETED via recordDelete, so
     the khata effect reverses exactly; the cheque keeps its status
     as the audit trail.
   ===================================================================== */
function ac_chequeAlerts() {
  const days = Number(DB.settings.chequeAlertDays) || 7;
  const t = todayStr();
  const soonEnd = ac_addDays(t, days);
  const pend = ac_cheques().filter(c => c.status === "pending");
  const byDue = (a, b) => (a.dueDate || "").localeCompare(b.dueDate || "");
  return {
    overdue: pend.filter(c => (c.dueDate || "") < t).sort(byDue),
    dueSoon: pend.filter(c => (c.dueDate || "") >= t && (c.dueDate || "") <= soonEnd).sort(byDue),
    days: days
  };
}
/* dashboard banner (card, NOT .stat — dashboard card count unchanged) */
function ac_chequeAlertHtml() {
  const a = ac_chequeAlerts();
  if (!a.overdue.length && !a.dueSoon.length) return "";
  const row = (c, badge) => "<tr><td>" + fmtDate(c.dueDate) + "</td><td>" + esc(c.partyName || "") + "</td><td>" + esc(c.bank || "") + " • " + esc(c.chequeNo || "") + "</td><td class=\"num\">" + maskAmt(fmt(c.amount)) + "</td><td>" + badge + "</td></tr>";
  const dueBadge = c => { const d = ac_daysBetween(todayStr(), c.dueDate); return d === null ? "Due date ghalat" : "Due in " + d + " days"; };
  const rows = a.overdue.map(c => row(c, "<span class=\"badge b-red\">Overdue</span>")).join("") +
    a.dueSoon.map(c => row(c, "<span class=\"badge b-amber\">" + dueBadge(c) + "</span>")).join("");
  return "<div class=\"card mb\" style=\"border-left:4px solid " + (a.overdue.length ? "var(--red)" : "var(--amber)") + "\"><div class=\"toolbar\"><b>⏰ Cheques Due" + (a.overdue.length ? " — " + a.overdue.length + " overdue!" : "") + "</b><span style=\"flex:1\"></span><button class=\"btn btn-blue btn-sm\" onclick=\"go('accounting');ac_setTab('cheques')\">Open Cheque Register</button></div>" +
    "<table class=\"tbl\"><tr><th>Due Date</th><th>Party</th><th>Bank / Cheque No</th><th class=\"num\">Amount</th><th>Status</th></tr>" + rows + "</table></div>";
}
function ac_cqFillParties() {
  const t = ac_cqFormType;
  const sel = document.getElementById("ac-cq-party");
  const list = t === "supplier" ? DB.suppliers : DB.customers;
  if (sel) sel.innerHTML = "<option value=\"\">— Select " + (t === "supplier" ? "supplier" : "customer") + " —</option>" + list.map(c => "<option value=\"" + c.id + "\">" + esc(c.name) + "</option>").join("");
  const dir = document.getElementById("ac-cq-dir");
  if (dir) dir.textContent = t === "supplier" ? "Money OUT — hum supplier ko cheque de rahe hain" : "Money IN — customer humein cheque de raha hai";
}
function ac_openCheque(id) {
  if (!isAdmin()) { toast("Sirf Admin cheque entry kar sakta hai.", "err"); return; }
  ac_chequeEditId = id || null;
  const ch = ac_chequeEditId ? ac_cheques().find(c => c.id === ac_chequeEditId) : null;
  if (ac_chequeEditId && !ch) return;
  if (ch && ch.status !== "pending") { toast("Sirf pending cheque edit ho sakta hai.", "err"); return; }
  ac_cqFormType = ch ? ch.partyType : "customer";
  const vv = k => ch ? esc(ch[k] || "") : "";
  openModal((ch ? "Edit" : "New") + " Cheque — post-dated cheque entry",
    "<div class=\"grid2\">" +
    "<div><label>Party Type</label><select id=\"ac-cq-type\" onchange=\"ac_cqFormType=this.value;ac_cqFillParties()\"><option value=\"customer\"" + (ac_cqFormType === "customer" ? " selected" : "") + ">Customer (cheque lena hai)</option><option value=\"supplier\"" + (ac_cqFormType === "supplier" ? " selected" : "") + ">Supplier (cheque dena hai)</option></select></div>" +
    "<div><label>Direction</label><div id=\"ac-cq-dir\" class=\"small\" style=\"padding-top:10px\"></div></div>" +
    "<div><label>Party *</label><select id=\"ac-cq-party\"></select></div>" +
    "<div><label>Bank *</label><input id=\"ac-cq-bank\" placeholder=\"e.g. HBL, UBL, Meezan\" value=\"" + vv("bank") + "\"></div>" +
    "<div><label>Cheque No *</label><input id=\"ac-cq-no\" placeholder=\"Cheque number\" value=\"" + vv("chequeNo") + "\"></div>" +
    "<div><label>Amount (Rs) *</label><input id=\"ac-cq-amt\" type=\"number\" min=\"1\" step=\"any\" placeholder=\"0\" value=\"" + (ch ? ch.amount : "") + "\"></div>" +
    "<div><label>Issue Date</label><div class=\"date-wrap\"><input id=\"ac-cq-issue\" type=\"date\" value=\"" + (ch ? ch.issueDate : todayStr()) + "\"></div></div>" +
    "<div><label>Due Date *</label><div class=\"date-wrap\"><input id=\"ac-cq-due\" type=\"date\" value=\"" + (ch ? ch.dueDate : todayStr()) + "\"></div></div>" +
    "</div><div class=\"mt\"><label>Note (optional)</label><input id=\"ac-cq-note\" placeholder=\"e.g. udhaar payment, advance\" value=\"" + vv("note") + "\"></div>" +
    "<p class=\"small mt\">Cheque save karte hi khata me <b>pending payment</b> ban jayegi — udhaar usi waqt kam ho jayega, cash/bank me raqam <b>Clear</b> karne par aayegi. Bounce hone par payment khud reverse ho jayegi.</p>",
    "<button class=\"btn btn-ghost\" onclick=\"closeModal()\">Cancel</button><button class=\"btn btn-green\" onclick=\"ac_saveCheque()\">" + (ch ? "Update Cheque" : "Save Cheque") + "</button>");
  ac_cqFillParties();
  if (ch) { const sel = document.getElementById("ac-cq-party"); if (sel) sel.value = ch.partyId || ""; }
  setTimeout(() => { const el = document.getElementById("ac-cq-amt"); if (el) el.focus(); }, 100);
}
function ac_saveCheque() {
  if(typeof License!=="undefined" && !License.requireBilling()) return;
  if (!isAdmin()) { toast("Sirf Admin cheque entry kar sakta hai.", "err"); return; }
  const partyId = document.getElementById("ac-cq-party").value;
  const bank = document.getElementById("ac-cq-bank").value.trim();
  const chequeNo = document.getElementById("ac-cq-no").value.trim();
  const amount = Math.round(Number(document.getElementById("ac-cq-amt").value) || 0);
  const issueDate = document.getElementById("ac-cq-issue").value || todayStr();
  const dueDate = document.getElementById("ac-cq-due").value || todayStr();
  const note = document.getElementById("ac-cq-note").value.trim();
  if (!partyId) { toast("Party select karein.", "err"); return; }
  if (!bank || !chequeNo) { toast("Bank aur Cheque No zaroori hain.", "err"); return; }
  if (amount <= 0) { toast("Amount likhein.", "err"); return; }
  const partyType = ac_cqFormType;
  const party = partyType === "supplier" ? supById(partyId) : custById(partyId);
  const direction = partyType === "supplier" ? "out" : "in";
  const dv = ac_validateChequeDates(issueDate, dueDate);
  if (!dv.ok) { toast(dv.msg, "err"); return; }
  if (dv.warn) toast(dv.warn);
  const dup = ac_cheques().find(c => c.id !== ac_chequeEditId && (c.status === "pending" || c.status === "cleared") && (c.bank || "").trim().toLowerCase() === bank.toLowerCase() && (c.chequeNo || "").trim().toLowerCase() === chequeNo.toLowerCase());
  if (dup) { toast("Is bank ka ye cheque number pehle se " + dup.status + " hai (" + (dup.partyName || "") + ") — duplicate cheque save nahi ho sakta.", "err"); return; }
  if (ac_chequeEditId) {
    const ch = ac_cheques().find(c => c.id === ac_chequeEditId);
    if (!ch || ch.status !== "pending") { closeModal(); return; }
    const lp = DB.payments.find(x => x.id === ch.linkedPaymentId);
    if (lp && typeof usr_lockCheck === "function" && !usr_lockCheck(lp, "payment")) return;
    ch.partyId = partyId; ch.partyName = party ? party.name : ""; ch.partyType = partyType;
    ch.bank = bank; ch.chequeNo = chequeNo; ch.amount = amount;
    ch.issueDate = issueDate; ch.dueDate = dueDate; ch.note = note; ch.direction = direction;
    ch.ts = Date.now();
    const p = DB.payments.find(x => x.id === ch.linkedPaymentId);
    if (p) { p.amount = amount; p.date = issueDate; p.accountId = partyId; p.accountName = ch.partyName; p.ref = "Cheque " + chequeNo + " (" + bank + ")"; p.ts = Date.now(); p.type = direction; p.kind = partyType; p.purpose = direction === "in" ? "Cheque received (pending clear)" : "Cheque issued (pending clear)"; }
    log("Cheque updated", chequeNo + " " + fmt(amount) + " • " + ch.partyName);
    saveDB(); closeModal(); render(); toast("Cheque update ho gaya.", "ok");
    ac_chequeEditId = null;
    return;
  }
  const ch = { id: uid("chq"), partyId: partyId, partyName: party ? party.name : "", partyType: partyType, direction: direction, bank: bank, chequeNo: chequeNo, amount: amount, issueDate: issueDate, dueDate: dueDate, status: "pending", linkedPaymentId: null, note: note, ts: Date.now() };
  const p = { id: uid("pay"), no: nextRcptNo(), date: issueDate, ts: Date.now(), type: direction, kind: partyType, amount: amount, method: "cheque", status: "pending", accountId: partyId, accountName: ch.partyName, category: "", expFor: "", ref: "Cheque " + chequeNo + " (" + bank + ")", purpose: direction === "in" ? "Cheque received (pending clear)" : "Cheque issued (pending clear)", notes: note, chequeId: ch.id, by: session ? session.role : "" };
  DB.payments.unshift(p);
  ch.linkedPaymentId = p.id;
  DB.cheques.unshift(ch);
  log("Cheque " + (direction === "in" ? "received" : "issued"), chequeNo + " " + fmt(amount) + " • " + ch.partyName + " • due " + fmtDate(dueDate));
  saveDB(); closeModal(); render(); toast("Cheque save ho gaya (pending). Linked receipt: " + p.no, "ok");
}
function ac_clearCheque(id) {
  if(typeof License!=="undefined" && !License.requireBilling()) return;
  if (!isAdmin()) { toast("Sirf Admin cheque clear kar sakta hai.", "err"); return; }
  const ch = ac_cheques().find(c => c.id === id);
  if (!ch || ch.status !== "pending") return;
  const p = DB.payments.find(x => x.id === ch.linkedPaymentId);
  if (p && typeof usr_lockCheck === "function" && !usr_lockCheck(p, "payment")) return;
  if (p) { p.status = "cleared"; p.clearedDate = todayStr(); p.ts = Date.now(); }
  ch.status = "cleared"; ch.clearedAt = Date.now(); ch.ts = Date.now();
  log("Cheque cleared", (ch.chequeNo || "") + " " + fmt(ch.amount) + " • " + ch.partyName);
  saveDB(); render(); toast("Cheque clear ho gaya — raqam bank me aa gayi.", "ok");
}
function ac_reverseCheque(id, status, verb) {
  if(typeof License!=="undefined" && !License.requireBilling()) return;
  if (!isAdmin()) { toast("Sirf Admin ye kar sakta hai.", "err"); return; }
  const ch = ac_cheques().find(c => c.id === id);
  if (!ch || ch.status !== "pending") return;
  const lp = DB.payments.find(x => x.id === ch.linkedPaymentId);
  if (lp && typeof usr_lockCheck === "function" && !usr_lockCheck(lp, "payment")) return;
  if (!confirm("Cheque " + (ch.chequeNo || "") + " (" + fmt(ch.amount) + ") " + verb + " karein?\n\nLinked payment reverse ho jayegi — khata pehle jaisa ho jayega.")) return;
  const pi = DB.payments.findIndex(x => x.id === ch.linkedPaymentId);
  if (pi >= 0) { recordDelete(DB.payments[pi].id); DB.payments.splice(pi, 1); }
  ch.status = status; ch.ts = Date.now();
  log("Cheque " + status, (ch.chequeNo || "") + " " + fmt(ch.amount) + " • " + ch.partyName);
  saveDB(); render(); toast("Cheque " + status + " — payment reverse ho gayi.", "ok");
}
function ac_bounceCheque(id) { ac_reverseCheque(id, "bounced", "BOUNCE"); }
function ac_returnCheque(id) { ac_reverseCheque(id, "returned", "RETURN (wapis)"); }
function ac_delCheque(id) {
  if(typeof License!=="undefined" && !License.requireBilling()) return;
  if (!isAdmin()) { toast("Sirf Admin delete kar sakta hai.", "err"); return; }
  const i = ac_cheques().findIndex(c => c.id === id);
  if (i < 0) return;
  const ch = ac_cheques()[i];
  const linkedPay = ch.linkedPaymentId ? DB.payments.find(x => x.id === ch.linkedPaymentId) : null;
  if (linkedPay && typeof usr_lockCheck === "function" && !usr_lockCheck(linkedPay, "payment")) return;
  if (!confirm("Cheque " + (ch.chequeNo || "") + " (" + fmt(ch.amount) + ") delete karein?" + (ch.status === "pending" ? "\n\nPending hai — linked payment bhi reverse ho jayegi." : ch.status === "cleared" ? "\n\n⚠ CLEARED cheque hai — linked payment bhi reverse ho jayegi (bank balance kam ho jayega, khata wapis barh jayega)." : ""))) return;
  /* Pending AND cleared cheques both reverse their linked payment, so the
     cheque register and bank/khata stay in agreement (M-S15). Bounced /
     returned cheques already reversed theirs at bounce/return time. */
  if (ch.status === "pending" || ch.status === "cleared") {
    const pi = DB.payments.findIndex(x => x.id === ch.linkedPaymentId);
    if (pi >= 0) { recordDelete(DB.payments[pi].id); DB.payments.splice(pi, 1); }
  }
  recordDelete(id); DB.cheques.splice(i, 1);
  log("Cheque deleted", (ch.chequeNo || "") + " " + fmt(ch.amount));
  saveDB(); render(); toast("Cheque delete ho gaya." + (ch.status === "cleared" ? " Cleared payment bhi reverse ho gayi." : ""), "ok");
}
/* base delPayment se hook: linked payment seedha delete ho to cheque 'returned'.
   Cleared cheque bhi 'returned' hota hai — payment delete hone ke baad raqam
   bank me nahi rahi, is liye cheque wapis 'pending' nahi ho sakta. Hook
   delPayment ke BAAD chalta hai (payment pehle hi splice ho chuki, return
   value ignore hoti hai), is liye delete rokna possible nahi — sirf cheque
   ka dangling link saaf kiya jata hai. */
function ac_onPaymentDeleted(payId) {
  const ch = ac_cheques().find(c => c.linkedPaymentId === payId && (c.status === "pending" || c.status === "cleared"));
  if (!ch) return;
  const wasCleared = ch.status === "cleared";
  ch.status = "returned"; ch.linkedPaymentId = null; ch.ts = Date.now();
  log("Cheque returned (" + (wasCleared ? "cleared " : "") + "payment deleted)", (ch.chequeNo || "") + " • " + ch.partyName);
}
function ac_cqSearch(el) { const pos = el.selectionStart; ac_cqQ = el.value; render(); keepSearchFocus("ac-cq-search", pos); }
function ac_vCheques() {
  const a = ac_chequeAlerts();
  const q = ac_cqQ.trim().toLowerCase();
  const list = ac_cheques().slice().sort((x, y) => (x.dueDate || "").localeCompare(y.dueDate || "") || (y.ts || 0) - (x.ts || 0)).filter(c => {
    if (ac_cqStatus !== "all" && c.status !== ac_cqStatus) return false;
    if (ac_cqParty !== "all" && c.partyType !== ac_cqParty) return false;
    if (q && !((c.partyName || "") + " " + (c.bank || "") + " " + (c.chequeNo || "") + " " + (c.note || "")).toLowerCase().includes(q)) return false;
    return true;
  });
  const pendAmt = ac_sum(ac_cheques().filter(c => c.status === "pending"), c => c.amount);
  const overAmt = ac_sum(a.overdue, c => c.amount);
  const soonAmt = ac_sum(a.dueSoon, c => c.amount);
  const clrAmt = ac_sum(ac_cheques().filter(c => c.status === "cleared"), c => c.amount);
  const stBadge = s => s === "pending" ? "<span class=\"badge b-amber\">Pending</span>" : s === "cleared" ? "<span class=\"badge b-green\">Cleared</span>" : s === "bounced" ? "<span class=\"badge b-red\">Bounced</span>" : "<span class=\"badge\">Returned</span>";
  const dueTxt = c => {
    if (c.status !== "pending") return "—";
    const d = ac_daysBetween(todayStr(), c.dueDate);
    if (d === null) return "—";
    if (d < 0) return "<b style=\"color:var(--red)\">" + (-d) + " din overdue</b>";
    if (d === 0) return "<b style=\"color:var(--amber)\">Aaj due hai</b>";
    return d + " din baqi";
  };
  return "<div class=\"grid4 mb\">" +
    "<div class=\"stat amber\"><div class=\"lbl\">Pending Cheques</div><div class=\"val\">" + maskAmt(fmt(pendAmt)) + "</div><div class=\"sub\">" + ac_cheques().filter(c => c.status === "pending").length + " cheques</div></div>" +
    "<div class=\"stat red\"><div class=\"lbl\">Overdue</div><div class=\"val\">" + maskAmt(fmt(overAmt)) + "</div><div class=\"sub\">" + a.overdue.length + " cheques due date guzar gayi</div></div>" +
    "<div class=\"stat amber\"><div class=\"lbl\">Due in " + a.days + " Days</div><div class=\"val\">" + maskAmt(fmt(soonAmt)) + "</div><div class=\"sub\">" + a.dueSoon.length + " cheques</div></div>" +
    "<div class=\"stat green\"><div class=\"lbl\">Cleared (all time)</div><div class=\"val\">" + maskAmt(fmt(clrAmt)) + "</div><div class=\"sub\">" + ac_cheques().filter(c => c.status === "cleared").length + " cheques</div></div></div>" +
    "<div class=\"card\"><div class=\"toolbar\">" +
    "<button class=\"btn btn-green\" onclick=\"ac_openCheque()\">+ New Cheque</button>" +
    "<select onchange=\"ac_cqStatus=this.value;render()\" style=\"width:auto\"><option value=\"all\"" + (ac_cqStatus === "all" ? " selected" : "") + ">All status</option><option value=\"pending\"" + (ac_cqStatus === "pending" ? " selected" : "") + ">Pending</option><option value=\"cleared\"" + (ac_cqStatus === "cleared" ? " selected" : "") + ">Cleared</option><option value=\"bounced\"" + (ac_cqStatus === "bounced" ? " selected" : "") + ">Bounced</option><option value=\"returned\"" + (ac_cqStatus === "returned" ? " selected" : "") + ">Returned</option></select>" +
    "<select onchange=\"ac_cqParty=this.value;render()\" style=\"width:auto\"><option value=\"all\"" + (ac_cqParty === "all" ? " selected" : "") + ">All parties</option><option value=\"customer\"" + (ac_cqParty === "customer" ? " selected" : "") + ">Customers (IN)</option><option value=\"supplier\"" + (ac_cqParty === "supplier" ? " selected" : "") + ">Suppliers (OUT)</option></select>" +
    "<input class=\"grow\" id=\"ac-cq-search\" placeholder=\"Party / bank / cheque no search...\" value=\"" + esc(ac_cqQ) + "\" oninput=\"ac_cqSearch(this)\" autocomplete=\"off\">" +
    "<button class=\"btn btn-blue btn-sm\" onclick=\"ac_printCheques()\">🖨 Print Register</button></div>" +
    (list.length ? "<table class=\"tbl\"><tr><th>Due Date</th><th>Party</th><th>Bank / Cheque No</th><th>Direction</th><th class=\"num\">Amount</th><th>Status</th><th>Due</th><th class=\"r\">Action</th></tr>" +
      list.map(c => "<tr" + (c.status === "pending" && (c.dueDate || "") < todayStr() ? " style=\"background:var(--red-l)\"" : "") + "><td>" + fmtDate(c.dueDate) + "<div class=\"small\">issued " + fmtDate(c.issueDate) + "</div></td><td>" + accLink(c.partyId, c.partyName) + "</td><td>" + esc(c.bank || "") + "<div class=\"small\">" + esc(c.chequeNo || "") + "</div></td><td>" + (c.direction === "out" ? "<span class=\"badge b-amber\">OUT</span>" : "<span class=\"badge b-green\">IN</span>") + "</td><td class=\"num\">" + maskAmt(fmt(c.amount)) + "</td><td>" + stBadge(c.status) + "</td><td>" + dueTxt(c) + "</td><td class=\"r nowrap\">" +
        (c.status === "pending" ? "<button class=\"btn btn-green btn-sm\" onclick=\"ac_clearCheque('" + c.id + "')\">Clear</button> <button class=\"btn btn-amber btn-sm\" onclick=\"ac_bounceCheque('" + c.id + "')\">Bounce</button> <button class=\"btn btn-ghost btn-sm\" onclick=\"ac_returnCheque('" + c.id + "')\">Return</button> <button class=\"btn btn-blue btn-sm\" onclick=\"ac_openCheque('" + c.id + "')\">Edit</button> " : "") +
        "<button class=\"btn btn-red btn-sm\" onclick=\"ac_delCheque('" + c.id + "')\">Delete</button></td></tr>").join("") + "</table>"
      : "<div class=\"empty\"><div class=\"big\">🏦</div>No cheques found. Post-dated cheque aaye to <b>+ New Cheque</b> se entry karein.</div>") + "</div>";
}
function ac_printCheques() {
  const list = ac_cheques().slice().sort((x, y) => (x.dueDate || "").localeCompare(y.dueDate || ""));
  const rows = list.map(c => "<tr><td>" + fmtDate(c.dueDate) + "</td><td>" + esc(c.partyName || "") + "</td><td>" + esc(c.bank || "") + " / " + esc(c.chequeNo || "") + "</td><td>" + (c.direction === "out" ? "OUT" : "IN") + "</td><td style=\"text-align:right\">" + fmt(c.amount) + "</td><td>" + c.status + "</td></tr>").join("");
  ac_print("Cheque Register", "CHEQUE REGISTER — " + fmtDate(todayStr()),
    ac_tblHead([{ t: "Due Date" }, { t: "Party" }, { t: "Bank / Cheque No" }, { t: "Dir" }, { t: "Amount", num: true }, { t: "Status" }]) + rows + "</table>" +
    "<p>Total pending: <b>" + fmt(ac_sum(list.filter(c => c.status === "pending"), c => c.amount)) + "</b></p>");
  log("Cheque register printed", "");
  saveDB(); // print log persist karein — warna log() sirf memory me rehta hai
}

/* =====================================================================
   2. JOURNAL TRANSFER ENTRIES (general vouchers)
   One rule, applied everywhere (see INTEGRATION surgical edits):
   a journal MOVES balance: fromAccount -= amount, toAccount += amount.
   "Balance" means custBalance / supBalance / cash-in-hand, so the
   same formula covers party-to-party transfers (udhaar ek khate se
   doosre khate) AND cash adjustments (CASH <-> party). Journals
   appear in both parties' ledgers via the khataEntries /
   supKhataEntries edits, and in cashInHand via the CASH side.
   ===================================================================== */
function ac_journalPartyOptions(sel) {
  const o = c => "<option value=\"" + c.id + "\"" + (sel === c.id ? " selected" : "") + ">" + esc(c.name) + "</option>";
  /* Deleted party: keep it visible as a disabled selected option so an
     edit does not silently rewrite From/To to CASH (browser defaults to
     the first option). Saving with a deleted party is refused below. */
  let missing = "";
  if (sel && sel !== "CASH" && !custById(sel) && !supById(sel)) {
    missing = "<option value=\"" + esc(sel) + "\" selected disabled>[deleted party]</option>";
  }
  return "<option value=\"CASH\"" + (sel === "CASH" ? " selected" : "") + ">💵 Cash in Hand</option>" + missing +
    "<optgroup label=\"Customers\">" + DB.customers.map(o).join("") + "</optgroup>" +
    "<optgroup label=\"Suppliers\">" + DB.suppliers.map(o).join("") + "</optgroup>";
}
function ac_openJournal(id) {
  if (!isAdmin()) { toast("Sirf Admin journal entry kar sakta hai.", "err"); return; }
  ac_journalEditId = id || null;
  const j = ac_journalEditId ? ac_journals().find(x => x.id === ac_journalEditId) : null;
  if (ac_journalEditId && !j) return;
  openModal((j ? "Edit" : "New") + " Journal Entry — khata transfer / adjustment",
    "<div class=\"grid2\">" +
    "<div><label>From Account *</label><select id=\"ac-jr-from\">" + ac_journalPartyOptions(j ? j.fromAccountId : "CASH") + "</select></div>" +
    "<div><label>To Account *</label><select id=\"ac-jr-to\">" + ac_journalPartyOptions(j ? j.toAccountId : "") + "</select></div>" +
    "<div><label>Amount (Rs) *</label><input id=\"ac-jr-amt\" type=\"number\" min=\"1\" step=\"any\" placeholder=\"0\" value=\"" + (j ? j.amount : "") + "\"></div>" +
    "<div><label>Date</label><div class=\"date-wrap\"><input id=\"ac-jr-date\" type=\"date\" value=\"" + (j ? j.date : todayStr()) + "\"></div></div>" +
    "</div><div class=\"mt\"><label>Note *</label><input id=\"ac-jr-note\" placeholder=\"e.g. udhaar transfer, ghalti ki durusti, cash adjustment\" value=\"" + (j ? esc(j.note || "") : "") + "\"></div>" +
    "<p class=\"small mt\"><b>Kaise kaam karta hai:</b> raqam <b>From</b> khate se <b>To</b> khate me muntaqil ho jati hai — dono khaton ke balance khud theek ho jate hain, aur entry dono ledgers me nazar aati hai. Cash adjust karna ho to ek taraf <b>Cash in Hand</b> chunein.</p>",
    "<button class=\"btn btn-ghost\" onclick=\"closeModal()\">Cancel</button><button class=\"btn btn-green\" onclick=\"ac_saveJournal()\">" + (j ? "Update Entry" : "Save Entry") + "</button>");
  setTimeout(() => { const el = document.getElementById("ac-jr-amt"); if (el) el.focus(); }, 100);
}
function ac_saveJournal() {
  if(typeof License!=="undefined" && !License.requireBilling()) return;
  if (!isAdmin()) { toast("Sirf Admin journal entry kar sakta hai.", "err"); return; }
  const from = document.getElementById("ac-jr-from").value;
  const to = document.getElementById("ac-jr-to").value;
  const amount = Math.round(Number(document.getElementById("ac-jr-amt").value) || 0);
  const date = document.getElementById("ac-jr-date").value || todayStr();
  const note = document.getElementById("ac-jr-note").value.trim();
  if (!from || !to) { toast("Dono accounts select karein.", "err"); return; }
  if (from === to) { toast("From aur To account alag hone chahiye.", "err"); return; }
  const partyGone = id => id !== "CASH" && !custById(id) && !supById(id);
  if (partyGone(from) || partyGone(to)) { toast("Party delete ho chuki hai — journal save nahi ho sakta. Pehle sahi party chunein.", "err"); return; }
  if (amount <= 0) { toast("Amount likhein.", "err"); return; }
  if (!note) { toast("Note likhein — kis liye transfer ho raha hai.", "err"); return; }
  if (ac_journalEditId) {
    const j = ac_journals().find(x => x.id === ac_journalEditId);
    if (!j) { closeModal(); return; }
    j.fromAccountId = from; j.toAccountId = to; j.amount = amount; j.date = date; j.note = note; j.ts = Date.now();
    log("Journal updated", fmt(amount) + " • " + ac_partyName(from) + " → " + ac_partyName(to));
    saveDB(); closeModal(); render(); toast("Journal entry update ho gayi.", "ok");
    ac_journalEditId = null;
    return;
  }
  DB.journals.unshift({ id: uid("jrn"), date: date, fromAccountId: from, toAccountId: to, amount: amount, note: note, ts: Date.now() });
  log("Journal entry", fmt(amount) + " • " + ac_partyName(from) + " → " + ac_partyName(to));
  saveDB(); closeModal(); render(); toast("Journal entry save ho gayi.", "ok");
}
function ac_delJournal(id) {
  if(typeof License!=="undefined" && !License.requireBilling()) return;
  if (!isAdmin()) { toast("Sirf Admin delete kar sakta hai.", "err"); return; }
  const i = ac_journals().findIndex(x => x.id === id);
  if (i < 0) return;
  const j = ac_journals()[i];
  if (!confirm("Journal entry (" + fmt(j.amount) + " • " + ac_partyName(j.fromAccountId) + " → " + ac_partyName(j.toAccountId) + ") delete karein?\n\nDono khaton ke balance khud pehle jaisay ho jayenge.")) return;
  recordDelete(id); DB.journals.splice(i, 1);
  log("Journal deleted", fmt(j.amount) + " • " + (j.note || ""));
  saveDB(); render(); toast("Journal entry delete ho gayi.", "ok");
}
function ac_journalDetail(id) {
  const j = ac_journals().find(x => x.id === id);
  if (!j) return;
  const bal = pid => pid === "CASH" ? cashInHand() : (custById(pid) ? custBalance(custById(pid)) : (supById(pid) ? supBalance(supById(pid)) : 0));
  openModal("Journal Entry — " + fmtDate(j.date),
    "<table class=\"tbl\"><tr><td>Date</td><td><b>" + fmtDate(j.date) + "</b></td></tr>" +
    "<tr><td>From</td><td><b>" + esc(ac_partyName(j.fromAccountId)) + "</b> <span class=\"small\">(balance ab: " + fmt(bal(j.fromAccountId)) + ")</span></td></tr>" +
    "<tr><td>To</td><td><b>" + esc(ac_partyName(j.toAccountId)) + "</b> <span class=\"small\">(balance ab: " + fmt(bal(j.toAccountId)) + ")</span></td></tr>" +
    "<tr><td>Amount</td><td><b>" + fmt(j.amount) + "</b></td></tr>" +
    "<tr><td>Note</td><td>" + esc(j.note || "—") + "</td></tr></table>",
    "<button class=\"btn btn-ghost\" onclick=\"closeModal()\">Close</button>" + (isAdmin() ? "<button class=\"btn btn-blue\" onclick=\"closeModal();ac_openJournal('" + j.id + "')\">Edit</button>" : ""));
}
function ac_journalSearch(el) { const pos = el.selectionStart; ac_journalQ = el.value; render(); keepSearchFocus("ac-jr-search", pos); }
function ac_vJournals() {
  const q = ac_journalQ.trim().toLowerCase();
  const list = ac_journals().slice().sort((a, b) => (b.date || "").localeCompare(a.date || "") || (b.ts || 0) - (a.ts || 0)).filter(j => {
    if (!q) return true;
    return ((ac_partyName(j.fromAccountId) + " " + ac_partyName(j.toAccountId) + " " + (j.note || "")).toLowerCase().includes(q));
  });
  const tot = ac_sum(ac_journals(), j => j.amount);
  return "<div class=\"grid3 mb\">" +
    "<div class=\"stat\"><div class=\"lbl\">Journal Entries</div><div class=\"val\">" + ac_journals().length + "</div><div class=\"sub\">total transferred " + maskAmt(fmt(tot)) + "</div></div>" +
    "<div class=\"stat\"><div class=\"lbl\">Cash in Hand (ab)</div><div class=\"val\">" + maskAmt(fmt(cashInHand())) + "</div><div class=\"sub\">journal CASH side shamil hai</div></div>" +
    "<div class=\"stat\"><div class=\"lbl\">Note</div><div class=\"val\" style=\"font-size:15px\">Khata transfer</div><div class=\"sub\">entry dono parties ke ledgers me dikhti hai</div></div></div>" +
    "<div class=\"card\"><div class=\"toolbar\">" +
    "<button class=\"btn btn-green\" onclick=\"ac_openJournal()\">+ New Journal Entry</button>" +
    "<input class=\"grow\" id=\"ac-jr-search\" placeholder=\"Party / note search...\" value=\"" + esc(ac_journalQ) + "\" oninput=\"ac_journalSearch(this)\" autocomplete=\"off\">" +
    "<button class=\"btn btn-blue btn-sm\" onclick=\"ac_printJournals()\">🖨 Print</button></div>" +
    (list.length ? "<table class=\"tbl\"><tr><th>Date</th><th>From</th><th>To</th><th>Note</th><th class=\"num\">Amount</th><th class=\"r\">Action</th></tr>" +
      list.map(j => "<tr><td>" + fmtDate(j.date) + "</td><td>" + accLink(j.fromAccountId === "CASH" ? null : j.fromAccountId, ac_partyName(j.fromAccountId)) + "</td><td>" + accLink(j.toAccountId === "CASH" ? null : j.toAccountId, ac_partyName(j.toAccountId)) + "</td><td>" + esc(j.note || "—") + "</td><td class=\"num\">" + maskAmt(fmt(j.amount)) + "</td><td class=\"r nowrap\"><button class=\"btn btn-ghost btn-sm\" onclick=\"ac_journalDetail('" + j.id + "')\">Detail</button> <button class=\"btn btn-blue btn-sm\" onclick=\"ac_openJournal('" + j.id + "')\">Edit</button> <button class=\"btn btn-red btn-sm\" onclick=\"ac_delJournal('" + j.id + "')\">Delete</button></td></tr>").join("") + "</table>"
      : "<div class=\"empty\"><div class=\"big\">📓</div>No journal entries yet. Khata transfer ya adjustment ke liye <b>+ New Journal Entry</b> dabayein.</div>") + "</div>";
}
function ac_printJournals() {
  const list = ac_journals().slice().sort((a, b) => (a.date || "").localeCompare(b.date || ""));
  const rows = list.map(j => "<tr><td>" + fmtDate(j.date) + "</td><td>" + esc(ac_partyName(j.fromAccountId)) + "</td><td>" + esc(ac_partyName(j.toAccountId)) + "</td><td>" + esc(j.note || "") + "</td><td style=\"text-align:right\">" + fmt(j.amount) + "</td></tr>").join("");
  ac_print("Journal Entries", "JOURNAL / GENERAL VOUCHERS",
    ac_tblHead([{ t: "Date" }, { t: "From" }, { t: "To" }, { t: "Note" }, { t: "Amount", num: true }]) + rows + "</table>");
  log("Journal list printed", "");
  saveDB(); // print log persist karein — warna log() sirf memory me rehta hai
}

/* =====================================================================
   3. FORMAL CASH BOOK
   Cash = physical cash only (base cashInHand rule): sale cashPaid +
   cash-method cleared payments − purchase advances ± CASH journals.
   Bank/online/cheque movements are shown as a separate summary —
   they never touch the cash drawer.
   ===================================================================== */
function ac_cashAsOf(date) {
  let c = Number(DB.settings.openingCash) || 0;
  DB.sales.forEach(s => { if ((s.date || "") <= date) c += Number(s.cashPaid) || 0; });
  DB.payments.forEach(p => { if ((p.date || "") > date || p.method !== "cash" || p.status === "pending") return; c += p.type === "in" ? Number(p.amount) || 0 : -(Number(p.amount) || 0); });
  DB.purchases.forEach(p => { if ((p.date || "") <= date && (p.advMethod || "cash") === "cash") c -= Number(p.advance) || 0; });
  ac_journals().forEach(j => { if ((j.date || "") > date) return; if (j.toAccountId === "CASH") c += Number(j.amount) || 0; if (j.fromAccountId === "CASH") c -= Number(j.amount) || 0; });
  return Math.round(c);
}
function ac_cashBookData(date) {
  const opening = ac_cashAsOf(ac_addDays(date, -1));
  const rows = [];
  DB.sales.filter(s => s.date === date && Number(s.cashPaid) > 0).forEach(s => rows.push({ ts: s.ts, kind: "sale", ref: s.no, d: "Cash sale — " + (s.customerName || "Walk-in"), inn: Number(s.cashPaid) || 0, out: 0, id: s.id }));
  DB.payments.filter(p => p.date === date && p.method === "cash" && p.status !== "pending").forEach(p => rows.push({ ts: p.ts, kind: "payment", ref: p.no, d: (p.type === "in" ? "Payment received — " : "Payment paid — ") + (p.accountName || "—") + (p.category ? " • " + p.category : "") + (p.purpose ? " — " + p.purpose : ""), inn: p.type === "in" ? Number(p.amount) || 0 : 0, out: p.type === "out" ? Number(p.amount) || 0 : 0, id: p.id }));
  DB.purchases.filter(p => p.date === date && Number(p.advance) > 0 && (p.advMethod || "cash") === "cash").forEach(p => rows.push({ ts: p.ts, kind: "purchase", ref: p.invoiceRef || "", d: "Purchase advance — " + (p.supplier || ""), inn: 0, out: Number(p.advance) || 0, id: p.id }));
  ac_journals().filter(j => j.date === date && (j.fromAccountId === "CASH" || j.toAccountId === "CASH")).forEach(j => rows.push({ ts: j.ts, kind: "journal", ref: "", d: "Journal — " + ac_partyName(j.fromAccountId) + " → " + ac_partyName(j.toAccountId) + (j.note ? " (" + j.note + ")" : ""), inn: j.toAccountId === "CASH" ? Number(j.amount) || 0 : 0, out: j.fromAccountId === "CASH" ? Number(j.amount) || 0 : 0, id: j.id }));
  rows.sort((a, b) => (a.ts || 0) - (b.ts || 0));
  const inT = ac_sum(rows, r => r.inn), outT = ac_sum(rows, r => r.out);
  const bankIn = ac_sum(DB.payments.filter(p => ac_bankDate(p) === date && p.status === "cleared" && p.method !== "cash" && p.type === "in"), p => p.amount) + ac_sum(DB.sales.filter(s => s.date === date), s => (Number(s.paid) || 0) - (Number(s.cashPaid) || 0));
  /* Bank out: cleared non-cash payments (cheques keyed on CLEAR date) +
     non-cash purchase advances, dated by purchase date (M-M2). */
  const bankOut = ac_sum(DB.payments.filter(p => ac_bankDate(p) === date && p.status === "cleared" && p.method !== "cash" && p.type === "out"), p => p.amount) + ac_sum(DB.purchases.filter(p => p.date === date && (p.advMethod || "cash") !== "cash"), p => p.advance);
  return { date: date, opening: opening, rows: rows, inTotal: inT, outTotal: outT, closing: opening + inT - outT, bankIn: bankIn, bankOut: bankOut };
}
function ac_cashRowClick(kind, id) {
  if (kind === "sale") ac_openSale(id);
  else if (kind === "payment") ac_openPayment(id);
  else if (kind === "purchase") viewPurchase(id);
  else if (kind === "journal") ac_journalDetail(id);
}
function ac_dateNav(curVar, val, prevFn, nextFn) {
  return "<button class=\"btn btn-ghost btn-sm\" onclick=\"" + prevFn + "\">‹ Pichhla din</button><span class=\"date-wrap\"><input type=\"date\" value=\"" + val + "\" onchange=\"" + curVar + "=this.value;render()\" style=\"width:auto\"></span><button class=\"btn btn-ghost btn-sm\" onclick=\"" + nextFn + "\">Agla din ›</button>";
}
function ac_cashSearch(el) { const pos = el.selectionStart; ac_cashQ = el.value; render(); keepSearchFocus("ac-cash-search", pos); }
function ac_daySearch(el) { const pos = el.selectionStart; ac_dayQ = el.value; render(); keepSearchFocus("ac-day-search", pos); }
function ac_vCashBook() {
  const d = ac_cashBookData(ac_cashDate);
  const cq = (ac_cashQ || "").toLowerCase();
  let bal = d.opening;
  /* running balance pehle poori list par ginain (sahi balance), phir filter karein */
  const withBal = d.rows.map(r => {
    bal += (Number(r.inn) || 0) - (Number(r.out) || 0);
    return { r: r, bal: bal };
  });
  const shown = withBal.filter(x => !cq || ((x.r.d || "") + " " + (x.r.ref || "") + " " + (x.r.kind || "")).toLowerCase().includes(cq));
  const body = shown.map(x => {
    const r = x.r;
    const lbl = r.kind === "sale" ? "Sale" : r.kind === "payment" ? "Payment" : r.kind === "purchase" ? "Purchase" : "Journal";
    return "<tr style=\"cursor:pointer\" onclick=\"ac_cashRowClick('" + r.kind + "','" + r.id + "')\" title=\"Source record kholein\"><td>" + lbl + "</td><td>" + esc(r.d) + (r.ref ? "<div class=\"small\">" + esc(r.ref) + "</div>" : "") + "</td><td class=\"num\">" + (r.inn ? maskAmt(fmt(r.inn)) : "—") + "</td><td class=\"num\">" + (r.out ? maskAmt(fmt(r.out)) : "—") + "</td><td class=\"num\"><b>" + maskAmt(fmt(x.bal)) + "</b></td></tr>";
  }).join("");
  return "<div class=\"card mb\"><div class=\"toolbar\"><b>Cash Book</b>" + ac_dateNav("ac_cashDate", ac_cashDate, "ac_cashDate=ac_addDays(ac_cashDate,-1);render()", "ac_cashDate=ac_addDays(ac_cashDate,1);render()") +
    "<input class=\"grow\" id=\"ac-cash-search\" placeholder=\"Search party / purpose / notes...\" value=\"" + esc(ac_cashQ) + "\" oninput=\"ac_cashSearch(this)\" autocomplete=\"off\">" +
    "<span style=\"flex:1\"></span><button class=\"btn btn-blue btn-sm\" onclick=\"ac_printCashBook()\">🖨 Print Cash Book</button></div>" +
    "<div class=\"grid4 mb\">" +
    "<div class=\"stat\"><div class=\"lbl\">Opening Cash</div><div class=\"val\">" + maskAmt(fmt(d.opening)) + "</div><div class=\"sub\">din ke shuru me</div></div>" +
    "<div class=\"stat green\"><div class=\"lbl\">Cash In</div><div class=\"val\">" + maskAmt(fmt(d.inTotal)) + "</div><div class=\"sub\">aaj cash aaya</div></div>" +
    "<div class=\"stat red\"><div class=\"lbl\">Cash Out</div><div class=\"val\">" + maskAmt(fmt(d.outTotal)) + "</div><div class=\"sub\">aaj cash gaya</div></div>" +
    "<div class=\"stat green\"><div class=\"lbl\">Closing Cash</div><div class=\"val\">" + maskAmt(fmt(d.closing)) + "</div><div class=\"sub\">opening + in − out</div></div></div>" +
    "<p class=\"small\">Bank / Online / Cheque movement (cash nahi — sirf maloomat): <b>In " + maskAmt(fmt(d.bankIn)) + "</b> • <b>Out " + maskAmt(fmt(d.bankOut)) + "</b></p>" +
    (shown.length ? "<table class=\"tbl\"><tr><th>Type</th><th>Detail (click karke source kholein)</th><th class=\"num\">Cash In</th><th class=\"num\">Cash Out</th><th class=\"num\">Balance</th></tr>" +
      "<tr><td colspan=\"2\"><b>Opening Cash</b></td><td class=\"num\">—</td><td class=\"num\">—</td><td class=\"num\"><b>" + maskAmt(fmt(d.opening)) + "</b></td></tr>" + body +
      "<tr><td colspan=\"2\"><b>Total — " + fmtDate(d.date) + "</b></td><td class=\"num\"><b>" + maskAmt(fmt(d.inTotal)) + "</b></td><td class=\"num\"><b>" + maskAmt(fmt(d.outTotal)) + "</b></td><td class=\"num\"><b>" + maskAmt(fmt(d.closing)) + "</b></td></tr></table>"
      : (cq ? "<div class=\"empty\">Is search mein koi entry nahi mili.</div>" : "<div class=\"empty\"><div class=\"big\">💵</div>Is din koi cash movement nahi. Opening: <b>" + maskAmt(fmt(d.opening)) + "</b> — Closing: <b>" + maskAmt(fmt(d.closing)) + "</b></div>")) + "</div>";
}
function ac_printCashBook() {
  const d = ac_cashBookData(ac_cashDate);
  let bal = d.opening;
  const rows = d.rows.map(r => { bal += (Number(r.inn) || 0) - (Number(r.out) || 0); return "<tr><td>" + esc(r.d) + "</td><td style=\"text-align:right\">" + (r.inn ? fmt(r.inn) : "") + "</td><td style=\"text-align:right\">" + (r.out ? fmt(r.out) : "") + "</td><td style=\"text-align:right\"><b>" + fmt(bal) + "</b></td></tr>"; }).join("");
  ac_print("Cash Book " + d.date, "CASH BOOK — " + fmtDate(d.date),
    "<p>Opening Cash: <b>" + fmt(d.opening) + "</b> &nbsp; Cash In: <b>" + fmt(d.inTotal) + "</b> &nbsp; Cash Out: <b>" + fmt(d.outTotal) + "</b> &nbsp; Closing Cash: <b>" + fmt(d.closing) + "</b></p>" +
    ac_tblHead([{ t: "Detail" }, { t: "Cash In", num: true }, { t: "Cash Out", num: true }, { t: "Balance", num: true }]) + rows + "</table>");
  log("Cash book printed", d.date);
  saveDB(); // print log persist karein — warna log() sirf memory me rehta hai
}

/* =====================================================================
   4. FORMAL DAY BOOK — din ka poora kaam, har entry clickable
   ===================================================================== */
function ac_dayBookData(date) {
  const evs = [];
  DB.sales.filter(s => s.date === date).forEach(s => evs.push({ ts: s.ts, kind: "sale", ref: s.no, d: "Sale — " + (s.customerName || "Walk-in") + " (" + (s.items || []).length + " items)", amt: Number(s.total) || 0, tag: s.method === "credit" ? "Credit" : "Cash/Bank", id: s.id }));
  DB.purchases.filter(o => o.date === date).forEach(o => evs.push({ ts: o.ts, kind: "purchase", ref: o.invoiceRef || "", d: "Purchase — " + (o.supplier || "") + " (advance " + fmt(o.advance || 0) + ")", amt: Number(o.total) || 0, tag: o.status || "", id: o.id }));
  DB.payments.filter(p => p.date === date).forEach(p => evs.push({ ts: p.ts, kind: "payment", ref: p.no, d: (p.type === "in" ? "Payment In — " : "Payment Out — ") + (p.accountName || "—") + (p.category ? " • " + p.category : "") + (p.purpose ? " • " + p.purpose : "") + (p.method === "cheque" ? " • Cheque" : ""), amt: Number(p.amount) || 0, tag: p.status === "pending" ? "Pending" : p.method, dir: p.type, id: p.id }));
  ac_journals().filter(j => j.date === date).forEach(j => evs.push({ ts: j.ts, kind: "journal", ref: "", d: "Journal — " + ac_partyName(j.fromAccountId) + " → " + ac_partyName(j.toAccountId) + (j.note ? " (" + j.note + ")" : ""), amt: Number(j.amount) || 0, tag: "Transfer", id: j.id }));
  evs.sort((a, b) => (a.ts || 0) - (b.ts || 0));
  const sales = DB.sales.filter(s => s.date === date);
  const pays = DB.payments.filter(p => p.date === date && p.status !== "pending");
  const pend = DB.payments.filter(p => p.date === date && p.status === "pending");
  return {
    date: date, events: evs,
    cashSale: ac_sum(sales, s => s.paid),
    bankSale: ac_sum(sales, s => Math.max(0, (Number(s.paid) || 0) - (Number(s.cashPaid) || 0))),
    creditSale: ac_sum(sales, s => Math.max(0, (Number(s.total) || 0) - (Number(s.paid) || 0))),
    cashReceived: ac_sum(sales, s => s.cashPaid),
    purchaseTotal: ac_sum(DB.purchases.filter(o => o.date === date), o => o.total),
    payIn: ac_sum(pays.filter(p => p.type === "in" && p.category !== "Dasti Advance"), p => p.amount),
    payOut: ac_sum(pays.filter(p => p.type === "out" && p.category !== "Dasti Advance"), p => p.amount),
    pendIn: ac_sum(pend.filter(p => p.type === "in"), p => p.amount),
    pendOut: ac_sum(pend.filter(p => p.type === "out"), p => p.amount),
    shopExp: ac_sum(pays.filter(p => p.type === "out" && p.expFor === "Shop" && p.category !== "Dasti Advance"), p => p.amount),
    homeExp: ac_sum(pays.filter(p => p.type === "out" && p.expFor === "Home" && p.category !== "Dasti Advance"), p => p.amount),
    closingCash: ac_cashAsOf(date)
  };
}
function ac_vDayBook() {
  const d = ac_dayBookData(ac_dayDate);
  const dq = (ac_dayQ || "").toLowerCase();
  const evs = d.events.filter(e => !dq || ((e.d || "") + " " + (e.ref || "") + " " + (e.kind || "")).toLowerCase().includes(dq));
  const tagBadge = (kind, tag, dir) => {
    if (kind === "sale") return tag === "Credit" ? "<span class=\"badge b-blue\">Credit</span>" : "<span class=\"badge b-green\">Cash/Bank</span>";
    if (kind === "payment") return tag === "Pending" ? "<span class=\"badge b-amber\">Pending</span>" : (dir === "in" ? "<span class=\"badge b-green\">In • " + esc(tag) + "</span>" : "<span class=\"badge b-amber\">Out • " + esc(tag) + "</span>");
    if (kind === "purchase") return "<span class=\"badge\">" + esc(tag || "Purchase") + "</span>";
    return "<span class=\"badge b-blue\">Transfer</span>";
  };
  const kindLbl = k => k === "sale" ? "Sale" : k === "purchase" ? "Purchase" : k === "payment" ? "Payment" : "Journal";
  return "<div class=\"card mb\"><div class=\"toolbar\"><b>Day Book</b>" + ac_dateNav("ac_dayDate", ac_dayDate, "ac_dayDate=ac_addDays(ac_dayDate,-1);render()", "ac_dayDate=ac_addDays(ac_dayDate,1);render()") +
    "<input class=\"grow\" id=\"ac-day-search\" placeholder=\"Search party / purpose / notes...\" value=\"" + esc(ac_dayQ) + "\" oninput=\"ac_daySearch(this)\" autocomplete=\"off\">" +
    "<span style=\"flex:1\"></span><button class=\"btn btn-blue btn-sm\" onclick=\"ac_printDayBook()\">🖨 Print Day Book</button></div>" +
    "<div class=\"grid4 mb\">" +
    "<div class=\"stat green\"><div class=\"lbl\">Cash / Bank Sale</div><div class=\"val\">" + maskAmt(fmt(d.cashSale)) + "</div><div class=\"sub\">counter par cash mila: " + maskAmt(fmt(d.cashReceived)) + "</div></div>" +
    "<div class=\"stat blue\"><div class=\"lbl\">Credit Sale (udhaar)</div><div class=\"val\">" + maskAmt(fmt(d.creditSale)) + "</div><div class=\"sub\">khate par sale</div></div>" +
    "<div class=\"stat\"><div class=\"lbl\">Purchase</div><div class=\"val\">" + maskAmt(fmt(d.purchaseTotal)) + "</div><div class=\"sub\">aaj ki khareed</div></div>" +
    "<div class=\"stat green\"><div class=\"lbl\">Closing Cash</div><div class=\"val\">" + maskAmt(fmt(d.closingCash)) + "</div><div class=\"sub\">din ke end par cash</div></div></div>" +
    "<div class=\"grid4 mb\">" +
    "<div class=\"stat\"><div class=\"lbl\">Payments In</div><div class=\"val\">" + maskAmt(fmt(d.payIn)) + "</div><div class=\"sub\">cleared" + (d.pendIn ? " • pending " + maskAmt(fmt(d.pendIn)) : "") + "</div></div>" +
    "<div class=\"stat\"><div class=\"lbl\">Payments Out</div><div class=\"val\">" + maskAmt(fmt(d.payOut)) + "</div><div class=\"sub\">cleared" + (d.pendOut ? " • pending " + maskAmt(fmt(d.pendOut)) : "") + "</div></div>" +
    "<div class=\"stat\"><div class=\"lbl\">Shop Kharcha</div><div class=\"val\">" + maskAmt(fmt(d.shopExp)) + "</div><div class=\"sub\">dukaan ka kharcha</div></div>" +
    "<div class=\"stat\"><div class=\"lbl\">Home Kharcha</div><div class=\"val\">" + maskAmt(fmt(d.homeExp)) + "</div><div class=\"sub\">ghar ka kharcha (drawings)</div></div></div>" +
    (evs.length ? "<table class=\"tbl\"><tr><th>Type</th><th>Detail (click karke kholein)</th><th>Ref</th><th></th><th class=\"num\">Amount</th></tr>" +
      evs.map(e => "<tr style=\"cursor:pointer\" onclick=\"ac_cashRowClick('" + e.kind + "','" + e.id + "')\" title=\"Source record kholein\"><td>" + kindLbl(e.kind) + "</td><td>" + esc(e.d) + "</td><td>" + esc(e.ref || "—") + "</td><td>" + tagBadge(e.kind, e.tag, e.dir) + "</td><td class=\"num\">" + maskAmt(fmt(e.amt)) + "</td></tr>").join("") + "</table>"
      : (dq ? "<div class=\"empty\">Is search mein koi entry nahi mili.</div>" : "<div class=\"empty\"><div class=\"big\">📅</div>Is din koi entry nahi.</div>")) + "</div>";
}
function ac_printDayBook() {
  const d = ac_dayBookData(ac_dayDate);
  const rows = d.events.map(e => "<tr><td>" + (e.kind === "sale" ? "Sale" : e.kind === "purchase" ? "Purchase" : e.kind === "payment" ? "Payment" : "Journal") + "</td><td>" + esc(e.d) + "</td><td>" + esc(e.ref || "") + "</td><td style=\"text-align:right\">" + fmt(e.amt) + "</td></tr>").join("");
  ac_print("Day Book " + d.date, "DAY BOOK — " + fmtDate(d.date),
    "<p>Cash/Bank Sale: <b>" + fmt(d.cashSale) + "</b> &nbsp; Credit Sale: <b>" + fmt(d.creditSale) + "</b> &nbsp; Purchase: <b>" + fmt(d.purchaseTotal) + "</b> &nbsp; Payments In: <b>" + fmt(d.payIn) + "</b> &nbsp; Payments Out: <b>" + fmt(d.payOut) + "</b> &nbsp; Closing Cash: <b>" + fmt(d.closingCash) + "</b></p>" +
    ac_tblHead([{ t: "Type" }, { t: "Detail" }, { t: "Ref" }, { t: "Amount", num: true }]) + rows + "</table>");
  log("Day book printed", d.date);
  saveDB(); // print log persist karein — warna log() sirf memory me rehta hai
}

/* =====================================================================
   5. TRIAL BALANCE / BALANCE SHEET / P&L
   As-of balances mirror custBalance / supBalance / cashInHand exactly
   (same formulas, date-filtered) so "as of today" always agrees with
   the live ledgers. Stock as of a past date is reconstructed from
   today's stock + sales since − purchases received since, valued at
   CURRENT cost rates (footnote on the report). Bank balance is
   derived from recorded non-cash movements (no opening bank setting
   exists yet — see INTEGRATION open questions).
   The trial balance always balances: Owner's Capital & Retained
   Profit is the balancing figure (single-entry books have no
   separate capital account).
   ===================================================================== */
function ac_custBalanceAsOf(c, date) {
  let b = Number(c.opening) || 0; if (c.openingDir === "advance") b = -b;
  DB.sales.forEach(s => { if (s.customerId === c.id && (s.date || "") <= date) b += (Number(s.total) || 0) - (Number(s.paid) || 0); });
  DB.payments.forEach(p => { if (p.accountId === c.id && (p.date || "") <= date) { b += p.type === "out" ? (Number(p.amount) || 0) : -(Number(p.amount) || 0); } });
  ac_journals().forEach(j => { if ((j.date || "") > date) return; if (j.fromAccountId === c.id) b -= (Number(j.amount) || 0); if (j.toAccountId === c.id) b += (Number(j.amount) || 0); });
  return Math.round(b);
}
function ac_supBalanceAsOf(s, date) {
  let b = Number(s.opening) || 0; if (s.openingDir === "advance") b = -b;
  DB.purchases.forEach(o => { if ((o.date || "") <= date && (o.supplier || "").toLowerCase() === (s.name || "").toLowerCase()) b += (Number(o.total) || 0) - (Number(o.advance) || 0); });
  supPayments(s).forEach(p => { if ((p.date || "") <= date) b += p.type === "in" ? (Number(p.amount) || 0) : -(Number(p.amount) || 0); });
  ac_journals().forEach(j => { if ((j.date || "") > date) return; if (j.fromAccountId === s.id) b -= (Number(j.amount) || 0); if (j.toAccountId === s.id) b += (Number(j.amount) || 0); });
  return Math.round(b);
}
function ac_bankBalanceAsOf(date) {
  let b = 0;
  DB.sales.forEach(s => { if ((s.date || "") <= date) b += (Number(s.paid) || 0) - (Number(s.cashPaid) || 0); });
  DB.payments.forEach(p => {
    if (p.status !== "cleared") return;
    if ((ac_bankDate(p) || "") > date) return;
    if (p.method === "bank" || p.method === "online" || p.method === "cheque") b += p.type === "in" ? Number(p.amount) || 0 : -(Number(p.amount) || 0);
  });
  /* Non-cash purchase advances are bank money out, dated by purchase
     date — cash-only handling used to ignore them (M-M2). */
  DB.purchases.forEach(o => { if ((o.date || "") <= date && (o.advMethod || "cash") !== "cash") b -= Number(o.advance) || 0; });
  return Math.round(b);
}
function ac_isBatchExpired(b, date) {
  const e = (b && b.expiry) || "";
  return /^\d{4}-\d{2}-\d{2}$/.test(e) && e < (date || todayStr());
}
function ac_stockValueAsOf(date) {
  let val = 0;
  DB.products.forEach(p => {
    let q = Number(p.stock) || 0;
    const nm = String(p.name || "").toLowerCase();
    /* v1.3.5: pid ho to sirf pid match — naam match duplicate-naam products
       par sale double-count kar deta tha. Naam sirf pid-missing item par,
       aur tab bhi sirf jab naam unique ho. */
    const nameUnique = DB.products.filter(x => String(x.name || "").toLowerCase() === nm).length === 1;
    const mine = it => it.pid ? it.pid === p.id : (nameUnique && String(it.name || "").toLowerCase() === nm);
    DB.sales.forEach(s => { if ((s.date || "") > date) (s.items || []).forEach(it => { if (mine(it)) q += Number(it.qty) || 0; }); });
    DB.purchases.forEach(o => {
      if ((o.date || "") <= date || o.noStockAdd) return;
      (o.items || []).forEach(it => { if (mine(it)) q -= Number(it.recQty) || 0; });
    });
    /* Expired batches hold no saleable value: when batch detail exists,
       subtract the qty sitting in batches already expired as of `date`
       (expired batches never sell via FEFO, so their qty is stable).
       No batches -> fall back to the reconstructed qty as before. */
    if (q > 0 && (p.batches || []).length) {
      const expQ = (p.batches || []).reduce((a, b) => a + (ac_isBatchExpired(b, date) ? (Number(b.qty) || 0) : 0), 0);
      q = Math.max(0, q - expQ);
    }
    if (q > 0) val += q * (Number(p.cost) || 0);
  });
  return Math.round(val);
}
function ac_dastiAsOf(date) {
  /* Account-linked Dasti already sits inside custBalance / supBalance —
     counting it here as well double-counts it in the trial balance (C9).
     Only unlinked (walk-in / no-account) Dasti is a standalone asset. */
  const out = ac_sum(DB.payments.filter(p => (p.date || "") <= date && p.status !== "pending" && p.category === "Dasti Advance" && p.type === "out" && !p.accountId), p => p.amount);
  const inn = ac_sum(DB.payments.filter(p => (p.date || "") <= date && p.status !== "pending" && p.category === "Dasti Advance" && p.type === "in" && !p.accountId), p => p.amount);
  return out - inn;
}
function ac_pendingChequesAsOf(date) {
  const pend = ac_cheques().filter(c => c.status === "pending" && (c.issueDate || "") <= date);
  return { inSum: ac_sum(pend.filter(c => c.direction !== "out"), c => c.amount), outSum: ac_sum(pend.filter(c => c.direction === "out"), c => c.amount) };
}
function ac_trialBalance(date) {
  const debits = [], credits = [];
  const cash = ac_cashAsOf(date), bank = ac_bankBalanceAsOf(date), stock = ac_stockValueAsOf(date);
  let recv = 0, custAdv = 0;
  DB.customers.forEach(c => { const b = ac_custBalanceAsOf(c, date); if (b > 0) recv += b; else if (b < 0) custAdv += -b; });
  let pay = 0, supAdv = 0;
  DB.suppliers.forEach(s => { const b = ac_supBalanceAsOf(s, date); if (b > 0) pay += b; else if (b < 0) supAdv += -b; });
  const dasti = ac_dastiAsOf(date);
  const chq = ac_pendingChequesAsOf(date);
  const push = (arr, label, amt) => { if (amt) arr.push({ label: label, amount: amt }); };
  if (cash >= 0) push(debits, "Cash in Hand", cash); else push(credits, "Cash in Hand (overdrawn)", -cash);
  if (bank >= 0) push(debits, "Bank & Online balance (derived)", bank); else push(credits, "Bank & Online (overdrawn)", -bank);
  push(debits, "Stock at cost", stock);
  push(debits, "Customers — receivable (udhaar)", recv);
  /* v1.3.5: walk-in due bhi receivable hai — pehle plug capital me chhup jata tha */
  const walkinRecv = ac_sum(DB.sales.filter(x => !x.customerId && (x.date || "") <= date), x => Math.max(0, (Number(x.total) || 0) - (Number(x.paid) || 0)));
  push(debits, "Walk-in — receivable", walkinRecv);
  push(debits, "Suppliers — advances paid", supAdv);
  if (dasti > 0) push(debits, "Dasti advance outstanding", dasti);
  else if (dasti < 0) push(credits, "Dasti advance (extra returned)", -dasti);
  push(debits, "Cheques in hand (pending received)", chq.inSum);
  push(credits, "Customers — advances received", custAdv);
  push(credits, "Suppliers — payable (dena hai)", pay);
  push(credits, "Cheques issued (pending)", chq.outSum);
  let td = ac_sum(debits, x => x.amount), tc = ac_sum(credits, x => x.amount);
  const plug = td - tc;
  if (plug >= 0) credits.push({ label: "Owner's Capital & Retained Profit (balancing figure)", amount: plug });
  else debits.push({ label: "Capital Deficit (balancing figure)", amount: -plug });
  td = ac_sum(debits, x => x.amount); tc = ac_sum(credits, x => x.amount);
  return { date: date, debits: debits, credits: credits, totalD: td, totalC: tc, balanced: td === tc, plug: plug };
}
function ac_balanceSheet(date) {
  const tb = ac_trialBalance(date);
  const assets = tb.debits.filter(x => x.label.indexOf("Capital Deficit") < 0);
  const liabilities = tb.credits.filter(x => x.label.indexOf("Owner's Capital") < 0);
  const totalA = ac_sum(assets, x => x.amount);
  const totalL = ac_sum(liabilities, x => x.amount);
  return { date: date, assets: assets, liabilities: liabilities, equity: tb.plug, totalA: totalA, totalL: totalL, balanced: totalA === totalL + tb.plug, netProfitToDate: ac_plData("0000-01-01", date).net };
}
function ac_plData(from, to) {
  const sales = DB.sales.filter(s => s.date >= from && s.date <= to);
  /* Per-item amounts are rounded ONCE and reused for sales, COGS and
     gross, so Sales − COGS = Gross exactly (previously sales used the
     stored rounded total while gross used unrounded qty*(rate−cost),
     drifting ~Rs 0.50/invoice). it.amount is the line amount rounded
     at save time; fall back to round(qty*rate) when it is missing. */
  let salesTotal = 0, cogs = 0, gross = 0;
  sales.forEach(s => {
    const items = s.items || [];
    const amt = items.reduce((a, it) => a + (Number(it.amount) || Math.round((Number(it.qty) || 0) * (Number(it.rate) || 0))), 0);
    const cost = items.reduce((a, it) => a + Math.round((Number(it.qty) || 0) * (Number(it.cost) || 0)), 0);
    const disc = Number(s.discount) || 0;
    salesTotal += amt - disc;
    cogs += cost;
    gross += (amt - disc) - cost;
  });
  const disc = ac_sum(sales, s => s.discount);
  const pays = DB.payments.filter(p => p.date >= from && p.date <= to && p.status !== "pending");
  const shopExp = ac_sum(pays.filter(p => p.type === "out" && p.expFor === "Shop" && p.category !== "Dasti Advance"), p => p.amount);
  const homeExp = ac_sum(pays.filter(p => p.type === "out" && p.expFor === "Home" && p.category !== "Dasti Advance"), p => p.amount);
  const otherIncome = ac_sum(pays.filter(ac_isOtherIncome), p => p.amount);
  return { from: from, to: to, bills: sales.length, salesTotal: Math.round(salesTotal), cogs: Math.round(cogs), disc: disc, gross: Math.round(gross), otherIncome: otherIncome, shopExp: shopExp, homeExp: homeExp, net: Math.round(gross) + otherIncome - shopExp };
}
function ac_vTrialBalance() {
  const tb = ac_trialBalance(ac_tbDate);
  const rows = Math.max(tb.debits.length, tb.credits.length);
  let body = "";
  for (let i = 0; i < rows; i++) {
    const d = tb.debits[i], c = tb.credits[i];
    body += "<tr><td>" + (d ? esc(d.label) : "") + "</td><td class=\"num\">" + (d ? maskAmt(fmt(d.amount)) : "") + "</td><td>" + (c ? esc(c.label) : "") + "</td><td class=\"num\">" + (c ? maskAmt(fmt(c.amount)) : "") + "</td></tr>";
  }
  return "<div class=\"card\"><div class=\"toolbar\"><b>Trial Balance</b><span class=\"small\">as of</span><span class=\"date-wrap\"><input type=\"date\" value=\"" + ac_tbDate + "\" onchange=\"ac_tbDate=this.value;render()\" style=\"width:auto\"></span><span style=\"flex:1\"></span><button class=\"btn btn-blue btn-sm\" onclick=\"ac_printTrial()\">🖨 Print</button></div>" +
    "<div class=\"grid3 mb\"><div class=\"stat\"><div class=\"lbl\">Total Debits</div><div class=\"val\">" + maskAmt(fmt(tb.totalD)) + "</div></div>" +
    "<div class=\"stat\"><div class=\"lbl\">Total Credits</div><div class=\"val\">" + maskAmt(fmt(tb.totalC)) + "</div></div>" +
    "<div class=\"stat " + (tb.balanced ? "green" : "red") + "\"><div class=\"lbl\">Status</div><div class=\"val\" style=\"font-size:20px\">" + (tb.balanced ? "✓ Balanced" : "⚠ Difference " + fmt(tb.totalD - tb.totalC)) + "</div><div class=\"sub\">debits = credits</div></div></div>" +
    "<table class=\"tbl\"><tr><th>Debit — Assets &amp; Receivables</th><th class=\"num\">Amount</th><th>Credit — Liabilities &amp; Capital</th><th class=\"num\">Amount</th></tr>" + body +
    "<tr><td><b>Total Debits</b></td><td class=\"num\"><b>" + maskAmt(fmt(tb.totalD)) + "</b></td><td><b>Total Credits</b></td><td class=\"num\"><b>" + maskAmt(fmt(tb.totalC)) + "</b></td></tr></table>" +
    "<p class=\"small mt\">Stock purani tareekh ke liye aaj ke stock se dobara banaya jata hai (current cost rates par). Bank balance recorded bank/online/cheque movements se derived hai. Capital &amp; Retained Profit balancing figure hai — single-entry hisab me alag capital account nahi hota.</p></div>";
}
function ac_printTrial() {
  const tb = ac_trialBalance(ac_tbDate);
  const rows = Math.max(tb.debits.length, tb.credits.length);
  let body = "";
  for (let i = 0; i < rows; i++) {
    const d = tb.debits[i], c = tb.credits[i];
    body += "<tr><td>" + (d ? esc(d.label) : "") + "</td><td style=\"text-align:right\">" + (d ? fmt(d.amount) : "") + "</td><td>" + (c ? esc(c.label) : "") + "</td><td style=\"text-align:right\">" + (c ? fmt(c.amount) : "") + "</td></tr>";
  }
  ac_print("Trial Balance " + tb.date, "TRIAL BALANCE — as of " + fmtDate(tb.date),
    ac_tblHead([{ t: "Debit" }, { t: "Amount", num: true }, { t: "Credit" }, { t: "Amount", num: true }]) + body +
    "<tr><td><b>Total</b></td><td style=\"text-align:right\"><b>" + fmt(tb.totalD) + "</b></td><td><b>Total</b></td><td style=\"text-align:right\"><b>" + fmt(tb.totalC) + "</b></td></tr></table>" +
    "<p>" + (tb.balanced ? "✓ Balanced" : "Difference: " + fmt(tb.totalD - tb.totalC)) + "</p>");
  log("Trial balance printed", tb.date);
  saveDB(); // print log persist karein — warna log() sirf memory me rehta hai
}
function ac_vBalanceSheet() {
  const bs = ac_balanceSheet(ac_bsDate);
  const rows = Math.max(bs.assets.length, bs.liabilities.length + 1);
  let body = "";
  for (let i = 0; i < rows; i++) {
    const a = bs.assets[i];
    let lCell = "", lAmt = "";
    if (i < bs.liabilities.length) { lCell = esc(bs.liabilities[i].label); lAmt = maskAmt(fmt(bs.liabilities[i].amount)); }
    else if (i === bs.liabilities.length) { lCell = "<b>Owner's Equity (Capital &amp; Retained Profit)</b>"; lAmt = "<b>" + maskAmt(fmt(bs.equity)) + "</b>"; }
    body += "<tr><td>" + (a ? esc(a.label) : "") + "</td><td class=\"num\">" + (a ? maskAmt(fmt(a.amount)) : "") + "</td><td>" + lCell + "</td><td class=\"num\">" + lAmt + "</td></tr>";
  }
  return "<div class=\"card\"><div class=\"toolbar\"><b>Balance Sheet</b><span class=\"small\">as of</span><span class=\"date-wrap\"><input type=\"date\" value=\"" + ac_bsDate + "\" onchange=\"ac_bsDate=this.value;render()\" style=\"width:auto\"></span><span style=\"flex:1\"></span><button class=\"btn btn-blue btn-sm\" onclick=\"ac_printBalanceSheet()\">🖨 Print</button></div>" +
    "<div class=\"grid3 mb\"><div class=\"stat green\"><div class=\"lbl\">Total Assets</div><div class=\"val\">" + maskAmt(fmt(bs.totalA)) + "</div></div>" +
    "<div class=\"stat\"><div class=\"lbl\">Total Liabilities</div><div class=\"val\">" + maskAmt(fmt(bs.totalL)) + "</div></div>" +
    "<div class=\"stat " + (bs.balanced ? "green" : "red") + "\"><div class=\"lbl\">Assets = Liabilities + Equity</div><div class=\"val\" style=\"font-size:20px\">" + (bs.balanced ? "✓ Balanced" : "⚠ Not balanced") + "</div><div class=\"sub\">equity " + maskAmt(fmt(bs.equity)) + " (includes net profit to date " + maskAmt(fmt(bs.netProfitToDate)) + ")</div></div></div>" +
    "<table class=\"tbl\"><tr><th>Assets</th><th class=\"num\">Amount</th><th>Liabilities &amp; Equity</th><th class=\"num\">Amount</th></tr>" + body +
    "<tr><td><b>Total Assets</b></td><td class=\"num\"><b>" + maskAmt(fmt(bs.totalA)) + "</b></td><td><b>Total Liabilities + Equity</b></td><td class=\"num\"><b>" + maskAmt(fmt(bs.totalL + bs.equity)) + "</b></td></tr></table>" +
    "<p class=\"small mt\">Equity balancing figure hai (trial balance wala capital). Stock aur bank balance ke liye trial balance wali footnotes lagu hain.</p></div>";
}
function ac_printBalanceSheet() {
  const bs = ac_balanceSheet(ac_bsDate);
  const rows = Math.max(bs.assets.length, bs.liabilities.length + 1);
  let body = "";
  for (let i = 0; i < rows; i++) {
    const a = bs.assets[i];
    let lCell = "", lAmt = "";
    if (i < bs.liabilities.length) { lCell = esc(bs.liabilities[i].label); lAmt = fmt(bs.liabilities[i].amount); }
    else if (i === bs.liabilities.length) { lCell = "<b>Owner's Equity</b>"; lAmt = "<b>" + fmt(bs.equity) + "</b>"; }
    body += "<tr><td>" + (a ? esc(a.label) : "") + "</td><td style=\"text-align:right\">" + (a ? fmt(a.amount) : "") + "</td><td>" + lCell + "</td><td style=\"text-align:right\">" + lAmt + "</td></tr>";
  }
  ac_print("Balance Sheet " + bs.date, "BALANCE SHEET — as of " + fmtDate(bs.date),
    ac_tblHead([{ t: "Assets" }, { t: "Amount", num: true }, { t: "Liabilities & Equity" }, { t: "Amount", num: true }]) + body +
    "<tr><td><b>Total Assets</b></td><td style=\"text-align:right\"><b>" + fmt(bs.totalA) + "</b></td><td><b>Total Liab. + Equity</b></td><td style=\"text-align:right\"><b>" + fmt(bs.totalL + bs.equity) + "</b></td></tr></table>");
  log("Balance sheet printed", bs.date);
  saveDB(); // print log persist karein — warna log() sirf memory me rehta hai
}
function ac_vPL() {
  const pl = ac_plData(ac_plFrom, ac_plTo);
  const margin = pl.salesTotal > 0 ? Math.round(pl.gross / pl.salesTotal * 1000) / 10 : 0;
  const netMargin = pl.salesTotal > 0 ? Math.round(pl.net / pl.salesTotal * 1000) / 10 : 0;
  return "<div class=\"card\"><div class=\"toolbar\"><b>Profit &amp; Loss</b>" +
    "<span class=\"date-wrap\"><span class=\"small\">From</span><input type=\"date\" value=\"" + ac_plFrom + "\" onchange=\"ac_plFrom=this.value;render()\" style=\"width:auto\"></span>" +
    "<span class=\"date-wrap\"><span class=\"small\">To</span><input type=\"date\" value=\"" + ac_plTo + "\" onchange=\"ac_plTo=this.value;render()\" style=\"width:auto\"></span>" +
    "<span style=\"flex:1\"></span><button class=\"btn btn-blue btn-sm\" onclick=\"ac_printPL()\">🖨 Print</button></div>" +
    "<div class=\"grid4 mb\">" +
    "<div class=\"stat\"><div class=\"lbl\">Sales</div><div class=\"val\">" + maskAmt(fmt(pl.salesTotal)) + "</div><div class=\"sub\">" + pl.bills + " invoices</div></div>" +
    "<div class=\"stat green\"><div class=\"lbl\">Gross Profit</div><div class=\"val\">" + maskAmt(fmt(pl.gross)) + "</div><div class=\"sub\">margin " + margin + "%</div></div>" +
    "<div class=\"stat\"><div class=\"lbl\">Shop Expenses</div><div class=\"val\">" + maskAmt(fmt(pl.shopExp)) + "</div><div class=\"sub\">dukaan ka kharcha</div></div>" +
    "<div class=\"stat " + (pl.net >= 0 ? "green" : "red") + "\"><div class=\"lbl\">Net Profit / (Loss)</div><div class=\"val\">" + maskAmt(fmt(pl.net)) + "</div><div class=\"sub\">margin " + netMargin + "%</div></div></div>" +
    "<table class=\"tbl\"><tr><th></th><th class=\"num\">Amount</th></tr>" +
    "<tr><td>Sales (total)</td><td class=\"num\">" + maskAmt(fmt(pl.salesTotal)) + "</td></tr>" +
    "<tr><td>Less: Cost of Goods Sold (COGS)</td><td class=\"num\">(" + maskAmt(fmt(pl.cogs)) + ")</td></tr>" +
    "<tr><td><b>Gross Profit</b></td><td class=\"num\"><b>" + maskAmt(fmt(pl.gross)) + "</b></td></tr>" +
    "<tr><td>Add: Other income (marked income only — loans / capital / advances excluded)</td><td class=\"num\">" + maskAmt(fmt(pl.otherIncome)) + "</td></tr>" +
    "<tr><td>Less: Shop expenses</td><td class=\"num\">(" + maskAmt(fmt(pl.shopExp)) + ")</td></tr>" +
    "<tr><td><b>Net Profit / (Loss)</b></td><td class=\"num\"><b>" + maskAmt(fmt(pl.net)) + "</b></td></tr>" +
    "<tr><td>Home expenses (owner drawings — net profit se bahar)</td><td class=\"num\">" + maskAmt(fmt(pl.homeExp)) + "</td></tr></table>" +
    "<p class=\"small mt\">Gross profit = sale rate − cost rate − discount (saleProfit jaisa). <b>Home kharcha business expense nahi</b> — wo owner drawings hain, is liye net profit me nahi kata gaya.</p></div>";
}
function ac_printPL() {
  const pl = ac_plData(ac_plFrom, ac_plTo);
  ac_print("Profit & Loss", "PROFIT & LOSS — " + fmtDate(pl.from) + " to " + fmtDate(pl.to),
    "<table><tr><td>Sales (" + pl.bills + " invoices)</td><td style=\"text-align:right\">" + fmt(pl.salesTotal) + "</td></tr>" +
    "<tr><td>Less: Cost of Goods Sold</td><td style=\"text-align:right\">(" + fmt(pl.cogs) + ")</td></tr>" +
    "<tr><td><b>Gross Profit</b></td><td style=\"text-align:right\"><b>" + fmt(pl.gross) + "</b></td></tr>" +
    "<tr><td>Add: Other income</td><td style=\"text-align:right\">" + fmt(pl.otherIncome) + "</td></tr>" +
    "<tr><td>Less: Shop expenses</td><td style=\"text-align:right\">(" + fmt(pl.shopExp) + ")</td></tr>" +
    "<tr><td><b>Net Profit / (Loss)</b></td><td style=\"text-align:right\"><b>" + fmt(pl.net) + "</b></td></tr>" +
    "<tr><td>Home expenses (drawings)</td><td style=\"text-align:right\">" + fmt(pl.homeExp) + "</td></tr></table>");
  log("P&L printed", pl.from + " to " + pl.to);
  saveDB(); // print log persist karein — warna log() sirf memory me rehta hai
}

/* =====================================================================
   6. PROFIT SHEETS — by company / category / party, with drill-down.
   Each sale's discount is allocated across its items in proportion
   to item amount, so company/category/product profits reconcile
   exactly with gross profit (saleProfit total).
   ===================================================================== */
function ac_prodForItem(it) {
  let p = it.pid ? prodById(it.pid) : null;
  if (!p) { const nm = String(it.name || "").toLowerCase(); p = DB.products.find(x => String(x.name || "").toLowerCase() === nm); }
  return p || null;
}
function ac_profitGroups(from, to) {
  const byCompany = {}, byCategory = {}, byProduct = {}, byParty = {};
  const sales = DB.sales.filter(s => s.date >= from && s.date <= to);
  sales.forEach(s => {
    const items = s.items || [];
    const itemsTotal = items.reduce((a, it) => a + (Number(it.amount) || 0), 0);
    const disc = Number(s.discount) || 0;
    const pk = s.customerId || ("walkin:" + (s.customerName || "Walk-in"));
    const pr = byParty[pk] = byParty[pk] || { key: pk, name: s.customerName || "Walk-in", customerId: s.customerId || null, bills: 0, sales: 0, cogs: 0, profit: 0 };
    pr.bills++; pr.sales += Number(s.total) || 0; pr.profit += saleProfit(s);
    items.forEach(it => {
      const amt = Number(it.amount) || 0, cogs = (Number(it.qty) || 0) * (Number(it.cost) || 0);
      const discShare = itemsTotal > 0 ? disc * amt / itemsTotal : 0;
      const prof = amt - cogs - discShare;
      const p = ac_prodForItem(it);
      const comp = (p && p.manufacturer) || "— No company —";
      const cat = (p && p.category) || "— No category —";
      /* v1.3.9 M20: group sales discount ke BAAD (net) — party sales
         (sale total) aur P&L se milti hai; pehle gross thi, profit net,
         margin aur totals aapas me nahi milte thay. */
      const netAmt = amt - discShare;
      const c1 = byCompany[comp] = byCompany[comp] || { key: comp, sales: 0, cogs: 0, profit: 0, qty: 0 };
      c1.sales += netAmt; c1.cogs += cogs; c1.profit += prof; c1.qty += Number(it.qty) || 0;
      const c2 = byCategory[cat] = byCategory[cat] || { key: cat, sales: 0, cogs: 0, profit: 0, qty: 0 };
      c2.sales += netAmt; c2.cogs += cogs; c2.profit += prof; c2.qty += Number(it.qty) || 0;
      const k3 = it.pid || it.name;
      const c3 = byProduct[k3] = byProduct[k3] || { key: k3, name: it.name, unit: it.unit || "", company: comp, category: cat, sales: 0, cogs: 0, profit: 0, qty: 0 };
      c3.sales += netAmt; c3.cogs += cogs; c3.profit += prof; c3.qty += Number(it.qty) || 0;
      pr.cogs += cogs;
    });
  });
  const roundAll = m => Object.values(m).map(r => { r.sales = Math.round(r.sales); r.cogs = Math.round(r.cogs); r.profit = Math.round(r.profit); if (r.qty !== undefined) r.qty = Math.round(r.qty * 100) / 100; r.margin = r.sales > 0 ? Math.round(r.profit / r.sales * 1000) / 10 : 0; return r; });
  const bySale = arr => arr.sort((a, b) => b.profit - a.profit);
  return { byCompany: bySale(roundAll(byCompany)), byCategory: bySale(roundAll(byCategory)), byProduct: bySale(roundAll(byProduct)), byParty: bySale(roundAll(byParty)) };
}
function ac_profitTable(title, rows, drillGroup) {
  if (!rows.length) return "<div class=\"card mt\"><h3>" + title + "</h3><p class=\"small\">No sales in this period.</p></div>";
  const tot = { sales: ac_sum(rows, r => r.sales), cogs: ac_sum(rows, r => r.cogs), profit: ac_sum(rows, r => r.profit) };
  return "<div class=\"card mt\"><h3>" + title + "</h3><table class=\"tbl\"><tr><th>" + title.replace("Profit by ", "") + "</th><th class=\"num\">Qty</th><th class=\"num\">Sales</th><th class=\"num\">COGS</th><th class=\"num\">Profit</th><th class=\"num\">Margin</th><th></th></tr>" +
    rows.map(r => "<tr><td>" + esc(r.name || r.key) + "</td><td class=\"num\">" + (r.qty !== undefined ? fmtNum(r.qty) : (r.bills || 0) + " bills") + "</td><td class=\"num\">" + maskAmt(fmt(r.sales)) + "</td><td class=\"num\">" + maskAmt(fmt(r.cogs)) + "</td><td class=\"num\"><b>" + maskAmt(fmt(r.profit)) + "</b></td><td class=\"num\">" + r.margin + "%</td><td>" + (drillGroup ? "<button class=\"btn btn-ghost btn-sm\" onclick=\"ac_psDrill={g:'" + drillGroup + "',k:'" + String(r.key).replace(/'/g, "") + "'};render()\">Detail</button>" : "") + "</td></tr>").join("") +
    "<tr><td><b>Total</b></td><td class=\"num\"></td><td class=\"num\"><b>" + maskAmt(fmt(tot.sales)) + "</b></td><td class=\"num\"><b>" + maskAmt(fmt(tot.cogs)) + "</b></td><td class=\"num\"><b>" + maskAmt(fmt(tot.profit)) + "</b></td><td class=\"num\"><b>" + (tot.sales > 0 ? Math.round(tot.profit / tot.sales * 1000) / 10 : 0) + "%</b></td><td></td></tr></table></div>";
}
function ac_vProfitSheet() {
  const g = ac_profitGroups(ac_psFrom, ac_psTo);
  const pl = ac_plData(ac_psFrom, ac_psTo);
  let drill = "";
  if (ac_psDrill) {
    if (ac_psDrill.g === "party") {
      const sales = DB.sales.filter(s => s.date >= ac_psFrom && s.date <= ac_psTo && (s.customerId || ("walkin:" + (s.customerName || "Walk-in"))) === ac_psDrill.k);
      const pr = g.byParty.find(r => r.key === ac_psDrill.k);
      drill = "<div class=\"card mt\"><div class=\"toolbar\"><b>Party detail — " + esc(pr ? pr.name : ac_psDrill.k) + "</b><span style=\"flex:1\"></span><button class=\"btn btn-ghost btn-sm\" onclick=\"ac_psDrill=null;render()\">✕ Close detail</button></div>" +
        (sales.length ? "<table class=\"tbl\"><tr><th>Invoice</th><th>Date</th><th class=\"num\">Total</th><th class=\"num\">Profit</th></tr>" + sales.map(s => "<tr style=\"cursor:pointer\" onclick=\"ac_openSale('" + s.id + "')\"><td>" + esc(s.no) + "</td><td>" + fmtDate(s.date) + "</td><td class=\"num\">" + maskAmt(fmt(s.total)) + "</td><td class=\"num\">" + maskAmt(fmt(Math.round(saleProfit(s)))) + "</td></tr>").join("") + "</table>" : "<p class=\"small\">No sales.</p>") + "</div>";
    } else {
      const prods = g.byProduct.filter(r => (ac_psDrill.g === "company" ? r.company : r.category) === ac_psDrill.k);
      drill = "<div class=\"card mt\"><div class=\"toolbar\"><b>" + (ac_psDrill.g === "company" ? "Company" : "Category") + " detail — " + esc(ac_psDrill.k) + "</b><span style=\"flex:1\"></span><button class=\"btn btn-ghost btn-sm\" onclick=\"ac_psDrill=null;render()\">✕ Close detail</button></div>" +
        (prods.length ? "<table class=\"tbl\"><tr><th>Product</th><th class=\"num\">Qty</th><th class=\"num\">Sales</th><th class=\"num\">Profit</th><th class=\"num\">Margin</th></tr>" + prods.map(r => "<tr><td>" + esc(r.name) + "</td><td class=\"num\">" + fmtNum(r.qty) + " " + esc(r.unit) + "</td><td class=\"num\">" + maskAmt(fmt(r.sales)) + "</td><td class=\"num\">" + maskAmt(fmt(r.profit)) + "</td><td class=\"num\">" + r.margin + "%</td></tr>").join("") + "</table>" : "<p class=\"small\">No products.</p>") + "</div>";
    }
  }
  return "<div class=\"card mb\"><div class=\"toolbar\"><b>Profit Sheets</b>" +
    "<span class=\"date-wrap\"><span class=\"small\">From</span><input type=\"date\" value=\"" + ac_psFrom + "\" onchange=\"ac_psFrom=this.value;ac_psDrill=null;render()\" style=\"width:auto\"></span>" +
    "<span class=\"date-wrap\"><span class=\"small\">To</span><input type=\"date\" value=\"" + ac_psTo + "\" onchange=\"ac_psTo=this.value;ac_psDrill=null;render()\" style=\"width:auto\"></span>" +
    "<span style=\"flex:1\"></span><button class=\"btn btn-blue btn-sm\" onclick=\"ac_printProfitSheet()\">🖨 Print</button></div>" +
    "<div class=\"grid3\"><div class=\"stat\"><div class=\"lbl\">Sales in Period</div><div class=\"val\">" + maskAmt(fmt(pl.salesTotal)) + "</div><div class=\"sub\">" + pl.bills + " invoices</div></div>" +
    "<div class=\"stat green\"><div class=\"lbl\">Gross Profit</div><div class=\"val\">" + maskAmt(fmt(pl.gross)) + "</div><div class=\"sub\">company/category totals is se milte hain</div></div>" +
    "<div class=\"stat\"><div class=\"lbl\">Net Profit</div><div class=\"val\">" + maskAmt(fmt(pl.net)) + "</div><div class=\"sub\">gross − shop expenses</div></div></div></div>" +
    drill +
    ac_profitTable("Profit by Company", g.byCompany, "company") +
    ac_profitTable("Profit by Category", g.byCategory, "category") +
    ac_profitTable("Profit by Party", g.byParty, "party");
}
function ac_printProfitSheet() {
  const g = ac_profitGroups(ac_psFrom, ac_psTo);
  const sec = (title, rows) => "<h3>" + title + "</h3>" + ac_tblHead([{ t: title.replace("Profit by ", "") }, { t: "Sales", num: true }, { t: "COGS", num: true }, { t: "Profit", num: true }, { t: "Margin", num: true }]) +
    rows.map(r => "<tr><td>" + esc(r.name || r.key) + "</td><td style=\"text-align:right\">" + fmt(r.sales) + "</td><td style=\"text-align:right\">" + fmt(r.cogs) + "</td><td style=\"text-align:right\"><b>" + fmt(r.profit) + "</b></td><td style=\"text-align:right\">" + r.margin + "%</td></tr>").join("") + "</table>";
  ac_print("Profit Sheets", "PROFIT SHEETS — " + fmtDate(ac_psFrom) + " to " + fmtDate(ac_psTo), sec("Profit by Company", g.byCompany) + sec("Profit by Category", g.byCategory) + sec("Profit by Party", g.byParty));
  log("Profit sheets printed", ac_psFrom + " to " + ac_psTo);
  saveDB(); // print log persist karein — warna log() sirf memory me rehta hai
}

/* =====================================================================
   7. AREA LEDGER + PAYABLE / RECEIVABLE
   (WS5 owns the Accounts list-view filters; this module owns the
   ledger/report views. No duplication: no account CRUD here.)
   Areas group by canonical key ac_normArea(village) — all spellings of
   one chak collapse to one group; the group label is the most common
   raw spelling in the group. Look-alikes (a173tda, 173atda, bare 173,
   512 vs 512tda) are NEVER auto-merged.
   ===================================================================== */
function ac_partyLastEntry(id, isSupplier, name) {
  let m = 0;
  DB.sales.forEach(s => { if (s.customerId === id) m = Math.max(m, s.ts || 0); });
  DB.payments.forEach(p => { if (p.accountId === id) m = Math.max(m, p.ts || 0); });
  ac_journals().forEach(j => { if (j.fromAccountId === id || j.toAccountId === id) m = Math.max(m, j.ts || 0); });
  if (isSupplier) DB.purchases.forEach(o => { if ((o.supplier || "").toLowerCase() === (name || "").toLowerCase()) m = Math.max(m, o.ts || 0); });
  return m;
}
function ac_areaLedgerData() {
  const rows = [];
  DB.customers.forEach(c => rows.push({ id: c.id, name: c.name, type: "customer", area: (c.village || "").trim() || "— No area —", areaRaw: (c.village || "").trim(), areaKey: ac_normArea(c.village), accType: c.accType || "regular", ledgerType: c.ledgerType || "regular", balance: custBalance(c), last: ac_partyLastEntry(c.id, false) }));
  DB.suppliers.forEach(s => rows.push({ id: s.id, name: s.name, type: "supplier", area: (s.village || "").trim() || "— No area —", areaRaw: (s.village || "").trim(), areaKey: ac_normArea(s.village), accType: "", ledgerType: "", balance: supBalance(s), last: ac_partyLastEntry(s.id, true, s.name) }));
  /* Area dropdown lists canonical groups (most common spelling as the
     label), not every raw spelling. */
  const areaMap = {};
  rows.forEach(r => { (areaMap[r.areaKey] = areaMap[r.areaKey] || []).push(r); });
  const areas = Object.keys(areaMap).map(k => ({ key: k, label: ac_areaLabel(areaMap[k]) })).sort((a, b) => a.label.localeCompare(b.label));
  const q = ac_areaQ.trim().toLowerCase();
  let list = rows.filter(r => {
    if (ac_areaType !== "all" && r.type !== ac_areaType) return false;
    if (ac_areaFilter !== "all" && r.areaKey !== ac_areaFilter) return false;
    if (!ac_areaZero && r.balance === 0) return false;
    if (q && !((r.name + " " + r.area).toLowerCase().includes(q))) return false;
    return true;
  });
  if (ac_areaSort === "amount") list.sort((a, b) => b.balance - a.balance || a.name.localeCompare(b.name));
  else if (ac_areaSort === "last") list.sort((a, b) => (b.last || 0) - (a.last || 0));
  else list.sort((a, b) => a.name.localeCompare(b.name));
  const groups = {};
  list.forEach(r => { (groups[r.areaKey] = groups[r.areaKey] || []).push(r); });
  /* Har area ke alag totals: receivable (customers se lena) aur payable
     (suppliers ko dena) kabhi ek "total" me nahi milaye jate — wo do alag
     cheezein hain. Net = receivable − payable, sirf "Net" label ke saath.
     `total` (sab balances ka sum) sirf sort key ke liye rehta hai. */
  const gList = Object.keys(groups).map(k => {
    const rs = groups[k];
    const recv = rs.filter(r => r.type === "customer").reduce((x, r) => x + Math.max(0, r.balance), 0);
    const pay = rs.filter(r => r.type === "supplier").reduce((x, r) => x + Math.max(0, r.balance), 0);
    /* v1.3.5: Net me advances bhi — customer advance dena hai, supplier
       advance lena hai; pehle dono ignore hote thay. */
    const custAdv = rs.filter(r => r.type === "customer").reduce((x, r) => x + Math.max(0, -r.balance), 0);
    const supAdv = rs.filter(r => r.type === "supplier").reduce((x, r) => x + Math.max(0, -r.balance), 0);
    return { area: ac_areaLabel(rs), key: k, rows: rs, total: rs.reduce((x, r) => x + r.balance, 0), recv: recv, pay: pay, custAdv: custAdv, supAdv: supAdv, net: (recv - custAdv) - (pay - supAdv) };
  }).sort((a, b) => b.total - a.total);
  const recvTotal = list.filter(r => r.type === "customer").reduce((x, r) => x + Math.max(0, r.balance), 0);
  const payTotal = list.filter(r => r.type === "supplier").reduce((x, r) => x + Math.max(0, r.balance), 0);
  const custAdvTotal = list.filter(r => r.type === "customer").reduce((x, r) => x + Math.max(0, -r.balance), 0);
  const supAdvTotal = list.filter(r => r.type === "supplier").reduce((x, r) => x + Math.max(0, -r.balance), 0);
  return { groups: gList, total: list.reduce((x, r) => x + r.balance, 0), recv: recvTotal, pay: payTotal, custAdv: custAdvTotal, supAdv: supAdvTotal, net: (recvTotal - custAdvTotal) - (payTotal - supAdvTotal), count: list.length, areas: areas };
}
function ac_areaSearch(el) { const pos = el.selectionStart; ac_areaQ = el.value; render(); keepSearchFocus("ac-area-search", pos); }
function ac_vAreaLedger() {
  const d = ac_areaLedgerData();
  const recvTotal = ac_sum(DB.customers, c => Math.max(0, custBalance(c)));
  const payTotal = ac_sum(DB.suppliers, s => Math.max(0, supBalance(s)));
  const sections = d.groups.map(g =>
    "<div class=\"card mt\"><div class=\"toolbar\"><b>📍 " + esc(g.area) + "</b><span class=\"small\">" + g.rows.length + " parties</span><span style=\"flex:1\"></span><span class=\"small\">Receivable: <b>" + maskAmt(fmt(g.recv)) + "</b> · Payable: <b>" + maskAmt(fmt(g.pay)) + "</b> · Net: <b>" + maskAmt(fmt(g.net)) + "</b></span></div>" +
    "<table class=\"tbl\"><tr><th>Party</th><th>Type</th><th>Last Entry</th><th class=\"num\">Balance</th></tr>" +
    g.rows.map(r => "<tr><td>" + accLink(r.id, r.name) + "</td><td>" + (r.type === "customer" ? "<span class=\"badge b-blue\">Customer</span>" : "<span class=\"badge b-amber\">Supplier</span>") + "</td><td>" + (r.last ? fmtDateTime(r.last) : "—") + "</td><td class=\"num\"><b style=\"color:" + (r.balance > 0 ? "var(--red)" : r.balance < 0 ? "var(--green)" : "inherit") + "\">" + maskAmt(fmt(r.balance)) + "</b></td></tr>").join("") + "</table></div>").join("");
  return "<div class=\"card mb\"><div class=\"toolbar\"><b>Area Ledger</b>" +
    "<select onchange=\"ac_areaType=this.value;render()\" style=\"width:auto\"><option value=\"all\"" + (ac_areaType === "all" ? " selected" : "") + ">All parties</option><option value=\"customer\"" + (ac_areaType === "customer" ? " selected" : "") + ">Customers</option><option value=\"supplier\"" + (ac_areaType === "supplier" ? " selected" : "") + ">Suppliers</option></select>" +
    "<select onchange=\"ac_areaFilter=this.value;render()\" style=\"width:auto\"><option value=\"all\">All areas</option>" + d.areas.map(a => "<option value=\"" + esc(a.key) + "\"" + (ac_areaFilter === a.key ? " selected" : "") + ">" + esc(a.label) + "</option>").join("") + "</select>" +
    "<select onchange=\"ac_areaSort=this.value;render()\" style=\"width:auto\"><option value=\"amount\"" + (ac_areaSort === "amount" ? " selected" : "") + ">Sort: Amount (high → low)</option><option value=\"last\"" + (ac_areaSort === "last" ? " selected" : "") + ">Sort: Last entry (recent first)</option><option value=\"name\"" + (ac_areaSort === "name" ? " selected" : "") + ">Sort: Name (A → Z)</option></select>" +
    "<label class=\"small\"><input type=\"checkbox\" " + (ac_areaZero ? "checked" : "") + " onchange=\"ac_areaZero=this.checked;render()\"> Zero balances</label>" +
    "<input class=\"grow\" id=\"ac-area-search\" placeholder=\"Party / area search...\" value=\"" + esc(ac_areaQ) + "\" oninput=\"ac_areaSearch(this)\" autocomplete=\"off\">" +
    "<button class=\"btn btn-blue btn-sm\" onclick=\"ac_printAreaLedger()\">🖨 Print</button></div>" +
    "<div class=\"grid3\"><div class=\"stat blue\"><div class=\"lbl\">Receivable (customers)</div><div class=\"val\">" + maskAmt(fmt(recvTotal)) + "</div><div class=\"sub\">customers se lena hai</div></div>" +
    "<div class=\"stat amber\"><div class=\"lbl\">Payable (suppliers)</div><div class=\"val\">" + maskAmt(fmt(payTotal)) + "</div><div class=\"sub\">suppliers ko dena hai</div></div>" +
    "<div class=\"stat\"><div class=\"lbl\">Shown</div><div class=\"val\">" + d.count + " parties</div><div class=\"sub\">filtered Net " + maskAmt(fmt(d.net)) + " (recv " + maskAmt(fmt(d.recv)) + " − pay " + maskAmt(fmt(d.pay)) + ")</div></div></div></div>" +
    (d.groups.length ? sections : "<div class=\"card\"><div class=\"empty\"><div class=\"big\">📍</div>No parties match these filters.</div></div>");
}
function ac_printAreaLedger() {
  const d = ac_areaLedgerData();
  const secs = d.groups.map(g => "<h3>" + esc(g.area) + " — Receivable " + fmt(g.recv) + " · Payable " + fmt(g.pay) + " · Net " + fmt(g.net) + "</h3>" + ac_tblHead([{ t: "Party" }, { t: "Type" }, { t: "Last Entry" }, { t: "Balance", num: true }]) +
    g.rows.map(r => "<tr><td>" + esc(r.name) + "</td><td>" + r.type + "</td><td>" + (r.last ? fmtDateTime(r.last) : "—") + "</td><td style=\"text-align:right\"><b>" + fmt(r.balance) + "</b></td></tr>").join("") + "</table>").join("");
  ac_print("Area Ledger", "AREA LEDGER — " + fmtDate(todayStr()), secs);
  log("Area ledger printed", "");
  saveDB(); // print log persist karein — warna log() sirf memory me rehta hai
}
function ac_payRecvData() {
  let rows = [];
  if (ac_prTab === "recv") DB.customers.forEach(c => { const b = custBalance(c); if (b > 0) rows.push({ id: c.id, name: c.name, type: "customer", area: (c.village || "").trim() || "— No area —", areaRaw: (c.village || "").trim(), areaKey: ac_normArea(c.village), accType: c.accType || "regular", ledgerType: c.ledgerType || "regular", balance: b, last: ac_partyLastEntry(c.id, false) }); });
  if (ac_prTab === "pay") DB.suppliers.forEach(s => { const b = supBalance(s); if (b > 0) rows.push({ id: s.id, name: s.name, type: "supplier", area: (s.village || "").trim() || "— No area —", areaRaw: (s.village || "").trim(), areaKey: ac_normArea(s.village), accType: "", ledgerType: "", balance: b, last: ac_partyLastEntry(s.id, true, s.name) }); });
  if (ac_prTab === "adv") {
    DB.customers.forEach(c => { const b = custBalance(c); if (b < 0) rows.push({ id: c.id, name: c.name, type: "customer", area: (c.village || "").trim() || "— No area —", areaRaw: (c.village || "").trim(), areaKey: ac_normArea(c.village), accType: c.accType || "regular", ledgerType: c.ledgerType || "regular", balance: -b, last: ac_partyLastEntry(c.id, false) }); });
    DB.suppliers.forEach(s => { const b = supBalance(s); if (b < 0) rows.push({ id: s.id, name: s.name, type: "supplier", area: (s.village || "").trim() || "— No area —", areaRaw: (s.village || "").trim(), areaKey: ac_normArea(s.village), accType: "", ledgerType: "", balance: -b, last: ac_partyLastEntry(s.id, true, s.name) }); });
  }
  const q = ac_prQ.trim().toLowerCase();
  rows = rows.filter(r => {
    if (ac_prAccType !== "all" && r.type === "customer" && r.accType !== ac_prAccType) return false;
    if (ac_prLedgerType !== "all" && r.type === "customer" && r.ledgerType !== ac_prLedgerType) return false;
    if (ac_prArea !== "all" && r.areaKey !== ac_prArea) return false;
    if (q && !((r.name + " " + r.area).toLowerCase().includes(q))) return false;
    return true;
  });
  rows.sort((a, b) => b.balance - a.balance);
  /* Canonical area groups for the dropdown (same rule as the area ledger). */
  const areaMap = {};
  DB.customers.concat(DB.suppliers).forEach(x => { const k = ac_normArea(x.village); (areaMap[k] = areaMap[k] || []).push({ areaRaw: (x.village || "").trim() }); });
  const areas = Object.keys(areaMap).map(k => ({ key: k, label: ac_areaLabel(areaMap[k]) })).sort((a, b) => a.label.localeCompare(b.label));
  return { rows: rows, total: ac_sum(rows, r => r.balance), areas: areas };
}
function ac_prSearch(el) { const pos = el.selectionStart; ac_prQ = el.value; render(); keepSearchFocus("ac-pr-search", pos); }
function ac_vPayRecv() {
  const d = ac_payRecvData();
  const title = ac_prTab === "recv" ? "Receivable — customers se lena hai" : ac_prTab === "pay" ? "Payable — suppliers ko dena hai" : "Advances — hamare paas / unke paas advance";
  return "<div class=\"card mb\"><div class=\"toolbar\"><b>Payable / Receivable</b>" +
    "<button class=\"btn btn-sm" + (ac_prTab === "recv" ? " on" : "") + "\" onclick=\"ac_prTab='recv';render()\">Receivable</button>" +
    "<button class=\"btn btn-sm" + (ac_prTab === "pay" ? " on" : "") + "\" onclick=\"ac_prTab='pay';render()\">Payable</button>" +
    "<button class=\"btn btn-sm" + (ac_prTab === "adv" ? " on" : "") + "\" onclick=\"ac_prTab='adv';render()\">Advances</button>" +
    "<span style=\"flex:1\"></span><button class=\"btn btn-blue btn-sm\" onclick=\"ac_printPayRecv()\">🖨 Print</button></div>" +
    "<div class=\"toolbar\">" +
    "<select onchange=\"ac_prAccType=this.value;render()\" style=\"width:auto\"><option value=\"all\"" + (ac_prAccType === "all" ? " selected" : "") + ">All account types</option><option value=\"regular\"" + (ac_prAccType === "regular" ? " selected" : "") + ">Regular</option><option value=\"credit\"" + (ac_prAccType === "credit" ? " selected" : "") + ">Credit</option></select>" +
    "<select onchange=\"ac_prLedgerType=this.value;render()\" style=\"width:auto\"><option value=\"all\"" + (ac_prLedgerType === "all" ? " selected" : "") + ">All ledger types</option><option value=\"regular\"" + (ac_prLedgerType === "regular" ? " selected" : "") + ">Regular ledger</option><option value=\"season\"" + (ac_prLedgerType === "season" ? " selected" : "") + ">Season ledger</option></select>" +
    "<select onchange=\"ac_prArea=this.value;render()\" style=\"width:auto\"><option value=\"all\">All areas</option>" + d.areas.map(a => "<option value=\"" + esc(a.key) + "\"" + (ac_prArea === a.key ? " selected" : "") + ">" + esc(a.label) + "</option>").join("") + "</select>" +
    "<input class=\"grow\" id=\"ac-pr-search\" placeholder=\"Party / area search...\" value=\"" + esc(ac_prQ) + "\" oninput=\"ac_prSearch(this)\" autocomplete=\"off\"></div>" +
    "<div class=\"grid3 mb\"><div class=\"stat\"><div class=\"lbl\">" + title + "</div><div class=\"val\">" + maskAmt(fmt(d.total)) + "</div><div class=\"sub\">" + d.rows.length + " parties</div></div></div>" +
    (d.rows.length ? "<table class=\"tbl\"><tr><th>Party</th><th>Area</th><th>Account Type</th><th>Last Entry</th><th class=\"num\">Balance</th></tr>" +
      d.rows.map(r => "<tr><td>" + accLink(r.id, r.name) + "</td><td>" + esc(r.area) + "</td><td>" + (r.type === "customer" ? esc(r.accType) + " / " + esc(r.ledgerType) : "supplier") + "</td><td>" + (r.last ? fmtDateTime(r.last) : "—") + "</td><td class=\"num\"><b>" + maskAmt(fmt(r.balance)) + "</b></td></tr>").join("") + "</table>"
      : "<div class=\"empty\"><div class=\"big\">📋</div>No balances in this view.</div>") + "</div>";
}
function ac_printPayRecv() {
  const d = ac_payRecvData();
  const title = ac_prTab === "recv" ? "RECEIVABLE" : ac_prTab === "pay" ? "PAYABLE" : "ADVANCES";
  const rows = d.rows.map(r => "<tr><td>" + esc(r.name) + "</td><td>" + esc(r.area) + "</td><td>" + (r.type === "customer" ? esc(r.accType) + " / " + esc(r.ledgerType) : "supplier") + "</td><td style=\"text-align:right\"><b>" + fmt(r.balance) + "</b></td></tr>").join("");
  ac_print(title + " Report", title + " — " + fmtDate(todayStr()) + " — Total " + fmt(d.total),
    ac_tblHead([{ t: "Party" }, { t: "Area" }, { t: "Account Type" }, { t: "Balance", num: true }]) + rows + "</table>");
  log(title + " report printed", "");
  saveDB(); // print log persist karein — warna log() sirf memory me rehta hai
}

/* =====================================================================
   8. ADVANCE PROFIT BREAKDOWN — overall + category + company + product
   ===================================================================== */
function ac_profitAnalysisData(from, to) {
  const pl = ac_plData(from, to);
  const g = ac_profitGroups(from, to);
  return { pl: pl, byCategory: g.byCategory, byCompany: g.byCompany, byProduct: g.byProduct };
}
function ac_paSearch(el) { const pos = el.selectionStart; ac_paQ = el.value; render(); keepSearchFocus("ac-pa-search", pos); }
function ac_vProfitAnalysis() {
  const d = ac_profitAnalysisData(ac_paFrom, ac_paTo);
  const pl = d.pl;
  const margin = pl.salesTotal > 0 ? Math.round(pl.gross / pl.salesTotal * 1000) / 10 : 0;
  const q = ac_paQ.trim().toLowerCase();
  const prods = d.byProduct.filter(r => !q || r.name.toLowerCase().includes(q) || r.company.toLowerCase().includes(q) || r.category.toLowerCase().includes(q));
  const grpTable = (title, rows) => rows.length ? "<div class=\"card mt\"><h3>" + title + "</h3><table class=\"tbl\"><tr><th>" + title.replace("Profit by ", "") + "</th><th class=\"num\">Sales</th><th class=\"num\">COGS</th><th class=\"num\">Profit</th><th class=\"num\">Margin</th><th class=\"num\">Share of Profit</th></tr>" +
    rows.map(r => "<tr><td>" + esc(r.key) + "</td><td class=\"num\">" + maskAmt(fmt(r.sales)) + "</td><td class=\"num\">" + maskAmt(fmt(r.cogs)) + "</td><td class=\"num\"><b>" + maskAmt(fmt(r.profit)) + "</b></td><td class=\"num\">" + r.margin + "%</td><td class=\"num\">" + (pl.gross !== 0 ? Math.round(r.profit / pl.gross * 1000) / 10 : 0) + "%</td></tr>").join("") + "</table></div>" : "";
  return "<div class=\"card mb\"><div class=\"toolbar\"><b>Advance Profit Analysis</b>" +
    "<span class=\"date-wrap\"><span class=\"small\">From</span><input type=\"date\" value=\"" + ac_paFrom + "\" onchange=\"ac_paFrom=this.value;render()\" style=\"width:auto\"></span>" +
    "<span class=\"date-wrap\"><span class=\"small\">To</span><input type=\"date\" value=\"" + ac_paTo + "\" onchange=\"ac_paTo=this.value;render()\" style=\"width:auto\"></span>" +
    "<span style=\"flex:1\"></span><button class=\"btn btn-blue btn-sm\" onclick=\"ac_printProfitAnalysis()\">🖨 Print</button></div>" +
    "<div class=\"grid4 mb\">" +
    "<div class=\"stat\"><div class=\"lbl\">Sales</div><div class=\"val\">" + maskAmt(fmt(pl.salesTotal)) + "</div><div class=\"sub\">" + pl.bills + " invoices</div></div>" +
    "<div class=\"stat\"><div class=\"lbl\">COGS</div><div class=\"val\">" + maskAmt(fmt(pl.cogs)) + "</div><div class=\"sub\">cost of goods sold</div></div>" +
    "<div class=\"stat green\"><div class=\"lbl\">Gross Profit</div><div class=\"val\">" + maskAmt(fmt(pl.gross)) + "</div><div class=\"sub\">margin " + margin + "%</div></div>" +
    "<div class=\"stat " + (pl.net >= 0 ? "green" : "red") + "\"><div class=\"lbl\">Net Profit</div><div class=\"val\">" + maskAmt(fmt(pl.net)) + "</div><div class=\"sub\">after shop expenses " + maskAmt(fmt(pl.shopExp)) + "</div></div></div>" +
    "<div class=\"toolbar\"><input class=\"grow\" id=\"ac-pa-search\" placeholder=\"Product / company / category search...\" value=\"" + esc(ac_paQ) + "\" oninput=\"ac_paSearch(this)\" autocomplete=\"off\"></div>" +
    (prods.length ? "<table class=\"tbl\"><tr><th>Product</th><th>Company</th><th>Category</th><th class=\"num\">Qty</th><th class=\"num\">Sales</th><th class=\"num\">Profit</th><th class=\"num\">Margin</th></tr>" +
      prods.map(r => "<tr><td>" + esc(r.name) + "</td><td>" + esc(r.company) + "</td><td>" + esc(r.category) + "</td><td class=\"num\">" + fmtNum(r.qty) + " " + esc(r.unit) + "</td><td class=\"num\">" + maskAmt(fmt(r.sales)) + "</td><td class=\"num\"><b>" + maskAmt(fmt(r.profit)) + "</b></td><td class=\"num\">" + r.margin + "%</td></tr>").join("") + "</table>"
      : "<div class=\"empty\"><div class=\"big\">📈</div>No product profit in this period.</div>") + "</div>" +
    grpTable("Profit by Category", d.byCategory) +
    grpTable("Profit by Company", d.byCompany);
}
function ac_printProfitAnalysis() {
  const d = ac_profitAnalysisData(ac_paFrom, ac_paTo);
  const pl = d.pl;
  const sec = (title, rows, keyFn) => "<h3>" + title + "</h3>" + ac_tblHead([{ t: title.replace("Profit by ", "") }, { t: "Sales", num: true }, { t: "Profit", num: true }, { t: "Margin", num: true }]) +
    rows.map(r => "<tr><td>" + esc(keyFn(r)) + "</td><td style=\"text-align:right\">" + fmt(r.sales) + "</td><td style=\"text-align:right\"><b>" + fmt(r.profit) + "</b></td><td style=\"text-align:right\">" + r.margin + "%</td></tr>").join("") + "</table>";
  ac_print("Profit Analysis", "ADVANCE PROFIT ANALYSIS — " + fmtDate(ac_paFrom) + " to " + fmtDate(ac_paTo),
    "<p>Sales: <b>" + fmt(pl.salesTotal) + "</b> &nbsp; COGS: <b>" + fmt(pl.cogs) + "</b> &nbsp; Gross Profit: <b>" + fmt(pl.gross) + "</b> &nbsp; Net Profit: <b>" + fmt(pl.net) + "</b></p>" +
    sec("Profit by Category", d.byCategory, r => r.key) + sec("Profit by Company", d.byCompany, r => r.key) + sec("Profit by Product", d.byProduct, r => r.name));
  log("Profit analysis printed", ac_paFrom + " to " + ac_paTo);
  saveDB(); // print log persist karein — warna log() sirf memory me rehta hai
}

/* =====================================================================
   HUB VIEW — registered as view id "accounting" (see INTEGRATION.md)
   ===================================================================== */
function ac_setTab(t) { ac_tab = t; render(); }
function ac_vAccounting() {
  const a = ac_chequeAlerts();
  const badge = a.overdue.length ? " <span class=\"badge b-red\">" + a.overdue.length + " cheques overdue</span>" : (a.dueSoon.length ? " <span class=\"badge b-amber\">" + a.dueSoon.length + " cheques due soon</span>" : "");
  let h = "<div class=\"card mb\"><div class=\"toolbar\" style=\"margin-bottom:10px\"><b>Accounting &amp; Reports</b>" + badge + "</div><div class=\"toolbar\" style=\"margin-bottom:0\">" +
    ac_TABS.map(t => "<button class=\"btn btn-sm" + (ac_tab === t.id ? " on" : "") + "\" onclick=\"ac_setTab('" + t.id + "')\">" + t.label + "</button>").join("") + "</div></div>";
  if (ac_tab === "cheques") h += ac_vCheques();
  else if (ac_tab === "journals") h += ac_vJournals();
  else if (ac_tab === "cashbook") h += ac_vCashBook();
  else if (ac_tab === "daybook") h += ac_vDayBook();
  else if (ac_tab === "trial") h += ac_vTrialBalance();
  else if (ac_tab === "balancesheet") h += ac_vBalanceSheet();
  else if (ac_tab === "pl") h += ac_vPL();
  else if (ac_tab === "profitsheet") h += ac_vProfitSheet();
  else if (ac_tab === "arealedger") h += ac_vAreaLedger();
  else if (ac_tab === "payrecv") h += ac_vPayRecv();
  else if (ac_tab === "profitanalysis") h += ac_vProfitAnalysis();
  return h;
}
