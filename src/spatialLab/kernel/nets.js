import { dot } from './plane.js';

// 纸面坐标向右、向下递增。按行给 A–F 编号，保留每种展开图的一个代表。
function net(group, suffix, rows) {
  const cells = [];
  rows.forEach((row, y) => [...row].forEach((id, x) => {
    if (id !== '.') cells.push(Object.freeze({ id, x, y }));
  }));
  return Object.freeze({ id: group + '-' + suffix, group, cells: Object.freeze(cells) });
}

export const STANDARD_NETS = Object.freeze([
  net('1-4-1', 'a', ['.A', 'BCDE', '.F']),
  net('1-4-1', 'b', ['.A', 'BCDE', '..F']),
  net('1-4-1', 'c', ['A', 'BCDE', 'F']),
  net('1-4-1', 'd', ['A', 'BCDE', '.F']),
  net('1-4-1', 'e', ['A', 'BCDE', '..F']),
  net('1-4-1', 'f', ['A', 'BCDE', '...F']),
  net('2-3-1', 'a', ['AB', '.CDE', '.F']),
  net('2-3-1', 'b', ['AB', '.CDE', '..F']),
  net('2-3-1', 'c', ['AB', '.CDE', '...F']),
  net('2-2-2', 'a', ['AB', '.CD', '..EF']),
  net('3-3', 'a', ['ABC', '..DEF']),
]);

export const SIDES = {
  front: { u: [1, 0, 0], v: [0, 1, 0], normal: [0, 0, 1] },
  back: { u: [-1, 0, 0], v: [0, 1, 0], normal: [0, 0, -1] },
  right: { u: [0, 0, -1], v: [0, 1, 0], normal: [1, 0, 0] },
  left: { u: [0, 0, 1], v: [0, 1, 0], normal: [-1, 0, 0] },
  top: { u: [1, 0, 0], v: [0, 0, -1], normal: [0, 1, 0] },
  bottom: { u: [1, 0, 0], v: [0, 0, 1], normal: [0, -1, 0] },
};

const negative = (axis) => axis.map((c) => -c || 0);

// 子面绕公共边转入纸背，向右跨格时 u' = −n，n' = u；向上跨格时 v' = −n，n' = v。
function across({ u, v, normal }, dx, dy) {
  if (dx) return { u: dx > 0 ? negative(normal) : normal, v, normal: dx > 0 ? u : negative(u) };
  return { u, v: dy > 0 ? normal : negative(normal), normal: dy > 0 ? negative(v) : v };
}

function directions({ u, v }) {
  return { top: v, right: u, bottom: negative(v), left: negative(u) };
}

function analyze(cells) {
  const invalid = (reason) => ({ valid: false, reason });
  if (!Array.isArray(cells) || cells.length !== 6) return invalid('CELL_COUNT');
  const faces = [];
  for (const [i, cell] of cells.entries()) {
    const { x, y, id = 'ABCDEF'[i] } = cell ?? {};
    if (!Number.isSafeInteger(x) || !Number.isSafeInteger(y)) return invalid('INVALID_COORDINATE');
    if (faces.some((f) => f.x === x && f.y === y)) return invalid('DUPLICATE_CELL');
    if (typeof id !== 'string' || !id.trim() || faces.some((f) => f.id === id)) return invalid('INVALID_FACE_ID');
    faces.push({ id, x, y });
  }

  // 以邻居最多的格子为固定正面，同度取输入顺序靠前者。每条铰链按父先子后排列。
  const neighbors = (a) => faces.filter((b) => Math.abs(b.x - a.x) + Math.abs(b.y - a.y) === 1);
  const root = faces.reduce((a, b) => neighbors(b).length > neighbors(a).length ? b : a);
  Object.assign(root, SIDES.front);
  const queue = [root], hinges = [];
  for (const parent of queue) {
    for (const face of neighbors(parent)) {
      const dx = face.x - parent.x, dy = face.y - parent.y;
      const frame = across(parent, dx, dy);
      if (face.normal) {
        if (dot(frame.normal, face.normal) !== 1 || dot(frame.u, face.u) !== 1) return invalid('HINGE_CYCLE');
        continue;
      }
      Object.assign(face, frame);
      hinges.push({ parent: parent.id, child: face.id, dx, dy });
      queue.push(face);
    }
  }
  if (queue.length !== 6) return invalid('DISCONNECTED');
  if (new Set(faces.map((f) => f.normal.join())).size !== 6) return invalid('FACE_OVERLAP');
  return { valid: true, root: root.id, faces, hinges };
}

export function validateNet(cells) {
  const { valid, reason = null } = analyze(cells);
  return { valid, reason };
}

export const PATTERN_TYPES = Object.freeze([
  'arrow', 'diagonal', 'half-black', 'corner-triangle', 'L-mark', 'dot', 'letter', 'number',
]);

function patternFor(face, pattern, index) {
  if (!pattern || typeof pattern !== 'object' || Array.isArray(pattern)) throw new TypeError('需要图案对象');
  const { type, rotation = 0, id = face } = pattern;
  if (!PATTERN_TYPES.includes(type)) throw new Error('未知图案类型');
  if (typeof id !== 'string' || !id.trim()) throw new TypeError('需要非空图案编号');
  if (!Number.isInteger(rotation) || rotation < 0 || rotation > 3) throw new RangeError('图案旋转须为 0 至 3 的整数');
  const result = { id, type, rotation };
  if (type === 'letter' || type === 'number') {
    const letter = type === 'letter';
    const fallback = /^[A-Za-z]$/.test(face) ? face : 'ABCDEF'[index];
    const value = String(pattern.value ?? (letter ? fallback : index + 1));
    if (!(letter ? /^[A-Za-z]$/ : /^\d$/).test(value)) throw new Error('需要单个字母或数字');
    result.value = value;
  }
  return result;
}

export function foldNet(cells, patterns = {}) {
  const result = analyze(cells);
  if (!result.valid) throw new Error('无效展开图 ' + result.reason);
  if (!patterns || typeof patterns !== 'object' || Array.isArray(patterns) ||
      Object.keys(patterns).some((id) => !result.faces.some((f) => f.id === id))) {
    throw new Error('patterns 必须按面编号提供');
  }
  const faces = result.faces.map((f, i) => {
    const pattern = Object.hasOwn(patterns, f.id) ? patterns[f.id] : { type: 'letter' };
    // 调用方编辑结果时，不让一个面的坐标轴与另一个面共享可变数组。
    return { ...f, u: [...f.u], v: [...f.v], normal: [...f.normal], pattern: patternFor(f.id, pattern, i) };
  });
  return { ...result, faces };
}

function pairs({ faces }, cosine) {
  return faces.flatMap((a, i) => faces.slice(i + 1)
    .filter((b) => dot(a.normal, b.normal) === cosine).map((b) => [a, b]));
}

export function oppositePairs(cube) {
  return pairs(cube, -1).map(([a, b]) => [a.id, b.id]);
}

export function sharedEdges(cube) {
  function edge(a, b) {
    const axes = directions(a);
    return Object.keys(axes).find((side) => dot(axes[side], b.normal) === 1);
  }
  // 从纸面各自的左上角顺时针走边，两侧的起终点恰好反向对应。
  return pairs(cube, 0).map(([a, b]) => ({
    a: a.id, edgeA: edge(a, b), b: b.id, edgeB: edge(b, a),
  }));
}
