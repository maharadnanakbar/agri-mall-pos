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
    // inline the module if the integrator has not done so yet
    if (ev('typeof Users === "undefined"')) ev(usersSrc);
    ok('Users namespace loaded', ev('typeof Users === "object"') && ev('typeof usr_can === "function"'));

    // ---- fresh-install state (as saveSetup leaves it) ----
    ev(`DB.settings.setupDone = true; DB.settings.startDate = '2026-11-01';`);
    const admin = ev(`Users.createFirstAdmin('admin1234')`);
    ok('first admin created (username admin)', admin && admin.username === 'admin' && admin.role === 'admin');
    ok('createFirstAdmin is idempotent', ev(`Users.createFirstAdmin('other9999')`) && ev(`DB.users.length`) === 1);
    ok('no plaintext password stored', !JSON.stringify(DBget().users).includes('admin1234')
      && !!DBget().users[0].passwordHash && !!DBget().users[0].salt && DBget().users[0].hashVer === 1);
    ok('hash deterministic for same salt', ev(`Users.hashPassword('abc123','salt9') === Users.hashPassword('abc123','salt9')`));
    ok('different salt gives different hash', ev(`Users.hashPassword('abc123','salt9') !== Users.hashPassword('abc123','salt8')`));
    ok('verify: correct password', ev(`Users.verify('admin1234', DB.users[0]) === true`));
    ok('verify: wrong password', ev(`Users.verify('nope1234', DB.users[0]) === false`));

    // ---- user creation validation ----
    ok('duplicate username rejected', ev(`Users.createUser({username:'ADMIN', name:'Dup', password:'x1234', role:'staff'}, {system:true}).ok === false`));
    ok('short password rejected', ev(`Users.createUser({username:'u2', name:'Short', password:'ab', role:'staff'}, {system:true}).ok === false`));
    ok('bad username rejected', ev(`Users.createUser({username:'bad name!', name:'Bad', password:'x1234', role:'staff'}, {system:true}).ok === false`));
    const staff = ev(`Users.createUser({username:'staff1', name:'Staff One', password:'staff1234', role:'staff', permissions:{sell:true,pay:false,books:true,reports:false,settings:false}}, {system:true})`);
    ok('staff user created with given permissions', staff.ok && ev(`DB.users.find(u=>u.username==='staff1').permissions.pay === false`));
    // admin session needed for updateUser (last-admin checks must run as admin)
    const adminSession = `session = {userId: DB.users[0].id, username:'admin', name:'Admin', role:'admin', permissions: Users.allPerms(), at: Date.now()}`;
    ev(adminSession);
    ok('last admin cannot be deactivated', ev(`Users.updateUser(DB.users[0].id, {active:false}).ok === false`));
    ok('last admin cannot be demoted', ev(`Users.updateUser(DB.users[0].id, {role:'staff'}).ok === false`));
    // ---- AUDIT M7: admin→staff demotion resets permissions (fail-closed) ----
    const admin2 = ev(`Users.createUser({username:'admin2', name:'Admin Two', password:'admin1234', role:'admin'}, {system:true})`);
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
