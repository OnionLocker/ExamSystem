import assert from 'node:assert/strict';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { createServer } from 'vite';

const server = await createServer({ configFile: false, server: { middlewareMode: true }, logLevel: 'silent' });
const originalWindow = globalThis.window;
const originalStorage = globalThis.localStorage;
let wide = true;
let savedPosition = null;
globalThis.window = { matchMedia: () => ({ matches: wide }) };
globalThis.localStorage = { getItem: key => key === 'knowledge.reading-position.v1' ? savedPosition : null };
try {
  const { default: Knowledge } = await server.ssrLoadModule('/src/knowledge/Knowledge.jsx');
  const render = fullscreen => renderToStaticMarkup(createElement(Knowledge, { fullscreen, active: false }));
  const desktop = render(false);
  assert.match(desktop, /aria-expanded="true" aria-controls="knowledge-directory"/);
  assert.doesNotMatch(desktop, /aria-label="知识点目录" hidden/);
  assert.match(desktop, /沉浸阅读/);

  // 阅读模式从正文开始；目录关闭后仍保留可访问的打开、退出入口。
  const immersive = render(true);
  assert.match(immersive, /aria-expanded="false" aria-controls="knowledge-directory"/);
  assert.match(immersive, /aria-label="知识点目录" hidden/);
  assert.match(immersive, /退出沉浸/);
  assert.ok(immersive.indexOf('</aside>') < immersive.indexOf('aria-label="知识点正文"'));
  assert.match(immersive, /正在读取当前知识点/);

  wide = false;
  assert.match(render(false), /aria-label="知识点目录" hidden/);

  savedPosition = JSON.stringify({ track: 'xingce', view: 'tree', modId: 'panduan', selectedTag: '判断推理-图形推理-位置规律' });
  assert.match(render(true), /<strong>位置规律<\/strong>/);
  assert.match(render(true), /<span>判断推理<\/span>/);

  savedPosition = JSON.stringify({ track: 'xingce', view: 'tree', modId: 'panduan', selectedTag: '判断推理-科学推理-科学推理-物理-@force' });
  assert.match(render(true), /<strong>@force<\/strong>/);

  savedPosition = JSON.stringify({ track: 'mine', view: 'debts', modId: 'panduan', selectedTag: '判断推理-图形推理-位置规律' });
  assert.match(render(true), /<strong>巩固与复测<\/strong>/);

  for (const invalid of ['broken JSON', 'null', '{}',
    JSON.stringify({ track: 'xingce', view: 'tree', modId: 'panduan', selectedTag: 123 }),
    JSON.stringify({ track: 'xingce', view: 'tree', modId: 'removed-module', selectedTag: '已删除考点' }),
  ]) {
    savedPosition = invalid;
    assert.match(render(true), /<strong>平均数问题<\/strong>/);
  }
  globalThis.localStorage.getItem = () => { throw new Error('storage disabled'); };
  assert.match(render(true), /<strong>平均数问题<\/strong>/);
  console.log('Knowledge reader: layouts, saved module/method/debt view, invalid or unavailable storage passed.');
} finally {
  await server.close();
  if (originalWindow === undefined) delete globalThis.window;
  else globalThis.window = originalWindow;
  if (originalStorage === undefined) delete globalThis.localStorage;
  else globalThis.localStorage = originalStorage;
}
