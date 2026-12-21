#!/usr/bin/env python3
"""Build the Tauri frontend (src/index.html) from the latest v30 POS file.

Surgical approach: v30 engine stays 100% intact (tested, 310 sales live).
This script applies ONLY:
  1. <head>: Tailwind CSS link, bundled Urdu fonts, design-token overrides
  2. Topbar: Tauri drag region + window controls (visible only in Tauri)
  3. Sidebar: right side (RTL feel) + glass-pill active item (approved design)
  4. Status bar at bottom (clock, cash in hand, backup state, version)
  5. Bridge JS: Tauri backup (fs), dashboard-settings patches, settings UI
  6. <title> fix
"""
import re, pathlib, shutil, json

ROOT = pathlib.Path(__file__).parent
SRC = ROOT / "src"
# Base v30 file: prefer repo-local copy (GitHub build), fallback to workspace upload.
_here = pathlib.Path(__file__).resolve().parent
BASE = _here / "pos-base.html"
if not BASE.exists():
    BASE = pathlib.Path("/home/hatch/workspace/user/files/agri-mall-pos__1-2.html")

DASH_CARDS = [
    "Today's Cash Sale", "Today's Ledger Sale", "Cash in Hand",
    "Products in Stock", "Today's Profit / آج منافع",
    "This Week's Profit / ہفتہ منافع", "This Month's Profit / ماہ منافع",
    "Overall Profit / کل منافع", "Udhaar (Wasool Karna)",
    "Supplier Balance (Dena Hai)", "Stock Value (Cost)", "Aaj ka Kharcha",
    "⚠️ Low Stock Alert", "Margin Alert (Price ≤ Cost)", "Expiry Alert (30 din)",
]

