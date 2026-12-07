import { Router } from 'express';
import multer from 'multer';
import path from 'node:path';
import fs from 'node:fs';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
export const VIDEO_DIR = process.env.EXAM_VIDEO_DIR
  ? path.resolve(process.env.EXAM_VIDEO_DIR)
  : path.join(__dirname, '..', '..', 'data', 'exam-videos');

fs.mkdirSync(VIDEO_DIR, { recursive: true });

const VIDEO_EXT = new Set(['.mp4', '.mov', '.m4v', '.webm', '.mkv', '.avi']);
const MIME_BY_EXT = {
  '.mp4': 'video/mp4',
  '.mov': 'video/quicktime',
  '.m4v': 'video/x-m4v',
  '.webm': 'video/webm',
  '.mkv': 'video/x-matroska',
  '.avi': 'video/x-msvideo',
};
const EXT_BY_MIME = {
  'video/mp4': '.mp4',
  'video/quicktime': '.mov',
  'video/x-m4v': '.m4v',
  'video/webm': '.webm',
  'video/x-matroska': '.mkv',
  'video/x-msvideo': '.avi',
};

const MAX_VIDEO_BYTES = 12 * 1024 * 1024 * 1024; // 12 GB
const DISK_HEADROOM = 256 * 1024 * 1024; // 保留 256 MB 系统余量

const freeBytes = (dir = VIDEO_DIR) => {
  try {
    const s = fs.statfsSync(dir);
    return s.bavail * s.bsize;
  } catch {
    return null;
  }
};

const decodeOriginal = (raw) => {
  try {
    return Buffer.from(String(raw || ''), 'latin1').toString('utf8');
  } catch {
    return String(raw || '');
  }
};

