/* ================= WS4 — Sales & Counter module (ctr_) =================
   Inlined into pos-base.html by the integrator (end of main <script>,
   before the boot section). Shares the global scope: DB, saveDB(),
   render(), toast(), go(), openModal(), closeModal(), esc(), fmt(),
   fmtNum(), fmtDate(), todayStr(), uid(), log(), isAdmin(), session,
   prodById(), custById(), supById(), custBalance(), supBalance(),
   doPrint(), receiptHeader(), waOpen(), maskAmt().

   Features (all compete with Dynamic One gaps — see counter.INTEGRATION.md):
     1. Entries marking system (sales/payments/purchases/temp-ledger)
     2. Rechecking view (verify today's work; unverified carries over)
     3. Payment promise alert list + dashboard alert card
     4. Last rate per party (sale-form price dblclick)
     5. Ledger note on any khata entry
     6. Last ledger date / last tally date per party
     7. Credit-limit warning at the counter
     8. Bulk account edit
     9. Urdu bill print (settings.billLang 'en' | 'ur')

   Rules honoured: every record edit bumps ts (sync merge); deletes still
   go through recordDelete(); no new DB collections — only fields on
   existing records (see INTEGRATION.md). All new globals prefixed ctr_.
   Bridge functions (build.py-injected: waRecoveryText, viewSaleModal,
   gGo, vRecovery) are called only behind typeof guards, so this module
   also works in the plain pos-base.html file without the desktop bridge.
   ======================================================================= */

/* ---------------- shared helpers ---------------- */
var ctr_bulkSel = {};          // bulk-edit selection: {customerId: true}
var ctr_recheckQ = "";         // recheck view search text
var ctr_recheckAll = false;    // recheck: also show unverified older than 30 days
var ctr_promiseQ = "";         // promises view search text
var ctr_creditApproval = null; // {key, at} — one-shot admin override for credit limit
var ctr_creditPendingPrint = false;

/* M-G5 (v1.3.1): counter audit-field writes are gated. ctr_gate() is the
   single choke point — real session + active licence (billing) + the
   permission the surrounding view uses ("books": rechecking, promises,
   khata tally/notes/marks are all books/ledger work). Every mutating
   ctr_* function below calls it first, then usr_lockCheck() on its target
   record. Returns true only when the action may proceed. */
