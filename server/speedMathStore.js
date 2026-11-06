import fs from 'node:fs';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import { createSpeedPaper, gradeSpeedAnswer, answerText } from './speedMath.js';

const fail = (message, status = 400) => { throw Object.assign(new Error(message), { status }); };
const atomicWrite = (file, content) => {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const tmp = `${file}.${randomUUID()}.tmp`;
  try { fs.writeFileSync(tmp, content); fs.renameSync(tmp, file); }
  finally { fs.rmSync(tmp, { force: true }); }
};
const safeText = (v, max) => typeof v === 'string' && v.length <= max;

export function createSpeedStore(db, { dataDir, reviewDir }) {
  db.exec(`CREATE TABLE IF NOT EXISTS speed_math_sessions (
    id TEXT PRIMARY KEY, title TEXT NOT NULL, paper TEXT NOT NULL, draft TEXT NOT NULL,
    checked_groups TEXT NOT NULL DEFAULT '[]', revision INTEGER NOT NULL DEFAULT 0,
    created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP, ended_at TEXT,
    profile_reviewed_at TEXT, comment_path TEXT, parent_id TEXT REFERENCES speed_math_sessions(id), validation_result TEXT
  )`);
  if (!db.prepare('PRAGMA table_info(speed_math_sessions)').all().some(c => c.name === 'validation_result')) db.exec('ALTER TABLE speed_math_sessions ADD COLUMN validation_result TEXT');
  const get = (id) => {
    const row = db.prepare('SELECT * FROM speed_math_sessions WHERE id=?').get(id);
    if (!row) fail('速算场次不存在', 404);
    return { ...row, paper: JSON.parse(row.paper), draft: JSON.parse(row.draft), checked_groups: JSON.parse(row.checked_groups) };
  };
  const summary = (s) => ({
    id: s.id, title: s.title, focus: s.paper.focus, source: s.paper.source,
    created_at: s.created_at, ended_at: s.ended_at, profile_reviewed_at: s.profile_reviewed_at,
    parent_id: s.parent_id, validation_result: s.validation_result, count: s.paper.questions.length, elapsed_ms: s.draft.elapsed_ms,
    correct: s.ended_at ? s.paper.questions.filter(q => gradeSpeedAnswer(q, s.draft.answers[q.id])).length : null,
    status: !s.ended_at ? 'draft' : s.profile_reviewed_at ? 'reviewed' : 'submitted',
  });
  const out = (s) => ({
    ...summary(s), revision: s.revision, checked_groups: s.checked_groups, draft: s.draft,
    questions: s.paper.questions.map(q => ({
      id: q.id, type: q.type, group: q.group, prompt: q.prompt, requirement: q.requirement, unit: q.unit,
      choices: q.relation ? ['超过', '不超过'] : null,
      ...(s.ended_at || s.checked_groups.includes(q.group) ? {
        answer: answerText(q), method: q.method, correct: gradeSpeedAnswer(q, s.draft.answers[q.id]),
      } : {}),
    })),
  });
  const validateDraft = (s, body) => {
    if (!body || typeof body !== 'object' || Array.isArray(body)) fail('草稿格式不合法');
    const answers = {}, notes = {}, strokes = {}, group_elapsed = {};
    let points = 0;
    for (const q of s.paper.questions) {
      const answer = body.answers?.[q.id] ?? '', note = body.notes?.[q.id] ?? '';
      if (!safeText(answer, 100) || !safeText(note, 2000)) fail('答案或备注过长');
      answers[q.id] = answer;
      notes[q.id] = note;
      const ink = body.strokes?.[q.id] ?? [];
      if (!Array.isArray(ink) || ink.length > 2000) fail('草稿笔画过多');
      strokes[q.id] = ink.map(stroke => {
        if (!stroke || !['pen', 'er', 'hl'].includes(stroke.k) || !/^#[0-9a-f]{6}$/i.test(stroke.c || '') || !Array.isArray(stroke.pts) || !stroke.pts.length) fail('笔画格式不合法');
        points += stroke.pts.length;
        if (points > 120000) fail('草稿过大，请分成较短训练');
        return { k: stroke.k, c: stroke.c, surface: q.id, pts: stroke.pts.map(pt => {
          if (!Array.isArray(pt) || pt.length !== 3 || !pt.every(Number.isFinite) || pt[0] < -1 || pt[0] > 3 || pt[1] < -1 || pt[1] > 12 || pt[2] < 0 || pt[2] > 1) fail('笔画坐标不合法');
          return pt;
        }) };
      });
      if (s.checked_groups.includes(q.group)) {
        answers[q.id] = s.draft.answers[q.id];
        notes[q.id] = s.draft.notes[q.id];
        strokes[q.id] = s.draft.strokes[q.id];
      }
    }
    for (let g = 0; g < s.paper.questions.length / 4; g++) {
      const ms = body.group_elapsed?.[g] ?? 0;
      if (!Number.isInteger(ms) || ms < 0 || ms > 86400000) fail('计时不合法');
      group_elapsed[g] = Math.max(s.draft.group_elapsed?.[g] || 0, ms);
    }
    const page = body.page ?? 0;
    if (!Number.isInteger(page) || page < 0 || page >= s.paper.questions.length / 4) fail('页码不合法');
    return { answers, notes, strokes, group_elapsed, page, elapsed_ms: Object.values(group_elapsed).reduce((a, b) => a + b, 0) };
  };
  const checkRevision = (s, revision) => {
    if (s.ended_at) fail('已交卷，不能修改', 409);
    if (revision !== s.revision) fail('此场次已在其他页面更新，请保留本地草稿并重新打开', 409);
  };
  const save = (id, body, { checkGroup, submit = false } = {}) => db.transaction(() => {
    const s = get(id);
    if (submit && s.ended_at) return out(s);
    checkRevision(s, body?.revision);
    const draft = validateDraft(s, body.draft);
    const checked = [...s.checked_groups];
    if (checkGroup != null) {
      if (!Number.isInteger(checkGroup) || checkGroup < 0 || checkGroup >= s.paper.questions.length / 4) fail('分组不存在');
      if (!checked.includes(checkGroup)) checked.push(checkGroup);
    }
    db.prepare(`UPDATE speed_math_sessions SET draft=?, checked_groups=?, revision=revision+1,
      ended_at=CASE WHEN ? THEN CURRENT_TIMESTAMP ELSE ended_at END WHERE id=?`)
      .run(JSON.stringify(draft), JSON.stringify(checked), submit ? 1 : 0, id);
    return out(get(id));
  })();
  const report = (id) => {
    const s = get(id);
    if (!s.ended_at) fail('请先交卷', 409);
    const lines = [`# 速算练习复盘：${s.title}`, '', `- 场次：${s.id}`, `- 来源：${s.paper.source}`,
      `- 正确：${summary(s).correct}/${s.paper.questions.length}`, `- 有效组计时合计：${Math.round(s.draft.elapsed_ms / 1000)}秒（无逐题计时；暂停、后台停留不计入）`,
      `- 复盘封存：${s.profile_reviewed_at || '待复盘'}`, `- 新题验收来源：${s.parent_id || '无'}`, '',
      '纯算式成绩仅作为计算技能证据，不能直接认定资料分析考点掌握。分组看过答案后不再修改该组作答。', ''];
    for (const q of s.paper.questions) {
      const imagePath = path.join(dataDir, 'drafts', `${id}-${q.id}.jpg`);
      lines.push(`### ${q.id.slice(1).padStart(2, '0')} · ${q.prompt}`, '', q.requirement,
        `你的答案：${s.draft.answers[q.id] || '未作答'}；标准结果：${answerText(q)}${q.unit}；判分：${gradeSpeedAnswer(q, s.draft.answers[q.id]) ? '正确' : '错误/空题'}`,
        `第${q.group + 1}组用时：${Math.round((s.draft.group_elapsed[q.group] || 0) / 1000)}秒（不能拆分为逐题用时）`, '',
        `计算参考：${q.method}`, '', `用户备注：${s.draft.notes[q.id] || '无'}`, '',
        fs.existsSync(imagePath) ? `![本题手写草稿](${imagePath})` : s.draft.strokes[q.id]?.length ? '有矢量草稿，尚无图片；不得猜测笔迹内容。可在练习页补存草稿图片。' : '本题无手写草稿', '');
    }
    const report_path = path.join(reviewDir, `${id}-report.md`), markdown = lines.join('\n');
    atomicWrite(report_path, markdown);
    return { report_path, markdown, session: summary(s) };
  };
  return {
    get: id => out(get(id)),
    list: () => db.prepare('SELECT id FROM speed_math_sessions ORDER BY created_at DESC, rowid DESC LIMIT 100').all().map(row => summary(get(row.id))),
    create: (options = {}) => {
      let parent = null;
      if (options.parent_id) {
        parent = get(options.parent_id);
        if (!parent.profile_reviewed_at) fail('先完成来源场次的复盘，再生成新题验收', 409);
      }
      const id = randomUUID(), paper = createSpeedPaper({ seed: options.seed || id, focus: options.focus || parent?.paper.focus || 'mixed', count: options.count ?? 12 });
      if (parent) {
        const old = new Set(parent.paper.questions.map(q => q.prompt));
        if (paper.questions.some(q => old.has(q.prompt))) fail('验收题与来源重复，请重新生成');
      }
      const draft = { answers: {}, notes: {}, strokes: {}, group_elapsed: {}, elapsed_ms: 0, page: 0 };
      db.prepare('INSERT INTO speed_math_sessions (id,title,paper,draft,parent_id) VALUES (?,?,?,?,?)')
        .run(id, paper.title, JSON.stringify(paper), JSON.stringify(draft), parent?.id || null);
      return out(get(id));
    },
    save, report,
    saveImages: (id, images) => {
      const s = get(id);
      if (!s.ended_at || s.profile_reviewed_at) fail('仅未复盘的已交卷场次可以补存图片', 409);
      if (!images || typeof images !== 'object') fail('图片格式不合法');
      const files = [];
      for (const [qid, value] of Object.entries(images)) {
        if (!s.paper.questions.some(q => q.id === qid) || !s.draft.strokes[qid]?.length || typeof value !== 'string' || value.length > 1400000 || !/^data:image\/jpeg;base64,[A-Za-z0-9+/]+={0,2}$/.test(value)) fail('草稿图片不合法');
        const bytes = Buffer.from(value.split(',')[1], 'base64');
        if (bytes[0] !== 0xff || bytes[1] !== 0xd8 || bytes.at(-2) !== 0xff || bytes.at(-1) !== 0xd9) fail('图片不是JPEG');
        files.push([path.join(dataDir, 'drafts', `${id}-${qid}.jpg`), bytes]);
      }
      for (const [file, bytes] of files) atomicWrite(file, bytes);
      return { ok: true };
    },
    imageFile: (id, qid) => {
      const s = get(id);
      if (!s.paper.questions.some(q => q.id === qid)) fail('题目不存在', 404);
      const file = path.join(dataDir, 'drafts', `${id}-${qid}.jpg`);
      if (!fs.existsSync(file)) fail('图片不存在', 404);
      return file;
    },
    seal: (id, comment, verdict = null) => {
      const s = get(id);
      if (!s.ended_at) fail('请先交卷', 409);
      const file = path.resolve(comment || '');
      if (path.basename(file) !== `${id}-comment.md` || !file.startsWith(path.resolve(reviewDir) + path.sep) || !fs.existsSync(file) || !fs.realpathSync(file).startsWith(fs.realpathSync(reviewDir) + path.sep) || !fs.readFileSync(file, 'utf8').trim()) fail('请先把本场点评正文保存到速算复盘目录');
      if (verdict !== null && (!s.parent_id || !['pass', 'needs_work'].includes(verdict))) fail('仅验收场次可标记pass或needs_work');
      db.prepare('UPDATE speed_math_sessions SET profile_reviewed_at=COALESCE(profile_reviewed_at,CURRENT_TIMESTAMP),comment_path=?,validation_result=COALESCE(?,validation_result) WHERE id=?').run(file, verdict, id);
      report(id);
      return out(get(id));
    },
    comment: id => {
      const s = get(id);
      return s.comment_path ? fs.readFileSync(s.comment_path, 'utf8') : '';
    },
  };
}
