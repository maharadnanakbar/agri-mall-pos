/* ================= WS3 — Users & Security =================
   Per-user accounts (username + salted password hash), granular
   permissions, login history, general record locking, system info,
   and first/last date validation.

   Inlined into pos-base.html by the integrator (appended at the end of
   the main <script>, before the boot section). Shares the global scope
   of pos-base.html: DB, saveDB(), render(), toast(), go(), esc(), fmt(),
   fmtDate(), fmtDateTime(), todayStr(), uid(), log(), isAdmin(),
   session, openModal(), closeModal(), keepSearchFocus(), APP_VER,
   LS_KEY, recordDelete().

   SECURITY NOTE — password hashing: passwords are stored as a SALTED,
   ITERATED hash (cyrb53, 2000 rounds, per-user random salt). Plaintext
   is NEVER stored. cyrb53 is a fast non-cryptographic hash — it is a
   big step up from the old plaintext PINs, but Phase 4 may upgrade to
   PBKDF2/SHA-256 (SubtleCrypto, async). The upgrade path is isolated:
   only usr_hashPassword / usr_verifyPassword change, and the `hashVer`
   field on each user record marks which scheme produced its hash
   (hashVer 1 = this cyrb53 scheme). Verify-then-rehash on login can
   migrate users transparently.
   ================================================================ */

/* ---------------- password hashing (salted, synchronous) ---------------- */
// cyrb53 — small, fast, deterministic 64-bit (hex) hash. NOT a KDF on its
// own; usr_hashPassword iterates it 2000x with the salt mixed in.
function usr_cyrb53(str, seed){
  var h1 = 0xdeadbeef ^ seed, h2 = 0x41c6ce57 ^ seed;
  for(var i = 0, ch; i < str.length; i++){
    ch = str.charCodeAt(i);
    h1 = Math.imul(h1 ^ ch, 2654435761);
    h2 = Math.imul(h2 ^ ch, 1597334677);
  }
  h1 = Math.imul(h1 ^ (h1 >>> 16), 2246822507) ^ Math.imul(h2 ^ (h2 >>> 13), 3266489909);
  h2 = Math.imul(h2 ^ (h2 >>> 16), 2246822507) ^ Math.imul(h1 ^ (h1 >>> 13), 3266489909);
  return (h2 >>> 0).toString(16).padStart(8, "0") + (h1 >>> 0).toString(16).padStart(8, "0");
}
function usr_newSalt(){
  var s = "";
  var chars = "abcdefghijklmnopqrstuvwxyz0123456789";
  for(var i = 0; i < 16; i++) s += chars.charAt(Math.floor(Math.random() * chars.length));
  return s + Date.now().toString(36);
}
function usr_hashPassword(password, salt){
  var h = usr_cyrb53(salt + "\0" + password, 0);
  for(var i = 0; i < 2000; i++) h = usr_cyrb53(h + "\0" + salt + "\0" + i, i + 1);
  return h;
}
function usr_verifyPassword(password, user){
  if(!user || !user.salt || !user.passwordHash) return false;
  return usr_hashPassword(password || "", user.salt) === user.passwordHash;
}

/* ---------------- permissions ---------------- */
var usr_PERMS = ["sell", "pay", "books", "reports", "settings"];
var usr_PERM_LABELS = {
  sell: "Sale (nayi + edit)",
  pay: "Payments (in / out)",
  books: "Khata / Books",
  reports: "Reports",
  settings: "Settings + Users"
};
function usr_allPerms(){ return {sell: true, pay: true, books: true, reports: true, settings: true}; }
// Old Staff abilities, as permissions: sell + pay + view khata; no reports/settings.
function usr_defaultStaffPerms(){ return {sell: true, pay: true, books: true, reports: false, settings: false}; }
function usr_normPerms(p){
  var out = {};
  usr_PERMS.forEach(function(k){ out[k] = !!(p && p[k]); });
  return out;
}
// Function-level permission check. Admin always has every permission.
function usr_can(perm){
  if(!session) return false;
  if(session.role === "admin") return true;
  var p = session.permissions || {};
  return p[perm] === true;
}
// Guard for the top of a mutating function: returns true when allowed,
// otherwise shows the "ijazat nahi hai" toast and returns false.
function usr_require(perm){
  if(usr_can(perm)) return true;
  toast("Is kaam ki ijazat nahi hai — Admin se rabta karein.", "err");
  return false;
}
// View/nav visibility — buildNav filter + showView gate dono yehi use karte
// hain (integrator §7.2–7.3). Unknown views (newsale waghera ke ilawa) visible.
function usr_navVisible(id){
  if(id === "settings") return usr_can("settings");
  if(id === "reports") return usr_can("reports");
  if(id === "users" || id === "loginhistory" || id === "sysinfo" || id === "logs" || id === "accounting") return isAdmin(); // accounting: WS2 §5.2/5.3 admin-only (restored — WS3 §7.2/7.3 replaced the old admin-only lists with this gate)
  if(id === "accounts" || id === "payments") return usr_can("books");
  if(id === "newsale" || id === "parked") return usr_can("sell");
  return true;
}

// Minimum password length (M-G10 — raised from 4 to 6).
var usr_MIN_PASSWORD_LEN = 6;
// Login lockout (M-G10): 5 consecutive failures → 15-minute lock, per username.
var usr_LOGIN_MAX_FAILS = 5;
var usr_LOGIN_LOCK_MS = 15 * 60 * 1000;

/* ---------------- users collection ---------------- */
function usr_users(){ return DB.users || (DB.users = []); }
function usr_findUser(id){ return usr_users().find(function(u){ return u.id === id; }) || null; }
function usr_findByUsername(username){
  var n = String(username || "").trim().toLowerCase();
  if(!n) return null;
  return usr_users().find(function(u){ return (u.username || "").toLowerCase() === n; }) || null;
}
// Is this id the currently logged-in session user? (M-S17 — self-edit wiring.)
function usr_isSelf(id){
  return !!(typeof session !== "undefined" && session && session.userId && id && session.userId === id);
}
// Username uniqueness (trimmed, case-insensitive, among non-deleted users;
// update excludes self via excludeId). Login lookup (usr_findByUsername) is
// separate — it must still find the record even if it was deactivated.
function usr_usernameTaken(username, excludeId){
  var n = String(username || "").trim().toLowerCase();
  if(!n) return false;
  return usr_users().some(function(u){
    return u.id !== excludeId && !u.deleted && (u.username || "").toLowerCase() === n;
  });
}
function usr_sessionUser(){
  if(!session || !session.userId) return null;
  return usr_findUser(session.userId);
}
function usr_activeAdmins(){ return usr_users().filter(function(u){ return u.role === "admin" && u.active; }); }
// Last-admin protection: never deactivate/demote the only active admin.
function usr_isLastActiveAdmin(id){
  var list = usr_activeAdmins();
  return list.length === 1 && list[0].id === id;
}
function usr_validUsername(u){ return /^[a-z0-9._-]{3,20}$/i.test(u || ""); }

