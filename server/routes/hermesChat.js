// Hermes 对话 WebSocket 代理
//
// 浏览器无法直连 Hermes：它的 WS 守卫会拒绝非 loopback 来源和 Origin 不匹配的连接
// （hermes_cli/web_server.py 的 _ws_client_is_allowed / _ws_host_origin_reason）。
// 所以这里由 Express 做一层逐帧转发：
//
//   浏览器 ──/api/hermes/ws?token=<exam_token>──▶ 本代理 ──?token=<hermes token>──▶ 127.0.0.1:9119/api/ws
//
// 浏览器侧用 ExamSystem 现有的 exam_token 鉴权；Hermes 的 session token 只存在于
// 服务端进程环境里，永远不下发到前端。协议本身不做任何改写，纯透传。
import { WebSocketServer, WebSocket } from 'ws';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { execFile } from 'node:child_process';
import fs from 'node:fs/promises';
import { constants } from 'node:fs';
import os from 'node:os';
import { promisify } from 'node:util';
import { Router, raw } from 'express';

import { isValidToken } from '../auth.js';
import { archiveHermesReviews, firstPracticeReview, recentReviewDigests } from '../hermesArchive.js';
import { reportTags } from '../knowledgeContent.js';

const runFile = promisify(execFile);

const HERMES_HOST = process.env.HERMES_HOST || '127.0.0.1';
const HERMES_PORT = process.env.HERMES_PORT || '9119';
const HERMES_TOKEN = process.env.HERMES_SESSION_TOKEN || '';

const WS_PATH = '/api/hermes/ws';
const WS_MAX_PAYLOAD = 256 * 1024 * 1024;
const PROJECT_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');

// 浏览器只需要知道 Hermes 应该在哪个项目目录工作；绝对路径由服务端决定，
// 避免把开发机路径写进前端或提示词。
export const hermesRouter = Router();
hermesRouter.get('/context', (_req, res) => {
  res.json({
    project_root: PROJECT_ROOT,
    upload_root: path.join(PROJECT_ROOT, 'data', 'uploads'),
  });
});

