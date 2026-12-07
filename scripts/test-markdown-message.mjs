import assert from 'node:assert/strict';
import { createElement } from 'react';
import { renderToString } from 'react-dom/server';
import { createServer } from 'vite';
import { normalizeDisplayMath, normalizeOriginalQuestionOptions } from '../src/components/reviewFormat.js';

const server = await createServer({ configFile: false, server: { middlewareMode: true }, logLevel: 'silent' });
try {
  const { default: MarkdownMessage } = await server.ssrLoadModule('/src/components/MarkdownMessage.jsx');
  // Speed-math comments and attachment previews have no AI-practice material session.
  for (const practiceSessionId of [undefined, null, 123]) {
    const html = renderToString(createElement(MarkdownMessage, {
      content: '### 01 · 比例除法\n\n**作答结果**：正确\n\n#### 下次动作\n先取75%锚点。', practiceSessionId,
    }));
    assert.match(html, /比例除法/);
    assert.match(html, /先取75%锚点/);
  }
  const grid = String.raw`### 04 · 图形数阵与行列运算

> **原题**
> $$\begin{array}{ccc}
> 38 & 13 & 12 \\
> 8 & 3 & 2 \\
> 22 & 7 & (\quad)
> \end{array}$$
>
> **A.** 8
>
> **B.** 16
>
> **C.** 24
>
> **D.** 36

**作答结果**：你的答案 A · 正确答案 A`;
  for (const content of [grid, grid.replace(/\n> /g, ' ')]) {
    const html = renderToString(createElement(MarkdownMessage, { content, practiceSessionId: 602 }));
    assert.match(html, /<mtable/);
    assert.doesNotMatch(html, /katex-error/);
    assert.match(html, /<strong[^>]*>A\.<\/strong> 8/);
    assert.match(html, /<strong[^>]*>D\.<\/strong> 36/);
    assert.match(html, /本题没有草稿/);
  }
  const normalized = normalizeOriginalQuestionOptions(grid);
  assert.equal(normalizeOriginalQuestionOptions(normalized), normalized);
  const fraction = '> **原题** $\\frac{4}{3}$，1，$\\frac{8}{9}$，（ ）';
  assert.equal(normalizeOriginalQuestionOptions(fraction), fraction);

  const cubes = String.raw`$$\begin{aligned}
1^3 &= 1 \\
2^3 &= 8 \\
3^3 &= 27 \\
4^3 &= 64 \\
5^3 &= 125 \\
6^3 &= 216 \\
7^3 &= 343
\end{aligned}$$`;
  const following = String.raw`你回头看第 7 题的原题数字：
$$10, \quad 31, \quad 70, \quad 133, \quad 226$$
- $10$ 贴着 $8$（$2^3$）
- $31$ 贴着 $27$（$3^3$）

### 后续正文
继续正常显示。`;
  const repaired = normalizeDisplayMath(cubes);
  assert.equal(repaired, cubes.replace('$$\\begin', () => '$$\n\\begin').replace('\\end{aligned}$$', () => '\\end{aligned}\n$$'));
  assert.equal(normalizeDisplayMath(repaired), repaired);
  assert.equal(normalizeDisplayMath(cubes.replace(/\n/g, '\r\n')), repaired.replace(/\n/g, '\r\n'));
  for (const block of [cubes, repaired, cubes.replace(/\n/g, ' '), cubes.split('\n').map(line => `> ${line}`).join('\n')]) {
    const html = renderToString(createElement(MarkdownMessage, { content: `${block}\n\n${following}` }));
    assert.doesNotMatch(html, /katex-error/);
    assert.match(html, /<mtable/);
    assert.match(html, /<h3[^>]*>[\s\S]*?后续正文/);
    assert.match(html, /<li[^>]*>[\s\S]*?贴着/);
    assert.match(html, /继续正常显示/);
  }
  for (const sample of [
    `$x^2$ 与 $$x=1$$，普通正文和价格 $10。`,
    '`' + cubes.replace(/\n/g, ' ') + '`',
    '```latex\n' + cubes + '\n```',
    '~~~latex\n' + cubes + '\n~~~',
    '````latex\n```\n' + cubes + '\n````',
    ('```latex\n' + cubes + '\n```').split('\n').map(line => `> ${line}`).join('\n'),
    cubes.split('\n').map(line => `    ${line}`).join('\n'),
    '```latex\n' + cubes,
    '普通正文\r\n下一行正文',
  ]) assert.equal(normalizeDisplayMath(sample), sample, '代码示例或无关正文不应被改写');
  const code = renderToString(createElement(MarkdownMessage, { content: '```latex\n' + cubes + '\n```' }));
  assert.doesNotMatch(code, /<mtable|katex-error/);
  assert.match(code, /<code/);
  console.log('Markdown review: math fences, following prose, protected code and material sessions passed.');
} finally { await server.close(); }
