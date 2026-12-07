// 把一段 DOM（题目卡 + 批注层 + 演算区）栅格化成一张图。
//
// 草稿纸的意义在于「连题目一起圈划」，所以发给 Hermes 的必须是带题面的整页快照，
// 而不是一张脱离上下文的笔迹图 —— 模型看不到我圈了哪句话，就没法说我哪一步偏了。
//
// html2canvas-pro 而不是 html2canvas：Tailwind v4 的调色板是 oklch()，
// 老版 html2canvas 解析不了现代颜色函数，截出来一片黑。
//
// 库有 ~1MB，动态 import，别让不开草稿纸的人也下载。

import { canvasScale } from './ink.js';

let loader = null;
const load = () => {
  if (!loader) loader = import('html2canvas-pro').then((m) => m.default || m);
  return loader;
};

// 提前把库拉下来：用户点开批注模式时就预热，真正截图那一刻不用等网络
export const warmUpCapture = () => { load().catch(() => {}); };

const PAPER = '#f2e4c4'; // 与 index.css --color-white 同一张纸，别写成 #ffffff

const paperColorOf = (node) => {
  const bg = node ? getComputedStyle(node).backgroundColor : '';
  return bg && bg !== 'transparent' && bg !== 'rgba(0, 0, 0, 0)' ? bg : PAPER;
};

const contentHeightOf = (node) => {
  const blocks = [...node.querySelectorAll('[data-draft-content]')];
  const stacked = node.querySelector('[data-draft-layout]');
  const column = stacked && getComputedStyle(stacked).flexDirection === 'column';
  const fromMarks = blocks.reduce((h, el) => {
    const height = el.offsetHeight + el.parentElement.offsetHeight - el.parentElement.clientHeight;
    return column ? h + height : Math.max(h, height);
  }, 0);
  return fromMarks || node.scrollHeight || node.offsetHeight || 0;
};

// 活着的选项行尺寸拷到副本上，并把 <button> 换成 <div>。
// html2canvas 在 iPad Safari 上几乎不画 form 控件；副本再挂到屏幕外，flex 按钮还会
// 收成 A420 那种小胶囊，跟做题页上的整行选项对不上。
const freezeOptionRows = (liveRoot, cloneRoot) => {
  const from = liveRoot.querySelectorAll('[data-option-row]');
  const to = cloneRoot.querySelectorAll('[data-option-row]');
  from.forEach((src, i) => {
    const dst = to[i];
    if (!dst) return;
    const div = document.createElement('div');
    for (const attr of dst.attributes) div.setAttribute(attr.name, attr.value);
    while (dst.firstChild) div.appendChild(dst.firstChild);
    div.style.display = 'flex';
    div.style.alignItems = 'flex-start';
    div.style.boxSizing = 'border-box';
    div.style.flexShrink = '0';
    div.style.width = `${src.offsetWidth}px`;
    div.style.minWidth = `${src.offsetWidth}px`;
    div.style.height = `${src.offsetHeight}px`;
    div.style.minHeight = `${src.offsetHeight}px`;
    dst.replaceWith(div);
  });
};

