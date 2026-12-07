/**
 * Code.gs — B2B Pipeline Console · complete Apps Script backend (v6.1 — Google sign-in on)
 *
 * NEW in v6.0
 *   • Google sign-in (optional). While GOOGLE_CLIENT_ID below is empty, the console keeps using PINs exactly as before.
 *     Once it is filled in, every request must carry a Google ID token; the e-mail in it must be in the Users tab
 *     (or be OWNER_EMAIL). Nobody else gets any data, and PINs are never sent out again.
 *   • Roles: manager · admin (Sales admin, same rights as manager) · rep (own channel) · viewer (HQ, read-only, all channels).
 *     With Google sign-in on, the server enforces them: a rep can only change deals of their own channel,
 *     a viewer cannot save anything.
 *   • Data upload: POST "sales" and "sku" store the customer sales table and the SKU table in the Sheet,
 *     so the built-in data can be taken out of the public web page.
 *
 * Requests
 *   GET                       → { config, users, pipeline, sales, sku, weekly, bp }     (PIN mode only)
 *   GET ?extras=1             → { extras:true, bp, locks, snaps }                        (PIN mode only)
 *   POST {type:"load"}        → { ok, me, config, pipeline, sales, sku, weekly, bp }     (both modes)
 *   POST {type:"extras"}      → { extras:true, bp, locks, snaps }                        (both modes)
 *   POST {type:"weekly",   rows:[{year,c,ch,b,product,we,units}]}       → upsert by year+customer+segment+branch+product+week
 *   POST {type:"pipeline", year, rows:[{c,ch,stage,isNew,m:{mx7,mxpro}}]} → replaces Pipeline_<year> (a rep: only their channel's rows)
 *   POST {type:"bp",       year, versions:[{v,date,note,active,data}]}  → replaces that year in BP_Versions
 *   POST {type:"fcstlock", key:"yyyy-mm", reopened:true|false}           → FCST_Locks
 *   POST {type:"fcstsnap", key:"yyyy-mm", at, why, rows:[{c,ch,mx7,mxpro}]} → replaces that month in FCST_Snapshots
 *   POST {type:"sales",    year, rows:[{c,ch,bp:[12],fc:[12],ac:[12]}]}  → replaces Sales_<year>
 *   POST {type:"sku",      year, rows:[{c,ch,sku,ac:[12]}]}              → replaces SKU_<year>
 *   With Google sign-in on, every POST also carries  id_token.
 *
 * ── Install (replaces the old Code.gs) ─────────────────────────────────────────
 *  1. Extensions → Apps Script → open Code.gs → select all → paste this file → Save.
 *  2. Run the function  setup  once (select it in the toolbar → Run → allow access).
 *     It only ADDS missing tabs/columns; existing tabs and data are left alone.
 *     (v6 asks for one new permission: "Connect to an external service" — that is the Google token check.)
 *  3. Deploy → Manage deployments → edit (pencil) the existing Web App → Version: New version → Deploy.
 *     Same deployment = same /exec URL. (Execute as: Me · Who has access: Anyone)
 *
 * ── Turning on Google sign-in (do this together with the matching console release) ──
 *  1. Paste the OAuth Client ID into GOOGLE_CLIENT_ID below (…apps.googleusercontent.com).
 *  2. Users tab: put each person's Google e-mail in the  email  column with a role
 *     (manager / admin / rep / viewer) and, for a rep, the channel. PINs are then ignored.
 *  3. Save → Deploy → Manage deployments → edit → New version → Deploy.
 *  To go back to PINs: empty GOOGLE_CLIENT_ID and deploy a new version.
 *
 * ── Tabs ──────────────────────────────────────────────────────────────────────
 *  Config        key | value                       (mx7_blended, mxpro_price, mx7_socket, …)
 *  Users         pin | role | channel | email | name
 *                role = manager / admin / rep / viewer · channel only for rep · name = label shown in the console (optional)
 *  Pipeline_YYYY Customer | Segment | Stage | New | MX7 Jan…Dec | MX Pro Jan…Dec   (stage "Removed" = deleted deal)
 *  Sales_YYYY    Customer | Segment | BP Jan…Dec | FCST Jan…Dec | Actual Jan…Dec
 *  SKU_YYYY      Customer | Segment | SKU | Actual Jan…Dec
 *  Sales_Weekly  year | customer | segment | product | week_ending | units | saved_at | branch
 *  BP_Versions   year | version | date | note | active | data_json | saved_at
 *  FCST_Locks    month | status | saved_at
 *  FCST_Snapshots month | customer | segment | mx7 | mxpro | taken_at | why
 *
 * Reading goes by header names, so columns can be moved. A tab that is missing or empty is simply not sent.
 */

