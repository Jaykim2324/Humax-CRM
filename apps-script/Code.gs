/**
 * Code.gs — B2B Pipeline Console · complete Apps Script backend (v5.3)
 *
 * One file does everything the console reads and writes:
 *   GET            → { config, users, pipeline, sales, weekly, bp }
 *   GET ?extras=1  → { extras:true, bp, locks, snaps }
 *   POST {type:"weekly",   rows:[{year,c,ch,b,product,we,units}]}     → upsert by year+customer+segment+branch+product+week
 *   POST {type:"pipeline", year, rows:[{c,ch,stage,isNew,m:{mx7,mxpro}}]} → replaces Pipeline_<year>
 *   POST {type:"bp",       year, versions:[{v,date,note,active,data}]} → replaces that year in BP_Versions
 *   POST {type:"fcstlock", key:"yyyy-mm", reopened:true|false}          → FCST_Locks
 *   POST {type:"fcstsnap", key:"yyyy-mm", at, why, rows:[{c,ch,mx7,mxpro}]} → replaces that month in FCST_Snapshots
 *
 * ── Install (replaces the old Code.gs) ─────────────────────────────────────────
 *  1. In the Sheet: File → Make a copy first (backup), or at least copy the old Code.gs text somewhere.
 *  2. Extensions → Apps Script → open Code.gs → select all → paste this file → Save.
 *     (If you added ConsoleExtras.gs earlier, delete that file — this one already contains it.)
 *  3. Run the function  setup  once (select it in the toolbar → Run → allow access).
 *     It only ADDS missing tabs/headers; existing tabs and data are left alone.
 *  4. Deploy → Manage deployments → edit (pencil) the existing Web App → Version: New version → Deploy.
 *     Same deployment = same /exec URL, so the console needs no change.
 *     (Execute as: Me · Who has access: Anyone)
 *
 * ── Tabs ──────────────────────────────────────────────────────────────────────
 *  Config        key | value                       (mx7_blended, mxpro_price, mx7_socket, …)
 *  Users         pin | role | channel              role = manager / rep / admin
 *  Pipeline_YYYY Customer | Segment | Stage | New | MX7 Jan…Dec | MX Pro Jan…Dec   (stage "Removed" = deleted deal)
 *  Sales_YYYY    Customer | Segment | BP Jan…Dec | FCST Jan…Dec | Actual Jan…Dec   (optional; read only)
 *  Sales_Weekly  year | customer | segment | product | week_ending | units | saved_at | branch   (branch: Yesss/CEF/Stearn/BYD)
 *  BP_Versions   year | version | date | note | active | data_json | saved_at
 *  FCST_Locks    month | status | saved_at
 *  FCST_Snapshots month | customer | segment | mx7 | mxpro | taken_at | why   (fixed FCST per month, for accuracy)
 *
 * Reading goes by header names, so columns can be moved. A tab that is missing or empty is simply
 * not sent, and the console keeps its built-in data for it.
 */

// Leave empty when this script is bound to the Sheet (opened via Extensions → Apps Script).
var SHEET_ID = '';
var TZ = 'Europe/London';
var WEEKLY_HDR = ['year', 'customer', 'segment', 'product', 'week_ending', 'units', 'saved_at', 'branch'];
var SNAP_HDR = ['month', 'customer', 'segment', 'mx7', 'mxpro', 'taken_at', 'why'];
var MON = ['Jan','Feb','Mar','Apr','May','Jun','Jul','Aug','Sep','Oct','Nov','Dec'];

/* ============================== entry points ============================== */

function doGet(e) {
  try {
    if (e && e.parameter && e.parameter.extras) return json_(readExtras_());
    var out = { config: readConfig_(), users: readUsers_(), pipeline: {}, sales: {}, weekly: readWeekly_(), bp: readExtras_().bp };
    ss_().getSheets().forEach(function (sh) {
      var n = sh.getName(), m;
      if ((m = n.match(/^Pipeline_(\d{4})$/))) out.pipeline[m[1]] = readPipeline_(sh);
      else if ((m = n.match(/^Sales_(\d{4})$/))) out.sales[m[1]] = readSales_(sh);
    });
    return json_(out);
  } catch (err) {
    return json_({ ok: false, error: String(err) });
  }
}

