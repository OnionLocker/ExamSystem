import schema from '../docs/ai-quiz-spec/shutui-5.schema.json' with { type: 'json' };

export const sequencePatterns = schema.definitions.pattern.enum;
const fields = schema.definitions.question.properties;
const tagPattern = new RegExp(fields.tags.items.pattern);
const image = /^(?:\[图\]|［图］)$/u;

// 分数保留原写法供核验。排序和去重按有理数比较，避免 1/3 与有限小数被浮点舍入成同一数。
function parseNumber(text, inArray = false) {
  const raw = text.trim().replaceAll('−', '-');
  // MathText 只在数学环境中渲染分式命令。
  const tex = inArray ? raw : /^\$([^$\n]+)\$$/.exec(raw)?.[1];
  const value = tex == null ? raw : tex.trim().replace(/^(-?)\\d?frac\{(-?\d+)\}\{(\d+)\}$/, '$1$2/$3');
  const fraction = /^([-+]?\d+)\/(\d+)$/.exec(value);
  if (fraction) {
    const d = BigInt(fraction[2]);
    return d === 0n ? null : { n: BigInt(fraction[1]), d, value };
  }
  const decimal = /^[-+]?\d+(?:\.(\d+))?$/.exec(value);
  if (!decimal) return null;
  return { n: BigInt(value.replace('.', '')), d: 10n ** BigInt(decimal[1]?.length ?? 0), value };
}

const compare = (a, b) => a.n * b.d - b.n * a.d;

// 每个 TeX 数组单独校验。行分隔后的空白须与导入和 MathText 的反斜杠折叠规则一致。
function arrayRows(block) {
  const tex = /^\$\$\s*\\begin\{array\}\{([clr|]+)\}([^$]+)\\end\{array\}\s*\$\$$/.exec(block);
  if (!tex || /\\\\(?![ \t\n\r])/.test(tex[2])) return null;
  const width = tex[1].replaceAll('|', '').length;
  const body = tex[2].replaceAll('\\hline', '').trim().replace(/\\\\$/, '');
  const rows = body.split('\\\\').map(row => row.split('&').map(s => s.trim()));
  return rows.every(row => row.length === width) ? rows : null;
}

function isGrid(rows) {
  return rows && rows.length >= 2 && rows[0].length >= 2 && rows.every(row => row.length === rows[0].length);
}

function isCross(rows) {
  return rows.length === 3 && rows.every((row, i) =>
    row.length === 3 && row.every((cell, j) => Boolean(cell) === (i === 1 || j === 1)));
}

function parseStem(raw, reference, errors) {
  if (typeof raw !== 'string' || !raw.trim()) {
    errors.push('题干须为数列或数阵');
    return {};
  }
  let stem = raw.trim().replace(/（[^\S\r\n]+）/gu, '?');
  if (reference && image.test(stem)) return { partial: true };
  // 部分原卷的整张表前另有填空提示，不占单元格。
  if (reference) stem = stem.replace(/^\?\s*\n/, '');
  const inArray = stem.startsWith('$$');
  const table = stem.includes('\n') || inArray;
  const separator = table ? /\s*，\s*|\s+/ : /\s*，\s*/;
  const grids = inArray
    ? stem.split(/(?<=\$\$)\s+(?=\$\$)/).map(arrayRows)
    : [stem.split(/\r?\n/).map(row => row.trim().split(separator))];
  if (table && !grids.every(isGrid)) {
    errors.push('数阵须按等宽行列排版，TeX 行分隔后须留半角空格、制表符或换行');
    return {};
  }
  const crosses = inArray && grids.every(isCross);
  if (grids.length > 1 && !crosses) {
    errors.push('多组数阵中的每组须为四角留空的 3×3 十字数阵');
    return {};
  }
  let blanks = 0, known = 0, partial = false;
  // 完整示例与待填组共用一套选项，合计所有组的显式空位和已知数。
  const values = grids.flat().map(row => row.map(cell => {
    if (crosses && !cell) return '';
    if (cell === '?') {
      blanks++;
      return '?';
    }
    if (reference && image.test(cell)) {
      partial = true;
      known++;
      return '[图]';
    }
    const term = parseNumber(cell, inArray);
    if (term) known++;
    return term?.value;
  }));
  if (values.flat().includes(undefined)) {
    errors.push('题干只写以中文逗号分隔的数列或换行数阵，禁止前言、单位、提示和图占位符');
  }
  if (blanks < 1 || (!table && blanks > 2)) errors.push('空位须用（ ）、（　）或 ?，数列限单空或双空');
  if (known < 3 || (!table && known > 11)) errors.push('数列须给出 3–11 个已知项，数阵至少给出 3 个数');
  return { table, blanks, partial, stemKey: JSON.stringify(values) };
}