// opts: {username, name, password, role, permissions}
//
// C1 — NO caller-supplied bypass: the old `sys` parameter ({system:true})
// let anyone with console access mint an admin pre-login via the Users
// namespace, so it was removed entirely. The ONLY no-admin path is the
// first-admin path, gated INSIDE this function on non-forgeable DB state:
// zero users exist AND setup has not completed yet. Once setup is done
// (or any user exists) only a logged-in Admin can create users.
// Billing gate (M-G7) applies to every caller EXCEPT the first-admin path:
// at fresh setup the licence is still in "setup" state (canBill() false),
// so gating first-admin creation would brick a fresh install.
function usr_createUser(opts){
  var _firstAdmin = usr_users().length === 0 && !(DB.settings && DB.settings.setupDone);
  if(!_firstAdmin && typeof License!=="undefined" && !License.requireBilling()) return {ok: false, reason: "License active nahi hai — billing band hai."};
  if(!_firstAdmin && !isAdmin()) return {ok: false, reason: "Sirf Admin user bana sakta hai."};
  var username = String((opts && opts.username) || "").trim();
  var name = String((opts && opts.name) || "").trim();
  var password = (opts && opts.password) || "";
  var role = (opts && opts.role === "admin") ? "admin" : "staff";
  if(!usr_validUsername(username)) return {ok: false, reason: "Username 3-20 harf ka ho (a-z, 0-9, . _ -)."};
  if(usr_usernameTaken(username)) return {ok: false, reason: "Ye username pehle se maujood hai."};
  if(!name) return {ok: false, reason: "Poora naam zaroori hai."};
  if(password.length < usr_MIN_PASSWORD_LEN) return {ok: false, reason: "Password kam az kam 6 harf ka ho."};
  var salt = usr_newSalt();
  var user = {
    id: uid("usr"), username: username, name: name,
    passwordHash: usr_hashPassword(password, salt), salt: salt, hashVer: 1,
    role: role,
    permissions: role === "admin" ? usr_allPerms() : usr_normPerms((opts && opts.permissions) || usr_defaultStaffPerms()),
    active: true, ts: Date.now()
  };
  usr_users().push(user);
  log("User banaya", username + " (" + role + ")");
  saveDB();
  return {ok: true, user: user};
}
// patch: {name, role, permissions, active, password?, username?} —
// username normally never changes (the form disables it on edit), but if
// a caller does pass one it is validated + uniqueness-checked like create.
// C10 — validate EVERYTHING before mutating anything, so a failed edit can
// never leave partial changes behind for a later saveDB() to persist.
// Belt-and-braces: a snapshot is taken first and restored on any error
// return or exception after mutation begins.
// M-S17 — returns {ok:true, user, selfChanged:true} when the edited id is
// the logged-in session user and role/active changed; the caller (pos-base
// wiring) must force a re-login then, because the live session keeps the
// old powers otherwise.
function usr_updateUser(id, patch){
  if(typeof License!=="undefined" && !License.requireBilling()) return {ok: false, reason: "License active nahi hai — billing band hai."};
  if(!isAdmin()) return {ok: false, reason: "Sirf Admin user badal sakta hai."};
  var u = usr_findUser(id);
  if(!u) return {ok: false, reason: "User nahi mila."};
  patch = patch || {};
  // Snapshot for belt-and-braces restore (field-wise, so the DB.users
  // array keeps holding this same object).
  var snap = JSON.parse(JSON.stringify(u));
  var restore = function(){
    var keys = Object.keys(u);
    for(var i = 0; i < keys.length; i++) delete u[keys[i]];
    for(var k in snap) u[k] = snap[k];
  };
  var fail = function(reason){ restore(); return {ok: false, reason: reason}; };
  // ---- validate everything FIRST (no mutation below this line until apply) ----
  var newName = u.name, newUsername = u.username, newRole = u.role, newActive = u.active;
  var newPerms = u.permissions, newPassword = null;
  var roleChanged = false, activeChanged = false;
  if(patch.username !== undefined){
    var un = String(patch.username || "").trim();
    if(un.toLowerCase() !== (u.username || "").toLowerCase()){
      if(!usr_validUsername(un)) return fail("Username 3-20 harf ka ho (a-z, 0-9, . _ -).");
      if(usr_usernameTaken(un, u.id)) return fail("Ye username pehle se maujood hai.");
      newUsername = un;
    }
  }
  if(patch.name !== undefined){
    var nm = String(patch.name || "").trim();
    if(!nm) return fail("Poora naam zaroori hai.");
    newName = nm;
  }
  if(patch.role !== undefined && patch.role !== u.role){
    if(patch.role === "staff" && usr_isLastActiveAdmin(id))
      return fail("Aakhri Admin ko Staff nahi banaya ja sakta.");
    newRole = (patch.role === "admin") ? "admin" : "staff";
    roleChanged = true;
  }
  if(patch.permissions !== undefined && newRole !== "admin") newPerms = usr_normPerms(patch.permissions);
  if(patch.active !== undefined && patch.active !== u.active){
    if(patch.active === false && usr_isLastActiveAdmin(id))
      return fail("Aakhri Admin ko band nahi kiya ja sakta.");
    newActive = !!patch.active;
    activeChanged = true;
  }
  if(patch.password){
    if(patch.password.length < usr_MIN_PASSWORD_LEN) return fail("Password kam az kam 6 harf ka ho.");
    newPassword = patch.password;
  }
  // ---- apply (cannot fail on validation anymore) ----
  try{
    u.username = newUsername;
    u.name = newName;
    if(roleChanged){
      u.role = newRole;
      if(newRole === "admin") u.permissions = usr_allPerms();
      /* Demotion: admin ki sab permissions khatam — staff ko koi permission nahi
         milti jab tak Admin dobara khud na de (fail-closed; warna demoted user
         ke paas sab permissions reh jati thin). */
      else u.permissions = {};
    } else if(patch.permissions !== undefined && u.role !== "admin"){
      u.permissions = newPerms;
    }
    u.active = newActive;
    if(newPassword){
      u.salt = usr_newSalt();
      u.passwordHash = usr_hashPassword(newPassword, u.salt);
      u.hashVer = 1;
    }
    u.ts = Date.now();
  }catch(e){
    restore();
    return {ok: false, reason: "User update nahi ho saka."};
  }
  log("User update", u.username + (newPassword ? " (password badla)" : ""));
  saveDB();
  return {ok: true, user: u, selfChanged: usr_isSelf(id) && (roleChanged || activeChanged)};
}
function usr_resetPassword(id, newPassword){
  if(typeof License!=="undefined" && !License.requireBilling()) return {ok: false, reason: "License active nahi hai — billing band hai."};
  if(!isAdmin()) return {ok: false, reason: "Sirf Admin password reset kar sakta hai."};
  if(!newPassword || newPassword.length < usr_MIN_PASSWORD_LEN) return {ok: false, reason: "Password kam az kam 6 harf ka ho."};
  var r = usr_updateUser(id, {password: newPassword});
  if(r.ok) log("Password reset", r.user.username);
  return r;
}
// Apna password khud badlein (koi bhi logged-in user; purana password zaroori).
// ALLOWLISTED — no billing gate here on purpose: apna password badalna
// expired licence ke neeche bhi desirable hai (user ko lock-out se bachata
// hai, billing ka koi kaam nahi karta).
function usr_changeOwnPassword(oldPassword, newPassword){
  var me = usr_sessionUser();
  if(!me) return {ok: false, reason: "Login nahi hain."};
  if(!usr_verifyPassword(oldPassword || "", me)) return {ok: false, reason: "Purana password ghalat hai."};
  if(!newPassword || newPassword.length < usr_MIN_PASSWORD_LEN) return {ok: false, reason: "Naya password kam az kam 6 harf ka ho."};
  me.salt = usr_newSalt();
  me.passwordHash = usr_hashPassword(newPassword, me.salt);
  me.hashVer = 1;
  me.ts = Date.now();
  log("Apna password badla", me.username);
  saveDB();
  return {ok: true};
}
function usr_setActive(id, active){
  return usr_updateUser(id, {active: !!active});
}
// First-run setup se bulaaya jaata hai (saveSetup): username 'admin',
// password = setup me diya gaya Admin password. Dobara call ho to maujood
// admin wapas milta hai — duplicate nahi banta.
//
// C1 — ye function usr_createUser se NAHI guzarta: uska first-admin gate
// (!setupDone) saveSetup/migrateDB ke call order se takrata hai (dono
// setupDone=true hone ke BAAD call karte hain). Is liye creation yahan
// inline hai, sirf is hard gate ke saath: ZERO users maujood hon. Username
// ("admin") aur role fixed hain, aur koi bhi user maujood ho to ye kabhi
// naya admin nahi banata — purana {system:true} bypass is se bilkul mukhtalif
// tha (wo kisi bhi waqt, kisi bhi naam ka admin bana deta tha). Koi billing
// gate bhi nahi: setup ke waqt licence abhi "setup" state me hota hai.
// Password length yahan 4 hai (legacy PIN migration — purane Admin PIN 4
// harf ke the); naye passwords ke liye minimum 6 hai (usr_createUser).
function usr_createFirstAdmin(password){
  var ex = usr_findByUsername("admin");
  if(ex) return ex;
  if(usr_users().length > 0) return null;
  var pw = String(password || "");
  if(pw.length < 4) return null;
  var salt = usr_newSalt();
  var user = {
    id: uid("usr"), username: "admin", name: "Admin",
    passwordHash: usr_hashPassword(pw, salt), salt: salt, hashVer: 1,
    role: "admin", permissions: usr_allPerms(), active: true, ts: Date.now()
  };
  usr_users().push(user);
  log("User banaya", "admin (admin)");
  saveDB();
  return user;
}

