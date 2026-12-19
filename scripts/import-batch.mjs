#!/usr/bin/env node
// scripts/import-batch.mjs
// 用法: node scripts/import-batch.mjs <batch-dir>
// 会先跑校验，通过后把题目写入 SQLite、把图片复制到 public/q-images/<batch_id>/

import fs from 'node:fs';
import { normalizeAnswer, judgeOptions } from '../src/answers.js';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath, pathToFileURL } from 'node:url';

import db from '../server/db.js'; // 自动跑 schema / migration
import { isBlindSolveBatch, resolveCanonicalTag, validateBatch } from './validate-batch.mjs';
import { isHeliumBatch } from './full-ratio-5.mjs';
import { yanyuSubtype } from './yanyu-5.mjs';
import { ziliaoSubtype } from './ziliao-5.mjs';
import {
  DAILY_SLUG,
  moduleFromBatchId,
  stampDailySource,
} from '../src/aiPractice/practiceModules.js';

export { DAILY_SLUG, stampDailySource };

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '..');
const PUBLIC_IMG_ROOT = path.join(ROOT, 'public', 'q-images');

const toImgPublicPath = (batchId, rel) =>
  `/q-images/${batchId}/${path.basename(rel)}`;

function copyImages(batchDir, batchId, questions, materials) {
  const destDir = path.join(PUBLIC_IMG_ROOT, batchId);

  const collect = (arr) => (Array.isArray(arr) ? arr : []);
  const all = new Set();
  for (const q of questions || []) {
    collect(q.stem_images).forEach((p) => all.add(p));
    collect(q.explanation_images).forEach((p) => all.add(p));
    for (const opt of q.options || []) collect(opt.images).forEach((p) => all.add(p));
  }
  for (const m of materials || []) collect(m.images).forEach((p) => all.add(p));

  if (!all.size) return 0;
  fs.mkdirSync(destDir, { recursive: true });
  let copied = 0;
  for (const rel of all) {
    const src = path.join(batchDir, rel);
    const dst = path.join(destDir, path.basename(rel));
    fs.copyFileSync(src, dst);
    copied++;
  }
  return copied;
}

// 把 JSON 里的相对路径数组改写为绝对 public 路径
const rewrite = (batchId, arr) =>
  Array.isArray(arr) && arr.length ? arr.map((p) => toImgPublicPath(batchId, p)) : null;

// 出题 JSON 里 LaTeX 命令常被多层转义成 \\frac / \\% / \\sqrt。
// KaTeX 会把 \\ 当换行命令渲染成乱码，入库前把连续反斜杠折叠成单个：
// \\frac -> \frac、\\% -> \%、\\sqrt -> \sqrt（后跟非空白即折叠）。
function normalizeLatex(text) {
  return String(text ?? '').replace(/\\{2,}(?=[^ \t\n\r])/g, '\\');
}

function resolvedTags(q) {
  const tags = Array.isArray(q.tags)
    ? q.tags.map((tag) => String(tag).trim()).filter(Boolean)
    : [];
  const base = tags.length
    ? tags
    : (() => {
        const fallback = String(q.knowledge_point || '').trim();
        if (fallback) return [fallback];
        return Array.isArray(q.knowledge_points)
          ? q.knowledge_points.map((tag) => String(tag).trim()).filter(Boolean)
          : [];
      })();
  if (!base.length) return base;
  const resolved = resolveCanonicalTag(base[0]);
  if (resolved && resolved.aliased) {
    return [resolved.canonicalTag, ...base.slice(1).filter((t) => t !== resolved.canonicalTag)];
  }
  return base;
}

function importSubCategory(manifest, q) {
  const current = q.sub_category ?? null;
  if (current || !isHeliumBatch(manifest) || !['言语理解与表达', '资料分析'].includes(q.category)) {
    return current;
  }
  const tag = resolveCanonicalTag(q.tags?.[0])?.parsed;
  if (tag?.module === q.category) {
    const subtype = q.category === '资料分析' ? ziliaoSubtype : yanyuSubtype;
    const sub = subtype(tag.l2, tag.l3);
    if (sub) return sub;
  }
  console.warn(`⚠ ${q.external_id} 无法从 tags[0] 推导 sub_category，保留原值`);
  return current;
}

