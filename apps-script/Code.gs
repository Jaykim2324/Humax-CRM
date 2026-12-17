/**
 * Code.gs — Humax Sales Hub · complete Apps Script backend (v6.4.9 — weekly delete reaches every copy)
 *
 * NEW in v6.4.9 — Sales_Weekly: a cleared cell deletes every copy of that week's row, also a duplicate or a copy saved
 *   under an older segment; an update keeps one row and removes the duplicates.
 *
 * NEW in v6.4.8 — the stage log also keeps Activities logged on a deal (type "act", text, by); the latest one is
 *   the deal's "Next step" column. Expected close and Updated as in v6.4.7.
 *
 * NEW in v6.4.7 — Pipeline_<year> tabs get three columns: Next step, Expected close (yyyy-mm), Updated (yyyy-mm-dd).
 *   The stage log also keeps FCST changes (type "fcst", year, old and new units).
 *
 * NEW in v6.4.6 — POST stagelog (list): Config key stage_log = JSON list of stage moves saved from the Pipeline
 *   ({d, c, ch, from, to, u}). The Dashboard uses it for "This month's momentum". Needs Pipeline = edit.
 *
 * NEW in v6.4.5 — POST renames (map): Config key deal_renames = {"old name||segment": "new name"}. The console renames
 *   the deal everywhere (Pipeline, FCST, prices) and keeps it linked to the same sales customers. Needs Pipeline = edit.
 *
 * NEW in v6.4.4 — POST stockcountreset (rows): replaces Stock_Counts with the rows sent (the console keeps the
 *   latest count per location + SKU, i.e. the current opening stock). Needs Stock = edit.
 *
 * NEW in v6.4.3 — Stock_SKU product can be mx7, eq7, mxpro or eqpro (EQ7 and EQ Pro are their own products).
 *
 * NEW in v6.4.2 — Price_Cost keeps every variable cost per SKU (MC, production, ocean, inland, delivery, CS / warranty,
 *   Jumptech, other) and per segment (rows "segment:Automotive": single delivery and Jumptech that replace the SKU values).
 *
 * NEW in v6.4.1
 *   • Price status "Live" (the price a Live customer pays — used for revenue, like Contract).
 *   • Page rights now apply to Managers too. Manager = all channels + the Access page; which pages they see and edit
 *     is set per page on the Access page. A Manager row with no page set yet keeps Edit on every page.
 *     The owner (OWNER_EMAIL) always has everything.
 *
 * NEW in v6.4 — Price and Profit center
 *   • Price_History: one line per price entry (deal | segment | sku | kind = Proposal / Final proposal / Awarded / Contract / Live |
 *     date | hw_price | rebate % / £ | installation …). The latest line per deal + SKU is the current price.
 *   • Price_Cost: landed cost £ per SKU (Profit center).
 *   • POST price (rows) → replaces Price_History (someone limited to one channel only changes that channel's lines).
 *     POST pricecost (rows) → replaces Price_Cost.
 *   • Users tab gets the columns "Price" and "Profit center". Until the Access page is saved once, Price follows the
 *     person's Pipeline right (so Sales can enter prices straight away) and Profit center is Manager only.
 *   • Run  setup  once after pasting (adds the new tabs; never deletes data).
 *
 * NEW in v6.3.2 — Pipeline_<year> gets a last column "Product" (MX7 / MX Pro / MX7 + MX Pro), chosen per deal on the
 *   Pipeline page. Older tabs without the column still load (the page then guesses the product from the quantities).
 *
 * NEW in v6.3.1 — run  importStockWk49  once: adds the EQ7 / EQ Pro SKUs and enters the "Total Stock" row of the
 *   WK49 2026 Weekly Sales Report (Stock Summary) as the GB stock count of Sun 6 Dec 2026. Running it again changes nothing.
 *
 * NEW in v6.3 — Stock
 *   • Stock_SKU (sku | product | hq_name | active) · Stock_Plan (sku | kind | week | qty …) — kind = prod / air / sea, week = 2026-W50
 *   • Stock_Shipments (key | ref | eta | status …) — key = "Sea|2026-W44" (mode | ETD week); a booking overrides the lead-time ETA
 *   • Stock_Counts (date | location | sku | counted | calculated | by …) — location GB or KR
 *   • Config keys stock_lt_sea / stock_lt_air / stock_lt_port / stock_safety (weeks)
 *   • POST stockplan / stockship / stockcount / stockcfg — need Stock = edit (or Manager)
 *
 * NEW in v6.2
 *   • Access per person and per page: Users tab columns Dashboard · Insight · Sales · FCST · Pipeline · BP · Stock · Performance
 *     hold  edit / view / (empty = page hidden). "channel" limits a person to one channel (empty = all channels).
 *     "active" FALSE blocks a person without deleting the row. role "manager" = everything + the Access page.
 *     The console's Access page (manager only) edits all of this; the server checks it on every save.
 *   • Change_Log tab: who saved what, when.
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
 *   POST {type:"users",    rows:[{email,name,channel,active,perms:{page:'edit'|'view'|''}}]} → replaces the e-mail rows of Users (manager only)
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
 *  Users         email | name | channel | active | role | Dashboard | Insight | Sales | FCST | Pipeline | BP | Stock | Performance | pin
 *                page columns: edit / view / empty · channel empty = all channels · role "manager" = full access + Access page
 *                (older rows with role admin / rep / viewer and empty page columns get that role's default pages)
 *  Change_Log    at | email | type | detail
 *  Pipeline_YYYY Customer | Segment | Stage | New | MX7 Jan…Dec | MX Pro Jan…Dec | Product   (stage "Removed" = deleted deal)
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
var PAGES = ['dashboard', 'insight', 'sales', 'fcst', 'pipeline', 'bp', 'stock', 'perf', 'price', 'profit'];
var PAGE_HDR = { dashboard: 'Dashboard', insight: 'Insight', sales: 'Sales', fcst: 'FCST', pipeline: 'Pipeline', bp: 'BP', stock: 'Stock', perf: 'Performance', price: 'Price', profit: 'Profit center' };
var USERS_HDR = ['email', 'name', 'channel', 'active', 'role'].concat(PAGES.map(function (p) { return PAGE_HDR[p]; })).concat(['pin']);
var CHANNELS = ['Retail', 'Automotive', 'Installer/Reseller', 'eCommerce'];
var MON = ['Jan','Feb','Mar','Apr','May','Jun','Jul','Aug','Sep','Oct','Nov','Dec'];
var ROLES = ['manager', 'admin', 'rep', 'viewer', 'user', ''];
// default pages for older rows that only have a role
var ROLE_PAGES = {
  admin:  { dashboard: 'edit', insight: 'edit', sales: 'edit', fcst: 'edit', pipeline: 'edit', bp: 'edit', stock: 'edit', perf: 'edit', price: 'edit', profit: 'edit' },
  rep:    { dashboard: 'view', insight: 'view', sales: 'view', fcst: 'edit', pipeline: 'edit', bp: 'view', stock: 'view', perf: 'view', price: 'edit' },
  viewer: { dashboard: 'view', insight: 'view', sales: 'view', fcst: 'view', pipeline: 'view', bp: 'view', stock: 'view', perf: 'view', price: 'view' }
};

/* ============================== entry points ============================== */