function ctr_sessionOk(){
  return !!(typeof session !== "undefined" && session);
}
function ctr_gate(){
  if(!ctr_sessionOk()){ toast("Pehle login karein.", "err"); return false; }
  if(typeof License !== "undefined" && !License.requireBilling()) return false;
  if(typeof usr_require === "function" && !usr_require("books")) return false;
  return true;
}
function ctr_who(){
  try{
    if(typeof session !== "undefined" && session) return (session.name||"") + " (" + (session.role||"") + ")";
  }catch(e){}
  /* v1.3.1 (M-G5): NO "system" fallback — an audit field must name a real
     logged-in user. Callers gate on ctr_sessionOk()/ctr_gate() first, so a
     blank here means the action was already refused. */
  return "";
}
function ctr_q(id){ return String(id==null?"":id).replace(/'/g, ""); }
function ctr_col(kind){
  if(kind==="sale") return DB.sales;
  if(kind==="payment") return DB.payments;
  if(kind==="purchase") return DB.purchases;
  if(kind==="temp") return DB.tempLedger;
  if(kind==="customer") return DB.customers;
  if(kind==="supplier") return DB.suppliers;
  return null;
}
function ctr_findRec(kind, id){
  const col = ctr_col(kind); if(!col || !id) return null;
  return col.find(r=>String(r.id)===String(id)) || null;
}
function ctr_kindLabel(kind){
  return kind==="sale" ? "Sale" : kind==="payment" ? "Payment" :
         kind==="purchase" ? "Purchase" : kind==="temp" ? "Temp entry" :
         kind==="customer" ? "Customer" : kind==="supplier" ? "Supplier" : "Entry";
}
function ctr_touch(rec){ if(rec) rec.ts = Date.now(); }

/* Self-injected stylesheet (module works standalone; the integrator may
   move this CSS into the static stylesheet — see INTEGRATION.md §7). */
function ctr_injectCss(){
  try{
    if(typeof document === "undefined" || !document.head) return;
    if(document.getElementById("ctr-css")) return;
    const st = document.createElement("style");
    st.id = "ctr-css";
    st.textContent =
      "tr.ctr-marked>td{border-left:3px solid #c0392b !important;background:#fdf0ef !important}" +
      "tr.ctr-marked>td:first-child{box-shadow:inset 3px 0 0 #c0392b}" +
      ".ctr-mark-badge{display:inline-block;margin-left:6px;padding:1px 7px;border-radius:10px;background:#c0392b;color:#fff;font-size:11px;font-weight:700;white-space:nowrap}" +
      ".ctr-note{color:#7a5b00;font-size:12px;margin-top:2px}" +
      ".ctr-note b{color:#7a5b00}" +
      ".ctr-bar{height:10px;border-radius:6px;background:#e6ece6;overflow:hidden}" +
      ".ctr-bar>i{display:block;height:100%;border-radius:6px}" +
      ".ctr-prog{height:12px;border-radius:7px;background:#e6ece6;overflow:hidden}" +
      ".ctr-prog>i{display:block;height:100%;background:#15803D;border-radius:7px;transition:width .3s}" +
      ".ctr-alert{border:2px solid #c0392b !important;background:#fdf0ef !important}" +
      ".ctr-alert-amber{border:2px solid #d97706 !important;background:#fff8ec !important}" +
      ".urdu-bill{font-family:'Noto Nastaliq Urdu','Noto Naskh Arabic','Jameel Noori Nastaleeq',serif}" +
      ".urdu-bill .u-num{font-family:'Noto Naskh Arabic',sans-serif}" +
      "@media print{.urdu-bill{font-family:'Noto Nastaliq Urdu','Noto Naskh Arabic',serif}}" +
      ".ctr-rtl{direction:rtl;text-align:right}";
    document.head.appendChild(st);
  }catch(e){}
}

/* ---------------- 1. Entries marking system ----------------
   Fields on sale / payment / purchase / tempLedger records:
   marked (bool), markedReason (string), markedAt (ms), markedBy (string).
   Marked rows render highlighted (red left border + badge) in every list
   the integrator wires (vSales, vPayments, vPurchases, vTempLedger,
   khata ledgers, viewSaleModal) — see INTEGRATION.md §4. */
function ctr_setMark(kind, id, reason){
  if(!ctr_gate()) return false;
  const r = ctr_findRec(kind, id); if(!r) return false;
  if(typeof usr_lockCheck === "function" && !usr_lockCheck(r, ctr_kindLabel(kind))) return false;
  r.marked = true; r.markedReason = String(reason||"").trim();
  r.markedAt = Date.now(); r.markedBy = ctr_who(); ctr_touch(r);
  log("Entry marked", ctr_kindLabel(kind) + " " + (r.no||r.date||id) + (r.markedReason ? " — " + r.markedReason : ""));
  saveDB(); return true;
}
function ctr_clearMark(kind, id){
  if(!ctr_gate()) return false;
  const r = ctr_findRec(kind, id); if(!r) return false;
  if(typeof usr_lockCheck === "function" && !usr_lockCheck(r, ctr_kindLabel(kind))) return false;
  r.marked = false; r.markedReason = ""; r.markedAt = 0; r.markedBy = ""; ctr_touch(r);
  log("Entry unmarked", ctr_kindLabel(kind) + " " + (r.no||r.date||id));
  saveDB(); return true;
}
function ctr_toggleMark(kind, id){
  const r = ctr_findRec(kind, id); if(!r){ toast("Entry nahi mili.", "err"); return; }
  if(r.marked){ if(ctr_clearMark(kind, id)){ render(); toast("Mark hata diya.", "ok"); } return; }
  ctr_markModal(kind, id);
}
function ctr_markModal(kind, id){
  const r = ctr_findRec(kind, id); if(!r) return;
  openModal("🚩 Entry mark karein — " + ctr_kindLabel(kind),
    '<p class="mb small">Marked entry har list mein <b>red highlight</b> ke saath nazar aayegi, taake baad mein aasani se mil jaye.</p>' +
    '<div><label>Reason (optional)</label><input id="ctr-mark-reason" placeholder="e.g. Rate check karna hai / customer se baat baqi hai" autocomplete="off"></div>',
    '<button class="btn btn-ghost" onclick="closeModal()">Cancel</button>' +
    '<button class="btn btn-red" onclick="ctr_doMark(\'' + kind + '\',\'' + ctr_q(id) + '\')">🚩 Mark Entry</button>');
  const inp = document.getElementById("ctr-mark-reason"); if(inp) inp.focus();
}
function ctr_doMark(kind, id){
  const el = document.getElementById("ctr-mark-reason");
  if(!ctr_setMark(kind, id, el ? el.value : "")) return; // gated: modal stays open, gate already toasted
  closeModal(); render(); toast("Entry mark ho gayi.", "ok");
}
/* Row attribute for list templates: <tr'+ctr_markRowAttr(rec)+'> */
function ctr_markRowAttr(rec){ return rec && rec.marked ? ' class="ctr-marked"' : ""; }
function ctr_markBadge(rec){
  if(!rec || !rec.marked) return "";
  const tip = rec.markedReason ? esc(rec.markedReason) : "Marked";
  return '<span class="ctr-mark-badge" title="' + tip + '">🚩 Marked</span>';
}
function ctr_markBtn(kind, id){
  const r = ctr_findRec(kind, id);
  if(r && r.marked) return '<button class="btn btn-red btn-sm" onclick="ctr_toggleMark(\'' + kind + '\',\'' + ctr_q(id) + '\')" title="' + esc(r.markedReason||"Marked") + '">🚩 Marked</button>';
  return '<button class="btn btn-ghost btn-sm" onclick="ctr_toggleMark(\'' + kind + '\',\'' + ctr_q(id) + '\')" title="Entry mark karein">🚩 Mark</button>';
}
function ctr_markedCount(){
  let n = 0;
  ["sale","payment","purchase","temp"].forEach(k=>{ (ctr_col(k)||[]).forEach(r=>{ if(r.marked) n++; }); });
  return n;
}

/* ---------------- 5. Ledger note ----------------
   Fields on sale / payment / purchase / tempLedger records:
   note (string), noteAt (ms), noteBy (string). Shown under the entry in
   khata ledgers and list views (integrator wires ctr_noteLine). */
function ctr_setNote(kind, id, text){
  if(!ctr_gate()) return false;
  const r = ctr_findRec(kind, id); if(!r) return false;
  if(typeof usr_lockCheck === "function" && !usr_lockCheck(r, ctr_kindLabel(kind))) return false;
  r.note = String(text||"").trim();
  r.noteAt = r.note ? Date.now() : 0; r.noteBy = r.note ? ctr_who() : "";
  ctr_touch(r);
  if(r.note) log("Ledger note likha", ctr_kindLabel(kind) + " " + (r.no||r.date||id));
  saveDB(); return true;
}
function ctr_noteModal(kind, id){
  const r = ctr_findRec(kind, id); if(!r) return;
  openModal("📝 Ledger note — " + ctr_kindLabel(kind) + " " + esc(r.no||r.date||""),
    '<p class="mb small">Ye note khata (ledger) mein is entry ke neeche nazar aayega.</p>' +
    '<div><label>Note</label><textarea id="ctr-note-text" rows="3" placeholder="e.g. Is bill mein rate ka farq tha — customer se tay hua rate Rs 1,450 tha.">' + esc(r.note||"") + '</textarea></div>' +
    (r.noteAt ? '<p class="small muted mt">Last note: ' + fmtDateTime(r.noteAt) + (r.noteBy ? " • " + esc(r.noteBy) : "") + '</p>' : ""),
    '<button class="btn btn-ghost" onclick="closeModal()">Cancel</button>' +
    (r.note ? '<button class="btn btn-red" onclick="ctr_doNoteClear(\'' + kind + '\',\'' + ctr_q(id) + '\')">Note delete karein</button>' : "") +
    '<button class="btn btn-green" onclick="ctr_doNote(\'' + kind + '\',\'' + ctr_q(id) + '\')">Save Note</button>');
}
function ctr_doNote(kind, id){
  const el = document.getElementById("ctr-note-text");
  if(!ctr_setNote(kind, id, el ? el.value : "")) return;
  closeModal(); render(); toast("Note save ho gaya.", "ok");
}
function ctr_doNoteClear(kind, id){
  if(!ctr_setNote(kind, id, "")) return;
  closeModal(); render(); toast("Note delete ho gaya.", "ok");
}
function ctr_noteLine(rec){
  if(!rec || !rec.note) return "";
  return '<div class="small ctr-note">📝 ' + esc(rec.note) + '</div>';
}
function ctr_noteBtn(kind, id){
  const r = ctr_findRec(kind, id);
  return '<button class="btn btn-ghost btn-sm" onclick="ctr_noteModal(\'' + kind + '\',\'' + ctr_q(id) + '\')" title="Ledger note likhein">' + (r && r.note ? "📝 Note ✓" : "📝 Note") + '</button>';
}

/* ---------------- 3. Payment promise alert list ----------------
   Uses the existing customer.promiseDate + custBalance(). A promise only
   counts while the customer still owes money (balance > 0). */
function ctr_promises(){
  const t = todayStr();
  const d7 = new Date(); d7.setDate(d7.getDate() + 7);
  const t7 = todayStr(d7);
  const out = { overdue: [], today: [], week: [], all: [], totalAmt: 0 };
  DB.customers.forEach(c=>{
    if(!c.promiseDate) return;
    const bal = custBalance(c); if(bal <= 0) return;
    const days = Math.round((new Date(t + "T00:00:00") - new Date(c.promiseDate + "T00:00:00")) / 86400000);
    const row = { c: c, bal: bal, days: days };
    if(c.promiseDate < t) out.overdue.push(row);
    else if(c.promiseDate === t) out.today.push(row);
    else if(c.promiseDate <= t7) out.week.push(row);
    else return;
    out.all.push(row); out.totalAmt += bal;
  });
  out.overdue.sort((a,b)=>b.days - a.days);
  out.today.sort((a,b)=>b.bal - a.bal);
  out.week.sort((a,b)=>(a.c.promiseDate||"").localeCompare(b.c.promiseDate||""));
  out.all.sort((a,b)=>(a.c.promiseDate||"").localeCompare(b.c.promiseDate||"") || b.bal - a.bal);
  return out;
}
/* Urdu reminder text — same pattern as build.py's waRecoveryText, but with
   the promise date included. Uses waRecoveryText when the bridge provides
   it (desktop build) so the wording stays identical there. */
function ctr_promiseWaText(name, amt, promiseDate){
  let t = "السلام علیکم " + name + " صاحب!\n";
  t += "گزارش ہے کہ آپ کے ذمہ رقم " + fmtNum(Math.round(amt)) + " روپے واجب الادا ہے";
  if(promiseDate) t += "، جس کی ادائیگی کی تاریخ " + fmtDate(promiseDate) + " تھی";
  t += "۔\nبراہ کرم جلد از جلد ادائیگی فرما دیں۔ شکریہ!";
  return t;
}
function ctr_waPromise(cid){
  const c = custById(cid); if(!c){ toast("Customer nahi mila.", "err"); return; }
  const bal = custBalance(c);
  if(!c.phone){ toast("Is customer ka mobile number nahi hai.", "err"); return; }
  const text = (typeof waRecoveryText === "function")
    ? waRecoveryText(c.name, bal)
    : ctr_promiseWaText(c.name, bal, c.promiseDate);
  waOpen(c.phone, text);
}
function ctr_promiseSearch(el){
  const pos = el.selectionStart; ctr_promiseQ = el.value; render();
  keepSearchFocus("ctr-promise-search", pos);
}
function ctr_promiseRow(r, badge){
  const c = r.c;
  const waBtn = c.phone
    ? '<button class="btn btn-green btn-sm" onclick="ctr_waPromise(\'' + ctr_q(c.id) + '\')">WhatsApp</button>'
    : '<button class="btn btn-sm" disabled title="Mobile number nahi hai">WhatsApp</button>';
  const acked = c.promiseAckFor === c.promiseDate && !!c.promiseAckAt;
  return '<tr><td><b>' + esc(c.name || "") + '</b>' + (c.village ? '<div class="small">' + esc(c.village) + '</div>' : "") + '</td>' +
    '<td>' + esc(c.phone || "—") + '</td>' +
    '<td>' + fmtDate(c.promiseDate) + '<div class="small">' + badge + '</div></td>' +
    '<td class="num"><b>' + maskAmt(fmt(r.bal)) + '</b></td>' +
    '<td style="white-space:nowrap">' + waBtn +
    ' <button class="btn btn-blue btn-sm" onclick="go(\'accounts\',\'' + ctr_q(c.id) + '\')">Ledger</button>' +
    ' <button class="btn btn-ghost btn-sm" onclick="openPayment(\'in\',\'' + ctr_q(c.id) + '\')">Payment In</button>' +
    (acked ? ' <span class="badge b-green">✓ Follow-up done</span>'
           : ' <button class="btn btn-amber btn-sm" onclick="ctr_ackPromise(\'' + ctr_q(c.id) + '\')">✓ Follow-up done</button>') +
    '</td></tr>';
}
function ctr_vPromises(){
  const p = ctr_promises();
  const q = ctr_promiseQ.trim().toLowerCase();
  const filt = list => list.filter(r => !q || ((r.c.name || "") + " " + (r.c.phone || "") + " " + (r.c.village || "")).toLowerCase().includes(q));
  const ov = filt(p.overdue), td = filt(p.today), wk = filt(p.week);
  const section = (title, list, badge) => {
    if(!list.length) return "";
    return '<h3 class="mt">' + title + ' (' + list.length + ')</h3>' +
      '<table class="tbl"><tr><th>Customer</th><th>Mobile</th><th>Wada (Promise Date)</th><th class="num">Baqaya</th><th></th></tr>' +
      list.map(r => ctr_promiseRow(r, badge(r))).join("") + '</table>';
  };
  const dueNow = p.overdue.length + p.today.length;
  return '<div class="grid3 mb">' +
    '<div class="stat red"><div class="lbl">Overdue Waday</div><div class="val">' + p.overdue.length + '</div><div class="sub">' + maskAmt(fmt(p.overdue.reduce((a,r)=>a+r.bal,0))) + ' baqaya</div></div>' +
    '<div class="stat amber"><div class="lbl">Aaj Due</div><div class="val">' + p.today.length + '</div><div class="sub">' + maskAmt(fmt(p.today.reduce((a,r)=>a+r.bal,0))) + ' baqaya</div></div>' +
    '<div class="stat"><div class="lbl">Agle 7 Din Mein Due</div><div class="val">' + p.week.length + '</div><div class="sub">' + maskAmt(fmt(p.week.reduce((a,r)=>a+r.bal,0))) + ' baqaya</div></div>' +
  '</div>' +
  '<div class="card"><div class="toolbar"><h3 style="margin:0">⏰ Payment Promises (Waday)</h3>' +
    '<input class="grow" id="ctr-promise-search" placeholder="Customer / phone / village search..." value="' + esc(ctr_promiseQ) + '" oninput="ctr_promiseSearch(this)" autocomplete="off"></div>' +
    (dueNow === 0 && p.week.length === 0
      ? '<div class="empty"><div class="big">🎉</div>Koi wada due nahi — sab clear hai!<p class="small muted">Wada date customer ke account mein "Promise Date" se set hoti hai (Accounts → Edit).</p></div>'
      : section("🔴 Overdue — tareekh guzar gayi", ov, r => '<span class="badge b-red">' + r.days + ' din overdue</span>') +
        section("🟡 Aaj due", td, () => '<span class="badge b-amber">aaj</span>') +
        section("🟢 Agle 7 din mein due", wk, r => '<span class="badge b-green">' + (-r.days) + ' din baad</span>')) +
  '</div>';
}
/* Dashboard hook: prominent alert card when promises are due today or
   overdue. The integrator calls this at the top of vDashboard()
   (INTEGRATION.md §4.9). Returns "" when nothing is due. */
function ctr_promiseAlertCard(){
  const p = ctr_promises();
  const due = p.overdue.concat(p.today);
  if(!due.length) return "";
  const amt = due.reduce((a,r)=>a+r.bal,0);
  const cls = p.overdue.length ? "ctr-alert" : "ctr-alert-amber";
  const names = due.slice(0, 3).map(r => esc(r.c.name) + " (" + maskAmt(fmt(r.bal)) + ")").join(" • ");
  return '<div class="card mb ' + cls + '" id="ctr-promise-alert">' +
    '<div style="display:flex;gap:10px;align-items:center;flex-wrap:wrap">' +
    '<div style="font-size:26px">⏰</div>' +
    '<div style="flex:1;min-width:220px"><b style="font-size:16px">Payment ' + (p.overdue.length ? "wada overdue" : "wada aaj due") + ' hai!</b>' +
    '<div class="small">' + due.length + ' customer' + (due.length > 1 ? "s" : "") + ' — kul ' + maskAmt(fmt(amt)) + ' baqaya' +
    (p.overdue.length ? ' • <b style="color:#c0392b">' + p.overdue.length + ' overdue</b>' : "") +
    (p.today.length ? ' • ' + p.today.length + ' aaj due' : "") + '</div>' +
    '<div class="small muted">' + names + (due.length > 3 ? " +" + (due.length - 3) + " aur" : "") + '</div></div>' +
    '<button class="btn btn-red" onclick="go(\'promises\')">Waday dekhein →</button>' +
    '</div></div>';
}
/* Promise follow-up done — ack is tied to the promise date, so a NEW
   promise date re-opens the follow-up automatically. */
function ctr_ackPromise(cid){
  if(!ctr_gate()) return;
  const c = custById(cid); if(!c) return;
  if(typeof usr_lockCheck === "function" && !usr_lockCheck(c, "account")) return;
  c.promiseAckAt = Date.now(); c.promiseAckFor = c.promiseDate || ""; c.promiseAckBy = ctr_who();
  ctr_touch(c); log("Promise follow-up done", c.name + " — " + fmt(custBalance(c)));
  saveDB(); render(); toast("Follow-up done mark kar diya.", "ok");
}

/* ---------------- 2. Rechecking view ----------------
   Verifiable fields on sale / payment / purchase / tempLedger records:
   checked (bool), checkedBy (string), checkedAt (ms).
   Promise rows verify via customer.promiseAck* (see ctr_ackPromise);
   expiry rows verify via batch.expAckAt / expAckBy (product ts bumped).
   List = today's records + unverified records from previous days
   (last 30 days by default; "Sab dikhayein" shows all older ones). */
function ctr_recheckItems(){
  const t = todayStr();
  const d30 = new Date(); d30.setDate(d30.getDate() - 30);
  const t30 = todayStr(d30);
  const items = [];
  const pushRec = (kind, r, label, sub, amt) => {
    const isToday = r.date === t;
    const old = !isToday && (!r.date || r.date >= t30 || ctr_recheckAll);
    if(!isToday && !old) return;
    if(!isToday && r.checked) return; // verified purani entries list se nikal jati hain
    items.push({ kind: kind, id: r.id, date: r.date || "", label: label, sub: sub || "",
      amt: amt, checked: !!r.checked, checkedBy: r.checkedBy || "", checkedAt: r.checkedAt || 0 });
  };
  DB.sales.forEach(s => pushRec("sale", s, "Sale " + s.no, s.customerName || "", Number(s.total) || 0));
  DB.purchases.forEach(o => pushRec("purchase", o, "Purchase — " + (o.supplier || "—"),
    (o.items || []).length + " items • " + (o.status || ""), Number(o.total) || 0));
  DB.payments.forEach(p => pushRec("payment", p, (p.type === "in" ? "Payment In " : "Payment Out ") + (p.no || ""),
    (p.accountName || "") + (p.purpose ? " • " + p.purpose : ""), Number(p.amount) || 0));
  DB.tempLedger.forEach(e => pushRec("temp", e, "Temp Ledger (" + (e.type === "in" ? "In" : "Out") + ")",
    e.desc || "", Number(e.amount) || 0));
  // Promises due today / overdue (not yet followed up)
  const pr = ctr_promises();
  pr.overdue.concat(pr.today).forEach(r => {
    if(r.c.promiseAckFor === r.c.promiseDate && r.c.promiseAckAt) return;
    items.push({ kind: "promise", id: r.c.id, date: r.c.promiseDate || "", label: "Wada due — " + r.c.name,
      sub: "Promise date " + fmtDate(r.c.promiseDate) + (r.days > 0 ? " • " + r.days + " din overdue" : " • aaj due"),
      amt: r.bal, checked: false, checkedBy: "", checkedAt: 0 });
  });
  // Expiring batches (30 din) — verify = acknowledge
  DB.products.forEach(p => {
    (p.batches || []).forEach(b => {
      if(!b || !b.expiry || (Number(b.qty) || 0) <= 0) return;
      if(b.expAckAt) return;
      const days = Math.round((new Date(String(b.expiry).slice(0, 10) + "T00:00:00") - new Date(t + "T00:00:00")) / 86400000);
      if(isNaN(days) || days > 30) return;
      items.push({ kind: "expiry", id: p.id + "|" + b.id, date: String(b.expiry).slice(0, 10),
        label: (days < 0 ? "EXPIRED — " : "Expiry qareeb — ") + p.name,
        sub: "Batch " + (b.batchNo || "—") + " • stock " + fmtNum(b.qty) + " " + (p.unit || "") + " • " + (days < 0 ? (-days) + " din pehle expire" : days + " din baqi"),
        amt: 0, checked: false, checkedBy: "", checkedAt: 0 });
    });
  });
  items.sort((a,b) => (b.date || "").localeCompare(a.date || "") || (a.checked === b.checked ? 0 : a.checked ? 1 : -1));
  return items;
}
function ctr_verify(kind, id){
  if(kind === "promise"){ ctr_ackPromise(id); return; }
  if(kind === "expiry"){ ctr_ackExpiry(id); return; }
  if(!ctr_gate()) return;
  const r = ctr_findRec(kind, id); if(!r){ toast("Entry nahi mili.", "err"); return; }
  if(typeof usr_lockCheck === "function" && !usr_lockCheck(r, ctr_kindLabel(kind))) return;
  if(r.checked){
    r.checked = false; r.checkedBy = ""; r.checkedAt = 0;
    log("Recheck undo", ctr_kindLabel(kind) + " " + (r.no || r.date || id));
  } else {
    r.checked = true; r.checkedBy = ctr_who(); r.checkedAt = Date.now();
    log("Entry verified (rechecking)", ctr_kindLabel(kind) + " " + (r.no || r.date || id));
  }
  ctr_touch(r); saveDB(); render();
}
function ctr_ackExpiry(key){
  if(!ctr_gate()) return;
  const parts = String(key || "").split("|"); if(parts.length < 2) return;
  const p = prodById(parts[0]); if(!p) return;
  if(typeof usr_lockCheck === "function" && !usr_lockCheck(p, "product")) return;
  const b = (p.batches || []).find(x => String(x.id) === String(parts[1])); if(!b) return;
  b.expAckAt = Date.now(); b.expAckBy = ctr_who();
  ctr_touch(p); log("Expiry acknowledged", p.name + " — batch " + (b.batchNo || ""));
  saveDB(); render(); toast("Expiry acknowledge kar di.", "ok");
}
function ctr_verifyAll(){
  if(!ctr_gate()) return;
  const items = ctr_recheckItems().filter(it => !it.checked);
  if(!items.length){ toast("Verify karne ke liye kuch baqi nahi.", ""); return; }
  if(!confirm(items.length + " entries ek saath verify kar dein?")) return;
  let skipped = 0; // locked records are skipped, never force-verified
  const lockOk = (rec, what) => {
    // Silent check (usr_isLocked) so a bulk run with several locked records
    // does not spam one toast per record — the summary toast reports the count.
    if(typeof usr_isLocked === "function"){ if(!usr_isLocked(rec)) return true; skipped++; return false; }
    if(typeof usr_lockCheck === "function" && !usr_lockCheck(rec, what)){ skipped++; return false; }
    return true;
  };
  items.forEach(it => {
    if(it.kind === "promise"){ const c = custById(it.id); if(c && lockOk(c, "account")){ c.promiseAckAt = Date.now(); c.promiseAckFor = c.promiseDate || ""; c.promiseAckBy = ctr_who(); ctr_touch(c); } }
    else if(it.kind === "expiry"){ const parts = String(it.id).split("|"); const p = prodById(parts[0]); const b = p && (p.batches || []).find(x => String(x.id) === String(parts[1])); if(b && lockOk(p, "product")){ b.expAckAt = Date.now(); b.expAckBy = ctr_who(); ctr_touch(p); } }
    else { const r = ctr_findRec(it.kind, it.id); if(r && lockOk(r, ctr_kindLabel(it.kind))){ r.checked = true; r.checkedBy = ctr_who(); r.checkedAt = Date.now(); ctr_touch(r); } }
  });
  log("Rechecking: sab verify", items.length + " entries" + (skipped ? " (" + skipped + " locked — skip ki gayin)" : ""));
  saveDB(); render(); toast(items.length + " entries verify ho gayin." + (skipped ? " " + skipped + " locked entries skip ki gayin." : ""), "ok");
}
function ctr_openRecheck(kind, id){
  try{
    if(kind === "sale"){ if(typeof viewSaleModal === "function") viewSaleModal(id); else go("sales"); }
    else if(kind === "payment"){ if(typeof gGo === "function") gGo("payment", id); else go("payments"); }
    else if(kind === "purchase"){ if(typeof viewPurchase === "function") viewPurchase(id); else go("purchases"); }
    else if(kind === "temp"){ if(typeof openTempEntry === "function") openTempEntry(id); else go("templedger"); }
    else if(kind === "promise"){ go("accounts", id); }
    else if(kind === "expiry"){ const pid = String(id).split("|")[0]; if(typeof viewProduct === "function") viewProduct(pid); else go("inventory"); }
  }catch(e){ toast("Record kholne mein masla: " + e.message, "err"); }
}
function ctr_recheckSearch(el){
  const pos = el.selectionStart; ctr_recheckQ = el.value; render();
  keepSearchFocus("ctr-recheck-search", pos);
}
function ctr_vRecheck(){
  const all = ctr_recheckItems();
  const q = ctr_recheckQ.trim().toLowerCase();
  const items = all.filter(it => !q || (it.label + " " + it.sub + " " + it.date).toLowerCase().includes(q));
  const done = all.filter(it => it.checked).length;
  const total = all.length;
  const pct = total ? Math.round(done / total * 100) : 100;
  const olderHidden = !ctr_recheckAll && (["sale","payment","purchase","temp"].some(k =>
    (ctr_col(k) || []).some(r => !r.checked && r.date && r.date < todayStr() &&
      r.date < todayStr(new Date(Date.now() - 30 * 86400000)))));
  const kindBadge = k => k === "sale" ? '<span class="badge b-green">Sale</span>'
    : k === "purchase" ? '<span class="badge b-blue">Purchase</span>'
    : k === "payment" ? '<span class="badge b-amber">Payment</span>'
    : k === "temp" ? '<span class="badge">Temp</span>'
    : k === "promise" ? '<span class="badge b-red">Wada</span>'
    : '<span class="badge b-red">Expiry</span>';
  const rows = items.map(it => {
    const rec = (it.kind === "sale" || it.kind === "payment" || it.kind === "purchase" || it.kind === "temp")
      ? ctr_findRec(it.kind, it.id) : null;
    const mark = rec ? ctr_markBadge(rec) : "";
    const note = rec ? ctr_noteLine(rec) : "";
    return '<tr' + (rec && rec.marked ? ' class="ctr-marked"' : "") + (it.checked ? ' style="opacity:.6"' : "") + '>' +
      '<td>' + fmtDate(it.date) + '</td>' +
      '<td>' + kindBadge(it.kind) + '</td>' +
      '<td><a class="acclink" href="#" onclick="ctr_openRecheck(\'' + it.kind + '\',\'' + ctr_q(it.id) + '\');return false;"><b>' + esc(it.label) + '</b></a>' + mark +
        (it.sub ? '<div class="small">' + esc(it.sub) + '</div>' : "") + note + '</td>' +
      '<td class="num">' + (it.amt ? maskAmt(fmt(it.amt)) : "—") + '</td>' +
      '<td>' + (it.checked
        ? '<span class="badge b-green">✓ Verified</span><div class="small">' + esc(it.checkedBy) + (it.checkedAt ? " • " + fmtDateTime(it.checkedAt) : "") + '</div>'
        : '<span class="badge b-gray">Pending</span>') + '</td>' +
      '<td style="white-space:nowrap"><button class="btn ' + (it.checked ? "btn-ghost" : "btn-green") + ' btn-sm" onclick="ctr_verify(\'' + it.kind + '\',\'' + ctr_q(it.id) + '\')">' +
        (it.checked ? "Undo" : it.kind === "promise" ? "✓ Follow-up done" : it.kind === "expiry" ? "✓ Acknowledge" : "✓ Verify") + '</button></td></tr>';
  }).join("");
  return '<div class="card mb"><h3 style="margin:0 0 6px">✓ Rechecking — Aaj ka kaam verify karein</h3>' +
    '<p class="small muted" style="margin:0 0 10px">Aaj ki sales, purchases, payments aur temp entries — plus pehle dinon ki unverified entries, due waday aur expiry. Har row par click karke record kholein, phir Verify dabayein.</p>' +
    '<div style="display:flex;gap:12px;align-items:center;flex-wrap:wrap"><div class="ctr-prog" style="flex:1;min-width:180px"><i style="width:' + pct + '%"></i></div>' +
    '<b>' + done + ' of ' + total + ' verified (' + pct + '%)</b>' +
    (total - done > 0 ? '<button class="btn btn-amber btn-sm" onclick="ctr_verifyAll()">Sab verify karein</button>' : '<span class="badge b-green">🎉 Sab verify ho gaya!</span>') +
    '</div></div>' +
  '<div class="card"><div class="toolbar">' +
    '<input class="grow" id="ctr-recheck-search" placeholder="Search entries..." value="' + esc(ctr_recheckQ) + '" oninput="ctr_recheckSearch(this)" autocomplete="off">' +
    (olderHidden ? '<button class="btn btn-ghost btn-sm" onclick="ctr_recheckAll=true;render()">30 din se purani unverified bhi dikhayein</button>'
                 : (ctr_recheckAll ? '<button class="btn btn-ghost btn-sm" onclick="ctr_recheckAll=false;render()">Sirf 30 din dikhayein</button>' : "")) +
  '</div>' +
  (items.length
    ? '<table class="tbl"><tr><th>Date</th><th>Type</th><th>Entry</th><th class="num">Amount</th><th>Status</th><th></th></tr>' + rows + '</table>'
    : '<div class="empty"><div class="big">✅</div>' + (q ? "Koi entry nahi mili." : "Aaj koi entry nahi — aur koi unverified baqi nahi.") + '</div>') +
  '</div>';
}

/* ---------------- 4. Last rate per party ----------------
   Sale form: price input par double-click → is party ko is product ka
   aakhri rate (date + rate + invoice no). History: last 5 transactions. */
function ctr_lastRates(customerId, pid){
  const out = [];
  if(!customerId || !pid) return out;
  DB.sales.forEach(s => {
    if(s.customerId !== customerId) return;
    (s.items || []).forEach(it => {
      if(it.pid === pid) out.push({ date: s.date || "", ts: s.ts || 0, rate: Number(it.rate) || 0,
        qty: Number(it.qty) || 0, unit: it.unit || "", no: s.no || "", saleId: s.id });
    });
  });
  out.sort((a,b) => (b.date || "").localeCompare(a.date || "") || (b.ts - a.ts));
  return out.slice(0, 5);
}
/* Supplier side (purchase form ke liye): purchases supplier naam se match
   hoti hain (jaise supBalance karta hai), items product naam se. */
function ctr_lastPurchaseRates(supplierName, productName){
  const out = [];
  if(!supplierName || !productName) return out;
  const sn = String(supplierName).toLowerCase(), pn = String(productName).toLowerCase().trim();
  DB.purchases.forEach(o => {
    if((o.supplier || "").toLowerCase() !== sn) return;
    (o.items || []).forEach(it => {
      if((it.name || "").toLowerCase().trim() === pn)
        out.push({ date: o.date || "", ts: o.ts || 0, rate: Number(it.cost) || 0,
          qty: Number(it.qty) || 0, unit: it.unit || "", no: o.invoiceRef || o.no || "", purId: o.id });
    });
  });
  out.sort((a,b) => (b.date || "").localeCompare(a.date || "") || (b.ts - a.ts));
  return out.slice(0, 5);
}
function ctr_showLastRate(i){
  if(typeof draft === "undefined" || !draft || !draft.items || !draft.items[i]) return;
  const it = draft.items[i];
  if(!draft.customerId){
    toast("Pehle customer select karein — last rate usi party ka dikhta hai.", "err");
    return;
  }
  const c = custById(draft.customerId);
  const hist = ctr_lastRates(draft.customerId, it.pid);
  const body = hist.length
    ? '<table class="tbl"><tr><th>Date</th><th>Invoice</th><th class="num">Qty</th><th class="num">Rate</th><th></th></tr>' +
      hist.map((h, j) => '<tr' + (j === 0 ? ' style="background:#eef7f0"' : "") + '><td>' + fmtDate(h.date) + '</td><td>' + esc(h.no) + '</td>' +
        '<td class="num">' + fmtNum(h.qty) + ' ' + esc(h.unit) + '</td><td class="num"><b>' + fmt(h.rate) + '</b></td>' +
        '<td><button class="btn btn-green btn-sm" onclick="ctr_applyLastRate(' + i + ',' + h.rate + ')">Is rate par set karein</button></td></tr>').join("") + '</table>'
    : '<div class="empty">Is party ko ye product pehle kabhi nahi becha gaya.</div>';
  openModal("Last Rate — " + esc(it.name),
    '<p class="mb"><b>Party:</b> ' + esc(c ? c.name : "") + ' &nbsp; <b>Product:</b> ' + esc(it.name) +
    ' &nbsp; <b>Current rate:</b> ' + fmt(it.rate) + '</p>' + body,
    '<button class="btn btn-ghost" onclick="closeModal()">Close</button>');
}
function ctr_applyLastRate(i, rate){
  if(typeof draft === "undefined" || !draft || !draft.items || !draft.items[i]){ closeModal(); return; }
  draft.items[i].rate = Math.max(0, Number(rate) || 0);
  closeModal(); render();
  toast("Rate set: " + fmt(draft.items[i].rate), "ok");
}

/* ---------------- 6. Last ledger date / last tally date ----------------
   Fields on customer + supplier: lastLedgerDate (YYYY-MM-DD), lastTallyDate,
   lastTallyBy. lastLedgerDate printStatement / printSupplierStatement se
   auto-set hota hai (INTEGRATION.md §4.8); lastTallyDate Tally Confirm se. */
function ctr_setLedgerDate(kind, id){
  if(!ctr_gate()) return false;
  const r = ctr_findRec(kind, id); if(!r) return false;
  if(typeof usr_lockCheck === "function" && !usr_lockCheck(r, "account")) return false;
  r.lastLedgerDate = todayStr(); ctr_touch(r); saveDB(); return true;
}
function ctr_tallyModal(kind, id){
  const r = ctr_findRec(kind, id); if(!r) return;
  const bal = kind === "supplier" ? supBalance(r) : custBalance(r);
  const balTxt = kind === "supplier"
    ? (bal > 0 ? fmt(bal) + " dena hai" : bal < 0 ? fmt(-bal) + " advance" : "clear")
    : (bal > 0 ? fmt(bal) + " due (udhaar)" : bal < 0 ? fmt(-bal) + " advance" : "clear");
  openModal("✓ Tally Confirm — " + esc(r.name),
    '<p class="mb">Khata milan (tally) confirm karne se pehle balance check kar lein:</p>' +
    '<p class="mb">Current balance: <b>' + balTxt + '</b></p>' +
    '<p class="small muted">Confirm karne par <b>Last Tally Date = aaj (' + fmtDate(todayStr()) + ')</b> save ho jayegi' +
    (r.lastTallyDate ? ' (pehli tally: ' + fmtDate(r.lastTallyDate) + ')' : '') + '.</p>',
    '<button class="btn btn-ghost" onclick="closeModal()">Cancel</button>' +
    '<button class="btn btn-green" onclick="ctr_doTally(\'' + kind + '\',\'' + ctr_q(id) + '\')">✓ Tally Confirm</button>');
}
function ctr_doTally(kind, id){
  if(!ctr_gate()){ closeModal(); return; }
  const r = ctr_findRec(kind, id); if(!r){ closeModal(); return; }
  if(typeof usr_lockCheck === "function" && !usr_lockCheck(r, "account")){ closeModal(); return; }
  r.lastTallyDate = todayStr(); r.lastTallyBy = ctr_who(); ctr_touch(r);
  log("Tally confirmed", ctr_kindLabel(kind) + " " + r.name);
  saveDB(); closeModal(); render(); toast("Tally confirm ho gayi: " + fmtDate(todayStr()), "ok");
}
function ctr_tallyLine(party){
  if(!party) return "";
  const led = party.lastLedgerDate ? "Last khata print: <b>" + fmtDate(party.lastLedgerDate) + "</b>" : "Khata kabhi print nahi hua";
  const tal = party.lastTallyDate
    ? "Last tally: <b>" + fmtDate(party.lastTallyDate) + "</b>" + (party.lastTallyBy ? " (" + esc(party.lastTallyBy) + ")" : "")
    : "Tally kabhi confirm nahi hui";
  return '<p class="small muted mb">' + led + ' &nbsp;•&nbsp; ' + tal + '</p>';
}
function ctr_tallySmall(party){
  if(!party) return "";
  const bits = [];
  if(party.lastLedgerDate) bits.push("🖨 " + fmtDate(party.lastLedgerDate));
  if(party.lastTallyDate) bits.push("✓ tally " + fmtDate(party.lastTallyDate));
  return bits.length ? '<div class="small muted">' + bits.join(" • ") + '</div>' : "";
}
function ctr_tallyBtn(kind, id){
  return '<button class="btn btn-amber btn-sm" onclick="ctr_tallyModal(\'' + kind + '\',\'' + ctr_q(id) + '\')">✓ Tally Confirm</button>';
}

/* ---------------- 7. Credit-limit warning ----------------
   Customers already have creditLimit (0 = no limit). Check runs in
   saveSale() (surgical edit, INTEGRATION.md §4.7) whenever the sale
   creates a due (credit, or cash/split short-pay). Over-limit → modal
   with [Sale rok dein] / [Phir bhi sale karein (Admin only)]. The
   override is a one-shot, 5-minute approval bound to the exact draft. */
function ctr_creditCheck(custId, dueAmt, excludeSaleId){
  const c = custById(custId);
  const res = { limit: 0, balance: 0, after: 0, over: false, near: false, pct: 0, customer: c || null };
  if(!c) return res;
  const limit = Number(c.creditLimit) || 0;
  let bal = custBalance(c);
  if(excludeSaleId){
    const old = DB.sales.find(s => s.id === excludeSaleId);
    if(old && old.customerId === custId) bal -= (Number(old.total) || 0) - (Number(old.paid) || 0);
  }
  const after = bal + (Number(dueAmt) || 0);
  res.limit = limit; res.balance = bal; res.after = after;
  res.over = limit > 0 && after > limit;
  res.near = limit > 0 && after >= limit * 0.8 && after <= limit;
  res.pct = limit > 0 ? Math.round(after / limit * 100) : 0;
  return res;
}
function ctr_creditKey(){
  if(typeof draft === "undefined" || !draft) return "";
  const sig = (draft.items || []).map(it => it.pid + ":" + it.qty + ":" + it.rate).join(",");
  return [draft.customerId || "", draft.editSaleId || "", draft.method || "",
    draft.discount || 0, draft.discMode || "", draft.tendered || 0, sig].join("|");
}
function ctr_creditApproved(){
  if(!ctr_creditApproval) return false;
  if(ctr_creditApproval.key !== ctr_creditKey()) return false;
  if(Date.now() - ctr_creditApproval.at > 5 * 60 * 1000){ ctr_creditApproval = null; return false; }
  return true;
}
function ctr_consumeCreditApproval(){ ctr_creditApproval = null; }
function ctr_showCreditWarning(cc, doPrint){
  ctr_creditPendingPrint = !!doPrint;
  const overBy = cc.after - cc.limit;
  openModal("⚠️ Credit Limit Warning",
    '<p class="mb"><b>' + esc(cc.customer ? cc.customer.name : "") + '</b> ki credit limit cross ho jayegi:</p>' +
    '<table class="tbl"><tr><td>Credit Limit</td><td class="num"><b>' + fmt(cc.limit) + '</b></td></tr>' +
    '<tr><td>Current balance (udhaar)</td><td class="num">' + fmt(cc.balance) + '</td></tr>' +
    '<tr><td>Is sale ka udhaar</td><td class="num">' + fmt(cc.after - cc.balance) + '</td></tr>' +
    '<tr><td><b>Balance after this sale</b></td><td class="num"><b style="color:#c0392b">' + fmt(cc.after) + '</b></td></tr>' +
    '<tr><td>Limit se zyada</td><td class="num"><b style="color:#c0392b">' + fmt(overBy) + '</b></td></tr></table>' +
    (isAdmin()
      ? '<p class="small mt">Admin hone ki wajah se aap phir bhi sale kar sakte hain — ye override log mein record hoga.</p>'
      : '<p class="small mt" style="color:#c0392b"><b>Sirf Admin hi limit cross karke sale kar sakta hai.</b> Admin se rabta karein ya sale rok dein.</p>'),
    '<button class="btn btn-ghost" onclick="closeModal()">Sale rok dein</button>' +
    (isAdmin() ? '<button class="btn btn-red" onclick="ctr_confirmCreditOverride()">Phir bhi sale karein (Admin override)</button>' : ""));
}
function ctr_confirmCreditOverride(){
  /* Billing FIRST (v1.3.1): minting the approval before the billing check
     left a live 5-minute approval behind when saveSale then refused the
     sale on an expired licence. A blocked sale must never create one. */
  if(typeof License !== "undefined" && !License.requireBilling()) return;
  if(!isAdmin()){ toast("Sirf Admin override kar sakta hai.", "err"); return; }
  ctr_creditApproval = { key: ctr_creditKey(), at: Date.now() };
  log("Credit limit override (Admin)", (draft && draft.customerName ? draft.customerName : "") + " — limit cross karke sale");
  closeModal();
  if(typeof saveSale === "function") saveSale(ctr_creditPendingPrint);
}
/* Limit usage bar for the customer detail (vAccountLedger). */
function ctr_limitUsageHtml(c){
  const limit = Number(c.creditLimit) || 0;
  if(limit <= 0) return "";
  const bal = custBalance(c);
  const pct = Math.max(0, Math.min(100, Math.round(bal / limit * 100)));
  const col = bal > limit ? "#c0392b" : bal >= limit * 0.8 ? "#d97706" : "#15803D";
  return '<div class="mb"><div class="small">Credit limit usage: <b>' + maskAmt(fmt(Math.max(0, bal))) + '</b> of ' + fmt(limit) +
    ' (' + pct + '%)' + (bal > limit ? ' — <b style="color:#c0392b">LIMIT CROSS!</b>' : "") + '</div>' +
    '<div class="ctr-bar" style="max-width:320px"><i style="width:' + pct + '%;background:' + col + '"></i></div></div>';
}
/* "Near limit" / "over limit" badge for the Recovery view (build.py). */
function ctr_limitBadge(c){
  const limit = Number(c.creditLimit) || 0;
  if(limit <= 0) return "";
  const bal = custBalance(c);
  if(bal > limit) return ' <span class="badge b-red">⚠ over limit</span>';
  if(bal >= limit * 0.8) return ' <span class="badge b-amber">⚠ near limit</span>';
  return "";
}

/* ---------------- 8. Bulk account edit ----------------
   Checkboxes in the accounts list (integrator wires vAccounts —
   INTEGRATION.md §4.6). Each field is opt-in (checkbox "change") so a
   bulk save never clobbers fields the user did not touch. */
function ctr_bulkCount(){ return Object.keys(ctr_bulkSel).filter(k => ctr_bulkSel[k]).length; }
function ctr_bulkToggle(id, el){
  if(el && el.checked) ctr_bulkSel[id] = true; else delete ctr_bulkSel[id];
  render();
}
function ctr_bulkToggleAll(el){
  const q = (accQ || "").toLowerCase();
  const searched = DB.customers.filter(c => !q || (c.name + " " + (c.phone || "") + " " + (c.village || "")).toLowerCase().includes(q));
  /* Jo list screen par nazar aa rahi hai wohi select/untick ho (Area/Type/Ledger filters bhi lagoo) —
     pehle sirf search lagta tha, filter se chhupa hua account bhi select ho jata tha. */
  const list = (typeof ux_accFiltered === "function") ? ux_accFiltered(searched) : searched;
  if(el && el.checked) list.forEach(c => { ctr_bulkSel[c.id] = true; });
  else list.forEach(c => { delete ctr_bulkSel[c.id]; });
  render();
}
function ctr_bulkClear(){ ctr_bulkSel = {}; render(); }
function ctr_bulkEditModal(){
  const n = ctr_bulkCount();
  if(!n){ toast("Pehle accounts select karein (checkbox se).", "err"); return; }
  const field = (key, label, input) =>
    '<div class="mb"><label style="display:flex;gap:8px;align-items:center;cursor:pointer">' +
    '<input type="checkbox" id="ctr-bulk-chk-' + key + '" style="width:auto"> <b>' + label + '</b></label>' + input + '</div>';
  openModal("✎ Bulk Edit — " + n + " accounts",
    '<p class="mb small">Sirf woh fields badlein ge jin ka checkbox tick ho — baqi sab waisa hi rahega. Har account ki ts update hogi (sync ke liye).</p>' +
    field("village", "Village / Area", '<input id="ctr-bulk-village" placeholder="e.g. Village / Area">') +
    field("acctype", "Account Type", '<select id="ctr-bulk-acctype"><option value="regular">Regular Account</option><option value="credit">Credit Account (udhaar)</option></select>') +
    field("limit", "Credit Limit (Rs)", '<input id="ctr-bulk-limit" type="number" min="0" value="0"><div class="small muted">0 = koi limit nahi</div>') +
    field("ledgertype", "Ledger Type", '<select id="ctr-bulk-ledgertype"><option value="regular">Regular Ledger</option><option value="season">Season Ledger</option></select>') +
    field("category", "Category", '<input id="ctr-bulk-category" placeholder="e.g. Farmer / Trader / Shop" list="ctr-bulk-catlist"><datalist id="ctr-bulk-catlist">' +
      [...new Set(DB.customers.map(c => c.category).filter(Boolean))].map(cat => '<option value="' + esc(cat) + '">').join("") + '</datalist>'),
    '<button class="btn btn-ghost" onclick="closeModal()">Cancel</button>' +
    '<button class="btn btn-green" onclick="ctr_bulkSave()">Save — ' + n + ' accounts update karein</button>');
}
function ctr_bulkSave(){
  if(typeof License !== "undefined" && !License.requireBilling()) return; // D3 (v1.3.1): billing gate — was books-perm only
  if(!usr_require("books")) return;
  const ids = Object.keys(ctr_bulkSel).filter(k => ctr_bulkSel[k]);
  if(!ids.length){ closeModal(); return; }
  const want = k => { const el = document.getElementById("ctr-bulk-chk-" + k); return !!(el && el.checked); };
  const changes = {};
  if(want("village")) changes.village = (document.getElementById("ctr-bulk-village").value || "").trim();
  if(want("acctype")) changes.accType = document.getElementById("ctr-bulk-acctype").value;
  if(want("limit")) changes.creditLimit = Math.max(0, Math.round(Number(document.getElementById("ctr-bulk-limit").value) || 0)); /* v1.3.9 M29 */
  if(want("ledgertype")) changes.ledgerType = document.getElementById("ctr-bulk-ledgertype").value;
  if(want("category")) changes.category = (document.getElementById("ctr-bulk-category").value || "").trim();
  if(!Object.keys(changes).length){ toast("Koi field select nahi ki — kuch change nahi hua.", "err"); return; }
  let done = 0;
  ids.forEach(id => {
    const c = custById(id); if(!c) return;
    if(typeof usr_lockCheck === "function" && !usr_lockCheck(c, "account")) return; // locked account bulk me bhi skip
    Object.assign(c, changes); ctr_touch(c); done++;
  });
  log("Bulk account edit", done + " accounts — " + Object.keys(changes).join(", "));
  saveDB(); ctr_bulkSel = {}; closeModal(); render();
  toast(done + " accounts update ho gaye.", "ok");
}

/* ---------------- 9. Urdu bill print ----------------
   Controlled by settings.billLang ('en' | 'ur'; default 'en').
   printSale() delegates here when billLang is 'ur' (surgical edit,
   INTEGRATION.md §4.10). Uses the bundled Nastaliq/Naskh fonts
   (src/assets/fonts/ — @font-face injected by build.py). */
function ctr_isUrduBill(){
  return !!(DB.settings && DB.settings.billLang === "ur");
}
function ctr_receiptHeaderUrdu(sub){
  const s = DB.settings || {};
  const shopUr = (s.shopNameUrdu || "").trim() || s.shopName || "";
  const logoSrc = s.logo || ((typeof LOGO_URI !== "undefined" && LOGO_URI) ? LOGO_URI : "");
  const logoImg = logoSrc ? '<img src="' + logoSrc + '" style="width:56px;height:56px;object-fit:contain" alt="">' : "";
  return '<div class="c urdu-bill ctr-rtl" style="text-align:center">' + logoImg +
    '<h2 style="font-size:22px;line-height:2">' + esc(shopUr) + '</h2>' +
    '<div style="font-size:15px;line-height:1.9">' + esc(s.address || "") + '<br>' + esc(s.phones || "") + '</div>' +
    '<div>— — — — — — — — —</div><div><b style="font-size:17px">' + esc(sub || "سیل بل") + '</b></div></div>';
}
function ctr_billHtmlUrdu(s){
  const methodUr = { cash: "نقد", bank: "بینک", credit: "ادھار", split: "مخلوط", returned: "واپس" };
  const items = (s.items || []).map((it, i) =>
    '<tr><td>' + (i + 1) + ' ' + esc(it.name) + '</td>' +
    '<td style="text-align:left" class="u-num">' + fmtNum(it.qty) + ' ' + esc(it.unit || "") + ' x ' + fmt(it.rate) + '</td>' +
    '<td style="text-align:left" class="u-num">' + fmt(it.amount) + '</td></tr>').join("");
  return '<div class="receipt urdu-bill ctr-rtl">' +
    ctr_receiptHeaderUrdu("سیل بل") +
    '<div style="font-size:16px;line-height:1.9">بل نمبر: <b class="u-num">' + esc(s.no) + '</b><br>' +
    'تاریخ: <span class="u-num">' + fmtDate(s.date) + ' ' + new Date(s.ts).toLocaleTimeString() + '</span><br>' +
    'گاہک: ' + esc(s.customerName) + (s.walkinPhone ? ' (' + esc(s.walkinPhone) + ')' : "") + '<br>' +
    'ادائیگی: ' + (methodUr[s.method] || esc(s.method)) + '</div>' +
    '<table><tr><th style="text-align:right">آئٹم</th><th style="text-align:left">مقدار x ریٹ</th><th style="text-align:left">رقم</th></tr>' + items + '</table>' +
    '<table style="font-size:16px;line-height:1.9"><tr><td>سب ٹوٹل</td><td style="text-align:left" class="u-num">' + fmt(s.subtotal) + '</td></tr>' +
    '<tr><td>رعایت</td><td style="text-align:left" class="u-num">' + fmt(s.discount) + '</td></tr>' +
    '<tr><td><b>کل رقم</b></td><td style="text-align:left" class="u-num"><b>' + fmt(s.total) + '</b></td></tr>' +
    '<tr><td>ادا شدہ</td><td style="text-align:left" class="u-num">' + fmt(s.paid) + '</td></tr>' +
    (s.due > 0 ? '<tr><td><b>بقایا (ادھار)</b></td><td style="text-align:left" class="u-num"><b>' + fmt(s.due) + '</b></td></tr>' : "") + '</table>' +
    (s.due > 0 ? '<div class="sign"><span>گاہک کے دستخط: ______________</span></div>' : "") +
    '<div class="c" style="font-size:17px;line-height:2">— — — — — — — — —<br>شکریہ! پھر تشریف لائیے۔</div></div>';
}
function ctr_printSaleUrdu(id){
  const s = DB.sales.find(x => x.id === id); if(!s) return;
  doPrint("Bill " + s.no, ctr_billHtmlUrdu(s));
  log("Bill printed (Urdu)", s.no);
  saveDB(); // print log persist karein — warna log() sirf memory me rehta hai
}

/* ---------------- module init ---------------- */
try{ ctr_injectCss(); }catch(e){}
