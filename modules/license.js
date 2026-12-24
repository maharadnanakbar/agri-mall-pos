/* ---------------- License (SaaS) — Phase 4: real activation ----------------
   Agri Mall POS — licensed one-time. NO trial period (Akbar, 20 Nov 2026).

   License types:
     - "year":     1-year licence, expiresAt = activatedAt + 365 days
     - "lifetime": no expiry (expiresAt = null)

   Key format: AMPOS-XXXX-XXXX-XXXX-XXXX — 4th group is a checksum of the
   first three (same algorithm in license-server/Code.gs). The app checks
   format + checksum locally; the server sheet lookup is the real check.

   Stored in DB.settings.license:
     { key, type, activatedAt, expiresAt, status, lastCheck }
   States: "setup" (no key yet — app BLOCKED on activation screen) |
           "active" | "expired" (billing locked, viewing allowed) |
           "revoked" (blocked).
   There is NO "trial" state.

   Server: ONE free Google Apps Script project (license-server/Code.gs) —
   it is both the license API (activate/check) and Akbar's admin panel.
   The app calls it with the same POST pattern as the sheet sync
   (Content-Type: text/plain, no CORS preflight).

   Offline grace (1-YEAR only): if a periodic check fails (no internet),
   billing keeps working for 7 days from the last successful check, then
   locks until a check succeeds. LIFETIME never grace-locks (v1.3.10,
   Akbar 24 Dec 2026): the background check still runs for revocation +
   2-device limit, but a failed/offline check never stops billing. A "revoked"/"expired" answer from the server overrides
   local state immediately. A licence record with NEITHER lastCheck NOR
   activatedAt fails CLOSED (grace exhausted, billing locked) — it must
   never bill on an unverifiable record.
*/

/* ===== LICENSE SERVER URL — Akbar deploys license-server/Code.gs as a web
   app and pastes the /exec URL here (replacing the placeholder below),
   then rebuilds. Until then activation shows "server not set up yet". ===== */
var LICENSE_ENDPOINT = "https://script.google.com/macros/s/AKfycbx4tJ6bZ6NVqkUz7S7erGpbB1p9qjcMUwnukIxEW-FcM4dsJ8S1OoBCOuPX6MQxskJczQ/exec";

