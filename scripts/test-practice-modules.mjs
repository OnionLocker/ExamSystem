import assert from 'node:assert/strict';
import fs from 'node:fs';
import { fileURLToPath } from 'node:url';

import {
  DAILY_SLUG,
  MODULES,
  dailyDateOf,
  dailySourceFromBatchId,
  moduleFromBatchId,
  moduleOf,
  nameOf,
  stampDailySource,
} from '../src/aiPractice/practiceModules.js';

assert.equal(DAILY_SLUG.tuxing, '图形题目');
assert.ok(MODULES.includes('图形题目'));
for (const module of ['政治理论', '常识判断']) {
  assert.ok(MODULES.includes(module));
  assert.equal(moduleOf({ module }), module);
  assert.equal(moduleOf({ category: module }), module);
  assert.equal(moduleOf({ source: `广东省考行测-${module}-专项-20260924` }), module);
}
assert.equal(moduleOf({ source: '广东省考常识应用练习' }), '常识判断');
assert.equal(moduleFromBatchId('daily-20260910-tuxing-abc123def'), '图形题目');
assert.equal(
  dailySourceFromBatchId('daily-20260910-tuxing-abc123def'),
  '广东省考行测-图形题目-20260910',
);
assert.equal(
  dailySourceFromBatchId('daily-20260909-yanyu-zzzz'),
  '广东省考行测-言语理解与表达-20260909',
);

const collected = {
  batch_id: 'daily-20260910-tuxing-deadbeef',
  module: '图形题目',
  category: '判断推理',
  source: '广东省考行测-图形题目-20260910',
};
assert.equal(moduleOf(collected), '图形题目');
assert.equal(dailyDateOf(collected), '2026-09-10');
assert.equal(nameOf(collected), '广东省考行测-图形题目-20260910');

for (const [profile, subject, module] of [
  ['tuxing5', '图形推理', '图形题目'],
  ['kexue5', '科学推理', '科学推理'],
  ['luoji5', '逻辑判断', '判断推理'],
  ['shutui5', '数字推理', '数量关系'],
  ['shuliang5', '数学运算', '数量关系'],
  ['yanyu5', '言语理解与表达', '言语理解与表达'],
  ['ziliao5', '资料分析', '资料分析'],
]) {
  const source = `广东省考行测-${subject}-20261217`;
  for (const slug of ['cedar-01', 'cedar-02']) {
    const batch_id = `ai-${profile}-20261217-${slug}`;
    assert.equal(moduleOf({ batch_id }), module);
    assert.equal(dailyDateOf({ batch_id }), '2026-12-17');
    assert.equal(nameOf({ batch_id, source }), `${source} · ${slug}`);
  }
}

const ziliao = { batch_id: 'ai-ziliao5-20261218-set01' };
assert.equal(moduleOf(ziliao), '资料分析');
assert.equal(dailyDateOf(ziliao), '2026-12-18');
assert.equal(nameOf(ziliao), '资料分析 · set01');
assert.equal(nameOf({ ...ziliao, display_title: '统计表' }), '统计表 · set01');
assert.equal(moduleOf({ batch_id: 'ai-ziliao5-20261218-tuxing-01', category: '图形题目' }), '资料分析');
assert.equal(moduleOf({ ...ziliao, category: '资料分析', sub_category: '综合分析', question_type: 'single' }), '资料分析');
assert.equal(stampDailySource(ziliao, [], []), '');
assert.equal(moduleFromBatchId('daily-20261218-ziliao-123'), '资料分析');

const yanyu = { batch_id: 'ai-yanyu5-20261218-set01' };
assert.equal(moduleOf(yanyu), '言语理解与表达');
assert.equal(dailyDateOf(yanyu), '2026-12-18');
assert.equal(nameOf(yanyu), '言语理解与表达 · set01');
assert.equal(nameOf({ ...yanyu, source: '广东省考行测-言语理解与表达-20261218' }), '广东省考行测-言语理解与表达-20261218 · set01');
assert.equal(nameOf({ ...yanyu, display_title: '言语专项' }), '言语专项 · set01');
assert.equal(moduleOf({ batch_id: 'ai-yanyu5-20261218-tuxing-01', category: '图形题目' }), '言语理解与表达');
for (const sub_category of ['逻辑填空', '片段阅读', '细节判断', '语句表达']) {
  assert.equal(moduleOf({ ...yanyu, category: '言语理解与表达', sub_category, question_type: 'single' }), '言语理解与表达');
}
assert.equal(stampDailySource(yanyu, [], []), '');
assert.equal(moduleFromBatchId('daily-20261218-yanyu-123'), '言语理解与表达');

const logic = { batch_id: 'ai-luoji5-20261218-set01' };
assert.equal(moduleOf(logic), '判断推理');
assert.equal(dailyDateOf(logic), '2026-12-18');
assert.equal(nameOf(logic), '逻辑判断 · set01');
assert.equal(nameOf({ ...logic, source: '广东省考行测-逻辑判断-20261218' }), '广东省考行测-逻辑判断-20261218 · set01');
assert.equal(moduleOf({ batch_id: 'ai-luoji5-20261218-tuxing-01', category: '判断推理' }), '判断推理');
assert.equal(moduleOf({ ...logic, category: '判断推理', sub_category: '逻辑判断', question_type: 'single' }), '判断推理');
assert.equal(stampDailySource(logic, [], []), '');

