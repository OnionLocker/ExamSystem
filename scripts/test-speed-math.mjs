import assert from 'node:assert/strict';
import Database from 'better-sqlite3';
import { mkdtempSync, writeFileSync, rmSync, mkdirSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import express from 'express';
import { createSpeedPaper, SPEED_TYPES, gradeSpeedAnswer, answerText } from '../server/speedMath.js';
import { createSpeedStore } from '../server/speedMathStore.js';
import { speedReviewPrompt, speedMarkdownForBrowser } from '../src/speedMath/review.js';
import { extractReview } from '../src/hermes/hermesProtocol.js';
import { buildQuizPrompt } from '../src/hermes/quizPrompt.js';
import { quizToolReceipt, quizExecutionStatus } from '../src/hermes/hermesExecution.js';

// Check each formula independently against its displayed numbers, across all generator branches.
for (const focus of Object.keys(SPEED_TYPES)) for (let seed = 0; seed < 60; seed++) {
  const paper = createSpeedPaper({ seed: `regression-${seed}`, focus, count: 24 });
  assert.equal(new Set(paper.questions.map(q => q.prompt)).size, 24);
  assert.deepEqual(paper, createSpeedPaper({ seed: `regression-${seed}`, focus, count: 24 }));
  for (const q of paper.questions) {
    assert(gradeSpeedAnswer(q, answerText(q)), q.prompt);
    assert(!gradeSpeedAnswer(q, ''), q.prompt);
    const [a, b, c, d] = q.prompt.match(/\d+(?:\.\d+)?/g).map(Number);
    let expected;
    if (q.type === 'ratio') expected = a / b * (q.unit === '%' ? 100 : 1);
    if (q.type === 'percent') expected = q.prompt.includes('×') ? a * b / 100 : a + b + c;
    if (q.type === 'base') expected = a / (1 + b / 100);
    if (q.type === 'units') expected = a / b * (q.unit === '元/人' ? 10000 : 1);
    if (q.type === 'compound') expected = q.prompt.includes('之差') ? a / (1 + c / 100) - b / (1 + d / 100)
      : q.prompt.includes('多少倍') ? (a / b) / (c / d) : a / c * ((b - d) / 100) / (1 + b / 100);
    if (q.type === 'threshold') assert.equal(q.relation, a / b * 100 > c ? '超过' : '不超过');
    else assert(Math.abs(expected - q.n / q.d) < Math.max(1, expected) * 1e-12, q.prompt);
  }
}
assert.throws(() => createSpeedPaper({ seed: 'x', count: 3 }), /题量/);
assert.throws(() => createSpeedPaper({ seed: 'x', focus: 'made-up' }), /类型/);
const tie = { n: 1005, d: 1000, places: 2, unit: '' };
assert.equal(answerText(tie), '1.01');
assert(gradeSpeedAnswer(tie, '1.010'));
for (const wrong of ['1.005', '1.01%', '1e0', 'NaN', 'Infinity', '1.01abc']) assert(!gradeSpeedAnswer(tie, wrong));
const estimate = { n: 751, d: 10, places: 1, unit: '%', tolerance: 0.5 };
assert(gradeSpeedAnswer(estimate, '75.6%'));
assert(!gradeSpeedAnswer(estimate, '75.6001%'));

const dir = mkdtempSync(path.join(tmpdir(), 'speed-math-test-'));
const db = new Database(':memory:');
const reviewDir = path.join(dir, 'reviews');
const store = createSpeedStore(db, { dataDir: path.join(dir, 'ink'), reviewDir });
try {
  let s = store.create({ seed: 'store-case', count: 8 });
  const raw = createSpeedPaper({ seed: 'store-case', count: 8 });
  assert(s.questions.every(q => !('answer' in q) && !('n' in q) && !('method' in q)));
  assert.throws(() => store.report(s.id), /先交卷/);
  assert.throws(() => store.create({ parent_id: s.id }), /先完成/);
  const draft = structuredClone(s.draft);
  for (const q of raw.questions) draft.answers[q.id] = answerText(q);
  draft.strokes.q1 = [{ k: 'pen', c: '#253c59', pts: [[0.1, 0.1, 0.3], [0.5, 0.3, 0.5]] }];
  draft.notes.q1 = '想确认估算精度'; draft.group_elapsed = { 0: 25000, 1: 32000 };
  assert.throws(() => store.save(s.id, { revision: 9, draft }), /其他页面/);
  const invalid = structuredClone(draft); invalid.strokes.q1[0].pts[0][2] = 99;
  assert.throws(() => store.save(s.id, { revision: 0, draft: invalid }), /坐标/);
  s = store.save(s.id, { revision: 0, draft }, { checkGroup: 0 });
  assert.equal(s.draft.strokes.q1[0].surface, 'q1', 'saved ink must stay on its own paper after reload');
  assert(s.questions.slice(0, 4).every(q => q.correct));
  assert(s.questions.slice(4).every(q => !('answer' in q)));
  const attemptedChange = structuredClone(s.draft); attemptedChange.answers.q1 = 'changed';
  s = store.save(s.id, { revision: s.revision, draft: attemptedChange });
  assert.equal(s.draft.answers.q1, draft.answers.q1, 'checked groups must remain frozen');
  const oldRevision = s.revision;
  s = store.save(s.id, { revision: s.revision, draft: s.draft }, { submit: true });
  assert.equal(s.correct, 8); assert.equal(s.elapsed_ms, 57000);
  assert.equal(store.save(s.id, { revision: oldRevision }, { submit: true }).revision, s.revision, 'submit retries are idempotent');
  assert.throws(() => store.save(s.id, { revision: s.revision, draft }), /已交卷/);
  assert.throws(() => store.saveImages(s.id, { q1: 'data:image/jpeg;base64,AAAA' }), /JPEG/);
  assert.throws(() => store.saveImages(s.id, { '../escape': 'anything' }), /不合法/);
  const report = store.report(s.id);
  assert.match(readFileSync(report.report_path, 'utf8'), /想确认估算精度/);
  assert.match(report.markdown, /无逐题计时/);
  mkdirSync(reviewDir, { recursive: true });
  const comment = path.join(reviewDir, `${s.id}-comment.md`);
  writeFileSync(comment, '逐题点评与下次动作：用锚点补差。');
  assert.throws(() => store.seal(s.id, report.report_path), /点评正文/);
  s = store.seal(s.id, comment);
  assert(s.profile_reviewed_at); assert.match(store.comment(s.id), /锚点/);
  assert.throws(() => store.saveImages(s.id, {}), /未复盘/);
  let validation = store.create({ parent_id: s.id, seed: 'validation', focus: 'base', count: 4 });
  assert.equal(validation.parent_id, s.id);
  assert(!validation.questions.some(q => raw.questions.some(old => q.prompt === old.prompt)));
  validation = store.save(validation.id, { revision: validation.revision, draft: validation.draft }, { submit: true });
  const validationComment = path.join(reviewDir, `${validation.id}-comment.md`);
  writeFileSync(validationComment, '本次空题，未满足首次复盘要求。');
  validation = store.seal(validation.id, validationComment, 'needs_work');
  assert.equal(validation.validation_result, 'needs_work');
  assert.equal(store.list().length, 2);

  const prompt = speedReviewPrompt(s, '/test');
  assert.match(speedMarkdownForBrowser(`![草稿](/test/${s.id}-q1.jpg)`, s.id, 'test+/'), /images\/q1\?token=test%2B%2F/);
  const hydrated = extractReview(`${prompt}\n[USER_MESSAGE]\n请重点看除法\n[/USER_MESSAGE]`);
  assert.equal(hydrated.review.kind, 'speedMath'); assert.equal(hydrated.content, '请重点看除法');
  assert.match(prompt, /learner_snapshot/); assert.match(prompt, /seal/);
  assert.match(buildQuizPrompt({ text: '给我出12题资料分析速算', projectRoot: '/test' }).quizNudge, /speed-math\.mjs create/);
  assert.equal(buildQuizPrompt({ text: '只讨论速算，不要出题', projectRoot: '/test' }).quizNudge, '');
  const receipt = quizToolReceipt({ name: 'terminal', args: { command: `node /test/scripts/speed-math.mjs create '{}'` }, result: { output: JSON.stringify(s), exit_code: 0 } });
  assert.equal(receipt.phase, 'done'); assert.match(quizExecutionStatus([receipt], []).text, /速算练习已生成 8 题/);

  // Exercise the actual HTTP router with a separate, temporary database.
  process.env.EXAM_DB = path.join(dir, 'api.db');
  process.env.EXAM_SPEED_MATH_DIR = path.join(dir, 'api-ink');
  process.env.EXAM_SPEED_REVIEW_DIR = path.join(dir, 'api-reviews');
  const { default: router } = await import('../server/routes/speedMath.js');
  const app = express(); app.use(express.json()); app.use('/api/speed-math', router);
  const server = app.listen(0, '127.0.0.1');
  await new Promise(resolve => server.once('listening', resolve));
  const url = `http://127.0.0.1:${server.address().port}/api/speed-math`;
  try {
    const created = await fetch(`${url}/sessions`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ focus: 'ratio', count: 4 }) });
    assert.equal(created.status, 201);
    const run = await created.json();
    assert.equal(run.questions.length, 4); assert(!('answer' in run.questions[0]));
    const bad = await fetch(`${url}/sessions/${run.id}/check-group`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{}' });
    assert.equal(bad.status, 400);
    const missing = await fetch(`${url}/sessions/nonexistent`); assert.equal(missing.status, 404);
    const submitted = await fetch(`${url}/sessions/${run.id}/submit`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ revision: 0, draft: run.draft }) });
    assert.equal(submitted.status, 200); assert.equal((await submitted.json()).correct, 0);
    const apiReport = await fetch(`${url}/sessions/${run.id}/report`); assert.equal(apiReport.status, 200); assert.match((await apiReport.json()).markdown, /未作答/);
  } finally { await new Promise(resolve => server.close(resolve)); }
  console.log('speed math: 10,080 generated questions, grading boundaries, persistence, locking, reports, validation, Hermes and HTTP API passed');
} finally { db.close(); rmSync(dir, { recursive: true, force: true }); }
