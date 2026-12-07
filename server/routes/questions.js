import { Router } from 'express';
import db from '../db.js';
import { unlinkDraftsOfSessions } from './practice.js';
import { batchKnowledge, knowledgeCounts } from '../batchKnowledge.js';
import { batchDossiers } from '../politicsDossiers.js';
import { parseSqliteTime, sqliteTimeIso } from '../../src/sqliteTime.js';
import { normalizeAnswer, judgeOptions } from '../../src/answers.js';
import { orderLikeGd2026 } from '../../src/aiPractice/dailyPaperOrder.js';

const router = Router();

// JSON 字段列表：需要从字符串反序列化的列
const JSON_COLS = ['options', 'stem_images', 'explanation_images', 'tags', 'source_evidence'];

const parseQuestion = (row) => {
  if (!row) return row;
  const out = { ...row };
  for (const col of JSON_COLS) {
    if (typeof out[col] === 'string') {
      try { out[col] = JSON.parse(out[col]); } catch { out[col] = []; }
    }
  }
  out.correct_answer = normalizeAnswer(out.correct_answer, out.question_type);
  if (out.question_type === 'judge') out.options = judgeOptions(out.options);
  return out;
};

const parseJson = (v, fallback) => {
  if (typeof v !== 'string') return v ?? fallback;
  try { return JSON.parse(v); } catch { return fallback; }
};

const attachMaterials = (rows) => {
  const ids = [...new Set(rows.map((r) => r.material_id).filter(Boolean))];
  const matMap = new Map();
  if (ids.length) {
    const mats = db
      .prepare(`SELECT id, content, images FROM materials WHERE id IN (${ids.map(() => '?').join(',')})`)
      .all(...ids);
    for (const m of mats) {
      matMap.set(m.id, { id: m.id, content: m.content, images: parseJson(m.images, []) });
    }
  }
  return rows.map((row) => {
    const q = parseQuestion(row);
    const mat = q.material_id ? matMap.get(q.material_id) : null;
    if (mat) q.material = mat;
    return q;
  });
};

const MAX_FAVORITE_TIP = 2000;

router.get('/favorites', (_req, res) => {
  const rows = db.prepare(`
    SELECT q.*, f.created_at AS favorited_at, COALESCE(f.tip, '') AS favorite_tip
    FROM question_favorites f JOIN questions q ON q.id = f.question_id
    ORDER BY f.created_at DESC, f.question_id DESC
  `).all();
  res.json({ items: attachMaterials(rows) });
});

router.route('/:id/favorite')
  .all((req, res, next) => {
    const id = Number(req.params.id);
    if (!/^\d+$/.test(req.params.id) || !Number.isSafeInteger(id) || id < 1) {
      return res.status(400).json({ error: '题目编号无效' });
    }
    if (!db.prepare('SELECT id FROM questions WHERE id = ?').get(id)) {
      return res.status(404).json({ error: '题目不存在' });
    }
    next();
  })
  .get((req, res) => {
    const saved = db.prepare('SELECT tip FROM question_favorites WHERE question_id = ?').get(req.params.id);
    res.json({ favorited: Boolean(saved), tip: saved?.tip || '' });
  })
  .put((req, res) => {
    const hasTip = req.body && Object.prototype.hasOwnProperty.call(req.body, 'tip');
    if (hasTip) {
      if (typeof req.body.tip !== 'string') {
        return res.status(400).json({ error: 'Tips 必须是文本' });
      }
      const tip = req.body.tip.slice(0, MAX_FAVORITE_TIP);
      db.prepare(`
        INSERT INTO question_favorites (question_id, tip) VALUES (?, ?)
        ON CONFLICT(question_id) DO UPDATE SET tip = excluded.tip
      `).run(req.params.id, tip);
      return res.json({ favorited: true, tip });
    }
    db.prepare('INSERT OR IGNORE INTO question_favorites (question_id) VALUES (?)').run(req.params.id);
    const saved = db.prepare('SELECT tip FROM question_favorites WHERE question_id = ?').get(req.params.id);
    res.json({ favorited: true, tip: saved?.tip || '' });
  })
  .delete((req, res) => {
    db.prepare('DELETE FROM question_favorites WHERE question_id = ?').run(req.params.id);
    res.json({ favorited: false, tip: '' });
  });

