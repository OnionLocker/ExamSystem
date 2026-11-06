import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { orderLikeGd2026, paperFamily } from '../src/aiPractice/dailyPaperOrder.js';
import layouts from '../src/aiPractice/gd2026PaperLayout.json' with { type: 'json' };

const reference = JSON.parse(readFileSync(new URL(`../${layouts.source}`, import.meta.url), 'utf8')).questions;
const referenceFamily = q => {
  // 原JSON将古语匹配记成主旨、复言推理记成分析；按原PDF逐题审计修正。
  if (q.module === '言语理解与表达' && q.number === 23) return '词句理解题';
  if (q.module === '判断推理' && q.number === 54) return '翻译推理';
  const type = q.subtype;
  if (q.module === '政治理论') return q.number <= 4 ? 'judge' : q.number <= 8 ? 'single' : 'multi';
  if (q.module === '常识判断') return ({ '常识-历史人文': '人文常识', '常识-科技': '科技常识', '政治理论-广东省情': '地理国情', '常识-法律': '法律常识', '政治理论-时政': '经济常识' })[type];
  return ({ '逻辑填空': '逻辑填空', '片段阅读-主旨概括': '中心理解题', '片段阅读-意图判断': '中心理解题', '语句填空': '语句填空题', '细节判断': '细节判断题', '片段阅读-标题添加': '标题填入题', '语句排序': '语句排序题',
    '逻辑判断-翻译推理': '翻译推理', '逻辑判断-加强': '加强题型', '逻辑判断-原因解释': '原因解释', '逻辑判断-分析推理': '组合排列', '逻辑判断-论证结构相似': '论证结构', '逻辑判断-削弱': '削弱题型' })[type];
};
const fixtures = new Map();
for (const [name, pattern] of Object.entries(layouts).filter(([key]) => key !== 'source')) {
  const rows = reference.filter(q => name === '政治理论与常识' ? ['政治理论', '常识判断'].includes(q.module) : q.module === name && !q.subtype.includes('图形推理'));
  assert.deepEqual(rows.map(referenceFamily), pattern, `${name}: layout must match the actual recalled paper`);
  const fixture = rows.map(q => ({ id: q.number, category: q.module, question_type: q.module === '政治理论' ? referenceFamily(q) : 'single',
    tags: [q.module === '常识判断' ? `常识判断-${referenceFamily(q)}-测试` : q.module === '言语理解与表达' && referenceFamily(q) === '逻辑填空' ? '言语理解与表达-逻辑填空-语境分析' : `${q.module}-测试-${referenceFamily(q)}`],
  }));
  const shuffled = [...fixture].reverse();
  fixtures.set(name, fixture);
  const ordered = orderLikeGd2026(shuffled);
  assert.deepEqual(ordered.map(paperFamily), pattern);
  assert.deepEqual(new Set(ordered.map(q => q.id)), new Set(fixture.map(q => q.id)));
  assert.deepEqual(orderLikeGd2026(ordered), ordered);
  assert.deepEqual(shuffled, [...fixture].reverse(), 'input must remain unchanged');
  assert.equal(orderLikeGd2026(fixture.slice(0, 5)).length, 5);
  assert.deepEqual(ordered.map(q => q.id), orderLikeGd2026([...fixture.slice(7), ...fixture.slice(0, 7)]).map(q => q.id),
    `${name}: a random API response must not change question order within a family`);
}
const rotatedLogic = fixtures.get('判断推理').map(q => q.id === 54
  ? { ...q, tags: ['判断推理-逻辑判断-削弱题型'] } : q);
assert.deepEqual(orderLikeGd2026([...rotatedLogic].reverse()).map(q => q.id), rotatedLogic.map(q => q.id),
  'one translation and two weakening questions must retain the other paper slots');
assert.deepEqual(orderLikeGd2026([...rotatedLogic].reverse()).map(paperFamily), [
  '翻译推理','加强题型','原因解释','削弱题型','加强题型','原因解释','论证结构','原因解释',
  '削弱题型','加强题型','论证结构','组合排列','组合排列','加强题型','论证结构',
]);
const drill = fixtures.get('判断推理').map(q => ({ ...q, tags:['判断推理-逻辑判断-加强题型'] })).reverse();
assert.equal(orderLikeGd2026(drill), drill, '15-question targeted drills retain the incoming order');
const partial = rotatedLogic.slice(0, 14).reverse();
assert.equal(orderLikeGd2026(partial), partial, 'partial papers retain their incoming order');
const unsupported = rotatedLogic.map(q => q.id === 57 ? {...q, tags:['判断推理-逻辑判断-日常结论']} : q).reverse();
assert.equal(orderLikeGd2026(unsupported), unsupported, 'unexpected quotas must not lose or substitute questions');
console.log('Guangdong paper order: exact quota, daily rotation, stable order, and targeted-drill regressions passed');

const originalPaper = fixtures.get('政治理论与常识').map((q, i) => ({ ...q, id: 300 - i,
  batch_id: 'collected-original-fixture-01', external_id: `previous-module-Q${String(i + 1).padStart(3, '0')}`,
  tags: q.category === '常识判断' ? ['常识判断-经济常识-市场经济'] : q.tags }));
for (const count of [15, 9]) {
  const shuffledOriginal = originalPaper.slice(0, count).reverse();
  assert.deepEqual(orderLikeGd2026(shuffledOriginal), originalPaper.slice(0, count),
    'original paper numbers must override random response order, database IDs, and daily quotas');
  assert.deepEqual(shuffledOriginal, originalPaper.slice(0, count).reverse(), 'do not mutate original-paper input');
}
