#!/usr/bin/env node
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { validateBatch, validateQuestionPrimaryTag } from './validate-batch.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const tempRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'batch-tag-gate-'));
const dbPath = path.join(tempRoot, 'exam.db');
process.env.EXAM_DB = dbPath;

const { default: db } = await import('../server/db.js');

const baseOpts = [
  { key: 'A', text: '选项A' },
  { key: 'B', text: '选项B' },
  { key: 'C', text: '选项C' },
  { key: 'D', text: '选项D' },
];

function makeBatch(name, manifestOverrides, questions, materials = []) {
  const dir = path.join(tempRoot, name);
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(
    path.join(dir, 'manifest.json'),
    JSON.stringify({
      batch_id: name,
      source: '门禁单元测试',
      region: '广东-模拟',
      year: 2026,
      kind: 'collected',
      ...manifestOverrides,
    }, null, 2),
  );
  fs.writeFileSync(path.join(dir, 'questions.json'), JSON.stringify(questions, null, 2));
  if (materials.length) {
    fs.writeFileSync(path.join(dir, 'materials.json'), JSON.stringify(materials, null, 2));
  }
  return dir;
}

// 1. 缺标签拦截（覆盖 collected 批次中全部非豁免类别 + 判断推理/科学推理）
for (const [idx, item] of [
  { category: '数量关系', sub_category: '数学运算', tags: [] },
  { category: '资料分析', tags: [] },
  { category: '言语理解与表达', tags: [] },
  { category: '政治理论', tags: [] },
  { category: '科学推理', sub_category: '科学推理', tags: [] },
  { category: '判断推理', sub_category: '科学推理', tags: [] },
].entries()) {
  const dir = makeBatch(`missing-${idx}`, {}, [{
    external_id: `missing-${idx}-q1`,
    ...item,
    question_type: 'single',
    stem: '测试缺标签拦截题干',
    options: baseOpts,
    answer: 'A',
  }]);
  const { rep } = validateBatch(dir);
  assert.equal(rep.ok, false, `missing tag should fail for ${item.category}/${item.sub_category || ''}`);
  assert.match(rep.errors.map((e) => e.msg).join('\n'), /缺少规范主知识点标签/);

  const imp = spawnSync(process.execPath, [path.join(ROOT, 'scripts', 'import-batch.mjs'), dir], {
    cwd: ROOT,
    env: { ...process.env, EXAM_DB: dbPath },
    encoding: 'utf8',
  });
  assert.notEqual(imp.status, 0);
  assert.equal(db.prepare('SELECT COUNT(*) n FROM questions WHERE external_id = ?').get(`missing-${idx}-q1`).n, 0);
}

// 2. 非法标签 & 模块不一致拦截
for (const [idx, badQ] of [
  { category: '资料分析', tags: ['增长率'] },
  { category: '资料分析', tags: ['资料分析-综合分析-综合判断'] },
  { category: '数量关系', sub_category: '数学运算', tags: ['数量关系-数学运算-排列组合'] },
  { category: '数量关系', sub_category: '数学运算', tags: ['资料分析-ABRX类-基期量计算与比较'] },
  { category: '数量关系', sub_category: '数字推理', tags: ['数量关系-数学运算-行程问题'] },
  { category: '科学推理', sub_category: '科学推理', tags: ['判断推理-逻辑判断-翻译推理'] },
  { category: '判断推理', sub_category: '科学推理', tags: ['判断推理-逻辑判断-翻译推理'] },
].entries()) {
  const dir = makeBatch(`invalid-${idx}`, {}, [{
    external_id: `invalid-${idx}-q1`,
    ...badQ,
    question_type: 'single',
    stem: '测试非法标签拦截题干',
    options: baseOpts,
    answer: 'B',
  }]);
  const { rep } = validateBatch(dir);
  assert.equal(rep.ok, false, `invalid tag should fail: ${JSON.stringify(badQ)}`);
}

// 3. 合法放行 + 豁免 + 别名归一化 + -@子考法 + 资料分析综合分析题（collected 批次实导入）
const goodDir = makeBatch('collected-good-gate', {}, [
  {
    external_id: 'good-cs-exempt',
    category: '常识判断',
    question_type: 'single',
    stem: '常识判断豁免空标签',
    options: baseOpts,
    answer: 'A',
    tags: [],
  },
  {
    external_id: 'good-pd-exempt',
    category: '判断推理',
    sub_category: '逻辑判断',
    question_type: 'single',
    stem: '逻辑判断豁免空标签',
    options: baseOpts,
    answer: 'B',
    tags: [],
  },
  {
    external_id: 'good-zl-judge',
    category: '资料分析',
    question_type: 'single',
    stem: '能够从上述资料中推出的是：',
    options: baseOpts,
    answer: 'C',
    tags: ['资料分析-综合分析-综合分析题'],
  },
  {
    external_id: 'good-zl-alias-subkaofa',
    category: '资料分析',
    question_type: 'single',
    stem: '资料分析综合分析别名与副标签归一化',
    options: baseOpts,
    answer: 'D',
    tags: ['资料分析-综合分析-综合分析', 'paper_style:gd'],
  },
  {
    external_id: 'good-zz-alias',
    category: '政治理论',
    question_type: 'single',
    stem: '政治理论别名归一化',
    options: baseOpts,
    answer: 'B',
    tags: ['政治理论-新思想-重要文件'],
  },
  {
    external_id: 'good-zl-kaofa',
    category: '资料分析',
    question_type: 'single',
    stem: '带-@子考法后缀放行',
    options: baseOpts,
    answer: 'A',
    tags: ['资料分析-ABRX类-基期量计算与比较-@base-compare'],
  },
  {
    external_id: 'good-ketui-alias',
    category: '科学推理',
    sub_category: '科学推理',
    question_type: 'single',
    stem: '科学推理别名归一化',
    options: baseOpts,
    answer: 'A',
    knowledge_point: '科学推理-力学-受力平衡',
  },
]);

