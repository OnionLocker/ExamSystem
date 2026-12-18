// 生产模式启动器：静态服务 + API 代理
// 同一端口同时收 HTTP / HTTPS（自签证书），录音必须走 HTTPS
import http from 'http';
import https from 'https';
import net from 'net';
import fs from 'fs';
import { createPrivateKey, X509Certificate } from 'node:crypto';
import { createGzip } from 'node:zlib';
import { pipeline } from 'node:stream';
import path from 'path';
import { execFileSync } from 'child_process';
import { fileURLToPath } from 'url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const DIST = path.join(__dirname, '..', 'dist');
const QUESTION_IMAGES = path.join(__dirname, '..', 'public', 'q-images');
const PORT = 5173;
const API_HOST = '127.0.0.1';
const API_PORT = 3001;

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js':   'text/javascript; charset=utf-8',
  '.css':  'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.png':  'image/png',
  '.jpg':  'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.svg':  'image/svg+xml',
  '.ico':  'image/x-icon',
  '.woff': 'font/woff',
  '.woff2':'font/woff2',
  '.mp3': 'audio/mpeg',
  '.wav': 'audio/wav',
  '.ogg': 'audio/ogg',
};

function serveStatic(req, res) {
  const rawUrl = req.url === '/' ? '/index.html' : req.url.split('?')[0];
  let cleanUrl;
  try {
    cleanUrl = decodeURIComponent(rawUrl);
  } catch {
    res.writeHead(400);
    res.end('Bad Request');
    return;
  }
  // 解码后再检查，连 %2e%2e 形式的越目录也一起拒绝。
  if (cleanUrl.includes('..')) {
    res.writeHead(400);
    res.end('Bad Request');
    return;
  }
  const reqExt = path.extname(cleanUrl);
  // 题库图片会在运行时持续导入，不能依赖 vite build 时复制到 dist。
  // /q-images/* 直接读取 public/q-images，其余前端资源仍走 dist。
  const isQuestionImage = cleanUrl.startsWith('/q-images/');
  let filePath = isQuestionImage
    ? path.join(QUESTION_IMAGES, cleanUrl.slice('/q-images/'.length))
    : path.join(DIST, cleanUrl);

  fs.stat(filePath, (err, stat) => {
    if (err || !stat.isFile()) {
      // 关键：带扩展名的资源（.js / .css / .mp3 / .png 等）一律真 404，
      // 否则会把 HTML 当成 JS 返回，浏览器解析失败 → 整页白屏
      if (reqExt) {
        res.writeHead(404, {
          'Content-Type': 'text/plain; charset=utf-8',
          'Cache-Control': 'no-store',
        });
        res.end('Not Found');
        return;
      }
      // 仅对无扩展名（SPA 路由路径）兜底到 index.html
      filePath = path.join(DIST, 'index.html');
    }

    const send = (fileStat) => {
      const ext = path.extname(filePath);
      const isHtml = ext === '.html';
      const compressible = ['.html', '.js', '.css', '.json', '.svg'].includes(ext);
      const encodings = String(req.headers['accept-encoding'] || '').split(',').map((entry) => {
        const [name, ...params] = entry.trim().toLowerCase().split(';');
        const q = params.find((param) => param.trim().startsWith('q='));
        return [name, q ? Number(q.trim().slice(2)) : 1];
      });
      const gzipQuality = encodings.find(([name]) => name === 'gzip')
        ?? encodings.find(([name]) => name === '*');
      const zipped = compressible && fileStat.size > 1024 && gzipQuality?.[1] > 0;
      const etag = `W/"${fileStat.size.toString(16)}-${fileStat.mtimeMs.toString(16)}"`;
      const hashedAsset = cleanUrl.startsWith('/assets/') && /-[\w-]{8,}\.[^/]+$/.test(cleanUrl);
      const headers = {
        'Content-Type': MIME[ext] || 'application/octet-stream',
        'Cache-Control': isHtml ? 'no-cache, no-store, must-revalidate'
          : hashedAsset ? 'public, max-age=31536000, immutable' : 'public, max-age=86400',
        ETag: etag,
        'Last-Modified': fileStat.mtime.toUTCString(),
        ...(compressible ? { Vary: 'Accept-Encoding' } : {}),
        ...(zipped ? { 'Content-Encoding': 'gzip' } : { 'Content-Length': fileStat.size }),
      };
      if (!isHtml && String(req.headers['if-none-match'] || '').split(/\s*,\s*/).includes(etag)) {
        delete headers['Content-Length'];
        res.writeHead(304, headers);
        res.end();
        return;
      }
      res.writeHead(200, headers);
      if (req.method === 'HEAD') { res.end(); return; }
      const stream = fs.createReadStream(filePath);
      const onError = (error) => { if (error) res.destroy(error); };
      if (zipped) pipeline(stream, createGzip(), res, onError);
      else pipeline(stream, res, onError);
    };
    if (!err && stat.isFile()) send(stat);
    else fs.stat(filePath, (fallbackErr, fallbackStat) => {
      if (fallbackErr || !fallbackStat.isFile()) {
        res.writeHead(404);
        res.end('Not Found');
      } else send(fallbackStat);
    });
  });
}