function verifyGenerationContexts(manifest, questions) {
  // collected / manual / 真题包跳过参考包反查；只有 ai-generated 才核验 generation context
  if (manifest.kind !== 'ai-generated') return [];
  const generation = manifest.generation || {};
  if (isBlindSolveBatch(manifest) && !generation.generation_contexts?.length
      && !generation.evaluation_contexts?.length) return [];
  const groups = [
    {
      role: 'generate',
      contexts: generation.generation_contexts || [],
    },
    {
      role: 'evaluate',
      contexts: (generation.evaluation_contexts || []).filter(
        (item) => /^refctx-[a-f0-9]{32}$/.test(String(item?.context_id || '')),
      ),
    },
  ];
  const isZhenti = (question) =>
    question?.origin === 'zhenti' || String(question?.external_id || '').startsWith('zhenti-');
  const questionIds = new Set(
    (questions || [])
      .filter((question) => !isZhenti(question))
      .map((question) => question.external_id),
  );
  if (questionIds.size === 0) return [];
  const getContext = db.prepare(`
    SELECT context_id, role, digest_version, reference_ids, batch_id
      FROM reference_context_runs
     WHERE context_id = ?
  `);

  const contextIds = [];
  for (const group of groups) {
    const covered = new Set();
    for (const ref of group.contexts) {
      for (const questionId of ref.question_ids || []) {
        if (!questionIds.has(questionId)) {
          throw new Error(`参考包 ${ref.context_id} 绑定了批次中不存在的题: ${questionId}`);
        }
        covered.add(questionId);
      }
      const row = getContext.get(ref.context_id);
      if (!row) {
        throw new Error(`参考包不存在或未由 reference_style.py 生成: ${ref.context_id}`);
      }
      if (row.role !== group.role) {
        throw new Error(
          `参考包 ${ref.context_id} 角色应为 ${group.role}，实际为 ${row.role}`,
        );
      }
      if (row.digest_version !== generation.style_marker) {
        throw new Error(`参考包 ${ref.context_id} 的内化版本与 manifest 不一致`);
      }
      let recorded;
      try { recorded = JSON.parse(row.reference_ids); } catch { recorded = []; }
      if (JSON.stringify(recorded) !== JSON.stringify(ref.reference_ids)) {
        throw new Error(`参考包 ${ref.context_id} 的题目 ID 与 manifest 不一致`);
      }
      if (row.batch_id && row.batch_id !== manifest.batch_id) {
        throw new Error(`参考包 ${ref.context_id} 已绑定其他批次: ${row.batch_id}`);
      }
      contextIds.push(ref.context_id);
    }
    const missing = [...questionIds].filter((questionId) => !covered.has(questionId));
    if (group.role === 'evaluate' && missing.length) {
      // No holdout in the bank: syllabus mock, still import.
    }
  }
  if (new Set(contextIds).size !== contextIds.length) {
    throw new Error('生成与评测参考包不能重复使用同一个 context_id');
  }
  return contextIds;
}