function doPost(e) {
  var body;
  try { body = JSON.parse(e.postData.contents); } catch (err) { return json_({ ok: false, error: 'bad JSON' }); }
  var lock = LockService.getScriptLock();
  try {
    lock.waitLock(20000);
    switch (body && body.type) {
      case 'weekly':   return json_(saveWeekly_(body.rows || []));
      case 'pipeline': return json_(savePipeline_(String(body.year || ''), body.rows || []));
      case 'bp':       return json_(saveBp_(String(body.year || ''), body.versions || []));
      case 'fcstlock': return json_(saveLock_(String(body.key || ''), !!body.reopened));
      case 'fcstsnap': return json_(saveSnap_(String(body.key || ''), body.rows || [], body.at, body.why));
      default:         return json_({ ok: false, error: 'unknown type: ' + (body && body.type) });
    }
  } catch (err) {
    return json_({ ok: false, error: String(err) });
  } finally {
    try { lock.releaseLock(); } catch (x) {}
  }
}

/** Run once from the editor: adds missing tabs with headers (never deletes or overwrites data). */
function setup() {
  tab_('Config', ['key', 'value']);
  var users = tab_('Users', ['pin', 'role', 'channel']);
  if (users.getLastRow() < 2) {
    users.getRange(2, 1, 5, 3).setNumberFormat('@').setValues([
      ['2026', 'manager', ''], ['1111', 'rep', 'Retail'], ['2222', 'rep', 'Automotive'],
      ['3333', 'rep', 'Installer/Reseller'], ['4444', 'rep', 'eCommerce']]);
  }
  tab_('Sales_Weekly', WEEKLY_HDR);
  tab_('BP_Versions', ['year', 'version', 'date', 'note', 'active', 'data_json', 'saved_at']);
  tab_('FCST_Locks', ['month', 'status', 'saved_at']);
  tab_('FCST_Snapshots', SNAP_HDR);
  [2026, 2027].forEach(function (y) { tab_('Pipeline_' + y, pipeHeader_()); });
}

/* ============================== helpers ============================== */

function ss_() { return SHEET_ID ? SpreadsheetApp.openById(SHEET_ID) : SpreadsheetApp.getActiveSpreadsheet(); }
function json_(o) { return ContentService.createTextOutput(JSON.stringify(o)).setMimeType(ContentService.MimeType.JSON); }
function tab_(name, header) {
  var ss = ss_(), sh = ss.getSheetByName(name);
  if (!sh) sh = ss.insertSheet(name);
  if (sh.getLastRow() === 0) {
    sh.getRange(1, 1, 1, header.length).setValues([header]).setFontWeight('bold');
    sh.setFrozenRows(1);
  }
  return sh;
}
function norm_(s) { return String(s || '').toLowerCase().replace(/[^a-z0-9]/g, ''); }
/** Rows as objects keyed by normalised header; empty tab → []. */
function rows_(sh) {
  if (!sh || sh.getLastRow() < 2) return [];
  var v = sh.getDataRange().getValues(), h = v[0].map(norm_);
  return v.slice(1).filter(function (r) { return r.join('') !== ''; }).map(function (r) {
    var o = {}; h.forEach(function (k, i) { if (k) o[k] = r[i]; }); return o;
  });
}
function pick_(o, names) { for (var i = 0; i < names.length; i++) { var k = norm_(names[i]); if (o[k] !== undefined && o[k] !== '') return o[k]; } return ''; }
function months_(o, prefixes) { // e.g. ['MX7'] → reads "MX7 Jan" … "MX7 Dec" (also mx7_1 … mx7_12)
  return MON.map(function (m, i) {
    for (var p = 0; p < prefixes.length; p++) {
      var a = o[norm_(prefixes[p] + ' ' + m)], b = o[norm_(prefixes[p] + '_' + (i + 1))];
      if (a !== undefined && a !== '') return Number(a) || 0;
      if (b !== undefined && b !== '') return Number(b) || 0;
    }
    return 0;
  });
}
function ymd_(v) { return v instanceof Date ? Utilities.formatDate(v, TZ, 'yyyy-MM-dd') : String(v || '').slice(0, 10); }
function bool_(v) { return v === true || /^(true|yes|y|1)$/i.test(String(v)); }

/* ============================== readers ============================== */