// ─────────────────────────────────────────────
// GET /api/questions
//   ?category=   ?sub_category=   ?batch_id=
//   ?random=1    ?limit=30
// ─────────────────────────────────────────────

const isDailyBatch = (batchId) => String(batchId || '').startsWith('daily-');
const isFigurePack = (batchId) => /(?:^|-)tuxing(?:-|$)|图形题目/.test(String(batchId || ''));
const paperBlob = (q) => `${q.sub_category || ''}${JSON.stringify(q.tags || [])}`;
const paperRank = (q, batchId = '') => {
  const cat = String(q.category || '');
  const blob = paperBlob(q);
  if (isFigurePack(batchId) || cat === '图形题目') {
    if (blob.includes('图形推理') || blob.includes('六面体') || blob.includes('空间')) return 1;
    if (cat === '科学推理' || blob.includes('科学推理')) return 2;
    return 3;
  }
  if (cat === '数量关系') return blob.includes('数字推理') ? 1 : 2;
  if (cat === '判断推理') {
    if (blob.includes('科学推理')) return 3;
    if (blob.includes('图形推理')) return 1;
    return 2;
  }
  if (cat === '言语理解与表达') return blob.includes('逻辑填空') ? 1 : 2;
  return 0;
};
const sortDailyPaper = (items, batchId = '') => orderLikeGd2026([...items].sort((a, b) =>
  paperRank(a, batchId || a.batch_id) - paperRank(b, batchId || b.batch_id)
  || (a.material_id || 0) - (b.material_id || 0)
  || a.id - b.id
));

router.get('/', (req, res) => {
  const { category, sub_category, batch_id, random, limit } = req.query;
  const lim = Math.min(200, Math.max(1, parseInt(limit) || 30));

  const where = [];
  const params = [];

  if (category) { where.push('category = ?'); params.push(category); }
  if (sub_category) { where.push('sub_category = ?'); params.push(sub_category); }
  if (batch_id) { where.push('batch_id = ?'); params.push(batch_id); }

  const clause = where.length ? `WHERE ${where.join(' AND ')}` : '';
  const grouped = batch_id && db
    .prepare('SELECT 1 AS x FROM questions WHERE batch_id = ? AND material_id IS NOT NULL LIMIT 1')
    .get(batch_id);
  // 资料分析一组材料绑多题：乱序会把同一份材料拆开，左边跟着跳。
  const daily = isDailyBatch(batch_id);
  // 数量关系的配比卷（数字推理+数学运算同卷）按真题题序出，不随机打乱；专项仍可随机。
  const quantityPaper = Boolean(batch_id) && db
    .prepare("SELECT COUNT(DISTINCT CASE WHEN tags LIKE '%数字推理%' THEN 'dr' ELSE 'other' END) AS n FROM questions WHERE batch_id = ?")
    .get(batch_id).n > 1;
  const order = grouped || daily
    ? 'ORDER BY material_id, id'
    : random === '1' && !quantityPaper ? 'ORDER BY RANDOM()' : 'ORDER BY id ASC';

  const rows = db
    .prepare(
      `SELECT id, external_id, category, sub_category, question_type,
              content, stem_images, options, correct_answer, explanation,
              explanation_images, difficulty, tags, source, year, region,
              material_id, batch_id, source_evidence
       FROM questions ${clause} ${order} LIMIT ?`,
    )
    .all(...params, lim);

  let items = attachMaterials(rows);
  items = daily ? sortDailyPaper(items, batch_id) : orderLikeGd2026(items);
  res.json({ items, total: items.length });
});

// ─────────────────────────────────────────────
// GET /api/questions/meta/categories
//   返回 [{category, sub_category, count}]
// ─────────────────────────────────────────────
router.get('/meta/categories', (_req, res) => {
  const rows = db
    .prepare(
      `SELECT category, sub_category, COUNT(*) AS count
       FROM questions
       GROUP BY category, sub_category
       ORDER BY category, sub_category`,
    )
    .all();
  res.json(rows);
});

