/* ================= WS5 — UX, Help & Backup (ux_) =================
   SaaS POS module. Inlined into pos-base.html by the integrator (see
   ux.INTEGRATION.md). ALL new globals are ux_ prefixed.

   Features:
     1. In-software User Guide (searchable, Roman Urdu + English) + per-view
        "?" help (topbar button -> article for the current view)
     2. Theme colours: 4 presets + custom primary/accent (settings.theme)
     3. Google Drive backup (FREE, no API): backup JSON into the shop's
        Drive for Desktop folder (settings.driveFolderPath, lastDriveAt)
     4. Agriculture Department inspection registers (7, printable, letterhead)
     5. Demo dataset (loadDemoData / wipeDemoData, demo:true marked)
     6. Area / category filters for the Accounts + Suppliers lists

   Uses base globals only: DB, saveDB, render, toast, go, esc, fmt, fmtNum,
   fmtDate, todayStr, uid, log, isAdmin, prodById, supBalance, doPrint,
   backupPayload, download, recordDelete, keepSearchFocus, currentView.
   No new DB collections. No real shop data anywhere in this file.
*/

/* ---------------- module state (all ux_ prefixed) ---------------- */
let ux_guideQ = "", ux_guideSel = "";
let ux_regSel = "", ux_regFrom = todayStr().slice(0, 8) + "01", ux_regTo = todayStr();
let ux_accArea = "all", ux_accType = "all", ux_accLedger = "all";
let ux_supArea = "all", ux_supBal = "all";

/* ================= 1. USER GUIDE + PER-VIEW HELP ================= */
/* Articles in simple Roman Urdu + English — har article: title, keywords
   (search ke liye), steps (numbered), tip (optional). */
const UX_ARTICLES = [
  {id:"start", title:"Shuruaat — pehli dafa app kaise set karein (Getting started)",
   keywords:"setup shuruaat start pehli dafa shop name pin licence",
   steps:["Pehli dafa app kholein to Setup screen aayegi — Shop Name, Phones, Address, Dealer Licence Number aur Admin PIN likhein, phir Save dabayein.",
    "Settings me ja kar Opening Cash likhein (dukaan me maujood naqd raqam).",
    "Inventory me ja kar apni products add karein (naam, category, unit, cost, price, stock).",
    "Accounts me apne khata customers add karein — jinko udhaar dena hai.",
    "Ab New Sale se pehla bill banayein. Har screen ke upar ? button se us screen ki madad mil jayegi."],
   tip:"Admin PIN yaad rakhein — yehi app ka lock hai. Staff ka alag PIN Settings me banayein."},
  {id:"account", title:"Account (Khata) kaise banayein — Add a customer account",
   keywords:"account khata customer add naya udhaar credit limit village",
   steps:["Sidebar se Accounts kholein, phir + Add Account dabayein.",
    "Name likhein (zaroori hai), phir Phone aur Village / Area likhein.",
    "Account Type chunein: Regular (naqd customer) ya Credit (udhaar wala).",
    "Credit account ho to Credit Limit likhein — is se zyada udhaar par sale ke waqt warning aayegi.",
    "Opening Balance ho to likhein (customer pehle se dena hai ya advance diya hua hai), phir Save dabayein."],
   tip:"Ek hi phone number ka account dobara nahi banta — app pehle se maujood account dikha dega."},
  {id:"sale", title:"Sale / Bill kaise banayein — Make a sale",
   keywords:"sale bill bechna invoice new sale cash credit discount",
   steps:["Sidebar se New Sale kholein (ya Dashboard se New Sale button).",
    "Product search me naam likhein, product chunein — qty aur rate theek karein.",
    "Customer chunein (khata customer) ya Walk-in par bill banayein.",
    "Discount ho to Rs ya % me likhein. Cash, Bank, Credit ya Split method chunein.",
    "Save & Print dabayein — bill ban jayega, stock khud kat jayega, udhaar ho to khate me chala jayega."],
   tip:"Credit sale sirf khata customer ko hoti hai — walk-in customer ko udhaar nahi diya ja sakta."},
  {id:"purchase", title:"Purchase kaise darj karein — Record a purchase",
   keywords:"purchase khareed supplier maal receive stock order",
   steps:["Sidebar se Purchases kholein, phir + New Purchase dabayein.",
    "Supplier ka naam likhein (pehle se ho to phone khud aa jayega), date aur Invoice Ref likhein.",
    "Items add karein: naam, qty, unit, cost — aur Batch No, MFG, Expiry bhi likhein (register ke liye zaroori hai).",
    "Freight / Labour / Other ho to likhein — ye cost me khud bant jayenge.",
    "Advance diya ho to likhein. Receive Now tick ho to maal foran stock me aa jayega, warna baad me Receive Stock se receive karein."],
   tip:"Received purchase ki qty/cost baad me edit nahi hoti — ghalti ho to Adjust ya Return use karein."},
  {id:"profit", title:"Profit / Loss kaise dekhein — Check profit & loss",
   keywords:"profit loss munafa nuqsan report hisab",
   steps:["Sidebar se Reports kholein.",
    "Period chunein (aaj, is hafta, is mahina, ya apni dates).",
    "Total Sales, Total Profit aur har product ki sale dekhein — profit = sale rate minus asal cost (FIFO).",
    "Dashboard par bhi aaj ka profit, udhaar aur Cash in Hand nazar aata hai."],
   tip:"Profit tabhi sahi hoga jab purchase cost sahi likhi ho — cost ghalat ho to profit bhi ghalat niklega."},
  {id:"backup", title:"Backup kaise lein — Take a backup",
   keywords:"backup save data mehfooz restore drive",
   steps:["Upar Backup Now button dabayein — backup file download ho jayegi (PC par Documents/Akbar Sons POS/backups me save hoti hai).",
    "Backup file ko WhatsApp (khud ko message), USB ya doosre mobile me bhi rakhein.",
    "Roz backup lein — aaj backup na ho to upar warning banner aa jata hai.",
    "Google Drive backup ke liye Settings me Drive folder ka path save karein, phir Backup to Drive dabayein (Drive for Desktop PC par installed hona chahiye).",
    "Restore ke liye Settings > Backup & Restore me backup file chunein (sirf Admin). Pehle maujooda data ka safety backup khud ban jata hai."],
   tip:"Backup file ke baghair laptop kharab ya chori hone par data wapas NAHI mil sakta — roz backup lein."},
  {id:"sync", title:"Phone aur PC sync kaise karein — Sync phone & PC",
   keywords:"sync sheet google phone mobile laptop sync",
   steps:["Settings > Google Sheet Sync me apni Sheet Web App URL likhein aur Auto-sync ON karein, phir Save Settings dabayein.",
    "Test Connection se check karein ke sheet se rabta ho raha hai.",
    "Abhi Sync Karein dabayein — pehle sheet se naya data aayega, phir aapka data sheet par jayega.",
    "Phone par bhi wahi Sheet URL lagayein — sale phone par karein, PC par khud aa jayegi (aur ulta bhi).",
    "Net na ho to koi baat nahi — data device me mehfooz rehta hai, net aate hi sync ho jata hai."],
   tip:"Sheet sync 100% free hai — Google is ka koi charge nahi karta, koi Client ID nahi chahiye."},
  {id:"payments", title:"Payment In / Out aur kharcha — Payments & expenses",
   keywords:"payment in out kharcha expense paisa wasool dena",
   steps:["Payment In: customer se udhaar wasool ho to Payment In dabayein, account chunein, raqam aur method likhein.",
    "Payment Out: supplier ko payment ya dukaan ka kharcha ho to Payment Out dabayein.",
    "Kharcha ho to Expense For chunein — Shop ya Home — aur category chunein (Electricity, Fee, Groceries...).",
    "Khata clients ki payments kharcha NAHI hoti — sirf Shop/Home wali Payment Out expense me gin-ti hai."],
   tip:"Dasti Advance (kisi ko di gayi raqam jo wapas aani hai) kharcha nahi hai — wo alag card me 'Wapis aana baqi' dikhta hai."},
  {id:"inventory", title:"Stock, expiry aur Sale OFF — Inventory & expiry",
   keywords:"inventory stock expiry khatam sale off low alert batch",
   steps:["Sidebar se Inventory kholein — har product ka stock, cost, price aur category nazar aayegi.",
    "Product par click kar ke Edit karein: price, stock alert qty, expiry date.",
    "Expiry Alert card (Dashboard) batata hai ke agle 30 din me kya expire ho raha hai — pehle wo bechein (FEFO).",
    "Jo product abhi nahi bechna, us ka Sale OFF kar dein — wo bill me nahi aayega.",
    "Stock kam ho to Low Stock list me nazar aayega — waqt par order karein."],
   tip:"Expiry date purchase ke waqt hi likh dein — baad me har batch ki expiry alag se dekh sakte hain."},
  {id:"suppliers", title:"Supplier khata aur payment — Suppliers",
   keywords:"supplier company dena payment ledger khata order",
   steps:["Sidebar se Suppliers kholein — har supplier ka balance (dena hai ya advance) nazar aayega.",
    "Supplier ko payment karni ho to us ke card par Pay dabayein — raqam, method likhein, Save karein.",
    "Supplier ka poora hisab dekhna ho to Ledger dabayein (purchases, payments, balance).",
    "WhatsApp Order se supplier ko order ka message bhej sakte hain."],
   tip:"Purchase karte waqt supplier ka naam sahi likhein — usi naam se supplier khata banta hai."},
  {id:"registers", title:"Inspection Registers aur Drive backup — Registers & Drive backup",
   keywords:"register inspection agriculture department pesticide seed fertilizer expired licence",
   steps:["Sidebar se Registers kholein — 7 registers hain: Pesticide/Seed/Fertilizer ke Stock aur Sale registers, aur Expired/Damaged Stock register.",
    "Koi register kholein, period (from/to date) chunein, phir Print dabayein — register shop letterhead (naam, address, phones, Dealer Licence Number) ke saath print hoga.",
    "Dealer Licence Number Settings me likha hona chahiye — warna letterhead par nahi aayega.",
    "Registers ka data products, sales aur purchases se khud banta hai — alag se kuch likhna nahi parta."],
   tip:"Inspection se pehle Expired/Damaged register zaroor check karein — expired maal alag rakhein, kabhi na bechein."}
];
/* Har view ka matching article — topbar ? button isi se khulta hai. */
const UX_HELP_MAP = {dashboard:"start", newsale:"sale", sales:"sale", inventory:"inventory",
  purchases:"purchase", suppliers:"suppliers", accounts:"account", payments:"payments",
  reports:"profit", settings:"backup", registers:"registers", guide:"start",
  holds:"sale", parked:"sale", templedger:"payments", logs:"start"};