// One-time live-data repair (duplicate "admin" usernames — 8 Dec 2026 backup:
// Adnan Akbar + Zeshan Akbar, dono username "admin"). Sirf tab jab EXACTLY
// do active users "admin" username share karte hon: "Zeshan Akbar" naam
// wale (ya, na mile to, non-Adnan) ko "zeeshan" rename karta hai, log karta
// hai, aur true return karta hai. migrateDB se once-only settings guard ke
// neeche call karein (contract: if(!DB.settings.usernamesDeduped){
// Users.dedupeUsernames(); DB.settings.usernamesDeduped = true; }).
// Kisi aur haalat me kuch nahi badalta, false return karta hai.
function usr_dedupeUsernames(){
  var dupes = usr_users().filter(function(u){
    return (u.username || "").toLowerCase() === "admin" && u.active !== false && !u.deleted;
  });
  if(dupes.length !== 2) return false;
  var target = dupes.find(function(u){ return (u.name || "").trim() === "Zeshan Akbar"; })
    || dupes.find(function(u){ return (u.name || "").toLowerCase().indexOf("adnan") < 0; });
  if(!target) return false;
  if(usr_usernameTaken("zeeshan", target.id)) return false;
  var old = target.username;
  target.username = "zeeshan";
  target.ts = Date.now();
  log("Username dedupe", old + " → zeeshan (" + target.name + ")");
  saveDB();
  return true;
}