function readConfig_() {
  var out = {};
  rows_(ss_().getSheetByName('Config')).forEach(function (r) { var k = String(pick_(r, ['key'])).trim(); if (k) out[k] = pick_(r, ['value']); });
  return out;
}
function readUsers_() {
  return rows_(ss_().getSheetByName('Users')).map(function (r) {
    return { pin: String(pick_(r, ['pin'])).trim(), role: String(pick_(r, ['role'])).trim().toLowerCase(), channel: String(pick_(r, ['channel', 'segment'])).trim() };
  }).filter(function (u) { return u.pin && u.role; });
}
function pipeHeader_() {
  return ['Customer', 'Segment', 'Stage', 'New']
    .concat(MON.map(function (m) { return 'MX7 ' + m; }))
    .concat(MON.map(function (m) { return 'MX Pro ' + m; }));
}
function readPipeline_(sh) {
  return rows_(sh).map(function (r) {
    return { c: String(pick_(r, ['customer', 'c'])).trim(), ch: String(pick_(r, ['segment', 'channel', 'ch'])).trim(),
      stage: String(pick_(r, ['stage'])).trim(), isNew: bool_(pick_(r, ['new', 'isnew'])),
      m: { mx7: months_(r, ['MX7']), mxpro: months_(r, ['MX Pro', 'MXPro']) } };
  }).filter(function (d) { return d.c && d.ch; });
}
function readSales_(sh) {
  return rows_(sh).map(function (r) {
    return { c: String(pick_(r, ['customer', 'c'])).trim(), ch: String(pick_(r, ['segment', 'channel', 'ch'])).trim(),
      bp: months_(r, ['BP']), fc: months_(r, ['FCST', 'FC', 'DM']), ac: months_(r, ['Actual', 'AC']) };
  }).filter(function (d) { return d.c && d.ch; });
}
function readWeekly_() {
  var out = {};
  rows_(ss_().getSheetByName('Sales_Weekly')).forEach(function (r) {
    var we = ymd_(pick_(r, ['week_ending', 'we'])), yr = String(pick_(r, ['year']) || we.slice(0, 4));
    var u = Number(pick_(r, ['units'])) || 0;
    if (!we || !u) return;
    (out[yr] = out[yr] || []).push({ c: String(pick_(r, ['customer', 'c'])).trim(), ch: String(pick_(r, ['segment', 'channel', 'ch'])).trim(),
      b: String(pick_(r, ['branch', 'b'])).trim(), product: String(pick_(r, ['product']) || 'mx7').trim(), we: we, units: u });
  });
  return out;
}
function readExtras_() {
  var out = { extras: true, bp: {}, locks: {}, snaps: {} };
  rows_(ss_().getSheetByName('BP_Versions')).forEach(function (r) {
    var yr = String(pick_(r, ['year'])); if (!yr) return;
    var data = {}; try { data = JSON.parse(pick_(r, ['data_json']) || '{}'); } catch (x) {}
    (out.bp[yr] = out.bp[yr] || []).push({ v: Number(pick_(r, ['version'])), date: ymd_(pick_(r, ['date'])),
      note: String(pick_(r, ['note'])), active: bool_(pick_(r, ['active'])), data: data });
  });
  Object.keys(out.bp).forEach(function (y) { out.bp[y].sort(function (a, b) { return a.v - b.v; }); });
  var lk = ss_().getSheetByName('FCST_Locks');
  if (lk && lk.getLastRow() > 1) lk.getRange(2, 1, lk.getLastRow() - 1, 2).getDisplayValues().forEach(function (r) {
    if (r[0] && r[1] === 'reopened') out.locks[r[0]] = 'reopened';
  });
  var sn = ss_().getSheetByName('FCST_Snapshots');
  if (sn && sn.getLastRow() > 1) sn.getRange(2, 1, sn.getLastRow() - 1, 7).getValues().forEach(function (r) {
    var k = r[0] instanceof Date ? Utilities.formatDate(r[0], TZ, 'yyyy-MM') : String(r[0]).slice(0, 7);
    if (!/^\d{4}-\d{2}$/.test(k)) return;
    var o = out.snaps[k] = out.snaps[k] || { at: '', why: '', rows: [] };
    o.at = r[5] instanceof Date ? r[5].toISOString() : String(r[5] || ''); o.why = String(r[6] || '');
    if (r[1]) o.rows.push({ c: String(r[1]), ch: String(r[2]), mx7: Number(r[3]) || 0, mxpro: Number(r[4]) || 0 });
  });
  return out;
}

/* ============================== writers ============================== */

function saveWeekly_(rows) {
  var sh = tab_('Sales_Weekly', WEEKLY_HDR);
  if (sh.getRange(1, 8).getValue() === '') sh.getRange(1, 8).setValue('branch').setFontWeight('bold'); // older tab: add the column
  var now = new Date(), key = function (y, c, ch, b, p, we) { return [y, c, ch, b, p, we].join('|'); };
  var last = sh.getLastRow(), idx = {};
  var cur = last > 1 ? sh.getRange(2, 1, last - 1, 8).getValues() : [];
  cur.forEach(function (r, i) { idx[key(String(r[0]), r[1], r[2], String(r[7] || ''), r[3], ymd_(r[4]))] = i; });
  var del = [], add = [], upd = 0;
  rows.forEach(function (r) {
    var we = ymd_(r.we), yr = String(r.year || we.slice(0, 4)), b = String(r.b || '');
    var k = key(yr, r.c, r.ch, b, r.product || 'mx7', we), u = Number(r.units) || 0;
    if (idx[k] !== undefined) {
      if (u) { sh.getRange(idx[k] + 2, 6, 1, 2).setValues([[u, now]]); upd++; } else del.push(idx[k] + 2);
    } else if (u) add.push([yr, r.c, r.ch, r.product || 'mx7', we, u, now, b]);
  });
  del.sort(function (a, b) { return b - a; }).forEach(function (rn) { sh.deleteRow(rn); });
  if (add.length) {
    var start = sh.getLastRow() + 1;
    sh.getRange(start, 5, add.length, 1).setNumberFormat('@'); // keep week_ending as yyyy-mm-dd text
    sh.getRange(start, 1, add.length, 8).setValues(add);
  }
  return { ok: true, added: add.length, updated: upd, deleted: del.length };
}