function inspectFace(stem, options, reference) {
  const errors = [];
  const face = parseStem(stem, reference, errors);
  const result = { ...face, errors };
  if (!Array.isArray(options) || options.length !== 4 || options.some((o, i) => o?.key !== 'ABCD'[i])) {
    errors.push('须依次提供 A、B、C、D 四个选项');
    return result;
  }
  const choices = [];
  let width = face.blanks;
  for (const option of options) {
    const text = typeof option.text === 'string' ? option.text.trim() : '';
    if (reference && (image.test(text) || (!text && option.images?.length))) {
      result.partial = true;
      continue;
    }
    const parts = text.split(reference ? /\s*，\s*|\s+/ : '，').map(part => parseNumber(part));
    width ??= parts.length;
    if (parts.some(v => !v)) {
      errors.push('选项只写整数、分数或小数，多空用中文逗号分隔，不写提示或说明');
    } else if (parts.length !== width) {
      errors.push('每个选项的数值个数须与空位数一致');
    } else {
      if (choices.some(prev => prev.every((v, i) => compare(v, parts[i]) === 0n))) {
        errors.push('数字推理选项内容重复（含等值表示）');
        continue;
      }
      choices.push(parts);
    }
  }
  if (choices.length === 4 && width === 1) {
    const diffs = choices.slice(1).map(([v], i) => compare(v, choices[i][0]));
    result.order = diffs.every(d => d > 0n) ? 'ascending' : diffs.every(d => d < 0n) ? 'descending' : 'unordered';
    if (!reference && result.order === 'unordered') errors.push('单数值选项须严格单调递增或递减');
  }
  return result;
}

// 仅供真题回放。原卷有乱序四项，保留实测顺序作统计。只跳过图中不可读的值，仍查可见部分。
export function validateSequenceReference({ content, stem = content, stem_images, options }) {
  if (typeof options === 'string') {
    try { options = JSON.parse(options); }
    catch { return { errors: ['options 不是有效 JSON'] }; }
  }
  const hasImage = Array.isArray(stem_images) ? stem_images.length : /^\s*\[\s*"/.test(stem_images);
  if ((stem == null || (typeof stem === 'string' && !stem.trim())) && hasImage) stem = '[图]';
  return inspectFace(stem, options, true);
}

export function validateSequenceQuestion(q, options, tags, seen, error) {
  if (!sequencePatterns.includes(q.pattern_type) || q.pattern_type !== tags[0].l3) {
    error('pattern_type 须为指定的六种规律之一，并与 tags[0] 一致');
  }
  if (q.tags.some(tag => !tagPattern.test(tag))) error('数字推理须用规范三级标签，可附 -@考法');
  if ('material_id' in q || 'spatial' in q) error('数字推理不使用 material_id 或 spatial');
  if ([q.stem_images, q.explanation_images, ...options.map(o => o?.images)].some(v => v !== undefined && !Array.isArray(v))) {
    error('图片字段只可省略或填空数组');
  }
  if (q.difficulty === null) error('difficulty 须为 1–5 的整数或省略');
  const reject = reason => error('STYLE_TOO_TEMPLATE ' + reason);
  const { errors, stemKey, table } = inspectFace(q.stem, options, false);
  errors.forEach(reject);
  if (stemKey && seen.has(stemKey)) error('本套题干重复');
  if (stemKey) seen.add(stemKey);
  const explanation = typeof q.explanation === 'string' ? q.explanation : '';
  const limit = fields.explanation.maxLength;
  if ([...explanation].length > limit) reject('解析须精练，explanation 最多 ' + limit + ' 字符');
  const compact = explanation.replace(/\s/g, '');
  if (/人工智能|语言模型|ChatGPT|AI生成|作为(?:一个|一名)?AI|以下是|让我们|一步一步|本题考[查察]|命题思路|出题意图|干扰项设计|盲解/i.test(compact)
      || /^(?:(?:正确)?答案[是为：:]?[A-D]|故?选[A-D]|(?:解析)?略|暂无解析|待补充)。?$/i.test(compact)) {
    reject('解析直接给出规律与计算，禁止 AI 套话、命题说明或只报答案');
  }
  return table;
}