function importToDB(manifest, questions, materials) {
  const batchId = manifest.batch_id;

  // UPSERT materials（按 external_id）
  const upsertMat = db.prepare(`
    INSERT INTO materials (external_id, content, images, source, year, region, batch_id)
    VALUES (@external_id, @content, @images, @source, @year, @region, @batch_id)
    ON CONFLICT(external_id) DO UPDATE SET
      content = excluded.content,
      images  = excluded.images,
      source  = excluded.source,
      year    = excluded.year,
      region  = excluded.region,
      batch_id = excluded.batch_id
  `);

  const getMatId = db.prepare(`SELECT id FROM materials WHERE external_id = ?`);

  const upsertQ = db.prepare(`
    INSERT INTO questions (
      external_id, category, sub_category, question_type,
      content, stem_images, options, correct_answer,
      explanation, explanation_images, difficulty, tags,
      source, year, region, material_id, batch_id, source_evidence
    ) VALUES (
      @external_id, @category, @sub_category, @question_type,
      @content, @stem_images, @options, @correct_answer,
      @explanation, @explanation_images, @difficulty, @tags,
      @source, @year, @region, @material_id, @batch_id, @source_evidence
    )
    ON CONFLICT(external_id) DO UPDATE SET
      category           = excluded.category,
      sub_category       = excluded.sub_category,
      question_type      = excluded.question_type,
      content            = excluded.content,
      stem_images        = excluded.stem_images,
      options            = excluded.options,
      correct_answer     = excluded.correct_answer,
      explanation        = excluded.explanation,
      explanation_images = excluded.explanation_images,
      difficulty         = excluded.difficulty,
      tags               = excluded.tags,
      source             = excluded.source,
      year               = excluded.year,
      region             = excluded.region,
      material_id        = excluded.material_id,
      batch_id           = excluded.batch_id,
      source_evidence    = excluded.source_evidence
  `);

  const stats = { materials: 0, questions: 0 };

  const run = db.transaction(() => {
    const generationContexts = verifyGenerationContexts(manifest, questions);

    // 1) materials
    for (const m of materials || []) {
      upsertMat.run({
        external_id: m.external_id,
        content: m.content ?? '', // 纯表格材料也须满足 materials.content NOT NULL
        images: JSON.stringify(rewrite(batchId, m.images) || []) || null,
        source: m.source ?? manifest.source ?? null,
        year: m.year ?? manifest.year ?? null,
        region: m.region ?? manifest.region ?? null,
        batch_id: batchId,
      });
      stats.materials++;
    }

    // 2) questions
    for (const q of questions || []) {
      let materialId = null;
      if (q.material_id) {
        const row = getMatId.get(q.material_id);
        if (!row) throw new Error(`material_id ${q.material_id} 未找到（导入中）`);
        materialId = row.id;
      }

      // 规范化 answer
      const answer = normalizeAnswer(q.answer, q.question_type);

      // options 路径改写
      const opts = q.question_type === 'judge' ? judgeOptions(q.options) : Array.isArray(q.options)
        ? q.options.map((o) => ({
            key: o.key,
            text: normalizeLatex(o.text ?? ''),
            images: rewrite(batchId, o.images) || [],
          }))
        : null;

      upsertQ.run({
        external_id: q.external_id,
        category: q.category,
        sub_category: importSubCategory(manifest, q),
        question_type: q.question_type ?? 'single',
        content: normalizeLatex(q.stem),
        stem_images: JSON.stringify(rewrite(batchId, q.stem_images) || []),
        options: opts ? JSON.stringify(opts) : null,
        correct_answer: String(answer),
        explanation: q.explanation ? normalizeLatex(q.explanation) : null,
        explanation_images: JSON.stringify(rewrite(batchId, q.explanation_images) || []),
        difficulty: q.difficulty ?? 2,
        tags: JSON.stringify(resolvedTags(q)),
        source: q.source ?? manifest.source ?? null,
        year: q.year ?? manifest.year ?? null,
        region: q.region ?? manifest.region ?? null,
        material_id: materialId,
        batch_id: batchId,
        source_evidence: q.source_evidence ? JSON.stringify(q.source_evidence) : null,
      });
      stats.questions++;
    }

    for (const contextId of generationContexts) {
      db.prepare(`
        UPDATE reference_context_runs
           SET batch_id = ?
         WHERE context_id = ?
      `).run(batchId, contextId);
    }
  });

  run();
  upsertDailyRun(manifest, stats.questions);
  return stats;
}

function upsertDailyRun(manifest, questionCount) {
  const batchId = String(manifest?.batch_id || '');
  const match = batchId.match(/^daily-(\d{4})(\d{2})(\d{2})-/);
  const module = moduleFromBatchId(batchId) || manifest?.module || '';
  if (!match || !module) return;
  const planDate = `${match[1]}-${match[2]}-${match[3]}`;
  db.prepare(`
    INSERT INTO ai_daily_batch_runs(
      plan_date, module, batch_id, status, planned_count, source, imported_at
    ) VALUES (?, ?, ?, 'imported', ?, 'collected-import', datetime('now'))
    ON CONFLICT(plan_date, module) DO UPDATE SET
      status = 'imported',
      imported_at = COALESCE(ai_daily_batch_runs.imported_at, excluded.imported_at),
      batch_id = CASE
        WHEN ai_daily_batch_runs.batch_id = excluded.batch_id THEN ai_daily_batch_runs.batch_id
        WHEN ai_daily_batch_runs.status IN ('scheduled', 'failed', 'deleted') THEN excluded.batch_id
        ELSE ai_daily_batch_runs.batch_id
      END,
      updated_at = CURRENT_TIMESTAMP
  `).run(planDate, module, batchId, Number(questionCount) || 0);
}