const goodRes = validateBatch(goodDir);
assert.equal(goodRes.rep.ok, true, JSON.stringify(goodRes.rep.errors));

const goodImp = spawnSync(process.execPath, [path.join(ROOT, 'scripts', 'import-batch.mjs'), goodDir], {
  cwd: ROOT,
  env: { ...process.env, EXAM_DB: dbPath },
  encoding: 'utf8',
});
assert.equal(goodImp.status, 0, goodImp.stderr || goodImp.stdout);

const getTags = (eid) => JSON.parse(db.prepare('SELECT tags FROM questions WHERE external_id = ?').get(eid).tags);
assert.deepEqual(getTags('good-cs-exempt'), []);
assert.deepEqual(getTags('good-pd-exempt'), []);
assert.deepEqual(getTags('good-zl-judge'), ['资料分析-综合分析-综合分析题']);
assert.deepEqual(getTags('good-zl-alias-subkaofa'), ['资料分析-综合分析-综合分析题', 'paper_style:gd']);
assert.deepEqual(getTags('good-zz-alias'), ['政治理论-时事政治-重要文件']);
assert.deepEqual(getTags('good-zl-kaofa'), ['资料分析-ABRX类-基期量计算与比较-@base-compare']);
assert.deepEqual(getTags('good-ketui-alias'), ['判断推理-科学推理-科学推理-物理']);

// 4. ai-generated 对资料分析-综合分析-综合分析题放行（验证单题校验 + validateBatch）
const aiRes = validateQuestionPrimaryTag({
  category: '资料分析',
  tags: ['资料分析-综合分析-综合分析题'],
});
assert.equal(aiRes.error, undefined);
assert.equal(aiRes.resolved.canonicalTag, '资料分析-综合分析-综合分析题');

// 5. import-zhenti.mjs 门禁测试：缺/非法标签拦截，合法+别名规范化入库
const badZhenti = path.join(tempRoot, 'bad-zhenti.json');
fs.writeFileSync(badZhenti, JSON.stringify({
  year: 2026,
  exam: '广东省考模拟测试',
  paper: '省直卷',
  title: '坏真题包',
  questions: [
    {
      number: 1,
      module: '数量关系',
      subtype: '数学运算',
      stem: '无标签数量题',
      options: { A: '1', B: '2', C: '3', D: '4' },
      correct_answer: 'A',
      knowledge_points: [],
    },
  ],
}, null, 2));

const badZhentiRun = spawnSync(process.execPath, [path.join(ROOT, 'scripts', 'import-zhenti.mjs'), badZhenti], {
  cwd: ROOT,
  env: { ...process.env, EXAM_DB: dbPath },
  encoding: 'utf8',
});
assert.notEqual(badZhentiRun.status, 0);
assert.match(`${badZhentiRun.stderr}\n${badZhentiRun.stdout}`, /知识点标签校验未通过/);
assert.equal(db.prepare("SELECT COUNT(*) n FROM questions WHERE batch_id LIKE 'zhenti-2026-广东省考模拟测试%'").get().n, 0);

const goodZhenti = path.join(tempRoot, 'good-zhenti.json');
fs.writeFileSync(goodZhenti, JSON.stringify({
  year: 2026,
  exam: '广东省考合法测试',
  paper: '县级卷',
  title: '好真题包',
  questions: [
    {
      number: 1,
      module: '常识判断',
      stem: '常识豁免真题',
      options: { A: '1', B: '2', C: '3', D: '4' },
      correct_answer: 'A',
      knowledge_points: [],
    },
    {
      number: 2,
      module: '判断推理',
      subtype: '科学推理',
      stem: '科学推理真题带别名',
      options: { A: '1', B: '2', C: '3', D: '4' },
      correct_answer: 'B',
      knowledge_points: ['科学推理-化学-酸碱与 pH'],
    },
    {
      number: 3,
      module: '政治理论',
      stem: '政治理论真题',
      options: { A: '1', B: '2', C: '3', D: '4' },
      correct_answer: 'C',
      knowledge_points: ['政治理论-马克思主义-马克思主义哲学'],
    },
  ],
}, null, 2));

const goodZhentiRun = spawnSync(process.execPath, [path.join(ROOT, 'scripts', 'import-zhenti.mjs'), goodZhenti], {
  cwd: ROOT,
  env: { ...process.env, EXAM_DB: dbPath },
  encoding: 'utf8',
});
assert.equal(goodZhentiRun.status, 0, goodZhentiRun.stderr || goodZhentiRun.stdout);
assert.deepEqual(getTags('zhenti-2026-广东省考合法测试-县级卷-1'), []);
assert.deepEqual(getTags('zhenti-2026-广东省考合法测试-县级卷-2'), ['判断推理-科学推理-科学推理-化学']);
assert.deepEqual(getTags('zhenti-2026-广东省考合法测试-县级卷-3'), ['政治理论-马克思主义-马克思主义哲学']);

db.close();
fs.rmSync(tempRoot, { recursive: true, force: true });
console.log('batch tag gate: ok');
