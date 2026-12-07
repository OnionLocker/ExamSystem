import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import express from 'express';
import layouts from '../src/aiPractice/gd2026PaperLayout.json' with { type: 'json' };
import { paperFamily } from '../src/aiPractice/dailyPaperOrder.js';

const temp = fs.mkdtempSync(path.join(os.tmpdir(), 'question-paper-order-'));
process.env.EXAM_DB = path.join(temp, 'exam.db');
process.env.EXAM_DRAFT_DIR = path.join(temp, 'drafts');
process.env.EXAM_PRACTICE_REVIEW_DIR = path.join(temp, 'reviews');
const { default: db } = await import('../server/db.js');
const { default: questionsRouter } = await import('../server/routes/questions.js');
const insert = db.prepare(`INSERT INTO questions
  (external_id, category, sub_category, question_type, content, options, correct_answer, tags, batch_id)
  VALUES (?, ?, ?, 'single', '题序回归测试', ?, 'A', ?, ?)`);
const fixtures = [];
for (const [batch, module, rotated] of [
  ['20261104_hermes_alignment_yanyu_test','言语理解与表达',false],
  ['20261104_hermes_alignment_panduan_test','判断推理',true],
  ['daily-20261105-panduan-test','判断推理',false],
]) {
  const expected = [...layouts[module]];
  const pattern = [...expected];
  if (rotated) {
    // 旧日练卷：第二个翻译位被削弱替换，加强仍是 4 题；出题端按新模板还原题序。
    pattern[3] = '削弱题型';
    pattern[13] = '加强题型';
    expected[3] = '加强题型';
  }
  // Deliberately interleave insertion order; the API cannot rely on row order matching the paper.
  for (const i of [14,0,7,1,13,2,6,3,12,4,8,5,11,9,10]) {
    const family = pattern[i];
    const parent = family === '逻辑填空' ? '逻辑填空'
      : module === '判断推理' ? '逻辑判断' : family.startsWith('语句') ? '语句表达' : '片段阅读';
    const tag = family === '逻辑填空' ? `${module}-${parent}-语境分析` : `${module}-${parent}-${family}`;
    insert.run(`${batch}_${i+1}`,module,parent,JSON.stringify(['A','B','C','D'].map(key=>({key,text:key}))),JSON.stringify([tag]),batch);
  }
  fixtures.push({batch, pattern: expected});
}
const insertRepack = db.prepare(`INSERT INTO questions
  (external_id, category, question_type, content, options, correct_answer, tags, batch_id)
  VALUES (?, ?, ?, ?, ?, ?, ?, ?)`);
const batchesDir = new URL('../batches/', import.meta.url);
const repacks = fs.readdirSync(batchesDir).filter(name => name.startsWith('gd-zhengli-set-')).sort();
assert.equal(repacks.length, 7);
for (const batch of repacks) {
  const questions = JSON.parse(fs.readFileSync(new URL(`${batch}/questions.json`, batchesDir), 'utf8'));
  for (const q of questions) {
    insertRepack.run(q.external_id, q.category, q.question_type, q.stem,
      JSON.stringify(q.options), q.answer, JSON.stringify(q.tags), batch);
  }
  const common = batch.startsWith('gd-zhengli-set-01-')
    ? ['科技常识', '地理国情', '法律常识', '经济常识', '经济常识']
    : batch.startsWith('gd-zhengli-set-07-')
      ? ['科技常识', '地理国情', '地理国情', '法律常识', '经济常识']
      : layouts['政治理论与常识'].slice(10);
  fixtures.push({batch, pattern: [...layouts['政治理论与常识'].slice(0, 10), ...common]});
}
const before = db.prepare('SELECT * FROM questions ORDER BY id').all();
const app = express();
app.use('/api/questions',questionsRouter);
const server = app.listen(0,'127.0.0.1');
await new Promise(resolve=>server.once('listening',resolve));
const base = `http://127.0.0.1:${server.address().port}`;
try {
  for (const {batch,pattern} of fixtures) {
    let first;
    for (let i=0;i<3;i++) {
      const response = await fetch(`${base}/api/questions?${new URLSearchParams({batch_id:batch,random:'1',limit:'50'})}`);
      assert.equal(response.status,200);
      const {items,total} = await response.json();
      assert.equal(total,15);
      assert.deepEqual(items.map(paperFamily),pattern,`${batch}: full papers must follow the layout despite random=1`);
      for (let j=1;j<items.length;j++) {
        if (paperFamily(items[j-1]) === paperFamily(items[j])) {
          assert.ok(items[j-1].id < items[j].id, `${batch}: questions within a family retain their original order`);
        }
      }
      const ids = items.map(q=>q.id);
      if (first) assert.deepEqual(ids,first,`${batch}: repeated loads must be stable`);
      first = ids;
      assert.deepEqual(new Set(ids),new Set(before.filter(q=>q.batch_id===batch).map(q=>q.id)));
    }
  }
  assert.deepEqual(db.prepare('SELECT * FROM questions ORDER BY id').all(),before,
    'ordering must not write question data or reassign IDs');
  console.log('question API: seven politics/common-knowledge repacks, non-daily full papers, and rotating daily quotas keep a stable Guangdong order');
} finally {
  await new Promise(resolve=>server.close(resolve));
  db.close();
  fs.rmSync(temp,{recursive:true,force:true});
}