var License = (function(){
  var ALPH = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789"; // no 0/O/1/I — no confusion
  var GRACE_MS = 7 * 24 * 60 * 60 * 1000;         // 7 days offline grace
  // v1.3.1: re-check at most every 6 hours (was 24h). A revoked licence
  // used to survive up to a full day on an active session; the hourly
  // timer + boot check now actually re-validate within ~6h. One tiny
  // sheet read per device per 6h is negligible server load.
  var RECHECK_MS = 6 * 60 * 60 * 1000;            // re-check at most every 6h
  var _recheckTimer = null;

  /* ---------- key format + checksum (must match Code.gs) ---------- */
  function checksumFor(first12){
    var h = 7;
    for(var i = 0; i < first12.length; i++){ h = (h * 31 + first12.charCodeAt(i)) % 1000003; }
    var out = "", n = h;
    for(var j = 0; j < 4; j++){ out += ALPH[n % 32]; n = Math.floor(n / 32); }
    return out;
  }
  // "ampos-abcd efgh-ijkl-mnop" / dashes optional -> "AMPOS-ABCD-EFGH-IJKL-MNOP"
  function normalizeKey(key){
    if(!key) return "";
    var k = String(key).toUpperCase().replace(/[^A-Z0-9]/g, "");
    if(k.indexOf("AMPOS") === 0) k = k.slice(5);
    if(k.length !== 16) return String(key).toUpperCase().trim();
    return "AMPOS-" + k.slice(0, 4) + "-" + k.slice(4, 8) + "-" + k.slice(8, 12) + "-" + k.slice(12, 16);
  }
  function formatValid(key){
    return /^AMPOS-[A-Z0-9]{4}-[A-Z0-9]{4}-[A-Z0-9]{4}-[A-Z0-9]{4}$/.test(normalizeKey(key));
  }
  function checksumValid(key){
    var k = normalizeKey(key);
    if(!formatValid(k)) return false;
    var parts = k.split("-");
    return checksumFor(parts[1] + parts[2] + parts[3]) === parts[4];
  }
  function keyValid(key){ return formatValid(key) && checksumValid(key); }

  /* ---------- machine fingerprint (persistent per device) ---------- */
  var _memMachine = null;
  function machineId(){
    var k = LS_KEY + "_machine";
    try{
      var m = localStorage.getItem(k);
      if(!m){
        m = "m-" + (typeof crypto !== "undefined" && crypto.randomUUID ? crypto.randomUUID()
          : ("xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx".replace(/[xy]/g, function(c){
              var r = Math.random() * 16 | 0;
              return (c === "x" ? r : (r & 0x3 | 0x8)).toString(16);
            })));
        localStorage.setItem(k, m);
      }
      return m;
    }catch(e){
      if(!_memMachine) _memMachine = "m-mem-" + Date.now() + "-" + Math.floor(Math.random() * 1e9);
      return _memMachine;
    }
  }

  /* v1.3.10: device type server ko bhejte hain taake PC aur Mobile ki
     binding alag pehchani jaye aur panel se alag alag reset ho sake.
     Mobile app (Capacitor) me bridge __MOBILE_POS__ set karta hai. */
  function deviceType(){
    try{
      if(typeof window !== "undefined" && (window.__MOBILE_POS__ || (window.Capacitor && window.Capacitor.isNativePlatform && window.Capacitor.isNativePlatform()))) return "mobile";
    }catch(e){}
    return "pc";
  }

  /* ---------- state ---------- */
  function stored(){ return (DB.settings && DB.settings.license) || null; }
  function endpoint(){ return LICENSE_ENDPOINT; }
  function endpointConfigured(){
    return !!LICENSE_ENDPOINT && LICENSE_ENDPOINT.indexOf("PASTE_YOUR_LICENSE_SCRIPT_URL") < 0;
  }
  function graceDaysLeft(){
    var lic = stored();
    if(!lic) return null;
    var lc = Number(lic.lastCheck || lic.activatedAt || 0);
    // v1.3.1: fail CLOSED. A record with neither timestamp is unverifiable
    // (corrupt import / hand-made record) — it used to return null, which
    // made graceLocked false and let it bill forever offline. 0 grace days
    // left locks billing; data stays viewable.
    if(!lc) return 0;
    // v1.3.9: future lastCheck (5 min se zyada aage — 2084 clock jump) par
    // grace 0: billing lock + recheck force. Pehle clamp kar ke grace
    // hamesha 7 din rehti thi aur revoked key bhi bill karti rehti thi.
    if(lc > Date.now() + 5*60*1000) return 0;
    if(lc > Date.now()) lc = Date.now();
    return Math.max(0, 7 - Math.floor((Date.now() - lc) / 86400000));
  }
  function getStatus(){
    var lic = stored();
    if(!lic || !lic.key) return { state:"setup", type:null, expiresAt:null, daysLeft:null, graceLocked:false, lastCheck:null };
    if(lic.status === "expired") return { state:"expired", type:lic.type || null, expiresAt:lic.expiresAt || null, daysLeft:0, graceLocked:false, lastCheck:lic.lastCheck || null };
    if(lic.status === "revoked") return { state:"revoked", type:lic.type || null, expiresAt:lic.expiresAt || null, daysLeft:null, graceLocked:false, lastCheck:lic.lastCheck || null };
    if(lic.type === "lifetime"){
      // v1.3.10 (Akbar, 24 Dec 2026): lifetime par offline/check-fail se
      // billing KABHI lock nahi hogi — purana ya future (2084 clock)
      // lastCheck bhi nahi. Background check phir bhi chalta hai:
      // server revoked confirm kare to upar wala revoked state lock
      // karta hai. Sirf bilkul unverifiable record (na lastCheck, na
      // activatedAt — hand-made/corrupt) fail-closed rehta hai.
      var unverifiable = !(Number(lic.lastCheck || 0) || Number(lic.activatedAt || 0));
      return { state:"active", type:"lifetime", expiresAt:null, daysLeft:null, graceLocked:unverifiable, lastCheck:lic.lastCheck || null };
    }
    var exp = Number(lic.expiresAt || 0);
    if(!exp) return { state:"setup", type:lic.type, expiresAt:null, daysLeft:null, graceLocked:false, lastCheck:lic.lastCheck || null };
    // v1.3.1: expiry is exact. Math.ceil used to overrun by ~24h BOTH ways:
    // expiring in 1h showed 1 day left, and a licence expired 1h ago showed
    // daysLeft -0 (not < 0) so it stayed "active" for up to a day past expiry.
    // Now: expired the moment exp passes, and daysLeft is whole days left.
    if(exp <= Date.now()) return { state:"expired", type:lic.type, expiresAt:exp, daysLeft:0, graceLocked:false, lastCheck:lic.lastCheck || null };
    var daysLeft = Math.floor((exp - Date.now()) / 86400000);
    var g2 = graceDaysLeft();
    return { state:"active", type:lic.type, expiresAt:exp, daysLeft:daysLeft, graceLocked:(g2 !== null && g2 <= 0), lastCheck:lic.lastCheck || null };
  }
  // ONLY "active" counts — "setup" no longer counts (no trial).
  function isActive(){ return getStatus().state === "active"; }
  // Billing needs an active licence AND a fresh (<=7 day old) server check.
  function canBill(){
    var s = getStatus();
    return s.state === "active" && !s.graceLocked;
  }
  function lockMessage(){
    var s = getStatus();
    if(s.state === "setup") return "License activate nahi hai — pehle license key dalein.";
    if(s.state === "revoked") return "License revoke ho gayi hai — Akbar se rabta karein.";
    if(s.state === "expired") return "License expire ho gayi — billing band hai. Renew ke liye Akbar se rabta karein.";
    if(s.graceLocked) return "License check 7 din se nahi ho saka — billing band hai. Internet se connect karein aur Settings se license dobara check karein.";
    return "License active nahi hai.";
  }
  // Save-path gate: true = billing allowed, else toast + false (caller returns).
  function requireBilling(){
    if(canBill()) return true;
    try{ toast(lockMessage(), "err"); }catch(e){}
    return false;
  }

  /* ---------- server calls (same POST pattern as sheet sync) ---------- */
  function callApi(action, body, timeoutMs){
    var payload = { action: action };
    for(var k in body) payload[k] = body[k];
    var ctl = null, timer = null;
    try{
      if(typeof AbortController !== "undefined"){
        ctl = new AbortController();
        timer = setTimeout(function(){ try{ ctl.abort(); }catch(e){} }, timeoutMs || 20000);
      }
    }catch(e){}
    return fetch(LICENSE_ENDPOINT, {
      method:"POST",
      headers:{ "Content-Type":"text/plain" },
      body: JSON.stringify(payload),
      signal: ctl ? ctl.signal : undefined
    }).then(function(r){
      if(timer) clearTimeout(timer);
      if(!r.ok) throw new Error("HTTP " + r.status);
      return r.json();
    }).catch(function(e){
      if(timer) clearTimeout(timer);
      throw e;
    });
  }

  /* ---------- activation ---------- */
  function activate(key){
    var k = normalizeKey(key);
    if(!formatValid(k)) return Promise.resolve({ ok:false, reason:"Key ka format ghalat hai. Key is tarah honi chahiye: AMPOS-XXXX-XXXX-XXXX-XXXX" });
    if(!checksumValid(k)) return Promise.resolve({ ok:false, reason:"Key ghalat hai — harf dobara check karein." });
    if(!endpointConfigured()) return Promise.resolve({ ok:false, reason:"License server abhi set nahi hua — Akbar se rabta karein." });
    return callApi("activate", { key:k, machineId:machineId(), deviceType:deviceType() }).then(function(j){
      if(!j || !j.ok) return { ok:false, reason:(j && j.error) || "Activation fail ho gayi." };
      DB.settings = DB.settings || {};
      DB.settings.license = {
        key:k, type:j.type, activatedAt:j.activatedAt, expiresAt:j.expiresAt,
        status:"active", lastCheck:Date.now()
      };
      try{ saveDB(); }catch(e){}
      return { ok:true, type:j.type, expiresAt:j.expiresAt };
    }).catch(function(e){
      return { ok:false, reason:"License server se rabta nahi ho saka — internet check karein." };
    });
  }

  /* ---------- periodic re-check ---------- */
  function applyServerState(status, type, expiresAt){
    var lic = stored();
    if(!lic) return;
    var changed = lic.status !== status;
    lic.status = status;
    if(type) lic.type = type;
    if(expiresAt !== undefined && expiresAt !== null) lic.expiresAt = expiresAt;
    lic.lastCheck = Date.now();
    try{ saveDB(); }catch(e){}
    updateBanner();
    if(status === "revoked"){
      if(changed){ try{ toast("License revoke ho gayi hai — app band ho rahi hai.", "err"); }catch(e){} }
      forceToActivation("revoked");
    } else if(status === "expired" && changed){
      try{ toast("License expire ho gayi — billing band hai. Renew ke liye Akbar se rabta karein.", "err"); }catch(e){}
    }
  }
  // Server says revoked: log out and block on the activation screen.
  function forceToActivation(reason){
    try{ if(typeof session !== "undefined" && session && typeof logout === "function") logout(); }catch(e){}
    try{ session = null; }catch(e){}
    showActivationScreen(reason);
  }
  function recheck(manual){
    var lic = stored();
    if(!lic || !lic.key) return Promise.resolve({ ok:false, reason:"no-key" });
    if(!endpointConfigured()) return Promise.resolve({ ok:false, reason:"no-endpoint" });
    // v1.3.9: future lastCheck throttle ko hara na sake — recheck force.
    if(!manual && lic.lastCheck && Number(lic.lastCheck) <= Date.now() + 5*60*1000 && (Date.now() - Number(lic.lastCheck)) < RECHECK_MS)
      return Promise.resolve({ ok:false, reason:"not-due" });
    return callApi("check", { key:lic.key, machineId:machineId(), deviceType:deviceType() }).then(function(j){
      if(!j || !j.ok){
        if(j && j.status === "revoked"){ applyServerState("revoked", null, null); return { ok:true, status:"revoked" }; }
        if(j && j.status === "expired"){ applyServerState("expired", j.type, j.expiresAt); return { ok:true, status:"expired" }; }
        return { ok:false, reason:(j && j.error) || "check failed" };
      }
      var st = j.status; // active | expired | revoked
      if(st === "revoked"){ applyServerState("revoked", null, null); return { ok:true, status:"revoked" }; }
      if(st === "expired"){ applyServerState("expired", j.type, j.expiresAt); return { ok:true, status:"expired" }; }
      lic.type = j.type;
      lic.expiresAt = j.expiresAt;
      lic.status = "active";
      lic.lastCheck = Date.now();
      try{ saveDB(); }catch(e){}
      updateBanner();
      return { ok:true, status:"active", daysLeft:j.daysLeft };
    }).catch(function(){
      // Offline: grace logic (7 days from lastCheck) decides billing. No state change.
      updateBanner();
      return { ok:false, reason:"offline" };
    });
  }
  function recheckManual(){
    try{ toast("License check ho rahi hai...", "ok"); }catch(e){}
    recheck(true).then(function(r){
      if(r.ok){ try{ toast("License check ho gayi: " + statusText(), "ok"); }catch(e){} }
      else if(r.reason === "offline"){ try{ toast("Internet nahi — license check nahi ho saki.", "err"); }catch(e){} }
      else if(r.reason === "no-endpoint"){ try{ toast("License server abhi set nahi hua — Akbar se rabta karein.", "err"); }catch(e){} }
      else { try{ toast("License check fail: " + (r.reason || ""), "err"); }catch(e){} }
      try{ if(typeof render === "function") render(); }catch(e){}
    });
  }

  // Called once at startup (after loadDB). Returns status; kicks off a
  // background re-check when due, plus an hourly timer for long sessions.
  function checkAtStartup(){
    var s = getStatus();
    if(s.state === "active"){
      try{ recheck(false); }catch(e){}
      if(!_recheckTimer){
        try{ _recheckTimer = setInterval(function(){ try{ recheck(false); }catch(e){} }, 60 * 60 * 1000); }catch(e){}
      }
    }
    return s;
  }

  /* ---------- activation screen ---------- */
  function showActivationScreen(reason){
    ["login-screen", "setup-screen", "app"].forEach(function(id){
      var el = document.getElementById(id);
      if(el) el.classList.add("hidden");
    });
    var lic = document.getElementById("license-screen");
    if(lic) lic.classList.remove("hidden");
    var msg = document.getElementById("lic-msg");
    if(msg){
      if(reason === "revoked") msg.textContent = "Ye license revoke kar di gayi hai. Nayi key dalein ya Akbar se rabta karein.";
      else if(reason === "expired") msg.textContent = "License expire ho gayi hai. Renew key dalein.";
      else msg.textContent = "App use karne ke liye apni license key dalein. Key Akbar Sons se milti hai.";
    }
    var note = document.getElementById("lic-server-note");
    if(note){
      if(endpointConfigured()) note.classList.add("hidden");
      else note.classList.remove("hidden");
    }
    var inp = document.getElementById("lic-key");
    if(inp) inp.focus();
  }
  function hideActivationScreen(){
    var lic = document.getElementById("license-screen");
    if(lic) lic.classList.add("hidden");
  }
  function onActivateClick(){
    var inp = document.getElementById("lic-key");
    var btn = document.getElementById("lic-activate-btn");
    var key = inp ? inp.value : "";
    if(btn){ btn.disabled = true; btn.textContent = "Activate ho raha hai..."; }
    activate(key).then(function(r){
      if(btn){ btn.disabled = false; btn.textContent = "Activate Karein"; }
      if(!r.ok){
        try{ toast(r.reason, "err"); }catch(e){}
        if(inp) inp.focus();
        return;
      }
      hideActivationScreen();
      try{ toast(r.type === "lifetime" ? "Lifetime license activate ho gayi!" : "License activate ho gayi!", "ok"); }catch(e){}
      try{ if(typeof bootAfterLicense === "function") bootAfterLicense(); }catch(e){}
    });
  }

  /* ---------- banner + settings ---------- */
  function updateBanner(){
    var el = document.getElementById("license-banner");
    if(!el) return;
    var s = getStatus();
    if(s.state === "expired"){
      el.classList.remove("hidden");
      el.innerHTML = '<span style="font-size:18px">⚠️</span><span>License expire ho gayi — billing band hai. Renew ke liye Akbar se rabta karein.</span>';
    } else if(s.state === "active" && s.graceLocked){
      el.classList.remove("hidden");
      el.innerHTML = '<span style="font-size:18px">⚠️</span><span>License check 7 din se nahi ho saka (internet nahi) — billing band hai. Internet se connect karein aur Settings se "License dobara check karein" dabayein.</span>';
    } else if(s.state === "active" && s.daysLeft !== null && s.daysLeft <= 7){
      el.classList.remove("hidden");
      el.innerHTML = '<span style="font-size:18px">⏰</span><span>License ' + s.daysLeft + ' din me expire ho jayegi — renew ke liye Akbar se rabta karein.</span>';
    } else {
      el.classList.add("hidden");
    }
  }
  function maskedKey(){
    var lic = stored();
    if(!lic || !lic.key) return "—";
    return lic.key.slice(0, 6) + "****-****-****-" + lic.key.slice(-4);
  }
  function statusText(){
    var s = getStatus();
    if(s.state === "setup") return "License setup baaki hai";
    if(s.state === "revoked") return "License revoke ho gayi hai";
    if(s.state === "expired") return "License expired";
    if(s.type === "lifetime") return "Lifetime licence";
    return "Licence active" + (s.daysLeft !== null ? " (" + s.daysLeft + " din baaki)" : "");
  }
  function settingsHtml(){
    try{ if(typeof isAdmin === "function" && !isAdmin()) return ""; }catch(e){ return ""; }
    var s = getStatus();
    var expRow = "";
    if(s.expiresAt){
      var dstr = "";
      try{ dstr = fmtDate(new Date(s.expiresAt).toISOString().slice(0, 10)); }catch(e){ dstr = new Date(s.expiresAt).toLocaleDateString(); }
      expRow = '<tr><td>Expiry</td><td><b>' + esc(dstr) + '</b></td></tr>';
    }
    var daysRow = (s.daysLeft !== null)
      ? '<tr><td>Din baaki</td><td><b>' + s.daysLeft + '</b></td></tr>' : "";
    return '<div class="card" id="lic-settings-card"><h3>🔑 License</h3>' +
      '<table class="tbl">' +
      '<tr><td>Status</td><td><b>' + esc(statusText()) + '</b></td></tr>' +
      '<tr><td>Key</td><td><b>' + esc(maskedKey()) + '</b></td></tr>' +
      '<tr><td>Type</td><td><b>' + (s.type === "lifetime" ? "Lifetime" : s.type === "year" ? "1-Year" : "—") + '</b></td></tr>' +
      expRow + daysRow +
      '</table>' +
      '<button class="btn btn-blue mt" onclick="License.recheckManual()">License dobara check karein</button>' +
      '<p class="small mt">License renew ya nayi key ke liye Akbar se rabta karein.</p></div>';
  }

  return {
    getStatus:getStatus, isActive:isActive, canBill:canBill, requireBilling:requireBilling,
    lockMessage:lockMessage, graceDaysLeft:graceDaysLeft,
    checkAtStartup:checkAtStartup, activate:activate, recheck:recheck, recheckManual:recheckManual,
    statusText:statusText, stored:stored, maskedKey:maskedKey, settingsHtml:settingsHtml,
    updateBanner:updateBanner, showActivationScreen:showActivationScreen,
    hideActivationScreen:hideActivationScreen, onActivateClick:onActivateClick,
    machineId:machineId, deviceType:deviceType, endpoint:endpoint, endpointConfigured:endpointConfigured,
    callApi:callApi,
    normalizeKey:normalizeKey, formatValid:formatValid, checksumValid:checksumValid,
    keyValid:keyValid, checksumFor:checksumFor
  };
})();