// ─────────────────────────────────────────────
// GET /api/questions/generation-queue
//   正在出的题，以及 10 分钟内结束的。进度超过 30 分钟没更新标为 stale。
// ─────────────────────────────────────────────
const QUEUE_STALE_MS = 30 * 60 * 1000;

router.get('/generation-queue', (req, res) => {
  const batch = req.query.batch_id;
  if (batch != null && (typeof batch !== 'string' || !batch.trim() || batch.length > 200)) {
    return res.status(400).json({ error: 'invalid batch_id' });
  }
  const rows = db.prepare(
    `SELECT batch_id, module, title, planned_count, passed_count, round_no,
            stage, detail, progress, status, error, started_at, updated_at, finished_at
       FROM generation_jobs
      WHERE ${batch ? 'batch_id = ?' : "(status = 'running' OR finished_at >= datetime('now', '-10 minutes'))"}
      ORDER BY CASE status WHEN 'running' THEN 0 WHEN 'failed' THEN 1 ELSE 2 END,
               updated_at DESC`,
  ).all(...(batch ? [batch] : []));
  res.json(rows.map((row) => {
    const updated = parseSqliteTime(row.updated_at);
    const started = sqliteTimeIso(row.started_at);
    const updatedAt = sqliteTimeIso(row.updated_at);
    const finished = sqliteTimeIso(row.finished_at);
    return {
      ...row,
      ...(started ? { started_at: started } : {}),
      ...(updatedAt ? { updated_at: updatedAt } : {}),
      finished_at: finished || null,
      stale: row.status === 'running' && Number.isFinite(updated) && Date.now() - updated > QUEUE_STALE_MS,
    };
  }));
});

