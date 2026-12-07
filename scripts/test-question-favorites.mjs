import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import express from 'express';
import Database from 'better-sqlite3';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { createServer } from 'vite';
import { moduleOf } from '../src/aiPractice/practiceModules.js';

const temp = fs.mkdtempSync(path.join(os.tmpdir(), 'question-favorites-'));
process.env.EXAM_DB = path.join(temp, 'exam.db');
process.env.EXAM_DRAFT_DIR = path.join(temp, 'drafts');
process.env.EXAM_KNOWLEDGE_DB = path.join(temp, 'knowledge.db');
const { default: db } = await import('../server/db.js');
const { default: router } = await import('../server/routes/questions.js');
const app = express();
app.use(express.json());
app.use('/questions', router);
const server = app.listen(0, '127.0.0.1');
await new Promise(resolve => server.once('listening', resolve));
const base = `http://127.0.0.1:${server.address().port}/questions`;
const request = async (route, method = 'GET', status = 200, body) => {
  const response = await fetch(base + route, {
    method,
    ...(body !== undefined ? { headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) } : {}),
  });
  assert.equal(response.status, status, `${method} ${route}`);
  return response.json();
};
let vite;
try {
  assert.deepEqual((await request('/favorites')).items, []);
  const materialId = Number(db.prepare('INSERT INTO materials (content, images) VALUES (?, ?)')
    .run('收藏题目的完整材料', '["/material.png"]').lastInsertRowid);
  const insert = db.prepare(`INSERT INTO questions
    (category, sub_category, content, options, correct_answer, explanation, tags, stem_images,
     material_id, batch_id, question_type) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`);
  const quantityId = Number(insert.run('数量关系', '数学运算', '收藏数量题',
    '[{"key":"A","text":"选项A"},{"key":"B","text":"选项B"}]', 'A', '完整解析',
    '["数量关系-数学运算-比例"]', '["/question.png"]', materialId, 'favorites-quantity', 'single').lastInsertRowid);
  const figureId = Number(insert.run('判断推理', '图形推理', '收藏图形题', '[]', 'T', '图形解析',
    '[]', '[]', null, 'daily-20261109-tuxing-test', 'judge').lastInsertRowid);

  assert.deepEqual(await request(`/${quantityId}/favorite`), { favorited: false, tip: '' });
  for (const id of [quantityId, figureId, quantityId]) {
    assert.deepEqual(await request(`/${id}/favorite`, 'PUT'), { favorited: true, tip: '' });
  }
  assert.deepEqual(await request(`/${quantityId}/favorite`), { favorited: true, tip: '' });
  const tipText = '相邻两项做商即可，亮点是分子分母交叉约分';
  assert.deepEqual(await request(`/${quantityId}/favorite`, 'PUT', 200, { tip: tipText }), { favorited: true, tip: tipText });
  assert.deepEqual(await request(`/${quantityId}/favorite`, 'PUT'), { favorited: true, tip: tipText }, '重复收藏不应清空已有 tips');
  assert.deepEqual(await request(`/${quantityId}/favorite`), { favorited: true, tip: tipText });
  await request(`/${quantityId}/favorite`, 'PUT', 400, { tip: 123 });

  const rows = (await request('/favorites')).items;
  assert.equal(rows.length, 2, '收藏同一题应幂等');
  const quantity = rows.find(item => item.id === quantityId);
  const figure = rows.find(item => item.id === figureId);
  assert.equal(quantity.favorite_tip, tipText);
  assert.equal(figure.favorite_tip, '');
  assert.equal(moduleOf(quantity), '数量关系');
  assert.equal(moduleOf(figure), '图形题目');
  assert.deepEqual(quantity.material, { id: materialId, content: '收藏题目的完整材料', images: ['/material.png'] });
  assert.deepEqual(quantity.stem_images, ['/question.png']);
  assert.equal(quantity.options[0].text, '选项A');
  assert.equal(quantity.explanation, '完整解析');
  assert.equal(figure.correct_answer, 'A', '旧判断题答案应规范化');
  assert.equal(figure.options.length, 2);
  assert.ok(quantity.favorited_at);
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM practice_sessions').get().n, 0, '收藏不应创建作答记录');

  const secondDevice = new Database(process.env.EXAM_DB);
  try { assert.equal(secondDevice.prepare('SELECT COUNT(*) AS n FROM question_favorites').get().n, 2); }
  finally { secondDevice.close(); }
  for (const bad of ['0', '-1', 'abc', '1.2', '1e2', '9007199254740992']) {
    for (const method of ['GET', 'PUT', 'DELETE']) await request(`/${bad}/favorite`, method, 400);
  }
  for (const method of ['GET', 'PUT', 'DELETE']) await request('/999999/favorite', method, 404);
  assert.deepEqual(await request(`/${quantityId}/favorite`, 'DELETE'), { favorited: false, tip: '' });
  assert.deepEqual(await request(`/${quantityId}/favorite`, 'DELETE'), { favorited: false, tip: '' });
  assert.deepEqual(await request(`/${quantityId}/favorite`), { favorited: false, tip: '' });
  // 取消收藏后旧 tips 应已彻底删除，重新收藏时应为空
  assert.deepEqual(await request(`/${quantityId}/favorite`, 'PUT'), { favorited: true, tip: '' });
  await request(`/${quantityId}/favorite`, 'DELETE');
  assert.ok(db.prepare('SELECT id FROM questions WHERE id = ?').get(quantityId), '取消收藏保留原题');
  db.prepare('DELETE FROM questions WHERE id = ?').run(figureId);
  assert.deepEqual((await request('/favorites')).items, [], '删除原题后应清除收藏关系');

  vite = await createServer({ configFile: false, server: { middlewareMode: true }, logLevel: 'silent' });
  const { InlineReview } = await vite.ssrLoadModule('/src/aiPractice/AIQuizSession.jsx');
  const html = renderToStaticMarkup(createElement(InlineReview, {
    items: [{ ...quantity, question_id: quantity.id, knowledge_points: quantity.tags }], title: '我的收藏', onExit() {},
  }));
  for (const text of ['收藏数量题', '收藏题目的完整材料', '完整解析', '返回收藏列表', '收藏本题', '收藏 Tips', tipText]) assert.ok(html.includes(text), text);
  assert.doesNotMatch(html, /成绩汇总|你的答案：|本题用时/);
  assert.match(html, /aria-pressed="false"/);
  console.log('question favorites API and reader: ok');
} finally {
  if (vite) await vite.close();
  await new Promise(resolve => server.close(resolve));
  db.close();
  fs.rmSync(temp, { recursive: true, force: true });
}
