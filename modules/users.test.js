/* WS3 Users & Security — headless DOM tests (jsdom).
   Mirrors test-frontend.js: loads the built frontend, runs all scripts,
   verifies user accounts, hashing, permissions, login history, record
   locking and date validation.

   Run:  node modules/users.test.js        (from saas-app/)
   Env:  USERS_TEST_HTML=/path/to/page.html  (default: src/index.html,
         falls back to pos-base.html)

   NOTE: the login-flow tests need the INTEGRATION spec applied
   (username+password login in pos-base.html). If the page still has the
   old PIN login, those tests report "integration pending" and fail —
   the module-level tests (hash/users/lock/dates) still run. After
   integration, re-run: all tests must pass.
   The module file is eval'd into the window only if the integrator has
   not inlined it yet.
*/
const fs = require('fs');
const path = require('path');
const { JSDOM } = require('jsdom');

function pickHtml() {
  if (process.env.USERS_TEST_HTML) return process.env.USERS_TEST_HTML;
  const built = path.join(__dirname, '..', 'src', 'index.html');
  if (fs.existsSync(built)) return built;
  return path.join(__dirname, '..', 'pos-base.html');
}
const htmlPath = pickHtml();
const html = fs.readFileSync(htmlPath, 'utf-8');
const usersSrc = fs.readFileSync(path.join(__dirname, 'users.js'), 'utf-8');
const errors = [];

const dom = new JSDOM(html, {
  url: 'file://' + htmlPath,
  runScripts: 'dangerously',
  pretendToBeVisual: true,
  beforeParse(window) {
    window.addEventListener('error', e => errors.push('window.onerror: ' + e.message));
    if (!window.matchMedia) window.matchMedia = () => ({ matches: false, addListener() {}, removeListener() {} });
    if (!window.requestAnimationFrame) window.requestAnimationFrame = cb => setTimeout(cb, 16);
    if (!window.fetch) window.fetch = () => Promise.reject(new Error('offline-test'));
  }
});

const { window } = dom;
const DBget = () => window.eval('typeof DB!=="undefined" ? DB : null');
const ev = (code) => window.eval(code);

function wait(ms) { return new Promise(r => setTimeout(r, ms)); }