/* ---------------- login history + lockout (M-G10) ---------------- */
function usr_loginHistory(){ return DB.loginHistory || (DB.loginHistory = []); }
// Per-username failure counts, persisted in DB.settings.loginFails:
// { "<lowercase username>": {count, lockedUntil} }.
// NOTE: settings merge across devices only merges some keys, so a lockout
// is enforced on the device where the failures happened.
function usr_loginFails(){
  if(!DB.settings) DB.settings = {};
  return DB.settings.loginFails || (DB.settings.loginFails = {});
}
// 5 consecutive failures → 15-minute lock. Also records the failed attempt
// in login history (status "failed"). Returns {count, locked}.
function usr_recordFailedLogin(username){
  var name = String(username || "").trim();
  var key = name.toLowerCase();
  if(!key) return {count: 0, locked: false};
  var fails = usr_loginFails();
  var rec = fails[key] || (fails[key] = {count: 0, lockedUntil: 0});
  rec.count = (rec.count || 0) + 1;
  if(rec.count >= usr_LOGIN_MAX_FAILS) rec.lockedUntil = Date.now() + usr_LOGIN_LOCK_MS;
  // usr_recordLogin saves, which persists the loginFails change too.
  usr_recordLogin(usr_findByUsername(name), "failed", name);
  return {count: rec.count, locked: usr_loginLocked(name)};
}
// True while the 15-minute lock (after 5 consecutive failures) is active.
function usr_loginLocked(username){
  var key = String(username || "").trim().toLowerCase();
  if(!key || !DB.settings || !DB.settings.loginFails) return false;
  var rec = DB.settings.loginFails[key];
  return !!(rec && rec.lockedUntil && rec.lockedUntil > Date.now());
}
// Successful login clears the count (also done automatically inside
// usr_recordLogin on success). Persists when it removed anything.
function usr_clearFailedLogins(username){
  var key = String(username || "").trim().toLowerCase();
  if(!key || !DB.settings || !DB.settings.loginFails) return false;
  if(!DB.settings.loginFails[key]) return false;
  delete DB.settings.loginFails[key];
  saveDB();
  return true;
}
// Login par: is user ki pehle wali khuli (logoutAt null) entries band karo
// (tab band ho gaya tha), phir nayi entry. Max 500 entries rakhein.
// status: "success" (default) ya "failed". Failed entries carry
// status:"failed", loginAt==logoutAt (koi session nahi khula), aur user
// null ho sakta hai (unknown username) — tab usernameHint use hota hai.
// Successful login clears that username's failed-login count (M-G10).
function usr_recordLogin(user, status, usernameHint){
  var now = Date.now();
  status = status || "success";
  if(status === "success" && user){
    usr_loginHistory().forEach(function(h){
      if(h.userId === user.id && !h.logoutAt){ h.logoutAt = now; h.ts = now; }
    });
    if(DB.settings && DB.settings.loginFails){
      delete DB.settings.loginFails[String(user.username || "").trim().toLowerCase()];
    }
  }
  usr_loginHistory().unshift({
    id: uid("lh"), userId: user ? user.id : null,
    username: user ? user.username : (usernameHint || ""),
    name: user ? user.name : (usernameHint || ""),
    status: status,
    loginAt: now, logoutAt: (status === "success" ? null : now), ts: now
  });
  if(DB.loginHistory.length > 500) DB.loginHistory.length = 500;
  saveDB();
}
// Logout par (manual logout + 20-min auto-lock dono logout() se guzarte hain).
function usr_recordLogout(){
  if(!session || !session.userId) return;
  var now = Date.now(), done = false;
  usr_loginHistory().forEach(function(h){
    if(!done && h.userId === session.userId && !h.logoutAt){ h.logoutAt = now; h.ts = now; done = true; }
  });
  if(done) saveDB();
}
function usr_fmtDur(ms){
  if(ms == null || ms < 0) return "";
  var m = Math.round(ms / 60000);
  if(m < 1) return "1 min se kam";
  if(m < 60) return m + " min";
  var h = Math.floor(m / 60), mm = m % 60;
  return h + " ghanta" + (mm ? " " + mm + " min" : "");
}

/* ---------------- general record locking ---------------- */
var usr_LOCK_COLLS = {sales: "Sale", payments: "Payment", purchases: "Purchase", products: "Product", customers: "Account", suppliers: "Supplier"};
function usr_isLocked(rec){ return !!(rec && rec.locked); }
// Edit/delete functions ke top par: locked ho to wazeh message + false.
function usr_lockCheck(rec, what){
  if(!usr_isLocked(rec)) return true;
  toast("Ye " + (what || "record") + " lock hai — " + (rec.lockReason || "koi wajah nahi likhi") +
    " (locked by " + (rec.lockedByName || "Admin") + "). Pehle Admin se unlock karwayein.", "err");
  return false;
}
function usr_lockRecord(coll, id, reason){
  if(typeof License!=="undefined" && !License.requireBilling()) return false;
  if(!isAdmin()){ toast("Sirf Admin record lock kar sakta hai.", "err"); return false; }
  var rec = (DB[coll] || []).find(function(r){ return r.id === id; });
  if(!rec){ toast("Record nahi mila.", "err"); return false; }
  if(usr_isLocked(rec)){ toast("Ye record pehle se lock hai.", "err"); return false; }
  rec.locked = true;
  rec.lockedBy = session ? session.userId : null;
  rec.lockedByName = session ? session.name : "Admin";
  rec.lockedAt = Date.now();
  rec.lockReason = (reason || "").trim() || "Admin ne lock kiya";
  rec.ts = Date.now();
  log("Record locked", (usr_LOCK_COLLS[coll] || coll) + " " + (rec.no || rec.name || id) + " — " + rec.lockReason);
  saveDB(); render();
  toast("Record lock ho gaya.", "ok");
  return true;
}
function usr_unlockRecord(coll, id){
  if(typeof License!=="undefined" && !License.requireBilling()) return false;
  if(!isAdmin()){ toast("Sirf Admin record unlock kar sakta hai.", "err"); return false; }
  var rec = (DB[coll] || []).find(function(r){ return r.id === id; });
  if(!rec){ toast("Record nahi mila.", "err"); return false; }
  if(!usr_isLocked(rec)){ toast("Ye record lock nahi hai.", "err"); return false; }
  var why = rec.lockReason || "";
  rec.locked = false; rec.lockedBy = null; rec.lockedByName = ""; rec.lockedAt = null; rec.lockReason = "";
  rec.ts = Date.now();
  log("Record unlocked", (usr_LOCK_COLLS[coll] || coll) + " " + (rec.no || rec.name || id) + (why ? " (tha: " + why + ")" : ""));
  saveDB(); render();
  toast("Record unlock ho gaya.", "ok");
  return true;
}
function usr_lockBadge(rec){
  if(!usr_isLocked(rec)) return "";
  return ' <span class="badge" style="background:#FEF3C7;color:#92400E" title="' + esc(rec.lockReason || "Locked") + '">🔒 Locked</span>';
}
function usr_lockModal(coll, id){
  var rec = (DB[coll] || []).find(function(r){ return r.id === id; });
  if(!rec) return;
  var label = (usr_LOCK_COLLS[coll] || coll) + " " + (rec.no || rec.name || "");
  if(usr_isLocked(rec)){
    openModal("Unlock — " + label,
      '<p class="small mb">Locked by <b>' + esc(rec.lockedByName || "") + '</b> — ' + fmtDateTime(rec.lockedAt) +
      '<br>Wajah: <b>' + esc(rec.lockReason || "") + '</b></p>' +
      '<p class="small">Unlock karne par ye record dobara edit/delete ho sakega.</p>',
      '<button class="btn btn-ghost" onclick="closeModal()">Cancel</button>' +
      '<button class="btn btn-amber" onclick="usr_doUnlock(\'' + coll + '\',\'' + id + '\')">🔓 Unlock</button>');
  } else {
    openModal("Lock — " + label,
      '<p class="small mb">Locked record ko koi edit ya delete nahi kar sakega — sirf Admin unlock kar sakta hai.</p>' +
      '<label>Lock ki wajah *</label><input id="usr-lock-reason" placeholder="e.g. Audit ke liye band" autocomplete="off">',
      '<button class="btn btn-ghost" onclick="closeModal()">Cancel</button>' +
      '<button class="btn btn-amber" onclick="usr_doLock(\'' + coll + '\',\'' + id + '\')">🔒 Lock</button>');
  }
}
function usr_doLock(coll, id){
  var el = document.getElementById("usr-lock-reason");
  var r = el ? el.value.trim() : "";
  if(!r){ toast("Lock ki wajah likhein.", "err"); return; }
  closeModal();
  usr_lockRecord(coll, id, r);
}
function usr_doUnlock(coll, id){ closeModal(); usr_unlockRecord(coll, id); }

