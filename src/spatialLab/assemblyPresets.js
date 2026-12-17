import { normalizePiece, quarterTurn, applyRotation } from './kernel/index.js';
import { PARTS } from './editor.js';

// 与积木编辑器一致，层从下到上，每层的行从后向前。字母提供分块模板，解法仍由内核搜索。
function puzzle(name, hint, layers, initial, turns, locked = '') {
  const target = [], groups = new Map();
  layers.forEach((rows, y) => rows.forEach((row, z) => {
    [...row].forEach((id, x) => {
      if (id === '.') return;
      const cell = { x, y, z };
      target.push(cell);
      if (!groups.has(id)) groups.set(id, []);
      groups.get(id).push(cell);
    });
  }));
  const placements = [], fixed = [], pieces = [];
  for (const { partId: id, color } of PARTS) {
    const cells = groups.get(id);
    if (!cells) continue;
    const rotation = [...(turns[id] ?? '')].reduce(quarterTurn, 0);
    const voxels = normalizePiece(cells.map((p) => applyRotation(p, rotation)));
    pieces.push({ id, color, voxels });
    const offset = ['x', 'y', 'z'].map((axis) => Math.min(...cells.map((p) => p[axis])));
    const pose = { pieceId: id, rotationIndex: 0, offset };
    if (locked.includes(id)) fixed.push(pose);
    else if (initial.includes(id)) placements.push(pose);
  }
  return { name, hint, target, pieces, fixed, placements };
}

const mirror = puzzle('手性 · 镜像陷阱', '从一端沿四格依次走，比较两次转弯的方向。旋转不会改变左右手性。', [
  ['AA', '..'], ['.A', '.A'],
], 'A', {});
// 只构造题目的反例目标。关于 x+z=1 对称，在等轴测图上恰好左右相反。
mirror.target = mirror.target.map(({ x, y, z }) => ({ x: 1 - z, y, z: 1 - x }));

export const ASSEMBLY_PRESETS = [
  puzzle('3×2×2 · 经典三块', '先看正面的空格。让 T 形块的横臂沿 X 轴，短臂朝上。', [
    ['ABB', 'CCC'], ['AAB', 'ACB'],
  ], 'AB', { C: 'Z' }),
  puzzle('3×3×2 · 进阶四块', '先找贯穿三层的部件，再利用顶层的缺口判断另一块的方向。', [
    ['AAB', 'ACC'], ['ABB', 'DCB'], ['DDB', 'DCC'],
  ], 'AC', { B: 'XZ', D: 'Y' }),
  puzzle('L 型 · 转角拼合', '沿 L 形的两个长边观察。内角的空位在目标之外，不能填入。', [
    ['AB.', 'AB.', 'ACC'], ['BB.', 'A..', 'AAC'],
  ], 'AB', { C: 'Y' }),
  mirror,
  puzzle('缺口补全 · 缺一块', 'A、B 已固定。先数上层的空格，再把 C 转到同一平面。', [
    ['AAB', 'ABB'], ['ACB', 'CCC'],
  ], '', { C: 'X' }, 'AB'),
  puzzle('4×2×2 · 长条互锁', '三格长条只能沿 X 轴放。先找连续空位，给另一块留出拐角。', [
    ['AAAB', 'ACCC'], ['DABB', 'DDDB'],
  ], 'AD', { B: 'Z', C: 'Y' }),
];