(async () => {
  await wait(2500); // let scripts + login/db init settle

  const t = [];
  const ok = (name, cond, extra) => { t.push([(cond ? 'PASS' : 'FAIL') + ' ' + name + (extra ? ' — ' + extra : ''), !!cond]); };

  try {
    const doc = window.document;
    ok('page loaded: ' + path.basename(htmlPath), !!DBget());
    // Always eval the module file under test OVER any inlined copy, so the
    // assertions exercise modules/users.js (not a stale inlined copy).
    ev(usersSrc);
    ok('Users namespace loaded', ev('typeof Users === "object"') && ev('typeof usr_can === "function"'));
    ok('module under test is v1.3.1 users.js (lockout helpers present)',
      ev(`typeof Users.recordFailedLogin === "function" && typeof Users.loginLocked === "function" && typeof Users.dedupeUsernames === "function" && typeof Users.isSelf === "function"`));

    // ---- fresh-install state (as saveSetup leaves it) ----
    // Active-licence fixture: the seed DB has no licence (state "setup",
    // canBill() false), so the M-G7 billing gates would block every
    // create/update call. A lifetime licence with a fresh check = active.
    ev(`DB.settings.setupDone = true; DB.settings.startDate = '2026-11-01'; DB.settings.license = {key:'TEST-KEY', type:'lifetime', lastCheck: Date.now()};`);
    ok('licence fixture active (billing gates pass)', ev(`typeof License !== "undefined" && License.requireBilling() === true`));
    const admin = ev(`Users.createFirstAdmin('admin1234')`);
    ok('first admin created (username admin)', admin && admin.username === 'admin' && admin.role === 'admin');
    ok('createFirstAdmin is idempotent', ev(`Users.createFirstAdmin('other9999')`) && ev(`DB.users.length`) === 1);
    ok('no plaintext password stored', !JSON.stringify(DBget().users).includes('admin1234')
      && !!DBget().users[0].passwordHash && !!DBget().users[0].salt && DBget().users[0].hashVer === 1);
    ok('hash deterministic for same salt', ev(`Users.hashPassword('abc123','salt9') === Users.hashPassword('abc123','salt9')`));
    ok('different salt gives different hash', ev(`Users.hashPassword('abc123','salt9') !== Users.hashPassword('abc123','salt8')`));
    ok('verify: correct password', ev(`Users.verify('admin1234', DB.users[0]) === true`));
    ok('verify: wrong password', ev(`Users.verify('nope1234', DB.users[0]) === false`));

    // ---- C1: no caller-supplied {system:true} bypass (sys param removed) ----
    // No admin session yet (session is still null): any create/update must fail.
    ok('C1 forged {system:true} create fails pre-login (no session)',
      ev(`Users.createUser({username:'forged', name:'Forged', password:'forged123', role:'admin'}, {system:true}).ok === false`));
    ok('C1 create fails pre-login without any second arg either',
      ev(`Users.createUser({username:'forged2', name:'Forged', password:'forged123', role:'admin'}).ok === false`));
    ok('C1 forged user was NOT created',
      ev(`!Users.findByUsername('forged') && !Users.findByUsername('forged2')`));
    // Staff session cannot forge either (even with {system:true}).
    ev(`session = {userId: DB.users[0].id, username:'admin', name:'Admin', role:'staff', permissions: Users.defaultStaffPerms(), at: Date.now()}`);
    ok('C1 forged {system:true} create fails as staff',
      ev(`Users.createUser({username:'forged3', name:'Forged', password:'forged123', role:'admin'}, {system:true}).ok === false`));
    ok('C1 forged {system:true} update fails as staff',
      ev(`Users.updateUser(DB.users[0].id, {role:'staff'}, {system:true}).ok === false`));
    ev(`session = null`);

    // ---- user creation validation (admin session required now) ----
    const adminSession = `session = {userId: DB.users[0].id, username:'admin', name:'Admin', role:'admin', permissions: Users.allPerms(), at: Date.now()}`;
    ev(adminSession);
    ok('duplicate username rejected', ev(`Users.createUser({username:'ADMIN', name:'Dup', password:'x12345', role:'staff'}).ok === false`));
    ok('duplicate username rejected (case-insensitive, trimmed)',
      ev(`Users.createUser({username:'  admin  ', name:'Dup', password:'x12345', role:'staff'}).ok === false`));
    ok('short password rejected', ev(`Users.createUser({username:'u2', name:'Short', password:'ab', role:'staff'}).ok === false`));
    ok('5-char password rejected (min length is 6)', ev(`Users.createUser({username:'u2', name:'Short', password:'abc12', role:'staff'}).ok === false`));
    ok('6-char password accepted', ev(`Users.createUser({username:'user6', name:'Six Chars', password:'abc123', role:'staff'}).ok === true`));
    ok('bad username rejected', ev(`Users.createUser({username:'bad name!', name:'Bad', password:'x12345', role:'staff'}).ok === false`));
    const staff = ev(`Users.createUser({username:'staff1', name:'Staff One', password:'staff1234', role:'staff', permissions:{sell:true,pay:false,books:true,reports:false,settings:false}})`);
    ok('staff user created with given permissions', staff.ok && ev(`DB.users.find(u=>u.username==='staff1').permissions.pay === false`));
    // admin session needed for updateUser (last-admin checks must run as admin)
    ev(adminSession);
    ok('last admin cannot be deactivated', ev(`Users.updateUser(DB.users[0].id, {active:false}).ok === false`));
    ok('last admin cannot be demoted', ev(`Users.updateUser(DB.users[0].id, {role:'staff'}).ok === false`));
    // ---- AUDIT M7: admin→staff demotion resets permissions (fail-closed) ----
    const admin2 = ev(`Users.createUser({username:'admin2', name:'Admin Two', password:'admin1234', role:'admin'})`);
    ok('AUDIT M7 second admin created', admin2.ok === true);
    const dem = ev(`Users.updateUser(DB.users.find(u=>u.username==='admin2').id, {role:'staff'})`);
    ok('AUDIT M7 demote second admin succeeds', dem.ok === true);
    ok('AUDIT M7 demotion resets permissions to empty', ev(`JSON.stringify(DB.users.find(u=>u.username==='admin2').permissions) === '{}'`));
    ok('AUDIT M7 demoted staff has no sell permission', ev(`DB.users.find(u=>u.username==='admin2').permissions.sell !== true`));
    // role switch in the user form unticks all permission boxes
    window.usr_userForm(DBget().users.find(u => u.username === 'admin2').id);
    await wait(100);
    doc.getElementById('usr-f-role').value = 'admin';
    window.usr_roleChanged();
    const allChecked = [...doc.querySelectorAll('#usr-f-perms input')].every(c => c.checked);
    doc.getElementById('usr-f-role').value = 'staff';
    window.usr_roleChanged();
    const allUnchecked = [...doc.querySelectorAll('#usr-f-perms input')].every(c => !c.checked);
    ok('AUDIT M7 switching to admin force-checks all boxes', allChecked);
    ok('AUDIT M7 switching admin->staff unticks all boxes', allUnchecked);
    window.closeModal();
    ev(`session = null`);

    // ---- C10: failed edit must NOT persist (validate before mutate) ----
    ev(adminSession);
    ok('C10 role+short-password edit fails',
      ev(`Users.updateUser(DB.users.find(u=>u.username==='staff1').id, {name:'Hacked Name', role:'admin', password:'ab'}).ok === false`));
    ok('C10 failed edit left name unchanged', ev(`DB.users.find(u=>u.username==='staff1').name === 'Staff One'`));
    ok('C10 failed edit left role unchanged (no silent admin)',
      ev(`DB.users.find(u=>u.username==='staff1').role === 'staff'`));
    ok('C10 failed edit left password unchanged',
      ev(`Users.verify('staff1234', DB.users.find(u=>u.username==='staff1')) === true`) &&
      ev(`Users.verify('ab', DB.users.find(u=>u.username==='staff1')) === false`));
    ok('C10 5-char password edit fails, role unchanged',
      ev(`Users.updateUser(DB.users.find(u=>u.username==='staff1').id, {role:'admin', password:'abc12'}).ok === false`) &&
      ev(`DB.users.find(u=>u.username==='staff1').role === 'staff'`));
    ok('C10 empty-name edit fails, name unchanged',
      ev(`Users.updateUser(DB.users.find(u=>u.username==='staff1').id, {name:'  '}).ok === false`) &&
      ev(`DB.users.find(u=>u.username==='staff1').name === 'Staff One'`));

    // ---- duplicate usernames: update side ----
    const staff2 = ev(`Users.createUser({username:'staff2', name:'Staff Two', password:'staff1234', role:'staff'})`);
    ok('second staff user created', staff2.ok === true);
    ok('duplicate username rejected on update',
      ev(`Users.updateUser(DB.users.find(u=>u.username==='staff2').id, {username:'STAFF1'}).ok === false`));
    ok('duplicate-username update left username unchanged',
      ev(`DB.users.find(u=>u.username==='staff2').name === 'Staff Two'`));
    ok('update with own username (same) succeeds',
      ev(`Users.updateUser(DB.users.find(u=>u.username==='staff2').id, {username:'staff2'}).ok === true`));
    ok('update with own username (case-only) succeeds',
      ev(`Users.updateUser(DB.users.find(u=>u.username==='staff2').id, {username:'STAFF2'}).ok === true`));
    ok('update to a free username succeeds',
      ev(`Users.updateUser(DB.users.find(u=>u.username==='staff2').id, {username:'staff2b'}).ok === true`) &&
      ev(`!!Users.findByUsername('staff2b')`));
    ev(`Users.updateUser(DB.users.find(u=>u.username==='staff2b').id, {username:'staff2'})`);
    ev(`session = null`);

    // ---- login flow (needs integrated login rework) ----
    const loginReworked = !!doc.getElementById('login-user') && !!doc.getElementById('login-pass');
    ok('login rework applied (username+password fields)', loginReworked,
      loginReworked ? '' : 'integration pending — apply users.INTEGRATION.md §3 first');
    if (loginReworked) {
      const tryLogin = async (u, p) => {
        doc.getElementById('login-user').value = u;
        doc.getElementById('login-pass').value = p;
        window.doLogin();
        await wait(250);
      };
      await tryLogin('staff1', 'wrongpass');
      ok('login failure: wrong password keeps session null', ev('!session'));
      await tryLogin('nosuchuser', 'whatever1');
      ok('login failure: unknown user keeps session null', ev('!session'));
      // deactivated user cannot log in (deactivate/reactivate as admin first)
      ev(adminSession);
      ok('deactivate staff succeeds (admin)', ev(`Users.setActive(DB.users.find(u=>u.username==='staff1').id, false).ok === true`));
      ev(`session = null`);
      await tryLogin('staff1', 'staff1234');
      ok('login failure: deactivated user blocked', ev('!session'));
      ev(adminSession);
      ev(`Users.setActive(DB.users.find(u=>u.username==='staff1').id, true)`);
      ev(`session = null`);

      await tryLogin('staff1', 'staff1234');
      ok('login success: staff session', ev(`session && session.role === 'staff' && session.username === 'staff1'`));
      ok('session carries permissions', ev(`session && session.permissions && session.permissions.sell === true && session.permissions.pay === false`));
      ok('permission allow: sell', ev(`Users.can('sell') === true`));
      ok('permission deny: pay', ev(`Users.can('pay') === false`));
      ok('usr_require blocks without permission', ev(`Users.require('pay') === false`));
      ok('usr_require allows with permission', ev(`Users.require('sell') === true`));
      ok('nav gate: staff cannot see settings/reports/users', ev(`Users.navVisible('settings') === false && Users.navVisible('reports') === false && Users.navVisible('users') === false`));
      ok('nav gate: staff sees books + newsale', ev(`Users.navVisible('accounts') === true && Users.navVisible('newsale') === true`));
      ok('login history: open entry recorded', ev(`DB.loginHistory.length >= 1 && DB.loginHistory[0].username === 'staff1' && !DB.loginHistory[0].logoutAt`));
      window.logout();
      await wait(250);
      ok('logout clears session', ev('!session'));
      ok('login history: logout recorded', ev(`DB.loginHistory[0].username === 'staff1' && !!DB.loginHistory[0].logoutAt`));

      await tryLogin('admin', 'admin1234');
      ok('login success: admin session', ev(`session && session.role === 'admin' && session.username === 'admin'`));
      ok('admin has all permissions', ev(`Users.can('settings') && Users.can('reports') && Users.can('pay')`));
      ok('nav gate: admin sees users + sysinfo', ev(`Users.navVisible('users') === true && Users.navVisible('sysinfo') === true`));
    } else {
      // pre-integration: set an admin session directly so lock/date/view
      // tests can still run against the module
      ev(`session = {userId: DB.users[0].id, username:'admin', name:'Admin', role:'admin', permissions: Users.allPerms(), at: Date.now()}`);
      ok('admin session set directly (pre-integration fallback)', ev(`session && session.role === 'admin'`));
    }

    // ---- record locking (admin session) ----
    ev(`DB.sales.push({id:'sale-test-lock', no:'INV-TEST-LOCK', date:'2026-11-10', ts:Date.now(), customerName:'Test Customer', items:[], total:100, paid:100, due:0, method:'cash'});
        DB.payments.push({id:'pay-test-lock', no:'RCPT-TEST-1', date:'2026-11-10', ts:Date.now(), type:'in', amount:500, method:'cash', status:'cleared', accountName:'Test Customer'});`);
    ok('record not locked initially', ev(`Users.isLocked(DB.sales.find(s=>s.id==='sale-test-lock')) === false`));
    ok('lock record succeeds', ev(`Users.lockRecord('sales','sale-test-lock','Audit ke liye') === true`));
    ok('locked record reports locked + reason', ev(`(function(){var s=DB.sales.find(x=>x.id==='sale-test-lock'); return s.locked && s.lockReason==='Audit ke liye' && !!s.lockedByName;})()`));
    ok('lock check BLOCKS edit on locked record', ev(`Users.lockCheck(DB.sales.find(s=>s.id==='sale-test-lock'), 'sale') === false`));
    ok('double lock rejected', ev(`Users.lockRecord('sales','sale-test-lock','dobara') === false`));
    ok('unlock succeeds', ev(`Users.unlockRecord('sales','sale-test-lock') === true`));
    ok('lock check ALLOWS edit after unlock', ev(`Users.lockCheck(DB.sales.find(s=>s.id==='sale-test-lock'), 'sale') === true`));
    ok('payment lock works too', ev(`Users.lockRecord('payments','pay-test-lock','Check') === true && Users.lockCheck(DB.payments.find(p=>p.id==='pay-test-lock'), 'payment') === false`));
    ev(`Users.unlockRecord('payments','pay-test-lock')`);

    // ---- date validation ----
    ev(`DB.sales.push({id:'sale-test-pre', no:'INV-TEST-PRE', date:'2026-10-15', ts:Date.now(), customerName:'Test Customer', items:[], total:50, paid:50, due:0, method:'cash'});
        DB.sales.push({id:'sale-test-future', no:'INV-TEST-FUT', date:'2099-01-01', ts:Date.now(), customerName:'Test Customer', items:[], total:60, paid:60, due:0, method:'cash'});`);
    const iss = ev(`Users.dateIssues()`);
    ok('date check: pre-start entries counted', iss.pre.length === 1 && iss.pre[0].id === 'sale-test-pre', 'pre=' + iss.pre.length);
    ok('date check: future entries counted', iss.future.length === 1 && iss.future[0].id === 'sale-test-future', 'future=' + iss.future.length);
    ok('date widget renders when issues exist', ev(`usr_dateWidget().indexOf('Date Check') >= 0`));
    ok('datecheck view lists both groups', ev(`usr_vDateCheck().indexOf('INV-TEST-PRE') >= 0 && usr_vDateCheck().indexOf('INV-TEST-FUT') >= 0`));

    // ---- views render ----
    ok('users view lists staff user', ev(`usr_vUsers().indexOf('staff1') >= 0`));
    ok('system info view renders counts', ev(`usr_vSysInfo().indexOf('System Info') >= 0 && usr_vSysInfo().indexOf('Data size') >= 0`));
    ok('login history view renders', ev(`usr_vLoginHistory().indexOf('Login History') >= 0`));

    // ---- password reset + own-password change ----
    ok('admin reset password works', ev(`Users.resetPassword(DB.users.find(u=>u.username==='staff1').id, 'newpass1').ok === true`));
    ok('reset: new password verifies, old does not',
      ev(`Users.verify('newpass1', DB.users.find(u=>u.username==='staff1')) === true`) &&
      ev(`Users.verify('staff1234', DB.users.find(u=>u.username==='staff1')) === false`));
    ev(`session = {userId: DB.users.find(u=>u.username==='staff1').id, username:'staff1', name:'Staff One', role:'staff', permissions: Users.defaultStaffPerms(), at: Date.now()}`);
    ok('own password change rejects wrong old password',
      ev(`Users.changeOwnPassword('ghalat', 'staff7777').ok === false`));
    ok('own password change works',
      ev(`Users.changeOwnPassword('newpass1', 'staff7777').ok === true`) &&
      ev(`Users.verify('staff7777', DB.users.find(u=>u.username==='staff1')) === true`));
    ok('own password change rejects 5-char new password',
      ev(`Users.changeOwnPassword('staff7777', 'abc12').ok === false`));
    ok('admin reset rejects 5-char password',
      ev(`Users.resetPassword(DB.users.find(u=>u.username==='staff1').id, 'abc12').ok === false`));

    // ---- M-G10: login lockout helpers ----
    ev(adminSession);
    const failsBefore = ev(`DB.loginHistory.filter(h=>h.status==='failed' && h.username==='staff1').length`);
    ok('M-G10 not locked initially', ev(`Users.loginLocked('staff1') === false`));
    ev(`Users.recordFailedLogin('staff1'); Users.recordFailedLogin('staff1'); Users.recordFailedLogin('staff1'); Users.recordFailedLogin('staff1');`);
    ok('M-G10 4 failures: not locked yet', ev(`Users.loginLocked('staff1') === false`));
    const fifth = ev(`Users.recordFailedLogin('staff1')`);
    ok('M-G10 5th failure locks (15 min)', fifth && fifth.count === 5 && fifth.locked === true);
    ok('M-G10 loginLocked true after 5 failures', ev(`Users.loginLocked('staff1') === true`));
    ok('M-G10 failed attempts recorded in login history',
      ev(`DB.loginHistory.filter(h=>h.status==='failed' && h.username==='staff1').length === ` + (failsBefore + 5)));
    ok('M-G10 successful login clears the count',
      ev(`Users.recordLogin(DB.users.find(u=>u.username==='staff1'))`) === undefined &&
      ev(`Users.loginLocked('staff1') === false`));
    ev(`Users.recordFailedLogin('StAfF1')`);
    ok('M-G10 failure counting is case-insensitive', ev(`DB.settings.loginFails['staff1'].count === 1`));
    ok('M-G10 clearFailedLogins removes the count', ev(`Users.clearFailedLogins('staff1') === true`) &&
      ev(`Users.loginLocked('staff1') === false`));
    ok('M-G10 clearFailedLogins on clean user returns false', ev(`Users.clearFailedLogins('staff1') === false`));
    ev(`Users.recordFailedLogin('ghost1'); Users.recordFailedLogin('ghost1'); Users.recordFailedLogin('ghost1'); Users.recordFailedLogin('ghost1'); Users.recordFailedLogin('ghost1');`);
    ok('M-G10 unknown username locks too', ev(`Users.loginLocked('ghost1') === true`));
    ok('M-G10 failed entry for unknown user has null userId',
      ev(`DB.loginHistory.find(h=>h.status==='failed' && h.username==='ghost1').userId === null`));
    ev(`Users.clearFailedLogins('ghost1')`);

    // ---- M-S17: selfChanged flag ----
    const admin3 = ev(`Users.createUser({username:'admin3', name:'Admin Three', password:'admin1234', role:'admin'})`);
    ok('M-S17 second admin created for self-edit test', admin3.ok === true);
    ev(`session = {userId: DB.users.find(u=>u.username==='admin3').id, username:'admin3', name:'Admin Three', role:'admin', permissions: Users.allPerms(), at: Date.now()}`);
    const selfDemote = ev(`Users.updateUser(DB.users.find(u=>u.username==='admin3').id, {role:'staff'})`);
    ok('M-S17 self-demotion returns selfChanged:true', selfDemote.ok === true && selfDemote.selfChanged === true);
    ok('M-S17 self-demotion persisted', ev(`DB.users.find(u=>u.username==='admin3').role === 'staff'`));
    const otherEdit = ev(`Users.updateUser(DB.users.find(u=>u.username==='staff1').id, {name:'Staff One'})`);
    ok('M-S17 editing another user has no selfChanged', otherEdit.ok === true && !otherEdit.selfChanged);
    const selfPw = ev(`Users.updateUser(DB.users.find(u=>u.username==='admin3').id, {password:'newpass9'})`);
    ok('M-S17 password-only self edit has no selfChanged', selfPw.ok === true && !selfPw.selfChanged);
    const admin4 = ev(`Users.createUser({username:'admin4', name:'Admin Four', password:'admin1234', role:'admin'})`);
    ok('M-S17 third admin created for self-deactivate test', admin4.ok === true);
    ev(`session = {userId: DB.users.find(u=>u.username==='admin4').id, username:'admin4', name:'Admin Four', role:'admin', permissions: Users.allPerms(), at: Date.now()}`);
    const selfDeact = ev(`Users.setActive(DB.users.find(u=>u.username==='admin4').id, false)`);
    ok('M-S17 self-deactivation returns selfChanged:true', selfDeact.ok === true && selfDeact.selfChanged === true);
    ev(adminSession);
    ok('M-S17 reactivated admin4', ev(`Users.setActive(DB.users.find(u=>u.username==='admin4').id, true).ok === true`));
    ok('M-S17 usr_isSelf helper', ev(`Users.isSelf(DB.users[0].id) === true && Users.isSelf(DB.users.find(u=>u.username==='staff1').id) === false`));

    // ---- duplicate-username live-data repair ----
    ev(`DB.users.push({id:'usr-dup-zeeshan', username:'admin', name:'Zeshan Akbar', passwordHash:'x', salt:'y', hashVer:1, role:'admin', permissions: Users.allPerms(), active:true, ts:Date.now()})`);
    ok('dedupe precondition: exactly two active admins named admin',
      ev(`DB.users.filter(u=>u.username==='admin' && u.active!==false).length === 2`));
    ok('dedupe renames Zeshan to zeeshan', ev(`Users.dedupeUsernames() === true`));
    ok('dedupe result: Zeshan now username zeeshan',
      ev(`Users.findByUsername('zeeshan') && Users.findByUsername('zeeshan').name === 'Zeshan Akbar'`));
    ok('dedupe result: original admin untouched',
      ev(`Users.findByUsername('admin') && Users.findByUsername('admin').name === 'Admin'`));
    ok('dedupe second run changes nothing', ev(`Users.dedupeUsernames() === false`));

    // ---- M-G7: billing gate on user admin functions (expired licence) ----
    ev(`DB.settings.license = {key:'TEST-KEY', type:'1-year', expiresAt: Date.now()-86400000, lastCheck: Date.now()};`);
    ok('M-G7 fixture: licence expired, billing blocked', ev(`License.requireBilling() === false`));
    ok('M-G7 createUser blocked when expired',
      ev(`Users.createUser({username:'blocked1', name:'Blocked', password:'blocked1', role:'staff'}).ok === false`));
    ok('M-G7 updateUser blocked when expired',
      ev(`Users.updateUser(DB.users.find(u=>u.username==='staff1').id, {name:'Blocked Name'}).ok === false`));
    ok('M-G7 updateUser left name unchanged when expired',
      ev(`DB.users.find(u=>u.username==='staff1').name === 'Staff One'`));
    ok('M-G7 resetPassword blocked when expired',
      ev(`Users.resetPassword(DB.users.find(u=>u.username==='staff1').id, 'blocked1').ok === false`));
    ok('M-G7 lockRecord blocked when expired',
      ev(`Users.lockRecord('sales','sale-test-lock','Audit') === false`));
    ok('M-G7 unlockRecord blocked when expired',
      ev(`Users.unlockRecord('sales','sale-test-lock') === false`));
    ev(`session = {userId: DB.users.find(u=>u.username==='staff1').id, username:'staff1', name:'Staff One', role:'staff', permissions: Users.defaultStaffPerms(), at: Date.now()}`);
    ok('M-G7 own-password change ALLOWLISTED under expired licence',
      ev(`Users.changeOwnPassword('staff7777', 'staff8888').ok === true`) &&
      ev(`Users.verify('staff8888', DB.users.find(u=>u.username==='staff1')) === true`));
    ev(`DB.settings.license = {key:'TEST-KEY', type:'lifetime', lastCheck: Date.now()};`);
    ok('M-G7 licence fixture restored to active', ev(`License.requireBilling() === true`));
    ev(`session = null`);

  } catch (e) {
    t.push(['FAIL exception: ' + (e && e.stack || e), false]);
  }

  console.log('\n==== WS3 USERS RESULTS (' + path.basename(htmlPath) + ') ====');
  let fails = 0;
  for (const [line, passed] of t) { console.log(line); if (!passed) fails++; }
  console.log('==== ' + (t.length - fails) + '/' + t.length + ' passed ====');
  if (errors.length) { console.log('window errors:', errors.slice(0, 5)); fails += errors.length; }
  process.exit(fails ? 1 : 0);
})().catch(e => { console.error('FATAL', e); process.exit(2); });
