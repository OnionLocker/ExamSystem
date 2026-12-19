import { createHash } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { validateSpecManifest } from './full-ratio-5.mjs';
import schema from '../docs/ai-quiz-spec/ziliao-5.schema.json' with { type: 'json' };

const fields = schema.definitions.question.properties;
const manifestFields = schema.properties.manifest.properties;
const ziliaoPipeline = manifestFields.generation.properties.pipeline.const;
const tagPattern = new RegExp(fields.tags.items.pattern);
const pngPath = new RegExp(schema.definitions.images.items.pattern);
const comprehensive = '资料分析-综合分析-综合分析题';
const readingLimits = { text: [320, 800], table_only: [0, 60], chart: [0, 300], mixed: [0, 500] };

export function validateZiliao5Manifest(m, error) {
  if (!m || m.generation?.pipeline !== ziliaoPipeline) return error('资料五题须声明 generation.pipeline 为 ' + ziliaoPipeline);
  const constraints = validateSpecManifest(m, 'ziliao5', '资料分析', error, { numbered: false });
  for (const key of ['module', 'profile', 'region']) {
    const expected = manifestFields[key].const;
    if (m[key] !== expected) error(key + ' 须为 ' + expected);
  }
  if (m.year !== Number(String(m.batch_id).split('-')[2]?.slice(0, 4)) || m.year < 1990 || m.year > 2100) {
    error('year 须与 batch_id 年份一致且在 1990–2100 之间');
  }
  if (String(m.batch_id).length > manifestFields.batch_id.maxLength) error('batch_id 过长');
  if (constraints?.material_count !== 1) error('batch_constraints.material_count 须为 1');
}

// 空稿给出一套可替换的主标签，综合题不锁题号。
export const ziliaoSlots = [
  ['基期量', 'ABRX类-基期量计算与比较'],
  ['增长率', 'ABRX类-增长率计算模型'],
  ['比重', '比重类-现期、基期与隔级比重'],
  ['平均数', '平均类-一般平均值与年均增速/增量'],
  ['综合分析', '综合分析-综合分析题'],
];
const subtypes = {
  简单计算与查找: ['基础知识'], 倍数: ['基础知识'],
  基期量: ['基期量计算与比较'], 增长率: ['增长率计算模型'], 增长量: ['增长量计算与现期推算'],
  比重: ['比重类'], 平均数: ['平均类'],
};
const matchesSubtype = (sub, group, leaf) => subtypes[sub]?.includes(group) || subtypes[sub]?.includes(leaf);

export function ziliaoSubtype(group, leaf) {
  // 优先用五题卷的入库名。基础知识未指定子类时沿用「简单计算与查找」。
  const alias = Object.keys(subtypes).find(sub => matchesSubtype(sub, group, leaf));
  return alias ?? (fields.sub_category.enum.includes(group) ? group : null);
}

