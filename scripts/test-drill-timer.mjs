import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import express from 'express';
import { archiveRun, finalize, fmt, historyPoints, loadHistory, MODULES, normalizeRun, segmentsOf } from '../src/drillTimer/history.js';
import { cloudGet, cloudSet, flushCloudPending, hydrateCloudStorage, refreshCloudStorage } from '../src/cloudStorage.js';

class Storage {
  data = new Map();
  get length() { return this.data.size; }
  key(i) { return [...this.data.keys()][i] ?? null; }
  getItem(key) { return this.data.get(key) ?? null; }
  setItem(key, value) { this.data.set(key, String(value)); }
  removeItem(key) { this.data.delete(key); }
}

const full = {
  id: 'first-run', startAt: 1800000000000, totalMs: 120 * 60000,
  seq: MODULES.map((m) => m.id), marks: [10, 35, 45, 75, 100].map((m) => 1800000000000 + m * 60000),
  endAt: 1800000000000 + 100 * 60000, reason: 'done',
};
const stopped = { ...full, id: 'stopped', startAt: full.startAt + 86400000, marks: [], endAt: full.startAt + 86400000 + 15 * 60000, reason: 'stopped' };
stopped.marks = [stopped.startAt + 10 * 60000];
const timeout = finalize({ ...stopped, id: 'timeout', endAt: null, reason: null }, stopped.startAt + 150 * 60000);
const partial = { ...full, id: 'partial', seq: ['ziliao'], marks: [full.endAt], endAt: full.endAt };

for (const run of [full, stopped, timeout, partial]) {
  assert(normalizeRun(run));
  assert.equal(segmentsOf(run, run.endAt).reduce((sum, s) => sum + s.ms, 0), run.endAt - run.startAt);
}
assert.equal(timeout.reason, 'timeout');
assert.equal(timeout.endAt, timeout.startAt + timeout.totalMs);
assert.deepEqual(segmentsOf(stopped, stopped.endAt).map((s) => s.status), ['done', 'cut', 'pending', 'pending', 'pending']);
assert.equal(historyPoints([full, stopped, partial], 'full', 0).length, 2);
assert.equal(historyPoints([full, stopped, partial], 'total', 0).length, 3);
assert.equal(historyPoints([stopped], 'zhengzhi', 0)[0].complete, true);
assert.equal(historyPoints([stopped], 'yanyu', 0)[0].complete, false);
assert.equal(historyPoints([stopped], 'ziliao', 0).length, 0, 'unstarted modules must not become zero-duration points');
assert.equal(historyPoints([full, stopped], 'full', 1)[0].run.id, 'stopped');
assert.equal(fmt(3661000), '1:01:01');
assert.equal(fmt(0), '00:00');
for (const invalid of [
  null, { ...full, totalMs: 0 }, { ...full, totalMs: Infinity },
  { ...full, seq: ['toString'] }, { ...full, seq: ['ziliao', 'ziliao'] },
  { ...full, marks: [full.startAt - 1] }, { ...full, marks: [full.endAt, full.startAt] },
  { ...full, marks: [NaN] }, { ...full, endAt: full.startAt }, { ...full, reason: 'unknown' },
  { ...full, endAt: null }, { ...timeout, endAt: timeout.endAt - 1 },
]) assert.equal(normalizeRun(invalid), null);

const dir = mkdtempSync(join(tmpdir(), 'drill-timer-test-'));
process.env.EXAM_DB = join(dir, 'exam.db');
const { default: db } = await import('../server/db.js');
const { default: kvRouter } = await import('../server/routes/kv.js');
const app = express();
app.use(express.json());
app.use('/api/kv', kvRouter);
const server = app.listen(0, '127.0.0.1');
await new Promise((resolve) => server.once('listening', resolve));
const base = `http://127.0.0.1:${server.address().port}`;
const nativeFetch = globalThis.fetch;
const firstDevice = new Storage();
const secondDevice = new Storage();
globalThis.localStorage = firstDevice;
globalThis.window = new EventTarget();
firstDevice.setItem('exam_token', 'test-token');
secondDevice.setItem('exam_token', 'test-token');
let failWrites = false;
let holdGet;
let holdPut;
globalThis.fetch = async (url, options = {}) => {
  if (failWrites && options.method && options.method !== 'GET') throw new Error('offline');
  if (options.method === 'PUT' && holdPut) {
    const hold = holdPut;
    holdPut = null;
    await hold();
  }
  const response = await nativeFetch(new URL(url, base), options);
  if ((!options.method || options.method === 'GET') && holdGet) {
    const hold = holdGet;
    holdGet = null;
    await hold();
  }
  return response;
};

