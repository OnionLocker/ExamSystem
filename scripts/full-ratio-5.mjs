// 五道整体配比的附加约束。通用批次、图片路径及知识树校验仍由 validate-batch 负责。
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

function parseBatchId(id) {
  if (typeof id !== 'string') return null;
  const match = /^ai-((?:helium-)?[a-z0-9]+)-(\d{8})-([a-zA-Z0-9]+(?:-[a-zA-Z0-9]+)*)$/.exec(id);
  if (!match) return null;
  const [, profile, date, slug] = match;
  const iso = date.replace(/^(....)(..)(..)$/, '$1-$2-$3');
  const parsed = new Date(iso);
  if (!parsed.getUTCFullYear() || parsed.toISOString().slice(0, 10) !== iso) return null;
  return { profile, date, slug };
}

// Helium 可沿用五题卷配置。只认已支持的盲解流程，figure_quiz、quiz_lite 等仍须验回执。
const heliumProfiles = new Set([
  'helium-yanyu', 'helium-luoji', 'helium-shuliang', 'helium-ziliao', 'helium-ketui', 'helium-tutui',
]);
const fullRatioPipeline = 'ai-quiz-spec-fullratio5';
export function heliumProfile(m) {
  if (m?.kind !== 'ai-generated') return null;
  const profile = parseBatchId(m.batch_id)?.profile;
  if (!heliumProfiles.has(profile)) return null;
  const pipeline = m.generation?.pipeline;
  if (pipeline == null || pipeline === fullRatioPipeline) return profile;
  if (typeof pipeline !== 'string') return null;
  const quiz = /^ai-(?:quiz-spec|helium)-([a-z]+)-?\d+$/.exec(pipeline);
  return quiz && profile === `helium-${quiz[1]}` ? profile : null;
}

export const isHeliumBatch = m => heliumProfile(m) !== null;
export const isFullRatio5 = m => m?.generation?.pipeline === fullRatioPipeline && !isHeliumBatch(m);
export const TECH_TAG = '判断推理-科学推理-科学推理-科技';
const categories = ['言语理解与表达', '数量关系', '判断推理', '科学推理', '资料分析'];
const kernel = fileURLToPath(new URL('./spatial-kernel.mjs', import.meta.url));
const list = value => Array.isArray(value) ? value : [];

export function validateSpecManifest(m, profile, title, error, { numbered = true } = {}) {
  const batch = parseBatchId(m.batch_id);
  if (batch?.profile !== profile || (numbered && !/-\d{2}$/.test(batch.slug))) {
    error(`batch_id 须为 ai-${profile}-YYYYMMDD-<slug>${numbered ? '-<nn>' : ''}，日期须有效`);
  } else if (m.source !== `广东省考行测-${title}-${batch.date}`) {
    error(`source 须为 广东省考行测-${title}-YYYYMMDD，日期须与 batch_id 一致`);
  }
  if (m.kind !== 'ai-generated') error('kind 须为 ai-generated');
  const constraints = m.generation.batch_constraints;
  if (constraints?.question_count !== 5) error('batch_constraints.question_count 须为 5');
  return constraints;
}

export function validateFullRatioManifest(m, rep) {
  const error = msg => rep.err('manifest.json', msg);
  const constraints = validateSpecManifest(m, 'fullratio5', '五道整体配比', error);
  if (m.module !== undefined && m.module !== '混合') error('module 须为混合或省略');
  if (JSON.stringify(constraints?.full_ratio_slots) !== '[1,2,3,4,5]') {
    error('batch_constraints.full_ratio_slots 须为 [1,2,3,4,5]');
  }
}

// 五题批次共用题号、单选、解析和配图约束。题序和标签范围由各自的流程决定。
export function validateSpecQuestion(m, q, slot, materials, category, error) {
  if (q.category !== category) error(`第 ${slot} 题 category 须为 ${category}`);
  if (q.external_id !== `${m.batch_id}-Q00${slot}`) error('external_id 须与批次和题序一致');
  if (q.source != null && q.source !== m.source) error('source 与批次不符');
  if (q.question_type !== 'single' || typeof q.answer !== 'string' || !/^[A-D]$/.test(q.answer)) {
    error('question_type 须为 single，answer 须为 A–D 单个字母');
  }
  const options = list(q.options);
  if (options.length !== 4 || !['A', 'B', 'C', 'D'].every(key => options.some(o => o?.key === key))) {
    error('options 必须有 A、B、C、D 四个不同的 key');
  }
  if (options.some(o => o?.text != null && typeof o.text !== 'string')) error('选项 text 须为字符串');
  const choices = options.map(o => JSON.stringify([String(o?.text ?? '').trim(), list(o?.images)]));
  if (new Set(choices).size !== choices.length) error('选项内容重复');
  if (typeof q.explanation !== 'string' || !/\p{Script=Han}/u.test(q.explanation)) error('须有中文 explanation');
  const tags = list(q.tags);
  if (!tags.length || tags.some(tag => typeof tag !== 'string' || !tag.trim())) error('须填写 tags[0] 主知识点及有效标签');
  const tag = typeof tags[0] === 'string' ? tags[0] : '';
  const stem = list(q.stem_images);
  const images = [...stem, ...options.flatMap(o => list(o?.images)), ...list(q.explanation_images),
    ...list(materials.get(q.material_id)?.images)];
  const logic = category === '判断推理' && q.sub_category === '逻辑判断';
  const textOnly = logic || category === '言语理解与表达' || category === '数量关系';
  if (textOnly && images.length) error(logic ? '逻辑判断只允许文字' : '言语、数量只允许文字或公式');
  if (!textOnly && images.some(img => typeof img !== 'string' || !img.endsWith('.svg'))) {
    error('本题图片须为 .svg');
  }
  if ((category === '判断推理' && !logic) || category === '科学推理') {
    if (!stem.length) error('stem_images 须包含 SVG 题图');
    const illustrated = options.filter(o => list(o?.images).length).length;
    if (illustrated && illustrated !== 4) error('图推、科学分图须给四个选项分别配图');
  }
  return { options, tag, images };
}

