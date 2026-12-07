// Local regressions only: temporary learner data, no live model calls or publishing.
import { spawn } from 'node:child_process';
import { existsSync, mkdtempSync, readdirSync, rmSync } from 'node:fs';
import { availableParallelism, tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('../', import.meta.url));
const separate = new Set(['test-hermes-staging.mjs', 'test-web-publish.mjs']);

const collectTests = () => {
  const dirs = [
    { rel: 'scripts', re: /^test[-_].*\.(mjs|py)$/ },
    { rel: join('hermes-skills', 'quiz-pipeline', 'scripts'), re: /^test_.*\.py$/ },
  ];
  const list = [];
  for (const { rel, re } of dirs) {
    const abs = join(root, rel);
    if (!existsSync(abs)) continue;
    for (const name of readdirSync(abs).filter((n) => re.test(n) && !separate.has(n)).sort()) {
      list.push({ label: rel === 'scripts' ? name : `${rel}/${name}`, file: join(abs, name) });
    }
  }
  return list;
};

const runOne = ({ label, file }) => new Promise((resolve) => {
  const temp = mkdtempSync(join(tmpdir(), 'examsystem-test-'));
  const cmd = file.endsWith('.py') ? 'python3' : process.execPath;
  const proc = spawn(cmd, [file], {
    cwd: root,
    env: {
      ...process.env,
      EXAM_DB: join(temp, 'exam.db'),
      EXAM_KNOWLEDGE_DB: join(temp, 'knowledge.db'),
      EXAM_DRAFT_DIR: join(temp, 'drafts'),
      EXAM_PRACTICE_REVIEW_DIR: join(temp, 'reviews'),
      POLICY_LIVE_REVIEW: '0',
    },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  let out = '';
  let err = '';
  let timedOut = false;
  proc.stdout.on('data', (chunk) => { out += chunk.toString('utf8'); });
  proc.stderr.on('data', (chunk) => { err += chunk.toString('utf8'); });
  const timer = setTimeout(() => {
    timedOut = true;
    try { proc.kill('SIGKILL'); } catch { /* ignore */ }
  }, 120000);
  const cleanup = () => {
    clearTimeout(timer);
    rmSync(temp, { recursive: true, force: true });
  };
  proc.on('error', (error) => {
    cleanup();
    resolve({ label, ok: false, detail: String(error) });
  });
  proc.on('close', (code) => {
    cleanup();
    const ok = !timedOut && code === 0;
    const detail = timedOut ? `TIMEOUT (>120s)\n${out}${err}` : `${out}${err}`;
    resolve({ label, ok, detail });
  });
});

const tests = collectTests();
const concurrency = Math.max(1, Math.min(Number(process.env.TEST_JOBS) || 6, availableParallelism?.() || 6));
const results = new Array(tests.length);
let cursor = 0;

const worker = async () => {
  while (cursor < tests.length) {
    const idx = cursor++;
    results[idx] = await runOne(tests[idx]);
  }
};

const started = Date.now();
await Promise.all(Array.from({ length: Math.min(concurrency, tests.length) }, worker));

let passed = 0;
for (const r of results) {
  if (r.ok) {
    passed++;
    console.log(`PASS ${r.label}`);
  } else {
    process.exitCode = 1;
    console.error(`FAIL ${r.label}\n${r.detail}`);
  }
}
const sec = ((Date.now() - started) / 1000).toFixed(1);
console.log(`${passed}/${tests.length} local test scripts passed in ${sec}s (jobs=${concurrency}).`);