function ux_helpArticleFor(view){ return UX_HELP_MAP[view] || "start"; }
function ux_guideSearchResults(q){
  q = (q || "").trim().toLowerCase();
  if(!q) return UX_ARTICLES.slice();
  return UX_ARTICLES.filter(a => (a.title + " " + a.keywords + " " + a.steps.join(" ")).toLowerCase().indexOf(q) >= 0);
}
function ux_guideSearch(el){
  const pos = el.selectionStart; ux_guideQ = el.value; render();
  if(typeof keepSearchFocus === "function") keepSearchFocus("ux-guide-search", pos);
}
function ux_guideSelect(id){ ux_guideSel = id || ""; render(); }
function ux_openHelp(id){
  ux_guideSel = id || ux_helpArticleFor(typeof currentView !== "undefined" ? currentView : "dashboard");
  go("guide");
}
function ux_vGuide(){
  if(ux_guideSel){
    const a = UX_ARTICLES.find(x => x.id === ux_guideSel);
    if(a) return '<div class="card"><div class="toolbar"><button class="btn btn-ghost" onclick="ux_guideSelect(\'\')">\u2190 Sab articles</button></div>'
      + '<h3>' + esc(a.title) + '</h3><ol class="ux-steps">' + a.steps.map(s => '<li>' + esc(s) + '</li>').join("") + '</ol>'
      + (a.tip ? '<div class="ux-tip">\uD83D\uDCA1 ' + esc(a.tip) + '</div>' : "") + '</div>';
    ux_guideSel = "";
  }
  const res = ux_guideSearchResults(ux_guideQ);
  return '<div class="card"><h3>\uD83D\uDCD6 User Guide — madad / Help</h3>'
    + '<div class="toolbar"><input class="grow" id="ux-guide-search" placeholder="Search — masalan: backup, sale, khata, sync..." value="' + esc(ux_guideQ) + '" oninput="ux_guideSearch(this)" autocomplete="off"></div>'
    + (res.length ? res.map(a => '<div class="ux-article" onclick="ux_guideSelect(\'' + a.id + '\')"><b>' + esc(a.title) + '</b><div class="small">' + esc(a.steps[0] || "") + '</div></div>').join("")
      : '<div class="empty">Koi article nahi mila — doosra lafz likh kar dekhein.</div>')
    + '</div>';
}

/* ================= 2. THEME COLOURS =================
   Base :root vars (pos-base.html line ~9): --green, --green-d, --green-l,
   --green-xl, --amber, --amber-l (+ --blue/--red, untouched). build.py ka
   statusbar CSS var(--green-dark) use karta hai jo :root me maujood NAHI —
   is liye theme --green-dark ko --green-d ka alias bhi set karti hai.
   Default preset base ki EXACT values hai (wapas jaane par original look). */
