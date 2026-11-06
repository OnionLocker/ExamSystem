// 考点预热的文件档案匹配：政治/常识题组命中哪些文件、会议、事件。
import assert from 'node:assert/strict';
import Database from 'better-sqlite3';

import { batchDossiers, isPoliticsBatch, matchDossiers } from '../server/politicsDossiers.js';

const items = [
  { id: 'third', title: '三中全会', keywords: ['二十届三中全会', '耐心资本'], recency: 202407 },
  { id: 'plan14', title: '十四五', keywords: ['十四五'], recency: 202512 },
  { id: 'gba', title: '大湾区通道', keywords: ['深中通道', '港珠澳'], recency: 202406 },
];

const rows = [
  { tags: JSON.stringify(['政治理论-时事政治-重要文件']), stem: '党的二十届三中全会提出，耐心资本是长期投资', options: '{"A":"中短期"}' },
  { tags: JSON.stringify(['政治理论-新思想-新思想总论']), stem: '十四五时期我国取得的成就', options: '{}' },
  { tags: JSON.stringify(['数量关系-数学运算-行程问题']), stem: '十四五', options: '{}' },
];

assert.equal(isPoliticsBatch(rows), true);
assert.deepEqual(matchDossiers(rows, items).map((hit) => [hit.id, hit.count]), [['plan14', 2], ['third', 1]]);

// 同题数时新的排前面
assert.deepEqual(matchDossiers([
  { tags: '[]', stem: '耐心资本', options: '{}' },
  { tags: '[]', stem: '深中通道', options: '{}' },
], items).map((hit) => hit.id), ['third', 'gba']);

// 真实索引：视察广东的常见表述要能命中，且每份档案带自己的日期
import { readFileSync } from 'node:fs';
const realItems = JSON.parse(readFileSync(new URL('../hermes-skills/gd-gongkao-coach/references/politics-dossiers.json', import.meta.url), 'utf8')).items;
assert.deepEqual(matchDossiers([
  { tags: '[]', stem: '2026年10月22日，习近平总书记在纪念中国工农红军长征胜利90周年大会上指出', options: '{}' },
], realItems).map((hit) => [hit.id, hit.date]), [['xi-long-march-90', '2026-10-22']]);

// 超出时政窗口的旧素材不再进预热索引（知识点页保留）
assert.equal(realItems.some((item) => item.id === 'xi-gd-inspection'), false);
assert.equal(realItems.some((item) => item.id === 'third-plenum-2024'), false);
assert.equal(realItems.some((item) => item.id === 'plan-14'), false);
assert.equal(realItems.every((item) => item.date && item.recency), true);

const db = new Database(':memory:');
db.exec('CREATE TABLE questions (id INTEGER PRIMARY KEY, batch_id TEXT, tags TEXT, content TEXT, options TEXT)');
const add = db.prepare('INSERT INTO questions (batch_id, tags, content, options) VALUES (?, ?, ?, ?)');
add.run('politics-1', JSON.stringify(['政治理论-时事政治-重要文件']), '深中通道开通，港珠澳大桥', '{}');
add.run('politics-1', JSON.stringify(['政治理论-时事政治-重要会议讲话']), '广东省高质量发展大会', '{}');
add.run('math-1', JSON.stringify(['数量关系-数学运算-行程问题']), '深中通道', '{}');

assert.deepEqual(batchDossiers(db, 'politics-1', items).map((hit) => [hit.id, hit.count]), [['gba', 1]]);
assert.deepEqual(batchDossiers(db, 'math-1'), []);
assert.deepEqual(batchDossiers(db, 'missing'), []);

// 没有 stem 列的老库：安静返回空数组，不抛错
const legacy = new Database(':memory:');
legacy.exec('CREATE TABLE questions (id INTEGER PRIMARY KEY, batch_id TEXT, tags TEXT)');
legacy.prepare('INSERT INTO questions (batch_id, tags) VALUES (?, ?)').run('p', JSON.stringify(['政治理论-时事政治-重要文件']));
assert.deepEqual(batchDossiers(legacy, 'p'), []);

console.log('ok: politics dossiers');
