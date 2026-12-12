/* FloraPlot crew app: storage, offline outbox and sync. No DOM in here, so it
   can be tested in Node with fake-indexeddb.

   Everything the crew does goes into one ordered outbox in IndexedDB first:
     photo   -> POST /api/v1/photos               (creates the observation on its first photo)
     details -> POST /api/v1/observations/{id}/details      (growth stage, patch outline, notes)
     screen  -> POST /api/v1/observations/{id}/crew-screen  (crew confirms or corrects the species)
   Sync sends them oldest first and stops at the first network error, so a
   screen never reaches the server before its photo. Every item carries its
   own uuid, so a retry after a dropped connection is never applied twice. */

export const DB_NAME = 'floraplot-crew';
const DB_VERSION = 1;
const RETRYABLE = new Set([408, 425, 429, 500, 502, 503, 504]);

let _idb = (typeof indexedDB !== 'undefined') ? indexedDB : null;
let _fetch = (...a) => fetch(...a);
export function _inject({ idb, fetchFn } = {}) { if (idb) _idb = idb; if (fetchFn) _fetch = fetchFn; _dbp = null; }

/* ------------------------------------------------------------ small helpers */

export function uuid() {
  if (globalThis.crypto && crypto.randomUUID) return crypto.randomUUID();
  const b = new Uint8Array(16); crypto.getRandomValues(b);
  b[6] = (b[6] & 0x0f) | 0x40; b[8] = (b[8] & 0x3f) | 0x80;
  const h = [...b].map(x => x.toString(16).padStart(2, '0')).join('');
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-${h.slice(12, 16)}-${h.slice(16, 20)}-${h.slice(20)}`;
}

/* Same rule as the server: uppercase, A-Z 0-9 _ - only, max 64. */
export function sanitizeSiteId(raw) {
  const s = String(raw ?? '').trim().toUpperCase().replace(/[^A-Z0-9_-]+/g, '_').replace(/^_+|_+$/g, '');
  return (s || 'UNASSIGNED').slice(0, 64);
}

let _seq = 0;
function nextSeq() { _seq = Math.max(_seq + 1, Date.now() * 1000); return _seq; }

/* ------------------------------------------------------------ IndexedDB */

let _dbp = null;
function db() {
  if (_dbp) return _dbp;
  _dbp = new Promise((resolve, reject) => {
    const req = _idb.open(DB_NAME, DB_VERSION);
    req.onupgradeneeded = () => {
      const d = req.result;
      const q = d.createObjectStore('queue', { keyPath: 'id' });
      q.createIndex('seq', 'seq');
      d.createObjectStore('obs', { keyPath: 'obs_uuid' });
      d.createObjectStore('kv', { keyPath: 'k' });
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
  return _dbp;
}
function tx(store, mode, fn) {
  return db().then(d => new Promise((resolve, reject) => {
    const t = d.transaction(store, mode); let out;
    Promise.resolve(fn(t.objectStore(store))).then(v => { out = v; });
    t.oncomplete = () => resolve(out); t.onerror = () => reject(t.error); t.onabort = () => reject(t.error);
  }));
}
const req2p = r => new Promise((res, rej) => { r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error); });
export const kvGet = k => tx('kv', 'readonly', s => req2p(s.get(k))).then(r => r ? r.v : undefined);
export const kvSet = (k, v) => tx('kv', 'readwrite', s => { s.put({ k, v }); });
const put = (store, v) => tx(store, 'readwrite', s => { s.put(v); });
const getOne = (store, k) => tx(store, 'readonly', s => req2p(s.get(k)));
const getAll = store => tx(store, 'readonly', s => req2p(s.getAll()));
const del = (store, k) => tx(store, 'readwrite', s => { s.delete(k); });

/* ------------------------------------------------------------ enrolment */

/* Phones are enrolled once from a link the office sends: https://…/app/#enrol=TOKEN */
export async function enrolFromHash(hash) {
  const m = /enrol=([A-Za-z0-9_\-]{20,200})/.exec(hash || '');
  if (!m) return false;
  await kvSet('token', m[1]);
  await kvSet('needsEnrol', false);
  return true;
}
export async function setToken(t) { await kvSet('token', String(t || '').trim()); await kvSet('needsEnrol', false); }
export const getToken = () => kvGet('token');

async function api(path, opts = {}) {
  const token = await getToken();
  const headers = { ...(opts.headers || {}) };
  if (token) headers.Authorization = 'Bearer ' + token;
  return _fetch(path, { ...opts, headers });
}

export async function whoAmI() {
  const r = await api('/api/v1/me');
  if (r.status === 401) { await kvSet('needsEnrol', true); return null; }
  if (!r.ok) throw new Error('server ' + r.status);
  const me = await r.json(); await kvSet('me', me); return me;
}

/* ------------------------------------------------------------ catalog + readiness cache */

export async function refreshCatalog() {
  const r = await api('/api/v1/catalog');
  if (!r.ok) return kvGet('catalog');
  const c = await r.json();
  const old = await kvGet('catalog');
  if (!old || old.catalog_version !== c.catalog_version) await kvSet('catalog', c);
  return c;
}
export const cachedCatalog = () => kvGet('catalog');

export async function refreshReadiness() {
  const r = await api('/api/v1/readiness');
  if (!r.ok) return kvGet('readiness');
  const d = await r.json(); await kvSet('readiness', d); return d;
}

/* ------------------------------------------------------------ queueing */

async function enqueue(kind, obs_uuid, payload, blob = null) {
  const item = { id: uuid(), seq: nextSeq(), kind, obs_uuid, payload, blob, state: 'queued', attempts: 0,
                 last_error: '', created_at: new Date().toISOString() };
  await put('queue', item);
  return item;
}

/* One photo of a plant (or the overview shot of a clean site).
   fix may be null (no GPS under heavy canopy): the photo is still kept. */
export async function queuePhoto({ obs, imageBlob, thumb = null, fix = null, angleIndex = 1, orientation = {} }) {
  const meta = {
    obs_uuid: obs.obs_uuid, photo_uuid: uuid(), record_type: obs.record_type || 'OBSERVATION',
    site_id: sanitizeSiteId(obs.site_id), captured_at: new Date().toISOString(), angle_index: angleIndex,
    phenology: obs.phenology || 'unknown', patch_class: obs.patch_class || 'unknown', notes: obs.notes || '',
    crew_species_latin: obs.crew_species_latin || null, crew_proposed_name: obs.crew_proposed_name || null,
    lon: fix ? fix.lon : null, lat: fix ? fix.lat : null,
    accuracy_m: fix ? fix.accuracy_m : null, elevation_m: fix ? fix.elevation_m : null,
    heading_deg: orientation.heading ?? null, tilt_deg: orientation.tilt ?? null,
    positioning_source: 'PHONE_GPS',
  };
  const local = (await getOne('obs', obs.obs_uuid)) || {
    obs_uuid: obs.obs_uuid, site_id: meta.site_id, record_type: meta.record_type,
    created_at: meta.captured_at, photo_count: 0, thumb: null, server: null, crew_choice: null };
  local.photo_count += 1;
  if (!local.thumb && thumb) local.thumb = thumb;
  await put('obs', local);
  return enqueue('photo', obs.obs_uuid, meta, imageBlob);
}

export async function queueDetails(obs_uuid, fields) {
  return enqueue('details', obs_uuid, { ...fields, op_uuid: uuid() });
}

/* species_latin is a catalog Latin name or 'UNKNOWN' (with an optional proposed name). */
export async function queueScreen(obs_uuid, { species_latin, proposed_name = '', flag_for_sr = false, comment = '' }) {
  const local = await getOne('obs', obs_uuid);
  if (local) { local.crew_choice = { species_latin, proposed_name, flag_for_sr, at: new Date().toISOString() }; await put('obs', local); }
  return enqueue('screen', obs_uuid, { species_latin, proposed_name, flag_for_sr, comment, op_uuid: uuid() });
}

/* ------------------------------------------------------------ sync */

let _syncing = null;
export function sync(opts) { if (!_syncing) _syncing = _sync(opts).finally(() => { _syncing = null; }); return _syncing; }

async function _sync({ pull = true } = {}) {
  const out = { sent: 0, failed: 0, stoppedBy: null, online: true };
  if (!(await getToken())) { out.stoppedBy = 'not-enrolled'; return out; }
  const items = (await getAll('queue')).filter(i => i.state !== 'done' && i.state !== 'failed')
    .sort((a, b) => a.seq - b.seq);
  for (const item of items) {
    let r;
    try {
      item.state = 'sending'; item.attempts += 1; await put('queue', item);
      r = await send(item);
    } catch (e) {
      item.state = 'retry'; item.last_error = 'No connection'; await put('queue', item);
      out.online = false; out.stoppedBy = 'offline'; break;
    }
    if (r.ok) {
      item.state = 'done'; item.done_at = new Date().toISOString();
      item.blob = null;                    // free the phone's storage as soon as the server has it
      try { item.response = await r.json(); } catch (_) {}
      await put('queue', item); out.sent += 1;
      continue;
    }
    if (r.status === 401) {
      item.state = 'retry'; item.last_error = 'This phone needs to be enrolled again';
      await put('queue', item); await kvSet('needsEnrol', true); out.stoppedBy = 'not-enrolled'; break;
    }
    let detail = ''; try { detail = (await r.json()).detail || ''; } catch (_) {}
    if (RETRYABLE.has(r.status)) {
      item.state = 'retry'; item.last_error = `Server busy (${r.status})`; await put('queue', item);
      out.stoppedBy = 'server'; break;
    }
    // 400/403/404/413: retrying won't help. Keep it visible in the outbox so nothing vanishes silently.
    item.state = 'failed'; item.last_error = detail || `Rejected (${r.status})`; await put('queue', item);
    out.failed += 1;
  }
  if (pull && out.online && out.stoppedBy !== 'not-enrolled') {
    try { await pullMine(); await refreshCatalog(); await refreshReadiness(); } catch (_) { out.online = false; }
  }
  await cleanup();
  return out;
}

function send(item) {
  if (item.kind === 'photo') {
    const fd = new FormData();
    fd.append('metadata', JSON.stringify(item.payload));
    fd.append('image', item.blob, `${item.payload.photo_uuid}.jpg`);
    return api('/api/v1/photos', { method: 'POST', body: fd });
  }
  const path = item.kind === 'screen' ? 'crew-screen' : 'details';
  return api(`/api/v1/observations/${item.obs_uuid}/${path}`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(item.payload) });
}

/* Bring back AI suggestions and review results for my observations. */
export async function pullMine() {
  const since = await kvGet('lastPull');
  const started = new Date(Date.now() - 60000).toISOString().slice(0, 19);
  const r = await api('/api/v1/my/observations' + (since ? '?since=' + encodeURIComponent(since) : ''));
  if (!r.ok) throw new Error('pull ' + r.status);
  const { observations } = await r.json();
  for (const s of observations) {
    const local = (await getOne('obs', s.obs_uuid)) || {
      obs_uuid: s.obs_uuid, site_id: s.site_id, record_type: s.record_type, created_at: s.captured_at,
      photo_count: s.photo_count, thumb: null, crew_choice: null };
    local.server = s;
    await put('obs', local);
  }
  await kvSet('lastPull', started);
  return observations.length;
}

/* Done items older than 3 days and observations older than 45 days are dropped from the phone. */
async function cleanup() {
  const now = Date.now();
  for (const i of await getAll('queue')) {
    if (i.state === 'done' && now - Date.parse(i.done_at || i.created_at) > 3 * 864e5) await del('queue', i.id);
  }
  for (const o of await getAll('obs')) {
    if (now - Date.parse(o.created_at) > 45 * 864e5) await del('obs', o.obs_uuid);
  }
}

export async function retryFailed(id) {
  const i = await getOne('queue', id); if (!i) return;
  i.state = 'queued'; i.last_error = ''; await put('queue', i);
}
export async function discardFailed(id) {
  const i = await getOne('queue', id); if (i && i.state === 'failed') await del('queue', id);
}

export async function outboxSummary() {
  const items = await getAll('queue');
  const c = { waiting: 0, sending: 0, retry: 0, failed: 0, done: 0 };
  for (const i of items) {
    if (i.state === 'queued') c.waiting++; else if (i.state === 'sending') c.sending++;
    else if (i.state === 'retry') c.retry++; else if (i.state === 'failed') c.failed++; else c.done++;
  }
  c.unsent = c.waiting + c.sending + c.retry;
  return { counts: c, items: items.sort((a, b) => b.seq - a.seq).map(({ blob, ...rest }) => ({ ...rest, hasPhoto: !!blob })) };
}

/* Observations the AI has tagged that this crew member hasn't confirmed yet. */
export async function toConfirm() {
  return (await getAll('obs')).filter(o => o.record_type !== 'CLEAN_SITE' && !o.crew_choice && o.server &&
    o.server.ai_status === 'DONE' && !o.server.crew_screened && !o.server.sr_reviewed)
    .sort((a, b) => Date.parse(b.created_at) - Date.parse(a.created_at));
}
export const myObservations = () => getAll('obs').then(a => a.sort((x, y) => Date.parse(y.created_at) - Date.parse(x.created_at)));

export async function recentSites() { return (await kvGet('recentSites')) || []; }
export async function rememberSite(site) {
  const s = sanitizeSiteId(site); const list = (await recentSites()).filter(x => x !== s);
  list.unshift(s); await kvSet('recentSites', list.slice(0, 12)); return s;
}

/* ------------------------------------------------------------ multi-angle capture */

/* Target: 4 different views of the same plant (close-up, side, habit, patch).
   Every photo is kept; the bar only fills for shots that are a real new view
   (camera turned 15°+, tilted 12°+, or moved 0.35 m+). */
export class MultiAngleSession {
  constructor(target = 4) { this.target = target; this.reset(); }
  reset() { this.obs_uuid = uuid(); this.shots = 0; this.distinct = 0; this.last = null; }
  get progress() { return Math.min(100, Math.round(100 * this.distinct / this.target)); }
  get complete() { return this.distinct >= this.target; }
  static different(a, b) {
    if (!a || !b) return true;
    const dh = (a.heading != null && b.heading != null) ? Math.abs(((b.heading - a.heading + 540) % 360) - 180) : null;
    const dt = (a.tilt != null && b.tilt != null) ? Math.abs(b.tilt - a.tilt) : null;
    let moved = null;
    if (a.lat != null && b.lat != null) {
      const dy = (b.lat - a.lat) * 111320, dx = (b.lon - a.lon) * 111320 * Math.cos(b.lat * Math.PI / 180);
      moved = Math.hypot(dx, dy);
    }
    if (dh == null && dt == null && moved == null) return true;   // no sensors: trust the crew
    return (dh ?? 0) >= 15 || (dt ?? 0) >= 12 || (moved ?? 0) >= 0.35;
  }
  record(view) {
    this.shots += 1;
    const isNew = MultiAngleSession.different(this.last, view);
    if (isNew) this.distinct += 1;
    this.last = view;
    return { angleIndex: this.shots, counted: isNew, progress: this.progress, complete: this.complete,
             points: isNew ? 5 : 0 };
  }
}

/* ------------------------------------------------------------ patch outline (walk the edge) */

export class PatchWalk {
  constructor() { this.corners = []; }
  add(fix) {
    if (!fix || fix.lon == null) return false;
    if (this.corners.length >= 200) return false;
    this.corners.push([+fix.lon.toFixed(7), +fix.lat.toFixed(7)]);
    return true;
  }
  undo() { this.corners.pop(); }
  get valid() { return this.corners.length >= 3; }
  /* rough on-phone area for feedback; the server computes the real one in UTM */
  get areaM2() {
    if (!this.valid) return 0;
    const lat0 = this.corners[0][1] * Math.PI / 180;
    const pts = this.corners.map(([lo, la]) => [lo * 111320 * Math.cos(lat0), la * 110540]);
    let a = 0;
    for (let i = 0; i < pts.length; i++) { const [x1, y1] = pts[i], [x2, y2] = pts[(i + 1) % pts.length]; a += x1 * y2 - x2 * y1; }
    return Math.abs(a / 2);
  }
}

/* ------------------------------------------------------------ compass (same approach as GroundPlot) */

export function headingFromOrientation(e, screenAngle = 0) {
  if (typeof e.webkitCompassHeading === 'number' && isFinite(e.webkitCompassHeading)) return (e.webkitCompassHeading + 360) % 360;
  if (e.absolute === true && typeof e.alpha === 'number' && isFinite(e.alpha)) return ((360 - e.alpha + screenAngle) % 360 + 360) % 360;
  return null;
}