const UX_THEMES = {
  "default": {label:"Default Green", green:"#0e5c3f", dark:"#0a4630", light:"#e7f2ec", xl:"#f2f8f5", amber:"#a86a12", amberL:"#fdf3e3"},
  "deep":    {label:"Deep Green",    green:"#14532d", dark:"#052e16", light:"#dcfce7", xl:"#f0fdf4", amber:"#b45309", amberL:"#fef3c7"},
  "blue":    {label:"Blue",          green:"#1e40af", dark:"#1e3a8a", light:"#dbeafe", xl:"#eff6ff", amber:"#b45309", amberL:"#fef3c7"},
  "maroon":  {label:"Maroon",        green:"#7f1d1d", dark:"#450a0a", light:"#fee2e2", xl:"#fef2f2", amber:"#92400e", amberL:"#fef3c7"}
};
function ux_hexMix(h1, h2, r){
  const p = h => { h = String(h || "").replace("#", ""); if(h.length === 3) h = h.split("").map(c => c + c).join(""); const n = parseInt(h, 16); return isNaN(n) ? [0, 0, 0] : [(n >> 16) & 255, (n >> 8) & 255, n & 255]; };
  const a = p(h1), b = p(h2);
  return "#" + a.map((v, i) => Math.round(v + (b[i] - v) * r).toString(16).padStart(2, "0")).join("");
}
function ux_applyTheme(){
  try{
    const t = (DB.settings && DB.settings.theme) || {preset:"default"};
    let p = UX_THEMES[t.preset];
    if(t.preset === "custom" || !p){
      const g = t.primary || "#0e5c3f", a = t.accent || "#a86a12";
      p = {green:g, dark:ux_hexMix(g, "#000000", 0.28), light:ux_hexMix(g, "#ffffff", 0.88), xl:ux_hexMix(g, "#ffffff", 0.95), amber:a, amberL:ux_hexMix(a, "#ffffff", 0.88)};
    }
    const r = document.documentElement.style;
    r.setProperty("--green", p.green); r.setProperty("--green-d", p.dark);
    r.setProperty("--green-dark", p.dark); /* build.py statusbar alias */
    r.setProperty("--green-l", p.light); r.setProperty("--green-xl", p.xl);
    r.setProperty("--amber", p.amber); r.setProperty("--amber-l", p.amberL);
  }catch(e){}
}
function ux_setTheme(preset, primary, accent){
  if(!isAdmin()){ toast("Sirf Admin theme badal sakta hai.", "err"); return; }
  if(!DB.settings.theme) DB.settings.theme = {preset:"default", primary:"#0e5c3f", accent:"#a86a12"};
  const t = DB.settings.theme;
  t.preset = preset;
  if(preset === "custom"){ t.primary = primary || t.primary; t.accent = accent || t.accent; }
  else { const p = UX_THEMES[preset] || UX_THEMES["default"]; t.primary = p.green; t.accent = p.amber; }
  saveDB(); ux_applyTheme(); render();
  toast("Theme badal gaya: " + (UX_THEMES[preset] ? UX_THEMES[preset].label : "Custom"), "ok");
}
function ux_applyCustomTheme(){
  const g = document.getElementById("ux-c-primary"), a = document.getElementById("ux-c-accent");
  ux_setTheme("custom", g ? g.value : null, a ? a.value : null);
}
/* Settings me Theme card (integrator: vSettings me nayi row me lagayein). */
function ux_themeSettingsHtml(){
  const t = (DB.settings && DB.settings.theme) || {preset:"default", primary:"#0e5c3f", accent:"#a86a12"};
  const sw = Object.keys(UX_THEMES).map(k => {
    const p = UX_THEMES[k];
    return '<button class="btn btn-ghost ux-swatch' + (t.preset === k ? " on" : "") + '" onclick="ux_setTheme(\'' + k + '\')" title="' + esc(p.label) + '">'
      + '<span class="ux-chip" style="background:' + p.green + '"></span><span class="ux-chip" style="background:' + p.amber + '"></span>' + esc(p.label) + '</button>';
  }).join("");
  return '<div class="card"><h3>\uD83C\uDFA8 Theme / Colours</h3>'
    + '<p class="small mb">App ke rang chunein — foran lag jayenge aur save rahenge.</p>'
    + '<div class="toolbar">' + sw + '</div>'
    + '<hr class="sep"><h3>Custom Colours</h3><div class="grid2 mb">'
    + '<div><label>Primary colour</label><input type="color" id="ux-c-primary" value="' + esc(t.primary || "#0e5c3f") + '"></div>'
    + '<div><label>Accent colour</label><input type="color" id="ux-c-accent" value="' + esc(t.accent || "#a86a12") + '"></div></div>'
    + '<button class="btn btn-green" onclick="ux_applyCustomTheme()">Custom Theme Lagayein</button>'
    + '<p class="small mt">Maujooda theme: <b>' + esc(t.preset === "custom" ? "Custom" : (UX_THEMES[t.preset] ? UX_THEMES[t.preset].label : "Default Green")) + '</b></p></div>';
}

/* ================= 3. GOOGLE DRIVE BACKUP (FREE, NO API) =================
   Approved design (comparison doc, 15 Nov): backup JSON shop PC ke Google
   Drive for Desktop folder me save ho — Drive for Desktop khud use cloud par
   sync kar dega. Koi Client ID / OAuth / API nahi (Akbar ka rule).
   NOTE — legacy drive* settings: seedDB me driveClientId / driveLinked /
   driveEmail / driveDaily / lastDriveAt maujood hain lekin code me KAHIN
   use nahi hote (grep se verify: sirf seed + embedded DB me hain). Is module
   me sirf lastDriveAt (status) aur driveDaily (har manual backup ke saath
   Drive copy) reuse hote hain; driveClientId/driveLinked/driveEmail ko
   chhera NAHI gaya (purani OAuth approach ke dead fields hain).
   Desktop: naya Tauri command save_backup_to_dir (main.rs — INTEGRATION
   spec E15). Purane build me command na ho to save_text_file dialog
   fallback. Web/mobile: download + Drive folder me save karne ki hidayat. */
function ux_isTauri(){ return !!(window.__TAURI__ || window.__TAURI_INTERNALS__); }
/* build.py ka invoke() us ke IIFE ke andar hai (global NAHI) — is liye
   yahan seedha Tauri core invoke use hota hai. */
