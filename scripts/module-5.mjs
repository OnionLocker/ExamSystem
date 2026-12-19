import fs from 'node:fs';
import path from 'node:path';
import { moduleOf } from '../src/aiPractice/practiceModules.js';
import { isHeliumBatch, validateFigureImages, validateSpecManifest, validateSpecQuestion } from './full-ratio-5.mjs';
import { validateLogicStyle } from './luoji-5.mjs';
import { mathTopics, mathTopicTags, validateMathQuestion, validateMathBatch } from './shuliang-5.mjs';
import { sequencePatterns, validateSequenceQuestion } from './shutui-5.mjs';
import { defaultYanyuMix, validYanyuMix, validateYanyu5Batch, validateYanyu5Question, yanyuSubtypes } from './yanyu-5.mjs';
import { validateZiliao5Manifest, validateZiliao5Questions, ziliaoSlots } from './ziliao-5.mjs';

const subjects = ['物理', '化学', '生物', '地理'];
const planeRules = ['位置规律', '样式规律', '属性规律', '数量规律', '特殊规律', '黑白块类'];
const logicCore = { 翻译推理: 2, 加强题型: 1, 削弱题型: 1 };
const logicChoices = ['原因解释', '论证结构', '真假推理'];
const logicLeaves = [...Object.keys(logicCore), ...logicChoices];

const figure = { id: 'tuxing5', module: '图形题目', sub: '图形推理', field: 'plane_spatial_mix', keys: ['plane', 'spatial'] };
const science = { id: 'kexue5', module: '科学推理', sub: '科学推理', field: 'subject_mix', keys: subjects };
const logic = { id: 'luoji5', module: '判断推理', sub: '逻辑判断', field: 'subtype_mix', keys: logicLeaves };
const sequence = { id: 'shutui5', module: '数量关系', sub: '数字推理', field: 'pattern_mix', keys: sequencePatterns };
const math = { id: 'shuliang5', module: '数量关系', sub: '数学运算', field: 'topic_mix', keys: mathTopics };
const yanyu = { id: 'yanyu5', module: '言语理解与表达', sub: '言语理解与表达', field: 'subtype_mix', keys: yanyuSubtypes };
const textProfiles = [logic, sequence, math, yanyu];
const ziliao = { id: 'ziliao5', module: '资料分析', sub: '资料分析' };
const scaffoldProfiles = [...textProfiles, ziliao];
const profiles = new Map([figure, science, ...scaffoldProfiles].map(p => [`ai-quiz-spec-${p.id}`, p]));
const profileOf = m => isHeliumBatch(m) ? undefined : profiles.get(m?.generation?.pipeline);
export const isModule5 = m => Boolean(profileOf(m));
export const isTuxing5 = m => profileOf(m) === figure;
export const isKexue5 = m => profileOf(m) === science;
export const isLuoji5 = m => profileOf(m) === logic;
export const isShuliang5 = m => profileOf(m) === math;
export const isShutui5 = m => profileOf(m) === sequence;
export const isYanyu5 = m => profileOf(m) === yanyu;
export const isZiliao5 = m => profileOf(m) === ziliao;

export function validateModule5Manifest(m, rep) {
  const error = msg => rep.err('manifest.json', msg);
  const profile = profileOf(m);
  if (profile === ziliao) return validateZiliao5Manifest(m, error);
  const textOnly = textProfiles.includes(profile);
  const constraints = validateSpecManifest(m, profile.id, profile.sub, error, { numbered: !textOnly });
  if (m.module !== profile.module) error(`module 须为${profile.module}`);
  if (m.region !== '广东-模拟') error('region 须为广东-模拟');
  if (textOnly) {
    if (m.year !== Number(String(m.batch_id).split('-')[2]?.slice(0, 4))) error('year 须与 batch_id 年份一致');
  } else if (m.year !== 2026) error('year 须为 2026');

  const mix = constraints?.[profile.field];
  if (profile === yanyu) {
    if (!validYanyuMix(mix)) error('subtype_mix 须合计 5 题，逻辑填空 2 题，片段阅读和语句表达各至少 1 题，细节判断 0 或 1 题');
  } else if (profile === sequence || profile === math) {
    if (!mix || Object.keys(mix).length !== 5 || Object.entries(mix).some(([key, count]) => !profile.keys.includes(key) || count !== 1)) {
      error(profile === math ? 'topic_mix 须从八个数学运算主题中选五种，各 1 题' : 'pattern_mix 须从六种数字推理规律中选五种，各 1 题');
    }
  } else if (profile === logic) {
    if (!mix || Object.keys(mix).length !== 4 || Object.entries(logicCore).some(([key, n]) => mix[key] !== n)
        || !logicChoices.some(key => mix[key] === 1)) {
      error('subtype_mix 须为翻译推理 2、加强题型 1、削弱题型 1，原因解释、论证结构、真假推理任选一种 1 题');
    }
  } else if (profile === figure) {
    if (![3, 4].includes(mix?.plane) || mix.spatial !== 5 - mix.plane || Object.keys(mix).length !== 2) {
      error('plane_spatial_mix 须为 3 平面 + 2 空间或 4 平面 + 1 空间');
    }
  } else {
    // 练题页优先识别图形关键词，科学批次的短名也会参与匹配。
    if (moduleOf({ batch_id: m.batch_id }) === '图形题目') error('batch_id 短名会使科学套题进入图形题目页');
    if (![2, 3].includes(mix?.物理)
        || Object.entries(mix).some(([key, count]) => !subjects.includes(key) || (key !== '物理' && ![0, 1].includes(count)))
        || Object.values(mix).reduce((sum, count) => sum + count, 0) !== 5) {
      error('subject_mix 须合计 5 题，物理 2 或 3 题，化学、生物、地理各 0 或 1 题');
    }
  }
}

