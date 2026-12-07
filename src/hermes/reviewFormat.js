// 原题里挤在一行的 A/B/C/D 才拆开。
// 题干「A、B、C三个地点」用顿号；「地点A.B.C.D」后面不是汉字，都不要拆。
// 只拆问句之后的选项，避免把题干里的 A. 甲地拆成选项。

const OPTION_LABEL = /(?:\*\*)?([A-D])(?:[.．、])(?:\*\*)?(?:[ \t]+|(?=[\u4e00-\u9fff]))/g;

// 只修复明确的材料章节；讲解和代码块不套卡片，不改写任何材料文字。
export function remarkMaterialCards() {
  const textOf = (node) => node.value ?? (node.children || []).map(textOf).join('');
  const titleOf = (node) => textOf(node).replace(/^\d+\s*[·.．、]\s*/, '').trim();
  const isHeading = (node) => node?.type === 'heading' && node.depth <= 3;
  const isMaterial = (node) => isHeading(node) && (
    /^(?:材料|给定材料|给定资料|阅读材料|申论材料|资料)(?:\s*[\d一二三四五六七八九十]+)?(?:$|[ ·：:])/.test(titleOf(node))
    || /材料\s*\d+$/.test(titleOf(node))
  );
  return (tree) => {
    const nodes = tree.children;
    for (let i = 0; i < nodes.length; i += 1) {
      if (!isHeading(nodes[i])) continue;
      let materialAt = i;
      if (/^(?:题目|题干|问题)$/.test(titleOf(nodes[i]))) {
        materialAt += 1;
        while (materialAt < nodes.length && !isHeading(nodes[materialAt])) materialAt += 1;
      }
      if (!isMaterial(nodes[materialAt])) continue;
      const heading = nodes[materialAt];
      heading.depth = 3;
      heading.data = { ...heading.data, hProperties: { ...heading.data?.hProperties, 'data-material-card': 'true' } };
      let end = materialAt + 1;
      if (nodes[end]?.type === 'blockquote') end += 1;
      else while (end < nodes.length && !isHeading(nodes[end]) && nodes[end].type !== 'thematicBreak') end += 1;
      const body = nodes.slice(i + 1, materialAt).filter((node) => node.type !== 'thematicBreak')
        .concat(nodes.slice(materialAt + 1, end))
        .flatMap((node) => node.type === 'blockquote' ? node.children : [node]);
      if (body.length) nodes.splice(i, end - i, heading, { type: 'blockquote', children: body });
    }
    let cardNumber = 0;
    for (let i = 0; i < nodes.length; i += 1) {
      const heading = nodes[i];
      if (heading.type !== 'heading' || heading.depth !== 3 || nodes[i + 1]?.type !== 'blockquote') continue;
      cardNumber += 1;
      const properties = heading.data?.hProperties || {};
      if (properties['data-material-card'] && !/^\d+\s*[·.．、]/.test(textOf(heading))) {
        heading.children.unshift({ type: 'text', value: `${String(cardNumber).padStart(2, '0')} · ` });
      }
      heading.data = { ...heading.data, hProperties: { ...properties, 'data-scratch-card': 'true' } };
    }
  };
}

const PROMPT = /(?:由此可以推出|由此可知|可以推出的是|无法推出的是|不能推出的是|根据以上(?:资料|材料)|根据上述(?:资料|材料)|能够从上述资料中推出的是|填入画横线部分最恰当的一项是|应填入画横线部分最恰当的一项是|下列哪个正确|下列(?:说法|选项)?(?:中)?(?:正确|错误|不正确)的是|以下(?:选项)?(?:如果为真，)?最(?:能|不能)[^。：:]{0,24}|最能削弱|最能加强)[:：]?/g;

function optionMatches(text) {
  return [...String(text).matchAll(new RegExp(OPTION_LABEL.source, 'g'))];
}

function promptEnd(text) {
  let end = -1;
  for (const match of String(text).matchAll(new RegExp(PROMPT.source, 'g'))) {
    end = match.index + match[0].length;
  }
  return end;
}

export function splitStemOptions(text) {
  const src = String(text || '');
  const matches = optionMatches(src);
  if (matches.length < 2) return null;

  const cut = promptEnd(src);
  let from = cut >= 0 ? cut : -1;
  if (from < 0) {
    const letters = matches.map((match) => match[1]).join('');
    const clustered = letters.lastIndexOf('ABCD');
    if (clustered < 0) return null;
    const start = matches[clustered];
    const prev = start.index > 0 ? src[start.index - 1] : '\n';
    if (prev && prev !== '\n') return null;
    from = start.index;
  }

  const tail = matches.filter((match) => match.index >= from);
  if (!tail.some((match) => match[1] === 'A') || new Set(tail.map((match) => match[1])).size < 2) {
    return null;
  }

  const chunks = tail.map((match, index) => {
    const end = index + 1 < tail.length ? tail[index + 1].index : src.length;
    return {
      letter: match[1],
      body: src.slice(match.index + match[0].length, end).replace(/\s+$/g, '').trim(),
    };
  }).filter((chunk) => chunk.body);
  if (chunks.length < 2) return null;
  return { head: src.slice(0, tail[0].index), chunks };
}

