/* ---------------- License hook (SaaS) ----------------
   ONE place for license logic. Phase 4 replaces the stub activation with a
   real check (free Apps Script endpoint). Until then the app runs in
   "setup" mode and never blocks on licensing.

   License types (Akbar, 18 Nov 2026):
     - "year":     1-year licence, expiresAt = activatedAt + 365 days
     - "lifetime": no expiry (expiresAt = null)

   Stored in DB.settings.license:
     { key, type, shopName, activatedAt, expiresAt, status }
   States: "setup" (no licence yet) | "trial" | "active" | "expired"
*/
var License = (function(){
  function stored(){ return (DB.settings && DB.settings.license) || null; }

  function getStatus(){
    var lic = stored();
    if(!lic || !lic.key) return { state:"setup", type:null, expiresAt:null, daysLeft:null };
    if(lic.type === "lifetime") return { state:"active", type:"lifetime", expiresAt:null, daysLeft:null };
    var exp = Number(lic.expiresAt || 0);
    if(!exp) return { state:"setup", type:lic.type, expiresAt:null, daysLeft:null };
    var daysLeft = Math.ceil((exp - Date.now()) / 86400000);
    if(daysLeft < 0) return { state:"expired", type:lic.type, expiresAt:exp, daysLeft:daysLeft };
    return { state:"active", type:lic.type, expiresAt:exp, daysLeft:daysLeft };
  }

  function isActive(){
    var s = getStatus();
    return s.state === "active" || s.state === "setup" || s.state === "trial";
  }

  // Called once at startup (wired by the integrator, after loadDB).
  // Phase 4: show the activation screen when state is "setup"/"expired".
  // Today: never blocks — just logs + shows a soft banner on the dashboard.
  function checkAtStartup(){
    var s = getStatus();
    if(s.state === "setup"){
      try{ console.info("[license] setup mode — activation arrives in Phase 4"); }catch(e){}
    }
    return s;
  }

  // STUB — Phase 4 implements real activation against the Apps Script endpoint.
  // key format (Phase 4): XXXX-XXXX-XXXX-XXXX. Returns {ok, reason}.
  function activate(key){
    void key;
    return { ok:false, reason:"License activation Phase 4 mein banegi." };
  }

  function statusText(){
    var s = getStatus();
    if(s.state === "setup") return "License setup baaki hai";
    if(s.state === "expired") return "License expired";
    if(s.type === "lifetime") return "Lifetime licence";
    return "Licence active" + (s.daysLeft !== null ? " (" + s.daysLeft + " din baaki)" : "");
  }

  return { getStatus:getStatus, isActive:isActive, checkAtStartup:checkAtStartup,
           activate:activate, statusText:statusText, stored:stored };
})();