try {
  const queue = [{ id: 'queue-1', name: '资料分析', color: '#7c3aed' }];
  db.prepare('INSERT INTO user_kv(k, v) VALUES (?, ?)').run('exam_calendar_events', JSON.stringify({ server: 'keep' }));
  firstDevice.setItem('module_queue_v1', JSON.stringify(queue));
  cloudSet('exam_calendar_events', {});
  assert.equal(await hydrateCloudStorage(), 'migrated');
  assert.deepEqual(cloudGet('exam_calendar_events'), { server: 'keep' }, 'boot must not push stale legacy component state before hydration');
  assert.deepEqual(JSON.parse(db.prepare('SELECT v FROM user_kv WHERE k = ?').get('module_queue_v1').v), queue, 'migrate queue even when server already has other keys');

  assert(archiveRun(full));
  assert(!archiveRun(full), 'reload/StrictMode must not duplicate history');
  assert(!archiveRun({ ...full, endAt: null }));
  await flushCloudPending();
  assert.equal(loadHistory().length, 1);

  globalThis.localStorage = secondDevice;
  await hydrateCloudStorage();
  assert.deepEqual(cloudGet('module_queue_v1'), queue);
  assert.equal(loadHistory().length, 1);
  assert(archiveRun(stopped));
  await flushCloudPending();
  globalThis.localStorage = firstDevice;
  assert(archiveRun(partial));
  await flushCloudPending();
  await refreshCloudStorage(['drill_timer_history_v1:']);
  assert.equal(loadHistory().length, 3, 'independent device archives must not overwrite one another');

  failWrites = true;
  cloudSet('module_queue_v1', []);
  assert.equal(await flushCloudPending(), false);
  assert.equal(await refreshCloudStorage(['module_queue_v1']), 'offline');
  assert.deepEqual(cloudGet('module_queue_v1'), [], 'failed push followed by successful GET must keep offline edits');
  failWrites = false;
  await refreshCloudStorage(['module_queue_v1']);
  globalThis.localStorage = secondDevice;
  await refreshCloudStorage(['module_queue_v1']);
  assert.deepEqual(cloudGet('module_queue_v1'), [], 'clearing a queue must synchronize as an empty array');

  let releaseGet;
  let gotSnapshot;
  const snapshotReady = new Promise((resolve) => { gotSnapshot = resolve; });
  const gate = new Promise((resolve) => { releaseGet = resolve; });
  holdGet = () => { gotSnapshot(); return gate; };
  const refresh = refreshCloudStorage(['module_queue_v1']);
  await snapshotReady;
  cloudSet('module_queue_v1', queue);
  releaseGet();
  await refresh;
  assert.deepEqual(cloudGet('module_queue_v1'), queue, 'late GET must not overwrite a local edit made while loading');

  let releasePut;
  let startedPut;
  const putReady = new Promise((resolve) => { startedPut = resolve; });
  const putGate = new Promise((resolve) => { releasePut = resolve; });
  holdPut = () => { startedPut(); return putGate; };
  cloudSet('module_queue_v1', [...queue, { ...queue[0], id: 'queue-2' }]);
  const firstPush = flushCloudPending();
  await putReady;
  cloudSet('module_queue_v1', queue);
  const secondPush = flushCloudPending();
  releasePut();
  await Promise.all([firstPush, secondPush]);
  assert.deepEqual(JSON.parse(db.prepare('SELECT v FROM user_kv WHERE k = ?').get('module_queue_v1').v), queue, 'slow older writes must not finish after newer writes');

  cloudSet('exam_calendar_events', null);
  await flushCloudPending();
  assert.equal(db.prepare('SELECT v FROM user_kv WHERE k = ?').get('exam_calendar_events').v, 'null', 'an explicit null is a saved reset, not a deleted key');

  globalThis.localStorage = firstDevice;
  firstDevice.setItem('drill_timer_history_v1:corrupt', 'broken-json');
  assert.equal(loadHistory().length, 3);
  console.log('PASS: timer accounting, completion filters, idempotent archives, SQLite persistence, device sync, migration, offline retry and request races.');
} finally {
  failWrites = false;
  await flushCloudPending();
  globalThis.fetch = nativeFetch;
  await new Promise((resolve) => server.close(resolve));
  db.close();
  rmSync(dir, { recursive: true, force: true });
}