/* ---------------- first/last date validation ---------------- */
// Shop start date: settings.startDate (first-run setup me set hoti hai,
// default = setup date; Settings me badli ja sakti hai).
function usr_startDate(){
  var s = DB.settings && DB.settings.startDate;
  return (s && /^\d{4}-\d{2}-\d{2}$/.test(s)) ? s : todayStr();
}
// Start date se pehle ya future ki entries (sales, payments, purchases,
// holds, tempLedger). Date compare string se hota hai (YYYY-MM-DD sort hota hai).
function usr_dateIssues(){
  var start = usr_startDate(), today = todayStr();
  var pre = [], future = [];
  var scan = function(coll, label, refFn){
    (DB[coll] || []).forEach(function(r){
      if(!r || !r.date) return;
      var item = {coll: coll, id: r.id, label: label, ref: refFn(r), date: r.date};
      if(r.date < start) pre.push(item);
      else if(r.date > today) future.push(item);
    });
  };
  scan("sales", "Sale", function(r){ return r.no || ""; });
  scan("payments", "Payment", function(r){ return (r.no || "") + " — " + (r.accountName || ""); });
  scan("purchases", "Purchase", function(r){ return r.supplier || ""; });
  scan("holds", "Hold", function(r){ return r.customerName || ""; });
  scan("tempLedger", "Temp Entry", function(r){ return r.desc || ""; });
  return {start: start, today: today, pre: pre, future: future};
}
// Dashboard widget — sirf tab dikhta hai jab koi masla ho (saaf dashboard
// par khaali jagah nahi leta). Click → datecheck view.
function usr_dateWidget(){
  var iss = usr_dateIssues();
  if(!iss.pre.length && !iss.future.length) return "";
  var parts = [];
  if(iss.pre.length) parts.push("<b>" + iss.pre.length + " entries</b> start date (" + fmtDate(iss.start) + ") se pehle");
  if(iss.future.length) parts.push("<b>" + iss.future.length + " future entries</b>");
  return '<div class="card mb" style="border-left:4px solid #D97706;cursor:pointer" onclick="go(\'datecheck\')" title="Tafseel dekhein">' +
    '<h3>⚠️ Date Check</h3><p class="small">' + parts.join(" &nbsp;•&nbsp; ") +
    ' — tafseel dekhne ke liye tap karein.</p></div>';
}
var usr_DATE_VIEW = {sales: "sales", payments: "payments", purchases: "purchases", holds: "holds", tempLedger: "templedger"};
function usr_vDateCheck(){
  var iss = usr_dateIssues();
  var rows = function(list, cls){
    if(!list.length) return '<div class="empty">Koi entry nahi.</div>';
    return '<table class="tbl"><tr><th>Type</th><th>Ref</th><th>Date</th><th></th></tr>' +
      list.map(function(it){
        return '<tr><td>' + esc(it.label) + '</td><td>' + esc(it.ref) + '</td><td>' + fmtDate(it.date) + '</td>' +
          '<td><button class="btn btn-ghost btn-sm" onclick="go(\'' + (usr_DATE_VIEW[it.coll] || "dashboard") + '\')">Dekhein</button></td></tr>';
      }).join("") + '</table>';
  };
  return '<div class="card mb"><h3>📅 Date Check</h3>' +
    '<p class="small">Shop start date: <b>' + fmtDate(iss.start) + '</b> (Settings me badli ja sakti hai). ' +
    'Is date se pehle ya aaj (' + fmtDate(iss.today) + ') ke baad ki entries neeche hain — aksar ghalat date likhne se banti hain.</p></div>' +
    '<div class="card mb"><h3>Start date se pehle (' + iss.pre.length + ')</h3>' + rows(iss.pre) + '</div>' +
    '<div class="card mb"><h3>Future entries (' + iss.future.length + ')</h3>' + rows(iss.future) + '</div>';
}

