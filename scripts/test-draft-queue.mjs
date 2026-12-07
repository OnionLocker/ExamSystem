import assert from 'node:assert/strict';
import { bindPointerPause, createDraftQueue } from '../src/aiPractice/draftQueue.js';

const originals = Object.fromEntries(['setTimeout', 'clearTimeout', 'requestIdleCallback', 'cancelIdleCallback']
  .map(name => [name, globalThis[name]]));
const timers = new Map();
const idle = new Map();
let id = 0;
globalThis.setTimeout = callback => { timers.set(++id, callback); return id; };
globalThis.clearTimeout = key => timers.delete(key);
globalThis.requestIdleCallback = callback => { idle.set(++id, callback); return id; };
globalThis.cancelIdleCallback = key => idle.delete(key);
const tick = () => new Promise(resolve => setImmediate(resolve));
const next = callbacks => {
  const entry = callbacks.entries().next().value;
  assert.ok(entry, 'expected scheduled work');
  callbacks.delete(entry[0]);
  entry[1]();
};
const start = () => { next(timers); next(idle); };
const deferred = () => {
  let resolve;
  const promise = new Promise(done => { resolve = done; });
  return { promise, resolve };
};

try {
  const saved = [];
  const queue = createDraftQueue(async job => saved.push([job.qid, job.version]));
  queue.enqueue({ qid: 1, version: 1 });
  queue.enqueue({ qid: 1, version: 2 });
  assert.deepEqual(saved, [], '切题时不能同步开始截图');
  next(timers);
  assert.deepEqual(saved, [], '应等浏览器空闲');
  queue.pause(true);
  assert.equal(idle.size, 0, '落笔应取消还未开始的截图');
  queue.pause(false);
  start();
  await tick();
  assert.deepEqual(saved, [[1, 2]], '同题待保存版本合并，停笔后自动保存');
  await queue.flush();
  assert.deepEqual(saved, [[1, 2]], '交卷不重复上传已保存的草稿');
  queue.dispose();

  const gate = deferred();
  const versions = [];
  let active = 0;
  const ordered = createDraftQueue(async job => {
    assert.equal(++active, 1, '截图和上传必须串行');
    versions.push([job.qid, job.version]);
    if (job.version === 1) await gate.promise;
    active--;
  });
  ordered.enqueue({ qid: 1, version: 1 });
  start();
  ordered.enqueue({ qid: 1, version: 2 });
  ordered.enqueue({ qid: 2, version: 3 });
  const progress = [];
  const draining = ordered.flush((done, total) => progress.push([done, total]));
  let finished = false;
  draining.then(() => { finished = true; });
  await tick();
  assert.equal(finished, false, '交卷必须等待正在上传的草稿');
  gate.resolve();
  await draining;
  assert.deepEqual(versions, [[1, 1], [1, 2], [2, 3]], '旧上传完成后不能删掉同题的新版本');
  assert.deepEqual(progress.at(-1), [2, 2]);
  ordered.dispose();

  let failing = true;
  let failures = 0;
  const retry = createDraftQueue(async () => { if (failing) throw new Error('网络中断'); }, () => failures++);
  retry.enqueue({ qid: 3 });
  start();
  await tick();
  assert.equal(failures, 1, '后台失败应通知页面');
  assert.equal(timers.size, 0, '失败任务不应立即无限重试');
  await assert.rejects(retry.flush(), /1 道题.*网络中断/, '失败草稿不能静默丢弃后交卷');
  failing = false;
  await retry.flush();
  retry.dispose();

  const cancelled = createDraftQueue(async () => assert.fail('已退出的场次不应继续上传'));
  cancelled.enqueue({ qid: 4 });
  cancelled.dispose();
  assert.equal(timers.size, 0);
  assert.equal(idle.size, 0);

  delete globalThis.requestIdleCallback;
  const fallback = [];
  const safari = createDraftQueue(async job => fallback.push(job.qid));
  safari.enqueue({ qid: 5 });
  next(timers);
  await tick();
  assert.deepEqual(fallback, [5], 'Safari 无 requestIdleCallback 时也应后台保存');
  safari.dispose();

  // iPadOS Safari 吞掉 pointerup 时，touchend 归零和僵尸超时看门狗都应自动恢复后台上传。
  const makeTarget = () => {
    const map = new Map();
    return {
      addEventListener(type, fn) { map.set(type, [...(map.get(type) || []), fn]); },
      removeEventListener(type, fn) { map.set(type, (map.get(type) || []).filter(item => item !== fn)); },
      emit(type, event = {}) { for (const fn of map.get(type) || []) fn(event); },
      count() { return [...map.values()].reduce((sum, list) => sum + list.length, 0); },
    };
  };
  const doc = makeTarget();
  const win = makeTarget();
  const uploaded = [];
  const guarded = createDraftQueue(async job => uploaded.push(job.qid));
  const unbind = bindPointerPause(guarded, { doc, win, staleMs: 2500 });

  // 场景 1：手掌触点 99 丢了 pointerup，但物理 touchend 归零，应立刻恢复上传
  doc.emit('pointerdown', { pointerId: 99, pointerType: 'touch' });
  guarded.enqueue({ qid: 10 });
  assert.equal(timers.size, 1, '暂停期间只有看门狗定时器，不调度截图');
  doc.emit('touchend', { touches: [] });
  assert.equal(timers.size, 1, 'touchend 归零后应立刻调度后台上传');
  next(timers);
  await tick();
  assert.deepEqual(uploaded, [10], '丢失 pointerup 后 touchend 归零应恢复静默上传');

  // 场景 2：连 touchend 也没收到时，看门狗超时后自动释放僵尸触点并继续后台上传
  doc.emit('pointerdown', { pointerId: 100, pointerType: 'pen' });
  guarded.enqueue({ qid: 11 });
  doc.emit('pointermove', { pointerId: 100, pointerType: 'pen', buttons: 1 });
  assert.equal(timers.size, 1, '持续书写期间只保留最新看门狗');
  next(timers); // 看门狗触发，释放僵尸触点并重新 schedule 后台上传
  assert.equal(timers.size, 1, '看门狗释放后应立即调度积压草稿');
  next(timers); // 执行后台上传
  await tick();
  assert.deepEqual(uploaded, [10, 11], '看门狗自愈后应继续逐题静默上传');

  unbind();
  guarded.dispose();
  assert.equal(doc.count(), 0);
  assert.equal(win.count(), 0);
  assert.equal(timers.size, 0);

  console.log('Draft queue: deferred saves, pen pause, pointer leak recovery, latest versions, serial uploads, submit drain, retry, disposal, and Safari fallback passed.');
} finally {
  for (const [name, value] of Object.entries(originals)) {
    if (value === undefined) delete globalThis[name];
    else globalThis[name] = value;
  }
}