// 切题时只做这一步：把题面当前的样子同步克隆一份留着（就是一次 DOM 复制，很快）。
//
// 截图本身（html2canvas）在 iPad 上一张要几百毫秒到一秒多，期间整页不响应：
// 放在切题时跑，点了"下一题"要等，等不及再点一下就连跳两题；放在停笔时跑，
// 再落笔就没墨。所以先克隆，等新题显示且停笔后再处理（captureSnapshot）。
//
// 克隆先不挂进文档，画布也不拷像素：一张 2x 画布十几 MB，攒上十道题 iPad 就吃不消。
// 笔迹到截图时再按矢量重画。高度按题面（和笔迹下沿）裁：题卡是 h-full，
// 照 offsetHeight 截会带上题面下面一大块空白。
export const snapshotForCapture = (node, { minHeight = 0 } = {}) => {
  const cssW = node?.offsetWidth;
  if (!cssW) return null;

  const paperBg = paperColorOf(node);
  const captureH = Math.ceil(Math.max(contentHeightOf(node), minHeight, 1) + node.offsetHeight - node.clientHeight);
  const canvases = [...node.querySelectorAll('canvas')].map(canvas => ({
    w: canvas.offsetWidth, h: canvas.offsetHeight,
    surface: canvas.dataset.draftSurface,
    ink: canvas.dataset.captureReveal === '1',
  }));
  const clone = node.cloneNode(true);
  clone.style.width = `${cssW}px`;
  clone.style.height = `${captureH}px`;
  clone.style.maxHeight = 'none';
  clone.style.overflow = 'hidden';
  clone.style.backgroundColor = paperBg;

  const scrolls = node.querySelectorAll('[data-draft-scroll]');
  clone.querySelectorAll('[data-draft-scroll]').forEach((el, i) => {
    el.style.position = 'relative';
    el.style.inset = 'auto';
    el.style.overflow = 'visible';
    el.style.height = 'auto';
    el.style.maxHeight = 'none';
    el.style.flex = 'none';
    el.style.width = `${scrolls[i].offsetWidth}px`;
  });

  const layout = clone.querySelector('[data-draft-layout]');
  if (layout) layout.style.height = 'auto';
  // 固定每张纸的尺寸，展开两栏截图时不能让 flex 重排题面或画布。
  const papers = clone.querySelectorAll('[data-draft-paper]');
  node.querySelectorAll('[data-draft-paper]').forEach((paper, i) => {
    papers[i].style.width = `${paper.offsetWidth}px`;
    papers[i].style.height = `${paper.offsetHeight}px`;
    papers[i].style.minHeight = '0';
  });

  freezeOptionRows(node, clone);

  return {
    clone,
    cssW,
    captureH,
    paperBg,
    canvases,
  };
};

// 后台逐张截：快照挂回文档、笔迹按矢量画回第一层画布，截完就拆。
// paintInk(ctx, w, surface) 按每一栏的宽度与纸面重画笔迹。
//
// 副本必须还在视口里（只是几乎全透明）：Safari 对 left:-99999px 的节点不排 flex，
// 选项行会塌掉。画布按快照时屏幕上的尺寸摆，超出题面的部分被 overflow:hidden 裁掉。
export async function captureSnapshot(snap, paintInk) {
  const { clone, cssW, captureH, paperBg, canvases } = snap;
  const holder = document.createElement('div');
  holder.style.cssText = `position:fixed;top:0;left:0;width:${cssW}px;height:${captureH}px;opacity:0.01;pointer-events:none;z-index:-1;background:${paperBg};`;
  holder.appendChild(clone);
  document.body.appendChild(holder);
  try {
    clone.querySelectorAll('canvas').forEach((dst, i) => {
      const { w: inkW, h: inkH, surface, ink } = canvases[i];
      const dpr = canvasScale(inkW, inkH, Math.min(2, window.devicePixelRatio || 1));
      dst.width = Math.round(inkW * dpr);
      dst.height = Math.round(inkH * dpr);
      dst.style.width = `${inkW}px`;
      dst.style.height = `${inkH}px`;
      dst.style.position = 'absolute';
      dst.style.inset = 'auto';
      dst.style.left = '0';
      dst.style.top = '0';
      if (!ink || !paintInk) return;
      try {
        const ctx = dst.getContext('2d');
        ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
        paintInk(ctx, inkW, surface);
      } catch {
        /* 画不过来就只丢这一层笔迹，不该连截图一起废掉 */
      }
    });
    return await captureNode(clone);
  } finally {
    holder.remove();
  }
}

const MAX_PX = 1600;

export async function captureNode(node) {
  if (!node) return null;
  const cssW = node.offsetWidth;
  if (!cssW) return null;

  try {
    const html2canvas = await load();
    const scale = canvasScale(cssW, node.offsetHeight, Math.max(1, Math.min(2, MAX_PX / cssW)));
    const canvas = await html2canvas(node, {
      backgroundColor: paperColorOf(node),
      scale,
      useCORS: true,
      logging: false,
      ignoreElements: (el) => el.dataset?.captureIgnore === '1',
      onclone: (doc) => {
        doc.querySelectorAll('[data-capture-reveal="1"]').forEach((el) => {
          el.style.opacity = '1';
          el.style.visibility = 'visible';
        });
        doc.querySelectorAll('[data-option-row]').forEach((el) => {
          el.style.display = 'flex';
          el.style.boxSizing = 'border-box';
        });
      },
    });
    const blob = await new Promise((resolve, reject) => {
      canvas.toBlob(
        (b) => (b && b.size ? resolve(b) : reject(new Error('截图为空'))),
        'image/jpeg',
        0.72,
      );
    });
    return blob;
  } catch (err) {
    console.warn('[draft] 草稿纸截图失败', err);
    return null;
  }
}