function proxyApi(req, res) {
  const opts = {
    hostname: API_HOST,
    port: API_PORT,
    path: req.url,
    method: req.method,
    headers: { ...req.headers, host: `${API_HOST}:${API_PORT}` },
  };

  const proxyReq = http.request(opts, (proxyRes) => {
    res.writeHead(proxyRes.statusCode, proxyRes.headers);
    proxyRes.pipe(res, { end: true });
  });
  proxyReq.setTimeout(0);

  req.on('aborted', () => proxyReq.destroy());
  proxyReq.on('error', () => {
    if (!res.headersSent) res.writeHead(502);
    res.end('Bad Gateway: API server unreachable');
  });

  req.pipe(proxyReq, { end: true });
}

// WebSocket 转发：把 /api 下的 upgrade 握手透传到 3001
function proxyUpgrade(req, clientSocket, head) {
  // 等待上游响应期间保留后续字节，升级成功后由 pipe 恢复读取。
  clientSocket.pause();
  const proxyReq = http.request({
    hostname: API_HOST,
    port: API_PORT,
    path: req.url,
    method: 'GET',
    headers: { ...req.headers, host: `${API_HOST}:${API_PORT}` },
    // 升级请求得独占一条连接：走 keep-alive 连接池可能拿到已被后端关掉的旧 socket，
    // 而且 agent 的 5s 空闲超时会跟着套在升级后的长连接上
    agent: false,
  });
  clientSocket.once('error', () => clientSocket.destroy());
  clientSocket.once('close', () => proxyReq.destroy());

  proxyReq.on('upgrade', (proxyRes, upstreamSocket, upstreamHead) => {
    if (clientSocket.destroyed) return upstreamSocket.destroy();
    const lines = Object.entries(proxyRes.headers).map(([k, v]) =>
      Array.isArray(v) ? v.map((x) => `${k}: ${x}`).join('\r\n') : `${k}: ${v}`,
    );
    clientSocket.write(
      `HTTP/1.1 101 Switching Protocols\r\n${lines.join('\r\n')}\r\n\r\n`,
    );

    // 握手响应后面往往粘着对方发来的第一批数据帧（upstreamHead / head）。
    // 这些字节必须退回各自来源那一端的读缓冲，再开双向管道；
    // 退错了地方（把上游发来的帧 unshift 到 clientSocket），它会被当成浏览器发的帧
    // 原样回灌给上游 —— 服务端收到一个没掩码的帧，按协议错误 1002 直接断开。
    if (upstreamHead?.length) upstreamSocket.unshift(upstreamHead);
    if (head?.length) clientSocket.unshift(head);

    // 升级后就是一条长连接：去掉继承来的空闲超时，关掉 Nagle 攒包，底层开 TCP 保活
    for (const s of [clientSocket, upstreamSocket]) {
      s.setTimeout(0);
      s.setNoDelay(true);
      s.setKeepAlive(true, 30000);
    }

    upstreamSocket.pipe(clientSocket);
    clientSocket.pipe(upstreamSocket);

    // 任一端没了就把另一端一起收掉，不留半开连接
    const shutdown = () => { upstreamSocket.destroy(); clientSocket.destroy(); };
    upstreamSocket.on('error', shutdown);
    clientSocket.on('error', shutdown);
    upstreamSocket.on('close', shutdown);
    clientSocket.on('close', shutdown);
  });

  // 拒绝升级时先写完响应再关闭 TLS，直接 destroy 会让客户端收到 unexpected EOF。
  proxyReq.on('response', (proxyRes) => {
    proxyRes.resume();
    // 丢弃等待升级期间客户端追加的字节，让读端能收到 EOF 并释放连接。
    clientSocket.resume();
    clientSocket.end(
      `HTTP/1.1 ${proxyRes.statusCode} ${proxyRes.statusMessage}\r\nConnection: close\r\nContent-Length: 0\r\n\r\n`,
    );
  });

  proxyReq.on('error', () => clientSocket.destroy());
  // 注意：head 不能写进 proxyReq（那是 HTTP 请求体，会把握手包弄脏），
  // 升级成功后再退回 clientSocket 让它顺着管道走
  proxyReq.end();
}