// ─────────────────────────────────────────────
// GET /api/questions/meta/batches
//   返回 [{batch_id, source, count, done_count, correct_count, last_answered_at, last_session_id}]
//   last_session_id: 最近一次已交卷的练习，前端拿它判定「点进去是开做还是复盘」
//   done_count: 曾经作答过的不重复题目数
//   correct_count: 累计答对次数（含重复刷）
//   last_answered_at: 最近一次作答时间
// ─────────────────────────────────────────────
router.get('/meta/batches', (req, res) => {
  const includeScheduled = ['1', 'true'].includes(String(req.query.include_scheduled || '').toLowerCase());
  const module = req.query.module ? String(req.query.module) : null;
  const date = req.query.date ? String(req.query.date) : null;
  if (date && !/^\d{4}-\d{2}-\d{2}$/.test(date)) return res.status(400).json({ error: 'date must be YYYY-MM-DD' });
  const where = [includeScheduled ? '1 = 1' : 'b.count > 0'];
  const params = [];
  if (module) { where.push('COALESCE(r.module, b.category) = ?'); params.push(module); }
  const planDate = `COALESCE(r.plan_date, CASE WHEN substr(b.batch_id, 1, 8) GLOB '[0-9][0-9][0-9][0-9][0-9][0-9][0-9][0-9]' THEN substr(b.batch_id, 1, 4) || '-' || substr(b.batch_id, 5, 2) || '-' || substr(b.batch_id, 7, 2) END, date(b.created_at, '+8 hours'))`;
  if (date) { where.push(`${planDate} = ?`); params.push(date); }
  const rows = db.prepare(
    `WITH question_batches AS (
       SELECT q.batch_id, MAX(q.source) AS source, MAX(q.category) AS category,
              MAX(q.created_at) AS created_at, COUNT(DISTINCT q.id) AS count,
              COUNT(DISTINCT pa.question_id) AS done_count,
              COALESCE(SUM(pa.is_correct), 0) AS correct_count,
              COUNT(pa.id) AS attempt_count, MAX(pa.answered_at) AS last_answered_at
         FROM questions q LEFT JOIN practice_answers pa ON pa.question_id = q.id
        WHERE q.batch_id IS NOT NULL AND q.batch_id != '' GROUP BY q.batch_id
     ), batch_ids AS (
       SELECT batch_id FROM question_batches UNION
       SELECT batch_id FROM ai_daily_batch_runs WHERE batch_id IS NOT NULL AND batch_id != '' AND status != 'deleted'
     ), batches AS (
       SELECT ids.batch_id, qb.source, qb.category, qb.created_at,
              COALESCE(qb.count, 0) AS count, COALESCE(qb.done_count, 0) AS done_count,
              COALESCE(qb.correct_count, 0) AS correct_count,
              COALESCE(qb.attempt_count, 0) AS attempt_count, qb.last_answered_at
         FROM batch_ids ids LEFT JOIN question_batches qb ON qb.batch_id = ids.batch_id
     )
     SELECT b.batch_id, COALESCE(b.source, r.source) AS source, b.count, b.done_count,
            b.correct_count, b.attempt_count, b.last_answered_at,
            (SELECT ps.id FROM practice_sessions ps WHERE ps.category = b.batch_id AND ps.ended_at IS NOT NULL AND ps.total > 0 AND ps.audit_of_session_id IS NULL ORDER BY ps.ended_at DESC LIMIT 1) AS last_session_id,
            COALESCE(b.category, r.module) AS category, COALESCE(r.module, b.category) AS module,
            ${planDate} AS plan_date, r.plan_date AS daily_plan_date,
            COALESCE(b.created_at, r.imported_at, r.created_at) AS created_at,
            COALESCE(r.status, 'imported') AS status,
            r.error AS error_message
       FROM batches b LEFT JOIN ai_daily_batch_runs r ON r.id = (
         SELECT ar.id FROM ai_daily_batch_runs ar WHERE ar.batch_id = b.batch_id ORDER BY ar.plan_date DESC, ar.id DESC LIMIT 1
       ) WHERE ${where.join(' AND ')}
       ORDER BY COALESCE(b.last_answered_at, r.imported_at, b.created_at, r.created_at) DESC`,
  ).all(...params);
  const knowledge = knowledgeCounts(db);
  res.json(rows.map((row) => {
    const createdAt = sqliteTimeIso(row.created_at);
    const lastAnswered = sqliteTimeIso(row.last_answered_at);
    return {
      ...row,
      knowledge_count: knowledge.get(row.batch_id) || 0,
      ...(createdAt ? { created_at: createdAt } : {}),
      ...(lastAnswered ? { last_answered_at: lastAnswered } : {}),
    };
  }));
});

// ─────────────────────────────────────────────
// GET /api/questions/batch/:batchId/knowledge
//   考点预热：这套题考了哪些三级知识点、各几题；每日复习卷带选点原因
//   政治/常识题组另带 dossiers：命中的文件、会议、事件（可点开档案页）
//   → { batch_id, total, points: [{ tag, title, count, reason }], plan, dossiers }
// ─────────────────────────────────────────────
router.get('/batch/:batchId/knowledge', (req, res) => {
  const result = batchKnowledge(db, req.params.batchId);
  if (!result) return res.status(404).json({ error: '题组不存在或还没有题目' });
  res.set('Cache-Control', 'no-store').json({ ...result, dossiers: batchDossiers(db, req.params.batchId) });
});

// ─────────────────────────────────────────────
// DELETE /api/questions/batch/:batchId
//   删掉整个题组（测试出的题组用）。
//   questions 一删，practice_answers 靠 FK ON DELETE CASCADE 跟着走；
//   本批次的 practice_sessions（category 存的就是 batch_id）也一并清掉，
//   否则批次列表没了但会话记录还挂着。
//   → { ok, deleted_questions, deleted_sessions }
// ─────────────────────────────────────────────
const deleteBatchById = (batchId) => {
  const { c: qCount } = db
    .prepare('SELECT COUNT(*) AS c FROM questions WHERE batch_id = ?')
    .get(batchId);
  const { c: runCount } = db
    .prepare('SELECT COUNT(*) AS c FROM ai_daily_batch_runs WHERE batch_id = ?')
    .get(batchId);
  if (!qCount && !runCount) return null;

  const sessionIds = db
    .prepare('SELECT id FROM practice_sessions WHERE category = ?')
    .all(batchId)
    .map((r) => r.id);
  unlinkDraftsOfSessions(sessionIds);

  return db.transaction(() => {
    const s = db.prepare('DELETE FROM practice_sessions WHERE category = ?').run(batchId);
    const q = db.prepare('DELETE FROM questions WHERE batch_id = ?').run(batchId);
    db.prepare('DELETE FROM materials WHERE batch_id = ?').run(batchId);
    db.prepare("UPDATE ai_daily_batch_runs SET status='deleted', error=NULL, updated_at=datetime('now') WHERE batch_id=?").run(batchId);
    return { sessions: s.changes, questions: q.changes };
  })();
};