HEAD_INJECT = """
<script>
/* M-S14: pre-boot localStorage savedAt — loadDB() boot par saveDB() se
   DB.savedAt=now stamp kar deta hai, is liye bridge chalne tak asal value
   khatam ho chuki hoti hai. bootLocalLoad disk copy ka faisla IS value se
   karta hai. Key "agrimall_pos_v1" pos-base.html ke LS_KEY se match kare. */
try{window.__preBootSavedAt=(function(){try{var r=localStorage.getItem("agrimall_pos_v1");if(!r)return 0;var d=JSON.parse(r);return Number((d&&d.savedAt)||0);}catch(e){return 0;}})();}catch(e){window.__preBootSavedAt=0;}
</script>
<link rel="stylesheet" href="css/app.css">
<style>
/* ===== Bundled Urdu fonts (offline) ===== */
@font-face{font-family:'Noto Nastaliq Urdu';src:url('assets/fonts/NotoNastaliqUrdu.ttf') format('truetype');font-display:swap;}
@font-face{font-family:'Noto Naskh Arabic';src:url('assets/fonts/NotoNaskhArabic.ttf') format('truetype');font-weight:400 700;font-display:swap;}
/* ===== Design tokens (approved 2 Nov 2026) ===== */
:root{
  --base:#EDF2ED; --card:#FFFFFF; --line:#E2E8E2;
  --green:#15803D; --green-hi:#166534; --green-deep:#0E5C3F; --green-dark:#0B3D2E;
  --gold:#D97706; --gold-hi:#B45309;
  --ink:#10231A; --body:#334155; --muted:#64748B;
  --radius:16px;
  --shadow-card:0 1px 2px rgba(16,35,26,.06),0 8px 24px -12px rgba(16,35,26,.18);
  --glow-green:0 8px 20px -6px rgba(21,128,61,.55);
}
body{font-family:'Noto Naskh Arabic','Segoe UI',Tahoma,Arial,sans-serif !important;}
/* ===== Desktop shell layout ===== */
html,body{height:100%;}
body{display:flex;flex-direction:column;overflow:hidden;}
#app{flex:1;min-height:0 !important;}
#app>aside#sidebar{height:auto !important;max-height:100%;} /* left side, jaisi v30 file mein thi */
#app>main{flex:1;min-width:0;display:flex;flex-direction:column;overflow:hidden;}
#view{flex:1;overflow-y:auto;}
/* ===== Approved sidebar: solid deep green + glass active pill ===== */
#sidebar{background:linear-gradient(180deg,var(--green-deep),var(--green-dark)) !important;}
#sidebar .nav-item{border-left:none !important;border-radius:10px;margin:3px 12px;padding:10px 14px;border:1px solid transparent;}
#sidebar .nav-item:hover{background:rgba(255,255,255,.08);}
#sidebar .nav-item.on{background:rgba(255,255,255,.16) !important;backdrop-filter:blur(14px);-webkit-backdrop-filter:blur(14px);border:1px solid rgba(255,255,255,.28) !important;box-shadow:0 4px 18px rgba(0,0,0,.28),inset 0 1px 0 rgba(255,255,255,.22);color:#fff !important;font-weight:700;}
#sidebar .side-brand{border-bottom:1px solid rgba(255,255,255,.14);}
/* ===== Status bar ===== */
#statusbar{height:30px;flex:0 0 30px;background:var(--green-dark);color:#A9C8B8;font-size:12px;display:flex;align-items:center;gap:18px;padding:0 14px;border-top:1px solid rgba(255,255,255,.1);}
#statusbar .ok{color:#6EE7A0;} #statusbar .warn{color:#FBBF24;} #statusbar .err{color:#F87171;}
#statusbar .sp{flex:1;}
/* ===== Sidebar: nav andar scroll ho, brand+logout pinned, statusbar ke neeche kabhi na ghuse ===== */
#app>aside#sidebar{height:auto !important;max-height:100%;min-height:0;overflow:hidden;}
#sidebar nav#nav{flex:1 1 auto;min-height:0;overflow-y:auto;overscroll-behavior:contain;}
#sidebar .side-foot{flex:0 0 auto;}
/* ===== Laptop screens: topbar compact, table buttons chhote taake sab fit aaye ===== */
#app-ver{display:none !important;} /* v30 badge removed per user request */
@media (max-width:1500px){
  #data-stamp{display:none !important;}
  #topbar{padding:10px 16px;gap:10px;}
  table.tbl{font-size:13px;}
  table.tbl .btn-sm{padding:5px 9px;font-size:12px;}
}
/* ===== Window controls (Tauri only) ===== */
.tb-winbtns{display:none;align-items:center;gap:6px;margin-left:8px;}
html.tauri .tb-winbtns{display:flex;}
.tb-winbtns button{width:34px;height:28px;border:none;border-radius:8px;background:transparent;color:var(--body);font-size:14px;cursor:pointer;}
.tb-winbtns button:hover{background:rgba(0,0,0,.08);}
.tb-winbtns button.close:hover{background:#DC2626;color:#fff;}
/* ===== Cards get the approved radius/shadow ===== */
.stat,.card,.panel{border-radius:var(--radius) !important;}
.stat{box-shadow:var(--shadow-card);}
.btn-green,.btn-primary{box-shadow:var(--glow-green);}
input:focus,select:focus,textarea:focus{outline:none;border-color:var(--green) !important;box-shadow:0 0 0 3px rgba(21,128,61,.18) !important;}
/* ===== Responsive: full-width content on wide screens (no empty right space) ===== */
#view{max-width:none !important;}
@media (max-width:1100px){ .dtop{flex-wrap:wrap;row-gap:6px} }
@media (max-width:760px){
  #dtb-clock,#dtb-date{display:none}
  .dtop .btn{padding:5px 8px;font-size:12px}
}
.kpi-grid{grid-template-columns:repeat(auto-fit,minmax(150px,1fr)) !important}
.chart-wrap{overflow-x:auto}
.chart-wrap .bars{min-width:430px}
/* --- Dashboard Settings (responsive rows) --- */
.dset-card{margin-top:16px}
.dset-list{max-height:260px;overflow-y:auto;border:1px solid #eef2ee;border-radius:8px;padding:4px 10px}
.dset-tgl{display:flex;align-items:center;gap:10px;padding:7px 2px;border-bottom:1px dashed #eee;cursor:pointer;text-align:left}
.dset-tgl:last-child{border-bottom:none}
.dset-tgl input{width:17px;height:17px;flex:0 0 auto;accent-color:#15803D;cursor:pointer}
.dset-tgl span{flex:1 1 auto}
.dset-controls{display:flex;gap:10px;flex-wrap:wrap;margin-top:14px}
.dset-ctl{flex:1 1 150px;display:flex;flex-direction:column;gap:4px;font-size:13px}
.dset-ctl input,.dset-ctl select{padding:7px 9px;border:1px solid #d7deda;border-radius:8px;font-size:14px;max-width:220px}
.dset-save{margin-top:12px}
.dset-keys{display:grid;grid-template-columns:repeat(auto-fill,minmax(185px,1fr));gap:8px}
.dset-key{display:flex;align-items:center;gap:10px;background:#f4f8f4;border:1px solid #e3ece3;border-radius:8px;padding:7px 10px;font-size:13px}
.dset-key kbd{background:#0E5C3F;color:#fff;border-radius:5px;padding:2px 8px;font-size:11.5px;font-family:inherit;white-space:nowrap}
/* --- Keyboard-only use: focused cheez hamesha wazeh nazar aaye --- */
*:focus-visible{outline:3px solid #D97706 !important;outline-offset:2px;border-radius:6px}
button:focus-visible,a:focus-visible{box-shadow:0 0 0 3px rgba(217,119,6,.35)}
/* --- sidebar shortcut hints --- */
#sidebar .nav-item{position:relative;display:flex;align-items:center;gap:10px}
.kbd-hint{margin-left:auto;font-size:10px;background:rgba(255,255,255,.16);color:#d7ecdd;padding:2px 7px;border-radius:5px;white-space:nowrap}
.nav-item.on .kbd-hint{background:rgba(255,255,255,.28);color:#fff}
/* --- global dashboard search --- */
.gsearch-card{position:relative;margin-bottom:14px}
.gsearch-row{display:flex;gap:8px;align-items:center}
#gsearch{flex:1 1 auto;padding:10px 14px;font-size:15px;border:2px solid #d7e4d7;border-radius:10px;outline:none}
#gsearch:focus{border-color:#15803D}
#gsearch-results{position:absolute;top:100%;left:12px;right:12px;background:#fff;border:1px solid #dfe6df;border-radius:10px;box-shadow:0 10px 30px rgba(0,0,0,.14);max-height:340px;overflow-y:auto;z-index:60;display:none}
#gsearch-results.open{display:block}
.gs-group{padding:6px 0;border-bottom:1px solid #f0f3f0}
.gs-group:last-child{border-bottom:none}
.gs-head{font-size:11px;font-weight:700;color:#0E5C3F;text-transform:uppercase;letter-spacing:.4px;padding:6px 12px 2px}
.gs-item{display:flex;align-items:center;gap:10px;padding:8px 12px;cursor:pointer}
.gs-item:hover{background:#f2f7f2}
.gs-item .ic{font-size:17px}
.gs-item .t{font-weight:600;font-size:13.5px}
.gs-item .s{font-size:12px;color:#6b7a6b}
.gs-empty{padding:12px;color:#8a978a;font-size:13px}
.gs-item.active{background:#e6f2e6;outline:2px solid #15803D;outline-offset:-2px}
/* --- chart day-wise totals strip (fills empty space usefully) --- */
.daystrip{display:flex;gap:8px;margin-top:10px;flex-wrap:wrap}
.daycell{flex:1 1 90px;background:#f4f8f4;border:1px solid #e3ece3;border-radius:8px;padding:6px 8px;text-align:center}
.daycell .d{font-size:11px;color:#6b7a6b;font-weight:700}
.daycell .a{font-size:13.5px;font-weight:700;color:#0E5C3F}
/* --- purchases search --- */
.pur-search{width:100%;max-width:420px;padding:9px 13px;font-size:14px;border:2px solid #d7e4d7;border-radius:10px;outline:none}
.pur-search:focus{border-color:#15803D}
/* --- invoice detail modal --- */
.inv-modal table{width:100%;border-collapse:collapse;font-size:13.5px}
.inv-modal th,.inv-modal td{padding:7px 8px;border-bottom:1px solid #eef2ee;text-align:left}
.inv-modal .num{text-align:right}
.inv-modal .tot-row td{font-weight:700;font-size:15px}
/* --- thermal 80mm receipt --- */
.receipt.w80{width:78mm}
/* --- expiry alert --- */
.exp-row td{background:#fdecea !important}
.badge.b-red{background:#e74c3c;color:#fff;border-radius:5px;padding:2px 8px;font-size:11px;font-weight:700}
.badge.b-amber{background:#f39c12;color:#fff;border-radius:5px;padding:2px 8px;font-size:11px;font-weight:700}
/* ===== Mobile UI pass (2 Nov 2026): phone-first, purely additive ===== */
/* The mobile bridge fakes window.__TAURI__, so the desktop bridge also adds
   class "tauri" to <html> on the phone — never show desktop window controls there. */
html.mobile-pos .tb-winbtns{display:none !important}
html.mobile-pos .kbd-hint{display:none !important}
@media (max-width:860px){
  /* no page-level horizontal scroll; wide tables scroll inside their own box */
  html,body{overflow-x:hidden}
  #view{overflow-x:hidden}
  table.tbl{display:block;max-width:100%;overflow-x:auto;-webkit-overflow-scrolling:touch}
  /* 44px touch targets; 16px inputs stop the WebView auto-zoom on focus */
  #sidebar .nav-item{min-height:44px}
  #topbar .nav-arrow{min-width:44px;min-height:44px}
  .btn{min-height:44px}
  input:not([type=checkbox]):not([type=radio]),select,textarea{font-size:16px !important;min-height:44px}
  /* topbar + statusbar fit 360px screens without overlap */
  #topbar-date,#topbar-clock,#data-stamp{display:none}
  #topbar{gap:6px}
  #view-title{font-size:15px}
  #statusbar{flex:0 0 auto;flex-wrap:wrap;height:auto;min-height:30px;gap:6px 12px;padding:6px 12px;font-size:11px}
  /* v1.3.5 mobile box pass: har box/card/modal phone width me fit ho —
     lambi product names/emails card se bahar na niklein, form controls
     container se zyada chaure na hon, modal tables apne box me scroll hon. */
  img{max-width:100%}
  .card,.stat,.panel,.modal-b{overflow-wrap:anywhere}
  .stat .val{overflow-wrap:anywhere}
  select,input,textarea{max-width:100%}
  .toolbar>*{min-width:0}
  .toolbar select{flex:1 1 160px}
  .inv-modal table{display:block;max-width:100%;overflow-x:auto;-webkit-overflow-scrolling:touch}
  .modal{max-width:100%}
  .dset-ctl input,.dset-ctl select{max-width:100%}
}
</style>
"""

TOPBAR_PATCH_FROM = '<div id="topbar">'
TOPBAR_PATCH_TO = ('<div id="topbar" data-tauri-drag-region>'
    '<span class="tb-winbtns">'
    '<button onclick="tauriWin(\'minimize\')" title="Minimize">–</button>'
    '<button id="dtb-max" onclick="tauriMaxToggle()" title="Maximize / Restore">▢</button>'
    '<button class="close" onclick="tauriWin(\'close\')" title="Close">✕</button>'
    '</span>')