function main() {
  const dir = process.argv[2];
  if (!dir) {
    console.error('用法: node scripts/import-batch.mjs <batch-dir>');
    process.exit(2);
  }
  const abs = path.resolve(dir);

  console.log(`→ 导入批次: ${abs}`);
  const { rep, manifest, materialMap, questions } = validateBatch(abs);
  rep.print();
  if (!rep.ok) {
    console.log('\n✗ 校验失败，已中止导入');
    process.exit(1);
  }

  // 图推专用字段必须与声明、闸门返回的实际验证流程共同匹配。
  // 在复制题图或写题之前拒绝误分类的批次，手动真题包仍沿用原路径。
  const generation = manifest.generation;
  const receipt = path.join(abs, '.gate.json');
  const figureBatch = generation?.pipeline === 'figure_quiz'
    || questions.some(q => q.figure?.reviewed_id != null)
    || (fs.existsSync(receipt) && JSON.parse(fs.readFileSync(receipt, 'utf8'))?.figure_audit != null);
  if (generation?.experimental_images) {
    console.error('实验图题不得入库');
    process.exit(1);
  }
  if (figureBatch && (manifest.kind !== 'ai-generated' || generation?.pipeline !== 'figure_quiz')) {
    console.error('图推入库必须声明 ai-generated 和 figure_quiz');
    process.exit(1);
  }
  if (!figureBatch && isBlindSolveBatch(manifest)) {
    // 独立盲解放行的批次没有旧流程回执，复制图片和 UPSERT 前先防止覆盖。
    const helium = isHeliumBatch(manifest);
    const existingBatch = db.prepare(`
      SELECT 1 FROM questions WHERE batch_id = ?
      UNION ALL SELECT 1 FROM materials WHERE batch_id = ?
    `);
    const existingQuestion = db.prepare('SELECT 1 FROM questions WHERE external_id = ?');
    const existingMaterial = db.prepare('SELECT 1 FROM materials WHERE external_id = ?');
    if (existingBatch.get(manifest.batch_id, manifest.batch_id)
        || questions.some(q => existingQuestion.get(q.external_id))
        || [...materialMap.keys()].some(id => existingMaterial.get(id))) {
      console.error(`${helium ? 'Helium 多题套' : '五题卷'} batch_id 或 external_id 已存在，请使用新 ID`);
      process.exit(1);
    }
    console.log(helium
      ? '  ✓ Helium 多题套校验通过，按独立盲解终审放行（结论由导入方核对），跳过 generation_gate.py'
      : `  ✓ ${generation.pipeline} 校验通过，跳过 generation_gate.py，Neon 独立盲解结论由导入方核对`);
  } else if (manifest.kind === 'ai-generated') {
    const gate = spawnSync(
      'python3',
      [path.join(ROOT, 'scripts', 'generation_gate.py'), 'verify', abs, '--for-import'],
      { encoding: 'utf8' },
    );
    if (gate.status !== 0) {
      console.error(gate.stdout?.trim() || gate.stderr?.trim() || 'AI 生成双闸门校验失败');
      process.exit(1);
    }
    if (figureBatch && JSON.parse(gate.stdout).pipeline !== 'figure_quiz') {
      console.error('图推批次必须通过图推专用复核');
      process.exit(1);
    }
    console.log('  ✓ 正确性与质量闸门回执有效');
  }

  const materials = Array.from(materialMap.values());
  const stamped = stampDailySource(manifest, questions, materials);
  if (stamped) console.log(`  ✓ 日练来源: ${stamped}`);

  console.log('\n→ 复制图片到 public/q-images/ ...');
  const imgCount = copyImages(abs, manifest.batch_id, questions, materials);
  console.log(`  已复制 ${imgCount} 张图片`);

  console.log('→ 写入数据库 ...');
  const stats = importToDB(manifest, questions, materials);
  console.log(`  materials: ${stats.materials}`);
  console.log(`  questions: ${stats.questions}`);

  console.log(`\n✓ 导入完成 | batch_id=${manifest.batch_id}`);
}

export { verifyGenerationContexts };

if (import.meta.url === pathToFileURL(process.argv[1]).href) {
  main();
}
