import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import http from 'node:http';
import { createGzip, gunzipSync } from 'node:zlib';
import { pipeline } from 'node:stream';

// Execute the production static handler on isolated files and an ephemeral port.
const temp = fs.mkdtempSync(path.join(os.tmpdir(), 'exam-loading-'));
fs.mkdirSync(path.join(temp, 'assets'));
const js = 'const greeting = "你好";\n'.repeat(300);
fs.writeFileSync(path.join(temp, 'assets/test-abcdefgh.js'), js);
fs.writeFileSync(path.join(temp, 'index.html'), '<html>entry</html>');
const prod = fs.readFileSync(new URL('../server/prod.js', import.meta.url), 'utf8');
const staticSource = prod.slice(prod.indexOf('const MIME ='), prod.indexOf('function proxyApi'));
const handler = new Function('fs', 'path', 'createGzip', 'pipeline', 'DIST', 'QUESTION_IMAGES', `${staticSource}\nreturn serveStatic;`)(fs, path, createGzip, pipeline, temp, temp);
const server = http.createServer(handler).listen(0, '127.0.0.1');
await new Promise((resolve) => server.once('listening', resolve));
const request = (pathname, headers = {}, method = 'GET') => new Promise((resolve, reject) => {
  http.get({hostname: '127.0.0.1', port: server.address().port, path: pathname, headers, method}, (res) => {
    const chunks = [];
    res.on('data', (data) => chunks.push(data));
    res.on('end', () => resolve({status: res.statusCode, headers: res.headers, body: Buffer.concat(chunks)}));
  }).on('error', reject);
});
try {
  const compressed = await request('/assets/test-abcdefgh.js', {'accept-encoding': 'gzip, br'});
  assert.equal(compressed.status, 200);
  assert.equal(compressed.headers['content-encoding'], 'gzip');
  assert.equal(gunzipSync(compressed.body).toString(), js);
  assert.match(compressed.headers['cache-control'], /immutable/);
  assert.equal(compressed.headers.vary, 'Accept-Encoding');
  const plain = await request('/assets/test-abcdefgh.js', {'accept-encoding': 'gzip;q=0, *;q=1'});
  assert.equal(plain.headers['content-encoding'], undefined);
  assert.equal(plain.body.toString(), js);
  const cached = await request('/assets/test-abcdefgh.js', {'if-none-match': compressed.headers.etag});
  assert.equal(cached.status, 304);
  assert.equal(cached.body.length, 0);
  const head = await request('/assets/test-abcdefgh.js', {}, 'HEAD');
  assert.equal(head.body.length, 0);
  assert.equal(Number(head.headers['content-length']), Buffer.byteLength(js));
  assert.equal((await request('/absent.js')).status, 404);
  assert.equal((await request('/some/page')).body.toString(), '<html>entry</html>');
  assert.equal((await request('/%2e%2e/private')).status, 400);
  console.log('loading: static compression/cache OK');
} finally {
  await new Promise((resolve) => server.close(resolve));
  fs.rmSync(temp, {recursive: true, force: true});
}