// Leave empty when this script is bound to the Sheet (opened via Extensions → Apps Script).
var SHEET_ID = '';
// Empty = PIN mode (as before). Paste the OAuth Client ID here to require Google sign-in.
var GOOGLE_CLIENT_ID = '509402171684-riem7d9lsjm9vm29gsr8rmce37r1rb80.apps.googleusercontent.com';
// Always allowed in as manager, even if the Users tab is wrong — so the owner can never be locked out.
var OWNER_EMAIL = '5throse2324@gmail.com';

var TZ = 'Europe/London';
var WEEKLY_HDR = ['year', 'customer', 'segment', 'product', 'week_ending', 'units', 'saved_at', 'branch'];
var SNAP_HDR = ['month', 'customer', 'segment', 'mx7', 'mxpro', 'taken_at', 'why'];
var USERS_HDR = ['pin', 'role', 'channel', 'email', 'name'];
var MON = ['Jan','Feb','Mar','Apr','May','Jun','Jul','Aug','Sep','Oct','Nov','Dec'];
var ROLES = ['manager', 'admin', 'rep', 'viewer'];

/* ============================== entry points ============================== */

function doGet(e) {
  try {
    if (googleMode_()) return json_({ ok: false, auth: 'required', error: 'Sign in with Google' });
    if (e && e.parameter && e.parameter.extras) return json_(readExtras_());
    var out = readAll_();
    out.users = readUsers_().map(function (u) { return { pin: u.pin, role: u.role, channel: u.channel, name: u.name }; })
      .filter(function (u) { return u.pin; });
    return json_(out);
  } catch (err) {
    return json_({ ok: false, error: String(err) });
  }
}

function doPost(e) {
  var body;
  try { body = JSON.parse(e.postData.contents); } catch (err) { return json_({ ok: false, error: 'bad JSON' }); }
  var type = body && body.type;
  try {
    // who is asking (Google mode) — PIN mode trusts the console as before
    var me = null;
    if (googleMode_()) {
      me = whoIs_(body.id_token);
      if (me.error) return json_({ ok: false, auth: me.auth, email: me.email || '', error: me.error, extras: isExtraType_(type) ? true : undefined });
    }
    // reads: no lock needed
    if (type === 'load') { var all = readAll_(); all.ok = true; all.me = me ? publicMe_(me) : null; return json_(all); }
    if (type === 'extras') return json_(readExtras_());
    var deny = permission_(me, type, body);
    if (deny) return json_({ ok: false, auth: 'forbidden', error: deny, extras: isExtraType_(type) ? true : undefined });
  } catch (err) {
    return json_({ ok: false, error: String(err) });
  }
  var lock = LockService.getScriptLock();
  try {
    lock.waitLock(20000);
    switch (type) {
      case 'weekly':   return json_(saveWeekly_(body.rows || []));
      case 'pipeline': return json_(savePipeline_(String(body.year || ''), body.rows || [], me));
      case 'bp':       return json_(saveBp_(String(body.year || ''), body.versions || []));
      case 'fcstlock': return json_(saveLock_(String(body.key || ''), !!body.reopened));
      case 'fcstsnap': return json_(saveSnap_(String(body.key || ''), body.rows || [], body.at, body.why, me));
      case 'sales':    return json_(saveSales_(String(body.year || ''), body.rows || []));
      case 'sku':      return json_(saveSku_(String(body.year || ''), body.rows || []));
      default:         return json_({ ok: false, error: 'unknown type: ' + type });
    }
  } catch (err) {
    return json_({ ok: false, error: String(err) });
  } finally {
    try { lock.releaseLock(); } catch (x) {}
  }
}

