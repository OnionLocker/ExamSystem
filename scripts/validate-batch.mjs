#!/usr/bin/env node
// scripts/validate-batch.mjs
// 用法: node scripts/validate-batch.mjs <batch-dir>
// 通用格式见 docs/IMPORT_SPEC.md，五题批次见 docs/ai-quiz-spec/

import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { normalizeAnswer } from '../src/answers.js';
import { LEGACY_ALIASES, composeTag, parseFenbiTag } from '../src/knowledge/fenbiTree.js';
import {
  heliumProfile, isFullRatio5, isHeliumBatch, TECH_TAG, validateFullRatioManifest, validateFullRatioQuestions,
} from './full-ratio-5.mjs';
import { isModule5, isKexue5, isShuliang5, isShutui5, isYanyu5, isZiliao5, validateModule5Manifest, validateModule5Questions } from './module-5.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

export const isBlindSolveBatch = m => isHeliumBatch(m) || isFullRatio5(m) || isModule5(m);

// ---------- 枚举 ----------
export const CATEGORY_ENUM = {
  政治理论: [],
  常识判断: [],
  言语理解与表达: [],
  数量关系: ['数字推理', '数学运算'],
  判断推理: ['图形推理', '逻辑判断', '科学推理'],
  科学推理: ['科学推理'],
  资料分析: [],
};

const REGION_ENUM = new Set([
  '广东-省直',
  '广东-县级',
  '广东-乡镇',
  '广东-选调',
  '广东-模拟',
]);

const QUESTION_TYPES = new Set(['single', 'multi', 'judge']);
const IMG_EXT = new Set(['.png', '.jpg', '.jpeg', '.webp', '.svg']);
const IMG_HARD_LIMIT = 2 * 1024 * 1024; // 2MB
const IMG_SOFT_LIMIT = 500 * 1024; // 500KB 警告

// 允许中文、数字、字母、下划线、中划线，2~80 字符
// 用于目录名 public/q-images/<batch_id>/，Linux 路径无限制
const BATCH_ID_RE = /^[\u4e00-\u9fffA-Za-z0-9][\u4e00-\u9fffA-Za-z0-9_-]{0,78}[\u4e00-\u9fffA-Za-z0-9]$|^[\u4e00-\u9fffA-Za-z0-9]{1,80}$/;

// ---------- 工具 ----------
const readJSON = (p) => JSON.parse(fs.readFileSync(p, 'utf-8'));
const exists = (p) => fs.existsSync(p);

class Report {
  #svgFiles = new Map();
  checkedSvgs = new Set();

