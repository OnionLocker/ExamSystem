import fs from 'node:fs';
import path from 'node:path';
import { moduleOf } from '../src/aiPractice/practiceModules.js';
import { validateFigureImages, validateSpecManifest, validateSpecQuestion } from './full-ratio-5.mjs';
import { validateLogicStyle } from './luoji-5.mjs';

const subjects = ['物理', '化学', '生物', '地理'];
const planeRules = ['位置规律', '样式规律', '属性规律', '数量规律', '特殊规律', '黑白块类'];
const logicCore = { 翻译推理: 2, 加强题型: 1, 削弱题型: 1 };
const logicChoices = ['原因解释', '论证结构', '真假推理'];
const logicLeaves = [...Object.keys(logicCore), ...logicChoices];

const figure = { id: 'tuxing5', module: '图形题目', sub: '图形推理', field: 'plane_spatial_mix', keys: ['plane', 'spatial'] };
const science = { id: 'kexue5', module: '科学推理', sub: '科学推理', field: 'subject_mix', keys: subjects };
const logic = { id: 'luoji5', module: '判断推理', sub: '逻辑判断', field: 'subtype_mix', keys: logicLeaves };
const profiles = new Map([figure, science, logic].map(p => [`ai-quiz-spec-${p.id}`, p]));
const profileOf = m => profiles.get(m?.generation?.pipeline);
export const isModule5 = m => profiles.has(m?.generation?.pipeline);
export const isTuxing5 = m => profileOf(m) === figure;
export const isKexue5 = m => profileOf(m) === science;
export const isLuoji5 = m => profileOf(m) === logic;

export function validateModule5Manifest(m, rep) {
  const error = msg => rep.err('manifest.json', msg);
  const profile = profileOf(m);
  const constraints = validateSpecManifest(m, profile.id, profile.sub, error, { numbered: profile !== logic });
  if (m.module !== profile.module) error(`module 须为${profile.module}`);
  if (m.region !== '广东-模拟') error('region 须为广东-模拟');
  if (profile !== logic && m.year !== 2026) error('year 须为 2026');

  const mix = constraints?.[profile.field];
  if (profile === logic) {
    if (m.year !== Number(String(m.batch_id).split('-')[2]?.slice(0, 4))) error('year 须与 batch_id 年份一致');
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
  const { sub, field, keys } = profile;
  const category = profile === science ? '科学推理' : '判断推理';
  const mix = m.generation.batch_constraints?.[field];
  const actual = Object.fromEntries(keys.map(key => [key, 0]));
  if (questions.length !== 5) rep.err('questions.json', '单模块五题套必须恰好 5 题');
  if (profile === logic && materials.size) rep.err('materials.json', '逻辑判断须把条件写入题干，不使用材料');
  const stems = new Set();

  questions.slice(0, 5).forEach((q, index) => {
    if (!q) return;
    const loc = `questions[${index}]`;
    const error = msg => rep.err(loc, msg);
    const { images, options } = validateSpecQuestion(m, q, index + 1, materials, category, error);
    if (q.sub_category !== sub) error(`sub_category 须为${sub}`);
    const tags = Array.isArray(q.tags) ? q.tags.map(tag => resolveCanonicalTag(tag)?.parsed) : [];
    if (!tags.length || tags.some(t => t?.module !== '判断推理' || t.l2 !== sub)) {
      return error(`tags 须使用粉笔${sub}标签`);
    }
    if (profile === logic) {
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

  if (mix && Object.entries(actual).some(([key, count]) => (mix[key] ?? 0) !== count)) {
    rep.err('questions.json', `主标签统计 ${JSON.stringify(actual)} 与 ${field} 不符`);
  }
}

// 只生成空白题稿。保留空答案，避免未完成的题稿通过校验。
function scaffoldLogic(dir) {
  const batch_id = path.basename(dir);
  const date = batch_id.split('-')[2] || '';
  const subtype_mix = { ...logicCore, 原因解释: 1 };
  const manifest = {
    batch_id, kind: 'ai-generated', module: logic.module, source: `广东省考行测-${logic.sub}-${date}`,
    region: '广东-模拟', year: Number(date.slice(0, 4)),
    generation: { pipeline: `ai-quiz-spec-${logic.id}`, batch_constraints: { question_count: 5, subtype_mix } },
  };
  validateModule5Manifest(manifest, { err: (_, msg) => { throw new Error(msg); } });
  if (batch_id.length > 80 || manifest.year < 1990 || manifest.year > 2100) throw new Error('批次 ID 过长或年份越界');
  const leaves = Object.entries(subtype_mix).flatMap(([key, count]) => Array(count).fill(key));
  const questions = leaves.map((leaf, i) => ({
    external_id: `${batch_id}-Q00${i + 1}`, category: '判断推理', sub_category: '逻辑判断',
    question_type: 'single', tags: [`判断推理-逻辑判断-${leaf}`], stem: '',
    options: [...'ABCD'].map(key => ({ key, text: '' })), answer: '', explanation: '',
  }));
  fs.mkdirSync(dir);
  for (const [name, data] of Object.entries({ manifest, questions })) {
    fs.writeFileSync(path.join(dir, name + '.json'), JSON.stringify(data, null, 2) + '\n', { flag: 'wx' });
  }
}

if (import.meta.main) {
  const [, , command, dir] = process.argv;
  if (command !== 'scaffold' || !dir) {
    console.error('用法: node scripts/module-5.mjs scaffold <新目录/ai-luoji5-YYYYMMDD-slug>');
    process.exit(2);
  }
  try {
    scaffoldLogic(path.resolve(dir));
    console.log(`已创建逻辑判断五题空白稿 ${dir}`);
  } catch (err) {
    console.error(err.message);
    process.exit(1);
  }
}