/* ---------------- system info ---------------- */
function usr_fmtBytes(n){
  if(!n) return "0 B";
  var u = ["B", "KB", "MB"], i = 0;
  while(n >= 1024 && i < 2){ n /= 1024; i++; }
  return (Math.round(n * 10) / 10) + " " + u[i];
}
function usr_storageInfo(){
  var dbBytes = 0, totalBytes = 0;
  try{
    var raw = localStorage.getItem(LS_KEY) || "";
    dbBytes = raw.length * 2; // UTF-16
    for(var i = 0; i < localStorage.length; i++){
      var k = localStorage.key(i);
      totalBytes += ((k || "").length + (localStorage.getItem(k) || "").length) * 2;
    }
  }catch(e){}
  return {dbBytes: dbBytes, totalBytes: totalBytes};
}
function usr_vSysInfo(){
  if(!isAdmin()) return '<div class="empty">Ye page sirf Admin dekh sakta hai.</div>';
  var s = DB.settings || {};
  var st = usr_storageInfo();
  var allDates = [];
  ["sales", "payments", "purchases"].forEach(function(k){
    (DB[k] || []).forEach(function(r){ if(r && r.date) allDates.push(r.date); });
  });
  allDates.sort();
  var iss = usr_dateIssues();
  var lic = "";
  try{ if(typeof License !== "undefined" && License.statusText) lic = License.statusText(); }catch(e){}
  var me = usr_sessionUser();
  var row = function(k, v){ return '<tr><td>' + k + '</td><td><b>' + v + '</b></td></tr>'; };
  return '<div class="row" style="align-items:start">' +
    '<div class="card"><h3>🖥️ System Info</h3><table class="tbl">' +
      row("App version", "POS v" + APP_VER) +
      (lic ? row("License", esc(lic)) : "") +
      row("Shop", esc(s.shopName || "—")) +
      row("Shop start date", fmtDate(usr_startDate())) +
      row("Pehli entry", allDates.length ? fmtDate(allDates[0]) : "—") +
      row("Aakhri entry", allDates.length ? fmtDate(allDates[allDates.length - 1]) : "—") +
      row("Date issues", (iss.pre.length + iss.future.length) ?
        '<a class="acclink" onclick="go(\'datecheck\')">' + iss.pre.length + ' start se pehle, ' + iss.future.length + ' future</a>' : "koi nahi") +
      row("Logged in", esc((me ? me.name + " (" + me.username + ", " + me.role + ")" : "—"))) +
      row("Device", esc((typeof navigator !== "undefined" ? (navigator.platform || "") : "") || "—")) +
      row("Screen", (typeof window !== "undefined" ? window.innerWidth + "×" + window.innerHeight : "—")) +
      row("Internet", (typeof navigator !== "undefined" && navigator.onLine === false) ? "Offline" : "Online") +
      row("Browser", esc((typeof navigator !== "undefined" ? (navigator.userAgent || "") : "").slice(0, 90))) +
    '</table></div>' +
    '<div class="card"><h3>📦 Data</h3><table class="tbl">' +
      row("Sales (bills)", fmtNum((DB.sales || []).length)) +
      row("Products", fmtNum((DB.products || []).length)) +
      row("Customers", fmtNum((DB.customers || []).length)) +
      row("Suppliers", fmtNum((DB.suppliers || []).length)) +
      row("Payments", fmtNum((DB.payments || []).length)) +
      row("Purchases", fmtNum((DB.purchases || []).length)) +
      row("Holds", fmtNum((DB.holds || []).length)) +
      row("Parked bills", fmtNum((DB.parked || []).length)) +
      row("Users", fmtNum((DB.users || []).length)) +
      row("Login history", fmtNum((DB.loginHistory || []).length)) +
      row("Logs", fmtNum((DB.logs || []).length)) +
      row("Data size (is app ka)", usr_fmtBytes(st.dbBytes)) +
      row("Browser storage (kul)", usr_fmtBytes(st.totalBytes)) +
    '</table></div>' +
    '<div class="card"><h3>💾 Backup &amp; Sync</h3><table class="tbl">' +
      row("Last backup", s.lastBackupAt ? fmtDateTime(s.lastBackupAt) : "kabhi nahi") +
      row("Last sheet sync", s.lastSheetAt ? fmtDateTime(s.lastSheetAt) : "kabhi nahi") +
      row("Sheet sync", s.sheetSync ? "On" : "Off") +
      row("Last save", DB.savedAt ? fmtDateTime(DB.savedAt) : "—") +
    '</table>' +
    '<div class="mt"><button class="btn btn-blue" onclick="go(\'settings\')">Settings kholein</button> ' +
    '<button class="btn btn-ghost" onclick="go(\'loginhistory\')">Login History</button></div>' +
    '</div></div>';
}