function doGet(e) {
  try {
    if (googleMode_()) return json_({ ok: false, auth: 'required', error: 'Sign in with Google' });
    if (e && e.parameter && e.parameter.extras) return json_(readExtras_());
    var out = readAll_();
    out.users = readUsers_().filter(function (u) { return u.pin && u.active; })
      .map(function (u) { return { pin: u.pin, role: u.role, channel: u.channel, name: u.name }; });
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
    if (type === 'load') {
      var all = readAll_(); all.ok = true; all.me = me ? publicMe_(me) : null;
      if (!me || me.manager) all.access = accessList_();
      if (me && !me.owner) {
        // prices only for people with the Price page (own channel when limited); landed cost only with Profit center
        if (!can_(me, 'price', 'view') && !can_(me, 'profit', 'view')) all.price = { rows: [], cost: [] };
        else if (me.channel) all.price.rows = all.price.rows.filter(function (r) { return r.ch === me.channel; });
        if (!can_(me, 'profit', 'view')) all.price.cost = [];
      }
      return json_(all);
    }
    if (type === 'extras') return json_(readExtras_());
    var deny = permission_(me, type, body);
    if (deny) return json_({ ok: false, auth: 'forbidden', error: deny, extras: isExtraType_(type) ? true : undefined });
  } catch (err) {
    return json_({ ok: false, error: String(err) });
  }
  var lock = LockService.getScriptLock();
  try {
    lock.waitLock(20000);
    var res;
    switch (type) {
      case 'weekly':   res = saveWeekly_(body.rows || []); break;
      case 'pipeline': res = savePipeline_(String(body.year || ''), body.rows || [], me); break;
      case 'bp':       res = saveBp_(String(body.year || ''), body.versions || []); break;
      case 'fcstlock': res = saveLock_(String(body.key || ''), !!body.reopened); break;
      case 'fcstsnap': res = saveSnap_(String(body.key || ''), body.rows || [], body.at, body.why, me); break;
      case 'sales':    res = saveSales_(String(body.year || ''), body.rows || []); break;
      case 'sku':      res = saveSku_(String(body.year || ''), body.rows || []); break;
      case 'users':    res = saveUsers_(body.rows || []); break;
      case 'stockplan':  res = saveStockPlan_(body.rows || [], me); break;
      case 'stockship':  res = saveStockShip_(body, me); break;
      case 'stockcount': res = saveStockCount_(body, me); break;
      case 'stockcountreset': res = resetStockCounts_(body.rows || [], me); break;
      case 'stockcfg':   res = saveStockCfg_(body, me); break;
      case 'renames':    res = saveRenames_(body.map || {}); break;
      case 'stagelog':   res = saveStageLog_(body.list || []); break;
      case 'price':      res = savePrice_(body.rows || [], me); break;
      case 'pricecost':  res = savePriceCost_(body.rows || [], me); break;
      default:         return json_({ ok: false, error: 'unknown type: ' + type });
    }
    if (res && res.ok && !(type === 'fcstsnap' && !res.saved)) logChange_(me, type, body, res);
    return json_(res);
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
  if (users.getLastRow() < 2 && !googleMode_()) {
    var h0 = headers_(users);
    [['2026', 'manager', ''], ['1111', 'rep', 'Retail'], ['2222', 'rep', 'Automotive'], ['3333', 'rep', 'Installer/Reseller'], ['4444', 'rep', 'eCommerce']]
      .forEach(function (r) { var row = h0.map(function (k) { return k === 'pin' ? r[0] : k === 'role' ? r[1] : k === 'channel' ? r[2] : ''; });
        users.getRange(users.getLastRow() + 1, 1, 1, row.length).setNumberFormat('@').setValues([row]); });
  }
  // make sure the owner has a row with their e-mail (manager)
  var have = rows_(users).some(function (r) { return String(pick_(r, ['email'])).trim().toLowerCase() === OWNER_EMAIL.toLowerCase(); });
  if (!have && OWNER_EMAIL) {
    var h = headers_(users);
    var row = h.map(function (k) { return k === 'email' ? OWNER_EMAIL : k === 'role' ? 'manager' : k === 'name' ? 'Manager' : k === 'active' ? true : ''; });
    users.getRange(users.getLastRow() + 1, 1, 1, row.length).setValues([row]);
  }
  tab_('Change_Log', ['at', 'email', 'type', 'detail']);
  var sk = tab_('Stock_SKU', STOCK_SKU_HDR);
  if (sk.getLastRow() < 2) sk.getRange(2, 1, STOCK_DEFAULT_SKU.length, 4).setValues(STOCK_DEFAULT_SKU.map(function (x) { return [x.sku, x.product, x.hq, true]; }));
  tab_('Stock_Plan', STOCK_PLAN_HDR); tab_('Stock_Shipments', STOCK_SHIP_HDR); tab_('Stock_Counts', STOCK_COUNT_HDR);
  tab_('Sales_Weekly', WEEKLY_HDR);
  tab_('BP_Versions', ['year', 'version', 'date', 'note', 'active', 'data_json', 'saved_at']);
  tab_('FCST_Locks', ['month', 'status', 'saved_at']);
  tab_('FCST_Snapshots', SNAP_HDR);
  [2026, 2027].forEach(function (y) { addMissingCols_(tab_('Pipeline_' + y, pipeHeader_()), pipeHeader_()); });
  tab_('Price_History', PRICE_HDR); tab_('Price_Cost', COST_HDR);
  // touch the token-check service once so the permission is granted now, not on the first sign-in
  try { UrlFetchApp.fetch('https://oauth2.googleapis.com/tokeninfo?id_token=x', { muteHttpExceptions: true }); } catch (x) {}
}

/* ============================== sign-in & roles ============================== */

function googleMode_() { return !!String(GOOGLE_CLIENT_ID || '').trim(); }
function isExtraType_(t) { return t === 'bp' || t === 'fcstlock' || t === 'fcstsnap' || t === 'extras'; }

/** Checks a Google ID token and finds the person in the Users tab. Returns {email, manager, channel, name, perms} or {error, auth}. */
function whoIs_(token) {
  if (!token) return { error: 'Sign in with Google', auth: 'required' };
  var info = tokenInfo_(String(token));
  if (info.error) return info;
  var email = info.email, owner = email === String(OWNER_EMAIL || '').toLowerCase();
  var row = null;
  readUsers_().forEach(function (u) { if (!row && u.email && u.email === email) row = u; });
  if (owner) row = { email: email, role: 'manager', channel: '', name: (row && row.name) || 'Manager', active: true };
  if (!row) return { error: email + ' is not approved for this console yet', auth: 'denied', email: email };
  if (!row.active) return { error: email + ' is switched off in the Access list', auth: 'denied', email: email };
  var u = accessOf_(row);
  if (!u.manager && !PAGES.some(function (p) { return u.perms[p]; })) return { error: email + ' has no pages switched on yet', auth: 'denied', email: email };
  if (u.channel && CHANNELS.indexOf(u.channel) < 0) return { error: email + ' has an unknown channel "' + u.channel + '"', auth: 'denied', email: email };
  return u;
}

/** One person's access from their Users row. */
function accessOf_(row) {
  var role = String(row.role || '').toLowerCase();
  var owner = !!row.email && String(row.email).toLowerCase() === String(OWNER_EMAIL || '').toLowerCase();
  var manager = owner || role === 'manager';
  var perms = {};
  var any = PAGES.some(function (p) { return row.perms && row.perms[p]; });
  PAGES.forEach(function (p) {
    perms[p] = owner ? 'edit' : any ? (row.perms[p] || '') : manager ? 'edit' : ((ROLE_PAGES[role] || {})[p] || '');
  });
  var channel = manager ? '' : String(row.channel || '');
  if (role === 'rep' && !any && !channel) perms = {}; // old rep row without a channel: nothing
  return { email: row.email, name: row.name || '', channel: channel, manager: manager, owner: owner, perms: perms, role: manager ? 'manager' : (role === 'admin' || role === 'rep' || role === 'viewer' ? role : '') };
}
function can_(me, page, lvl) { return me.owner || me.perms[page] === 'edit' || (lvl === 'view' && me.perms[page] === 'view'); }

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
  var label = me.name || (me.manager ? 'Manager' : me.channel ? me.channel + ' rep' : 'User');
  // role is only for older console pages (v6.0/v6.1) that read it
  var role = me.manager ? 'manager' : me.channel ? 'rep' : (PAGES.some(function (p) { return me.perms[p] === 'edit'; }) ? 'admin' : 'viewer');
  return { email: me.email, name: label, channel: me.channel || null, manager: me.manager, owner: !!me.owner, perms: me.perms, role: role };
}