STATUSBAR_HTML = """
<div id="statusbar">
  <span id="st-net">●</span><span id="st-net-t">Offline</span>
  <span>Cash in Hand: <b id="st-cash">—</b></span>
  <span id="st-backup">Backup: —</span>
  <span id="st-drive">Drive: —</span>
  <span class="sp"></span>
  <span id="st-clock"></span>
  <span id="st-ver">Agri Mall POS • __APP_VERSION__</span>
</div>
"""

BRIDGE_JS = """
<script>
/* ================= DESKTOP BRIDGE (Tauri) ================= */
(function(){
"use strict";
var IS_TAURI = !!(window.__TAURI__ || window.__TAURI_INTERNALS__);
if (IS_TAURI) document.documentElement.classList.add('tauri');
function invoke(cmd, args){
  if(window.__TAURI__ && window.__TAURI__.core) return window.__TAURI__.core.invoke(cmd, args||{});
  if(window.__TAURI_INTERNALS__ && window.__TAURI_INTERNALS__.invoke) return window.__TAURI_INTERNALS__.invoke(cmd, args||{});
  return Promise.reject(new Error('not-tauri'));
}
window.tauriWin = function(action){
  invoke('win_'+action).catch(function(){});
};
/* --- Maximize toggle (FIX: command naam ghalat tha) + double-click titlebar --- */
window.tauriMaxToggle = function(){
  invoke('win_toggle_maximize').then(function(){ setTimeout(updateMaxIcon, 300); }).catch(function(){});
};
function updateMaxIcon(){
  var b = document.getElementById('dtb-max'); if(!b) return;
  invoke('win_is_maximized').then(function(m){ b.textContent = m ? '❐' : '▢'; }).catch(function(){});
}
document.addEventListener('dblclick', function(e){
  var tb = e.target.closest && e.target.closest('#topbar');
  if(tb && !e.target.closest('button, input, select, textarea, a')) window.tauriMaxToggle();
});
/* --- Window drag (v1.3.2, hardened v1.3.5): data-tauri-drag-region
   hit-testing is unreliable on some PCs when the topbar is packed with
   buttons, so start the drag explicitly via the Rust command (which now
   unmaximizes first — start_dragging on a maximized window is a no-op on
   Windows, the likely reason drag still failed for the owner).
   Drag zones: topbar, sidebar brand header, statusbar — teeno ke
   non-interactive hisse. pointerdown + mousedown dono sunte hain (kuch
   WebView builds me aik miss ho sakta hai), 400ms dedupe ke saath taake
   drag do dafa start na ho. Mobile par invoke reject hota hai, catch hai. --- */
var _dragLast = 0;
function _tryDrag(e){
  if(e.button !== undefined && e.button !== 0) return;
  if(!e.target || !e.target.closest) return;
  var zone = e.target.closest('#topbar, .side-brand, #statusbar');
  if(!zone) return;
  if(e.target.closest('button, input, select, textarea, a, label')) return;
  var now = Date.now();
  if(now - _dragLast < 400) return;
  _dragLast = now;
  invoke('win_start_dragging').catch(function(){});
}
document.addEventListener('pointerdown', _tryDrag);
document.addEventListener('mousedown', _tryDrag);
/* --- Mobile version label (v1.3.5): statusbar label build-time par
   "-desktop" bake hota hai aur wahi file APK me jati hai, is liye phone
   par bhi "-desktop" dikhta tha. Mobile bridge __MOBILE_POS__ set karta
   hai — us ki mojoodgi me label "-mobile" kar dein. --- */
function _fixVerLabel(){
  var el = document.getElementById('st-ver');
  if(el && window.__MOBILE_POS__) el.textContent = 'Agri Mall POS \u2022 v' + window.__MOBILE_POS__ + '-mobile';
}
_fixVerLabel();
window._fixVerLabel = _fixVerLabel;
document.addEventListener('DOMContentLoaded', _fixVerLabel);
/* --- Live DB persistence to disk (Fix: restart par sales ghaib) --- */
var localSaveT = null;
function scheduleLocalSave(){
  if(!IS_TAURI) return;
  clearTimeout(localSaveT);
  localSaveT = setTimeout(function(){
    try{ invoke('save_local_db',{content:JSON.stringify(DB)}).catch(function(){}); }catch(e){}
  }, 1500);
}
try{
  var _saveDB_orig = saveDB;
  saveDB = function(){ var _r = _saveDB_orig(); scheduleLocalSave(); return _r; }; /* v1.3.9 M25: quota-fail false propagate */
}catch(e){}
function bootLocalLoad(){
  if(!IS_TAURI) return;
  invoke('load_local_db').then(function(t){
    if(!t) return;
    try{
      var d = JSON.parse(t);
      /* M-S14: disk copy sirf tab jeet-ti hai jab wo PRE-BOOT localStorage se
         nayi ho. Post-boot DB.savedAt hamesha now hota hai (loadDB ke aakhir
         mein saveDB() stamp karta hai), is liye us se compare karna disk ko
         kabhi jeetne nahi deta. __preBootSavedAt <head> wali script ne
         loadDB() chalne se pehle capture kiya tha. */
      var preBoot = Number(window.__preBootSavedAt||0);
      if(d && d.settings && Number(d.savedAt||0) > preBoot){
        if(typeof mergeSheetDB==='function'){
          /* Replace nahi, MERGE — mergeSheetDB id-union hai
             (ts-newest-wins, tombstones dono taraf), is liye pehle ~1.2s
             mein bani hui records zaya nahi hongi. */
          var _prevLastSheetAt = (DB.settings && DB.settings.lastSheetAt) || null;
          mergeSheetDB(d, Number(d.savedAt||0));
          /* mergeSheetDB sheet-merge hai — lastSheetAt us ka hai, disk
             merge ka nahi; ghalat "Aakhri sync" aur hadLocal=false se
             bachne ke liye wapas lo (taake restore hui records sheet par
             push ho jayen). DB.savedAt jaan-boojh kar disk wali rehne do:
             wo batata hai ke data kitna purana hai, warna custom-mode
             sheetPull ka savedAt gate doosre device ka naya data rok dega. */
          if(DB.settings) DB.settings.lastSheetAt = _prevLastSheetAt;
        } else {
          DB = d;
        }
        if(typeof migrateDB==='function') migrateDB();
        if(typeof dedupeInvoiceNos==='function') dedupeInvoiceNos();
        if(typeof dedupeReceiptNos==='function') dedupeReceiptNos();
        if(typeof applyTombstones==='function') applyTombstones();
        try{ localStorage.setItem(LS_KEY, JSON.stringify(DB)); }catch(e2){}
        if(typeof applySettings==='function') applySettings();
        if(typeof buildNav==='function') buildNav();
        if(typeof render==='function') render();
      }
    }catch(e){}
  }).catch(function(){});
}
/* --- Auto-pull: dosray PC/phone ki sales khud aa jayen (net on ho to) --- */
function autoPullTick(){
  try{
    if(!navigator.onLine) return;
    if(typeof sheetCfg!=='function') return;
    var c = sheetCfg(); if(!c.url || !c.on) return;
    if(typeof sheetBusy!=='undefined' && sheetBusy) return;
    var mr = document.getElementById('modal-root');
    if(mr && mr.classList.contains('open')) return;
    if(typeof currentView!=='undefined' && currentView==='newsale') return;
    if(typeof sheetPull==='function') sheetPull(true, true).catch(function(){});
  }catch(e){}
}
setInterval(autoPullTick, 3*60*1000);
setTimeout(autoPullTick, 20000);
setTimeout(bootLocalLoad, 1200);
/* --- Sidebar shortcut hints (tabs ke sath keys) --- */
try{
  var _buildNav_orig = buildNav;
  buildNav = function(){
    _buildNav_orig();
    var hints = {dashboard:'F1',newsale:'F2',sales:'F3',payments:'F4',inventory:'F5',purchases:'F6',suppliers:'F7',reports:'F8',settings:'F9',accounts:'F10',recovery:'F11'};
    Object.keys(hints).forEach(function(v){
      var el = document.getElementById('nav-'+v);
      if(el && !el.querySelector('.kbd-hint')) el.insertAdjacentHTML('beforeend','<span class="kbd-hint">'+hints[v]+'</span>');
    });
  };
  try{ buildNav(); }catch(e){} /* boot already ran with the original — re-run once to add hints */
}catch(e){}
/* --- Global dashboard search --- */
window.gSearch = function(q){
  var box = document.getElementById('gsearch-results');
  if(!box) return;
  q = (q||'').trim().toLowerCase();
  if(q.length < 2){ box.classList.remove('open'); box.innerHTML=''; return; }
  var out = '';
  function grp(title, items, ic){ if(!items.length) return ''; return '<div class="gs-group"><div class="gs-head">'+title+'</div>'+items.map(function(r){
    return '<div class="gs-item" onclick="gGo(\\''+r.t+'\\',\\''+String(r.id).replace(/'/g,'')+'\\')"><span class="ic">'+ic+'</span><span><div class="t">'+r.a+'</div><div class="s">'+r.b+'</div></span></div>'; }).join('')+'</div>'; }
  try{
    var prods = (DB.products||[]).filter(function(p){ return ((p.name||'')+' '+(p.sku||'')).toLowerCase().indexOf(q)>=0; }).slice(0,6)
      .map(function(p){ return {t:'product',id:p.id,a:esc(p.name||''),b:'Stock: '+fmtNum(p.stock||0)+' '+(p.unit||'')}; });
    var sales = (DB.sales||[]).filter(function(s){ return ((s.no||'')+' '+(s.customerName||'')).toLowerCase().indexOf(q)>=0; }).slice(0,6)
      .map(function(s){ return {t:'sale',id:s.id,a:esc(s.no||''),b:esc(s.customerName||'')+' — Rs '+fmtNum(s.total||0)}; });
    var custs = (DB.customers||[]).filter(function(c){ return ((c.name||'')+' '+(c.phone||'')).toLowerCase().indexOf(q)>=0; }).slice(0,6)
      .map(function(c){ return {t:'customer',id:c.id,a:esc(c.name||''),b:esc(c.phone||'')}; });
    var sups = (DB.suppliers||[]).filter(function(s2){ return (s2.name||'').toLowerCase().indexOf(q)>=0; }).slice(0,6)
      .map(function(s2){ return {t:'supplier',id:s2.id,a:esc(s2.name||''),b:esc(s2.phone||'')}; });
    var pays = (DB.payments||[]).filter(function(p2){ return ((p2.no||'')+' '+(p2.notes||'')+' '+(p2.accountName||'')).toLowerCase().indexOf(q)>=0; }).slice(0,6)
      .map(function(p2){ return {t:'payment',id:p2.id,a:esc(p2.no||('Rs '+fmtNum(p2.amount||0))),b:esc(p2.accountName||p2.notes||'')}; });
    out = grp('Products',prods,'📦')+grp('Sales',sales,'🧾')+grp('Customers',custs,'👤')+grp('Suppliers',sups,'🏭')+grp('Payments',pays,'💰');
  }catch(e){}
  box.innerHTML = out || '<div class="gs-empty">Kuch nahi mila — koi aur lafz likhein.</div>';
  box.classList.add('open');
};
/* (gGo redefined below with deep links) */
document.addEventListener('click', function(e){
  var box = document.getElementById('gsearch-results');
  if(box && box.classList.contains('open') && !e.target.closest('.gsearch-card')) box.classList.remove('open');
});
/* --- Chart: day-wise totals strip (empty space ko faida-mand banao) --- */
function enhanceChartCard(){
  try{
    if(typeof currentView==='undefined' || currentView!=='dashboard') return;
    var barsEl = document.querySelector('#view-body .bars');
    if(!barsEl || barsEl.parentElement.querySelector('.daystrip')) return;
    var cells = '';
    for(var i=6;i>=0;i--){
      var d = new Date(); d.setDate(d.getDate()-i);
      var ds = todayStr(d);
      var tot = DB.sales.filter(function(s){return s.date===ds;}).reduce(function(a,s){return a+Number(s.total||0);},0);
      var dn = ['Sun','Mon','Tue','Wed','Thu','Fri','Sat'][d.getDay()];
      cells += '<div class="daycell"><div class="d">'+dn+'</div><div class="a">'+(typeof hideAmounts!=='undefined'&&hideAmounts?'***':fmtNum(tot))+'</div></div>';
    }
    var strip = document.createElement('div');
    strip.className = 'daystrip'; strip.innerHTML = cells;
    barsEl.parentElement.appendChild(strip);
  }catch(e){}
}
function renderRecoveryView(){
  try{
    var qa = (typeof MAIN_VIEWS!=='undefined' && MAIN_VIEWS.indexOf('recovery')>=0 && typeof qaBar==='function') ? qaBar() : '';
    document.getElementById('view-body').innerHTML = qa + vRecovery();
    var b = (typeof BIND!=='undefined') ? BIND['recovery'] : null; if(b) b();
    updateDataStamp(); tickClock();
  }catch(e){}
}
try{
  var _render_orig2 = render;
  render = function(){
    if(typeof currentView!=='undefined' && currentView==='recovery'){ renderRecoveryView(); return; }
    _render_orig2(); enhanceChartCard(); enhanceExpiryCard();
  };
}catch(e){}
/* --- Upgrade 1: Udhaar Recovery view --- */
window.waRecoveryText = function(name, amt){
  var _sh = (typeof DB!=='undefined' && DB.settings && DB.settings.shopName) ? DB.settings.shopName : 'Agri Mall POS';
  var t = 'السلام علیکم ' + name + ' صاحب!\\n';
  t += _sh + ' کی طرف سے گزارش ہے کہ آپ کے ذمہ رقم ' + fmtNum(Math.round(amt)) + ' روپے واجب الادا ہے۔\\n';
  t += 'براہ کرم جلد از جلد ادائیگی فرما دیں۔ شکریہ!';
  return t;
}
window.waRecovery = function(cid){
  try{
    var c = custById(cid); if(!c){ toast('Customer nahi mila','err'); return; }
    var bal = custBalance(c);
    if(!c.phone){ toast('Is customer ka mobile number nahi hai','err'); return; }
    waOpen(c.phone, waRecoveryText(c.name, bal));
  }catch(e){ toast('Error: '+e.message,'err'); }
};
window.recSearchBox = function(el){
  try{
    var q = (el.value||'').trim().toLowerCase();
    var card = el.closest('.card'); if(!card) return;
    card.querySelectorAll('table.tbl tr').forEach(function(tr,i){
      if(i===0) return;
      tr.style.display = (!q || tr.textContent.toLowerCase().indexOf(q)>=0) ? '' : 'none';
    });
  }catch(e){}
};
function vRecovery(){
  var today = new Date(); today.setHours(0,0,0,0);
  var rows = [];
  (DB.customers||[]).forEach(function(c){
    var bal = 0;
    try{ bal = custBalance(c); }catch(e){ return; }
    if(bal <= 0) return;
    var oldest = null;
    (DB.sales||[]).forEach(function(s){
      if(s.customerId===c.id && Number(s.due||0)>0 && s.date){
        if(!oldest || s.date < oldest) oldest = s.date;
      }
    });
    var days = 0;
    if(oldest){ var d = new Date(oldest+'T00:00:00'); if(!isNaN(d)) days = Math.max(0, Math.round((today-d)/86400000)); }
    rows.push({c:c, bal:bal, days:days});
  });
  rows.sort(function(a,b){ return b.bal-a.bal; });
  var total = rows.reduce(function(a,r){ return a+r.bal; }, 0);
  var body = rows.length ? '<table class="tbl"><tr><th>Customer</th><th>Mobile</th><th class="num">Due (Rs)</th><th class="num">Days</th><th></th></tr>' +
    rows.map(function(r){
      var waBtn = r.c.phone
        ? '<button class="btn btn-green btn-sm" onclick="waRecovery(\\''+String(r.c.id).replace(/'/g,'')+'\\')">WhatsApp</button>'
        : '<button class="btn btn-sm" disabled title="Mobile number nahi hai">WhatsApp</button>';
      return '<tr><td><b>'+esc(r.c.name||'')+'</b>'+(typeof ctr_limitBadge==='function'?ctr_limitBadge(r.c):'')+'</td><td>'+esc(r.c.phone||'—')+'</td>'
        + '<td class="num"><b>'+fmtNum(Math.round(r.bal))+'</b></td>'
        + '<td class="num">'+(r.days? r.days+' din' : '—')+'</td>'
        + '<td style="white-space:nowrap">'+waBtn+' <button class="btn btn-blue btn-sm" onclick="go(\\\'accounts\\\',\\\''+String(r.c.id).replace(/'/g,'')+'\\\')">Ledger</button></td></tr>';
    }).join('') + '</table>'
    : '<div class="empty"><div class="big">🎉</div>Koi udhaar baqi nahi — sab clear hai!</div>';
  return '<div class="card"><div class="toolbar"><h3 style="margin:0">💰 Udhaar Recovery</h3>'
    + '<input class="pur-search" placeholder="🔍 Customer search..." oninput="recSearchBox(this)" autocomplete="off" style="margin-left:auto;max-width:300px"></div>'
    + '<p style="margin:6px 0 12px;color:#5a6b5a">Total baqaya: <b style="color:#0E5C3F">Rs '+fmtNum(Math.round(total))+'</b> &nbsp;•&nbsp; '+rows.length+' customers</p>'
    + body + '</div>';
}
/* --- Upgrade 2: Expiry alert card (dashboard) --- */
window.enhanceExpiryCard = function(){
  try{
    if(typeof currentView==='undefined' || currentView!=='dashboard') return;
    if(document.getElementById('expiry-card')) return;
    var vb = document.getElementById('view-body'); if(!vb) return;
    var today = new Date(); today.setHours(0,0,0,0);
    var expired = [], soon = [];
    (DB.products||[]).forEach(function(p){
      (p.batches||[]).forEach(function(b, bi){
        if(!b || !b.expiry) return;
        if(Number(b.qty||0) <= 0) return;
        var d = new Date(String(b.expiry).slice(0,10)+'T00:00:00'); if(isNaN(d)) return;
        var days = Math.round((d-today)/86400000);
        var rec = {p:p.name||'', bi:bi+1, exp:String(b.expiry).slice(0,10), qty:b.qty, days:days};
        if(days < 0) expired.push(rec); else if(days <= 90) soon.push(rec);
      });
    });
    if(!expired.length && !soon.length) return;
    expired.sort(function(a,b){ return a.days-b.days; });
    soon.sort(function(a,b){ return a.days-b.days; });
    function row(r, cls){
      var badge = r.days < 0 ? '<span class="badge b-red">EXPIRED</span>' : '<span class="badge b-amber">'+r.days+' din baqi</span>';
      return '<tr class="'+cls+'"><td><b>'+esc(r.p)+'</b></td><td>Batch #'+r.bi+'</td><td>'+esc(r.exp)+'</td><td class="num">'+fmtNum(r.qty)+'</td><td>'+badge+'</td></tr>';
    }
    var html = '<div class="card" id="expiry-card" style="border-top:3px solid '+(expired.length?'#c0392b':'#d97706')+'"><h3>⚠️ Expiry Alert</h3>'
      + '<table class="tbl"><tr><th>Product</th><th>Batch</th><th>Expiry</th><th class="num">Stock</th><th>Status</th></tr>'
      + expired.map(function(r){ return row(r,'exp-row'); }).join('')
      + soon.map(function(r){ return row(r,''); }).join('')
      + '</table></div>';
    vb.insertAdjacentHTML('beforeend', html);
  }catch(e){}
}
/* --- Upgrade 3: Thermal 80mm receipt --- */
window.printThermalSale = function(id){
  try{
    var s = (DB.sales||[]).find(function(x){ return String(x.id)===String(id); });
    if(!s){ toast('Sale nahi mili','err'); return; }
    var sh = DB.settings||{};
    var rows = (s.items||[]).map(function(it,i){
      return '<div>'+(i+1)+'. '+esc(it.name||'')+'<br>&nbsp;&nbsp;'+fmtNum(it.qty||0)+' '+(it.unit||'')+' x '+fmtNum(it.rate||0)+' = <b>'+fmtNum(it.amount||0)+'</b></div>';
    }).join('');
    var body = '<div class="receipt w80"><h2>'+esc(sh.shopName||'Agri Mall POS')+'</h2>'
      + '<div class="c">'+esc(sh.address||'')+'<br>'+esc(sh.phones||'')+'</div>'
      + '<div>--------------------------------</div>'
      + '<div>Bill: <b>'+esc(s.no||'')+'</b> | '+fmtDate(s.date)+'</div>'
      + '<div>Customer: '+esc(s.customerName||s.customer||'Walk-in')+'</div>'
      + '<div>--------------------------------</div>' + rows
      + '<div>--------------------------------</div>'
      + '<div style="text-align:right">Total: <b>Rs '+fmtNum(s.total||0)+'</b></div>'
      + '<div style="text-align:right">Paid: Rs '+fmtNum(s.paid||0)+'</div>'
      + (Number(s.due||0)>0 ? '<div style="text-align:right"><b>Due: Rs '+fmtNum(s.due||0)+'</b></div>' : '')
      + '<div class="c">--- شکریہ ---<br>Thank you!</div></div>';
    doPrint('Bill '+s.no, body, false);
    log('Thermal bill printed', s.no);
  }catch(e){ toast('Error: '+e.message,'err'); }
};
/* --- register Recovery in NAV + shortcuts --- */
try{
  if(typeof NAV!=='undefined' && !NAV.find(function(n){ return n.id==='recovery'; })){
    var ai = NAV.findIndex(function(n){ return n.id==='accounts'; });
    NAV.splice(ai<0?NAV.length:ai+1, 0, {id:'recovery', label:'Recovery', ic:'💰'});
  }
  if(typeof MAIN_VIEWS!=='undefined' && MAIN_VIEWS.indexOf('recovery')<0) MAIN_VIEWS.push('recovery');
  try{ buildNav(); }catch(e){} /* sidebar mein Recovery tab dikhao */
}catch(e){}
/* --- Sale invoice detail modal (search se exact detail) --- */
window.viewSaleModal = function(id){
  try{
    var s = (DB.sales||[]).find(function(x){return String(x.id)===String(id);});
    if(!s){ toast('Sale nahi mili','err'); return; }
    var rows = (s.items||[]).map(function(it,i){
      return '<tr><td>'+(i+1)+'. '+esc(it.name||'')+'</td><td class="num">'+fmtNum(it.qty||0)+' '+(it.unit||'')+'</td><td class="num">'+fmtNum(it.rate||0)+'</td><td class="num">'+fmtNum(it.amount||0)+'</td></tr>';
    }).join('');
    openModal('🧾 '+(s.no||'Sale'),
      '<div class="inv-modal">'
      +'<p><b>Date:</b> '+esc(s.date||'')+' &nbsp; <b>Customer:</b> '+esc(s.customerName||s.customer||'')+' &nbsp; <b>Method:</b> '+esc(s.method||'')+'</p>'
      +'<table><tr><th>Item</th><th class="num">Qty</th><th class="num">Rate</th><th class="num">Amount</th></tr>'+rows
      +'<tr class="tot-row"><td colspan="3">Grand Total</td><td class="num">'+fmtNum(s.total||0)+'</td></tr>'
      +'<tr><td colspan="3">Paid</td><td class="num">'+fmtNum(s.paid||0)+'</td></tr>'
      +(Number(s.due||0)>0?'<tr><td colspan="3"><b>Due (udhaar)</b></td><td class="num"><b>'+fmtNum(s.due||0)+'</b></td></tr>':'')
      +'</table></div>',
      '<button class="btn btn-ghost" onclick="closeModal()">Close</button> '
      +'<button class="btn btn-blue" onclick="closeModal();printSale(\\''+String(s.id).replace(/'/g,'')+'\\')">🖨 Print</button> '
      +'<button class="btn btn-amber" onclick="closeModal();printThermalSale(\\''+String(s.id).replace(/'/g,'')+'\\')">🧾 80mm</button> '
      +'<button class="btn btn-ghost" onclick="closeModal();ctr_toggleMark(\\'sale\\',\\''+String(s.id).replace(/'/g,'')+'\\')">🚩 Mark</button> '
      +'<button class="btn btn-ghost" onclick="closeModal();ctr_noteModal(\\'sale\\',\\''+String(s.id).replace(/'/g,'')+'\\')">📝 Note</button> '
      +'<button class="btn btn-green" onclick="closeModal();editSale(\\''+String(s.id).replace(/'/g,'')+'\\')">Edit</button>');
  }catch(e){ toast('Error: '+e.message,'err'); }
};
/* --- Global search: deep links to EXACT records --- */
window.gGo = function(t, id){
  var box = document.getElementById('gsearch-results'); if(box) box.classList.remove('open');
  var inp = document.getElementById('gsearch'); if(inp) inp.value='';
  try{
    if(t==='sale'){ viewSaleModal(id); }
    else if(t==='product'){ if(typeof viewProduct==='function') viewProduct(id); else go('inventory'); }
    else if(t==='customer'){ go('accounts', id); }
    else if(t==='supplier'){ if(typeof supplierLedger==='function') supplierLedger(id); else go('suppliers'); }
    else if(t==='payment'){
      go('payments');
      setTimeout(function(){
        var p=(DB.payments||[]).find(function(x){return String(x.id)===String(id);});
        var i=document.getElementById('pay-searchbox');
        if(i && p){ i.value=p.no||''; if(typeof paySearchBox==='function') paySearchBox(i); }
      },350);
    }
  }catch(e){}
};
/* --- Global search: keyboard navigation (↑↓ Enter Esc) --- */
var gsIdx = -1;
function gsMove(d){
  var box = document.getElementById('gsearch-results'); if(!box) return;
  var items = box.querySelectorAll('.gs-item'); if(!items.length) return;
  gsIdx = (gsIdx + d + items.length) % items.length;
  items.forEach(function(el,i){ el.classList.toggle('active', i===gsIdx); });
  var act = items[gsIdx]; if(act && act.scrollIntoView) act.scrollIntoView({block:'nearest'});
}
document.addEventListener('keydown', function(e){
  var g = document.getElementById('gsearch');
  if(!g || document.activeElement!==g) return;
  var box = document.getElementById('gsearch-results');
  if(e.key==='ArrowDown'){ e.preventDefault(); gsMove(1); }
  else if(e.key==='ArrowUp'){ e.preventDefault(); gsMove(-1); }
  else if(e.key==='Enter'){
    var items = box?box.querySelectorAll('.gs-item'):[];
    if(items.length){ e.preventDefault(); items[gsIdx>=0?gsIdx:0].click(); }
  }
  else if(e.key==='Escape'){ if(box) box.classList.remove('open'); }
});
var _gSearch_orig = window.gSearch;
window.gSearch = function(q){ gsIdx = -1; _gSearch_orig(q); };
/* --- Purchases view: search box --- */
window.purSearchBox = function(el){
  try{
    var q = (el.value||'').trim().toLowerCase();
    var card = el.closest('.card'); if(!card) return;
    var rows = card.querySelectorAll('table.tbl tr');
    rows.forEach(function(tr, i){
      if(i===0) return; /* header */
      tr.style.display = (!q || tr.textContent.toLowerCase().indexOf(q)>=0) ? '' : 'none';
    });
  }catch(e){}
};
try{
  var _vPur_orig = vPurchases;
  vPurchases = function(){
    var html = _vPur_orig();
    if(html.indexOf('pur-search')>=0) return html;
    return html.replace('<div class="toolbar">',
      '<div class="toolbar"><input class="pur-search" placeholder="🔍 Supplier / invoice / status search..." oninput="purSearchBox(this)" autocomplete="off" style="margin-right:8px">');
  };
}catch(e){}
try{
  var _vDash_orig = vDashboard;
  vDashboard = function(){
    return '<div class="card gsearch-card"><div class="gsearch-row"><input id="gsearch" placeholder="🔍 Search — product, sale, customer, supplier, payment..." oninput="gSearch(this.value)" autocomplete="off"></div><div id="gsearch-results"></div></div>'
      + _vDash_orig();
  };
}catch(e){}
/* --- Keyboard shortcuts (F1 se start, pooray app mein) --- */
var FKEY_VIEWS = {'F1':'dashboard','F2':'newsale','F3':'sales','F4':'payments','F5':'inventory','F6':'purchases','F7':'suppliers','F8':'reports','F9':'settings','F10':'accounts','F11':'recovery'};
document.addEventListener('keydown', function(e){
  if(typeof session==='undefined' || !session) return; /* v1.3.5: login screen par shortcuts band */
  var tag = (e.target && e.target.tagName || '').toLowerCase();
  var typing = tag==='input'||tag==='textarea'||tag==='select'||(e.target&&e.target.isContentEditable);
  if(e.key==='Escape'){ if(typeof closeModal==='function'){ try{closeModal();}catch(x){} } return; }
  if(e.ctrlKey && (e.key||'').toLowerCase()==='k'){ e.preventDefault(); var _g=document.getElementById('gsearch'); if(_g){ _g.focus(); _g.select(); } return; }
  var fk = (e.key||'').toUpperCase();
  if(FKEY_VIEWS[fk]){ e.preventDefault(); try{go(FKEY_VIEWS[fk]);}catch(x){} return; }
  if(fk==='F12'){ e.preventDefault(); if(typeof sheetSyncNow==='function'){ try{sheetSyncNow();}catch(x){} } return; }
  /* --- poori sale ka keyboard flow (newsale view) --- */
  try{
    if(typeof currentView!=='undefined' && currentView==='newsale'){
      if(e.ctrlKey && fk==='ENTER'){ e.preventDefault(); if(typeof saveSale==='function') saveSale(false); return; }
      if(!typing && !e.ctrlKey && !e.altKey && e.key>='1' && e.key<='4'){
        var _m=['cash','bank','credit','split'][Number(e.key)-1];
        if(typeof draftMethod==='function'){ draftMethod(_m); return; }
      }
    }
  }catch(x){}
  if(typing) return;
  if(e.altKey && (e.key||'').toLowerCase()==='h'){ e.preventDefault(); if(typeof toggleAmt==='function'){ try{toggleAmt();}catch(x){} } return; }
  if(e.ctrlKey && (e.key||'').toLowerCase()==='s'){ e.preventDefault(); try{saveDB(); toast('Saved ✓','ok');}catch(x){} }
  /* Ctrl+P hata diya (M-U: stale print) — #print-area mein aakhri document
     ya khaali page hota hai, aur koi view "current document" nahi batata;
     is liye Ctrl+P ab browser/WebView ke default print par chhor diya hai. */
});
setInterval(updateMaxIcon, 4000);
/* --- Backup via Tauri fs (replaces download for .json backups) --- */
window.tauriBackupNow = function(fname, auto){
  /* Backup filename minute-resolution hai (YYYYMMDD-HHMM) — aik hi minute
     mein do backup aik dosray ko overwrite kar dete. Seconds jor do
     (Rust side pehle se mojood naam par -2/-3 counter lagata hai). */
  try{
    var _bd = new Date(), _bp = function(n){ return String(n).padStart(2,"0"); };
    fname = String(fname||"").replace(/-(\\d{8})-(\\d{4})\\.json$/, "-$1-$2"+_bp(_bd.getSeconds())+".json");
  }catch(e){}
  invoke('save_backup',{filename:fname, content:JSON.stringify(backupPayload())}).then(function(path){
    try{
      DB.settings.lastBackupAt = Date.now(); log("Backup taken"+(auto?" (auto)":""), path); saveDB();
      if(!auto) toast("Backup saved: "+path, "ok");
      checkBackupBanner(); updateStatusBar();
      if(typeof ux_maybeDriveBackup==="function"){ try{ ux_maybeDriveBackup(auto); }catch(e){} }
    }catch(e){ toast("Backup post-step failed: "+e.message, "err"); }
  }).catch(function(e){ toast("Backup failed: "+e, "err"); });
};
/* --- Status bar --- */
window.updateStatusBar = function(){
  try{
    var net = navigator.onLine;
    var st = document.getElementById('st-net'), stt = document.getElementById('st-net-t');
    if(st){ st.className = net?'ok':'err'; stt.textContent = net?'Online':'Offline'; stt.className = net?'ok':'err'; }
    var c = document.getElementById('st-cash');
    if(c && typeof cashInHand==='function'){ try{ c.textContent = (typeof hideAmounts!=='undefined' && hideAmounts) ? '***' : fmt(cashInHand()); }catch(e){} }
    var b = document.getElementById('st-backup');
    if(b && typeof DB!=='undefined' && DB.settings){
      var last = DB.settings.lastBackupAt, today = (typeof todayStr==='function')? todayStr(new Date()) : '';
      var done = last && todayStr(new Date(last))===today;
      b.innerHTML = 'Backup: '+(done?'<span class="ok">aaj ho gaya ✓</span>':'<span class="warn">aaj baqi hai</span>');
    }
    var dr = document.getElementById('st-drive');
    if(dr && typeof DB!=='undefined' && DB.settings){
      var dl = DB.settings.lastDriveAt;
      var hasPath = !!(DB.settings.driveFolderPath||'').trim();
      dr.innerHTML = 'Drive: '+(dl?'<span class="ok">'+((typeof fmtDateTime==='function')?fmtDateTime(dl):'')+'</span>':(hasPath?'<span class="warn">backup baqi</span>':'<span>off</span>'));
    }
    var cl = document.getElementById('st-clock');
    if(cl){ var d=new Date(), p=function(n){return String(n).padStart(2,'0');};
      cl.textContent = p(d.getDate())+'/'+p(d.getMonth()+1)+'/'+d.getFullYear()+' '+p(d.getHours())+':'+p(d.getMinutes()); }
  }catch(e){}
};
setInterval(updateStatusBar, 5000);
/* --- Hide Amounts toggle par status bar foran refresh (Cash in Hand *** ho) --- */
try{
  if(typeof toggleAmt==='function'){
    var _toggleAmt_orig = toggleAmt;
    toggleAmt = function(){ _toggleAmt_orig(); try{ updateStatusBar(); }catch(x){} };
  }
}catch(x){}
/* --- WhatsApp: system browser mein seedha WhatsApp Web kholo (window.open WebView mein atka rehta hai) --- */
try{
  if(typeof waOpen==='function'){
    var _waOpen_orig = waOpen;
    waOpen = function(phone, text){
      try{
        var n = (typeof waPhone==='function') ? waPhone(phone) : phone;
        if(!n){ try{ toast("Is ka phone number nahi hai — pehle number save karein.", "err"); }catch(e){} return; }
        /* Tauri v2 mein window.__TAURI__ maujood NAHI hota (withGlobalTauri
           default off hai) — sirf __TAURI_INTERNALS__ hota hai. Is liye bridge
           ka invoke() use karo jo dono check karta hai (pehle wala wrapper
           sirf __TAURI__ check karta tha, is liye opener kabhi call hi nahi
           hota tha aur button dabane par kuch nahi hota tha). */
        if(IS_TAURI){
          var url = "https://web.whatsapp.com/send?phone="+n+"&text="+encodeURIComponent(text||"");
          invoke('plugin:opener|open_url', {url:url})
            .catch(function(){ try{ toast("WhatsApp kholne mein masla hua — dobara koshish karein.", "err"); }catch(e){} try{ _waOpen_orig(phone, text); }catch(e){} });
          return;
        }
      }catch(e){}
      _waOpen_orig(phone, text);
    };
  }
}catch(x){}
/* --- Modal khulne par pehla input/button auto-focus (mouse-free use) --- */
try{
  var _mr = document.getElementById('modal-root');
  if(_mr && window.MutationObserver){
    new MutationObserver(function(){
      try{
        if(!_mr.classList.contains('open')) return;
        var el = _mr.querySelector('input:not([type=hidden]), select, textarea, button.btn-green, button');
        if(el && document.activeElement!==el && !/INPUT|SELECT|TEXTAREA/.test(document.activeElement.tagName||'')) el.focus();
      }catch(x){}
    }).observe(_mr, {attributes:true, attributeFilter:['class'], childList:true, subtree:true});
  }
}catch(x){}
/* --- Dashboard card visibility (settings-driven, matched by rendered label) --- */
var _vD = (typeof vDashboard!=='undefined') ? vDashboard : null;
var DASH_CARDS = __DASH_CARDS__;
if(_vD){
  vDashboard = function(){
    var h = _vD();
    try{
      var hidden = (DB.settings && DB.settings.dashHidden) || {};
      var keys = Object.keys(hidden).filter(function(k){return hidden[k];});
      if(!keys.length) return h;
      var t = document.createElement('template'); t.innerHTML = h;
      t.content.querySelectorAll('.stat').forEach(function(el){
        var lbl = el.querySelector('.lbl');
        if(lbl && hidden[lbl.textContent.trim()]) el.remove();
      });
      return t.innerHTML;
    }catch(e){ return h; }
  };
}
/* --- Inject Dashboard Settings card into Settings view --- */
function dashSettingsHTML(){
  var s = DB.settings||{};
  var h = s.dashHidden||{};
  var cards = DASH_CARDS.map(function(lbl){
    var safe = lbl.replace(/"/g,'&quot;');
    return '<label class="dset-tgl">'
      +'<input type="checkbox" data-dc="'+safe+'" '+(h[lbl]?'':'checked')+'>'
      +'<span>'+safe+'</span></label>';
  }).join('');
  var keys = [
    ['F1','Dashboard'],['F2','New Sale'],['F3','Sales'],['F4','Payments'],
    ['F5','Inventory'],['F6','Purchases'],['F7','Suppliers'],['F8','Reports'],
    ['F9','Settings'],['F10','Accounts (Khata)'],['F11','Recovery'],['F12','Sheet se sync'],
    ['Ctrl+K','Search kholein (sale/client/product)'],['↑↓+Enter','Search mein select'],
    ['Alt+H','Amounts chhupayein/dikhayein'],['Tab','Agla button/field'],['Enter','Daba hua button'],
    ['Ctrl+S','Data save karein'],['Esc','Popup band karein'],
    ['1-4','Sale mein: Cash/Bank/Credit/Split'],['Ctrl+Enter','Sale save karein']
  ].map(function(k){ return '<div class="dset-key"><kbd>'+k[0]+'</kbd><span>'+k[1]+'</span></div>'; }).join('');
  return '<div class="card dset-card" id="dash-settings-card">'
    +'<h3 style="margin:0 0 4px">📊 Dashboard Settings</h3>'
    +'<p class="muted small" style="margin:0 0 8px">Kaun se cards dashboard par nazar aayen — tick hatayein to card chhup jayega.</p>'
    +'<div class="dset-list">'+cards+'</div>'
    +'<div class="dset-controls">'
    +'<label class="dset-ctl"><span>Low Stock threshold</span><input type="number" id="ds-low" min="0" value="'+(s.dashLowThreshold||0)+'"></label>'
    +'<label class="dset-ctl"><span>Chart din</span><select id="ds-days"><option value="7">7 din</option><option value="30">30 din</option></select></label>'
    +'<label class="dset-ctl"><span>Recent sales</span><select id="ds-recent"><option value="8">8</option><option value="15">15</option><option value="20">20</option></select></label>'
    +'</div>'
    +'<button class="btn btn-green dset-save" onclick="saveDashSettings()">💾 Dashboard Settings Save</button>'
    +'<h3 style="margin:16px 0 4px">⌨️ Keyboard Shortcuts</h3>'
    +'<p class="muted small" style="margin:0 0 8px">Kaun sa button dabane se kya hoga:</p>'
    +'<div class="dset-keys">'+keys+'</div>'
    +'</div>';
}
window.saveDashSettings = function(){
  if(!usr_require("settings")) return;
  if(typeof License!=="undefined" && !License.requireBilling()) return;
  try{
    DB.settings = DB.settings||{};
    var h = {};
    document.querySelectorAll('#dash-settings-card [data-dc]').forEach(function(cb){
      if(!cb.checked) h[cb.getAttribute('data-dc')] = true;
    });
    DB.settings.dashHidden = h;
    DB.settings.dashLowThreshold = Number(document.getElementById('ds-low').value)||0;
    DB.settings.dashChartDays = Number(document.getElementById('ds-days').value)||7;
    DB.settings.dashRecentCount = Number(document.getElementById('ds-recent').value)||8;
    saveDB(); toast('Dashboard settings saved ✓','ok'); log('Dashboard settings updated','');
  }catch(e){ toast('Save failed: '+e.message,'err'); }
};
function injectDashSettings(){
  if(document.getElementById('dash-settings-card')) return;
  var body = document.getElementById('view-body');
  if(!body) return;
  var tmp = document.createElement('template'); tmp.innerHTML = dashSettingsHTML();
  body.appendChild(tmp.content);
  try{
    var s = DB.settings||{};
    var dd = document.getElementById('ds-days'); if(dd) dd.value = String(s.dashChartDays||7);
    var dr = document.getElementById('ds-recent'); if(dr) dr.value = String(s.dashRecentCount||8);
  }catch(e){}
}
var _showView = (typeof showView!=='undefined') ? showView : null;
if(_showView){
  showView = function(view, param){
    _showView(view, param);
    if(view==='settings' && typeof currentView!=='undefined' && currentView==='settings') setTimeout(injectDashSettings, 0);
  };
}
var _render = (typeof render!=='undefined') ? render : null;
if(_render){
  render = function(){
    _render();
    try{ if(typeof currentView!=='undefined' && currentView==='settings') injectDashSettings(); }catch(e){}
  };
}
document.addEventListener('DOMContentLoaded', function(){
  setTimeout(updateStatusBar, 800);
  try{
    /* move window buttons to the right end of the topbar (Windows convention) */
    var wb = document.querySelector('.tb-winbtns'), tb = document.getElementById('topbar');
    if(wb && tb){ wb.style.marginLeft = 'auto'; tb.appendChild(wb); }
  }catch(e){}
});
})();
</script>
"""

