/* Phase 4 License — headless DOM tests (jsdom).
   Mirrors test-frontend.js: loads the built frontend, runs all scripts,
   verifies key format/checksum, the state machine (NO trial), offline
   grace, the billing-lock gate, the activation screen, the settings card
   and the server re-check (stubbed fetch).

   Run:  node modules/license.test.js        (from saas-app/)
   Env:  LICENSE_TEST_HTML=/path/to/page.html  (default: src/index.html,
         falls back to pos-base.html)

   NOTE: jsdom loads the page from a file:// URL (opaque origin), so
   localStorage throws — the app falls back to an in-memory machine id
   there. The persistence assertion below tolerates that; on a real
   device the id is stored in localStorage.
*/
const fs = require('fs');
const path = require('path');
const { JSDOM } = require('jsdom');

function pickHtml() {
  if (process.env.LICENSE_TEST_HTML) return process.env.LICENSE_TEST_HTML;
  const built = path.join(__dirname, '..', 'src', 'index.html');
  if (fs.existsSync(built)) return built;
  return path.join(__dirname, '..', 'pos-base.html');
}
const htmlPath = pickHtml();
const html = fs.readFileSync(htmlPath, 'utf-8');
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
    window.confirm = () => true;
    window.print = () => {};
  }
});

const { window } = dom;
const DBget = () => window.eval('typeof DB!=="undefined" ? DB : null');
function wait(ms) { return new Promise(r => setTimeout(r, ms)); }

