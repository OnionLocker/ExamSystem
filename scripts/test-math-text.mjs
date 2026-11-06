import assert from 'node:assert/strict';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { createServer } from 'vite';

const server = await createServer({ server: { middlewareMode: true }, appType: 'custom' });
try {
  const { default: MathText } = await server.ssrLoadModule('/src/aiPractice/MathText.jsx');
  const render = text => renderToStaticMarkup(React.createElement(MathText, { text }));
  const html = render('普通 **证据**，随后 **结论**。');
  assert.equal((html.match(/<strong /g) || []).length, 2);
  assert.doesNotMatch(html, /\*\*/);
  assert.match(render('**公式 $x^2$**'), /<strong[^>]*>公式 <span class="katex-inline-host">/);
  assert.match(render('$$\\frac{1}{2}$$'), /class="katex-display"/);
  assert.equal(render('2 * 3 和 _____，未闭合 **原文'), '2 * 3 和 _____，未闭合 **原文');
  assert.equal(render('**<script>bad</script>**'), '<strong class="font-bold">&lt;script&gt;bad&lt;/script&gt;</strong>');
  assert.equal(render(null), '');
  const grid = render(String.raw`$$\begin{array}{ccc}
38 & 13 & 12 \\
8 & 3 & 2 \\
22 & 7 & (\quad)
\end{array}$$`);
  assert.match(grid, /class="number-grid"/);
  assert.match(grid, /<mtable/);
  assert.doesNotMatch(grid, /katex-error/);
  console.log('MathText: bold spans, mixed math, plain symbols and escaped HTML passed.');
} finally {
  await server.close();
}
