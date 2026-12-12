/* Crew app outbox tests (Node 22+: node --test tests/). Uses fake-indexeddb and a fake server. */
import { test, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { IDBFactory } from 'fake-indexeddb';
import * as core from '../app/core.js';

let server;
function fakeServer() {
  const s = { online: true, calls: [], photos: new Set(), obs: new Set(), status: null, fail: null };
  s.fetch = async (path, opts = {}) => {
    if (!s.online) throw new TypeError('Failed to fetch');
    const method = opts.method || 'GET';
    s.calls.push(`${method} ${path.split('?')[0]}`);
    const auth = (opts.headers || {}).Authorization;
    const json = (code, body) => ({ ok: code < 300, status: code, json: async () => body });
    if (auth !== 'Bearer ' + 'T'.repeat(43)) return json(401, { detail: 'nope' });
    if (s.status) return json(s.status, { detail: 'busy' });
    if (path === '/api/v1/me') return json(200, { user: 'tech1', role: 'crew' });
    if (path === '/api/v1/catalog') return json(200, { catalog_version: 'v1', species: [{ latin: 'Cirsium arvense', common: 'Canada Thistle' }] });
    if (path === '/api/v1/readiness') return json(200, { species: [] });
    if (path.startsWith('/api/v1/my/observations')) return json(200, { observations: [...s.obs].map(id => ({
      obs_uuid: id, site_id: 'SITE', record_type: 'OBSERVATION', ai_status: 'DONE', crew_screened: 0, sr_reviewed: 0,
      ai_top3: [{ latin: 'Cirsium arvense', common: 'Canada Thistle', status: 'Noxious' }] })) });
    if (path === '/api/v1/photos') {
      const meta = JSON.parse(opts.body.get('metadata'));
      if (s.fail === meta.photo_uuid) return json(400, { detail: "that file isn't a readable photo" });
      const first = !s.photos.has(meta.photo_uuid);
      s.photos.add(meta.photo_uuid); s.obs.add(meta.obs_uuid);
      return json(201, { status: first ? 'created' : 'already_synced' });
    }
    const m = /\/api\/v1\/observations\/([^/]+)\/(crew-screen|details)/.exec(path);
    if (m) return s.obs.has(m[1]) ? json(200, { status: 'ok' }) : json(404, { detail: 'observation not found' });
    return json(404, {});
  };
  return s;
}

beforeEach(async () => {
  server = fakeServer();
  core._inject({ idb: new IDBFactory(), fetchFn: (...a) => server.fetch(...a) });
  await core.setToken('T'.repeat(43));
});

const blob = () => new Blob([new Uint8Array([0xff, 0xd8, 1, 2, 3])], { type: 'image/jpeg' });
const fix = { lat: 55.17, lon: -118.79, accuracy_m: 4 };

test('site ids are cleaned the same way as on the server', () => {
  assert.equal(core.sanitizeSiteId(' 25-00143 pad a '), '25-00143_PAD_A');
  assert.equal(core.sanitizeSiteId('..\\..\\x'), 'X');
  assert.equal(core.sanitizeSiteId(''), 'UNASSIGNED');
});

test('enrol link stores the token; bad links are ignored', async () => {
  assert.equal(await core.enrolFromHash('#enrol=short'), false);
  assert.equal(await core.enrolFromHash('#enrol=' + 'A'.repeat(43)), true);
  assert.equal(await core.getToken(), 'A'.repeat(43));
});

test('photos queue offline, keep order, and send once online', async () => {
  const obs = { obs_uuid: core.uuid(), site_id: 'site 1' };
  server.online = false;
  await core.queuePhoto({ obs, imageBlob: blob(), fix });
  await core.queuePhoto({ obs, imageBlob: blob(), fix, angleIndex: 2 });
  await core.queueScreen(obs.obs_uuid, { species_latin: 'Cirsium arvense' });
  let r = await core.sync();
  assert.equal(r.stoppedBy, 'offline');
  let sum = await core.outboxSummary();
  assert.equal(sum.counts.unsent, 3);
  server.online = true;
  r = await core.sync();
  assert.equal(r.sent, 3);
  const posts = server.calls.filter(c => c.startsWith('POST'));
  assert.deepEqual(posts, ['POST /api/v1/photos', 'POST /api/v1/photos', `POST /api/v1/observations/${obs.obs_uuid}/crew-screen`]);
  sum = await core.outboxSummary();
  assert.equal(sum.counts.done, 3);
  assert.ok(sum.items.every(i => !i.hasPhoto), 'photo blobs are freed after a successful send');
});

test('photo without GPS is still queued', async () => {
  await core.queuePhoto({ obs: { obs_uuid: core.uuid(), site_id: 'S' }, imageBlob: blob(), fix: null });
  const { items } = await core.outboxSummary();
  assert.equal(items[0].payload.lat, null);
  assert.equal((await core.sync()).sent, 1);
});

test('server busy stops the run and keeps items for retry; rejected items stay visible', async () => {
  const obs = { obs_uuid: core.uuid(), site_id: 'S' };
  const bad = await core.queuePhoto({ obs, imageBlob: blob(), fix });
  server.fail = bad.payload.photo_uuid;
  await core.queuePhoto({ obs: { obs_uuid: core.uuid(), site_id: 'S' }, imageBlob: blob(), fix });
  let r = await core.sync();
  assert.equal(r.failed, 1); assert.equal(r.sent, 1);
  let { items } = await core.outboxSummary();
  const failed = items.find(i => i.state === 'failed');
  assert.match(failed.last_error, /readable photo/);
  server.status = 503;
  await core.queueDetails(obs.obs_uuid, { notes: 'x' });
  r = await core.sync();
  assert.equal(r.stoppedBy, 'server');
  ({ items } = await core.outboxSummary());
  assert.equal(items.find(i => i.kind === 'details').state, 'retry');
});

test('a revoked token stops sync and asks for enrolment', async () => {
  await core.queuePhoto({ obs: { obs_uuid: core.uuid(), site_id: 'S' }, imageBlob: blob(), fix });
  await core.setToken('X'.repeat(43));
  const r = await core.sync();
  assert.equal(r.stoppedBy, 'not-enrolled');
  assert.equal(await core.kvGet('needsEnrol'), true);
  const { counts } = await core.outboxSummary();
  assert.equal(counts.unsent, 1, 'nothing is lost');
});

test('AI suggestions come back for confirmation; answered ones drop off', async () => {
  const obs = { obs_uuid: core.uuid(), site_id: 'S' };
  await core.queuePhoto({ obs, imageBlob: blob(), fix });
  await core.sync();
  let todo = await core.toConfirm();
  assert.equal(todo.length, 1);
  assert.equal(todo[0].server.ai_top3[0].latin, 'Cirsium arvense');
  await core.queueScreen(obs.obs_uuid, { species_latin: 'Cirsium arvense' });
  todo = await core.toConfirm();
  assert.equal(todo.length, 0);
  assert.equal((await core.cachedCatalog()).catalog_version, 'v1');
});

test('multi-angle bar only fills for genuinely new views', () => {
  const s = new core.MultiAngleSession(4);
  assert.equal(s.record({ heading: 10, tilt: 0, lat: 55, lon: -118 }).counted, true);
  assert.equal(s.record({ heading: 12, tilt: 2, lat: 55, lon: -118 }).counted, false);   // same spot
  assert.equal(s.record({ heading: 40, tilt: 2, lat: 55, lon: -118 }).counted, true);    // turned 28°
  assert.equal(s.record({ heading: 40, tilt: 30, lat: 55, lon: -118 }).counted, true);   // tilted
  const last = s.record({ heading: 40, tilt: 30, lat: 55.00001, lon: -118 });              // moved ~1.1 m
  assert.equal(last.counted, true); assert.equal(last.complete, true); assert.equal(last.angleIndex, 5);
  const noSensors = new core.MultiAngleSession(2);
  noSensors.record({}); assert.equal(noSensors.record({}).counted, true);
});

test('patch walk needs three corners and estimates area', () => {
  const p = new core.PatchWalk();
  p.add({ lat: 55.17, lon: -118.79 }); p.add({ lat: 55.17, lon: -118.7899 });
  assert.equal(p.valid, false);
  p.add({ lat: 55.1701, lon: -118.7899 }); p.add({ lat: 55.1701, lon: -118.79 });
  assert.equal(p.valid, true);
  assert.ok(p.areaM2 > 60 && p.areaM2 < 80, `area ${p.areaM2}`);
  assert.equal(p.add(null), false);
});

test('compass heading matches GroundPlot handling', () => {
  assert.equal(core.headingFromOrientation({ webkitCompassHeading: 90 }), 90);
  assert.equal(core.headingFromOrientation({ absolute: true, alpha: 90 }), 270);
  assert.equal(core.headingFromOrientation({ absolute: false, alpha: 90 }), null);
});