function ux_tauriInvoke(cmd, args){
  if(window.__TAURI__ && window.__TAURI__.core && window.__TAURI__.core.invoke) return window.__TAURI__.core.invoke(cmd, args || {});
  if(window.__TAURI_INTERNALS__ && window.__TAURI_INTERNALS__.invoke) return window.__TAURI_INTERNALS__.invoke(cmd, args || {});
  return Promise.reject(new Error("not-tauri"));
}
function ux_driveFileName(){
  const d = new Date(), p = n => String(n).padStart(2, "0");
  return "AkbarSons-POS-drive-backup-" + d.getFullYear() + p(d.getMonth() + 1) + p(d.getDate()) + "-" + p(d.getHours()) + p(d.getMinutes()) + ".json";
}
function ux_driveStatusText(){
  const t = DB.settings.lastDriveAt;
  return t ? ("Aakhri Drive backup: " + fmtDateTime(t)) : "Abhi Drive backup nahi hua";
}
function ux_driveBackup(auto){
  const dir = (DB.settings.driveFolderPath || "").trim();
  if(!dir){ if(!auto) toast("Pehle Settings me Google Drive folder ka path save karein.", "err"); return Promise.resolve(false); }
  const fname = ux_driveFileName();
  const content = JSON.stringify(backupPayload());
  const done = function(where){
    DB.settings.lastDriveAt = Date.now(); saveDB(); log("Drive backup taken", where);
    if(!auto) toast("Drive backup save ho gaya: " + where, "ok");
    try{ if(typeof updateStatusBar === "function") updateStatusBar(); }catch(e){}
    try{ render(); }catch(e){}
    return true;
  };
  if(ux_isTauri()){
    return ux_tauriInvoke("save_backup_to_dir", {dir:dir, filename:fname, content:content}).then(done).catch(function(){
      /* purana desktop build (command nahi hai) — Save dialog se user khud Drive folder chune */
      return ux_tauriInvoke("save_text_file", {filename:fname, content:content}).then(done).catch(function(e){
        if(!auto) toast("Drive backup nahi ho saka: " + e, "err");
        return false;
      });
    });
  }
  /* Web / mobile: file download — user use apne Drive folder me save kare */
  if(!download(fname, content, "application/json")) return Promise.resolve(false);
  DB.settings.lastDriveAt = Date.now(); saveDB(); log("Drive backup downloaded", fname);
  if(!auto) toast("Backup download ho gaya — is file ko apne Google Drive folder me save karein.", "ok");
  try{ render(); }catch(e){}
  return Promise.resolve(true);
}
/* backupNow / tauriBackupNow se hook (INTEGRATION E12/E14): sirf MANUAL
   backup ke saath Drive copy — auto (har entry) backup par nahi, warna
   web par har entry par do downloads aa jayenge. */
function ux_maybeDriveBackup(auto){
  if(auto) return;
  if(DB.settings.driveDaily){ try{ ux_driveBackup(true); }catch(e){} }
}
/* Settings > Backup card me Drive section (integrator: sheet section ke neeche). */
function ux_driveSettingsHtml(){
  const s = DB.settings;
  return '<hr class="sep"><h3>\u2601\uFE0F Google Drive Backup <span class="small">(FREE — koi Client ID / API nahi)</span></h3>'
    + '<p class="small mb">Backup file aap ke PC ke <b>Google Drive folder</b> me save hogi — Drive for Desktop khud use cloud par sync kar dega. Shart: PC par <b>Drive for Desktop</b> installed ho aur aap apne Google account se signed in hon.</p>'
    + '<div class="mb"><label>Google Drive folder ka path <span class="small">(masalan: C:\\Users\\Zeeshan\\Google Drive\\POS Backups)</span></label><input id="s-drivepath" value="' + esc(s.driveFolderPath || "") + '" placeholder="C:\\Users\\...\\Google Drive\\POS Backups"></div>'
    + '<div class="mb"><label><input type="checkbox" id="s-drivedaily" ' + (s.driveDaily ? "checked" : "") + '> Har manual backup ke saath Drive copy bhi banayein</label></div>'
    + '<div class="mb small">Status: <b>' + esc(ux_driveStatusText()) + '</b></div>'
    + '<button class="btn btn-blue btn-block mb" onclick="ux_driveBackup()">\u2601\uFE0F Backup to Drive</button>'
    + '<p class="small">Pehle <b>Save Settings</b> dabayein taake path save ho jaye.</p>';
}

/* ================= 4. INSPECTION REGISTERS =================
   7 registers, Agriculture Department inspection ke liye — shop letterhead
   (naam/address/phones/logo + Dealer Licence Number) ke saath printable.
   Data maujooda products/sales/purchases se banta hai (category filter).
   Koi naya collection nahi; koi data tabdeel nahi hota (read-only). */