function savePipeline_(yr, rows) {
  if (!/^\d{4}$/.test(yr)) return { ok: false, error: 'bad year' };
  var sh = tab_('Pipeline_' + yr, pipeHeader_());
  var data = rows.filter(function (d) { return d && d.c && d.ch; }).map(function (d) {
    var m = d.m || {}, a = m.mx7 || [], b = m.mxpro || [];
    return [d.c, d.ch, d.stage || '', d.isNew ? 'TRUE' : '']
      .concat(MON.map(function (x, i) { return Number(a[i]) || 0; }))
      .concat(MON.map(function (x, i) { return Number(b[i]) || 0; }));
  });
  var h = pipeHeader_();
  sh.getRange(1, 1, 1, h.length).setValues([h]).setFontWeight('bold');
  if (sh.getLastRow() > 1) sh.getRange(2, 1, sh.getLastRow() - 1, Math.max(sh.getLastColumn(), h.length)).clearContent();
  if (data.length) sh.getRange(2, 1, data.length, h.length).setValues(data);
  return { ok: true, saved: data.length };
}

function saveBp_(yr, list) {
  if (!/^\d{4}$/.test(yr) || !list.length) return { ok: false, extras: true, error: 'bad BP payload' };
  var sh = tab_('BP_Versions', ['year', 'version', 'date', 'note', 'active', 'data_json', 'saved_at']);
  var last = sh.getLastRow();
  if (last > 1) {
    var ys = sh.getRange(2, 1, last - 1, 1).getDisplayValues();
    for (var i = ys.length - 1; i >= 0; i--) if (ys[i][0] === yr) sh.deleteRow(i + 2);
  }
  var now = new Date();
  var rows = list.map(function (v) { return [yr, Number(v.v), String(v.date || ''), String(v.note || ''), !!v.active, JSON.stringify(v.data || {}), now]; });
  sh.getRange(sh.getLastRow() + 1, 1, rows.length, 7).setValues(rows);
  return { ok: true, extras: true, saved: rows.length };
}

function saveLock_(key, reopened) {
  if (!/^\d{4}-\d{2}$/.test(key)) return { ok: false, extras: true, error: 'bad month key' };
  var sh = tab_('FCST_Locks', ['month', 'status', 'saved_at']);
  var n = sh.getLastRow(), row = 0;
  if (n > 1) {
    var ks = sh.getRange(2, 1, n - 1, 1).getDisplayValues();
    for (var j = 0; j < ks.length; j++) if (ks[j][0] === key) { row = j + 2; break; }
  }
  if (!row) { row = n + 1; sh.getRange(row, 1).setNumberFormat('@'); }
  sh.getRange(row, 1, 1, 3).setValues([[key, reopened ? 'reopened' : 'locked', new Date()]]);
  return { ok: true, extras: true };
}

function saveSnap_(key, rows, at, why) {
  if (!/^\d{4}-\d{2}$/.test(key)) return { ok: false, extras: true, error: 'bad month key' };
  var sh = tab_('FCST_Snapshots', SNAP_HDR);
  var last = sh.getLastRow();
  if (last > 1) {
    var ks = sh.getRange(2, 1, last - 1, 1).getDisplayValues();
    for (var i = ks.length - 1; i >= 0; i--) if (String(ks[i][0]).slice(0, 7) === key) sh.deleteRow(i + 2);
  }
  var when = at ? new Date(at) : new Date();
  var data = rows.filter(function (r) { return r && r.c; }).map(function (r) {
    return [key, r.c, r.ch || '', Number(r.mx7) || 0, Number(r.mxpro) || 0, when, String(why || '')];
  });
  if (!data.length) data = [[key, '', '', 0, 0, when, String(why || '') + ' (no forecast)']]; // keeps the month marked as fixed
  var start = sh.getLastRow() + 1;
  sh.getRange(start, 1, data.length, 1).setNumberFormat('@');
  sh.getRange(start, 1, data.length, 7).setValues(data);
  return { ok: true, extras: true, saved: data.length };
}