const sanitizeBase = (raw) =>
  String(raw || '')
    .trim()
    .replace(/[\\/:*?"<>|\0\r\n]+/g, '_')
    .replace(/^\.+/, '')
    .replace(/\s+/g, '_')
    .slice(0, 80);

const safeExistingName = (name) => {
  const base = path.basename(String(name || ''));
  if (!base || base === '.' || base === '..' || base.includes('\0')) return '';
  return base;
};

const beijingStamp = () => {
  const now = new Date(Date.now() + 8 * 60 * 60 * 1000);
  const p = (n) => String(n).padStart(2, '0');
  return `${now.getUTCFullYear()}${p(now.getUTCMonth() + 1)}${p(now.getUTCDate())}-${p(now.getUTCHours())}${p(now.getUTCMinutes())}${p(now.getUTCSeconds())}`;
};

const uniqueFilename = (dir, name) => {
  const ext = path.extname(name);
  const stem = name.slice(0, name.length - ext.length);
  let final = name;
  let i = 1;
  while (fs.existsSync(path.join(dir, final))) {
    final = `${stem}_${i}${ext}`;
    i += 1;
  }
  return final;
};

const listVideos = (dir = VIDEO_DIR) => {
  if (!fs.existsSync(dir)) return [];
  return fs
    .readdirSync(dir, { withFileTypes: true })
    .filter((entry) => entry.isFile() && VIDEO_EXT.has(path.extname(entry.name).toLowerCase()))
    .map((entry) => {
      const fullPath = path.join(dir, entry.name);
      const st = fs.statSync(fullPath);
      return {
        name: entry.name,
        size: st.size,
        mtime: st.mtimeMs,
        path: fullPath,
        ext: path.extname(entry.name).toLowerCase(),
      };
    })
    .sort((a, b) => b.mtime - a.mtime);
};

const storage = multer.diskStorage({
  destination: (_req, _file, cb) => {
    try {
      fs.mkdirSync(VIDEO_DIR, { recursive: true });
      cb(null, VIDEO_DIR);
    } catch (err) {
      cb(err);
    }
  },
  filename: (req, file, cb) => {
    const original = decodeOriginal(file.originalname);
    let ext = path.extname(original).toLowerCase();
    if (!VIDEO_EXT.has(ext)) ext = EXT_BY_MIME[file.mimetype] || '.mp4';
    const rawStem = path.basename(original, path.extname(original));
    const label = sanitizeBase(req.body?.label || '');
    const stem = label || sanitizeBase(rawStem) || 'recording';
    const candidate = `${beijingStamp()}_${stem}${ext}`;
    cb(null, uniqueFilename(VIDEO_DIR, candidate));
  },
});

const upload = multer({
  storage,
  limits: { fileSize: MAX_VIDEO_BYTES },
  fileFilter: (_req, file, cb) => {
    const original = decodeOriginal(file.originalname);
    const ext = path.extname(original).toLowerCase();
    const ok = VIDEO_EXT.has(ext) || Boolean(EXT_BY_MIME[file.mimetype]) || String(file.mimetype || '').startsWith('video/');
    cb(ok ? null : new Error(`仅支持视频文件（${[...VIDEO_EXT].join(' / ')}）`), ok);
  },
});

const router = Router();

// GET /api/screen-recordings
router.get('/', (_req, res) => {
  res.json({
    dir: VIDEO_DIR,
    free_bytes: freeBytes(),
    videos: listVideos(),
  });
});

// POST /api/screen-recordings  (multipart: file, optional label)
router.post('/', (req, res) => {
  const incoming = Number(req.headers['content-length'] || 0);
  const avail = freeBytes();
  if (incoming > 0 && avail != null && incoming + DISK_HEADROOM > avail) {
    const fmt = (b) => (b >= 1024 ** 3 ? `${(b / 1024 ** 3).toFixed(2)} GB` : `${Math.round(b / 1024 ** 2)} MB`);
    return res.status(507).json({
      error: `服务器磁盘空间不足：本次约 ${fmt(incoming)}，当前可用 ${fmt(avail)}（需保留 256 MB 余量）。请先删除不需要的旧录屏。`,
    });
  }
  upload.single('file')(req, res, (err) => {
    if (err) {
      if (err.code === 'LIMIT_FILE_SIZE') {
        return res.status(413).json({ error: '单个视频不能超过 12 GB' });
      }
      return res.status(400).json({ error: err.message || '上传失败' });
    }
    if (!req.file) return res.status(400).json({ error: '未收到视频文件' });
    const fullPath = path.join(VIDEO_DIR, req.file.filename);
    res.status(201).json({
      ok: true,
      video: {
        name: req.file.filename,
        size: req.file.size,
        mtime: Date.now(),
        path: fullPath,
        ext: path.extname(req.file.filename).toLowerCase(),
      },
      free_bytes: freeBytes(),
    });
  });
});

// GET /api/screen-recordings/file/:name  支持 Range 流式播放与下载
router.get('/file/:name', (req, res) => {
  const name = safeExistingName(req.params.name);
  if (!name) return res.status(400).json({ error: '文件名不合法' });
  const fullPath = path.join(VIDEO_DIR, name);
  if (!fs.existsSync(fullPath) || !fs.statSync(fullPath).isFile()) {
    return res.status(404).json({ error: '视频不存在' });
  }
  const stat = fs.statSync(fullPath);
  const total = stat.size;
  const ext = path.extname(name).toLowerCase();
  const contentType = MIME_BY_EXT[ext] || 'application/octet-stream';
  const disposition = req.query.download === '1' ? 'attachment' : 'inline';

  res.setHeader('Accept-Ranges', 'bytes');
  res.setHeader('Content-Type', contentType);
  res.setHeader('Content-Disposition', `${disposition}; filename*=UTF-8''${encodeURIComponent(name)}`);

  const range = req.headers.range;
  if (range) {
    const match = String(range).match(/^bytes=(\d*)-(\d*)$/);
    if (!match) return res.status(416).setHeader('Content-Range', `bytes */${total}`).end();
    const start = match[1] ? Number(match[1]) : Math.max(0, total - Number(match[2] || 0));
    const end = match[2] ? Math.min(Number(match[2]), total - 1) : total - 1;
    if (Number.isNaN(start) || Number.isNaN(end) || start > end || start >= total) {
      return res.status(416).setHeader('Content-Range', `bytes */${total}`).end();
    }
    res.status(206);
    res.setHeader('Content-Range', `bytes ${start}-${end}/${total}`);
    res.setHeader('Content-Length', end - start + 1);
    const stream = fs.createReadStream(fullPath, { start, end });
    stream.on('error', () => res.destroy());
    return stream.pipe(res);
  }

  res.setHeader('Content-Length', total);
  const stream = fs.createReadStream(fullPath);
  stream.on('error', () => res.destroy());
  return stream.pipe(res);
});

// DELETE /api/screen-recordings/:name
router.delete('/:name', (req, res) => {
  const name = safeExistingName(req.params.name);
  if (!name) return res.status(400).json({ error: '文件名不合法' });
  const fullPath = path.join(VIDEO_DIR, name);
  if (!fs.existsSync(fullPath) || !fs.statSync(fullPath).isFile()) {
    return res.status(404).json({ error: '视频不存在' });
  }
  fs.unlinkSync(fullPath);
  res.json({ ok: true, free_bytes: freeBytes() });
});

export default router;