export function validateModule5Questions(dir, m, questions, materials, rep, resolveCanonicalTag) {
  const profile = profileOf(m);
  // 资料整篇校验共享材料和 PNG，其余带图套型沿用 SVG 规则。
  if (profile === ziliao) {
    return validateZiliao5Questions({ manifest: m, questions, materials: [...materials.values()], batchDir: dir },
      (loc, msg) => rep.err(loc, msg));
  }
  const { sub, field, keys } = profile;
  const category = profile === figure ? '判断推理' : profile.module;
  const tagModule = category === '数量关系' ? '数量关系' : '判断推理';
  const mix = m.generation.batch_constraints?.[field];
  const actual = Object.fromEntries(keys.map(key => [key, 0]));
  if (questions.length !== 5) rep.err('questions.json', '单模块五题套必须恰好 5 题');
  if (textProfiles.includes(profile) && materials.size) rep.err('materials.json', `${sub}须把条件写入题干，不使用材料`);
  const stems = new Set();
  let tables = 0;

  questions.slice(0, 5).forEach((q, index) => {
    if (!q || typeof q !== 'object') return;
    const loc = `questions[${index}]`;
    const error = msg => rep.err(loc, msg);
    const { images, options } = validateSpecQuestion(m, q, index + 1, materials, category, error);
    // 言语套跨多个小类，细节判断在粉笔树中是片段阅读的三级标签。
    if (profile === yanyu) {
      const result = validateYanyu5Question(q);
      result.errors.forEach(error);
      result.warnings.forEach(msg => rep.warn(loc, msg));
      return;
    }
    if (q.sub_category !== sub) error(`sub_category 须为${sub}`);
    const tags = Array.isArray(q.tags) ? q.tags.map(tag => resolveCanonicalTag(tag)?.parsed) : [];
    if (!tags.length || tags.some(t => t?.module !== tagModule || t.l2 !== sub)) {
      return error(`tags 须使用粉笔${sub}标签`);
    }
    if (profile === math) {
      if (keys.includes(q.topic_type)) actual[q.topic_type]++;
      const result = validateMathQuestion(q);
      result.errors.forEach(error);
      result.warnings.forEach(msg => rep.warn(loc, msg));
    } else if (profile === sequence) {
      if (keys.includes(q.pattern_type) && ++actual[q.pattern_type] > 1) error('数字推理 pattern_type 不得重复');
      const table = validateSequenceQuestion(q, options, tags, stems, error);
      if (table && ++tables > 1) error('每套至多 1 道数阵');
    } else if (profile === logic) {
      if (tags.some(t => !logicLeaves.includes(t.l3) || t.l4)) return error('逻辑判断标签须为指定的六种子题型');
      actual[tags[0].l3]++;
      if (q.material_id != null || q.spatial != null) error('逻辑判断不使用 material_id 或 spatial');
      validateLogicStyle(q.stem, options, stems, error, msg => rep.warn(loc, msg));
    } else if (profile === figure) {
      const spatial = tags[0].l3 === '空间类';
      if (tags.some(t => spatial ? t.l3 !== '空间类' : !planeRules.includes(t.l3))) {
        return error('图形标签须为指定的平面规律或空间类，不能混用');
      }
      actual[spatial ? 'spatial' : 'plane']++;
      validateFigureImages(dir, q, images, spatial, rep, error);
    } else {
      const subject = tags[0].l3.slice('科学推理-'.length);
      if (!subjects.includes(subject) || (q.subject != null && q.subject !== subject)) {
        return error('科学推理 subject 须与 tags[0] 对应的物理、化学、生物或地理一致');
      }
      actual[subject]++;
    }
  });

  if (profile === math) validateMathBatch(questions, msg => rep.err('questions.json', msg));
  if (profile === yanyu) {
    const result = validateYanyu5Batch(questions, msg => rep.err('questions.json', msg));
    Object.assign(actual, result.actual);
  }
  if (mix && Object.entries(actual).some(([key, count]) => (mix[key] ?? 0) !== count)) {
    rep.err('questions.json', `主标签统计 ${JSON.stringify(actual)} 与 ${field} 不符`);
  }
}