const UX_REGISTERS = [
  {id:"pest-stock", cat:"Pesticide", kind:"stock", title:"Pesticide Stock Register", desc:"Maujooda pesticide stock — batch, MFG, expiry ke saath."},
  {id:"pest-sale",  cat:"Pesticide", kind:"sale",  title:"Pesticide Sale Register",  desc:"Pesticide ki sales — period ke hisab se."},
  {id:"seed-stock", cat:"Seed", kind:"stock", title:"Seed Stock Register", desc:"Maujooda seed stock — batch, MFG, expiry ke saath."},
  {id:"seed-sale",  cat:"Seed", kind:"sale",  title:"Seed Sale Register",  desc:"Seed ki sales — period ke hisab se."},
  {id:"fert-stock", cat:"Fertilizer", kind:"stock", title:"Fertilizer Stock Register", desc:"Maujooda fertilizer stock — batch wise."},
  {id:"fert-sale",  cat:"Fertilizer", kind:"sale",  title:"Fertilizer Sale Register",  desc:"Fertilizer ki sales — period ke hisab se."},
  {id:"expired",    cat:null, kind:"expired", title:"Expired / Damaged Stock Register", desc:"Expired ya damaged stock — kabhi na bechein, alag rakhein."}
];
/* Sale item ki category: pehle pid se product, na mile to naam se match. */
function ux_regCatOfItem(it){
  let p = null;
  if(it.pid && typeof prodById === "function") p = prodById(it.pid);
  if(!p && it.name){
    const n = String(it.name).trim().toLowerCase();
    p = (DB.products || []).find(x => (x.name || "").trim().toLowerCase() === n);
  }
  return p ? (p.category || "") : "";
}
function ux_regStockRows(cat){
  const rows = []; let totQty = 0, totVal = 0, i = 0;
  (DB.products || []).filter(p => (p.category || "") === cat).forEach(p => {
    const batches = (p.batches || []).filter(b => (Number(b.qty) || 0) > 0);
    if(batches.length){
      batches.forEach(b => {
        const q = Number(b.qty) || 0, c = Number(b.cost) || 0;
        i++; totQty += q; totVal += q * c;
        rows.push([String(i), p.name, b.batchNo || "\u2014", b.mfg || "\u2014", b.expiry ? fmtDate(b.expiry) : "\u2014", fmtNum(q), p.unit || "", fmt(c), fmt(Math.round(q * c))]);
      });
    } else if((Number(p.stock) || 0) > 0){
      const q = Number(p.stock) || 0, c = Number(p.cost) || 0;
      i++; totQty += q; totVal += q * c;
      rows.push([String(i), p.name, p.batchNo || "\u2014", p.mfg || "\u2014", p.exp ? fmtDate(p.exp) : "\u2014", fmtNum(q), p.unit || "", fmt(c), fmt(Math.round(q * c))]);
    }
  });
  return {rows:rows, totQty:totQty, totVal:Math.round(totVal)};
}
function ux_regSaleRows(cat, from, to){
  const rows = []; let totQty = 0, totAmt = 0;
  (DB.sales || []).filter(s => s.date >= from && s.date <= to && s.method !== "returned")
    .sort((a, b) => (a.date || "").localeCompare(b.date || "") || (a.ts || 0) - (b.ts || 0))
    .forEach(s => {
      (s.items || []).forEach(it => {
        if(ux_regCatOfItem(it) !== cat) return;
        let batchNo = "\u2014";
        const p = it.pid && typeof prodById === "function" ? prodById(it.pid) : null;
        if(it.batches && it.batches.length && p){
          const b = (p.batches || []).find(x => x.id === it.batches[0].bid);
          if(b && b.batchNo) batchNo = b.batchNo;
        }
        if(batchNo === "\u2014" && p && p.batchNo) batchNo = p.batchNo;
        const q = Number(it.qty) || 0, amt = Math.round(q * (Number(it.rate) || 0));
        totQty += q; totAmt += amt;
        rows.push([fmtDate(s.date), s.no, s.customerName || "Walk-in", it.name, batchNo, fmtNum(q), it.unit || "", fmt(it.rate), fmt(amt)]);
      });
    });
  return {rows:rows, totQty:totQty, totAmt:totAmt};
}
function ux_regExpiredRows(){
  const rows = []; let totQty = 0, totVal = 0, i = 0;
  const today = todayStr();
  const dmgRe = /damag|expir|return|spoil|reject|break|leak/i;
  (DB.products || []).forEach(p => {
    const batches = p.batches || [];
    if(batches.length){
      batches.forEach(b => {
        const q = Number(b.qty) || 0; if(q <= 0) return;
        const isExp = !!(b.expiry && b.expiry < today);
        const isDmg = dmgRe.test(b.ref || "");
        if(!isExp && !isDmg) return;
        const c = Number(b.cost) || 0;
        i++; totQty += q; totVal += q * c;
        rows.push([String(i), p.name, b.batchNo || "\u2014", b.mfg || "\u2014", b.expiry ? fmtDate(b.expiry) : "\u2014", fmtNum(q), p.unit || "", fmt(c), fmt(Math.round(q * c)), isExp && isDmg ? "Expired / Damaged" : (isExp ? "Expired" : "Damaged / Returned")]);
      });
    } else if((Number(p.stock) || 0) > 0 && p.exp && p.exp < today){
      const q = Number(p.stock) || 0, c = Number(p.cost) || 0;
      i++; totQty += q; totVal += q * c;
      rows.push([String(i), p.name, p.batchNo || "\u2014", p.mfg || "\u2014", fmtDate(p.exp), fmtNum(q), p.unit || "", fmt(c), fmt(Math.round(q * c)), "Expired"]);
    }
  });
  return {rows:rows, totQty:totQty, totVal:Math.round(totVal)};
}
/* Testable dispatcher: register id -> {title, kind, cols, rows, totals}. */
function ux_registerRows(id, from, to){
  const meta = UX_REGISTERS.find(r => r.id === id);
  if(!meta) return null;
  from = from || ux_regFrom; to = to || ux_regTo;
  if(meta.kind === "stock"){
    const d = ux_regStockRows(meta.cat);
    return {title:meta.title, kind:"stock", cols:["#", "Product", "Batch No", "MFG", "Expiry", "Qty", "Unit", "Cost", "Value"], rows:d.rows, totQty:d.totQty, totVal:d.totVal};
  }
  if(meta.kind === "sale"){
    const d = ux_regSaleRows(meta.cat, from, to);
    return {title:meta.title, kind:"sale", cols:["Date", "Invoice", "Customer", "Product", "Batch No", "Qty", "Unit", "Rate", "Amount"], rows:d.rows, totQty:d.totQty, totAmt:d.totAmt};
  }
  const d = ux_regExpiredRows();
  return {title:meta.title, kind:"expired", cols:["#", "Product", "Batch No", "MFG", "Expiry", "Qty", "Unit", "Cost", "Value", "Reason"], rows:d.rows, totQty:d.totQty, totVal:d.totVal};
}
/* Letterhead: receiptHeader jaisa + Dealer Licence Number line. */
function ux_letterhead(title, period){
  const s = DB.settings;
  const logoSrc = s.logo || ((typeof LOGO_URI !== "undefined" && LOGO_URI) ? LOGO_URI : "");
  const logoImg = logoSrc ? '<img src="' + logoSrc + '" style="width:56px;height:56px;object-fit:contain" alt="">' : "";
  return '<div class="c">' + logoImg + '<h2>' + esc(s.shopName || "Shop") + '</h2>'
    + '<div>' + esc(s.address || "") + '<br>' + esc(s.phones || "") + '</div>'
    + (s.dealerLicence ? '<div><b>Dealer Licence No: ' + esc(s.dealerLicence) + '</b></div>' : "")
    + '<div>\u2014 \u2014 \u2014 \u2014 \u2014 \u2014 \u2014 \u2014 \u2014</div><div><b>' + esc(title) + '</b></div>'
    + (period ? '<div>' + esc(period) + '</div>' : "")
    + '<div>Printed: ' + fmtDate(todayStr()) + '</div></div>';
}
function ux_regPrint(id){
  const d = ux_registerRows(id);
  if(!d) return;
  const period = d.kind === "sale" ? ("Period: " + fmtDate(ux_regFrom) + " to " + fmtDate(ux_regTo)) : ("As on: " + fmtDate(todayStr()));
  const head = '<tr>' + d.cols.map(c => '<th>' + esc(c) + '</th>').join("") + '</tr>';
  const body = d.rows.map(r => '<tr>' + r.map((c, i) => '<td' + (i >= 5 ? ' style="text-align:right"' : "") + '>' + esc(c) + '</td>').join("") + '</tr>').join("");
  const tot = '<tr><td colspan="5"><b>Total (' + d.rows.length + ' entries)</b></td>'
    + '<td style="text-align:right"><b>' + fmtNum(d.totQty) + '</b></td><td></td><td></td>'
    + '<td style="text-align:right"><b>' + fmt(d.kind === "sale" ? d.totAmt : d.totVal) + '</b></td>'
    + (d.kind === "expired" ? '<td></td>' : '') + '</tr>';
  doPrint(d.title, ux_letterhead(d.title, period)
    + '<table>' + head + body + tot + '</table>'
    + '<div class="sign" style="margin-top:40px"><span>Dealer signature: ______________</span><span style="float:right">Inspector signature: ______________</span></div>', true);
  log("Register printed", d.title + " (" + period + ")");
}
function ux_regOpen(id){ ux_regSel = id; render(); }
function ux_regBack(){ ux_regSel = ""; render(); }
function ux_regSetFrom(el){ ux_regFrom = el.value || ux_regFrom; render(); }
function ux_regSetTo(el){ ux_regTo = el.value || ux_regTo; render(); }
function ux_vRegisters(){
  if(ux_regSel){
    const d = ux_registerRows(ux_regSel);
    if(!d){ ux_regSel = ""; return ux_vRegisters(); }
    const isSale = d.kind === "sale";
    return '<div class="card"><div class="toolbar"><button class="btn btn-ghost" onclick="ux_regBack()">\u2190 Sab registers</button>'
      + '<h3 style="margin:0">' + esc(d.title) + '</h3><span style="flex:1"></span>'
      + '<button class="btn btn-blue btn-sm" onclick="ux_regPrint(\'' + ux_regSel + '\')">\uD83D\uDDA8 Print</button></div>'
      + (isSale
        ? '<div class="toolbar"><label style="margin:0">From:</label><input type="date" style="max-width:170px" value="' + ux_regFrom + '" onchange="ux_regSetFrom(this)"><label style="margin:0">To:</label><input type="date" style="max-width:170px" value="' + ux_regTo + '" onchange="ux_regSetTo(this)"></div>'
        : '<p class="small mb">As on: <b>' + fmtDate(todayStr()) + '</b> (maujooda stock)</p>')
      + (d.rows.length
        ? '<table class="tbl"><tr>' + d.cols.map(c => '<th>' + esc(c) + '</th>').join("") + '</tr>'
          + d.rows.map(r => '<tr>' + r.map((c, i) => '<td' + (i >= 5 ? ' class="num"' : "") + '>' + esc(c) + '</td>').join("") + '</tr>').join("") + '</table>'
          + '<p class="mt"><b>Total:</b> ' + d.rows.length + ' entries &nbsp;•&nbsp; Qty: <b>' + fmtNum(d.totQty) + '</b> &nbsp;•&nbsp; ' + (d.kind === "sale" ? 'Amount: <b>' + fmt(d.totAmt) + '</b>' : 'Value: <b>' + fmt(d.totVal) + '</b>') + '</p>'
        : '<div class="empty">Is register me koi entry nahi hai' + (isSale ? ' (is period me)' : '') + '.</div>')
      + '</div>';
  }
  const cards = UX_REGISTERS.map(r => {
    const d = ux_registerRows(r.id);
    return '<div class="card ux-regcard" onclick="ux_regOpen(\'' + r.id + '\')"><h3>' + esc(r.title) + '</h3>'
      + '<p class="small mb">' + esc(r.desc) + '</p>'
      + '<div><span class="badge b-green">' + d.rows.length + ' entries</span></div>'
      + '<button class="btn btn-green btn-sm mt" onclick="event.stopPropagation();ux_regOpen(\'' + r.id + '\')">Open</button></div>';
  }).join("");
  return '<div class="card mb"><h3>\uD83D\uDCD6 Inspection Registers — Agriculture Department</h3>'
    + '<p class="small">Ye 7 registers inspection ke liye hain — shop letterhead (naam, address, phones, Dealer Licence Number) ke saath print hote hain. Data products, sales aur purchases se khud banta hai.'
    + (DB.settings.dealerLicence ? '' : ' <b style="color:var(--red)">Dealer Licence Number Settings me likha nahi hai — letterhead par nahi aayega.</b>') + '</p></div>'
    + '<div class="grid2">' + cards + '</div>';
}