/** Run once from the editor: adds missing tabs / columns with headers (never deletes or overwrites data). */
function setup() {
  tab_('Config', ['key', 'value']);
  var users = tab_('Users', USERS_HDR);
  addMissingCols_(users, USERS_HDR);
  if (users.getLastRow() < 2) {
    users.getRange(2, 1, 5, 3).setNumberFormat('@').setValues([
      ['2026', 'manager', ''], ['1111', 'rep', 'Retail'], ['2222', 'rep', 'Automotive'],
      ['3333', 'rep', 'Installer/Reseller'], ['4444', 'rep', 'eCommerce']]);
  }
  // make sure the owner has a row with their e-mail (manager)
  var have = rows_(users).some(function (r) { return String(pick_(r, ['email'])).trim().toLowerCase() === OWNER_EMAIL.toLowerCase(); });
  if (!have && OWNER_EMAIL) {
    var h = users.getRange(1, 1, 1, users.getLastColumn()).getValues()[0].map(norm_);
    var row = h.map(function (k) { return k === 'email' ? OWNER_EMAIL : k === 'role' ? 'manager' : k === 'name' ? 'Manager' : ''; });
    users.getRange(users.getLastRow() + 1, 1, 1, row.length).setValues([row]);
  }
  tab_('Sales_Weekly', WEEKLY_HDR);
  tab_('BP_Versions', ['year', 'version', 'date', 'note', 'active', 'data_json', 'saved_at']);
  tab_('FCST_Locks', ['month', 'status', 'saved_at']);
  tab_('FCST_Snapshots', SNAP_HDR);
  [2026, 2027].forEach(function (y) { tab_('Pipeline_' + y, pipeHeader_()); });
  // touch the token-check service once so the permission is granted now, not on the first sign-in
  try { UrlFetchApp.fetch('https://oauth2.googleapis.com/tokeninfo?id_token=x', { muteHttpExceptions: true }); } catch (x) {}
}

/* ============================== sign-in & roles ============================== */

function googleMode_() { return !!String(GOOGLE_CLIENT_ID || '').trim(); }
function isExtraType_(t) { return t === 'bp' || t === 'fcstlock' || t === 'fcstsnap' || t === 'extras'; }

/** Checks a Google ID token and finds the person in the Users tab. Returns {email, role, channel, name} or {error, auth}. */
function whoIs_(token) {
  if (!token) return { error: 'Sign in with Google', auth: 'required' };
  var info = tokenInfo_(String(token));
  if (info.error) return info;
  var email = info.email;
  var row = null;
  readUsers_().forEach(function (u) { if (!row && u.email && u.email === email) row = u; });
  if (email === String(OWNER_EMAIL || '').toLowerCase() && (!row || (row.role !== 'manager' && row.role !== 'admin'))) {
    row = { email: email, role: 'manager', channel: '', name: (row && row.name) || 'Manager' };
  }
  if (!row) return { error: email + ' is not approved for this console yet', auth: 'denied', email: email };
  if (ROLES.indexOf(row.role) < 0) return { error: email + ' has an unknown role "' + row.role + '" in the Users tab', auth: 'denied', email: email };
  if (row.role === 'rep' && !row.channel) return { error: email + ' is a rep without a channel in the Users tab', auth: 'denied', email: email };
  return { email: email, role: row.role, channel: row.role === 'rep' ? row.channel : '', name: row.name || '' };
}

/** Google's tokeninfo endpoint verifies the signature and expiry; we check audience, issuer and e-mail. Cached until expiry (max 10 min). */
function tokenInfo_(token) {
  var cache = CacheService.getScriptCache();
  var ck = 'idt_' + Utilities.base64EncodeWebSafe(Utilities.computeDigest(Utilities.DigestAlgorithm.SHA_256, token)).slice(0, 43);
  var hit = cache.get(ck), info;
  if (hit) info = JSON.parse(hit);
  else {
    var r = UrlFetchApp.fetch('https://oauth2.googleapis.com/tokeninfo?id_token=' + encodeURIComponent(token), { muteHttpExceptions: true });
    if (r.getResponseCode() !== 200) return { error: 'Google sign-in expired — sign in again', auth: 'expired' };
    var t = JSON.parse(r.getContentText());
    if (t.aud !== String(GOOGLE_CLIENT_ID).trim()) return { error: 'This sign-in was made for another app', auth: 'expired' };
    if (t.iss !== 'accounts.google.com' && t.iss !== 'https://accounts.google.com') return { error: 'Unknown token issuer', auth: 'expired' };
    if (String(t.email_verified) !== 'true') return { error: 'Google e-mail not verified', auth: 'denied', email: t.email || '' };
    info = { email: String(t.email || '').toLowerCase(), exp: Number(t.exp) || 0 };
    var ttl = Math.min(600, Math.floor(info.exp - Date.now() / 1000));
    if (ttl > 5) cache.put(ck, JSON.stringify(info), ttl);
  }
  if (!info.exp || info.exp * 1000 < Date.now()) return { error: 'Google sign-in expired — sign in again', auth: 'expired' };
  return info;
}