(async () => {
  await wait(2500);
  const t = [];
  const ok = (name, cond, extra) => { t.push([(cond ? 'PASS' : 'FAIL') + ' ' + name + (extra ? ' — ' + extra : ''), !!cond]); };

  try {
    const doc = window.document;
    const L = window.License;
    const LIC = 'AMPOS-TEST-SHOP-ABCD-LZZB';
    const now = Date.now();
    const DAY = 86400000;
    const setLic = (lic) => { window.eval('DB.settings.license = ' + JSON.stringify(lic) + '; saveDB();'); };

    ok('License module loaded', !!L && typeof L.getStatus === 'function');
    ok('boot shows activation screen when unlicensed', !doc.getElementById('license-screen').classList.contains('hidden'));

    // licensed boot (same as the merged suite)
    setLic({ key: LIC, type: 'lifetime', activatedAt: now, expiresAt: null, status: 'active', lastCheck: now });
    doc.getElementById('license-screen').classList.add('hidden');
    window.eval('DB.settings.setupDone = true;');
    window.bootAfterLicense();
    window.eval(`Users.createFirstAdmin('1234')`);
    doc.getElementById('login-user').value = 'admin';
    doc.getElementById('login-pass').value = '1234';
    window.doLogin();
    await wait(400);

    // key format + checksum
    ok('keyValid accepts a good key', L.keyValid(LIC));
    ok('checksumFor matches the key tail', L.checksumFor('TESTSHOPABCD') === 'LZZB');
    ok('tampered checksum fails', L.keyValid('AMPOS-TEST-SHOP-ABCD-LZZC') === false);
    ok('wrong prefix fails', L.keyValid('XXXX-TEST-SHOP-ABCD-LZZB') === false);
    ok('short key fails', L.keyValid('AMPOS-TEST-SHOP') === false);
    ok('lowercase + spaces normalize', L.normalizeKey(' ampos-test-shop-abcd-lzzb ') === LIC);
    ok('dashes optional', L.normalizeKey('AMPOSTESTSHOPABCDLZZB') === LIC);

    // endpoint: real deployed license server (20 Nov 2026, Version 1)
    ok('endpoint is the deployed server', L.endpoint() === 'https://script.google.com/macros/s/AKfycbx4tJ6bZ6NVqkUz7S7erGpbB1p9qjcMUwnukIxEW-FcM4dsJ8S1OoBCOuPX6MQxskJczQ/exec');
    ok('endpointConfigured true with deployed server', L.endpointConfigured() === true);

    // machine fingerprint
    const m1 = L.machineId(), m2 = L.machineId();
    ok('machineId stable', m1 === m2 && m1.indexOf('m-') === 0);

    // state machine — no trial anywhere
    setLic(null);
    ok('no licence -> setup', L.getStatus().state === 'setup');
    ok('setup is not active', L.isActive() === false && L.canBill() === false);
    setLic({ key: LIC, type: 'lifetime', activatedAt: now, expiresAt: null, status: 'active', lastCheck: now });
    ok('lifetime -> active', L.getStatus().state === 'active' && L.isActive() && L.canBill());
    ok('masked key', L.maskedKey() === 'AMPOS-****-****-****-LZZB');
    setLic({ key: LIC, type: 'year', activatedAt: now, expiresAt: now + 100 * DAY, status: 'active', lastCheck: now });
    ok('year future expiry -> active', L.getStatus().state === 'active' && L.getStatus().daysLeft > 90);
    setLic({ key: LIC, type: 'year', activatedAt: now - 400 * DAY, expiresAt: now - 10 * DAY, status: 'active', lastCheck: now });
    ok('year past expiry -> expired', L.getStatus().state === 'expired' && !L.isActive() && !L.canBill());
    setLic({ key: LIC, type: 'lifetime', activatedAt: now, expiresAt: null, status: 'revoked', lastCheck: now });
    ok('revoked -> revoked', L.getStatus().state === 'revoked' && !L.canBill());
    ok('no trial state in code', L.getStatus.toString().indexOf('trial') < 0 && L.isActive.toString().indexOf('trial') < 0);

    // offline grace: 7 days from lastCheck
    setLic({ key: LIC, type: 'lifetime', activatedAt: now - 10 * DAY, expiresAt: null, status: 'active', lastCheck: now - 3 * DAY });
    ok('grace: 3 days offline still bills', L.canBill() === true && L.graceDaysLeft() === 4);
    // v1.3.10 (Akbar 24 Dec 2026): lifetime par offline/check-fail se
    // billing KABHI lock nahi — chahe lastCheck kitna hi purana ho.
    setLic({ key: LIC, type: 'lifetime', activatedAt: now - 10 * DAY, expiresAt: null, status: 'active', lastCheck: now - 8 * DAY });
    ok('lifetime: 8 days offline still bills (no grace lock)', L.getStatus().graceLocked === false && L.canBill() === true);
    setLic({ key: LIC, type: 'lifetime', activatedAt: now - 400 * DAY, expiresAt: null, status: 'active', lastCheck: now - 365 * DAY });
    ok('lifetime: 1 saal offline bhi billing open', L.getStatus().graceLocked === false && L.canBill() === true && L.requireBilling() === true);
    // 2084 clock jump: future lastCheck par bhi lifetime lock nahi
    setLic({ key: LIC, type: 'lifetime', activatedAt: now - 10 * DAY, expiresAt: null, status: 'active', lastCheck: now + 58 * 365 * DAY });
    ok('lifetime: future lastCheck (2084 clock) bhi billing open', L.getStatus().graceLocked === false && L.canBill() === true);
    // banner bhi lifetime par "billing band" wala nahi aata
    setLic({ key: LIC, type: 'lifetime', activatedAt: now - 10 * DAY, expiresAt: null, status: 'active', lastCheck: now - 30 * DAY });
    L.updateBanner();
    ok('lifetime: purana check, banner hidden', doc.getElementById('license-banner').classList.contains('hidden'));
    // lifetime revoked phir bhi lock (server confirm kare to)
    setLic({ key: LIC, type: 'lifetime', activatedAt: now - 10 * DAY, expiresAt: null, status: 'revoked', lastCheck: now - 30 * DAY });
    ok('lifetime revoked -> lock rehta hai', L.getStatus().state === 'revoked' && L.canBill() === false);
    // 1-YEAR ka behaviour bilkul pehle jaisa: grace khatam = lock + banner
    setLic({ key: LIC, type: 'year', activatedAt: now - 10 * DAY, expiresAt: now + 300 * DAY, status: 'active', lastCheck: now - 8 * DAY });
    ok('year: 8 days offline locks billing (pehle jaisa)', L.getStatus().graceLocked === true && L.canBill() === false);
    L.updateBanner();
    ok('year: grace lock banner aata hai', !doc.getElementById('license-banner').classList.contains('hidden') && doc.getElementById('license-banner').textContent.indexOf('billing band hai') >= 0);
    setLic({ key: LIC, type: 'year', activatedAt: now - 10 * DAY, expiresAt: now + 300 * DAY, status: 'active', lastCheck: now - 3 * DAY });
    ok('year: 3 days offline still bills', L.canBill() === true && L.graceDaysLeft() === 4);

    // v1.3.1: daysLeft exact (floor) + expiry at the real time, not a day late
    setLic({ key: LIC, type: 'year', activatedAt: now, expiresAt: now + 5 * 3600000, status: 'active', lastCheck: now });
    ok('expiring in 5h -> active, 0 days left', L.getStatus().state === 'active' && L.getStatus().daysLeft === 0);
    setLic({ key: LIC, type: 'year', activatedAt: now, expiresAt: now + 23 * 3600000, status: 'active', lastCheck: now });
    ok('expiring in 23h -> active, 0 days left', L.getStatus().state === 'active' && L.getStatus().daysLeft === 0);
    setLic({ key: LIC, type: 'year', activatedAt: now, expiresAt: now + 25 * 3600000, status: 'active', lastCheck: now });
    ok('expiring in 25h -> 1 day left', L.getStatus().state === 'active' && L.getStatus().daysLeft === 1);
    setLic({ key: LIC, type: 'year', activatedAt: now, expiresAt: now - 3600000, status: 'active', lastCheck: now });
    ok('expired 1h ago -> expired (not active)', L.getStatus().state === 'expired' && !L.isActive() && !L.canBill());

    // v1.3.1: grace-lock fail closed — no lastCheck AND no activatedAt
    setLic({ key: LIC, type: 'lifetime', activatedAt: null, expiresAt: null, status: 'active', lastCheck: null });
    ok('no lastCheck/activatedAt -> grace locked, cannot bill', L.graceDaysLeft() === 0 && L.getStatus().graceLocked === true && L.canBill() === false);
    setLic({ key: LIC, type: 'year', activatedAt: null, expiresAt: now + 100 * DAY, status: 'active', lastCheck: null });
    ok('year licence without timestamps -> grace locked too', L.getStatus().graceLocked === true && L.canBill() === false);
    setLic({ key: LIC, type: 'lifetime', activatedAt: now - 2 * DAY, expiresAt: null, status: 'active', lastCheck: null });
    ok('activatedAt alone still counts for grace', L.graceDaysLeft() === 5 && L.canBill() === true);

    // billing-lock gate on saveSale (end to end)
    setLic({ key: LIC, type: 'year', activatedAt: now - 400 * DAY, expiresAt: now - 10 * DAY, status: 'active', lastCheck: now });
    const salesBefore = DBget().sales.length;
    window.eval('newDraft();');
    window.saveSale(false);
    const toastTxt = doc.getElementById('toast-root').textContent || '';
    ok('expired blocks saveSale', DBget().sales.length === salesBefore && toastTxt.indexOf('License expire') >= 0);
    setLic({ key: LIC, type: 'lifetime', activatedAt: now, expiresAt: null, status: 'active', lastCheck: now });
    window.eval('newDraft();');
    window.saveSale(false);
    ok('active lets saveSale past the gate', (doc.getElementById('toast-root').textContent || '').indexOf('Bill khaali hai') >= 0);

    // activate() with placeholder endpoint: clean failure, no network
    // (endpoint temporarily set back to the placeholder for this test)
    const actBad = await L.activate('BAD-KEY');
    ok('activate rejects bad format', actBad.ok === false && actBad.reason.indexOf('format') >= 0);
    window.eval('LICENSE_ENDPOINT = "https://script.google.com/macros/s/PASTE_YOUR_LICENSE_SCRIPT_URL/exec";');
    const actNoServer = await L.activate(LIC);
    ok('activate with placeholder endpoint fails cleanly', actNoServer.ok === false && actNoServer.reason.indexOf('server abhi set nahi hua') >= 0);
    window.eval('LICENSE_ENDPOINT = "https://script.google.com/macros/s/AKfycbx4tJ6bZ6NVqkUz7S7erGpbB1p9qjcMUwnukIxEW-FcM4dsJ8S1OoBCOuPX6MQxskJczQ/exec";');

    // recheck paths with a fake endpoint (fetch stubbed offline)
    window.eval('LICENSE_ENDPOINT = "https://example.invalid/exec";');
    const rcThrottle = await L.recheck(false);
    ok('recheck throttled within 24h', rcThrottle.ok === false && rcThrottle.reason === 'not-due');
    const rcOffline = await L.recheck(true);
    ok('recheck offline -> offline (grace keeps billing)', rcOffline.ok === false && rcOffline.reason === 'offline' && L.canBill() === true);

    // v1.3.1: recheck throttle is 6h, not 24h — a revoked licence is caught sooner
    const _fetchBak = window.fetch;
    window.fetch = () => Promise.resolve({ ok: true, json: () => Promise.resolve({ ok: true, status: 'active', type: 'lifetime', expiresAt: null, daysLeft: null }) });
    setLic({ key: LIC, type: 'lifetime', activatedAt: now, expiresAt: null, status: 'active', lastCheck: now - 7 * 3600000 });
    const rc7h = await L.recheck(false);
    ok('recheck proceeds when last check 7h old', rc7h.ok === true && rc7h.status === 'active');
    setLic({ key: LIC, type: 'lifetime', activatedAt: now, expiresAt: null, status: 'active', lastCheck: now - 3600000 });
    const rc1h = await L.recheck(false);
    ok('recheck still throttled when last check 1h old', rc1h.ok === false && rc1h.reason === 'not-due');
    window.fetch = _fetchBak;

    // recheck against a stubbed server: active, then revoked
    const realFetch = window.fetch;
    window.fetch = () => Promise.resolve({ ok: true, json: () => Promise.resolve({ ok: true, status: 'active', type: 'year', expiresAt: now + 200 * DAY, daysLeft: 200 }) });
    const rcOk = await L.recheck(true);
    ok('recheck success syncs expiry', rcOk.ok === true && DBget().settings.license.expiresAt === now + 200 * DAY);
    window.fetch = () => Promise.resolve({ ok: true, json: () => Promise.resolve({ ok: false, status: 'revoked', error: 'License revoke ho gayi hai' }) });
    const rcRev = await L.recheck(true);
    ok('server revoked blocks the app', rcRev.status === 'revoked' && L.getStatus().state === 'revoked' && !doc.getElementById('license-screen').classList.contains('hidden'));
    window.fetch = realFetch;
    window.eval('LICENSE_ENDPOINT = "https://script.google.com/macros/s/AKfycbx4tJ6bZ6NVqkUz7S7erGpbB1p9qjcMUwnukIxEW-FcM4dsJ8S1OoBCOuPX6MQxskJczQ/exec";');
    setLic({ key: LIC, type: 'lifetime', activatedAt: now, expiresAt: null, status: 'active', lastCheck: now });
    L.hideActivationScreen();
    doc.getElementById('app').classList.remove('hidden');
    window.eval(`Users.createFirstAdmin('1234')`);
    doc.getElementById('login-user').value = 'admin';
    doc.getElementById('login-pass').value = '1234';
    window.doLogin();
    await wait(400);

    // settings license card (admin) + banner
    window.go('settings');
    await wait(600);
    const licCard = doc.getElementById('lic-settings-card');
    ok('settings card renders', !!licCard);
    ok('settings card shows masked key + type', !!licCard && licCard.innerHTML.indexOf('AMPOS-****-****-****-LZZB') >= 0 && licCard.innerHTML.indexOf('Lifetime') >= 0);
    setLic({ key: LIC, type: 'year', activatedAt: now - 400 * DAY, expiresAt: now - 10 * DAY, status: 'active', lastCheck: now });
    L.updateBanner();
    ok('banner shows when expired', !doc.getElementById('license-banner').classList.contains('hidden'));
    setLic({ key: LIC, type: 'lifetime', activatedAt: now, expiresAt: null, status: 'active', lastCheck: now });
    L.updateBanner();
    ok('banner hides when active', doc.getElementById('license-banner').classList.contains('hidden'));
  } catch (e) {
    t.push(['FAIL exception: ' + (e && e.stack || e), false]);
  }

  console.log('\n==== RESULTS (license) ====');
  let fails = 0;
  for (const [line, passed] of t) { console.log(line); if (!passed) fails++; }
  console.log('==== ' + (t.length - fails) + '/' + t.length + ' passed ====');
  if (errors.length) { console.log('window errors:', errors.slice(0, 5)); fails += errors.length; }
  process.exit(fails ? 1 : 0);
})().catch(e => { console.error('FATAL', e); process.exit(2); });