/* ================= 5. DEMO DATASET + ONE-CLICK WIPE =================
   loadDemoData(): 5 products, 3 customers, 2 suppliers, 3 sales,
   2 purchases, 2 payments — sab "Demo ..." naam, sab demo:true.
   Dobara load karne par duplicate NAHI banta (ux_demoExists guard).
   Demo purchases "ordered" hain (receive flow demo karne ke liye);
   demo sales history records hain — stock FIFO se nahi kat-ti (stock
   products par seedha set hai). wipeDemoData(): sab demo:true records
   tombstones ke saath delete — asli data ko kuch nahi hota. */
function ux_demoCount(){
  const out = {};
  ["products", "customers", "suppliers", "sales", "purchases", "payments"].forEach(k => {
    out[k] = (DB[k] || []).filter(r => r && r.demo).length;
  });
  out.total = Object.keys(out).reduce((a, k) => a + out[k], 0);
  return out;
}
function ux_demoExists(){ return ux_demoCount().total > 0; }
function ux_loadDemoData(){
  if(!isAdmin()){ toast("Sirf Admin demo data load kar sakta hai.", "err"); return false; }
  if(ux_demoExists()){ toast("Demo data pehle se maujood hai — dobara load nahi hoga.", "err"); return false; }
  const t = Date.now(), d = todayStr();
  const mkBatch = (qty, cost, expiry, batchNo) => ({id:uid("bt"), qty:qty, origQty:qty, cost:cost, date:d, ref:"opening balance", expiry:expiry || "", batchNo:batchNo || "", mfg:""});
  const prods = [
    {id:uid("prd"), ts:t, name:"Demo Pesticide Spray 1L", sku:"DEMO-001", barcode:"", category:"Pesticide", manufacturer:"Demo Supplier One", unit:"bottle", cost:500, price:800, stock:20, batches:[mkBatch(20, 500, "2027-06-30", "DEMO-B1")], alertQty:5, batchNo:"DEMO-B1", mfg:"", exp:"2027-06-30", notes:"Demo product", active:true, demo:true},
    {id:uid("prd"), ts:t, name:"Demo Wheat Seed", sku:"DEMO-002", barcode:"", category:"Seed", manufacturer:"Demo Supplier One", unit:"kg", cost:140, price:180, stock:50, batches:[mkBatch(50, 140, "2027-12-31", "DEMO-B2")], alertQty:5, batchNo:"DEMO-B2", mfg:"", exp:"2027-12-31", notes:"Demo product", active:true, demo:true},
    {id:uid("prd"), ts:t, name:"Demo Urea Fertilizer", sku:"DEMO-003", barcode:"", category:"Fertilizer", manufacturer:"Demo Supplier Two", unit:"bag", cost:3800, price:4200, stock:10, batches:[mkBatch(10, 3800, "", "DEMO-B3")], alertQty:2, batchNo:"DEMO-B3", mfg:"", exp:"", notes:"Demo product", active:true, demo:true},
    {id:uid("prd"), ts:t, name:"Demo Cotton Seed", sku:"DEMO-004", barcode:"", category:"Seed", manufacturer:"Demo Supplier Two", unit:"kg", cost:900, price:1200, stock:25, batches:[mkBatch(25, 900, "2027-12-31", "DEMO-B4")], alertQty:5, batchNo:"DEMO-B4", mfg:"", exp:"2027-12-31", notes:"Demo product", active:true, demo:true},
    {id:uid("prd"), ts:t, name:"Demo Weedicide 500ml", sku:"DEMO-005", barcode:"", category:"Pesticide", manufacturer:"Demo Supplier One", unit:"bottle", cost:650, price:950, stock:15, batches:[mkBatch(15, 650, "2027-09-30", "DEMO-B5")], alertQty:5, batchNo:"DEMO-B5", mfg:"", exp:"2027-09-30", notes:"Demo product", active:true, demo:true}
  ];
  const cuss = [
    {id:uid("cus"), ts:t, name:"Demo Customer Ali", phone:"0300-0000011", village:"Demo Village 1", address:"", cnic:"", guarantor:"", accType:"regular", ledgerType:"regular", creditLimit:0, promiseDate:"", markupRate:0, opening:0, openingDir:"owed", notes:"Demo customer", seasonCloses:[], demo:true},
    {id:uid("cus"), ts:t, name:"Demo Customer Bilal", phone:"0300-0000012", village:"Demo Village 1", address:"", cnic:"", guarantor:"", accType:"credit", ledgerType:"season", creditLimit:50000, promiseDate:"", markupRate:0, opening:0, openingDir:"owed", notes:"Demo customer", seasonCloses:[], demo:true},
    {id:uid("cus"), ts:t, name:"Demo Customer Chacha", phone:"0300-0000013", village:"Demo Village 2", address:"", cnic:"", guarantor:"", accType:"regular", ledgerType:"regular", creditLimit:0, promiseDate:"", markupRate:0, opening:0, openingDir:"owed", notes:"Demo customer", seasonCloses:[], demo:true}
  ];
  const sups = [
    {id:uid("sup"), ts:t, name:"Demo Supplier One", phone:"0300-0000001", address:"Demo Market", cnic:"", village:"Demo Village", guarantor:"", opening:0, openingDir:"owed", notes:"Demo supplier", demo:true},
    {id:uid("sup"), ts:t, name:"Demo Supplier Two", phone:"0300-0000002", address:"Demo Market", cnic:"", village:"Demo Village", guarantor:"", opening:0, openingDir:"owed", notes:"Demo supplier", demo:true}
  ];
  const sales = [
    {id:uid("sale"), no:"DEMO-0001", date:d, ts:t, customerId:cuss[0].id, customerName:cuss[0].name, walkin:false, walkinPhone:"",
     items:[{pid:prods[0].id, name:prods[0].name, qty:2, unit:"bottle", rate:800, cost:500, amount:1600, batches:[]}],
     subtotal:1600, discount:0, discPct:0, total:1600, paid:1600, due:0, cashPaid:1600, method:"cash", by:"admin", cashier:"Demo Cashier", demo:true},
    {id:uid("sale"), no:"DEMO-0002", date:d, ts:t, customerId:cuss[1].id, customerName:cuss[1].name, walkin:false, walkinPhone:"",
     items:[{pid:prods[1].id, name:prods[1].name, qty:5, unit:"kg", rate:180, cost:140, amount:900, batches:[]}],
     subtotal:900, discount:0, discPct:0, total:900, paid:0, due:900, cashPaid:0, method:"credit", by:"admin", cashier:"Demo Cashier", demo:true},
    {id:uid("sale"), no:"DEMO-0003", date:d, ts:t, customerId:null, customerName:"Walk-in", walkin:true, walkinPhone:"",
     items:[{pid:prods[2].id, name:prods[2].name, qty:1, unit:"bag", rate:4200, cost:3800, amount:4200, batches:[]}],
     subtotal:4200, discount:0, discPct:0, total:4200, paid:4200, due:0, cashPaid:4200, method:"cash", by:"admin", cashier:"Demo Cashier", demo:true}
  ];
  const purs = [
    {id:uid("pur"), date:d, ts:t, supplier:sups[0].name, phone:sups[0].phone, invoiceRef:"DEMO-PO-1", driver:{name:"", phone:"", vehicle:""},
     items:[{name:prods[0].name, qty:10, unit:"bottle", cost:500, amount:5000, batchNo:"", mfg:"", exp:"", recQty:0}],
     goodsTotal:5000, freight:0, labour:0, otherCost:0, landed:0, total:5000, advance:0, balance:5000, status:"ordered", by:"admin", demo:true},
    {id:uid("pur"), date:d, ts:t, supplier:sups[1].name, phone:sups[1].phone, invoiceRef:"DEMO-PO-2", driver:{name:"", phone:"", vehicle:""},
     items:[{name:prods[2].name, qty:5, unit:"bag", cost:3800, amount:19000, batchNo:"", mfg:"", exp:"", recQty:0}],
     goodsTotal:19000, freight:0, labour:0, otherCost:0, landed:0, total:19000, advance:5000, balance:14000, status:"ordered", by:"admin", demo:true}
  ];
  const pays = [
    {id:uid("pay"), no:"DEMO-RCPT-0001", date:d, ts:t, type:"in", kind:"customer", amount:500, method:"cash", status:"cleared",
     accountId:cuss[0].id, accountName:cuss[0].name, category:"", expFor:"", ref:"", purpose:"Demo payment received", notes:"Demo payment", by:"admin", demo:true},
    {id:uid("pay"), no:"DEMO-RCPT-0002", date:d, ts:t, type:"out", kind:"supplier", amount:1000, method:"cash", status:"cleared",
     accountId:sups[0].id, accountName:sups[0].name, category:"", expFor:"", ref:"", purpose:"Demo supplier payment", notes:"Demo payment", by:"admin", demo:true}
  ];
  prods.forEach(p => DB.products.unshift(p));
  cuss.forEach(c => DB.customers.unshift(c));
  sups.forEach(s => DB.suppliers.unshift(s));
  sales.forEach(s => DB.sales.unshift(s));
  purs.forEach(o => DB.purchases.unshift(o));
  pays.forEach(p => DB.payments.unshift(p));
  log("Demo data loaded", "5 products, 3 customers, 2 suppliers, 3 sales, 2 purchases, 2 payments");
  saveDB(); render();
  toast("Demo data load ho gaya (5 products, 3 customers, 2 suppliers, 3 sales, 2 purchases, 2 payments).", "ok");
  return true;
}
function ux_wipeDemoData(){
  if(!isAdmin()){ toast("Sirf Admin demo data delete kar sakta hai.", "err"); return false; }
  if(!ux_demoExists()){ toast("Koi demo data nahi hai.", ""); return false; }
  if(!confirm("Saara DEMO data delete ho jayega (demo wali entries). Asli data ko kuch nahi hoga. Continue?")) return false;
  let n = 0;
  ["products", "customers", "suppliers", "sales", "purchases", "payments"].forEach(k => {
    DB[k] = (DB[k] || []).filter(r => { if(r && r.demo){ recordDelete(r.id); n++; return false; } return true; });
  });
  log("Demo data wiped", n + " records");
  saveDB(); render();
  toast("Demo data delete ho gaya (" + n + " records).", "ok");
  return true;
}
/* Settings me Demo card (integrator: vSettings me Theme wali row me lagayein). Admin only. */
function ux_demoSettingsHtml(){
  if(!isAdmin()) return "";
  const c = ux_demoCount();
  return '<div class="card"><h3>\uD83E\uDDEA Demo Data</h3>'
    + '<p class="small mb">Naye user / training ke liye chhota sa fake dataset: 5 products, 3 customers, 2 suppliers, 3 sales, 2 purchases, 2 payments. Sab entries "Demo ..." naam se hoti hain.</p>'
    + (c.total
      ? '<p class="mb">Demo data maujood hai: <b>' + c.total + ' records</b> (products ' + c.products + ', customers ' + c.customers + ', suppliers ' + c.suppliers + ', sales ' + c.sales + ', purchases ' + c.purchases + ', payments ' + c.payments + ').</p>'
      : '<p class="mb">Abhi koi demo data nahi hai.</p>')
    + '<div class="grid2"><button class="btn btn-blue" onclick="ux_loadDemoData()" ' + (c.total ? "disabled" : "") + '>Demo Data Load Karein</button>'
    + '<button class="btn btn-red" onclick="ux_wipeDemoData()" ' + (c.total ? "" : "disabled") + '>Demo Data Delete Karein</button></div></div>';
}