router.delete('/batch/:batchId', (req, res) => {
  const batchId = String(req.params.batchId || '');
  if (!batchId) return res.status(400).json({ error: 'batch_id required' });
  const out = deleteBatchById(batchId);
  if (!out) return res.status(404).json({ error: 'batch not found' });
  res.json({ ok: true, deleted_questions: out.questions, deleted_sessions: out.sessions });
});

router.post('/batches/delete', (req, res) => {
  const ids = [...new Set(
    (Array.isArray(req.body?.batch_ids) ? req.body.batch_ids : [])
      .map((id) => String(id || '').trim())
      .filter(Boolean),
  )];
  if (!ids.length) return res.status(400).json({ error: 'batch_ids required' });
  if (ids.length > 200) return res.status(400).json({ error: '一次最多删除 200 组' });

  let questions = 0;
  let sessions = 0;
  const deleted = [];
  const missing = [];
  for (const batchId of ids) {
    const out = deleteBatchById(batchId);
    if (!out) {
      missing.push(batchId);
      continue;
    }
    deleted.push(batchId);
    questions += out.questions;
    sessions += out.sessions;
  }
  if (!deleted.length) return res.status(404).json({ error: 'batch not found' });
  res.json({
    ok: true,
    deleted_batches: deleted.length,
    deleted_questions: questions,
    deleted_sessions: sessions,
    missing,
  });
});

// ─────────────────────────────────────────────
// GET /api/questions/meta/history?batch_id=
//   某批次内每道题的历史作答摘要
//   → { <question_id>: { attempts, wrong, last_correct, last_answer, last_at } }
//   做题页用来显示「这题你上次做错了」
// ─────────────────────────────────────────────
router.get('/meta/history', (req, res) => {
  const { batch_id } = req.query;
  if (!batch_id) return res.status(400).json({ error: 'batch_id required' });

  const rows = db
    .prepare(
      `SELECT
         pa.question_id,
         COUNT(*)                                  AS attempts,
         SUM(CASE WHEN pa.is_correct = 0 AND pa.user_answer != '' THEN 1 ELSE 0 END) AS wrong,
         MAX(pa.answered_at)                       AS last_at
       FROM practice_answers pa
       JOIN questions q ON q.id = pa.question_id
       WHERE q.batch_id = ?
       GROUP BY pa.question_id`,
    )
    .all(String(batch_id));

  // 每题最近一次的作答明细（用子查询取 max(id) 那条，id 单调递增即时间序）
  const lastRows = db
    .prepare(
      `SELECT pa.question_id, pa.user_answer, pa.is_correct
       FROM practice_answers pa
       JOIN questions q ON q.id = pa.question_id
       WHERE q.batch_id = ?
         AND pa.id = (
           SELECT MAX(p2.id) FROM practice_answers p2 WHERE p2.question_id = pa.question_id
         )`,
    )
    .all(String(batch_id));

  const lastById = new Map(lastRows.map((r) => [r.question_id, r]));

  const out = {};
  for (const r of rows) {
    const last = lastById.get(r.question_id);
    out[r.question_id] = {
      attempts: r.attempts,
      wrong: r.wrong,
      last_at: r.last_at,
      last_answer: last?.user_answer ?? null,
      last_correct: last ? !!last.is_correct : null,
    };
  }
  res.json(out);
});

export default router;
