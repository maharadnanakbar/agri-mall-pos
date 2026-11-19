/* ============================================================================
 * MOBILE BRIDGE (Capacitor / Android) — Akbar Sons POS v1.0.0-mobile
 * ----------------------------------------------------------------------------
 * Loads ONLY when a Capacitor runtime is present AND no real Tauri runtime
 * exists. On desktop Tauri the real window.__TAURI__ already exists, so this
 * file returns immediately and the desktop path is 100% untouched. In a plain
 * browser (no Capacitor) it also returns immediately.
 *
 * What it does on Android:
 *  1. Exposes a Tauri-compatible window.__TAURI__.core.invoke() BEFORE the
 *     desktop bridge IIFE runs (this file is loaded in <head>). The desktop
 *     bridge code (scheduleLocalSave, bootLocalLoad, tauriBackupNow and the
 *     backupNow hook) then works unchanged, talking to Capacitor Filesystem
 *     instead of the Tauri Rust backend.
 *     - save_local_db / load_local_db -> Documents/Akbar Sons POS/pos-local.json
 *       (same "newer wins" boot logic as desktop: disk copy adopted on start,
 *       every saveDB() also flushed to disk ~1.5s later)
 *     - save_backup            -> Documents/Akbar Sons POS/backups/<fname>
 *     - win_*                  -> rejected (no window controls on a phone;
 *       the buttons are hidden with CSS anyway)
 *  2. Wraps window.download() (CSV exports etc.) so files land in
 *     Documents/Akbar Sons POS/exports/ with a toast, instead of a dead
 *     <a download> click inside the WebView.
 * No data-schema or sync-protocol changes. Everything is additive.
 * ========================================================================== */
(function () {
  "use strict";

  /* --- platform guards: desktop Tauri and plain browsers are untouched --- */
  if (window.__TAURI__ || window.__TAURI_INTERNALS__) return;
  if (!window.Capacitor || !window.Capacitor.Plugins) return;

  var FS = null;
  try { FS = window.Capacitor.Plugins.Filesystem; } catch (e) { FS = null; }
  function hasFS() { return !!FS; }

  var BASE_DIR = "Akbar Sons POS";
  function pth(rel) { return BASE_DIR + "/" + rel; }

  function writeText(rel, text) {
    if (!hasFS()) return Promise.reject(new Error("no-filesystem"));
    var parts = String(rel).split("/");
    parts.pop();
    var dir = parts.length ? pth(parts.join("/")) : BASE_DIR;
    return FS.mkdir({ path: dir, directory: "DOCUMENTS", recursive: true })
      .catch(function () { /* already exists */ })
      .then(function () {
        return FS.writeFile({
          path: pth(rel),
          data: String(text == null ? "" : text),
          directory: "DOCUMENTS",
          encoding: "utf8",
          recursive: true
        });
      })
      .then(function (r) { return (r && r.uri) || pth(rel); });
  }

  function readText(rel) {
    if (!hasFS()) return Promise.reject(new Error("no-filesystem"));
    return FS.readFile({ path: pth(rel), directory: "DOCUMENTS", encoding: "utf8" })
      .then(function (r) { return r && r.data != null ? String(r.data) : null; })
      .catch(function () { return null; }); /* missing file -> null, like desktop */
  }

  function safeName(n, fb) {
    n = String(n || fb || "file");
    return n.replace(/[^\w\-.]/g, "_") || fb || "file";
  }

  /* --- Tauri-compatible invoke(): must exist before the desktop bridge --- */
  function mobileInvoke(cmd, args) {
    args = args || {};
    if (cmd === "save_local_db") return writeText("pos-local.json", args.content);
    if (cmd === "load_local_db") return readText("pos-local.json");
    if (cmd === "save_backup") {
      return writeText("backups/" + safeName(args.filename, "backup.json"), args.content);
    }
    if (cmd && cmd.indexOf("win_") === 0) {
      return Promise.reject(new Error("no-window-on-mobile"));
    }
    return Promise.reject(new Error("unknown-cmd:" + cmd));
  }

  window.__TAURI__ = { core: { invoke: mobileInvoke } };
  try { window.__MOBILE_POS__ = "1.0.0"; } catch (e) {}
  /* Mobile marker class so mobile-only CSS can scope itself (and undo any
     desktop-Tauri-only styling that keys off the faked __TAURI__). */
  try { document.documentElement.classList.add("mobile-pos"); } catch (e) {}

  /* --- route generic downloads (CSV exports) into Documents --- */
  function wrapDownload() {
    try {
      if (typeof window.download !== "function" || window.download.__mWrapped) return;
      var orig = window.download;
      window.download = function (fname, content, mime) {
        if (!hasFS()) return orig(fname, content, mime);
        var safe = safeName(fname, "export.csv");
        writeText("exports/" + safe, content).then(
          function (uri) { try { toast("Saved: " + uri, "ok"); } catch (e) {} },
          function (e) { try { toast("Save failed: " + (e && e.message || e), "err"); } catch (e2) {} }
        );
        return true;
      };
      window.download.__mWrapped = true;
    } catch (e) { /* never break the app */ }
  }
  var tries = 0;
  var timer = setInterval(function () {
    wrapDownload();
    tries++;
    if ((window.download && window.download.__mWrapped) || tries > 150) clearInterval(timer);
  }, 200);
})();