export function validateFigureImages(dir, q, images, spatial, rep, error) {
  if (!spatial && q.spatial != null) error('空间题须标注空间类');
  if (spatial && rep.ok) checkSpatial(dir, q, images, error);
}

export function validateFullRatioQuestions(dir, m, questions, materials, rep) {
  if (questions.length !== 5) rep.err('questions.json', '五道整体配比必须恰好 5 题');
  if (materials.size > 1 || (materials.size && !materials.has(questions[4]?.material_id))) {
    rep.err('materials.json', '只允许一篇材料，须由第 5 题引用，也可内嵌题干');
  }
  for (const material of materials.values()) {
    if (material.source != null && material.source !== m.source) rep.err('materials.json', 'source 与批次不符');
    if (typeof material.external_id !== 'string' || !material.external_id.trim()
        || typeof material.content !== 'string' || !material.content.trim()) {
      rep.err('materials.json', '材料 ID 和正文须为非空字符串');
    }
  }

  questions.slice(0, 5).forEach((q, index) => {
    if (!q) return;
    const slot = index + 1;
    const error = msg => rep.err(`questions[${index}]`, msg);
    const { options, tag, images } = validateSpecQuestion(m, q, slot, materials, categories[index], error);
    if (slot !== 5 && q.material_id) error('只有第 5 题可引用材料');

    if (slot === 1) {
      const focus = tag.startsWith('言语理解与表达-逻辑填空-') ? '逻辑填空'
        : /^言语理解与表达-片段阅读-(中心理解|细节判断)题(?:-|$)/.exec(tag)?.[1];
      if (!focus || (q.sub_category != null && q.sub_category !== focus)) error('言语主标签须匹配逻辑填空、中心理解或细节判断');
      if ([q.stem, ...options.map(o => o?.text)].some(text => /\$[^$]+\$/.test(text))) error('言语题面仅限纯文字');
    }
    if (slot === 2 && q.sub_category !== '数学运算') error('数量 sub_category 须为数学运算');
    if (slot === 3) {
      if (q.sub_category !== '图形推理' || !/^判断推理-图形推理-/.test(tag)) error('须为图形推理并使用对应主标签');
      const spatial = /^判断推理-图形推理-空间类(?:-|$)/.test(tag);
      validateFigureImages(dir, q, images, spatial, rep, error);
    }
    if (slot === 4) {
      const subject = /^判断推理-科学推理-科学推理-(物理|化学|生物|地理|科技)$/.exec(tag)?.[1];
      if (q.sub_category !== '科学推理' || !subject || (q.subject != null && q.subject !== subject)) {
        error('科学推理须标注物理、化学、生物、地理或科技，subject 与主标签须一致');
      }
    }
  });
}

// 复用 CLI 的 stdout 模式，避免写入批次目录或另算几何。可用多组输入生成干扰项。
function checkSpatial(dir, { spatial: runs, options }, images, error) {
  if (!list(runs).length) return error('空间题须提供 spatial 内核输入清单');
  const section = runs.some(run => run?.command === 'section');
  if (section && options.some(o => !list(o.images).length)) {
    return error('截面题须给四个选项分别配截面图 (*.exam.svg)，禁止纯文字猜几何体');
  }
  const sectionOptions = new Set(section ? options.flatMap(o => o.images) : []);
  const rendered = new Set();
  const sections = new Set();
  for (const run of runs) {
    const { command, input } = run || {};
    if (!['project', 'section', 'assembly', 'unfold'].includes(command)
        || typeof input !== 'string' || !/^[\w-]+\.json$/.test(input)) {
      return error('spatial 需提供内核 command 和批次根目录下的 input JSON 文件名');
    }
    const file = path.join(dir, input);
    if (!fs.lstatSync(file, { throwIfNoEntry: false })?.isFile()) return error(`缺少内核输入 ${input}`);
    const result = spawnSync(process.execPath, [kernel, command, '--input', file], {
      encoding: 'utf8', timeout: 15000, maxBuffer: 16 * 1024 * 1024,
    });
    if (result.status !== 0) return error(`spatial-kernel ${command} 失败: ${result.stderr || result.error}`);
    const { svg } = JSON.parse(result.stdout);
    if (command === 'section') sections.add(svg.exam);
    const views = command === 'section' ? [svg] : Object.values(svg ?? {});
    for (const view of views) rendered.add(view.exam);
  }
  for (const image of images) {
    // 同一题可混用投影等题干图，但截面选项只能来自 section。
    const isCut = sectionOptions.has(image);
    const allowed = isCut ? sections : rendered;
    if (!image.endsWith('.exam.svg') || !allowed.has(fs.readFileSync(path.join(dir, image), 'utf8'))) {
      const source = isCut ? '截面选项只接受 section 生成的' : '空间题只接受';
      error(`${image} 与 spatial-kernel 输出不符，${source} *.exam.svg 试卷版原件`);
    }
  }
}