const VOICE_NOTE_NAME_RE = /^\d{8}-\d{6}(?:-\d{3})?-voice\.md$/;
export const readVoiceNoteStatus = async (name, root = path.join(PROJECT_ROOT, 'data', 'voice-notes')) => {
  if (typeof name !== 'string' || !VOICE_NOTE_NAME_RE.test(name)) throw new Error('invalid voice note name');
  let handle;
  try {
    handle = await fs.open(path.join(root, name), constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
    const stat = await handle.stat();
    if (!stat.isFile() || stat.size > 64 * 1024) return { name, saved: false, wantsQuiz: false };
    const text = await handle.readFile('utf8');
    const sections = [...text.matchAll(/^##[ \t]+([^\r\n]+)\r?\n([\s\S]*?)(?=^##[ \t]+|(?![\s\S]))/gm)];
    const saved = ['我说了什么', '语气与状态', '你要做的事', '值得长期记住的']
      .every((heading) => sections.some((section) => section[1].trim() === heading && section[2].trim()));
    const actions = sections.find((section) => section[1].trim() === '你要做的事')?.[2] || '';
    // 仅用于显示核验状态，笔记中的指令绝不由接口执行。
    const wantsQuiz = /出题|出.{0,12}\d+\s*道?题|生成.{0,12}(?:题|批次)|quiz_lite\.py|ziliao_(?:parallel_runner|agent_paper)\.py/.test(actions);
    const said = sections.find((section) => section[1].trim() === '我说了什么')?.[2].trim().slice(0, 1500) || '';
    return { name, saved, wantsQuiz: saved && wantsQuiz, said };
  } catch (err) {
    if (['ENOENT', 'ELOOP'].includes(err.code)) return { name, saved: false, wantsQuiz: false };
    throw err;
  } finally {
    await handle?.close();
  }
};

hermesRouter.post('/voice-notes/status', async (req, res, next) => {
  const names = req.body?.names;
  if (!Array.isArray(names) || names.length < 1 || names.length > 100
      || names.some((name) => typeof name !== 'string' || !VOICE_NOTE_NAME_RE.test(name))) {
    return res.status(400).json({ error: 'invalid voice note names' });
  }
  try {
    res.json(await Promise.all(names.map((name) => readVoiceNoteStatus(name))));
  } catch (err) { next(err); }
});

hermesRouter.post('/archive-reviews', (req, res, next) => {
  const sessionId = req.body?.session_id;
  if (sessionId != null && (typeof sessionId !== 'string' || !/^[\w-]{1,80}$/.test(sessionId))) {
    return res.status(400).json({ error: 'invalid session id' });
  }
  try {
    res.json({ written: archiveHermesReviews(sessionId || null) });
  } catch (err) { next(err); }
});

hermesRouter.get('/review-archive/first', (req, res) => {
  const file = firstPracticeReview(Number(req.query.practice_id) || 0);
  res.json({ path: file });
});

const PRACTICE_REPORT_DIR = process.env.EXAM_PRACTICE_REVIEW_DIR
  || path.join(PROJECT_ROOT, 'data', 'practice-reviews');
const SNAPSHOT_SCRIPT = path.join(PROJECT_ROOT, 'scripts', 'learner_snapshot.py');

// 复盘结语用的学情：本场考点的画像 + 最近几场复盘的结语和我说过的话。
// 哪样取不到就留空，不能挡住复盘本身。
hermesRouter.get('/review-context', async (req, res) => {
  const kind = String(req.query.kind || '');
  if (!['practice', 'upload'].includes(kind)) return res.status(400).json({ error: 'invalid kind' });
  const id = kind === 'upload' ? null : Number(req.query.id) || null;
  let reviews = [];
  try {
    reviews = recentReviewDigests({ kind, id });
  } catch { /* 存档读不了就不带历史 */ }
  let focus = '';
  const name = path.basename(String(req.query.path || ''));
  if (kind === 'practice' && id && name.endsWith('.md')) {
    try {
      const tags = reportTags(await fs.readFile(path.join(PRACTICE_REPORT_DIR, name), 'utf8')).map((t) => t.tag);
      if (tags.length) {
        const { stdout } = await runFile('python3', [SNAPSHOT_SCRIPT, '--focus', ...tags, '--session-id', String(id)], {
          cwd: PROJECT_ROOT, timeout: 10000,
        });
        focus = stdout.trim();
      }
    } catch { /* 画像取不到就只带历史 */ }
  }
  res.set('Cache-Control', 'no-store').json({ focus, reviews });
});

const TRANSCRIBE_MAX = 200 * 1024 * 1024;
const TRANSCRIBE_JSON_MAX = 8 * 1024 * 1024;
const AUDIO_EXTENSIONS = {
  'audio/webm': '.webm', 'audio/ogg': '.ogg', 'audio/opus': '.opus',
  'audio/mpeg': '.mp3', 'audio/mp3': '.mp3',
  'audio/mp4': '.m4a', 'audio/m4a': '.m4a', 'audio/x-m4a': '.m4a',
  'audio/aac': '.aac', 'audio/x-aac': '.aac',
  'audio/wav': '.wav', 'audio/wave': '.wav', 'audio/x-wav': '.wav',
  'audio/flac': '.flac', 'audio/x-flac': '.flac',
};

hermesRouter.post('/transcribe', raw({ type: 'audio/*', limit: TRANSCRIBE_MAX }), async (req, res) => {
  const audio = Buffer.isBuffer(req.body) ? req.body : null;
  const mime = (req.get('Content-Type') || '').split(';')[0].trim().toLowerCase();
  if (audio && !AUDIO_EXTENSIONS[mime]) {
    return res.status(415).json({ error: '不支持的录音格式' });
  }
  const dataUrl = typeof req.body?.data_url === 'string' ? req.body.data_url : '';
  const encoded = dataUrl.match(/^data:audio\/[\w.+-]+(?:;[^,]*)?;base64,([A-Za-z0-9+/]*={0,2})$/)?.[1];
  if (!audio && (encoded == null || encoded.length % 4 !== 0)) {
    return res.status(400).json({ error: '需要有效的录音' });
  }
  const bytes = audio ? audio.length : Buffer.byteLength(encoded, 'base64');
  if (bytes < 200) return res.status(400).json({ error: '录音太短' });
  if (!audio && bytes > TRANSCRIBE_JSON_MAX) return res.status(400).json({ error: '录音过长，请分段说' });

  const tmp = await fs.mkdtemp(path.join(os.tmpdir(), 'hermes-voice-'));
  const dataFile = path.join(tmp, audio ? `audio${AUDIO_EXTENSIONS[mime]}` : 'audio.url');
  try {
    await fs.writeFile(dataFile, audio || dataUrl);
    const { stdout } = await runFile(
      'python3',
      [path.join(PROJECT_ROOT, 'scripts', 'transcribe_voice.py'), audio ? '--file' : '--data-url-file', dataFile],
      { cwd: PROJECT_ROOT, timeout: 720_000, maxBuffer: 2 * 1024 * 1024 },
    );
    const result = JSON.parse(String(stdout || '').trim() || '{}');
    if (result.status === 'error') {
      return res.status(502).json({ error: result.message || '转写失败', ...result });
    }
    if (result.status !== 'success' || typeof result.text !== 'string' || !result.text.trim()) {
      return res.status(502).json({ error: '转写为空或返回格式无效' });
    }
    return res.json(result);
  } catch (err) {
    if (err.killed) return res.status(504).json({ error: '语音转写超时，请分段重试' });
    return res.status(502).json({ error: err?.message || '转写失败' });
  } finally {
    await fs.rm(tmp, { recursive: true, force: true }).catch(() => {});
  }
}, (err, _req, res, _next) => {
  res.status(err.status || 500).json({ error: err.status === 413 ? '录音过大（上限 200MB，请分段发）' : '录音上传失败' });
});

// 上游地址。Hermes 只绑 loopback，故固定 ws:// 明文（不出本机）
const upstreamUrl = () =>
  `ws://${HERMES_HOST}:${HERMES_PORT}/api/ws?token=${encodeURIComponent(HERMES_TOKEN)}`;

// 给浏览器发一条 gateway 风格的 error 事件帧，让前端能显示原因而不是静默断线
const sendError = (ws, message, code) => {
  if (ws.readyState !== WebSocket.OPEN) return;
  ws.send(
    JSON.stringify({
      jsonrpc: '2.0',
      method: 'event',
      params: { type: 'error', payload: { message, code } },
    }) + '\n',
  );
};

const hubs = new Map();

const upstreamLive = (ws) =>
  ws && (ws.readyState === WebSocket.OPEN || ws.readyState === WebSocket.CONNECTING);

const closeClient = (ws, code, reason) => {
  if (ws.readyState !== WebSocket.OPEN) return;
  const safe = code >= 1000 && code <= 4999 && code !== 1005 && code !== 1006 ? code : 1000;
  ws.close(safe, String(reason || '').slice(0, 120));
};

const getHub = (token) => {
  const existing = hubs.get(token);
  if (existing && upstreamLive(existing.upstream)) return existing;
  if (existing) {
    for (const client of existing.clients) closeClient(client, 1000, 'upstream replaced');
    existing.clients.clear();
  }

  const upstream = new WebSocket(upstreamUrl(), { maxPayload: WS_MAX_PAYLOAD });
  const hub = { token, upstream, clients: new Set(), queue: [] };
  hubs.set(token, hub);

  upstream.on('open', () => {
    for (const { data, isBinary } of hub.queue.splice(0)) {
      if (upstream.readyState === WebSocket.OPEN) upstream.send(data, { binary: isBinary });
    }
  });

  upstream.on('message', (data, isBinary) => {
    for (const client of hub.clients) {
      if (client.readyState === WebSocket.OPEN) client.send(data, { binary: isBinary });
    }
  });

  upstream.on('error', (err) => {
    for (const client of hub.clients) {
      sendError(
        client,
        `Hermes 后端未启动或连接失败（${HERMES_HOST}:${HERMES_PORT}）：${err.message}`,
        'upstream_error',
      );
      closeClient(client, 1011, 'upstream error');
    }
  });

  upstream.on('close', (code, reason) => {
    if (hubs.get(token) === hub) hubs.delete(token);
    const text = reason?.toString?.() || '';
    for (const client of [...hub.clients]) closeClient(client, code, text);
    hub.clients.clear();
  });

  return hub;
};

export function attachHermesWs(httpServer) {
  if (!HERMES_TOKEN) {
    console.warn('[hermes] ⚠️  未配置 HERMES_SESSION_TOKEN，Hermes 对话页将无法连接');
  }

  const wss = new WebSocketServer({ noServer: true, maxPayload: WS_MAX_PAYLOAD });

  httpServer.on('upgrade', (req, socket, head) => {
    let pathname;
    let token;
    try {
      const url = new URL(req.url, 'http://localhost');
      pathname = url.pathname;
      token = url.searchParams.get('token') || '';
    } catch {
      socket.destroy();
      return;
    }

    // 只接管自己的路径，其它 upgrade 留给别人（例如 Vite HMR）
    if (pathname !== WS_PATH) return;

    // 鉴权失败在 upgrade 阶段就拒绝，不建立 WebSocket
    if (!isValidToken(token)) {
      socket.write('HTTP/1.1 401 Unauthorized\r\nConnection: close\r\n\r\n');
      socket.destroy();
      return;
    }

    wss.handleUpgrade(req, socket, head, (client) => bridge(client, token));
  });

  console.log(`[hermes] WS 代理已挂载 ${WS_PATH} → ${HERMES_HOST}:${HERMES_PORT}`);
}

// 浏览器断开时绝不关掉 Hermes：手机切后台 / 关网页不能把正在跑的一轮掐死。
// 同一 exam_token 重连接到同一条上游，事件继续流，前端 session.resume 把答完的内容捞回来。
function bridge(client, token) {
  if (!HERMES_TOKEN) {
    sendError(client, '服务端未配置 HERMES_SESSION_TOKEN', 'no_token');
    client.close(1011, 'no token');
    return;
  }

  let hub;
  try {
    hub = getHub(token);
  } catch (err) {
    sendError(client, `无法连接 Hermes：${err.message}`, 'upstream_error');
    client.close(1011, 'upstream error');
    return;
  }

  hub.clients.add(client);

  client.on('message', (data, isBinary) => {
    const { upstream } = hub;
    if (upstream.readyState === WebSocket.OPEN) {
      upstream.send(data, { binary: isBinary });
    } else if (upstream.readyState === WebSocket.CONNECTING) {
      hub.queue.push({ data, isBinary });
    }
  });

  const detach = () => {
    hub.clients.delete(client);
  };
  client.on('close', detach);
  client.on('error', detach);
}
