import assert from 'node:assert/strict';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { createServer } from 'vite';

const server = await createServer({ configFile: false, server: { middlewareMode: true, watch: null }, logLevel: 'silent',
  plugins: [{ name: 'test-review-item', transform(code, id) {
    if (id.endsWith('/src/aiPractice/AIQuizSession.jsx')) return `${code}\nexport { ReviewItem, usesLegacyReading };`;
    // The figure zoom dialog uses a document.body portal unavailable during SSR.
    if (id.endsWith('/src/aiPractice/figureTrial/FigureImage.jsx')) return 'export default () => null;';
  } }],
});
const originalStorage = globalThis.localStorage;
globalThis.localStorage = { getItem: () => 'review-test' };
try {
  const { InlineReview, ReviewItem, MaterialText, usesLegacyReading } = await server.ssrLoadModule('/src/aiPractice/AIQuizSession.jsx');
  const prose = renderToStaticMarkup(createElement(MaterialText, { content: '第一段。\n\n第二段。' }));
  assert.equal((prose.match(/<p>/g) || []).length, 2);
  const oldProse = renderToStaticMarkup(createElement(MaterialText, { content: '第一段。\n\n第二段。', legacy: true }));
  assert.doesNotMatch(oldProse, /<p>/);
  assert.equal(usesLegacyReading([{ pts: [[0.1, 0.2]] }]), true);
  assert.equal(usesLegacyReading([{ pts: [[0.1, 0.2]], readingLayout: 3 }]), false);
  assert.equal(usesLegacyReading([]), false);
  const base = {
    question_id: 1, question_type: 'single', content: '原始题干',
    options: ['A', 'B', 'C', 'D'].map(key => ({ key, text: `选项${key}` })),
    user_answer: 'B', correct_answer: 'A', is_correct: false,
    explanation: '逐步推导解析 $x^2$。', time_spent_sec: 45,
    stem_images: ['/question.png'], explanation_images: ['/explanation.png'],
    knowledge_points: ['数量关系-几何问题-平面几何'],
  };
  const render = items => renderToStaticMarkup(createElement(InlineReview, {
    items, title: '测试练习 · 复盘', onExit() {},
    summary: createElement('div', null, '测试成绩汇总'),
  }));
  const renderItem = item => renderToStaticMarkup(createElement(ReviewItem, { item, no: 1 }));
  const option = (html, key) => [...html.matchAll(/<button\b[^>]*data-option-row="1"[\s\S]*?<\/button>/g)]
    .map(match => match[0]).find(row => row.includes(`选项${key}`));
  const control = (html, label) => [...html.matchAll(/<button\b[^>]*>/g)]
    .map(match => match[0]).find(tag => tag.includes(`aria-label="${label}"`));

  const summary = render([base, { ...base, question_id: 2, content: '第二道原题' }]);
  assert.match(summary, /测试成绩汇总/);
  assert.match(summary, /共 2 题 · 成绩汇总/);
  assert.match(summary, />解析<\/button>/);
  assert.doesNotMatch(summary, /原始题干|第二道原题|逐步推导解析/);
  assert.equal(control(summary, '打开草稿纸模式'), undefined);
  assert.equal(control(summary, '上一题'), undefined);
  assert.equal(control(summary, '下一题'), undefined);

  const wrong = renderItem(base);
  assert.match(wrong, /原始题干/);
  assert.ok(wrong.indexOf('原始题干') < wrong.indexOf('选项A'));
  assert.ok(wrong.indexOf('选项D') < wrong.indexOf('逐步推导解析'));
  assert.doesNotMatch(wrong, /测试成绩汇总|全部展开|全部收起/);
  assert.match(option(wrong, 'A'), /正确答案/);
  assert.match(option(wrong, 'A'), /border-dashed/);
  assert.match(option(wrong, 'B'), /你的选择 · 错误/);
  assert.doesNotMatch(option(wrong, 'C'), /你的选择|正确答案/);
  for (const row of ['A', 'B', 'C', 'D']) assert.match(option(wrong, row), /disabled=""/);
  assert.match(wrong, /question\.png/);
  assert.match(wrong, /explanation\.png/);
  assert.match(wrong, /katex/);
  assert.match(wrong, /00:45/);
  assert.match(wrong, /原题重做/);

  for (const [image, embedded] of [['combined.svg', false], ['section.exam.svg', false], ['reviewed-question.png', true]]) {
    const html = renderItem({
      ...base, sub_category: '图形推理', stem_images: [`/q-images/${image}`],
      options: [...'ABCD'].map(key => ({ key, text: key })),
    });
    const stem = html.match(/<div class="([^"]*)">原始题干<\/div>/);
    assert.ok(stem, image);
    assert.equal(stem[1].split(/\s+/).includes('sr-only'), embedded, image);
    assert.match(html, /sm:grid-cols-4/);
    assert.equal((html.match(/aria-label="选项 [A-D] /g) || []).length, 4);
  }

  const correct = renderItem({ ...base, user_answer: 'A', is_correct: true });
  assert.match(option(correct, 'A'), /你的选择 · 正确/);
  assert.doesNotMatch(option(correct, 'A'), /border-dashed/);

  const multi = renderItem({ ...base, question_type: 'multi', user_answer: 'DA', correct_answer: 'CA' });
  assert.match(option(multi, 'A'), /你的选择 · 正确/);
  assert.match(option(multi, 'C'), /正确答案/);
  assert.match(option(multi, 'D'), /你的选择 · 错误/);
  assert.match(multi, />AD<\/strong>/);
  assert.match(multi, />AC<\/strong>/);

  const judge = renderItem({ ...base, question_type: 'judge', user_answer: 'T', correct_answer: 'A', is_correct: true,
    options: [{ key: 'T', text: '正确' }, { key: 'F', text: '错误' }] });
  assert.match(judge, /判断题/);
  assert.match(judge, /你的选择 · 正确/);
  assert.doesNotMatch(judge, />T<\/strong>/);

  const blank = renderItem({ ...base, user_answer: '', skipped: true, explanation: '' });
  assert.match(blank, /未作答/);
  assert.doesNotMatch(blank, /你的选择/);
  assert.match(blank, /本题暂无解析/);

  const evidence = renderItem({ ...base, draft_url: '/api/draft.png', source_evidence: {
    as_of: '2026-11-02', sources: [{ id: 'official', url: 'https://www.gov.cn/test', title: '权威原文', published_at: '2026-10-01' }],
    checks: [{ key: 'A', reason: '主体一致', citations: [{ quote: '逐字引用的原文证据' }] }],
  } });
  assert.match(evidence, /命题依据/);
  assert.match(evidence, /权威原文/);
  assert.match(evidence, /逐字引用的原文证据/);
  assert.match(evidence, /当时的草稿纸/);
  assert.match(evidence, /draft\.png\?token=review-test/);
  assert.match(evidence, /本题考察知识点/);

  const unavailable = render([]);
  assert.match(unavailable, /测试成绩汇总/);
  assert.match(unavailable, /暂时无法读取逐题明细/);
  assert.equal(control(unavailable, '复盘答题卡'), undefined);
  assert.equal(control(unavailable, '上一题'), undefined);
  assert.equal(control(unavailable, '下一题'), undefined);
  assert.match(unavailable, />解析<\/button>/);
  console.log('Inline review: summary entry, original question, answer states, evidence and empty report passed.');
} finally {
  globalThis.localStorage = originalStorage;
  await server.close();
}