def main():
    html = BASE.read_text(encoding="utf-8", errors="replace")
    orig_len = len(html)
    print(f"base: {BASE.name} ({orig_len} chars)")

    # 1. title
    _old_title = "<title>Rcpt-017-0002</title>"
    assert _old_title in html, "base title not found"
    html = html.replace(_old_title, "<title>Agri Mall POS</title>")

    # 2. head injections (after v30 styles so overrides win)
    assert "</head>" in html
    html = html.replace("</head>", HEAD_INJECT + "\n</head>", 1)

    # 3. topbar: drag region + window controls
    assert TOPBAR_PATCH_FROM in html
    html = html.replace(TOPBAR_PATCH_FROM, TOPBAR_PATCH_TO, 1)

    # 4. status bar before modal-root (version auto-syncs from tauri.conf.json every build)
    assert 'id="modal-root"' in html
    _ver = json.loads((ROOT / "src-tauri" / "tauri.conf.json").read_text(encoding="utf-8"))["version"]
    html = html.replace('<div id="modal-root"', STATUSBAR_HTML.replace('__APP_VERSION__', 'v'+_ver+'-desktop') + '\n<div id="modal-root"', 1)

    # 5a. dashboard chart days: for(let i=6;i>=0;i--) -> settings-driven
    old_chart = "for(let i=6;i>=0;i--)"
    assert old_chart in html, "chart loop not found"
    html = html.replace(old_chart, "for(let i=(((DB.settings&&DB.settings.dashChartDays)||7)-1);i>=0;i--)", 1)

    # 5b. recent count: .slice(0,8) in vDashboard recent line
    old_recent = 'const recent = DB.sales.slice().sort((a,b)=>((b.date||"").localeCompare(a.date||"")||(b.no||"").localeCompare(a.no||""))).slice(0,8);'
    assert old_recent in html, "recent line not found"
    html = html.replace(old_recent,
        'const recent = DB.sales.slice().sort((a,b)=>((b.date||"").localeCompare(a.date||"")||(b.no||"").localeCompare(a.no||""))).slice(0,((DB.settings&&DB.settings.dashRecentCount)||8));', 1)

    # 5c. low-stock threshold default (Sale OFF products never count as low stock)
    old_low = "const low = DB.products.filter(p=>p.active!==false && wh_sellableQty(p) <= (Number(p.alertQty)||0));"
    assert old_low in html, "low line not found"
    html = html.replace(old_low,
        "const low = DB.products.filter(p=>p.active!==false && wh_sellableQty(p) <= (Number(p.alertQty)||((DB.settings&&DB.settings.dashLowThreshold)||0)));", 1)

    # (5d removed — card visibility is handled at runtime by label matching in the
    # bridge; build-time tagging proved fragile across views sharing .stat cards)

    # 5e. backupNow: route through Tauri when available
    old_bk = 'if(!download(fname, JSON.stringify(backupPayload()), "application/json")) return;'
    assert old_bk in html, "backupNow hook not found"
    html = html.replace(old_bk,
        'if(window.__TAURI__||window.__TAURI_INTERNALS__){tauriBackupNow(fname,auto);return;}'
        + old_bk, 1)

    # 6. bridge JS before </body>
    bridge = BRIDGE_JS.replace("__DASH_CARDS__", repr(DASH_CARDS))
    assert "</body>" in html
    html = html.replace("</body>", bridge + "\n</body>", 1)

    # 7. write output + copy assets
    SRC.mkdir(parents=True, exist_ok=True)
    (SRC / "index.html").write_text(html, encoding="utf-8")
    for d in ["css", "assets/fonts", "assets/icons"]:
        (SRC / d).mkdir(parents=True, exist_ok=True)
    for f in (ROOT / "src" / "assets" / "fonts").glob("*"):
        pass  # fonts already in place
    # 7b. mobile bridge: Capacitor/Android shim, loaded via <script> in <head>
    # (no-ops on desktop Tauri and plain browsers). Copied here so CI builds
    # that regenerate src/ from pos-base.html stay reproducible.
    _bridge_src = ROOT / "mobile" / "mobile-bridge.js"
    if _bridge_src.exists():
        shutil.copyfile(_bridge_src, SRC / "mobile-bridge.js")

    print(f"wrote src/index.html ({len(html)} chars, +{len(html)-orig_len} from injections)")

if __name__ == "__main__":
    main()