/* ---------------- views: Users ---------------- */
var usr_q = "";
function usr_usersSearch(el){ var pos = el.selectionStart; usr_q = el.value; render(); keepSearchFocus("usr-search", pos); }
function usr_permSummary(u){
  if(u.role === "admin") return '<span class="badge" style="background:#DCFCE7;color:#166534">All permissions</span>';
  var on = usr_PERMS.filter(function(k){ return u.permissions && u.permissions[k]; });
  if(!on.length) return '<span class="small">koi permission nahi</span>';
  return on.map(function(k){ return esc(usr_PERM_LABELS[k]); }).join(", ");
}
function usr_vUsers(){
  if(!isAdmin()) return '<div class="empty">Ye page sirf Admin dekh sakta hai.</div>';
  var q = usr_q.trim().toLowerCase();
  var list = usr_users().slice().sort(function(a, b){ return (a.username || "").localeCompare(b.username || ""); });
  if(q) list = list.filter(function(u){
    return (u.username || "").toLowerCase().indexOf(q) >= 0 || (u.name || "").toLowerCase().indexOf(q) >= 0;
  });
  var rows = list.map(function(u){
    var roleBadge = u.role === "admin"
      ? '<span class="badge" style="background:#15803D;color:#fff">Admin</span>'
      : '<span class="badge" style="background:#E0E7FF;color:#3730A3">Staff</span>';
    var stBadge = u.active
      ? '<span class="badge" style="background:#DCFCE7;color:#166534">Active</span>'
      : '<span class="badge" style="background:#FEE2E2;color:#991B1B">Band</span>';
    return '<tr><td><b>' + esc(u.username) + '</b></td><td>' + esc(u.name) + '</td><td>' + roleBadge + '</td>' +
      '<td class="small">' + usr_permSummary(u) + '</td><td>' + stBadge + '</td>' +
      '<td><button class="btn btn-ghost btn-sm" onclick="usr_userForm(\'' + u.id + '\')">Edit</button> ' +
      '<button class="btn btn-ghost btn-sm" onclick="usr_resetPwModal(\'' + u.id + '\')">Reset Password</button> ' +
      (u.active
        ? '<button class="btn btn-amber btn-sm" onclick="usr_toggleActive(\'' + u.id + '\',false)">Deactivate</button>'
        : '<button class="btn btn-green btn-sm" onclick="usr_toggleActive(\'' + u.id + '\',true)">Activate</button>') +
      '</td></tr>';
  }).join("");
  return '<div class="card mb"><h3>👥 Users</h3>' +
    '<p class="small mb">Har user ka apna username + password hai. Staff ko sirf wohi kaam dikhte/hote hain jin ki permission hai. ' +
    'Aakhri Admin ko band ya Staff nahi banaya ja sakta.</p>' +
    '<div class="row mb"><input id="usr-search" placeholder="Username ya naam dhoondein..." value="' + esc(usr_q) + '" oninput="usr_usersSearch(this)" style="max-width:280px">' +
    '<button class="btn btn-green" onclick="usr_userForm(null)">+ Naya User</button></div>' +
    (list.length
      ? '<table class="tbl"><tr><th>Username</th><th>Naam</th><th>Role</th><th>Permissions</th><th>Status</th><th></th></tr>' + rows + '</table>'
      : '<div class="empty">Koi user nahi mila.</div>') +
    '</div>' +
    '<div class="card"><h3>🔑 Apna Password</h3>' +
    '<p class="small mb">Apna password badalne ke liye purana password zaroori hai.</p>' +
    '<button class="btn btn-blue" onclick="usr_changePwModal()">Apna Password Badlein</button></div>';
}
function usr_roleChanged(){
  var role = document.getElementById("usr-f-role").value;
  var box = document.getElementById("usr-f-perms");
  if(box) box.style.opacity = role === "admin" ? "0.45" : "1";
  if(box) box.querySelectorAll("input").forEach(function(c){ c.disabled = (role === "admin"); if(role === "admin") c.checked = true; });
  /* Admin se Staff par wapas aao to sab boxes untick — warna admin ke
     force-checked boxes staff ke liye bhi save ho jate (M7). */
  if(role !== "admin" && box) box.querySelectorAll("input").forEach(function(c){ c.checked = false; });
}
function usr_userForm(id){
  var u = id ? usr_findUser(id) : null;
  var perms = u ? (u.permissions || usr_defaultStaffPerms()) : usr_defaultStaffPerms();
  var role = u ? u.role : "staff";
  var checks = usr_PERMS.map(function(k){
    return '<label style="display:block;margin:4px 0"><input type="checkbox" id="usr-f-p-' + k + '"' +
      (perms[k] ? " checked" : "") + (role === "admin" ? " disabled" : "") + '> ' + esc(usr_PERM_LABELS[k]) + '</label>';
  }).join("");
  openModal(u ? "Edit User — " + u.username : "Naya User",
    '<div class="grid2">' +
    '<div><label>Username *</label><input id="usr-f-user" value="' + (u ? esc(u.username) : "") + '"' + (u ? " disabled" : "") + ' placeholder="e.g. adnan" autocomplete="off"></div>' +
    '<div><label>Poora Naam *</label><input id="usr-f-name" value="' + (u ? esc(u.name) : "") + '" placeholder="e.g. Staff member ka naam" autocomplete="off"></div>' +
    '<div><label>Role</label><select id="usr-f-role" onchange="usr_roleChanged()">' +
      '<option value="staff"' + (role === "staff" ? " selected" : "") + '>Staff</option>' +
      '<option value="admin"' + (role === "admin" ? " selected" : "") + '>Admin (sab permissions)</option></select></div>' +
    '<div><label>' + (u ? "Naya Password (khaali = wahi rahega)" : "Password *") + '</label><input id="usr-f-pass" type="password" placeholder="kam az kam 6 harf" autocomplete="new-password"></div>' +
    '</div>' +
    '<div class="mt"><label>Permissions (Staff ke liye — Admin ko sab hoti hain)</label><div id="usr-f-perms" style="opacity:' + (role === "admin" ? "0.45" : "1") + '">' + checks + '</div></div>' +
    (u ? '<label class="mt" style="display:block"><input type="checkbox" id="usr-f-active"' + (u.active ? " checked" : "") + '> Active (login kar sakta hai)</label>' : ""),
    '<button class="btn btn-ghost" onclick="closeModal()">Cancel</button>' +
    '<button class="btn btn-green" onclick="usr_saveUserForm(\'' + (id || "") + '\')">Save</button>');
}
function usr_saveUserForm(id){
  var g = function(x){ var el = document.getElementById(x); return el ? el.value.trim() : ""; };
  var role = g("usr-f-role") === "admin" ? "admin" : "staff";
  var perms = {};
  usr_PERMS.forEach(function(k){
    var c = document.getElementById("usr-f-p-" + k);
    perms[k] = c ? c.checked : false;
  });
  var pass = document.getElementById("usr-f-pass").value || "";
  var r;
  if(!id){
    r = usr_createUser({username: g("usr-f-user"), name: g("usr-f-name"), password: pass, role: role, permissions: perms});
  } else {
    var patch = {name: g("usr-f-name"), role: role, permissions: perms};
    var aEl = document.getElementById("usr-f-active");
    if(aEl) patch.active = aEl.checked;
    if(pass) patch.password = pass;
    r = usr_updateUser(id, patch);
  }
  if(!r.ok){ toast(r.reason, "err"); return; }
  /* M-S17: apni role/permissions/active badli ho to foran dobara login. */
  if(r.selfChanged){ closeModal(); toast("Aap ki apni role/permissions badal gayin — dobara login karein.", "ok"); logout(); return; }
  closeModal(); render();
  toast(id ? "User update ho gaya." : "User ban gaya.", "ok");
}
function usr_toggleActive(id, active){
  var u = usr_findUser(id);
  if(!u) return;
  if(!active && !confirm("User '" + u.username + "' ko deactivate karein? Wo login nahi kar sakega (data mehfooz rahega).")) return;
  var r = usr_setActive(id, active);
  if(!r.ok){ toast(r.reason, "err"); return; }
  /* M-S17: khud ko deactivate kiya ho to foran dobara login. */
  if(r.selfChanged){ toast("Aap ne khud ko deactivate kar diya — dobara login karein.", "ok"); logout(); return; }
  render();
  toast(active ? "User activate ho gaya." : "User deactivate ho gaya.", "ok");
}
function usr_resetPwModal(id){
  var u = usr_findUser(id);
  if(!u) return;
  openModal("Reset Password — " + u.username,
    '<p class="small mb">Naya password user ko bata dein — wo login ke baad khud badal sakta hai (Users view → Apna Password).</p>' +
    '<label>Naya Password *</label><input id="usr-reset-pass" type="password" placeholder="kam az kam 6 harf" autocomplete="new-password">',
    '<button class="btn btn-ghost" onclick="closeModal()">Cancel</button>' +
    '<button class="btn btn-amber" onclick="usr_doResetPw(\'' + id + '\')">Reset Password</button>');
}
function usr_doResetPw(id){
  var el = document.getElementById("usr-reset-pass");
  var pw = el ? el.value : "";
  var r = usr_resetPassword(id, pw);
  if(!r.ok){ toast(r.reason, "err"); return; }
  closeModal(); render();
  toast("Password reset ho gaya.", "ok");
}
function usr_changePwModal(){
  openModal("Apna Password Badlein",
    '<label>Purana Password *</label><input id="usr-pw-old" type="password" autocomplete="current-password">' +
    '<label>Naya Password *</label><input id="usr-pw-new" type="password" placeholder="kam az kam 6 harf" autocomplete="new-password">' +
    '<label>Naya Password (dobara) *</label><input id="usr-pw-new2" type="password" autocomplete="new-password">',
    '<button class="btn btn-ghost" onclick="closeModal()">Cancel</button>' +
    '<button class="btn btn-green" onclick="usr_doChangePw()">Password Badlein</button>');
}
function usr_doChangePw(){
  var g = function(x){ var el = document.getElementById(x); return el ? el.value : ""; };
  if(g("usr-pw-new") !== g("usr-pw-new2")){ toast("Naya password dobara same likhein.", "err"); return; }
  var r = usr_changeOwnPassword(g("usr-pw-old"), g("usr-pw-new"));
  if(!r.ok){ toast(r.reason, "err"); return; }
  closeModal();
  toast("Password badal gaya.", "ok");
}