const yanyuTags = {
  逻辑填空: '逻辑填空-语境分析', 片段阅读: '片段阅读-中心理解题',
  细节判断: '片段阅读-细节判断题', 语句表达: '语句表达-语句填空题',
};

// 只生成空白题稿。保留空答案，避免未完成的题稿通过校验。
function scaffold(dir) {
  const batch_id = path.basename(dir);
  const profile = scaffoldProfiles.find(p => batch_id.startsWith(`ai-${p.id}-`));
  if (!profile) throw new Error('batch_id 前缀须为 ' + scaffoldProfiles.map(p => `ai-${p.id}-`).join('、'));
  const date = batch_id.split('-')[2] || '';
  const mix = profile === ziliao ? null : profile === yanyu ? defaultYanyuMix
    : profile === logic ? { ...logicCore, 原因解释: 1 }
    : Object.fromEntries(profile.keys.slice(0, 5).map(key => [key, 1]));
  const manifest = {
    batch_id, kind: 'ai-generated', module: profile.module, source: `广东省考行测-${profile.sub}-${date}`,
    region: '广东-模拟', year: Number(date.slice(0, 4)),
    ...(profile === ziliao ? { profile: 'ziliao-5' } : {}),
    generation: { pipeline: `ai-quiz-spec-${profile.id}`,
      batch_constraints: { question_count: 5, ...(mix ? { [profile.field]: mix } : { material_count: 1 }) } },
  };
  validateModule5Manifest(manifest, { err: (_, msg) => { throw new Error(msg); } });
  if (batch_id.length > 80 || manifest.year < 1990 || manifest.year > 2100) throw new Error('批次 ID 过长或年份越界');
  const material = { external_id: `${batch_id}-M001`, reading_profile: 'text', content: '', images: [] };
  const slots = profile === ziliao ? ziliaoSlots.map(([sub_category, tag]) => ({
    sub_category, tags: [`资料分析-${tag}`], material_id: material.external_id,
  })) : Object.entries(mix).flatMap(([leaf, count]) => Array(count).fill({
    sub_category: profile === yanyu ? leaf : profile.sub,
    tags: [profile === yanyu ? `${profile.module}-${yanyuTags[leaf]}`
      : `${profile.module}-${profile.sub}-${profile === math ? mathTopicTags[leaf][0] : leaf}`],
    ...(profile === sequence ? { pattern_type: leaf } : {}),
    ...(profile === math ? { topic_type: leaf } : {}),
  }));
  const questions = slots.map((slot, i) => ({
    external_id: `${batch_id}-Q00${i + 1}`, category: profile.module, ...slot, question_type: 'single', stem: '',
    options: [...'ABCD'].map(key => ({ key, text: '' })), answer: '', explanation: '',
  }));
  fs.mkdirSync(dir);
  const files = { manifest, questions };
  if (profile === ziliao) files.materials = [material];
  for (const [name, data] of Object.entries(files)) {
    fs.writeFileSync(path.join(dir, name + '.json'), JSON.stringify(data, null, 2) + '\n', { flag: 'wx' });
  }
  return profile.sub;
}

if (import.meta.main) {
  const [, , command, dir] = process.argv;
  if (command !== 'scaffold' || !dir) {
    console.error('用法: node scripts/module-5.mjs scaffold <新目录/ai-{luoji5|shutui5|shuliang5|yanyu5|ziliao5}-YYYYMMDD-slug>');
    process.exit(2);
  }
  try {
    const sub = scaffold(path.resolve(dir));
    console.log(`已创建${sub}五题空白稿 ${dir}`);
  } catch (err) {
    console.error(err.message);
    process.exit(1);
  }
}