/* ================= 6. ACCOUNTS / SUPPLIERS LIST FILTERS =================
   Accounts list: area/village + account category (accType) + ledger type
   (ledgerType), har filter par counts. Suppliers list: area + balance
   status (suppliers ke paas accType/ledgerType nahi hota — balance status
   hi un ki meaningful "category" hai). WS2 ledger/report views ka kaam
   yahan duplicate NAHI hai — sirf LIST filters hain.
   Integrator vAccounts/vSuppliers me lagayein (INTEGRATION E10/E11). */
function ux_accAreaCounts(){
  const m = {};
  (DB.customers || []).forEach(c => { const v = (c.village || "").trim() || "\u2014 No village \u2014"; m[v] = (m[v] || 0) + 1; });
  return m;
}
function ux_accFiltered(list){
  return (list || []).filter(c => {
    if(ux_accArea !== "all" && ((c.village || "").trim() || "\u2014 No village \u2014") !== ux_accArea) return false;
    if(ux_accType !== "all" && (c.accType || "regular") !== ux_accType) return false;
    if(ux_accLedger !== "all" && (c.ledgerType || "regular") !== ux_accLedger) return false;
    return true;
  });
}
function ux_accSetFilter(kind, val){
  if(kind === "area") ux_accArea = val;
  else if(kind === "type") ux_accType = val;
  else if(kind === "ledger") ux_accLedger = val;
  render();
}
function ux_accClearFilters(){ ux_accArea = "all"; ux_accType = "all"; ux_accLedger = "all"; render(); }
function ux_accFilterRow(){
  const areas = ux_accAreaCounts();
  const n = DB.customers.length;
  const nType = t => DB.customers.filter(c => (c.accType || "regular") === t).length;
  const nLed = t => DB.customers.filter(c => (c.ledgerType || "regular") === t).length;
  const areaOpts = Object.keys(areas).sort().map(v => '<option value="' + esc(v) + '"' + (ux_accArea === v ? " selected" : "") + '>' + esc(v) + ' (' + areas[v] + ')</option>').join("");
  const any = ux_accArea !== "all" || ux_accType !== "all" || ux_accLedger !== "all";
  return '<div class="toolbar">'
    + '<label style="margin:0">Area:</label><select style="max-width:220px" onchange="ux_accSetFilter(\'area\',this.value)"><option value="all">Sab areas (' + n + ')</option>' + areaOpts + '</select>'
    + '<label style="margin:0">Type:</label><select style="max-width:190px" onchange="ux_accSetFilter(\'type\',this.value)"><option value="all">Sab types (' + n + ')</option><option value="regular"' + (ux_accType === "regular" ? " selected" : "") + '>Regular (' + nType("regular") + ')</option><option value="credit"' + (ux_accType === "credit" ? " selected" : "") + '>Credit (' + nType("credit") + ')</option></select>'
    + '<label style="margin:0">Ledger:</label><select style="max-width:190px" onchange="ux_accSetFilter(\'ledger\',this.value)"><option value="all">Sab ledgers (' + n + ')</option><option value="regular"' + (ux_accLedger === "regular" ? " selected" : "") + '>Regular (' + nLed("regular") + ')</option><option value="season"' + (ux_accLedger === "season" ? " selected" : "") + '>Season (' + nLed("season") + ')</option></select>'
    + (any ? '<button class="btn btn-ghost btn-sm" onclick="ux_accClearFilters()">Clear filters</button>' : "")
    + '</div>';
}
function ux_supAreaCounts(){
  const m = {};
  (DB.suppliers || []).forEach(s => { const v = (s.village || "").trim() || "\u2014 No village \u2014"; m[v] = (m[v] || 0) + 1; });
  return m;
}
function ux_supFiltered(list){
  return (list || []).filter(s => {
    if(ux_supArea !== "all" && ((s.village || "").trim() || "\u2014 No village \u2014") !== ux_supArea) return false;
    if(ux_supBal !== "all"){
      const b = supBalance(s);
      if(ux_supBal === "due" && !(b > 0)) return false;
      if(ux_supBal === "advance" && !(b < 0)) return false;
      if(ux_supBal === "clear" && b !== 0) return false;
    }
    return true;
  });
}
function ux_supSetFilter(kind, val){
  if(kind === "area") ux_supArea = val;
  else if(kind === "bal") ux_supBal = val;
  render();
}
function ux_supClearFilters(){ ux_supArea = "all"; ux_supBal = "all"; render(); }
function ux_supFilterRow(){
  const areas = ux_supAreaCounts();
  const n = DB.suppliers.length;
  const nBal = k => DB.suppliers.filter(s => { const b = supBalance(s); return k === "due" ? b > 0 : k === "advance" ? b < 0 : b === 0; }).length;
  const areaOpts = Object.keys(areas).sort().map(v => '<option value="' + esc(v) + '"' + (ux_supArea === v ? " selected" : "") + '>' + esc(v) + ' (' + areas[v] + ')</option>').join("");
  const any = ux_supArea !== "all" || ux_supBal !== "all";
  return '<div class="card mb"><div class="toolbar" style="margin-bottom:0">'
    + '<label style="margin:0">Area:</label><select style="max-width:220px" onchange="ux_supSetFilter(\'area\',this.value)"><option value="all">Sab areas (' + n + ')</option>' + areaOpts + '</select>'
    + '<label style="margin:0">Balance:</label><select style="max-width:220px" onchange="ux_supSetFilter(\'bal\',this.value)"><option value="all">Sab (' + n + ')</option><option value="due"' + (ux_supBal === "due" ? " selected" : "") + '>Dena hai (' + nBal("due") + ')</option><option value="advance"' + (ux_supBal === "advance" ? " selected" : "") + '>Advance (' + nBal("advance") + ')</option><option value="clear"' + (ux_supBal === "clear" ? " selected" : "") + '>Clear (' + nBal("clear") + ')</option></select>'
    + (any ? '<button class="btn btn-ghost btn-sm" onclick="ux_supClearFilters()">Clear filters</button>' : "")
    + '</div></div>';
}
