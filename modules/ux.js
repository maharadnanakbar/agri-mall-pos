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
let ux_supArea = "all", ux_supBal = "all", ux_supQ = "";

/* ================= 1. USER GUIDE + PER-VIEW HELP ================= */
/* Articles in simple Roman Urdu + English — har article: title, keywords
   (search ke liye), steps (numbered), tip (optional). */
const UX_ARTICLES = [
  {id:"whatsnew", title:"Nayi cheezein (v1.3.1) — What's new in v1.3.1",
   keywords:"nayi new v1.3.1 batch fefo preview reminder merge alias backup search sidebar new sale naam title low stock",
   steps:["Batch / FEFO preview — New Sale me product chunte hi dikhta hai ke kaunsi batch (kis cost par) pehle bikegi — save karne se pehle hi pata chal jata hai. FEFO ka matlab: jo batch pehle expire hogi, wo pehle bikegi.",
    "Udhaar reminders — Dashboard par Udhaar Reminders card me overdue promises ki list banti hai, WhatsApp message pehle se likha hua milta hai — aap khud Send dabate hain, app khud kabhi message nahi bhejta.",
    "Product Merge + aliases — ek hi product do suppliers se alag naam se aaye to Inventory me Merge Products dabayein (sirf Admin): stock aur batches ek ho jate hain, purane naam alias ban kar search me milte rehte hain.",
    "Daily auto-backup — rozana ek backup file khud banti hai (Desktop par silent, web par reminder). Settings > Backup & Restore me Daily auto-backup tick honi chahiye.",
    "Search bars har jagah — Purchases, Price List, Activity Log, Stock, Cash Book, Day Book aur baki views me bhi search box aa gaya hai; Ctrl+K se poori app me search karein.",
    "Sidebar tartib — New Sale ab sidebar me doosre number par hai; tabs rozana istemal ke hisab se lage hain, kam istemal wale / Admin items (Logs, Users, Settings, Guide) neeche hain.",
    "Product naam Title Case — har product ka naam ab Title Case me dikhta hai (jaise 'Sona DAP', 'Sulphur 80% WG 1 Kg'). Inventory me naam badlein to purani sale, purchase aur hold me bhi wohi naam aa jata hai.",
    "Low Stock rule — Sale OFF product ab Low Stock list me nahi aata; wo bechna band hai, is liye dobara mangwane ka alert bhi nahi aata."],
   tip:"Ye sab v1.3.1 me naya hai — purana data bilkul waisa hi rehta hai, kuch nahi badalta."},
  {id:"shortcuts", title:"Keyboard shortcuts — F1 se F12, Ctrl+K aur baki",
   keywords:"shortcut keyboard f1 f2 f3 f4 f5 f6 f7 f8 f9 f10 f11 f12 ctrl k enter save",
   steps:["Views kholne ke liye: F1 Dashboard, F2 New Sale, F3 Sales, F4 Payments, F5 Inventory, F6 Purchases, F7 Suppliers, F8 Reports, F9 Settings, F10 Accounts (Khata), F11 Recovery (Udhaar Recovery). Ye keys app me kahin se bhi chalti hain — kisi field me type karte waqt bhi.",
    "F12 Sync Now — sheet / license server se data layein + bhejein (Settings me Abhi Sync Karein button bhi yehi kaam karta hai).",
    "Ctrl+K — global search box khulta hai (us par focus aa jata hai aur likha text select ho jata hai); product, sale, customer, supplier, payment — sab dhoondein. Search me upar/neeche arrow se chunein, Enter se kholein.",
    "New Sale me: Ctrl+Enter — sale save karein. 1 Cash, 2 Bank, 3 Credit, 4 Split — payment method badlein; ye 1-4 keys sirf New Sale me chalti hain, aur sirf tab jab aap kisi field me type na kar rahe hon.",
    "Alt+H — amounts chhupayein / dikhayein. Ctrl+S — data save karein. Esc — khula hua popup / modal band karein (kahin se bhi). Tab — agla button / field. Enter — daba hua button."],
   tip:"F12 dabane se pehle Settings me koi unsaved change ho to wo pehle save ho jati hai — kuch zaya nahi hota."},
  {id:"start", title:"Shuruaat — pehli dafa app kaise set karein (Getting started)",
   keywords:"setup shuruaat start pehli dafa shop name pin licence",
   steps:["Pehli dafa app kholein to Welcome screen aayegi — license key likh kar Activate dabayein, phir Setup screen aayegi: Shop Name, Phones, Address aur Dealer Licence Number likhein, phir apna Admin username + password banayein aur Save dabayein.",
    "Settings me ja kar Opening Cash likhein (dukaan me maujood naqd raqam).",
    "Inventory me ja kar apni products add karein (naam, category, unit, cost, price, stock).",
    "Accounts me apne khata customers add karein — jinko udhaar dena hai.",
    "Ab New Sale se pehla bill banayein. Har screen ke upar ? button se us screen ki madad mil jayegi."],
   tip:"Admin username + password yaad rakhein — yehi app ka lock hai. Staff ka alag username + password Users view se banayein (Admin only)."},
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
    "Total Sales, Total Profit aur har product ki sale dekhein — profit = sale rate minus asal cost (FEFO — jo batch pehle expire hogi, wo pehle bikegi).",
    "Dashboard par bhi aaj ka profit, udhaar aur Cash in Hand nazar aata hai."],
   tip:"Profit tabhi sahi hoga jab purchase cost sahi likhi ho — cost ghalat ho to profit bhi ghalat niklega."},
  {id:"backup", title:"Backup kaise lein — Take a backup",
   keywords:"backup save data mehfooz restore drive daily auto",
   steps:["Upar Backup Now button dabayein — PC par backup file Documents/Agri Mall POS/backups me save ho jati hai (download nahi hoti), web par file download ho jayegi.",
    "Backup file ko WhatsApp (khud ko message), USB ya doosre mobile me bhi rakhein.",
    "Daily auto-backup ON ho (Settings > Backup & Restore) to rozana backup khud ho jata hai — Desktop par silent file banti hai, web par ek dafa reminder aata hai. Aik din miss ho jaye to upar warning banner aa jata hai.",
    "Google Drive backup ke liye Settings me Drive folder ka path save karein, phir Backup to Drive dabayein (Drive for Desktop PC par installed hona chahiye).",
    "Restore ke liye Settings > Backup & Restore me backup file chunein (sirf Admin). Pehle maujooda data ka safety backup khud ban jata hai."],
   tip:"Backup file ke baghair laptop kharab ya chori hone par data wapas NAHI mil sakta — roz backup lein."},
  {id:"sync", title:"Phone aur PC sync kaise karein — Sync phone & PC",
   keywords:"sync sheet google phone mobile laptop sync central",
   steps:["Settings > Sync me Central Sync chuna hua hai to kuch nahi karna — license active hai to sync khud on hai. Apni Google Sheet use karni ho to 'Apni Google Sheet (advanced)' chunein, Web App URL likhein aur Auto-sync ON karein, phir Save Settings dabayein.",
    "Abhi Sync Karein dabayein — pehle server/sheet se naya data aayega, phir aapka data upar jayega.",
    "Phone par bhi wahi license key se activate karein — sale phone par karein, PC par khud aa jayegi (aur ulta bhi). Ek key se 2 devices (PC + phone) chalte hain.",
    "Apni Sheet mode me Test Connection se check karein ke sheet se rabta ho raha hai.",
    "Net na ho to koi baat nahi — data device me mehfooz rehta hai, net aate hi sync ho jata hai."],
   tip:"Central Sync free hai — koi setup, koi Client ID nahi chahiye."},
  {id:"license", title:"License aur Offline — net band ho to kya hoga (License & offline)",
   keywords:"license key offline net internet grace billing lock activate",
   steps:["Pehli dafa app kholein to Welcome screen par license key likh kar Activate dabayein — is ke liye ek dafa internet chahiye.",
    "Activate hone ke baad key aap ke device par save ho jati hai — har dafa internet ki zaroorat nahi.",
    "Net band ho to app 7 din tak poori chalti hai (billing, sale, stock — sab). Data device par mehfooz rehta hai.",
    "7 din se zyada net na ho to 1-year license par billing band ho jayegi (lock) — purana data phir bhi dekh sakte hain. Lifetime license par billing kabhi band nahi hoti, net ho ya na ho. Net aate hi license khud check ho jata hai.",
    "Sync bhi aisa hi hai — net na ho to data device me rehta hai, net aate hi phone aur PC khud sync ho jate hain.",
    "License dobara check karni ho to Settings > License me 'License dobara check karein' dabayein."],
   tip:"Roz ka backup phir bhi lein — backup aap ke data ki hifazat hai, license ka us se koi lena dena nahi."},
  {id:"payments", title:"Payment In / Out aur kharcha — Payments & expenses",
   keywords:"payment in out kharcha expense paisa wasool dena",
   steps:["Payment In: customer se udhaar wasool ho to Payment In dabayein, account chunein, raqam aur method likhein.",
    "Payment Out: supplier ko payment ya dukaan ka kharcha ho to Payment Out dabayein.",
    "Kharcha ho to Expense For chunein — Shop ya Home — aur category chunein (Electricity, Fee, Groceries...).",
    "Khata clients ki payments kharcha NAHI hoti — sirf Shop/Home wali Payment Out expense me gin-ti hai."],
   tip:"Dasti Advance (kisi ko di gayi raqam jo wapas aani hai) kharcha nahi hai — wo alag card me 'Wapis aana baqi' dikhta hai."},
  {id:"inventory", title:"Stock, expiry aur Sale OFF — Inventory & expiry",
   keywords:"inventory stock expiry khatam sale off low alert batch naam rename",
   steps:["Sidebar se Inventory kholein — har product ka stock, cost, price aur category nazar aayegi.",
    "Product par click kar ke Edit karein: price, stock alert qty, expiry date.",
    "Expiry Alert card (Dashboard) batata hai ke agle 30 din me kya expire ho raha hai — pehle wo bechein (FEFO).",
    "Jo product abhi nahi bechna, us ka Sale OFF kar dein — wo bill me nahi aayega.",
    "Sale OFF product Low Stock list me nahi aata — wo bechna band hai, is liye dobara mangwane ka alert nahi aata.",
    "Stock kam ho to Low Stock list me nazar aayega — waqt par order karein.",
    "Product ka naam sirf Inventory me badlein — naam badalte hi purani sale, purchase aur hold me bhi wohi naam aa jayega. Naam kisi aur jagah se nahi badalta."],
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
  "maroon":  {label:"Maroon",        green:"#7f1d1d", dark:"#450a0a", light:"#fee2e2", xl:"#fef2f2", amber:"#92400e", amberL:"#fef3c7"},
  "teal":    {label:"Teal",          green:"#0f766e", dark:"#134e4a", light:"#ccfbf1", xl:"#f0fdfa", amber:"#b45309", amberL:"#fef3c7"},
  "navy":    {label:"Navy",          green:"#1f3a5f", dark:"#111f30", light:"#d9e4f0", xl:"#f2f6fa", amber:"#b45309", amberL:"#fef3c7"},
  "slate":   {label:"Slate",         green:"#334155", dark:"#0f172a", light:"#e2e8f0", xl:"#f8fafc", amber:"#a86a12", amberL:"#fdf3e3"},
  "olive":   {label:"Olive",         green:"#4d7c0f", dark:"#365314", light:"#ecfccb", xl:"#f7fee7", amber:"#92400e", amberL:"#fef3c7"},
  "coffee":  {label:"Coffee",        green:"#6f4e37", dark:"#3e2a1e", light:"#ede0d4", xl:"#f7f1ea", amber:"#a86a12", amberL:"#fdf3e3"}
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
  if(typeof License!=="undefined" && !License.requireBilling()) return;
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
  return "AgriMallPOS-drive-backup-" + d.getFullYear() + p(d.getMonth() + 1) + p(d.getDate()) + "-" + p(d.getHours()) + p(d.getMinutes()) + ".json";
}
function ux_driveStatusText(){
  const t = DB.settings.lastDriveAt;
  return t ? ("Aakhri Drive backup: " + fmtDateTime(t)) : "Abhi Drive backup nahi hua";
}
function ux_driveBackup(auto){
  if(!auto && !isAdmin()){ toast("Sirf Admin Drive backup kar sakta hai.", "err"); return Promise.resolve(false); }
  const dir = (DB.settings.driveFolderPath || "").trim();
  if(!dir){ if(!auto) toast("Pehle Settings me Google Drive folder ka path save karein.", "err"); return Promise.resolve(false); }
  const fname = ux_driveFileName();
  const content = JSON.stringify(backupPayload());
  const done = function(where){
    DB.settings.lastDriveAt = Date.now(); log("Drive backup taken", where); saveDB();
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
  DB.settings.lastDriveAt = Date.now(); log("Drive backup downloaded", fname); saveDB();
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
  {id:"pest-stock", cat:"Pesticide", kind:"stock", title:"Pesticide Stock Register", desc:"Maujooda pesticide + weedicide stock — batch, MFG, expiry ke saath."},
  {id:"pest-sale",  cat:"Pesticide", kind:"sale",  title:"Pesticide Sale Register",  desc:"Pesticide + weedicide ki sales — period ke hisab se."},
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
/* Register mein category match — Pesticide register mein Weedicide bhi shaamil hai:
   record/inspection ke liye weedicide bhi pesticide (plant protection) hi hai,
   dukaan ki category alag honay se register se bahar nahi hona chahiye. */
function ux_regCatMatch(pcat, cat){
  if(pcat === cat) return true;
  return cat === "Pesticide" && pcat === "Weedicide";
}
function ux_regStockRows(cat){
  const rows = []; let totQty = 0, totVal = 0, i = 0;
  (DB.products || []).filter(p => ux_regCatMatch(p.category || "", cat)).forEach(p => {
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
        if(!ux_regCatMatch(ux_regCatOfItem(it), cat)) return;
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
  saveDB(); // print log persist karein — warna log() sirf memory me rehta hai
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
   loadDemoData(): poori shop jaisa realistic demo dataset — 20 products,
   12 customers, 7 suppliers, 6 companies, 1 warehouse, 24 sales, 12
   purchases, 35 payments, 4 cheques, 4 journals, 2 stock transfers,
   3 holds, 6 temp-ledger entries, 2 parked sales, 2 staff users,
   4 login-history entries — kul 144 records, sab demo:true.
   Naam/gaaon/rates asal dukaano jaisi hain (Sona Urea, DAP, losan seed,
   Lambda spray waghera) taake kharidne wala har function check aur
   dikha sake. Dates hamesha seed-time se relative hoti hain (aaj - N
   din, pichhle ~60 din mein phaili hui) — demo hamesha taaza lagta hai
   aur dashboard (7-day chart, totals, alerts) kabhi khaali nahi hota.
   Balances consistent hain: khata/supplier/cash sales + payments +
   journals se bante hain (Cash in Hand positive rehta hai).
   Dobara load karne par duplicate NAHI banta (ux_demoExists guard).
   Demo purchases mix hain (received/partial/ordered — receive flow demo
   karne ke liye); demo sales history records hain — stock FIFO se nahi
   kat-ti (stock products par seedha set hai). wipeDemoData(): sab
   demo:true records tombstones ke saath delete — asli data ko kuch
   nahi hota. Demo staff login: demo.cashier / demo1234 aur
   demo.helper / demo1234 (donon Staff role). */
var ux_DEMO_KEYS = ["products", "customers", "suppliers", "companies", "warehouses", "sales", "purchases", "payments", "cheques", "journals", "stockTransfers", "holds", "tempLedger", "parked", "users", "loginHistory"];
function ux_demoCount(){
  const out = {};
  ux_DEMO_KEYS.forEach(k => {
    out[k] = (DB[k] || []).filter(r => r && r.demo).length;
  });
  out.total = Object.keys(out).reduce((a, k) => a + out[k], 0);
  return out;
}
function ux_demoExists(){ return ux_demoCount().total > 0; }
function ux_loadDemoData(){
  if(typeof License!=="undefined" && !License.requireBilling()) return false;
  if(!isAdmin()){ toast("Sirf Admin demo data load kar sakta hai.", "err"); return false; }
  if(ux_demoExists()){ toast("Demo data pehle se maujood hai — dobara load nahi hoga.", "err"); return false; }
  const t = Date.now();
  // Relative dates: D(n) = aaj se n din pehle (n negative = mustaqbil).
  const D = (n) => { const d = new Date(); d.setDate(d.getDate() - n); return todayStr(d); };
  const T = (daysAgo, hh, mm) => { const d = new Date(); d.setDate(d.getDate() - daysAgo); d.setHours(hh || 10, mm || 0, 0, 0); return d.getTime(); };
  let dSeq = 0;
  const dUid = (p) => uid(p) + "-" + (++dSeq); // load ke andar guaranteed-unique ids
  const invSeq = {}, rcptSeq = {};
  const invNo = (ds) => { const k = ds.replace(/-/g, ""); invSeq[k] = (invSeq[k] || 0) + 1; return "INV-" + k + "-" + String(invSeq[k]).padStart(4, "0"); };
  const rcptNo = (ds) => { const k = ds.replace(/-/g, ""); rcptSeq[k] = (rcptSeq[k] || 0) + 1; return "INV-RCPT-" + k + "-" + String(rcptSeq[k]).padStart(4, "0"); };

  // ---- Companies (6) ----
  const cmps = [
    ["Sona Fertilizers", "national", "fertilizer", "0300-1112233", "Layyah"],
    ["FFC", "national", "fertilizer", "0300-2223344", "Layyah"],
    ["Engro Fertilizers", "multinational", "fertilizer", "0300-3334455", "Multan"],
    ["Agronic Pakistan", "national", "pesticide", "0300-4445566", "Lahore"],
    ["Jalandhar Seeds", "national", "seed", "0300-5556677", "Okara"],
    ["Agri Friend International", "national", "other", "0300-6667788", "Faisalabad"]
  ].map(c => ({id:dUid("cmp"), ts:t, name:c[0], type:c[1], category:c[2], phone:c[3], address:c[4], demo:true}));

  // ---- Extra warehouse (Shop + Godown seed mein pehle se hain) ----
  const kotlaWh = {id:dUid("wh"), name:"Kotla Godown", type:"godown", address:"Mouza Kotla, Layyah", active:true, ts:t, demo:true};
  const whId = (w) => w === "godown" ? "wh-godown" : (w === "kotla" ? kotlaWh.id : "wh-shop");

  // ---- Suppliers (7) — manufacturer/purchase naam INHI se milne chahiye
  // (warna syncSuppliers() bina demo flag ke phantom supplier bana dega). ----
  const supDef = [
    ["Sona Fertilizers", "0300-1112233", "Main Bazaar, Layyah", "Layyah", 0, "owed", ""],
    ["FFC", "0300-2223344", "FFC Depot, Layyah", "Layyah", 0, "owed", ""],
    ["Engro Fertilizers", "0300-3334455", "Multan Road", "Multan", 0, "owed", ""],
    ["Agronic Pakistan", "0300-4445566", "Lahore", "Lahore", 0, "owed", ""],
    ["Jalandhar Seeds", "0300-5556677", "Okara", "Okara", 0, "owed", ""],
    ["Agri Friend International", "0300-6667788", "Faisalabad", "Faisalabad", 5000, "advance", "Advance diya hua hai — maal aana baqi hai"],
    ["Ch. Muhammad Din (Khal)", "0300-7778899", "Grain Market, Layyah", "Layyah", 0, "owed", "Khal ka supplier"]
  ];
  const sups = supDef.map(sd => ({id:dUid("sup"), ts:t, name:sd[0], phone:sd[1], address:sd[2], cnic:"", village:sd[3], guarantor:"", opening:sd[4], openingDir:sd[5], notes:sd[6], demo:true}));

  // ---- Products (20) ----
  // [name, sku, category, supplierIdx, unit, cost, price, alertQty, priority, batches]
  // batch: [qty, cost, dateAgo, expiryDays(null=koi expiry nahi, negative=expired), batchNo, warehouse, ref, origQty]
  const prodDef = [
    ["Sona Urea", "UREA-SONA-50", "Fertilizer", 0, "bag", 4200, 4500, 5, "high", [[12, 4200, 30, null, "SU-2411", "shop"], [10, 4150, 8, null, "SU-2411", "shop", "transfer from Godown"], [20, 4150, 45, null, "SU-2409", "godown", null, 30]]],
    ["Sona DAP", "DAP-SONA-50", "Fertilizer", 0, "bag", 11500, 12000, 3, "high", [[18, 11500, 18, null, "DAP-2412", "shop"]]],
    ["Engro NP", "NP-ENG-50", "Fertilizer", 2, "bag", 7200, 7600, 3, "medium", [[12, 7200, 15, null, "NP-2408", "shop"]]],
    ["Engro SOP", "SOP-ENG-25", "Fertilizer", 2, "bag", 6800, 7200, 3, "medium", [[8, 6800, 15, null, "SOP-2408", "shop"]]],
    ["FFC Urea", "UREA-FFC-50", "Fertilizer", 1, "bag", 4150, 4450, 5, "high", [[15, 4150, 5, null, "FU-2501", "shop"], [10, 4150, 5, null, "FU-2501", "godown"]]],
    ["Losan Seed", "SEED-LOSAN-KG", "Seed", 4, "kg", 1350, 1500, 10, "high", [[60, 1350, 12, 300, "LS-2510", "shop", null, 80], [20, 1350, 3, 300, "LS-2510", "kotla", "transfer from Shop"]]],
    ["Kapas Seed BT", "SEED-KAPAS-KG", "Seed", 4, "kg", 2800, 3200, 5, "high", [[40, 2800, 12, 240, "KP-2510", "shop"]]],
    ["Gandum Seed Akbar 19", "SEED-GANDUM-A19", "Seed", 4, "bag", 7400, 7900, 2, "medium", [[15, 7400, 28, 200, "GA-2409", "shop"]]],
    ["Canola Seed", "SEED-CANOLA-KG", "Seed", 4, "kg", 950, 1100, 10, "medium", [[60, 950, 28, 280, "CN-2409", "shop"]]],
    ["Makai Seed", "SEED-MAKAI-BAG", "Seed", 4, "bag", 9800, 10500, 2, "medium", [[6, 9800, 20, 180, "MK-2411", "shop"]]],
    ["Lambda Cyhalothrin 1L", "PES-LAMBDA-1L", "Pesticide", 3, "bottle", 1450, 1800, 5, "high", [[30, 1450, 8, 20, "LM-2501", "shop"]]],
    ["Bifenthrin 10EC 1L", "PES-BIFEN-1L", "Pesticide", 3, "bottle", 1650, 2100, 5, "medium", [[22, 1650, 8, 120, "BF-2501", "shop"]]],
    ["Glyphosate 1L", "PES-GLYPHO-1L", "Weedicide", 3, "bottle", 950, 1250, 5, "medium", [[14, 950, 8, 12, "GL-2501", "shop"]]],
    ["Pendimethalin 1L", "PES-PENDI-1L", "Weedicide", 3, "bottle", 2100, 2600, 10, "low", [[9, 2100, 35, 90, "PD-2410", "shop"]]],
    ["Paraquat 1L", "PES-PARAQ-1L", "Weedicide", 3, "bottle", 1350, 1700, 5, "low", [[4, 1350, 35, 80, "PQ-2410", "shop"]]],
    ["Imidacloprid 500ml", "PES-IMIDA-500", "Pesticide", 3, "bottle", 850, 1100, 5, "medium", [[18, 850, 35, 150, "IM-2410", "shop"]]],
    ["Sulphur 80% 1kg", "MIC-SULPHUR-1KG", "Micronutrient", 5, "packet", 650, 850, 5, "low", [[3, 650, 22, -5, "SF-2411", "shop"]]],
    ["Zinc Sulphate 5kg", "MIC-ZINC-5KG", "Micronutrient", 5, "bag", 1800, 2200, 3, "medium", [[11, 1800, 22, 60, "ZN-2411", "shop"]]],
    ["Khal Binola", "FEED-KHALB-KG", "Animal Feed", 6, "kg", 95, 120, 20, "medium", [[240, 95, 55, null, "KB-2408", "godown"]]],
    ["Khal Sarson", "FEED-KHALS-KG", "Animal Feed", 6, "kg", 110, 110, 10, "low", [[60, 110, 55, null, "KS-2408", "godown"]]]
  ];
  const mkBatch = (b) => ({id:dUid("bt"), qty:b[0], origQty:(b[7] !== undefined ? b[7] : b[0]), cost:b[1], date:D(b[2]), ref:b[6] || "opening balance", expiry:(b[3] === null || b[3] === undefined) ? "" : D(-b[3]), batchNo:b[4] || "", mfg:D(b[2] + 30), warehouseId:whId(b[5])});
  const prods = prodDef.map(pd => {
    const batches = pd[9].map(mkBatch);
    const stock = batches.reduce((a, b) => a + Number(b.qty), 0);
    return {id:dUid("prd"), ts:t, name:pd[0], sku:pd[1], barcode:"", category:pd[2], manufacturer:sups[pd[3]].name, companyId:(pd[3] < 6 ? cmps[pd[3]].id : ""), unit:pd[4], cost:pd[5], price:pd[6], stock:stock, batches:batches, alertQty:pd[7], priority:pd[8], batchNo:batches[0].batchNo, mfg:"", exp:batches[0].expiry, notes:"", active:true, demo:true};
  });

  // ---- Customers (12) ----
  // [name, phone, village, cnic, guarantor, accType, ledgerType, creditLimit, promiseOffset(aaj se din; null=koi waada nahi), markupRate, opening, openingDir, notes, seasonCloses]
  const cusDef = [
    ["Muhammad Ahmed", "0301-2345678", "Chak 173 TDA", "32102-1234567-1", "Ghulam Hussain", "credit", "regular", 100000, -5, 0, 0, "owed", ""],
    ["Ghulam Hussain", "0302-3456789", "Chak 174 TDA", "", "", "credit", "season", 150000, 10, 0, 0, "owed", ""],
    ["Allah Dita", "0303-4567890", "Chak 173 TDA", "", "", "regular", "regular", 0, null, 0, 0, "owed", ""],
    ["Muhammad Ramzan", "0304-5678901", "Basti Allah Bakhsh", "", "Muhammad Ahmed", "credit", "regular", 75000, 0, 0, 0, "owed", ""],
    ["Abdul Sattar", "0305-6789012", "Chak 172 TDA", "32102-7654321-3", "", "credit", "season", 120000, 20, 0, 0, "owed", "", [{date:D(45), ts:T(45, 11, 0), balanceBefore:62000, settled:62000, note:"Rabi 2025-26 season close — poora hisab clear"}]],
    ["Muhammad Ashraf", "0306-7890123", "Chak 180 TDA", "", "", "regular", "regular", 0, null, 0, 5000, "owed", "Purana khata — opening balance"],
    ["Imran Khan", "0307-8901234", "Chak 173 TDA", "", "", "credit", "regular", 50000, 3, 0, 0, "owed", ""],
    ["Muhammad Yousuf", "0308-9012345", "Mouza Kotla", "", "", "regular", "regular", 0, null, 0, 8000, "advance", "Advance jama hai — agli khareed mein adjust hoga"],
    ["Rana Muhammad Asif", "0309-0123456", "Chak 174 TDA", "32102-9876543-5", "Abdul Sattar", "credit", "season", 200000, -12, 0, 0, "owed", "Bara zamindar — season khata"],
    ["Muhammad Nawaz", "0310-1234567", "Chak 173 TDA", "", "", "regular", "regular", 0, null, 0, 0, "owed", ""],
    ["Shahid Mehmood", "0311-2345678", "Basti Allah Bakhsh", "", "", "credit", "regular", 30000, 7, 0, 0, "owed", ""],
    ["Muhammad Irfan", "0312-3456789", "Chak 180 TDA", "", "", "regular", "regular", 0, null, 0, 0, "owed", "Naya customer"]
  ];
  const cuss = cusDef.map(cd => ({id:dUid("cus"), ts:t, name:cd[0], phone:cd[1], village:cd[2], address:"", cnic:cd[3], guarantor:cd[4], accType:cd[5], ledgerType:cd[6], creditLimit:cd[7], promiseDate:(cd[8] === null ? "" : D(-cd[8])), markupRate:cd[9], opening:cd[10], openingDir:cd[11], notes:cd[12], seasonCloses:(cd[13] || []), demo:true}));

  // ---- Sales (24) — har din pichhle 7 din mein kam az kam 1 sale (7-day chart ke liye) ----
  // [daysAgo, customerIdx(null=walk-in), [[prodIdx, qty, rateOverride?]], {paid, method, discount(Rs), discPct, cashier}]
  const saleDef = [
    [0, 0, [[0, 2], [10, 1]], {paid:10800, method:"cash", cashier:"Bilal Ahmed"}],
    [0, 3, [[1, 1], [5, 5]], {paid:0, method:"credit", cashier:"Usman Ghani"}],
    [0, null, [[12, 2]], {paid:2500, method:"cash", cashier:"Bilal Ahmed"}],
    [1, 6, [[6, 3], [11, 1]], {paid:7000, method:"split", cashier:"Usman Ghani"}],
    [1, 2, [[2, 2]], {paid:15200, method:"cash", cashier:"Usman Ghani"}],
    [2, 1, [[7, 4], [3, 2]], {paid:20000, method:"split", discount:1000, cashier:"Bilal Ahmed"}],
    [2, null, [[18, 40]], {paid:4800, method:"cash", cashier:"Usman Ghani"}],
    [3, 8, [[0, 5], [1, 2], [10, 2]], {paid:0, method:"credit", discPct:5, cashier:"Bilal Ahmed"}],
    [3, 10, [[8, 10], [17, 1]], {paid:13200, method:"bank", cashier:"Usman Ghani"}],
    [4, 5, [[9, 2]], {paid:21000, method:"cash", cashier:"Bilal Ahmed"}],
    [4, 4, [[5, 8], [15, 2]], {paid:5000, method:"split", cashier:"Usman Ghani"}],
    [5, 9, [[4, 3], [16, 2]], {paid:15050, method:"cash", cashier:"Bilal Ahmed"}],
    [5, 0, [[13, 2], [14, 1]], {paid:0, method:"credit", cashier:"Usman Ghani"}],
    [6, 11, [[19, 20]], {paid:2200, method:"cash", cashier:"Bilal Ahmed"}],
    [6, 7, [[0, 2]], {paid:9000, method:"cash", cashier:"Usman Ghani"}],
    [9, 1, [[1, 1], [0, 3]], {paid:10000, method:"split", cashier:"Bilal Ahmed"}],
    [12, 8, [[6, 5], [12, 3]], {paid:0, method:"credit", cashier:"Usman Ghani"}],
    [15, 3, [[5, 10]], {paid:15000, method:"cash", cashier:"Bilal Ahmed"}],
    [20, 0, [[3, 3], [2, 2]], {paid:36000, method:"bank", discount:800, cashier:"Usman Ghani"}],
    [28, 4, [[7, 3]], {paid:23700, method:"cash", cashier:"Bilal Ahmed"}],
    [35, 8, [[0, 4], [1, 1]], {paid:12000, method:"split", cashier:"Usman Ghani"}],
    [42, 10, [[11, 2], [10, 1]], {paid:4000, method:"split", cashier:"Bilal Ahmed"}],
    [50, 6, [[9, 1], [8, 5]], {paid:16000, method:"cash", cashier:"Usman Ghani"}],
    [58, 1, [[0, 6]], {paid:27000, method:"cash", cashier:"Bilal Ahmed"}]
  ];
  let sSeq = 0;
  const sales = saleDef.map(sd => {
    const ds = D(sd[0]);
    const its = sd[2].map(it => { const p = prods[it[0]]; const rate = (it[2] !== undefined ? it[2] : p.price); return {pid:p.id, name:p.name, qty:it[1], unit:p.unit, rate:rate, cost:p.cost, amount:Math.round(it[1] * rate), batches:[]}; });
    const sub = its.reduce((a, x) => a + x.amount, 0);
    const o = sd[3] || {};
    const discPct = o.discPct || 0;
    const disc = (o.discount || 0) + Math.round(sub * discPct / 100);
    const total = Math.max(0, sub - disc);
    const rawPaid = Math.min(total, o.paid || 0);
    const method = o.method || (rawPaid >= total ? "cash" : "credit");
    /* Split sale hamesha poori paid hoti hai (cash hissa + bank hissa = total);
       def ki `paid` cash hissa hai — due kabhi 0 se zyada nahi hona chahiye. */
    const paid = method === "split" ? total : rawPaid;
    const cashPaid = method === "cash" ? paid : (method === "split" ? rawPaid : 0);
    const c = (sd[1] === null || sd[1] === undefined) ? null : cuss[sd[1]];
    sSeq++;
    return {id:dUid("sale"), no:invNo(ds), date:ds, ts:T(sd[0], 9 + (sSeq % 9), (sSeq * 7) % 55), customerId:c ? c.id : null, customerName:c ? c.name : "Walk-in", walkin:!c, walkinPhone:"", items:its, subtotal:sub, discount:disc, discPct:discPct, total:total, paid:paid, due:total - paid, cashPaid:cashPaid, method:method, by:"admin", cashier:o.cashier || "Bilal Ahmed", demo:true};
  });

  // ---- Purchases (12) — received / partial / ordered mix ----
  // [daysAgo, supplierIdx, [[prodIdx, qty, recQty]], {freight, labour, other, advance, status, invoiceRef, driver}]
  const purDef = [
    [2, 0, [[0, 20, 20]], {freight:1500, advance:10000, status:"received", invoiceRef:"CH-4821", driver:{name:"Allah Ditta", phone:"0300-1122334", vehicle:"Mazda Truck LEA-4521"}}],
    [5, 1, [[4, 25, 25]], {freight:2000, advance:0, status:"received", invoiceRef:"FFC-7712", driver:{name:"Muhammad Boota", phone:"0300-2233445", vehicle:"Truck GB-1188"}}],
    [8, 3, [[10, 30, 30], [11, 20, 20], [12, 15, 15]], {freight:800, advance:5000, status:"received", invoiceRef:"AGR-9034"}],
    [12, 4, [[5, 100, 100], [6, 40, 40]], {freight:3000, advance:20000, status:"received", invoiceRef:"JAL-2210", driver:{name:"Ghulam Abbas", phone:"0300-3344556", vehicle:"Mazda LXR-902"}}],
    [15, 2, [[3, 10, 10], [2, 12, 6]], {freight:2500, advance:0, status:"partial", invoiceRef:"ENG-5519"}],
    [18, 0, [[1, 15, 0]], {freight:2000, advance:0, status:"ordered", invoiceRef:"CH-4855"}],
    [22, 5, [[17, 10, 10], [16, 20, 20]], {freight:500, advance:0, status:"received", invoiceRef:"AFI-3310"}],
    [28, 4, [[7, 20, 20], [8, 60, 60]], {freight:3000, advance:10000, status:"received", invoiceRef:"JAL-2245", driver:{name:"Muhammad Boota", phone:"0300-2233445", vehicle:"Truck GB-1188"}}],
    [35, 3, [[13, 10, 0], [14, 10, 0], [15, 20, 0]], {freight:600, advance:0, status:"ordered", invoiceRef:"AGR-9102"}],
    [42, 0, [[0, 15, 15]], {freight:1200, advance:0, status:"received", invoiceRef:"CH-4890"}],
    [48, 1, [[4, 10, 6]], {freight:1000, advance:0, status:"partial", invoiceRef:"FFC-7755"}],
    [55, 6, [[18, 300, 300], [19, 100, 100]], {freight:800, advance:5000, status:"received", invoiceRef:"KD-1120"}]
  ];
  const purs = purDef.map(pd => {
    const ds = D(pd[0]);
    const s = sups[pd[1]];
    const o = pd[3] || {};
    const its = pd[2].map(it => { const p = prods[it[0]]; return {name:p.name, qty:it[1], unit:p.unit, cost:p.cost, amount:Math.round(it[1] * p.cost), batchNo:(p.batches[0] ? p.batches[0].batchNo : ""), mfg:D(pd[0] + 60), exp:(p.batches[0] ? p.batches[0].expiry : ""), recQty:(it[2] === undefined ? it[1] : it[2])}; });
    const gt = its.reduce((a, x) => a + x.amount, 0);
    const landed = (o.freight || 0) + (o.labour || 0) + (o.other || 0);
    const total = gt + landed;
    const adv = Math.min(total, o.advance || 0);
    return {id:dUid("pur"), date:ds, ts:T(pd[0], 11, 0), supplier:s.name, phone:s.phone, invoiceRef:o.invoiceRef || "", driver:o.driver || {name:"", phone:"", vehicle:""}, items:its, goodsTotal:gt, freight:o.freight || 0, labour:o.labour || 0, otherCost:o.other || 0, landed:landed, total:total, advance:adv, balance:total - adv, status:o.status || "received", by:"admin", demo:true};
  });

  // ---- Payments (35) ----
  let pSeq = 0;
  const mkPay = (daysAgo, type, kind, amount, o) => {
    o = o || {};
    const ds = D(daysAgo);
    const acc = o.account || null;
    pSeq++;
    return {id:dUid("pay"), no:rcptNo(ds), date:ds, ts:T(daysAgo, 10 + (pSeq % 8), (pSeq * 11) % 55), type:type, kind:kind, amount:amount, method:o.method || "cash", status:o.status || "cleared", accountId:acc ? acc.id : "", accountName:acc ? acc.name : (o.accountName || ""), category:o.category || "", expFor:o.expFor || "", ref:o.ref || "", purpose:o.purpose || "", notes:o.notes || "", by:"admin", demo:true};
  };
  const pays = [];
  // Customer wasooli (6)
  [[2, 0, 3000, "cash", "Udhaar ki qist", ""], [1, 1, 15000, "bank", "Udhaar adaigi (bank transfer)", "TRF-88210"], [4, 3, 4500, "cash", "Udhaar ki qist", ""], [6, 8, 20000, "cash", "Udhaar adaigi", ""], [10, 4, 9200, "cash", "Poora khata clear", ""], [3, 6, 4700, "cash", "Poora khata clear", ""]].forEach(r => pays.push(mkPay(r[0], "in", "customer", r[2], {account:cuss[r[1]], method:r[3], purpose:r[4], ref:r[5]})));
  // Supplier adaigi (14 — zyada tar bank, taake Cash in Hand positive rahe)
  [[4, 0, 100000, "bank", "Sona Fertilizers ko adaigi", "TRF-88101"], [10, 0, 80000, "bank", "Sona Fertilizers ko adaigi", "TRF-88154"], [25, 0, 50000, "bank", "Sona Fertilizers ko adaigi", ""], [7, 1, 105750, "bank", "FFC ko poori adaigi", ""], [38, 1, 20000, "bank", "FFC ko adaigi", ""], [40, 1, 22500, "cash", "FFC ko naqad adaigi", ""], [8, 2, 50000, "bank", "Engro ko adaigi", ""], [30, 2, 50000, "bank", "Engro ko adaigi", ""], [6, 3, 30000, "bank", "Agronic ko adaigi", ""], [9, 4, 100000, "bank", "Jalandhar Seeds ko adaigi", ""], [20, 4, 78000, "bank", "Jalandhar Seeds ko adaigi", ""], [30, 4, 100000, "bank", "Jalandhar Seeds ko adaigi", ""], [23, 5, 31500, "bank", "Agri Friend ko poori adaigi", ""], [50, 6, 15000, "cash", "Muhammad Din ko naqad adaigi", ""]].forEach(r => pays.push(mkPay(r[0], "out", "supplier", r[2], {account:sups[r[1]], method:r[3], purpose:r[4], ref:r[5]})));
  // Supplier se wapsi (1)
  pays.push(mkPay(5, "in", "supplier", 2000, {account:sups[5], method:"cash", purpose:"Advance wapsi — Agri Friend"}));
  // Shop kharcha (5) + Home kharcha (3) — aaj ke din donon taraf 1-1 (dashboard "Aaj ka Kharcha" ke liye)
  [[0, "Electricity", 3500, "Bijli ka bill"], [2, "Transport", 2200, "Maal ki transport — Layyah se"], [5, "Mazdoori", 1500, "Bori utarne ki mazdoori"], [12, "Repair", 4500, "Tarazu ki repair"], [20, "Stationery", 800, "Bill book + stationery"]].forEach(r => pays.push(mkPay(r[0], "out", "customer", r[2], {category:r[1], expFor:"Shop", purpose:r[3]})));
  [[0, "Groceries", 2800, "Ghar ka rashan"], [3, "Medicine", 1200, "Dawai"], [15, "Fee", 5000, "Bachon ki school fee"]].forEach(r => pays.push(mkPay(r[0], "out", "customer", r[2], {category:r[1], expFor:"Home", purpose:r[3]})));
  // Dasti Advance — out + hissa wapsi (ye kharcha NAHI hai)
  pays.push(mkPay(7, "out", "customer", 10000, {category:"Dasti Advance", accountName:"Bilal Ahmed (Staff)", purpose:"Bilal Ahmed ko dasti advance"}));
  pays.push(mkPay(1, "in", "customer", 4000, {category:"Dasti Advance", accountName:"Bilal Ahmed (Staff)", purpose:"Bilal Ahmed se dasti wapsi"}));
  // Cheque wali payments (3) — chequeId neeche lagti hai
  const chqPay1 = mkPay(2, "in", "customer", 30000, {account:cuss[8], method:"cheque", status:"pending", ref:"Cheque 88410237 (HBL)", purpose:"Cheque received (pending clear)"});
  const chqPay2 = mkPay(10, "in", "customer", 18500, {account:cuss[1], method:"cheque", status:"cleared", ref:"Cheque 77120845 (UBL)", purpose:"Cheque received (pending clear)"});
  const chqPay3 = mkPay(1, "out", "supplier", 40000, {account:sups[3], method:"cheque", status:"pending", ref:"Cheque 55219034 (MCB)", purpose:"Cheque issued (pending clear)"});
  pays.push(chqPay1, chqPay2, chqPay3);
  // Hold advance (1) — hold neeche banta hai
  const holdAdvPay = mkPay(1, "in", "customer", 5000, {account:cuss[3], method:"cash", purpose:"Hold advance", notes:"Hold booking advance"});
  pays.push(holdAdvPay);

  // ---- Cheques (4) — pending / cleared / bounced ----
  const chqs = [
    {id:dUid("chq"), partyId:cuss[8].id, partyName:cuss[8].name, partyType:"customer", direction:"in", bank:"HBL", chequeNo:"88410237", amount:30000, issueDate:D(2), dueDate:D(-5), status:"pending", linkedPaymentId:chqPay1.id, note:"", ts:T(2, 10, 0), demo:true},
    {id:dUid("chq"), partyId:sups[3].id, partyName:sups[3].name, partyType:"supplier", direction:"out", bank:"MCB", chequeNo:"55219034", amount:40000, issueDate:D(1), dueDate:D(-12), status:"pending", linkedPaymentId:chqPay3.id, note:"", ts:T(1, 10, 0), demo:true},
    {id:dUid("chq"), partyId:cuss[1].id, partyName:cuss[1].name, partyType:"customer", direction:"in", bank:"UBL", chequeNo:"77120845", amount:18500, issueDate:D(10), dueDate:D(3), status:"cleared", linkedPaymentId:chqPay2.id, note:"", clearedAt:T(3, 14, 0), ts:T(10, 10, 0), demo:true},
    {id:dUid("chq"), partyId:cuss[0].id, partyName:cuss[0].name, partyType:"customer", direction:"in", bank:"HBL", chequeNo:"88410912", amount:25000, issueDate:D(15), dueDate:D(8), status:"bounced", linkedPaymentId:null, note:"Cheque bounce ho gaya — bank ne wapas kar diya", ts:T(15, 10, 0), demo:true}
  ];
  chqPay1.chequeId = chqs[0].id; chqPay3.chequeId = chqs[1].id; chqPay2.chequeId = chqs[2].id;

  // ---- Journals (4) — khata transfer, cash adjustment, advance wapsi ----
  const jrns = [
    {id:dUid("jrn"), date:D(18), ts:T(18, 12, 0), fromAccountId:cuss[8].id, toAccountId:cuss[0].id, amount:5000, note:"Khata transfer — Rana Asif se Muhammad Ahmed", demo:true},
    {id:dUid("jrn"), date:D(11), ts:T(11, 12, 0), fromAccountId:cuss[1].id, toAccountId:"CASH", amount:3000, note:"Cash adjustment — Ghulam Hussain", demo:true},
    {id:dUid("jrn"), date:D(15), ts:T(15, 12, 0), fromAccountId:sups[3].id, toAccountId:"CASH", amount:5000, note:"Advance wapsi — Agronic Pakistan", demo:true},
    {id:dUid("jrn"), date:D(25), ts:T(25, 12, 0), fromAccountId:"CASH", toAccountId:cuss[0].id, amount:1500, note:"Udhar adjustment — purana hisab (Ahmed)", demo:true}
  ];

  // ---- Stock transfers (2) — batch state transfer se consistent hai
  // (Urea Godown batch origQty 30 → qty 20; Losan Shop batch origQty 80 → qty 60). ----
  const trfs = [
    {id:dUid("trf"), date:D(8), ts:T(8, 9, 0), productId:prods[0].id, productName:prods[0].name, batchId:prods[0].batches[2].id, batchNo:"SU-2409", fromWarehouseId:"wh-godown", toWarehouseId:"wh-shop", qty:10, unit:"bag", cost:4150, note:"Dukaan mein stock khatam ho raha tha", by:"admin", demo:true},
    {id:dUid("trf"), date:D(3), ts:T(3, 9, 0), productId:prods[5].id, productName:prods[5].name, batchId:prods[5].batches[0].id, batchNo:"LS-2510", fromWarehouseId:"wh-shop", toWarehouseId:kotlaWh.id, qty:20, unit:"kg", cost:1350, note:"Zyada stock Kotla godown shift kiya", by:"admin", demo:true}
  ];

  // ---- Holds (3) — 2 active + 1 picked (history) ----
  const holds = [
    {id:dUid("hold"), date:D(1), ts:T(1, 15, 0), customerId:cuss[3].id, customerName:cuss[3].name, walkinPhone:"", items:[{pid:prods[1].id, name:prods[1].name, qty:2, unit:"bag", rate:12000, amount:24000}, {pid:prods[0].id, name:prods[0].name, qty:3, unit:"bag", rate:4500, amount:13500}], subtotal:37500, discount:0, total:37500, advance:5000, status:"active", notes:"Gandum ki fasal ke liye booking", advancePayId:holdAdvPay.id, by:"admin", stockDeducted:true, demo:true},
    {id:dUid("hold"), date:D(0), ts:T(0, 16, 0), customerId:null, customerName:"Walk-in", walkinPhone:"0300-9998877", items:[{pid:prods[6].id, name:prods[6].name, qty:5, unit:"kg", rate:3200, amount:16000}], subtotal:16000, discount:0, total:16000, advance:0, status:"active", notes:"", advancePayId:null, by:"admin", stockDeducted:true, demo:true},
    {id:dUid("hold"), date:D(12), ts:T(12, 14, 0), customerId:cuss[2].id, customerName:cuss[2].name, walkinPhone:"", items:[{pid:prods[5].id, name:prods[5].name, qty:10, unit:"kg", rate:1500, amount:15000}], subtotal:15000, discount:0, total:15000, advance:0, status:"picked", notes:"", advancePayId:null, by:"admin", stockDeducted:true, demo:true}
  ];

  // ---- Temp ledger (6) — chhote/aarzi hisab ----
  const tmps = [
    {id:dUid("tmp"), date:D(0), ts:T(0, 9, 0), type:"out", amount:1200, desc:"Chai + nashta (mehmaan)", by:"admin", demo:true},
    {id:dUid("tmp"), date:D(1), ts:T(1, 9, 0), type:"out", amount:3000, desc:"Bilal ko staff advance", by:"admin", demo:true},
    {id:dUid("tmp"), date:D(2), ts:T(2, 9, 0), type:"in", amount:5000, desc:"Chhoti udhaar wapsi — Imran Khan", by:"admin", demo:true},
    {id:dUid("tmp"), date:D(4), ts:T(4, 9, 0), type:"out", amount:800, desc:"Dukaan ki safai ka saman", by:"admin", demo:true},
    {id:dUid("tmp"), date:D(7), ts:T(7, 9, 0), type:"in", amount:2500, desc:"Khal ki chhoti sale — naqad", by:"admin", demo:true},
    {id:dUid("tmp"), date:D(10), ts:T(10, 9, 0), type:"out", amount:1500, desc:"Bijli mistri ko diya", by:"admin", demo:true}
  ];

  // ---- Parked sales (2) — adhoore bill ----
  const parked = [
    {id:dUid("park"), ts:T(0, 13, 30), date:D(0), customerId:cuss[6].id, customerName:cuss[6].name, walkin:false, walkinName:"", walkinPhone:"", cashier:"Bilal Ahmed", items:[{pid:prods[0].id, name:prods[0].name, unit:"bag", qty:2, rate:4500}, {pid:prods[10].id, name:prods[10].name, unit:"bottle", qty:1, rate:1800}], discount:0, discMode:"rs", method:"cash", tendered:0, cashPart:0, demo:true},
    {id:dUid("park"), ts:T(0, 11, 15), date:D(0), customerId:null, customerName:"", walkin:true, walkinName:"", walkinPhone:"0300-1231234", cashier:"Usman Ghani", items:[{pid:prods[5].id, name:prods[5].name, unit:"kg", qty:3, rate:1500}], discount:200, discMode:"rs", method:"cash", tendered:0, cashPart:0, demo:true}
  ];

  // ---- Demo staff users (2) — Staff role, password demo1234 ----
  const du1 = (typeof usr_createUser === "function") ? usr_createUser({username:"demo.cashier", name:"Bilal Ahmed", password:"demo1234", role:"staff"}) : {ok:false};
  const du2 = (typeof usr_createUser === "function") ? usr_createUser({username:"demo.helper", name:"Usman Ghani", password:"demo1234", role:"staff"}) : {ok:false};
  if(du1.ok && du1.user) du1.user.demo = true;
  if(du2.ok && du2.user) du2.user.demo = true;
  const logins = [];
  if(du1.ok && du1.user){
    logins.push({id:dUid("lh"), userId:du1.user.id, username:"demo.cashier", name:"Bilal Ahmed", loginAt:T(1, 9, 5), logoutAt:T(1, 18, 30), ts:T(1, 18, 30), demo:true});
    logins.push({id:dUid("lh"), userId:du1.user.id, username:"demo.cashier", name:"Bilal Ahmed", loginAt:T(0, 8, 55), logoutAt:null, ts:T(0, 8, 55), demo:true});
  }
  if(du2.ok && du2.user){
    logins.push({id:dUid("lh"), userId:du2.user.id, username:"demo.helper", name:"Usman Ghani", loginAt:T(2, 9, 10), logoutAt:T(2, 17, 45), ts:T(2, 17, 45), demo:true});
    logins.push({id:dUid("lh"), userId:du2.user.id, username:"demo.helper", name:"Usman Ghani", loginAt:T(1, 9, 0), logoutAt:T(1, 18, 0), ts:T(1, 18, 0), demo:true});
  }

  // ---- Sab DB mein daalein ----
  cmps.forEach(c => DB.companies.unshift(c));
  DB.warehouses.push(kotlaWh);
  prods.forEach(p => DB.products.unshift(p));
  cuss.forEach(c => DB.customers.unshift(c));
  sups.forEach(s => DB.suppliers.unshift(s));
  sales.forEach(s => DB.sales.unshift(s));
  purs.forEach(o => DB.purchases.unshift(o));
  pays.forEach(p => DB.payments.unshift(p));
  chqs.forEach(c => DB.cheques.unshift(c));
  jrns.forEach(j => DB.journals.unshift(j));
  trfs.forEach(tr => DB.stockTransfers.unshift(tr));
  holds.forEach(h => DB.holds.unshift(h));
  tmps.forEach(e => DB.tempLedger.unshift(e));
  parked.forEach(p => DB.parked.unshift(p));
  logins.forEach(h => DB.loginHistory.unshift(h));
  const dc = ux_demoCount();
  const summary = dc.total + " records (products " + dc.products + ", customers " + dc.customers + ", suppliers " + dc.suppliers + ", sales " + dc.sales + ", purchases " + dc.purchases + ", payments " + dc.payments + ", cheques " + dc.cheques + ", journals " + dc.journals + ", holds " + dc.holds + ", temp " + dc.tempLedger + ", parked " + dc.parked + ", users " + dc.users + ")";
  log("Demo data loaded", summary);
  saveDB(); render();
  toast("Demo data load ho gaya (" + summary + ").", "ok");
  return true;
}
function ux_wipeDemoData(){
  if(typeof License!=="undefined" && !License.requireBilling()) return false;
  if(!isAdmin()){ toast("Sirf Admin demo data delete kar sakta hai.", "err"); return false; }
  if(!ux_demoExists()){ toast("Koi demo data nahi hai.", ""); return false; }
  if(!confirm("Saara DEMO data delete ho jayega (demo wali entries). Asli data ko kuch nahi hoga. Continue?")) return false;
  let n = 0;
  ux_DEMO_KEYS.forEach(k => {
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
  const parts = [];
  ux_DEMO_KEYS.forEach(k => { if(c[k]) parts.push(k + " " + c[k]); });
  return '<div class="card"><h3>\uD83E\uDDEA Demo Data</h3>'
    + '<p class="small mb">Poori shop jaisa realistic demo dataset: 20 products, 12 customers, 7 suppliers, 24 sales, 12 purchases, 35 payments, cheques, journals, holds, temp ledger, warehouse transfers, parked sales aur 2 staff users — har function check karne ke liye. Sab entries demo:true marked hoti hain.</p>'
    + (c.total
      ? '<p class="mb">Demo data maujood hai: <b>' + c.total + ' records</b> (' + parts.join(", ") + ').</p>'
        + '<p class="small mb">Demo staff login: <b>demo.cashier / demo1234</b> aur <b>demo.helper / demo1234</b> (Staff role — staff wali permissions check karne ke liye).</p>'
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
/* Area groups canonical key (ac_normArea) se — "Chak No 173TDA", "173/TDA",
   "Chak NO 173 TDA" aik hi option ban-te hain; label sab se common raw
   spelling (ac_areaLabel) hoti hai. Koi hardcoded chak list nahi. */
function ux_areaKeyOf(v){ return (typeof ac_normArea==="function"?ac_normArea(v):String(v||"").trim().toLowerCase())||""; }
function ux_areaGroups(rows){
  const g={};
  (rows||[]).forEach(r=>{ const raw=String(r.village||"").trim(); const k=ux_areaKeyOf(raw); if(!g[k]) g[k]={key:k, raws:{}}; const lbl=raw||"\u2014 No village \u2014"; g[k].raws[lbl]=(g[k].raws[lbl]||0)+1; });
  return Object.values(g).map(x=>{
    const rs=Object.keys(x.raws).map(r=>({areaRaw:r}));
    const label=(typeof ac_areaLabel==="function"?ac_areaLabel(rs):rs[0].areaRaw);
    const count=Object.values(x.raws).reduce((a,b)=>a+b,0);
    return {key:x.key, label:label, count:count};
  }).sort((a,b)=>a.label.localeCompare(b.label));
}
function ux_accAreaCounts(){
  const m = {};
  ux_areaGroups(DB.customers || []).forEach(g => { m[g.key] = g.count; });
  return m;
}
function ux_accFiltered(list){
  return (list || []).filter(c => {
    if(ux_accArea !== "all" && ux_areaKeyOf(c.village) !== ux_accArea) return false;
    if(ux_accType !== "all" && (c.accType || "regular") !== ux_accType) return false;
    if(ux_accLedger !== "all" && (c.ledgerType || "regular") !== ux_accLedger) return false;
    return true;
  });
}
function ux_accSetFilter(kind, val){
  if(kind === "area") ux_accArea = (val === "all") ? "all" : ux_areaKeyOf(val);
  else if(kind === "type") ux_accType = val;
  else if(kind === "ledger") ux_accLedger = val;
  render();
}
function ux_accClearFilters(){ ux_accArea = "all"; ux_accType = "all"; ux_accLedger = "all"; render(); }
function ux_accFilterRow(){
  const areas = ux_areaGroups(DB.customers || []);
  const n = DB.customers.length;
  const nType = t => DB.customers.filter(c => (c.accType || "regular") === t).length;
  const nLed = t => DB.customers.filter(c => (c.ledgerType || "regular") === t).length;
  const areaOpts = areas.map(g => '<option value="' + esc(g.key) + '"' + (ux_accArea === g.key ? " selected" : "") + '>' + esc(g.label) + ' (' + g.count + ')</option>').join("");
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
  ux_areaGroups(DB.suppliers || []).forEach(g => { m[g.key] = g.count; });
  return m;
}
function ux_supFiltered(list){
  return (list || []).filter(s => {
    if(ux_supArea !== "all" && ux_areaKeyOf(s.village) !== ux_supArea) return false;
    if(ux_supBal !== "all"){
      const b = supBalance(s);
      if(ux_supBal === "due" && !(b > 0)) return false;
      if(ux_supBal === "advance" && !(b < 0)) return false;
      if(ux_supBal === "clear" && b !== 0) return false;
    }
    if(ux_supQ && ((s.name || "") + " " + (s.phone || "") + " " + (s.village || "") + " " + (s.address || "")).toLowerCase().indexOf(ux_supQ.toLowerCase()) < 0) return false;
    return true;
  });
}
function ux_supSetFilter(kind, val){
  if(kind === "area") ux_supArea = (val === "all") ? "all" : ux_areaKeyOf(val);
  else if(kind === "bal") ux_supBal = val;
  render();
}
function ux_supSearch(el){ const pos = el.selectionStart; ux_supQ = el.value; render(); keepSearchFocus("sup-search", pos); }
function ux_supClearFilters(){ ux_supArea = "all"; ux_supBal = "all"; ux_supQ = ""; render(); }
function ux_supFilterRow(){
  const areas = ux_areaGroups(DB.suppliers || []);
  const n = DB.suppliers.length;
  const nBal = k => DB.suppliers.filter(s => { const b = supBalance(s); return k === "due" ? b > 0 : k === "advance" ? b < 0 : b === 0; }).length;
  const areaOpts = areas.map(g => '<option value="' + esc(g.key) + '"' + (ux_supArea === g.key ? " selected" : "") + '>' + esc(g.label) + ' (' + g.count + ')</option>').join("");
  const any = ux_supArea !== "all" || ux_supBal !== "all" || ux_supQ !== "";
  return '<div class="card mb"><div class="toolbar" style="margin-bottom:0">'
    + '<input class="grow" id="sup-search" placeholder="Search name / phone / village..." value="' + esc(ux_supQ) + '" oninput="ux_supSearch(this)" autocomplete="off">'
    + '<label style="margin:0">Area:</label><select style="max-width:220px" onchange="ux_supSetFilter(\'area\',this.value)"><option value="all">Sab areas (' + n + ')</option>' + areaOpts + '</select>'
    + '<label style="margin:0">Balance:</label><select style="max-width:220px" onchange="ux_supSetFilter(\'bal\',this.value)"><option value="all">Sab (' + n + ')</option><option value="due"' + (ux_supBal === "due" ? " selected" : "") + '>Dena hai (' + nBal("due") + ')</option><option value="advance"' + (ux_supBal === "advance" ? " selected" : "") + '>Advance (' + nBal("advance") + ')</option><option value="clear"' + (ux_supBal === "clear" ? " selected" : "") + '>Clear (' + nBal("clear") + ')</option></select>'
    + (any ? '<button class="btn btn-ghost btn-sm" onclick="ux_supClearFilters()">Clear filters</button>' : "")
    + '</div></div>';
}