const onRequest = (req, res) => {
  if (req.url.startsWith('/api')) proxyApi(req, res);
  else serveStatic(req, res);
};
const onUpgrade = (req, socket, head) => {
  if (req.url.startsWith('/api')) proxyUpgrade(req, socket, head);
  else socket.destroy();
};

const CERT_DIR = path.join(__dirname, 'certs');
const MAX_CERT_LIFETIME_MS = 398 * 24 * 60 * 60 * 1000;
const SERVER_AUTH_OID = '1.3.6.1.5.5.7.3.1';

function certificateNames() {
  // 公网入口经 NAT 映射，不出现在 hostname -I 中。
  const names = new Set(['localhost', '127.0.0.1', '34.146.252.239']);
  try {
    const ips = execFileSync('hostname', ['-I'], { encoding: 'utf8' });
    for (const ip of ips.split(/\s+/)) {
      if (net.isIP(ip)) names.add(ip);
    }
  } catch { /* 没有 hostname -I 时仍保留固定入口和配置项 */ }

  const extra = [process.env.PUBLIC_IP, process.env.CERT_SANS].join(' ');
  for (const entry of extra.split(/[,\s]+/).filter(Boolean)) {
    const name = entry.replace(/^(IP|DNS):/i, '').toLowerCase();
    const isIp = net.isIP(name) && !name.includes('%');
    const isDns = !/^IP:/i.test(entry) && name.length <= 253 && name.split('.').every(
      (label) => /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/.test(label),
    );
    if (!isIp && !isDns) throw new Error(`Invalid TLS SAN: ${entry}`);
    names.add(name);
  }
  return [...names];
}

function readTls(dir, names) {
  const key = fs.readFileSync(path.join(dir, 'key.pem'));
  const cert = fs.readFileSync(path.join(dir, 'cert.pem'));
  const x509 = new X509Certificate(cert);
  const now = Date.now();
  const from = x509.validFromDate.getTime();
  const to = x509.validToDate.getTime();
  if (!(from <= now && now < to && to - from <= MAX_CERT_LIFETIME_MS)) {
    throw new Error('Invalid TLS certificate lifetime');
  }
  const { publicKey } = x509;
  if (publicKey.asymmetricKeyType !== 'rsa' || publicKey.asymmetricKeyDetails.modulusLength < 2048
      || !x509.checkPrivateKey(createPrivateKey(key))) {
    throw new Error('Invalid TLS key pair');
  }
  if (x509.subject === x509.issuer && !x509.verify(publicKey)) {
    throw new Error('Invalid TLS self-signature');
  }
  if (!x509.keyUsage?.includes(SERVER_AUTH_OID)) throw new Error('Missing TLS serverAuth');
  for (const name of names) {
    const match = net.isIP(name)
      ? x509.checkIP(name)
      : x509.checkHost(name, { subject: 'never', wildcards: false });
    if (!match) throw new Error(`Missing TLS SAN: ${name}`);
  }
  // Node 22 的 keyUsage 只返回 EKU，普通 KU、显式 CA:FALSE 和签名算法另查。
  const info = execFileSync('openssl', ['x509', '-text', '-noout'], { input: cert, encoding: 'utf8' });
  if (!/^\s*Version: 3 \(0x2\)$/m.test(info)
      || !/^\s*Signature Algorithm: sha256WithRSAEncryption$/m.test(info)
      || !/X509v3 Basic Constraints:(?: critical)?\s+CA:FALSE$/m.test(info)
      || !/X509v3 Key Usage: critical\s+Digital Signature, Key Encipherment$/m.test(info)) {
    throw new Error('Invalid TLS certificate version, signature or extensions');
  }
  return { key, cert };
}