const compact = text => text.replace(/[\s\u200b]+/gu, '');
const normalized = text => compact(text.normalize('NFKC')).replaceAll('−', '-').replace(/[。.!?]+$/u, '');
const spaced = /\p{Script=Han}[^\S\r\n]+\d|\d[^\S\r\n]+\p{Script=Han}/u;
const meta = /本题(?:主要)?(?:考[查察]|考点|属于)|(?:知识点|考点|考法|解题技巧|解题思路|命题意图|命题思路|干扰项设计|盲解):|作为(?:一个)?AI|由AI生成|(?:以下|以上|上述|本题|本材料)?数据(?:均|皆)?为模拟|模拟数据/iu;
const answerHint = /(?:正确答案|正确选项|答案)(?:[是为]:?|:)[(]?[A-D]|[√✓✔]|解题提示/iu;
const tradePair = '(?:出口额[和与、]进口额|进口额[和与、]出口额)';
const tradeNote = new RegExp('(?:^|。)注:进出口(?:总?额)?(?:由' + tradePair + '(?:两部分)?(?:构成|组成)'
  + '|(?:为|等于)' + tradePair + '之和|=(?:出口额?\\+进口额?|进口额?\\+出口额?))(?=。|$)', 'u');
const deduction = /(?:说法|表述|叙述|判断|描述|结论).{0,12}(?:正确|错误|有误|无误|准确|属实|符合|成立|推出)|(?:能|可|无法|不能).*推出的是/u;

function checkStyle(texts, explanation, aiRule) {
  if ([...texts, explanation].some(text => spaced.test(text.normalize('NFKC')))) aiRule('汉字与阿拉伯数字之间不加空格');
  if ([...texts, explanation].some(text => meta.test(normalized(text)))) aiRule('禁止教材腔、考点提示、模拟声明和命题套话');
  if (texts.some(text => answerHint.test(normalized(text)))) aiRule('题面不得含答案提示');
  // 只查材料或含材料的题干，保留带统计范围限定的注释。
  if (texts[0].split('\n').some(line => tradeNote.test(normalized(line)))) aiRule('注释不重复“进出口额＝出口额＋进口额”');
}

// 限定在 images/ 的一层，避免导入时按 basename 展平导致同名覆盖。
function checkPngs(images, dir, error) {
  if (images === undefined) return;
  if (!Array.isArray(images)) return error('images 须为数组');
  if (new Set(images).size !== images.length) error('图片路径重复');
  const fingerprints = [];
  for (const rel of images) {
    if (typeof rel !== 'string' || !pngPath.test(rel) || rel.includes('\0')) {
      error('图表须为 images/ 下的 PNG 文件');
      continue;
    }
    if (!dir || !fs.lstatSync(path.join(dir, 'images'), { throwIfNoEntry: false })?.isDirectory()) {
      error('images 必须是批次内的目录，不能缺失或使用链接');
      continue;
    }
    const file = path.join(dir, rel);
    const stat = fs.lstatSync(file, { throwIfNoEntry: false });
    if (!stat?.isFile()) {
      error('PNG 须为批次内的普通文件，不能缺失或使用链接 ' + rel);
      continue;
    }
    if (stat.size > 2 * 1024 * 1024) {
      error('PNG 超过硬上限 2MB ' + rel);
      continue;
    }
    const data = fs.readFileSync(file);
    if (data.length < 24 || data.toString('hex', 0, 16) !== '89504e470d0a1a0a0000000d49484452'
        || !data.readUInt32BE(16) || !data.readUInt32BE(20)) error('PNG 文件头无效 ' + rel);
    fingerprints.push(createHash('sha256').update(data).digest('hex'));
  }
  return fingerprints.join(' ');
}

function checkMaterial(material, dir, error) {
  const { content = '', images, reading_profile: profile } = material;
  checkPngs(images, dir, error);
  const hasImage = Array.isArray(images) && images.length > 0;
  if (typeof content !== 'string' || (!compact(content) && !hasImage)) return error('材料须有非空 content 或 images');
  if (typeof profile !== 'string' || !Object.hasOwn(readingLimits, profile)) return error('reading_profile 须为 text、table_only、chart 或 mixed');
  const [min, max] = readingLimits[profile];
  const n = [...compact(content)].length;
  if (n < min || n > max) error(profile + ' 正文去空白须为 ' + min + '–' + max + ' 字');
  if (hasImage !== (profile !== 'text')) error('text 只用正文，table_only、chart 和 mixed 须提供材料 PNG');
  if (/<(?:table|img)\b|!\[.*?\]\(|^\s*\|.*\||^[ \t]*:?-{3,}:?[ \t]*\|/im.test(content)) {
    error('材料不渲染 Markdown 表格、内嵌图片或 HTML，请使用 images');
  }
  checkStyle([content], '', msg => error('STYLE_TOO_TEMPLATE ' + msg));
}

// 仅解析整项为数值或区间的选项，陈述中的年份、百分数不参与排序。
const number = /[+-]?(?:\d{1,3}(?:,\d{3})+|\d+)(?:\.\d+)?/;
// NFKC 将 m²、m³ 转成 m2、m3。只在单位 m 后接受指数，避免吃掉区间端点。
const unit = /(?:[mM][23]|[%‰\p{Script=Han}a-zA-Z/])*/u;
const blankWithUnit = /\(\)(?:[%‰]|(?:万亿|[万亿千百])?(?:元|美元|人|个|件|户|家|吨|米|公里|平方米|台|次|倍|项|类|年|百分点|起|千瓦时|公顷|座|辆|[kc]?[mM][23]))/;
const scalar = new RegExp('^(' + number.source + ')(' + unit.source + ')$', 'u');
const range = new RegExp('^在?(' + number.source + ')(' + unit.source + ')(?:到|至|~|—|–|-)('
  + number.source + ')(' + unit.source + ')$', 'u');
const lower = /^(?:不到|不满|不足|低于|小于|少于|不超过|不高于|不多于|<|≤)/;
const upper = /^(?:超过?|高于|大于|多于|不少于|不低于|>|≥)/;
const change = /^(?:(减少|下降|降低)|增加|上升|提高|提升|增长)了?约?/;
function numericOption(text) {
  const parse = value => Number(value.replaceAll(',', ''));
  const band = range.exec(text.replace(/之间$/, ''));
  if (band) {
    const [, start, a, end, b] = band;
    const lo = parse(start), hi = parse(end);
    return { lo, hi, unit: b || a, invalid: (a && b && a !== b) || lo >= hi };
  }
  if (/^\d{4}年./u.test(text)) return null;
  const end = /(?:及?以[上下]|以内)$/.exec(text)?.[0];
  const below = end ? !end.endsWith('上') : lower.test(text);
  const above = end ? end.endsWith('上') : upper.test(text);
  const match = scalar.exec(end ? text.slice(0, -end.length).replace(/^在/, '') : text.replace(lower, '').replace(upper, ''));
  if (!match) return null;
  const [, value, suffix] = match;
  const point = parse(value);
  return { lo: below ? -Infinity : point, hi: above ? Infinity : point, unit: suffix,
    precision: value.split('.')[1]?.length ?? 0 };
}

function checkNumbers(stem, texts, aiRule) {
  const directions = texts.map(text => change.exec(text));
  const changes = directions.every(Boolean);
  const values = texts.map((text, i) => numericOption(changes ? text.slice(directions[i][0].length) : text));
  if (!values.some(Boolean)) return;
  if (!values.every(Boolean) || values.some(v => v.invalid || v.unit !== values[0].unit)) {
    return aiRule('数值选项格式和单位须一致，区间上下界须有效');
  }
  const suffix = values[0].unit;
  if (suffix && blankWithUnit.test(stem)) {
    aiRule('填空后已有单位，选项不得重复或另带单位');
  }
  const points = values.every(v => v.lo === v.hi);
  if (points && new Set(values.map(v => v.precision)).size > 1) aiRule('同组数值选项小数位须一致');
  if (!points && values.some(v => v.lo === v.hi)) aiRule('单值与区间选项格式不得混用');
  if (changes) {
    const rises = new Set(), falls = new Set();
    values.forEach(({ lo, hi }, i) => {
      const group = directions[i][1] ? falls : rises;
      group.add(lo + ':' + hi);
    });
    if (rises.size && falls.size) {
      if (rises.size !== 2 || falls.size !== 2 || [...rises].some(key => !falls.has(key))) {
        aiRule('升降幅度须成对，两个方向各配相同的两种幅度或阈值');
      }
      return;
    }
  }
  // 滚动统计期可重叠，跨年月份从首月起循环排序。时长和一般数值区间仍须互斥。
  const periods = !changes && suffix === '年' && values.every(v => v.lo >= 1000 && v.hi <= 9999 && v.lo < v.hi);
  const months = !changes && texts.every(text => /^(?:0?[1-9]|1[0-2])月$/.test(text));
  const ordered = row => {
    const offset = month => (month - row[0].lo + 12) % 12;
    return row.slice(1).every((v, i) => months ? offset(row[i].lo) < offset(v.lo)
      : row[i].lo < v.lo && (periods || row[i].hi <= v.lo));
  };
  if (!ordered(values) && !ordered(values.toReversed())) {
    aiRule('数值或区间选项须严格升序或降序，不得重复或交叠');
  }
}

function inspectFace(q, isReplay) {
  const errors = [], warnings = [];
  const aiRule = msg => (isReplay ? warnings : errors).push('STYLE_TOO_TEMPLATE ' + msg);
  const { stem, options, answer, category } = q;
  if (category !== fields.category.const) errors.push('category 须为资料分析');
  if (q.question_type !== 'single') errors.push('资料分析须为 single 单选');
  if (!fields.answer.enum.includes(answer)) errors.push('answer 须为 A–D 单个字母');
  if (typeof stem !== 'string' || !/\p{Script=Han}/u.test(stem)) errors.push('须有中文题干');
  if (!Array.isArray(options) || options.length !== 4 || options.some((o, i) =>
    o?.key !== 'ABCD'[i] || (o.text !== undefined && typeof o.text !== 'string')
    || (o.images !== undefined && (!Array.isArray(o.images) || o.images.some(img => typeof img !== 'string' || !img.trim())))
    || (!compact(o.text ?? '') && !o.images?.length))) {
    errors.push('须依次提供 A、B、C、D 四个非空选项');
  }
  if (errors.length) return { errors, warnings };
  const texts = options.map(o => o.text ?? '');
  const clean = texts.map(normalized);
  const images = options.filter(o => o.images?.length);
  // 回放的 content 含整篇材料，只有最后的设问决定选项类型。
  const prompt = compact(stem.split(/\n\s*\n/).at(-1).normalize('NFKC'));
  if (prompt.includes('()') && prompt.endsWith('?')) aiRule('填空句以句号收尾，不用问号');
  const isDeduction = deduction.test(prompt);
  // 综合题的完整文字陈述可附图（如 2025 Q77 的分数），附图不使相同陈述成为不同选项。
  const written = isDeduction && clean.every(Boolean);
  const choices = written ? clean : options.map((o, i) => JSON.stringify([clean[i], o.images ?? []]));
  if (new Set(choices).size !== 4) errors.push('选项内容重复');
  if (!written && images.length && (images.length !== 4 || clean.some(Boolean))) aiRule('图形选项须四项统一用图，不混排文字');
  if (clean.some(text => /^[A-D][.、:)]/.test(text))) aiRule('选项正文不重复标注字母');
  const explanation = typeof q.explanation === 'string' ? q.explanation : '';
  checkStyle([stem, ...texts], explanation, aiRule);
  if (isDeduction) {
    if (/最不?准确/.test(prompt)) aiRule('综合判断直接问正误，避免“最准确／最不准确”');
  } else if (!images.length) checkNumbers(prompt, clean, aiRule);
  return { errors, warnings };
}

function checkDeduction(q, errors) {
  if (!deduction.test(normalized(q.stem))) errors.push('综合分析须明确问四项说法的正误或能否推出');
  if (q.options.some(({ text = '' }) => {
    const s = normalized(text);
    return (s.match(/\p{Script=Han}/gu)?.length ?? 0) < 4 || numericOption(s)
      || /[①-⑳].*[①-⑳]/su.test(text) || /[<>].*[<>]/.test(s)
      || /^(?:选项|说法|表述|陈述|判断|结论|正确|错误|无法判断|以上|均为|都不|都对)/.test(s)
      || (change.test(s) && numericOption(s.replace(change, '')));
  })) {
    errors.push('综合分析四项须分别是可据材料核验的独立陈述，不能用数字、占位或组合项');
  }
  // 机械检查只认逐项依据的形态。正误、引用与界是否充分仍须独立复算。
  const parts = q.explanation.normalize('NFKC').split(/(?<![A-Za-z])([A-D])(?![A-Za-z])/u);
  const supported = new Set();
  for (let i = 1; i < parts.length; i += 2) {
    const reason = compact(parts[i + 1]).replace(/选项|项|正确|错误|不对|对|错|成立|不成立|故选/g, '');
    if (/\d|\p{Script=Han}{3}/u.test(reason)) supported.add(parts[i]);
  }
  if (supported.size !== 4) errors.push('综合分析 explanation 须按 A、B、C、D 逐项给原文或计算依据');
}

export function validateZiliao5Question(q) {
  if (!q || typeof q !== 'object') return { errors: ['题目须为对象'], warnings: [] };
  const result = inspectFace(q, false);
  const { errors } = result;
  if ('correct_answer' in q) errors.push('批次用 answer，correct_answer 是入库字段');
  if ('spatial' in q) errors.push('资料分析不使用 spatial');
  if (q.difficulty !== undefined && (!Number.isInteger(q.difficulty) || q.difficulty < 1 || q.difficulty > 5)) {
    errors.push('difficulty 须为 1–5 的整数或省略');
  }
  if (typeof q.explanation !== 'string' || !/\p{Script=Han}/u.test(q.explanation)
      || /^(?:(?:正确)?答案[是为:]?[A-D]|故?选[A-D]|(?:解析)?略|暂无解析|待补充)$/i.test(normalized(q.explanation))) {
    errors.push('须有中文 explanation，说明原文依据或计算过程');
  }
  if (!Array.isArray(q.tags) || !q.tags.length || q.tags.some(tag => typeof tag !== 'string' || !tagPattern.test(tag))) {
    errors.push('须用资料分析规范三级标签，综合分析使用 ' + comprehensive);
    return result;
  }
  const primary = q.tags[0].split('-@')[0];
  const [, group, leaf] = primary.split('-');
  const sub = q.sub_category;
  if (!fields.sub_category.enum.includes(sub)
      || !(sub === group || matchesSubtype(sub, group, leaf))) {
    errors.push('sub_category 须与资料分析 tags[0] 主标签一致');
  }
  if (!errors.length) {
    if (primary === comprehensive) checkDeduction(q, errors);
    else if (deduction.test(normalized(q.stem))) errors.push('综合判断须使用主标签 ' + comprehensive);
  }
  return result;
}

// 原库将材料并入 content，图在 stem_images 或 options 中，缺少新稿的解析、规范标签和材料外键。
export function validateZiliao5Reference({ category = '资料分析', question_type = 'single',
  content, stem = content, options, correct_answer, answer = correct_answer, explanation } = {}) {
  if (typeof options === 'string') {
    try { options = JSON.parse(options); }
    catch { return { errors: ['options 不是有效 JSON'], warnings: [] }; }
  }
  return inspectFace({ category, question_type, stem, options, answer, explanation }, true);
}

// 目录入口按 module-5 的清单、题目两阶段调度。直接传入组合对象时也执行同一套检查。
export function validateZiliao5Batch(input = {}) {
  const errors = [];
  const error = (loc, msg) => errors.push(loc + ' ' + msg);
  validateZiliao5Manifest(input.manifest, msg => error('manifest.json', msg));
  validateZiliao5Questions(input, error);
  return { errors, warnings: [] };
}

export function validateZiliao5Questions({ manifest, questions, materials, batchDir }, error) {
  if (!Array.isArray(materials)) return error('materials.json', '须为材料数组');
  if (!Array.isArray(questions)) return error('questions.json', '须为题目数组');
  const id = manifest?.batch_id;
  const material = materials[0];
  if (materials.length !== 1 || !material) error('materials.json', '资料分析须恰好 1 篇材料');
  if (material) {
    if (material.external_id !== id + '-M001') error('materials[0]', '材料 external_id 须为 <batch_id>-M001');
    checkMaterial(material, batchDir, msg => error('materials[0]', msg));
  }
  if (questions.length !== 5) error('questions.json', '资料分析须恰好 5 题');
  const letters = new Set();
  const faces = new Set();
  let deductions = 0;
  questions.forEach((q, i) => {
    const fail = msg => error('questions[' + i + ']', msg);
    if (!q || typeof q !== 'object') return fail('题目须为对象');
    if (q.external_id !== id + '-Q00' + (i + 1)) fail('external_id 须与批次和题序一致');
    if (!material || !q.material_id || q.material_id !== material.external_id) fail('material_id 须引用唯一材料的 external_id');
    const result = validateZiliao5Question(q);
    result.errors.forEach(fail);
    if (!result.errors.length) {
      // 多道综合题可共用问法，同时重复题干和四项才判重。
      const choices = q.options.map(o => JSON.stringify([normalized(o.text ?? ''), o.images ?? []])).sort();
      const face = JSON.stringify([normalized(q.stem), choices]);
      if (faces.has(face)) fail('本套题干和四项重复');
      faces.add(face);
    }
    checkPngs(q.stem_images, batchDir, fail);
    checkPngs(q.explanation_images, batchDir, fail);
    if (Array.isArray(q.options)) {
      const pictures = q.options.map(o => checkPngs(o?.images, batchDir, fail)).filter(Boolean);
      if (new Set(pictures).size !== pictures.length) fail('图形选项图片内容重复');
    }
    if (q.sub_category === '综合分析') deductions++;
    if (fields.answer.enum.includes(q.answer)) letters.add(q.answer);
  });
  for (const [i, item] of [material, ...questions].entries()) {
    for (const key of ['source', 'region', 'year']) {
      if (item?.[key] != null && item[key] !== manifest?.[key]) error(i ? 'questions[' + (i - 1) + ']' : 'materials[0]', key + ' 与批次不符');
    }
  }
  if (!deductions) error('questions.json', '至少 1 道综合分析题，题位不限');
  if (!letters.has('A') && !letters.has('D')) error('questions.json', '资料五题至少 1 题选 A 或 D');
  else if (letters.size < 3) error('questions.json', '资料五题答案须至少覆盖 3 个不同字母');
}