/** null = allowed; otherwise the reason. PIN mode (me === null) keeps the old behaviour: everything allowed. */
function permission_(me, type, body) {
  if (!me || me.owner) return null;
  if (type === 'sales' || type === 'sku' || type === 'users') return me.manager ? null : 'Only the Manager can do this';
  var need = { weekly: ['sales'], pipeline: ['pipeline', 'fcst'], fcstlock: ['fcst'], bp: ['bp'],
    stockplan: ['stock'], stockship: ['stock'], stockcount: ['stock'], stockcountreset: ['stock'], stockcfg: ['stock'], renames: ['pipeline'], stagelog: ['pipeline'], price: ['price'], pricecost: ['profit'] }[type];
  if (type === 'fcstsnap') return null;                                   // saveSnap_ decides: create a missing snapshot, or replace with FCST edit rights
  if (type === 'sales' || type === 'sku' || type === 'users') return 'Only the Manager can do this';
  if (!need) return 'Not allowed';
  if (!need.some(function (p) { return can_(me, p, 'edit'); })) return 'You can view ' + PAGE_HDR[need[0]] + ' but not change it — ask the Manager for edit access';
  if (type === 'fcstlock' && me.channel) return 'Only someone with all channels can reopen a fixed month';
  return null;
}

/** Change_Log: one line per successful save. */
function logChange_(me, type, body, res) {
  try {
    var sh = tab_('Change_Log', ['at', 'email', 'type', 'detail']);
    var d = [];
    if (body.year) d.push(body.year);
    if (body.key) d.push(body.key);
    if (body.rows) d.push(body.rows.length + ' rows');
    if (type === 'fcstlock') d.push(body.reopened ? 'reopened' : 'locked');
    if (res && res.keptOtherChannels) d.push('other channels kept: ' + res.keptOtherChannels);
    sh.appendRow([new Date(), me ? me.email : 'PIN user', type, d.join(' · ')]);
  } catch (x) {}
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
  var out = { config: readConfig_(), pipeline: {}, sales: {}, sku: {}, weekly: readWeekly_(), bp: readExtras_().bp, stock: readStock_(), price: readPrice_() };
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
  var ush = ss_().getSheetByName('Users');
  var hasPrice = !!ush && headers_(ush).indexOf(norm_(PAGE_HDR.price)) >= 0;
  return rows_(ush).map(function (r) {
    var perms = {};
    PAGES.forEach(function (p) {
      var v = String(pick_(r, [PAGE_HDR[p]])).trim().toLowerCase();
      perms[p] = v === 'edit' || v === 'e' ? 'edit' : v === 'view' || v === 'v' ? 'view' : '';
    });
    if (!hasPrice) perms.price = perms.pipeline; // before the first Access save: Price follows Pipeline
    var act = pick_(r, ['active']);
    return { pin: String(pick_(r, ['pin'])).trim(), role: String(pick_(r, ['role'])).trim().toLowerCase(),
      channel: String(pick_(r, ['channel', 'segment'])).trim(), email: String(pick_(r, ['email', 'google', 'gmail'])).trim().toLowerCase(),
      name: String(pick_(r, ['name', 'label'])).trim(), active: act === '' ? true : bool_(act), perms: perms };
  }).filter(function (u) { return u.pin || u.email; });
}
function headers_(sh) { return sh.getRange(1, 1, 1, Math.max(sh.getLastColumn(), 1)).getValues()[0].map(norm_); }
/** The Access list as the console's Access page shows it (manager only). */
function accessList_() {
  var list = readUsers_().filter(function (u) { return u.email; }).map(function (u) {
    var a = accessOf_(u);
    return { email: u.email, name: u.name, channel: a.channel, active: u.active, manager: a.manager, perms: a.perms,
      owner: u.email === String(OWNER_EMAIL || '').toLowerCase() };
  });
  if (OWNER_EMAIL && !list.some(function (u) { return u.owner; })) {
    var all = {}; PAGES.forEach(function (p) { all[p] = 'edit'; });
    list.unshift({ email: OWNER_EMAIL.toLowerCase(), name: 'Manager', channel: '', active: true, manager: true, perms: all, owner: true });
  }
  return list;
}
function pipeHeader_() {
  return ['Customer', 'Segment', 'Stage', 'New']
    .concat(MON.map(function (m) { return 'MX7 ' + m; }))
    .concat(MON.map(function (m) { return 'MX Pro ' + m; }))
    .concat(['Product', 'Next step', 'Expected close', 'Updated']);
}
// a month value from a cell: "2027-03", a date, or text → "yyyy-mm"
function ymOf_(v) {
  if (v instanceof Date) return Utilities.formatDate(v, TZ, 'yyyy-MM');
  var t = String(v || '').trim().replace(/^'/, ''); var m = t.match(/^(\d{4})-(\d{1,2})/);
  return m ? m[1] + '-' + ('0' + m[2]).slice(-2) : '';
}
function readPipeline_(sh) {
  return rows_(sh).map(function (r) {
    return { c: String(pick_(r, ['customer', 'c'])).trim(), ch: String(pick_(r, ['segment', 'channel', 'ch'])).trim(),
      stage: String(pick_(r, ['stage'])).trim(), isNew: bool_(pick_(r, ['new', 'isnew'])),
      m: { mx7: months_(r, ['MX7']), mxpro: months_(r, ['MX Pro', 'MXPro']) },
      prod: String(pick_(r, ['product', 'prod'])).trim(),
      next: String(pick_(r, ['next_step', 'next'])).trim(), close: ymOf_(pick_(r, ['expected_close', 'close'])), upd: ymd_(pick_(r, ['updated', 'upd'])) };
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
  // A week's row is found by year · customer · branch · product · week ending. The segment is not part of the match:
  // the app shows old-segment rows under the customer's current segment, so a delete or update must reach them too.
  // Every copy is handled (duplicates are removed), so a cleared cell can never come back from a second copy.
  var now = new Date(), norm = function (v) { return String(v == null ? '' : v).trim(); };
  var key = function (y, c, b, p, we) { return [norm(y).replace(/\.0$/, ''), norm(c), norm(b), norm(p || 'mx7').toLowerCase(), we].join('|'); };
  var last = sh.getLastRow(), idx = {};
  var cur = last > 1 ? sh.getRange(2, 1, last - 1, 8).getValues() : [];
  cur.forEach(function (r, i) { var k = key(r[0], r[1], r[7], r[3], ymd_(r[4])); (idx[k] = idx[k] || []).push(i); });
  var del = [], add = [], upd = 0, seen = {};
  rows.forEach(function (r) {
    var we = ymd_(r.we), yr = String(r.year || we.slice(0, 4)), b = norm(r.b);
    var k = key(yr, r.c, b, r.product || 'mx7', we), u = Number(r.units) || 0;
    if (seen[k]) return; seen[k] = 1; // same row twice in one request: the first one wins
    var hits = idx[k] || [];
    if (u) {
      if (hits.length) {
        var first = hits[0], row = cur[first];
        if (Number(row[5]) !== u || norm(row[2]) !== norm(r.ch)) { sh.getRange(first + 2, 3, 1, 1).setValue(r.ch); sh.getRange(first + 2, 6, 1, 2).setValues([[u, now]]); upd++; }
        hits.slice(1).forEach(function (i) { del.push(i + 2); });
      } else add.push([yr, r.c, r.ch, r.product || 'mx7', we, u, now, b]);
    } else hits.forEach(function (i) { del.push(i + 2); });
  });
  del.sort(function (a, b) { return b - a; }).filter(function (v, i, a) { return a.indexOf(v) === i; }).forEach(function (rn) { sh.deleteRow(rn); });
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
  if (me && me.channel) {
    // someone limited to one channel only changes deals of that channel: every other row stays exactly as it is in the Sheet
    var others = readPipeline_(tab_('Pipeline_' + yr, pipeHeader_())).filter(function (d) { return d.ch !== me.channel; });
    kept = others.length;
    list = others.concat(list.filter(function (d) { return d.ch === me.channel; }));
  }
  var data = list.map(function (d) {
    var m = d.m || {};
    var prod = ['MX7', 'MX Pro', 'MX7 + MX Pro'].indexOf(d.prod) >= 0 ? d.prod : '';
    return [d.c, d.ch, d.stage || '', d.isNew ? 'TRUE' : ''].concat(m12_(m.mx7)).concat(m12_(m.mxpro))
      .concat([prod, String(d.next || '').slice(0, 300), "'" + String(d.close || '').slice(0, 7), String(d.upd || '').slice(0, 10)]);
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
  // only the Manager or someone with FCST edit on all channels may replace a snapshot; anyone signed in may take the first (automatic) one
  if (me && exists && !(me.manager || (can_(me, 'fcst', 'edit') && !me.channel))) return { ok: true, extras: true, saved: 0, note: 'snapshot already taken' };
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

/** Access page save (manager only): replaces every e-mail row of Users; PIN rows stay as they are. */
function saveUsers_(list) {
  var sh = tab_('Users', USERS_HDR);
  addMissingCols_(sh, USERS_HDR);
  var hdr = headers_(sh), ownerE = String(OWNER_EMAIL || '').toLowerCase();
  var seen = {}, out = [], bad = [];
  list.forEach(function (u) {
    var email = String(u && u.email || '').trim().toLowerCase();
    if (!email) return;
    if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) { bad.push(email); return; }
    if (seen[email]) return; seen[email] = 1;
    var owner = email === ownerE, manager = owner || !!u.manager;
    var ch = manager ? '' : String(u.channel || '').trim();
    if (ch && CHANNELS.indexOf(ch) < 0) { bad.push(email + ' (channel ' + ch + ')'); return; }
    var perms = {};
    PAGES.forEach(function (p) { var v = String((u.perms || {})[p] || '').toLowerCase(); perms[p] = owner ? 'edit' : (v === 'edit' || v === 'view' ? v : ''); });
    out.push({ email: email, name: String(u.name || '').trim(), channel: ch, active: owner ? true : u.active !== false, role: manager ? 'manager' : 'user', perms: perms });
  });
  if (bad.length) return { ok: false, error: 'Check these e-mails: ' + bad.join(', ') };
  if (ownerE && !seen[ownerE]) { var all = {}; PAGES.forEach(function (p) { all[p] = 'edit'; }); out.unshift({ email: ownerE, name: 'Manager', channel: '', active: true, role: 'manager', perms: all }); }
  // keep PIN-only rows (no e-mail) exactly as they are
  var keep = sh.getLastRow() > 1 ? sh.getRange(2, 1, sh.getLastRow() - 1, hdr.length).getValues().filter(function (r) {
    var ei = hdr.indexOf('email'); return r.join('') !== '' && !(ei >= 0 && String(r[ei]).trim());
  }) : [];
  var rows = out.map(function (u) {
    return hdr.map(function (k) {
      if (k === 'email') return u.email; if (k === 'name') return u.name; if (k === 'channel') return u.channel;
      if (k === 'active') return u.active; if (k === 'role') return u.role; if (k === 'pin') return '';
      for (var i = 0; i < PAGES.length; i++) if (k === norm_(PAGE_HDR[PAGES[i]])) return u.perms[PAGES[i]];
      return '';
    });
  });
  var all2 = rows.concat(keep);
  if (sh.getLastRow() > 1) sh.getRange(2, 1, sh.getLastRow() - 1, sh.getLastColumn()).clearContent();
  if (all2.length) sh.getRange(2, 1, all2.length, hdr.length).setValues(all2);
  return { ok: true, saved: out.length, access: accessList_() };
}

/* ============================== Stock ============================== */
var STOCK_SKU_HDR = ['sku', 'product', 'hq_name', 'active'];
var STOCK_PLAN_HDR = ['sku', 'kind', 'week', 'qty', 'saved_at', 'by'];
var STOCK_SHIP_HDR = ['key', 'ref', 'eta', 'status', 'saved_at', 'by'];
var STOCK_COUNT_HDR = ['date', 'location', 'sku', 'counted', 'calculated', 'by', 'saved_at'];
var STOCK_DEFAULT_SKU = [{ sku: 'EQ7 4m', product: 'eq7', hq: 'EQ7 4M', active: true }, { sku: 'EQ7 7m', product: 'eq7', hq: 'EQ7 7M', active: true },
  { sku: 'MX7 Socket', product: 'mx7', hq: 'Socket', active: true }, { sku: 'MX7 5m', product: 'mx7', hq: 'Cable 5m', active: true },
  { sku: 'MX7 7.5m', product: 'mx7', hq: 'Cable 7.5m', active: true }, { sku: 'EQ Pro 7kW', product: 'eqpro', hq: 'EQ Pro 7kW', active: true },
  { sku: 'EQ Pro 22kW', product: 'eqpro', hq: 'EQ Pro 22kW', active: true }, { sku: 'MX Pro 22kW', product: 'mxpro', hq: 'MX Pro', active: true }];
function wkKey_(v) { var s = String(v || '').trim().toUpperCase().replace(/\s/g, ''); var m = s.match(/^(\d{4})-?W(\d{1,2})$/); return m ? m[1] + '-W' + ('0' + Number(m[2])).slice(-2) : ''; }

function readStock_() {
  var ss = ss_();
  var sku = rows_(ss.getSheetByName('Stock_SKU')).map(function (r) {
    var a = pick_(r, ['active']);
    return { sku: String(pick_(r, ['sku'])).trim(), product: String(pick_(r, ['product']) || 'mx7').trim().toLowerCase(),
      hq: String(pick_(r, ['hq_name', 'hq'])).trim(), active: a === '' ? true : bool_(a) };
  }).filter(function (x) { return x.sku; });
  var plan = rows_(ss.getSheetByName('Stock_Plan')).map(function (r) {
    return { sku: String(pick_(r, ['sku'])).trim(), kind: String(pick_(r, ['kind'])).trim().toLowerCase(), week: wkKey_(pick_(r, ['week'])), qty: Number(pick_(r, ['qty'])) || 0 };
  }).filter(function (x) { return x.sku && x.week && x.qty && ['prod', 'air', 'sea'].indexOf(x.kind) >= 0; });
  var ship = rows_(ss.getSheetByName('Stock_Shipments')).map(function (r) {
    return { key: String(pick_(r, ['key'])).trim(), ref: String(pick_(r, ['ref'])).trim(), eta: ymd_(pick_(r, ['eta'])), status: String(pick_(r, ['status']) || 'Confirmed').trim() };
  }).filter(function (x) { return x.key; });
  var counts = rows_(ss.getSheetByName('Stock_Counts')).map(function (r) {
    return { date: ymd_(pick_(r, ['date'])), loc: String(pick_(r, ['location', 'loc'])).trim().toUpperCase(), sku: String(pick_(r, ['sku'])).trim(),
      count: Number(pick_(r, ['counted', 'count'])) || 0, calc: Number(pick_(r, ['calculated', 'calc'])) || 0, by: String(pick_(r, ['by'])) };
  }).filter(function (x) { return x.date && x.sku && (x.loc === 'GB' || x.loc === 'KR'); });
  var c = readConfig_();
  var cfg = { sea: Number(c.stock_lt_sea) || 9, air: c.stock_lt_air === undefined || c.stock_lt_air === '' ? 1 : Number(c.stock_lt_air) || 0,
    port: c.stock_lt_port === undefined || c.stock_lt_port === '' ? 1 : Number(c.stock_lt_port) || 0, safety: Number(c.stock_safety) || 10 };
  return { sku: sku.length ? sku : STOCK_DEFAULT_SKU, plan: plan, ship: ship, counts: counts, cfg: cfg };
}

/** Upsert plan cells by sku + kind + week; qty 0 removes the cell. */
function saveStockPlan_(rows, me) {
  var sh = tab_('Stock_Plan', STOCK_PLAN_HDR);
  var last = sh.getLastRow(), idx = {}, cur = last > 1 ? sh.getRange(2, 1, last - 1, 6).getValues() : [];
  cur.forEach(function (r, i) { idx[[String(r[0]).trim(), String(r[1]).trim().toLowerCase(), wkKey_(r[2])].join('|')] = i; });
  var now = new Date(), by = me ? me.email : 'PIN user', del = [], add = [], upd = 0, bad = 0;
  rows.forEach(function (r) {
    var k = [String(r.sku || '').trim(), String(r.kind || '').toLowerCase(), wkKey_(r.week)];
    if (!k[0] || !k[2] || ['prod', 'air', 'sea'].indexOf(k[1]) < 0) { bad++; return; }
    var key = k.join('|'), q = Math.max(0, Math.round(Number(r.qty) || 0));
    if (idx[key] === -1) return;
    if (idx[key] !== undefined) {
      if (q) { sh.getRange(idx[key] + 2, 4, 1, 3).setValues([[q, now, by]]); upd++; } else del.push(idx[key] + 2);
    } else if (q) { add.push([k[0], k[1], k[2], q, now, by]); idx[key] = -1; }
  });
  del.sort(function (a, b) { return b - a; }).forEach(function (rn) { sh.deleteRow(rn); });
  if (add.length) { var st = sh.getLastRow() + 1; sh.getRange(st, 3, add.length, 1).setNumberFormat('@'); sh.getRange(st, 1, add.length, 6).setValues(add); }
  return { ok: true, added: add.length, updated: upd, deleted: del.length, skipped: bad };
}

/** Booking for one shipment (mode | ETD week): vessel / flight, ETA at the UK port, status. status "Planned" removes the booking. */
function saveStockShip_(b, me) {
  var key = String(b.key || '').trim(), m = key.match(/^(Sea|Air)\|(\d{4}-W\d{2})$/);
  if (!m) return { ok: false, error: 'bad shipment key' };
  var st = String(b.status || 'Confirmed'); if (['Planned', 'Confirmed', 'Delivered'].indexOf(st) < 0) return { ok: false, error: 'bad status' };
  var sh = tab_('Stock_Shipments', STOCK_SHIP_HDR), last = sh.getLastRow(), row = 0;
  if (last > 1) { var ks = sh.getRange(2, 1, last - 1, 1).getDisplayValues(); for (var i = 0; i < ks.length; i++) if (ks[i][0] === key) { row = i + 2; break; } }
  if (st === 'Planned') { if (row) sh.deleteRow(row); return { ok: true, removed: !!row }; }
  var eta = ymd_(b.eta); if (!/^\d{4}-\d{2}-\d{2}$/.test(eta)) return { ok: false, error: 'ETA date missing' };
  if (!row) row = sh.getLastRow() + 1;
  sh.getRange(row, 3).setNumberFormat('@');
  sh.getRange(row, 1, 1, 6).setValues([[key, String(b.ref || ''), eta, st, new Date(), me ? me.email : 'PIN user']]);
  return { ok: true };
}

function saveStockCount_(b, me) {
  var date = ymd_(b.date), loc = String(b.loc || '').toUpperCase();
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || (loc !== 'GB' && loc !== 'KR')) return { ok: false, error: 'bad date or location' };
  var rows = (b.rows || []).filter(function (r) { return r && r.sku && r.count !== '' && r.count !== null && !isNaN(Number(r.count)); });
  if (!rows.length) return { ok: false, error: 'no counts' };
  var sh = tab_('Stock_Counts', STOCK_COUNT_HDR), st = sh.getLastRow() + 1, now = new Date(), by = me ? me.email : 'PIN user';
  sh.getRange(st, 1, rows.length, 1).setNumberFormat('@');
  sh.getRange(st, 1, rows.length, 7).setValues(rows.map(function (r) { return [date, loc, String(r.sku), Number(r.count), Number(r.calc) || 0, by, now]; }));
  return { ok: true, saved: rows.length };
}

function resetStockCounts_(rows, me) {
  var by = me ? me.email : 'PIN user', now = new Date();
  var data = rows.filter(function (r) { return r && r.sku && (r.loc === 'GB' || r.loc === 'KR') && /^\d{4}-\d{2}-\d{2}$/.test(ymd_(r.date)) && !isNaN(Number(r.count)); })
    .map(function (r) { return [ymd_(r.date), r.loc, String(r.sku), Number(r.count), Number(r.calc) || 0, r.by || by, now]; });
  var sh = tab_('Stock_Counts', STOCK_COUNT_HDR);
  if (data.length) sh.getRange(2, 1, data.length, 1).setNumberFormat('@');
  replaceTab_('Stock_Counts', STOCK_COUNT_HDR, data);
  return { ok: true, saved: data.length };
}

function saveRenames_(map) {
  var clean = {};
  Object.keys(map).forEach(function (k) { var v = String(map[k] || '').trim(); if (k.indexOf('||') > 0 && v) clean[k] = v; });
  var sh = tab_('Config', ['key', 'value']), last = sh.getLastRow();
  var keys = last > 1 ? sh.getRange(2, 1, last - 1, 1).getDisplayValues().map(function (r) { return r[0]; }) : [];
  var i = keys.indexOf('deal_renames'), json = JSON.stringify(clean);
  if (i >= 0) { sh.getRange(i + 2, 2).setNumberFormat('@').setValue(json); } else { sh.appendRow(['deal_renames', json]); sh.getRange(sh.getLastRow(), 2).setNumberFormat('@'); }
  return { ok: true, saved: Object.keys(clean).length };
}

function saveStageLog_(list) {
  var clean = (Array.isArray(list) ? list : []).filter(function (x) { return x && x.c && x.d; }).slice(-600).map(function (x) {
    var o = { d: String(x.d).slice(0, 10), c: String(x.c), ch: String(x.ch || ''), from: String(x.from || ''), to: String(x.to || ''), u: x.u || {} };
    if (x.type === 'fcst') { o.type = 'fcst'; o.y = String(x.y || ''); o.o = Number(x.o) || 0; o.n = Number(x.n) || 0; }
    if (x.type === 'act') { o.type = 'act'; o.text = String(x.text || '').slice(0, 300); o.by = String(x.by || '').slice(0, 80); o.u = {}; }
    return o;
  });
  var json = JSON.stringify(clean);
  while (json.length > 48000 && clean.length) { clean.shift(); json = JSON.stringify(clean); } // one Sheet cell holds 50,000 characters
  var sh = tab_('Config', ['key', 'value']), last = sh.getLastRow();
  var keys = last > 1 ? sh.getRange(2, 1, last - 1, 1).getDisplayValues().map(function (r) { return r[0]; }) : [];
  var i = keys.indexOf('stage_log');
  if (i >= 0) { sh.getRange(i + 2, 2).setNumberFormat('@').setValue(json); } else { sh.appendRow(['stage_log', json]); sh.getRange(sh.getLastRow(), 2).setNumberFormat('@'); }
  return { ok: true, saved: clean.length };
}

function saveStockCfg_(b, me) {
  var cfg = b.cfg || {}, sh = tab_('Config', ['key', 'value']);
  var set = { stock_lt_sea: cfg.sea, stock_lt_air: cfg.air, stock_lt_port: cfg.port, stock_safety: cfg.safety };
  var last = sh.getLastRow(), keys = last > 1 ? sh.getRange(2, 1, last - 1, 1).getDisplayValues().map(function (r) { return r[0]; }) : [];
  Object.keys(set).forEach(function (k) {
    var v = Number(set[k]); if (set[k] === undefined || isNaN(v) || v < 0 || v > 52) return;
    var i = keys.indexOf(k);
    if (i >= 0) sh.getRange(i + 2, 2).setValue(v); else { sh.appendRow([k, v]); keys.push(k); }
  });
  if (Array.isArray(b.skus)) {
    var list = b.skus.filter(function (x) { return x && String(x.sku || '').trim(); }).map(function (x) {
      return [String(x.sku).trim(), (['mx7', 'eq7', 'mxpro', 'eqpro'].indexOf(String(x.product || '').toLowerCase()) >= 0 ? String(x.product).toLowerCase() : 'mx7'), String(x.hq || '').trim(), x.active !== false]; });
    if (!list.length) return { ok: false, error: 'at least one SKU is needed' };
    replaceTab_('Stock_SKU', STOCK_SKU_HDR, list);
  }
  return { ok: true, stock: readStock_() };
}

/** Run once from the editor (select "importStockWk49" → Run).
 *  Weekly Sales Report WK49 2026 · Stock Summary · "Total Stock" row (FP + HD + Amazon) → GB stock count on 2026-12-06. */
function importStockWk49() {
  var DATE = '2026-12-06';
  var TOTAL = { 'EQ7 4m': 34, 'EQ7 7m': 53, 'MX7 Socket': 217, 'MX7 5m': 334, 'MX7 7.5m': 317, 'EQ Pro 7kW': 14, 'EQ Pro 22kW': 25 };
  // 1. SKU list: add any missing SKU (existing rows are kept as they are)
  var sk = tab_('Stock_SKU', STOCK_SKU_HDR);
  var have = rows_(sk).map(function (r) { return String(pick_(r, ['sku'])).trim().toLowerCase(); });
  var addSku = STOCK_DEFAULT_SKU.filter(function (x) { return have.indexOf(x.sku.toLowerCase()) < 0; })
    .map(function (x) { return [x.sku, x.product, x.hq, true]; });
  if (addSku.length) sk.getRange(sk.getLastRow() + 1, 1, addSku.length, 4).setValues(addSku);
  // 2. counts: the report replaces any GB count of these SKUs on that date (so running it twice changes nothing)
  var sc = tab_('Stock_Counts', STOCK_COUNT_HDR), n = sc.getLastRow(), removed = 0;
  if (n > 1) {
    var v = sc.getRange(2, 1, n - 1, 3).getDisplayValues();
    for (var i = v.length - 1; i >= 0; i--) if (String(v[i][0]).slice(0, 10) === DATE && String(v[i][1]).toUpperCase() === 'GB' && TOTAL[String(v[i][2]).trim()] !== undefined) { sc.deleteRow(i + 2); removed++; }
  }
  var rows = Object.keys(TOTAL).map(function (k) { return { sku: k, count: TOTAL[k], calc: 0 }; });
  var res = saveStockCount_({ date: DATE, loc: 'GB', rows: rows }, { email: 'WK49 report import' });
  Logger.log('SKUs added: ' + addSku.length + ' · GB counts written: ' + (res.saved || 0) + (removed ? ' (replaced ' + removed + ')' : '') + ' (total ' +
    Object.keys(TOTAL).reduce(function (a, k) { return a + TOTAL[k]; }, 0) + ' units)');
}


/* ============================== Price · Profit center ============================== */
var PRICE_HDR = ['id', 'deal', 'segment', 'sku', 'kind', 'date', 'hw_price', 'rebate_pct', 'rebate_amount', 'rebate_note',
  'installation', 'installer', 'install_price', 'installer_cost', 'valid_to', 'terms', 'link', 'note', 'by', 'saved_at'];
var COST_PARTS = ['mc', 'production', 'ocean', 'inland', 'delivery', 'cs', 'jumptech', 'other'];
var COST_HDR = ['sku', 'landed_cost'].concat(COST_PARTS).concat(['note', 'by', 'saved_at']);
var PRICE_KINDS = ['Proposal', 'Final proposal', 'Awarded', 'Contract', 'Live'];

function readPrice_() {
  var ss = ss_();
  var rows = rows_(ss.getSheetByName('Price_History')).map(function (r) {
    var n = function (k) { var v = pick_(r, [k]); return v === '' ? null : Number(v); };
    return { id: String(pick_(r, ['id'])).trim(), c: String(pick_(r, ['deal', 'customer'])).trim(), ch: String(pick_(r, ['segment'])).trim(),
      sku: String(pick_(r, ['sku'])).trim(), kind: String(pick_(r, ['kind']) || 'Proposal').trim(), date: ymd_(pick_(r, ['date'])),
      hw: n('hw_price'), rebPct: n('rebate_pct'), rebAmt: n('rebate_amount'), rebNote: String(pick_(r, ['rebate_note'])),
      inst: bool_(pick_(r, ['installation'])), installer: String(pick_(r, ['installer'])), instPrice: n('install_price'), instCost: n('installer_cost'),
      validTo: ymd_(pick_(r, ['valid_to'])), terms: String(pick_(r, ['terms'])), link: String(pick_(r, ['link'])), note: String(pick_(r, ['note'])),
      by: String(pick_(r, ['by'])), at: pick_(r, ['saved_at']) instanceof Date ? pick_(r, ['saved_at']).toISOString() : String(pick_(r, ['saved_at'])) };
  }).filter(function (x) { return x.c && x.sku; });
  var cost = rows_(ss.getSheetByName('Price_Cost')).map(function (r) {
    var parts = {}, any = false;
    COST_PARTS.forEach(function (k) { var v = pick_(r, [k]); if (v !== '' && !isNaN(Number(v))) { parts[k] = Number(v); any = true; } });
    return { sku: String(pick_(r, ['sku'])).trim(), cost: Number(pick_(r, ['landed_cost', 'cost'])) || 0, parts: any ? parts : null, note: String(pick_(r, ['note'])) };
  }).filter(function (x) { return x.sku && (x.cost || x.parts); });
  return { rows: rows, cost: cost };
}

function savePrice_(rows, me) {
  var by = me ? me.email : 'PIN user', now = new Date();
  var list = rows.filter(function (r) { return r && r.c && r.ch && r.sku && PRICE_KINDS.indexOf(r.kind) >= 0; });
  var kept = 0;
  if (me && me.channel) {
    var others = readPrice_().rows.filter(function (r) { return r.ch !== me.channel; });
    kept = others.length;
    list = others.concat(list.filter(function (r) { return r.ch === me.channel; }));
  }
  var num = function (v) { return v === null || v === undefined || v === '' || isNaN(Number(v)) ? '' : Number(v); };
  var data = list.map(function (r) {
    return [String(r.id || Utilities.getUuid().slice(0, 8)), r.c, r.ch, r.sku, r.kind, ymd_(r.date), num(r.hw), num(r.rebPct), num(r.rebAmt), String(r.rebNote || ''),
      r.inst ? 'TRUE' : '', String(r.installer || ''), num(r.instPrice), num(r.instCost), ymd_(r.validTo), String(r.terms || ''), String(r.link || ''),
      String(r.note || ''), String(r.by || by), r.at || now];
  });
  var sh = tab_('Price_History', PRICE_HDR);
  if (data.length) { sh.getRange(2, 6, data.length, 1).setNumberFormat('@'); sh.getRange(2, 15, data.length, 1).setNumberFormat('@'); }
  replaceTab_('Price_History', PRICE_HDR, data);
  return { ok: true, saved: data.length, keptOtherChannels: kept };
}

function savePriceCost_(rows, me) {
  var by = me ? me.email : 'PIN user', now = new Date();
  var num = function (v) { return v === null || v === undefined || v === '' || isNaN(Number(v)) ? '' : Number(v); };
  var data = rows.filter(function (r) { return r && r.sku && (Number(r.cost) > 0 || r.parts); })
    .map(function (r) { var p = r.parts || {};
      return [String(r.sku), num(r.cost)].concat(COST_PARTS.map(function (k) { return num(p[k]); })).concat([String(r.note || ''), by, now]); });
  replaceTab_('Price_Cost', COST_HDR, data);
  return { ok: true, saved: data.length };
}
