import assert from 'node:assert/strict';
import { mkdtemp, writeFile, readFile, readdir, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import express from 'express';
import { hermesRouter } from '../server/routes/hermesChat.js';
import { authMiddleware } from '../server/auth.js';

const root = await mkdtemp(path.join(tmpdir(), 'hermes-transcribe-test-'));
const originalPath = process.env.PATH;
const originalTmp = process.env.TMPDIR;
const audit = path.join(root, 'calls.jsonl');
let server;
try {
  // Exercise HTTP parsing and file cleanup without calling any model or touching learner data.
  await writeFile(path.join(root, 'python3'), `#!${process.execPath}
const fs = require('node:fs');
const [script, mode, file] = process.argv.slice(2);
const contents = fs.readFileSync(file);
const bytes = mode === '--file' ? contents : Buffer.from(contents.toString().split(',')[1], 'base64');
fs.appendFileSync(${JSON.stringify(audit)}, JSON.stringify({ script, mode, file, bytes: bytes.length }) + '\\n');
if (bytes[0] === 70) console.log(JSON.stringify({ status: 'error', message: 'upstream failed' }));
else if (bytes[0] === 88) { console.error('process failed'); process.exitCode = 1; }
else if (bytes[0] === 74) console.log('not json');
else if (bytes[0] === 69) console.log(JSON.stringify({ status: 'success', text: '' }));
else console.log(JSON.stringify({ status: 'success', text: '请讲解第三题', count: 10 }));
`, { mode: 0o700 });
  process.env.PATH = `${root}${path.delimiter}${originalPath}`;
  process.env.TMPDIR = root;

  const app = express();
  app.use(express.json({ limit: '25mb' }));
  app.use('/protected', authMiddleware, hermesRouter);
  app.use('/api/hermes', hermesRouter);
  server = app.listen(0, '127.0.0.1');
  await new Promise((resolve) => server.once('listening', resolve));
  const origin = `http://127.0.0.1:${server.address().port}`;
  const post = (body, type, route = '/api/hermes/transcribe') => fetch(`${origin}${route}`, {
    method: 'POST', headers: { 'Content-Type': type }, body,
  });
  const jsonAudio = (bytes) => JSON.stringify({ data_url: `data:audio/webm;base64,${bytes.toString('base64')}` });
  const calls = async () => (await readFile(audit, 'utf8')).trim().split('\n').map((line) => JSON.parse(line));
  const assertClean = async () => {
    for (let i = 0; i < 50; i++) {
      if (!(await readdir(root)).some((name) => name.startsWith('hermes-voice-'))) return;
      await new Promise((resolve) => setTimeout(resolve, 20));
    }
    assert.fail('transcription left temporary audio files behind');
  };

  let res = await post(Buffer.alloc(9 * 1024 * 1024, 65), 'audio/webm;codecs=opus');
  assert.equal(res.status, 200);
  assert.equal((await res.json()).text, '请讲解第三题');
  let call = (await calls()).at(-1);
  assert.equal(call.mode, '--file');
  assert.equal(path.extname(call.file), '.webm');
  assert.equal(call.bytes, 9 * 1024 * 1024);
  await assertClean();

  res = await post(Buffer.alloc(256, 65), 'audio/mp4');
  assert.equal(res.status, 200);
  await res.json();
  assert.equal(path.extname((await calls()).at(-1).file), '.m4a');
  await assertClean();

  res = await post(jsonAudio(Buffer.alloc(256, 65)), 'application/json');
  assert.equal(res.status, 200);
  assert.equal((await res.json()).count, 10);
  call = (await calls()).at(-1);
  assert.equal(call.mode, '--data-url-file');
  assert.equal(call.bytes, 256);
  await assertClean();

  const priorCalls = (await calls()).length;
  for (const [body, type, status] of [
    [Buffer.alloc(0), 'audio/webm', 400],
    [Buffer.alloc(199), 'audio/webm', 400],
    [Buffer.alloc(256), 'audio/unknown', 415],
    [Buffer.alloc(256), 'application/octet-stream', 400],
    [JSON.stringify({ data_url: 'data:audio/webm;base64,' + '$'.repeat(400) }), 'application/json', 400],
    [JSON.stringify({ data_url: 'data:text/plain;base64,' + 'A'.repeat(400) }), 'application/json', 400],
    [jsonAudio(Buffer.alloc(8 * 1024 * 1024 + 1)), 'application/json', 400],
  ]) {
    res = await post(body, type);
    assert.equal(res.status, status);
    assert.ok((await res.json()).error);
  }
  assert.equal((await calls()).length, priorCalls);
  res = await post(Buffer.alloc(256), 'audio/webm', '/protected/transcribe');
  assert.equal(res.status, 401);
  await res.json();
  assert.equal((await calls()).length, priorCalls);

  for (const marker of ['F', 'X', 'J', 'E']) {
    res = await post(Buffer.alloc(256, marker), 'audio/webm');
    assert.equal(res.status, 502);
    assert.ok((await res.json()).error);
    await assertClean();
  }
  console.log('Hermes audio binary upload, legacy JSON, validation and cleanup: ok');
} finally {
  if (server) await new Promise((resolve) => server.close(resolve));
  process.env.PATH = originalPath;
  if (originalTmp === undefined) delete process.env.TMPDIR;
  else process.env.TMPDIR = originalTmp;
  await rm(root, { recursive: true, force: true });
}