/* ---------------- views: Login History ---------------- */
var usr_lhUser = "", usr_lhDate = "";
function usr_vLoginHistory(){
  if(!isAdmin()) return '<div class="empty">Ye page sirf Admin dekh sakta hai.</div>';
  var users = usr_users().slice().sort(function(a, b){ return (a.username || "").localeCompare(b.username || ""); });
  var list = usr_loginHistory().slice().sort(function(a, b){ return (b.loginAt || 0) - (a.loginAt || 0); });
  if(usr_lhUser) list = list.filter(function(h){ return h.userId === usr_lhUser; });
  if(usr_lhDate) list = list.filter(function(h){
    var d = new Date(h.loginAt || 0);
    return todayStr(d) === usr_lhDate;
  });
  var rows = list.map(function(h){
    var open = !h.logoutAt;
    var failed = h.status === "failed";
    return '<tr><td><b>' + esc(h.name || "") + '</b><div class="small">' + esc(h.username || "") + '</div></td>' +
      '<td>' + (failed ? '<span class="badge" style="background:#FEE2E2;color:#991B1B">Failed</span> ' : '') + fmtDateTime(h.loginAt) + '</td>' +
      '<td>' + (failed ? "—" : (open ? '<span class="badge" style="background:#DCFCE7;color:#166534">Abhi login hai</span>' : fmtDateTime(h.logoutAt))) + '</td>' +
      '<td>' + (failed || open ? "—" : usr_fmtDur((h.logoutAt || 0) - (h.loginAt || 0))) + '</td></tr>';
  }).join("");
  return '<div class="card"><h3>🕐 Login History</h3>' +
    '<p class="small mb">Kaun kab login/logout hua — auto-lock logout bhi yahan record hota hai. Aakhri 500 entries rakhi jati hain.</p>' +
    '<div class="row mb"><select id="usr-lh-user" onchange="usr_lhUser=this.value;render()" style="max-width:220px">' +
      '<option value="">Sab users</option>' +
      users.map(function(u){ return '<option value="' + u.id + '"' + (usr_lhUser === u.id ? " selected" : "") + '>' + esc(u.name) + ' (' + esc(u.username) + ')</option>'; }).join("") +
    '</select>' +
    '<input type="date" id="usr-lh-date" value="' + esc(usr_lhDate) + '" onchange="usr_lhDate=this.value;render()" style="max-width:180px">' +
    '<button class="btn btn-ghost" onclick="usr_lhUser=\'\';usr_lhDate=\'\';render()">Clear Filter</button></div>' +
    (list.length
      ? '<table class="tbl"><tr><th>User</th><th>Login</th><th>Logout</th><th>Duration</th></tr>' + rows + '</table>'
      : '<div class="empty">Koi login record nahi mila.</div>') +
    '</div>';
}

/* ---------------- module namespace (integrator / tests / doLogin use this) ---------------- */
var Users = {
  hashPassword: usr_hashPassword,
  verify: usr_verifyPassword,
  findById: usr_findUser,
  findByUsername: usr_findByUsername,
  sessionUser: usr_sessionUser,
  allPerms: usr_allPerms,
  defaultStaffPerms: usr_defaultStaffPerms,
  createUser: usr_createUser,
  updateUser: usr_updateUser,
  resetPassword: usr_resetPassword,
  changeOwnPassword: usr_changeOwnPassword,
  setActive: usr_setActive,
  createFirstAdmin: usr_createFirstAdmin,
  dedupeUsernames: usr_dedupeUsernames,
  isSelf: usr_isSelf,
  recordLogin: usr_recordLogin,
  recordLogout: usr_recordLogout,
  recordFailedLogin: usr_recordFailedLogin,
  loginLocked: usr_loginLocked,
  clearFailedLogins: usr_clearFailedLogins,
  loginMaxFails: usr_LOGIN_MAX_FAILS,
  loginLockMs: usr_LOGIN_LOCK_MS,
  can: usr_can,
  require: usr_require,
  navVisible: usr_navVisible,
  isLocked: usr_isLocked,
  lockCheck: usr_lockCheck,
  lockRecord: usr_lockRecord,
  unlockRecord: usr_unlockRecord,
  startDate: usr_startDate,
  dateIssues: usr_dateIssues
};