  constructor() {
    this.errors = [];
    this.warnings = [];
  }
  err(path, msg) {
    this.errors.push({ path, msg });
  }
  warn(path, msg) {
    this.warnings.push({ path, msg });
  }
  queueSvg(rel, loc) {
    this.#svgFiles.set(rel, loc);
  }
  checkSvgs(dir) {
    // 保留已引用图片的题号或材料位置，另查 images/ 下未引用的 SVG。
    const images = path.join(dir, 'images');
    const stat = fs.lstatSync(images, { throwIfNoEntry: false });
    if (stat && !stat.isDirectory()) return this.err('images', 'images 必须是目录，不能是链接');
    if (stat) {
      for (const entry of fs.readdirSync(images, { recursive: true, withFileTypes: true })) {
        if (!/\.svg$/i.test(entry.name)) continue;
        const rel = path.relative(dir, path.join(entry.parentPath, entry.name)).replaceAll(path.sep, '/');
        checkImagePaths([rel], 'images', dir, this);
      }
    }
    if (!this.#svgFiles.size) return;
    for (const [rel, loc] of this.#svgFiles) {
      if (/\.color\.svg$/i.test(rel)) this.err(loc, `禁止提交彩色版 ${rel}，空间题只接受 *.exam.svg`);
    }
    // 由同一次 XML 解析检查静态安全和黑白用色，包含实体解码后的属性和样式。
    const check = spawnSync('python3', [path.join(ROOT, 'scripts/validate-svg.py')], {
      cwd: dir, encoding: 'utf8', input: JSON.stringify([...this.#svgFiles.keys()]),
    });
    if (check.status !== 0) {
      this.err('images', `SVG 校验失败: ${check.stderr?.trim() || check.error}`);
      return;
    }
    for (const [rel, reason] of Object.entries(JSON.parse(check.stdout))) {
      this.err(this.#svgFiles.get(rel), `SVG 非法: ${rel} ${reason}`);
    }
  }
  get ok() {
    return this.errors.length === 0;
  }
  print() {
    if (this.warnings.length) {
      console.log(`\n⚠  ${this.warnings.length} warning(s):`);
      for (const w of this.warnings) console.log(`  - [${w.path}] ${w.msg}`);
    }
    if (this.errors.length) {
      console.log(`\n✗  ${this.errors.length} error(s):`);
      for (const e of this.errors) console.log(`  - [${e.path}] ${e.msg}`);
    }
  }
}

// ---------- 校验各部分 ----------

function validateManifest(dir, rep) {
  const p = path.join(dir, 'manifest.json');
  if (!exists(p)) {
    rep.err('manifest.json', '文件不存在');
    return null;
  }
  let m;
  try {
    m = readJSON(p);
  } catch (e) {
    rep.err('manifest.json', `JSON 解析失败: ${e.message}`);
    return null;
  }
  if (!m || typeof m !== 'object' || Array.isArray(m)) {
    rep.err('manifest.json', '须为对象');
    return null;
  }
  const module5 = isModule5(m);
  if (!isHeliumBatch(m) && (m.profile === 'ziliao-5' || /^ai-ziliao5-/.test(m.batch_id)) && !isZiliao5(m)) {
    rep.err('manifest.json', '资料五题须声明 generation.pipeline 为 ai-quiz-spec-ziliao5');
  }
  if (isFullRatio5(m)) validateFullRatioManifest(m, rep);
  if (module5) validateModule5Manifest(m, rep);
  const required = ['batch_id', 'source', 'region', 'year'];
  for (const k of required) {
    if (m[k] === undefined || m[k] === null || m[k] === '') {
      rep.err('manifest.json', `缺少必填字段: ${k}`);
    }
  }
  if (m.batch_id && !BATCH_ID_RE.test(m.batch_id)) {
    rep.err(
      'manifest.json',
      `batch_id 格式非法（只允许小写字母/数字/中划线，2~50 位）: ${m.batch_id}`
    );
  }
  if (m.region && !REGION_ENUM.has(m.region)) {
    rep.err(
      'manifest.json',
      `region 不在枚举内: ${m.region}（允许: ${[...REGION_ENUM].join(', ')}）`
    );
  }
  if (m.year != null && (!Number.isInteger(m.year) || m.year < 1990 || m.year > 2100)) {
    rep.err('manifest.json', `year 非法: ${m.year}`);
  }
  if (m.kind === 'ai-generated') {
    const generation = m.generation;
    if (!generation || typeof generation !== 'object' || Array.isArray(generation)) {
      rep.err('manifest.json', 'AI 生成批次必须提供 generation 参考题溯源信息');
    } else {
      if (!isBlindSolveBatch(m) && (!generation.style_marker || typeof generation.style_marker !== 'string')) {
        rep.err('manifest.json', 'generation.style_marker 必填');
      }
      checkContextRefs(
        generation.generation_contexts,
        'generation.generation_contexts',
        rep,
        { required: false },
      );
      checkContextRefs(
        generation.evaluation_contexts,
        'generation.evaluation_contexts',
        rep,
        { required: false },
      );
      const allIds = [generation.generation_contexts, generation.evaluation_contexts]
        .flat().map((item) => item?.context_id).filter(Boolean);
      if (new Set(allIds).size !== allIds.length) {
        rep.err('manifest.json', 'generate/evaluate context_id must be unique');
      }
    }
  }
  return m;
}

function checkContextRefs(contexts, loc, rep, { required = true } = {}) {
  if (Array.isArray(contexts)) {
    contexts = contexts.filter((item) => /^refctx-[a-f0-9]{32}$/.test(String(item?.context_id || '')));
  }
  if (!required && (contexts == null || (Array.isArray(contexts) && contexts.length === 0))) {
    return;
  }
  if (!Array.isArray(contexts) || contexts.length < 1 || contexts.length > 50) {
    rep.err('manifest.json', `${loc} 必须包含 1~50 个考点参考包`);
    return;
  }
  contexts.forEach((item, index) => {
    const itemLoc = `${loc}[${index}]`;
    if (!item || typeof item !== 'object' || Array.isArray(item)) {
      rep.err('manifest.json', `${itemLoc} 必须是对象`);
      return;
    }
    if (
      typeof item.context_id !== 'string'
      || !/^refctx-[a-f0-9]{32}$/.test(item.context_id)
    ) {
      rep.err('manifest.json', `${itemLoc}.context_id 必须是 reference_style.py 生成的 refctx ID`);
    }
    for (const [field, min, max] of [['reference_ids', 1, 8], ['question_ids', 1, 200]]) {
      const values = item[field];
      if (
        !Array.isArray(values)
        || values.length < min
        || values.length > max
        || values.some((id) => typeof id !== 'string' || !id.trim())
        || new Set(values).size !== values.length
      ) {
        rep.err('manifest.json', `${itemLoc}.${field} 必须是 ${min}~${max} 个不重复的 ID`);
      }
    }
  });
  const ids = contexts.map((item) => item?.context_id);
  if (new Set(ids).size !== ids.length) {
    rep.err('manifest.json', `${loc} 内的 context_id 不能重复`);
  }
}

function validateMaterials(dir, manifest, rep) {
  const p = path.join(dir, 'materials.json');
  if (!exists(p)) return new Map();

  let arr;
  try {
    arr = readJSON(p);
  } catch (e) {
    rep.err('materials.json', `JSON 解析失败: ${e.message}`);
    return new Map();
  }
  if (!Array.isArray(arr)) {
    rep.err('materials.json', '必须是数组');
    return new Map();
  }

  const seen = new Set();
  const map = new Map();
  arr.forEach((m, idx) => {
    const loc = `materials[${idx}]`;
    if (!m || typeof m !== 'object') return rep.err(loc, '材料须为对象');
    if (!m.external_id) rep.err(loc, '缺 external_id');
    else if (seen.has(m.external_id))
      rep.err(loc, `external_id 重复: ${m.external_id}`);
    else seen.add(m.external_id);

    // 资料五题可只有统计表，正文和 PNG 的组合由 reading_profile 校验。
    if (!isZiliao5(manifest) && (!m.content || typeof m.content !== 'string'))
      rep.err(loc, 'content 必须是非空字符串');

    checkImagePaths(m.images, `${loc}.images`, dir, rep);

    const region = m.region ?? manifest?.region;
    if (region && !REGION_ENUM.has(region))
      rep.err(loc, `region 不在枚举内: ${region}`);

    if (m.external_id) map.set(m.external_id, m);
  });
  return map;
}

function validateQuestions(dir, manifest, materialMap, rep) {
  const p = path.join(dir, 'questions.json');
  if (!exists(p)) {
    rep.err('questions.json', '文件不存在');
    return;
  }
  let arr;
  try {
    arr = readJSON(p);
  } catch (e) {
    rep.err('questions.json', `JSON 解析失败: ${e.message}`);
    return;
  }
  if (!Array.isArray(arr)) {
    rep.err('questions.json', '必须是数组');
    return;
  }
  if (arr.length === 0) rep.warn('questions.json', '题目为空');

  const seen = new Set();
  const fullRatio = isFullRatio5(manifest);
  const helium = heliumProfile(manifest);
  const sequence = isShutui5(manifest);
  const quantity5 = sequence || isShuliang5(manifest);
  const yanyu5 = isYanyu5(manifest);
  const ziliao5 = isZiliao5(manifest);

  arr.forEach((q, idx) => {
    if (!q || typeof q !== 'object') return rep.err(`questions[${idx}]`, '题目须为对象');
    const loc = `questions[${idx}]${q.external_id ? ` (${q.external_id})` : ''}`;

    // external_id
    if (!q.external_id) rep.err(loc, '缺 external_id');
    else if (seen.has(q.external_id))
      rep.err(loc, `external_id 重复: ${q.external_id}`);
    else seen.add(q.external_id);

    // category
    if (!q.category) {
      rep.err(loc, '缺 category');
    } else if (!Object.hasOwn(CATEGORY_ENUM, q.category)) {
      rep.err(
        loc,
        `category 不在枚举内: "${q.category}"（允许: ${Object.keys(CATEGORY_ENUM).join(
          ', '
        )}）`
      );
    } else {
      const allowedSubs = CATEGORY_ENUM[q.category];
      // 言语和资料五题的子类稍后与主标签一起校验。
      const checkWithTags = ((yanyu5 || (fullRatio && idx === 0)) && q.category === '言语理解与表达')
        || (ziliao5 && q.category === '资料分析');
      if (!checkWithTags && q.sub_category != null && q.sub_category !== '') {
        if (allowedSubs.length === 0) {
          rep.err(loc, `${q.category} 不允许有 sub_category，但填了: ${q.sub_category}`);
        } else if (!allowedSubs.includes(q.sub_category)) {
          rep.err(
            loc,
            `sub_category "${q.sub_category}" 不属于 ${q.category}（允许: ${allowedSubs.join(
              ', '
            )}）`
          );
        }
      }
    }

    // 科推沿用四科主标签校验，图推在通用规则中豁免，需单独核对主标签。
    if (helium === 'helium-ketui' && q.sub_category !== '科学推理') {
      rep.err(loc, 'Helium 科推 sub_category 须为科学推理');
    }
    if (helium === 'helium-tutui' && (q.sub_category !== '图形推理'
        || resolveCanonicalTag(extractPrimaryTag(q))?.parsed.l2 !== '图形推理')) {
      rep.err(loc, 'Helium 图推 sub_category 须为图形推理并使用对应主标签');
    }

    // question_type
    const qt = q.question_type || 'single';
    if (!QUESTION_TYPES.has(qt))
      rep.err(loc, `question_type 非法: ${qt}（允许: single/multi/judge）`);

    // stem
    if (!q.stem || typeof q.stem !== 'string' || !q.stem.trim())
      rep.err(loc, 'stem 必须是非空字符串');

    // stem_images
    checkImagePaths(q.stem_images, `${loc}.stem_images`, dir, rep);
    checkImagePaths(q.explanation_images, `${loc}.explanation_images`, dir, rep);

    // options & answer
    if (qt === 'judge') {
      if (Array.isArray(q.options)) {
        q.options.forEach((opt, j) => checkImagePaths(opt?.images, `${loc}.options[${j}].images`, dir, rep));
      }
      if (!['A', 'B'].includes(normalizeAnswer(q.answer, 'judge')))
        rep.err(loc, `judge 题 answer 必须是 A/B（兼容 T/F、对/错），收到: ${q.answer}`);
    } else {
      if (!Array.isArray(q.options) || q.options.length < 2) {
        rep.err(loc, 'options 至少要 2 项');
      } else {
        const keys = [];
        q.options.forEach((opt, j) => {
          const ol = `${loc}.options[${j}]`;
          if (!opt || typeof opt !== 'object') return rep.err(ol, '选项须为对象');
          if (!opt.key) rep.err(ol, '缺 key');
          else if (!/^[A-E]$/.test(opt.key))
            rep.err(ol, `key 必须是 A/B/C/D/E，收到: ${opt.key}`);
          else if (keys.includes(opt.key)) rep.err(ol, `key 重复: ${opt.key}`);
          else keys.push(opt.key);

          const hasText = opt.text && String(opt.text).trim() !== '';
          const hasImg = Array.isArray(opt.images) && opt.images.length > 0;
          if (!hasText && !hasImg)
            rep.err(ol, 'text 与 images 至少要有一个非空');

          checkImagePaths(opt.images, `${ol}.images`, dir, rep);
        });

        // answer
        if (qt === 'single') {
          if (typeof q.answer !== 'string' || !/^[A-E]$/.test(q.answer))
            rep.err(loc, `single 题 answer 必须是单个字母 A~E，收到: ${q.answer}`);
          else if (!keys.includes(q.answer))
            rep.err(loc, `answer ${q.answer} 不在 options 的 key 里`);
        } else if (qt === 'multi') {
          let keysAns;
          if (Array.isArray(q.answer)) keysAns = [...q.answer];
          else if (typeof q.answer === 'string') keysAns = q.answer.split('');
          else {
            rep.err(loc, `multi 题 answer 必须是字符串或数组`);
            keysAns = [];
          }
          if (keysAns.length < 2)
            rep.err(loc, `multi 题 answer 至少 2 个 key，收到: ${JSON.stringify(q.answer)}`);
          if (new Set(keysAns).size !== keysAns.length) rep.err(loc, 'multi 题答案不得包含重复选项');
          for (const k of keysAns) {
            if (!/^[A-E]$/.test(k))
              rep.err(loc, `multi 题 answer 包含非法 key: ${k}`);
            else if (!keys.includes(k))
              rep.err(loc, `multi 题 answer key ${k} 不在 options 里`);
          }
        }
      }
    }

    // material_id
    if (q.material_id != null && q.material_id !== '') {
      if (!materialMap.has(q.material_id))
        rep.err(loc, `material_id "${q.material_id}" 在 materials.json 中不存在`);
    }

    // difficulty
    if (q.difficulty != null) {
      if (!Number.isInteger(q.difficulty) || q.difficulty < 1 || q.difficulty > 5)
        rep.err(loc, `difficulty 必须是 1~5 的整数，收到: ${q.difficulty}`);
    }

    // region 覆盖
    const region = q.region ?? manifest?.region;
    if (region && !REGION_ENUM.has(region))
      rep.err(loc, `region 不在枚举内: ${region}`);
  });

  if (fullRatio) validateFullRatioQuestions(dir, manifest, arr, materialMap, rep);
  if (isModule5(manifest)) {
    validateModule5Questions(dir, manifest, arr, materialMap, rep, resolveCanonicalTag);
  }
  if (quantity5 && arr.length === 5 && arr.every(q => ['A', 'B', 'C', 'D'].includes(q?.answer))) {
    const subject = sequence ? '数字推理' : '数学运算';
    const letters = new Set(arr.map(q => q.answer));
    if (!letters.has('A') && !letters.has('D')) {
      rep.err('questions.json', subject + '五题答案不得全为 B/C，至少 1 题选 A 或 D');
    } else if (letters.size < 3) {
      rep.err('questions.json', subject + '五题答案须至少覆盖 3 个不同字母');
    }
  }

  // 科技尚无独立粉笔叶子，仅五题配比的科学槽允许使用同形标签。
  const tech = fullRatio && extractPrimaryTag(arr[3]) === TECH_TAG ? arr[3] : null;
  validateBatchQuestionTags(arr, rep, tech);

  if (manifest?.kind === 'ai-generated') {
    const aiTargets = arr.filter((q) => q !== tech && (!isTagExemptQuestion(q) || Boolean(extractPrimaryTag(q))));
    if (aiTargets.length) {
      // 按规范知识点交给 Python 检查，保留原稿的 -@考法 供导入。
      const allowKaofa = quantity5 || yanyu5 || ziliao5;
      const targets = isKexue5(manifest) || helium === 'helium-ketui' || allowKaofa ? aiTargets.map(q => {
        const resolved = resolveCanonicalTag(extractPrimaryTag(q));
        if (allowKaofa && resolved?.kaofa) return { ...q, tags: [resolved.canonicalBase] };
        return resolved?.aliased ? { ...q, tags: [resolved.canonicalTag] } : q;
      }) : aiTargets;
      validateAiQuestions(targets, rep, sequence && rep.ok);
    }
  }

  return arr;
}

const SCIENCE_LEAVES = new Set([
  '科学推理-物理',
  '科学推理-化学',
  '科学推理-生物',
  '科学推理-地理',
]);

export function extractPrimaryTag(q) {
  if (Array.isArray(q?.tags)) {
    for (const item of q.tags) {
      const s = String(item ?? '').trim();
      if (s) return s;
    }
  }
  const kp = String(q?.knowledge_point ?? '').trim();
  if (kp) return kp;
  if (Array.isArray(q?.knowledge_points)) {
    for (const item of q.knowledge_points) {
      const s = String(item ?? '').trim();
      if (s) return s;
    }
  }
  return '';
}

export function isTagExemptQuestion(q) {
  const cat = String(q?.category || '').trim();
  const sub = String(q?.sub_category || '').trim();
  if (cat === '常识判断') return true;
  if (cat === '判断推理' && sub !== '科学推理') {
    const raw = extractPrimaryTag(q);
    if (raw && (raw.startsWith('科学推理-') || raw.startsWith('判断推理-科学推理-'))) {
      return false;
    }
    return true;
  }
  return false;
}

export function resolveCanonicalTag(rawTag) {
  const raw = String(rawTag ?? '').trim();
  if (!raw) return null;
  const atIdx = raw.indexOf('-@');
  const base = atIdx >= 0 ? raw.slice(0, atIdx).trim() : raw;
  const kaofa = atIdx >= 0 ? raw.slice(atIdx).trim() : '';
  if (!base || (atIdx >= 0 && kaofa.length <= 2)) return null;

  let cur = base;
  const seen = new Set();
  while (LEGACY_ALIASES[cur] && !seen.has(cur)) {
    seen.add(cur);
    cur = String(LEGACY_ALIASES[cur]).trim();
  }

  const parsed = parseFenbiTag(cur);
  if (!parsed) return null;
  const canonicalBase = composeTag(parsed.module, parsed.l2, parsed.l3, parsed.l4);
  const canonicalTag = kaofa ? `${canonicalBase}${kaofa}` : canonicalBase;
  return {
    raw,
    base,
    kaofa,
    parsed,
    canonicalBase,
    canonicalTag,
    aliased: base !== canonicalBase,
  };
}

export function validateQuestionPrimaryTag(q) {
  if (isTagExemptQuestion(q)) {
    return { exempt: true, resolved: null };
  }
  const cat = String(q?.category || '').trim();
  const sub = String(q?.sub_category || '').trim();
  const raw = extractPrimaryTag(q);
  if (!raw) {
    return {
      exempt: false,
      error: `非豁免题（category=${cat || '未填'}${sub ? `/${sub}` : ''}）缺少规范主知识点标签（tags[0]/knowledge_point/knowledge_points[0]）`,
    };
  }
  const resolved = resolveCanonicalTag(raw);
  if (!resolved) {
    return {
      exempt: false,
      error: `知识点标签无法解析到 fenbiTree.json 合法叶子节点: "${raw}"`,
    };
  }
  const expectedModule = cat === '科学推理' ? '判断推理' : cat;
  if (cat && resolved.parsed.module !== expectedModule) {
    return {
      exempt: false,
      error: `知识点归属模块与 category 不一致: category="${cat}"，标签 "${raw}" 解析为 "${resolved.canonicalTag}"`,
    };
  }
  if (cat === '科学推理' || sub === '科学推理') {
    if (
      resolved.parsed.module !== '判断推理'
      || resolved.parsed.l2 !== '科学推理'
      || !SCIENCE_LEAVES.has(resolved.parsed.l3)
    ) {
      return {
        exempt: false,
        error: `科学推理题主标签必须解析为 物理/化学/生物/地理 四科之一，收到: "${raw}"`,
      };
    }
  }
  if (cat === '数量关系' && (sub === '数字推理' || sub === '数学运算') && resolved.parsed.l2 !== sub) {
    return {
      exempt: false,
      error: `数量关系 sub_category="${sub}" 与知识点 "${resolved.canonicalTag}" 不一致`,
    };
  }
  return { exempt: false, resolved };
}

function validateBatchQuestionTags(questions, rep, tech) {
  (questions || []).forEach((q, idx) => {
    if (q === tech) return;
    const loc = `questions[${idx}]${q?.external_id ? ` (${q.external_id})` : ''}`;
    const check = validateQuestionPrimaryTag(q);
    if (check.error) {
      rep.err(loc, check.error);
    }
  });
}

function validateAiQuestions(questions, rep, checkSequences) {
  const proc = spawnSync(
    'python3',
    [
      '-c',
      [
        'import json,sys',
        'from kaodian_taxonomy import question_primary_tag, validate_ai_primary_tag',
        ...(checkSequences ? ['from seq_rules import sequence_style_issues'] : []),
        'qs=json.load(sys.stdin)',
        'out=[]',
        'for i,q in enumerate(qs):',
        '    loc = {"i": i, "id": (q or {}).get("external_id")}',
        '    try:',
        '        validate_ai_primary_tag(question_primary_tag(q or {}), str((q or {}).get("category") or ""))',
        '    except ValueError as e:',
        '        out.append({**loc, "msg": str(e)})',
        '        continue',
        // 首项作倍率等合法规律也可能触发启发式检查，交给盲解复核。
        ...(checkSequences ? [
          '    q["stem"] = q["stem"].replace("−", "-").replace("?", "（ ）")',
          '    for msg in sequence_style_issues(q):',
          '        out.append({**loc, "warning": True, "msg": msg})',
        ] : []),
        'json.dump(out, sys.stdout)',
      ].join('\n'),
    ],
    { cwd: path.join(ROOT, 'scripts'), encoding: 'utf8', input: JSON.stringify(questions || []) },
  );
  if (proc.status !== 0) {
    rep.err('questions.json', proc.stderr?.trim() || proc.stdout?.trim() || '考点标签校验失败');
    return;
  }
  let findings;
  try {
    findings = JSON.parse(proc.stdout || '[]');
  } catch {
    rep.err('questions.json', `考点标签校验输出无法解析: ${proc.stdout}`);
    return;
  }
  for (const item of findings) {
    const loc = `questions[${item.i}]${item.id ? ` (${item.id})` : ''}`;
    if (item.warning) rep.warn(loc, item.msg);
    else rep.err(loc, item.msg);
  }
}

function checkImagePaths(paths, loc, dir, rep) {
  if (!paths) return;
  if (!Array.isArray(paths)) {
    rep.err(loc, '必须是字符串数组');
    return;
  }
  for (const rel of paths) {
    if (typeof rel !== 'string' || !rel.trim()) {
      rep.err(loc, `包含空路径`);
      continue;
    }
    if (rel.startsWith('/') || /^https?:\/\//.test(rel) || rel.includes('..')) {
      rep.err(loc, `非法路径: ${rel}（必须是 images/ 下的相对路径）`);
      continue;
    }
    if (!rel.startsWith('images/')) {
      rep.err(loc, `路径必须以 images/ 开头: ${rel}`);
      continue;
    }
    const ext = path.extname(rel).toLowerCase();
    if (!IMG_EXT.has(ext)) {
      rep.err(loc, `不支持的图片格式: ${rel}（允许: ${[...IMG_EXT].join(', ')}）`);
      continue;
    }
    if (ext === '.svg') {
      if (rep.checkedSvgs.has(rel)) continue;
      rep.checkedSvgs.add(rel);
    }
    const abs = path.join(dir, rel);
    if (!exists(abs)) {
      rep.err(loc, `图片文件不存在: ${rel}`);
      continue;
    }
    const stat = fs.statSync(abs);
    if (!stat.isFile()) {
      rep.err(loc, `图片不是普通文件: ${rel}`);
      continue;
    }
    const size = stat.size;
    if (size > IMG_HARD_LIMIT) {
      rep.err(loc, `图片超过硬上限 2MB: ${rel} (${(size / 1024).toFixed(0)}KB)`);
      continue;
    }
    if (size > IMG_SOFT_LIMIT)
      rep.warn(loc, `图片超过建议大小 500KB: ${rel} (${(size / 1024).toFixed(0)}KB)`);
    if (ext === '.svg') {
      if (!/^images\/[^/\\?#%]+\.svg$/.test(rel) || fs.realpathSync(abs) !== path.join(fs.realpathSync(dir), rel)) {
        rep.err(loc, `SVG 须直接位于 images/ 下且使用 .svg 小写后缀，不能是链接: ${rel}`);
        continue;
      }
      rep.queueSvg(rel, loc);
    }
  }
}

// ---------- 主入口 ----------
export function validateBatch(dir) {
  const rep = new Report();
  if (!exists(dir) || !fs.statSync(dir).isDirectory()) {
    rep.err('batch-dir', `不是目录或不存在: ${dir}`);
    return { rep };
  }
  const manifest = validateManifest(dir, rep);
  const materialMap = validateMaterials(dir, manifest, rep);
  const questions = validateQuestions(dir, manifest, materialMap, rep);
  rep.checkSvgs(dir);

  return { rep, manifest, materialMap, questions };
}

// CLI（Windows 下 process.argv[1] 是反斜杠路径，不能直接拼成 file:// URL 比较；
// 用 pathToFileURL 规范化后再比对，才能跨平台判断"是否作为主脚本运行"）
if (import.meta.url === pathToFileURL(process.argv[1]).href) {
  const dir = process.argv[2];
  if (!dir) {
    console.error('用法: node scripts/validate-batch.mjs <batch-dir>');
    process.exit(2);
  }
  const abs = path.resolve(dir);
  console.log(`→ 校验批次: ${abs}`);
  const { rep, manifest, questions } = validateBatch(abs);
  rep.print();
  if (rep.ok) {
    console.log(
      `\n✓ 校验通过  batch_id=${manifest?.batch_id}  题目=${questions?.length ?? 0}`
    );
    process.exit(0);
  } else {
    console.log(`\n✗ 校验失败`);
    process.exit(1);
  }
}