const sequence = { batch_id: 'ai-shutui5-20261218-set01' };
assert.equal(moduleOf(sequence), '数量关系');
assert.equal(dailyDateOf(sequence), '2026-12-18');
assert.equal(nameOf(sequence), '数字推理 · set01');
assert.equal(nameOf({ ...sequence, source: '广东省考行测-数字推理-20261218' }), '广东省考行测-数字推理-20261218 · set01');
assert.equal(nameOf({ ...sequence, display_title: '数推专项' }), '数推专项 · set01');
assert.equal(moduleOf({ batch_id: 'ai-shutui5-20261218-tuxing-01', category: '图形题目' }), '数量关系');
assert.equal(moduleOf({ ...sequence, category: '数量关系', sub_category: '数字推理', question_type: 'single' }), '数量关系');
assert.equal(stampDailySource(sequence, [], []), '');

const math = { batch_id: 'ai-shuliang5-20261218-set01' };
assert.equal(moduleOf(math), '数量关系');
assert.equal(dailyDateOf(math), '2026-12-18');
assert.equal(nameOf(math), '数学运算 · set01');
assert.equal(nameOf({ ...math, source: '广东省考行测-数学运算-20261218' }), '广东省考行测-数学运算-20261218 · set01');
assert.equal(nameOf({ ...math, display_title: '运算专项' }), '运算专项 · set01');
assert.equal(moduleOf({ batch_id: 'ai-shuliang5-20261218-tuxing-01', category: '图形题目' }), '数量关系');
assert.equal(moduleOf({ ...math, category: '数量关系', sub_category: '数学运算', question_type: 'single' }), '数量关系');
assert.equal(stampDailySource(math, [], []), '');
assert.equal(moduleFromBatchId('daily-20261218-shuliang-123'), '数量关系');

const targeted = {
  batch_id: '20260925_hermes_paizu_all_01', module: '数量关系',
  daily_plan_date: '2026-09-25',
  source: '广东省考行测-数量关系-排列组合问题综合-自主难度-20260925',
};
assert.equal(nameOf(targeted), '广东省考行测-数量关系-排列组合问题-综合-20260925');
assert.equal(nameOf({ ...targeted, source: '广东省考行测-数量关系-排列组合问题-位置限制与排队-mid-20260925' }),
  '广东省考行测-数量关系-排列组合问题-位置限制与排队-中等-20260925');
assert.equal(nameOf({ ...targeted, source: '广东省考行测-数量关系-排列组合问题-位置限制与排队-20260925' }),
  '广东省考行测-数量关系-排列组合问题-位置限制与排队-综合-20260925');
for (const [tier, label] of Object.entries({ easy: '简单', mid: '中等', hard: '困难', ladder: '综合', auto: '综合' })) {
  assert.equal(nameOf({ ...targeted, source: `广东省考行测-数量关系-排列组合问题-${tier}-20260925` }),
    `广东省考行测-数量关系-排列组合问题-${label}-20260925`);
  const source = `广东省考行测-数量关系-排列组合问题-位置限制与排队-${label}-20260925`;
  assert.equal(nameOf({ ...targeted, source }), source);
}
assert.equal(nameOf({ ...targeted, batch_id: 'daily-20260925-shuliang-123' }),
  '广东省考行测-数量关系-20260925');

assert.equal(
  moduleOf({
    category: '判断推理',
    source: '广东省考行测-图形题目-20260910',
    batch_id: 'daily-20260910-tuxing-1',
  }),
  '图形题目',
);
assert.equal(
  moduleOf({
    module: '判断推理',
    category: '判断推理',
    source: '广东省考行测-判断推理-20260910',
    batch_id: 'daily-20260910-panduan-1',
  }),
  '判断推理',
);
assert.equal(
  dailyDateOf({ batch_id: 'daily-20260910-tuxing-1' }),
  '2026-09-10',
);
assert.equal(
  nameOf({ batch_id: 'daily-20260910-tuxing-1', category: '科学推理' }),
  '广东省考行测-图形题目-20260910',
);

const manifest = {
  batch_id: 'daily-20260910-tuxing-cafe',
  source: '临时标题',
  module: '图形题目',
  kind: 'collected',
};
const questions = [{ category: '判断推理', source: '临时标题' }];
assert.equal(stampDailySource(manifest, questions, []), '广东省考行测-图形题目-20260910');
assert.equal(manifest.source, '广东省考行测-图形题目-20260910');
assert.equal(manifest.module, '图形题目');
assert.equal(questions[0].source, '广东省考行测-图形题目-20260910');

const importSrc = fs.readFileSync(fileURLToPath(new URL('./import-batch.mjs', import.meta.url)), 'utf8');
assert.match(importSrc, /if \(manifest\.kind !== 'ai-generated'\) return \[\];/);
assert.match(importSrc, /if \(manifest\.kind === 'ai-generated'\) \{/);
assert.match(importSrc, /function upsertDailyRun/);
assert.match(importSrc, /collected-import/);

assert.equal(
  nameOf({
    batch_id: '20260927_hermes_ziliao_tracka',
    source: '粤考日练-资料分析-mid-20260927',
    module: '资料分析',
  }),
  '粤考日练-资料分析-中等-20260927',
);
assert.equal(
  nameOf({
    batch_id: '20260927_hermes_ziliao_classic',
    source: '经典计算加练-资料分析-计算技法-mid-20260927',
    module: '资料分析',
  }),
  '经典计算加练-资料分析-计算技法-中等-20260927',
);
assert.equal(
  nameOf({
    batch_id: '20260927_hermes_ziliao_legacy',
    source: '广东省考行测-资料分析-综合训练-mid-20260927',
    module: '资料分析',
  }),
  '经典计算加练-资料分析-中等-20260927',
);
assert.equal(moduleOf({ source: '粤考日练-资料分析-mid-20260927' }), '资料分析');
assert.equal(moduleOf({ source: '经典计算加练-资料分析-mid-20260927' }), '资料分析');

console.log('ok: practice modules / DAILY_SLUG tuxing');
