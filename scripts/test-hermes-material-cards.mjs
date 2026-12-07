import assert from 'node:assert/strict';
import { unified } from 'unified';
import remarkParse from 'remark-parse';
import remarkRehype from 'remark-rehype';
import rehypeRaw from 'rehype-raw';
import { remarkMaterialCards } from '../src/hermes/reviewFormat.js';

const processor = unified().use(remarkParse).use(remarkMaterialCards);
const parse = (text) => processor.runSync(processor.parse(text));
const textOf = (node) => node.value ?? (node.children || []).map(textOf).join('');
const properties = (node) => node.data?.hProperties || {};

const split = parse([
  '下一套是现代海洋牧场建设。',
  '### 01·题目',
  '**题干：**',
  '请根据材料3，概括A县的主要做法。（20分）',
  '**要求：** 不超过200字。',
  '',
  '---',
  '',
  '### 01·材料',
  '**材料3**',
  '第一段原文：海域辽阔。',
  '',
  '第二段原文：完善养殖制度。',
  '### 带读讲解',
  '这段是讲解，留在框外。',
].join('\n'));
assert.deepEqual(split.children.map((node) => node.type), ['paragraph', 'heading', 'blockquote', 'heading', 'paragraph']);
assert.equal(properties(split.children[1])['data-material-card'], 'true');
assert.equal(properties(split.children[1])['data-scratch-card'], 'true');
for (const original of ['请根据材料3，概括A县的主要做法。（20分）', '不超过200字。', '第一段原文：海域辽阔。', '第二段原文：完善养殖制度。']) {
  assert.ok(textOf(split.children[2]).includes(original), original);
}
assert.equal(textOf(split.children.at(-1)), '这段是讲解，留在框外。');

const canonical = parse('### 01 · 广东省考申论 · 丝苗米材料3\n\n> **【问题】** 概括主要做法。\n>\n> **要求：** 不超过200字。\n>\n> 材料原文。\n\n框外讲解。');
assert.deepEqual(canonical.children.map((node) => node.type), ['heading', 'blockquote', 'paragraph']);
assert.equal(textOf(canonical.children[2]), '框外讲解。');
assert.equal(canonical.children[1].children.some((node) => node.type === 'blockquote'), false);
assert.deepEqual(processor.runSync(structuredClone(canonical)), canonical);

const materials = parse('## 材料一\n\n原文一。\n\n## 材料二\n\n原文二。');
assert.equal(textOf(materials.children[0]), '01 · 材料一');
assert.equal(textOf(materials.children[2]), '02 · 材料二');
assert.equal(materials.children[0].depth, 3);

const review = parse('### 01 · 归纳概括\n\n> **原题** 完整题干。\n\n**作答结果**：正确。');
assert.equal(properties(review.children[0])['data-scratch-card'], 'true');
assert.equal(properties(review.children[0])['data-material-card'], undefined);
assert.equal(textOf(review.children.at(-1)), '作答结果：正确。');

const conversation = '普通讲解。\n\n### 01 · 审题方法\n\n先看设问。\n\n```markdown\n### 01 · 材料\n示例，不是材料。\n```';
assert.deepEqual(parse(conversation), unified().use(remarkParse).parse(conversation));
const htmlPipeline = unified().use(remarkParse).use(remarkMaterialCards).use(remarkRehype).use(rehypeRaw);
const html = htmlPipeline.runSync(htmlPipeline.parse('### 01 · 材料\n\n材料原文。'));
assert.equal(html.children[0].properties.dataScratchCard, 'true');
assert.equal(html.children[0].properties.dataMaterialCard, 'true');
console.log('Hermes material cards: split/quoted materials, outside teaching, numbering, review compatibility and code fences: ok');
