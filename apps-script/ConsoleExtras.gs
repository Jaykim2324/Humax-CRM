/**
 * ConsoleExtras.gs — B2B Pipeline Console: Business Plan versions + FCST reopen state
 *
 * Add this file to the SAME Apps Script project as Code.gs, then add two lines:
 *
 *   function doGet(e) {
 *     if (e && e.parameter && e.parameter.extras) return consoleExtrasGet_();   // ← add as the first line
 *     ...existing code...
 *   }
 *
 *   function doPost(e) {
 *     var extra = consoleExtrasPost_(e); if (extra) return extra;               // ← add as the first line
 *     ...existing code...
 *   }
 *
 * Then Deploy → Manage deployments → edit the existing Web App → Version: "New version" → Deploy.
 * (Keeping the same deployment keeps the same URL, so the console needs no change.)
 *
 * Tabs it creates on first save (nothing else in the Sheet is touched):
 *   BP_Versions  — one row per plan version: year | version | date | note | active | data_json | saved_at
 *   FCST_Locks   — one row per reopened month: month (yyyy-mm) | status | saved_at
 */

// If the script is NOT bound to the Sheet, paste the Sheet ID here.
var CONSOLE_SHEET_ID = '';

function consoleSS_() {
  return CONSOLE_SHEET_ID ? SpreadsheetApp.openById(CONSOLE_SHEET_ID) : SpreadsheetApp.getActiveSpreadsheet();
}

function consoleTab_(name, header) {
  var ss = consoleSS_();
  var sh = ss.getSheetByName(name);
  if (!sh) {
    sh = ss.insertSheet(name);
    sh.getRange(1, 1, 1, header.length).setValues([header]).setFontWeight('bold');
    sh.setFrozenRows(1);
  }
  return sh;
}

function consoleJson_(obj) {
  return ContentService.createTextOutput(JSON.stringify(obj)).setMimeType(ContentService.MimeType.JSON);
}

/** GET ?extras=1 → { extras:true, bp:{year:[versions]}, locks:{"yyyy-mm":"reopened"} } */
function consoleExtrasGet_() {
  var out = { extras: true, bp: {}, locks: {} };
  var ss = consoleSS_();
  var bp = ss.getSheetByName('BP_Versions');
  if (bp && bp.getLastRow() > 1) {
    bp.getRange(2, 1, bp.getLastRow() - 1, 6).getValues().forEach(function (r) {
      if (!r[0]) return;
      var yr = String(r[0]);
      var data = {};
      try { data = JSON.parse(r[5] || '{}'); } catch (err) {}
      (out.bp[yr] = out.bp[yr] || []).push({
        v: Number(r[1]), date: r[2] instanceof Date ? Utilities.formatDate(r[2], 'Europe/London', 'yyyy-MM-dd') : String(r[2]),
        note: String(r[3]), active: r[4] === true || String(r[4]).toUpperCase() === 'TRUE', data: data
      });
    });
    Object.keys(out.bp).forEach(function (y) { out.bp[y].sort(function (a, b) { return a.v - b.v; }); });
  }
  var lk = ss.getSheetByName('FCST_Locks');
  if (lk && lk.getLastRow() > 1) {
    lk.getRange(2, 1, lk.getLastRow() - 1, 2).getDisplayValues().forEach(function (r) {
      if (r[0] && r[1] === 'reopened') out.locks[r[0]] = 'reopened';
    });
  }
  return consoleJson_(out);
}

/** POST {type:"bp", year, versions:[...]} or {type:"fcstlock", key:"yyyy-mm", reopened:true|false}.
 *  Returns null for any other type, so the existing doPost carries on as before. */
function consoleExtrasPost_(e) {
  var body;
  try { body = JSON.parse(e.postData.contents); } catch (err) { return null; }
  if (!body || (body.type !== 'bp' && body.type !== 'fcstlock')) return null;

  var lock = LockService.getScriptLock();
  lock.waitLock(20000);
  try {
    var now = new Date();
    if (body.type === 'bp') {
      var yr = String(body.year || '');
      var list = body.versions || [];
      if (!/^\d{4}$/.test(yr) || !list.length) return consoleJson_({ ok: false, extras: true, error: 'bad BP payload' });
      var sh = consoleTab_('BP_Versions', ['year', 'version', 'date', 'note', 'active', 'data_json', 'saved_at']);
      // replace this year's rows with the versions sent (the console always sends the whole year)
      var last = sh.getLastRow();
      if (last > 1) {
        var years = sh.getRange(2, 1, last - 1, 1).getDisplayValues();
        for (var i = years.length - 1; i >= 0; i--) if (years[i][0] === yr) sh.deleteRow(i + 2);
      }
      var rows = list.map(function (v) {
        return [yr, Number(v.v), String(v.date || ''), String(v.note || ''), !!v.active, JSON.stringify(v.data || {}), now];
      });
      sh.getRange(sh.getLastRow() + 1, 1, rows.length, rows[0].length).setValues(rows);
      return consoleJson_({ ok: true, extras: true, saved: rows.length });
    }
    // fcstlock
    var key = String(body.key || '');
    if (!/^\d{4}-\d{2}$/.test(key)) return consoleJson_({ ok: false, extras: true, error: 'bad month key' });
    var lk = consoleTab_('FCST_Locks', ['month', 'status', 'saved_at']);
    var n = lk.getLastRow(), row = 0;
    if (n > 1) {
      var keys = lk.getRange(2, 1, n - 1, 1).getDisplayValues();
      for (var j = 0; j < keys.length; j++) if (keys[j][0] === key) { row = j + 2; break; }
    }
    if (!row) { row = n + 1; lk.getRange(row, 1).setNumberFormat('@'); }
    lk.getRange(row, 1, 1, 3).setValues([[key, body.reopened ? 'reopened' : 'locked', now]]);
    return consoleJson_({ ok: true, extras: true });
  } finally {
    lock.releaseLock();
  }
}
