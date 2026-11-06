import { Router } from 'express';
import { spawnSync } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import db from '../db.js';

const router = Router();
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const SCRIPT = path.join(ROOT, 'scripts', 'error_patterns.py');

const run = (args) => spawnSync('python3', [SCRIPT, ...args], {
  cwd: ROOT,
  encoding: 'utf8',
  timeout: 60000,
  maxBuffer: 5 * 1024 * 1024,
  env: { ...process.env, EXAM_DB: process.env.EXAM_DB || '' },
});

const ok = (res, result) => {
  if (result.status !== 0) {
    return res.status(400).json({ error: result.stderr?.trim() || '处理失败' });
  }
  try {
    return res.json(JSON.parse(result.stdout));
  } catch {
    return res.status(500).json({ error: '脚本输出格式错误' });
  }
};

// 错法清单（防新造标签）
router.get('/patterns', (req, res) => {
  ok(res, run(['--list']));
});

// 弱点模式统计：GET /api/learner/error-patterns/stats?days=30
router.get('/stats', (req, res) => {
  const days = String(req.query.days || '30');
  ok(res, run(['--stats', '--days', days]));
});

// 已有防错特训卷列表
router.get('/packs', (req, res) => {
  const packs = db.prepare(`
    SELECT p.id, p.title, p.source_session_id, p.reason_summary, p.created_at,
           COUNT(i.id) AS item_count,
           (SELECT MAX(s.ended_at) FROM practice_sessions s WHERE s.redo_pack_id = p.id) AS last_completed_at,
           (SELECT s.id FROM practice_sessions s WHERE s.redo_pack_id = p.id AND s.ended_at IS NOT NULL
             ORDER BY s.ended_at DESC LIMIT 1) AS last_session_id
      FROM redo_packs p LEFT JOIN redo_pack_items i ON i.pack_id = p.id
     WHERE p.title LIKE '防错特训-%'
     GROUP BY p.id ORDER BY p.created_at DESC
  `).all();
  res.json(packs);
});

// 生成防错特训卷：POST /api/learner/error-patterns/packs
//   body: { pattern, count?, title? }
router.post('/packs', (req, res) => {
  const body = req.body || {};
  const args = ['--build-pack', '--pattern', String(body.pattern || '')];
  if (body.count) args.push('--count', String(Number(body.count) || 20));
  if (body.title) args.push('--title', String(body.title));
  ok(res, run(args));
});

export default router;
