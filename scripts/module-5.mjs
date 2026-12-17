import { moduleOf } from '../src/aiPractice/practiceModules.js';
import { validateFigureImages, validateSpecManifest, validateSpecQuestion } from './full-ratio-5.mjs';

export const isTuxing5 = m => m?.generation?.pipeline === 'ai-quiz-spec-tuxing5';
export const isKexue5 = m => m?.generation?.pipeline === 'ai-quiz-spec-kexue5';
const subjects = ['物理', '化学', '生物', '地理'];
const planeRules = ['位置规律', '样式规律', '属性规律', '数量规律', '特殊规律', '黑白块类'];

export function validateModule5Manifest(m, rep) {
  const error = msg => rep.err('manifest.json', msg);
  const figure = isTuxing5(m);
  const module = figure ? '图形题目' : '科学推理';
  const constraints = validateSpecManifest(m, figure ? 'tuxing5' : 'kexue5', figure ? '图形推理' : '科学推理', error);
  if (m.module !== module) error(`module 须为${module}`);
  if (m.region !== '广东-模拟') error('region 须为广东-模拟');
  if (m.year !== 2026) error('year 须为 2026');

  if (figure) {
    const mix = constraints?.plane_spatial_mix;
    if (![3, 4].includes(mix?.plane) || mix.spatial !== 5 - mix.plane || Object.keys(mix).length !== 2) {
      error('plane_spatial_mix 须为 3 平面 + 2 空间或 4 平面 + 1 空间');
    }
  } else {
    // 练题页优先识别图形关键词，科学批次的短名也会参与匹配。
    if (moduleOf({ batch_id: m.batch_id }) === '图形题目') error('batch_id 短名会使科学套题进入图形题目页');
    const mix = constraints?.subject_mix;
    if (![2, 3].includes(mix?.物理)
        || Object.entries(mix).some(([key, count]) => !subjects.includes(key) || (key !== '物理' && ![0, 1].includes(count)))
        || Object.values(mix).reduce((sum, count) => sum + count, 0) !== 5) {
      error('subject_mix 须合计 5 题，物理 2 或 3 题，化学、生物、地理各 0 或 1 题');
    }
  }
}

export function validateModule5Questions(dir, m, questions, materials, rep, resolveCanonicalTag) {
  const figure = isTuxing5(m);
  const category = figure ? '判断推理' : '科学推理';
  const sub = figure ? '图形推理' : '科学推理';
  const field = figure ? 'plane_spatial_mix' : 'subject_mix';
  const mix = m.generation.batch_constraints?.[field];
  const actual = figure ? { plane: 0, spatial: 0 } : Object.fromEntries(subjects.map(key => [key, 0]));
  if (questions.length !== 5) rep.err('questions.json', '单模块五题套必须恰好 5 题');

  questions.slice(0, 5).forEach((q, index) => {
    if (!q) return;
    const error = msg => rep.err(`questions[${index}]`, msg);
    const { images } = validateSpecQuestion(m, q, index + 1, materials, category, error);
    if (q.sub_category !== sub) error(`sub_category 须为${sub}`);
    const tags = Array.isArray(q.tags) ? q.tags.map(tag => resolveCanonicalTag(tag)?.parsed) : [];
    if (!tags.length || tags.some(t => t?.module !== '判断推理' || t.l2 !== sub)) {
      return error(`tags 须使用粉笔${sub}标签`);
    }
    if (figure) {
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