// 资料分析材料图：模型偶尔不贴报告里的真图，自己编 dummyimage 之类的占位图，
// 再补一行「（柱状图数据：……）」。按本场材料把占位图换回真图，图下的文字数据去掉。
const PLACEHOLDER_IMAGE = /!\[[^\]]*\]\(\s*<?https?:\/\/(?:www\.)?(?:dummyimage\.com|placehold\.co|placehold\.it|placeholder\.com|via\.placeholder\.com|fakeimg\.pl|placeimg\.com|picsum\.photos|quickchart\.io|image-charts\.com)[^)]*\)/gi;
const IMAGE = /!\[[^\]]*\]\(\s*<?([^)\s>]+)>?[^)]*\)/g;
const CHART_CAPTION = /^\s*\*{0,2}\s*[（(]\s*(?:柱状图|柱形图|条形图|折线图|饼图|统计图|图表|表格)数据[^\n]*[)）]\s*\*{0,2}\s*$/;
const CENTER_TITLE = /^\s*<center>[\s\S]*<\/center>\s*$/i;
const MATERIAL_HEADING = /^#{2,4}\s*材料\s*([一二三四五六七八九十]|\d+)/;
const CN_NUMBERS = '一二三四五六七八九十';

const squash = (text) => String(text || '').replace(/[\s>*_`]/g, '');
const quotePrefix = (line) => line.match(/^\s*(?:>\s?)*/)[0];

export function materialsFromReport(markdown = '') {
  const materials = [];
  let cur = null;
  for (const line of String(markdown).split('\n')) {
    if (MATERIAL_HEADING.test(line)) {
      cur = { content: '', images: [] };
      materials.push(cur);
    } else if (/^#{1,4}\s/.test(line)) {
      cur = null;
    } else if (cur) {
      const images = [...line.matchAll(IMAGE)].map((m) => m[1]);
      if (images.length) cur.images.push(...images);
      else cur.content += `${line}\n`;
    }
  }
  return materials;
}

export function repairMaterialCharts(raw = '', materials = []) {
  const src = String(raw);
  const known = (materials || [])
    .map((m) => ({
      images: (m?.images || []).filter(Boolean),
      flat: squash(m?.content),
      keys: String(m?.content || '').split(/\n+/).map(squash).filter((s) => s.length >= 12).map((s) => s.slice(0, 20)),
    }));
  if (!/!\[|图数据|表数据|<center>/i.test(src) && !known.some((m) => m.images.length)) return src;

  const lines = src.split('\n');
  const out = [];
  let current = null;
  let shown = new Set();
  const isImageLine = (line) => /^\s*(?:>\s?)*!\[/.test(line);
  const nextContent = (from) => {
    for (let j = from; j < lines.length && j < from + 3; j += 1) {
      const body = lines[j].replace(/^\s*(?:>\s?)*/, '').trim();
      if (body) return lines[j];
    }
    return '';
  };

  for (let i = 0; i < lines.length; i += 1) {
    const line = lines[i];
    const prefix = quotePrefix(line);
    const body = line.slice(prefix.length);

    const heading = line.match(MATERIAL_HEADING);
    if (heading) {
      const n = CN_NUMBERS.indexOf(heading[1]) + 1 || Number(heading[1]);
      current = known[n - 1] || null;
      shown = new Set();
    } else if (/^#{1,4}\s/.test(line)) {
      current = null;
      shown = new Set();
    } else {
      const flat = squash(body);
      const hit = flat.length >= 12 && known.find((m) => m !== current && m.keys.some((k) => flat.includes(k)));
      if (hit) {
        current = hit;
        shown = new Set();
      }
    }

    const realImages = () => (current?.images || []).filter((s) => !shown.has(s));
    const imageLines = (srcs) => srcs.map((s) => {
      shown.add(s);
      return `${prefix}![材料图表](${s})`;
    });

    if (body.search(PLACEHOLDER_IMAGE) >= 0) {
      const rest = body.replace(PLACEHOLDER_IMAGE, '').trim();
      const real = realImages();
      if (real.length) out.push(...imageLines(real));
      if (rest) out.push(`${prefix}${rest}`);
      continue;
    }
    for (const m of body.matchAll(IMAGE)) shown.add(m[1]);

    if (CENTER_TITLE.test(body) && current?.images.length && isImageLine(nextContent(i + 1))) continue;

    if (CHART_CAPTION.test(body) && current?.images.length) {
      const real = realImages();
      if (real.length && shown.size === 0) out.push(...imageLines(real));
      continue;
    }

    out.push(line);
  }

  return restoreMissingCharts(out.join('\n'), known)
    .replace(/^([ \t]*>[ \t]*\n)(?:[ \t]*>[ \t]*\n)+/gm, '$1');
}

// 模型也会把材料图「抄」成 Markdown 表格或「标题 + 一行数据」，干脆不贴图。
// 材料引用块里认出本篇材料正文后，正文之后的内容都是它转写的图表，整段换成真图。
function restoreMissingCharts(text, known) {
  const withImages = known.filter((m) => m.images.length);
  if (!withImages.length) return text;
  const lines = text.split('\n');
  const out = [];
  for (let i = 0; i < lines.length;) {
    if (!/^\s*>/.test(lines[i])) {
      out.push(lines[i]);
      i += 1;
      continue;
    }
    let j = i;
    while (j < lines.length && /^\s*>/.test(lines[j])) j += 1;
    out.push(...restoreQuoteCharts(lines.slice(i, j), withImages));
    i = j;
  }
  return out.join('\n');
}

function restoreQuoteCharts(block, materials) {
  const bodies = block.map((line) => line.slice(quotePrefix(line).length));
  if (bodies.some((body) => body.includes('原题'))) return block;
  const flat = bodies.map(squash);
  const isMaterialText = (m, f) => f.length >= 8 && (m.keys.some((k) => f.includes(k)) || m.flat.includes(f));
  const material = materials.find((m) => flat.some((f) => f.length >= 12 && m.keys.some((k) => f.includes(k))));
  if (!material || bodies.some((body) => material.images.some((src) => body.includes(src)))) return block;
  let last = -1;
  flat.forEach((f, idx) => { if (isMaterialText(material, f)) last = idx; });
  if (last < 0) return block;
  const prefix = quotePrefix(block[last]);
  return [
    ...block.slice(0, last + 1),
    prefix.trimEnd(),
    ...material.images.map((src) => `${prefix}![材料图表](${src})`),
  ];
}

export function normalizeDisplayMath(raw = '') {
  let fence = '';
  const text = String(raw ?? '');
  const newline = text.includes('\r\n') ? '\r\n' : '\n';
  return text.split(newline).map(line => {
    const match = line.match(/^((?: {0,3}> ?)* {0,3})(\S.*|)$/);
    if (!match) return line;
    const [, prefix, body] = match;
    const marker = body.match(/^(`{3,}|~{3,})/);
    if (marker) {
      if (!fence) fence = marker[1];
      else if (marker[1][0] === fence[0] && marker[1].length >= fence.length
               && !body.slice(marker[1].length).trim()) fence = '';
      return line;
    }
    if (fence) return line;
    // remark-math 将开标记同行的环境名当成元信息，闭标记同行则会吞掉后续正文。
    let math = body.replace(/^(\$\$)[ \t]*(\\begin\{[A-Za-z]+\*?\})/,
      (_, delimiter, environment) => `${delimiter}${newline}${prefix}${environment}`);
    if (/^(?:\$\$[ \t]*\\begin\{|\\end\{)/.test(body)) {
      math = math.replace(/(\\end\{[A-Za-z]+\*?\})[ \t]*\$\$[ \t]*$/,
        (_, environment) => `${environment}${newline}${prefix}$$`);
    }
    return prefix + math;
  }).join(newline);
}