function publicMe_(me) {
  var label = me.name || (me.role === 'rep' ? me.channel + ' rep' : me.role === 'admin' ? 'Sales Admin' : me.role === 'viewer' ? 'Viewer' : 'Manager');
  return { email: me.email, role: me.role, channel: me.channel || null, name: label };
}

/** null = allowed; otherwise the reason. PIN mode (me === null) keeps the old behaviour: everything allowed. */
function permission_(me, type, body) {
  if (!me) return null;
  var full = me.role === 'manager' || me.role === 'admin';
  if (full) return null;
  if (me.role === 'viewer') return 'View-only account — nothing can be saved';
  // rep
  if (type === 'pipeline') return null;                       // savePipeline_ keeps other channels' rows untouched
  if (type === 'fcstsnap') return null;                       // saveSnap_ only lets a rep create a missing snapshot
  return 'Only the Manager or Sales admin can save this';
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
function addMissingCols_(sh, header) {
  var lc = Math.max(sh.getLastColumn(), 1);
  var have = sh.getRange(1, 1, 1, lc).getValues()[0].map(norm_);
  header.forEach(function (h) {
    if (have.indexOf(norm_(h)) < 0) { lc = have.length + 1; sh.getRange(1, lc, 1, 1).setValue(h).setFontWeight('bold'); have.push(norm_(h)); }
  });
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
function m12_(a) { a = a || []; return MON.map(function (x, i) { return Number(a[i]) || 0; }); }
function ymd_(v) { return v instanceof Date ? Utilities.formatDate(v, TZ, 'yyyy-MM-dd') : String(v || '').slice(0, 10); }
function bool_(v) { return v === true || /^(true|yes|y|1)$/i.test(String(v)); }
/** Replace everything below the header of a tab with these rows. */
function replaceTab_(name, header, data) {
  var sh = tab_(name, header);
  sh.getRange(1, 1, 1, header.length).setValues([header]).setFontWeight('bold');
  if (sh.getLastRow() > 1) sh.getRange(2, 1, sh.getLastRow() - 1, Math.max(sh.getLastColumn(), header.length)).clearContent();
  if (data.length) sh.getRange(2, 1, data.length, header.length).setValues(data);
  return data.length;
}

/* ============================== readers ============================== */

function readAll_() {
  var out = { config: readConfig_(), pipeline: {}, sales: {}, sku: {}, weekly: readWeekly_(), bp: readExtras_().bp };
  ss_().getSheets().forEach(function (sh) {
    var n = sh.getName(), m;
    if ((m = n.match(/^Pipeline_(\d{4})$/))) out.pipeline[m[1]] = readPipeline_(sh);
    else if ((m = n.match(/^Sales_(\d{4})$/))) out.sales[m[1]] = readSales_(sh);
    else if ((m = n.match(/^SKU_(\d{4})$/))) out.sku[m[1]] = readSku_(sh);
  });
  return out;
}
function readConfig_() {
  var out = {};
  rows_(ss_().getSheetByName('Config')).forEach(function (r) { var k = String(pick_(r, ['key'])).trim(); if (k) out[k] = pick_(r, ['value']); });
  return out;
}
function readUsers_() {
  return rows_(ss_().getSheetByName('Users')).map(function (r) {
    return { pin: String(pick_(r, ['pin'])).trim(), role: String(pick_(r, ['role'])).trim().toLowerCase(),
      channel: String(pick_(r, ['channel', 'segment'])).trim(), email: String(pick_(r, ['email', 'google', 'gmail'])).trim().toLowerCase(),
      name: String(pick_(r, ['name', 'label'])).trim() };
  }).filter(function (u) { return u.role && (u.pin || u.email); });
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
function salesHeader_() {
  var h = ['Customer', 'Segment'];
  ['BP', 'FCST', 'Actual'].forEach(function (p) { MON.forEach(function (m) { h.push(p + ' ' + m); }); });
  return h;
}
function readSales_(sh) {
  return rows_(sh).map(function (r) {
    return { c: String(pick_(r, ['customer', 'c'])).trim(), ch: String(pick_(r, ['segment', 'channel', 'ch'])).trim(),
      bp: months_(r, ['BP']), fc: months_(r, ['FCST', 'FC', 'DM']), ac: months_(r, ['Actual', 'AC']) };
  }).filter(function (d) { return d.c && d.ch; });
}
function skuHeader_() { return ['Customer', 'Segment', 'SKU'].concat(MON.map(function (m) { return 'Actual ' + m; })); }
function readSku_(sh) {
  return rows_(sh).map(function (r) {
    return { c: String(pick_(r, ['customer', 'c'])).trim(), ch: String(pick_(r, ['segment', 'channel', 'ch'])).trim(),
      sku: String(pick_(r, ['sku', 'model'])).trim(), ac: months_(r, ['Actual', 'AC']) };
  }).filter(function (d) { return d.c && d.ch && d.sku; });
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
    if (idx[k] === -1) return; // same row twice in one request: the first one wins
    if (idx[k] !== undefined) {
      if (u) { if (Number(cur[idx[k]][5]) !== u) { sh.getRange(idx[k] + 2, 6, 1, 2).setValues([[u, now]]); upd++; } }
      else del.push(idx[k] + 2);
    } else if (u) { add.push([yr, r.c, r.ch, r.product || 'mx7', we, u, now, b]); idx[k] = -1; }
  });
  del.sort(function (a, b) { return b - a; }).forEach(function (rn) { sh.deleteRow(rn); });
  if (add.length) {
    var start = sh.getLastRow() + 1;
    sh.getRange(start, 5, add.length, 1).setNumberFormat('@'); // keep week_ending as yyyy-mm-dd text
    sh.getRange(start, 1, add.length, 8).setValues(add);
  }
  return { ok: true, added: add.length, updated: upd, deleted: del.length };
}

function savePipeline_(yr, rows, me) {
  if (!/^\d{4}$/.test(yr)) return { ok: false, error: 'bad year' };
  var list = rows.filter(function (d) { return d && d.c && d.ch; });
  var kept = 0;
  if (me && me.role === 'rep') {
    // a rep only changes deals of their own channel: every other row stays exactly as it is in the Sheet
    var others = readPipeline_(tab_('Pipeline_' + yr, pipeHeader_())).filter(function (d) { return d.ch !== me.channel; });
    kept = others.length;
    list = others.concat(list.filter(function (d) { return d.ch === me.channel; }));
  }
  var data = list.map(function (d) {
    var m = d.m || {};
    return [d.c, d.ch, d.stage || '', d.isNew ? 'TRUE' : ''].concat(m12_(m.mx7)).concat(m12_(m.mxpro));
  });
  replaceTab_('Pipeline_' + yr, pipeHeader_(), data);
  return { ok: true, saved: data.length, keptOtherChannels: kept };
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

function saveSnap_(key, rows, at, why, me) {
  if (!/^\d{4}-\d{2}$/.test(key)) return { ok: false, extras: true, error: 'bad month key' };
  var sh = tab_('FCST_Snapshots', SNAP_HDR);
  var last = sh.getLastRow();
  var ks = last > 1 ? sh.getRange(2, 1, last - 1, 1).getDisplayValues() : [];
  var exists = ks.some(function (r) { return String(r[0]).slice(0, 7) === key; });
  // a rep's console may only take the first (automatic) snapshot of a month, never replace one
  if (me && me.role === 'rep' && exists) return { ok: true, extras: true, saved: 0, note: 'snapshot already taken' };
  for (var i = ks.length - 1; i >= 0; i--) if (String(ks[i][0]).slice(0, 7) === key) sh.deleteRow(i + 2);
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

function saveSales_(yr, rows) {
  if (!/^\d{4}$/.test(yr)) return { ok: false, error: 'bad year' };
  var data = rows.filter(function (r) { return r && r.c && r.ch; }).map(function (r) {
    return [r.c, r.ch].concat(m12_(r.bp)).concat(m12_(r.fc)).concat(m12_(r.ac));
  });
  if (!data.length) return { ok: false, error: 'no rows for Sales_' + yr };
  return { ok: true, saved: replaceTab_('Sales_' + yr, salesHeader_(), data) };
}

function saveSku_(yr, rows) {
  if (!/^\d{4}$/.test(yr)) return { ok: false, error: 'bad year' };
  var data = rows.filter(function (r) { return r && r.c && r.ch && r.sku; }).map(function (r) {
    return [r.c, r.ch, r.sku].concat(m12_(r.ac));
  });
  if (!data.length) return { ok: false, error: 'no rows for SKU_' + yr };
  return { ok: true, saved: replaceTab_('SKU_' + yr, skuHeader_(), data) };
}

/** Run once from the editor (select "authorize" → Run) to grant "Connect to an external service".
 *  The Google sign-in check needs it. Log shows "External request OK" when it works. */
function authorize() {
  UrlFetchApp.fetch('https://www.google.com');
  SpreadsheetApp.getActiveSpreadsheet().getName();
  Logger.log('External request OK');
}