function ensureTls() {
  const names = certificateNames();
  try {
    return readTls(CERT_DIR, names);
  } catch (err) {
    console.warn(`[web] Regenerating TLS certificate: ${err.message}`);
  }

  // 先在私有目录生成并复核，避免 OpenSSL 失败时覆盖仍可回滚的旧证书。
  fs.mkdirSync(CERT_DIR, { recursive: true, mode: 0o700 });
  const temp = fs.mkdtempSync(path.join(CERT_DIR, '.tls-'));
  try {
    const san = names.map((name) => `${net.isIP(name) ? 'IP' : 'DNS'}:${name}`).join(',');
    execFileSync('openssl', [
      'req', '-x509', '-newkey', 'rsa:2048', '-sha256', '-days', '365', '-nodes',
      '-keyout', path.join(temp, 'key.pem'), '-out', path.join(temp, 'cert.pem'),
      '-subj', '/CN=ExamSystem',
      '-addext', 'basicConstraints=critical,CA:FALSE',
      '-addext', 'keyUsage=critical,digitalSignature,keyEncipherment',
      '-addext', 'extendedKeyUsage=serverAuth',
      '-addext', `subjectAltName=${san}`,
    ], { stdio: 'pipe' });
    const tls = readTls(temp, names);
    fs.chmodSync(path.join(temp, 'key.pem'), 0o600);
    for (const file of ['key.pem', 'cert.pem']) {
      fs.renameSync(path.join(temp, file), path.join(CERT_DIR, file));
    }
    return tls;
  } finally {
    fs.rmSync(temp, { recursive: true, force: true });
  }
}

const httpServer = http.createServer(onRequest);
httpServer.keepAliveTimeout = 65000;
httpServer.headersTimeout = 66000;
httpServer.requestTimeout = 0;
httpServer.on('upgrade', onUpgrade);

let httpsServer = null;
const front = net.createServer({ pauseOnConnect: true }, (socket) => {
  socket.on('error', () => socket.destroy());
  socket.once('readable', () => {
    // 只看握手记录的首字节，原样退回当前全部缓冲，无需等完整 ClientHello。
    const buf = socket.read();
    if (!buf?.length) return socket.destroy();
    socket.unshift(buf);
    if (buf[0] === 0x16) {
      if (!httpsServer) return socket.destroy();
      // TLSSocket 自行接管缓冲和后续读取，避免再对底层 TCP 调用 resume。
      httpsServer.emit('connection', socket);
      return;
    }
    httpServer.emit('connection', socket);
    socket.resume();
  });
});

front.listen(PORT, '0.0.0.0', () => {
  // 只有拿到端口的进程才能换证，避免重复启动时盘上证书与线上指纹不一致。
  try {
    httpsServer = https.createServer(ensureTls(), onRequest);
    httpsServer.keepAliveTimeout = 65000;
    httpsServer.headersTimeout = 66000;
    httpsServer.requestTimeout = 0;
    httpsServer.on('upgrade', onUpgrade);
  } catch (err) {
    console.warn(`[web] TLS 不可用，仅 HTTP：${err.message}`);
  }
  console.log(`✅ 生产服务已启动：http://0.0.0.0:${PORT}`);
  if (httpsServer) console.log(`   录音请用 https://<主机>:${PORT} （自签证书，需客户端信任）`);
  console.log(`   API 代理 → http://${API_HOST}:${API_PORT}`);
});