export function normalizeOriginalQuestionOptions(raw = '') {
  return String(raw).replace(
    /^(?:>[^\n]*(?:\n|$))+/gm,
    (block) => {
      if (!block.includes('原题')) return block;
      const original = block.split('\n').map((line) => line.replace(/^>\s?/, '')).join('\n');
      // remark-math 把 $$ 同行的内容当作标记信息，数阵必须使用独立的开闭行。
      const text = original.replace(/\s*\$\$([\s\S]*?)\$\$\s*/g, (match, tex) => (
        /\\begin\{(?:array|[pbvBV]?matrix)\}/.test(tex)
          ? `\n\n$$\n${tex.trim()}\n$$\n\n`
          : match
      ));
      const split = splitStemOptions(text);
      if (!split) {
        if (text === original) return block;
        return text.trimEnd().split('\n').map((line) => `> ${line}`.trimEnd()).join('\n')
          + (block.endsWith('\n') ? '\n' : '');
      }
      const headLines = split.head.replace(/\s+$/g, '').split('\n').map((line) => `> ${line}`.replace(/> $/, '>'));
      const optionLines = split.chunks.map((chunk) => `> **${chunk.letter}.** ${chunk.body}`);
      const suffix = block.endsWith('\n') ? '\n' : '';
      const head = headLines.join('\n');
      const options = optionLines.join('\n>\n');
      return `${head ? `${head}\n>\n${options}` : options}${suffix}`;
    },
  );
}
