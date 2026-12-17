import { blockKey } from './model.js';
import { cross, dot } from './plane.js';

// 两条正交的有向坐标轴决定第三条。按右手定则取叉积，首项为恒等变换。
function cubeRotations() {
  const axes = [[1, 0, 0], [0, 1, 0], [0, 0, 1], [-1, 0, 0], [0, -1, 0], [0, 0, -1]];
  const rotations = [];
  for (const a of axes) {
    for (const b of axes) {
      if (dot(a, b)) continue;
      const rows = [a, b, cross(a, b)].map((row) => Object.freeze(row.map((n) => n || 0)));
      rotations.push(Object.freeze(rows));
    }
  }
  return Object.freeze(rotations);
}

export const CUBE_ROTATIONS = cubeRotations();

function matrix(index) {
  if (!Number.isInteger(index) || !CUBE_ROTATIONS[index]) throw new RangeError('rotationIndex 必须为 0 至 23 的整数');
  return CUBE_ROTATIONS[index];
}

export function applyRotation({ x, y, z }, rotationIndex) {
  const [a, b, c] = matrix(rotationIndex);
  const p = [x, y, z];
  if (!p.every(Number.isSafeInteger)) throw new TypeError('需要整数坐标');
  return { x: dot(a, p) || 0, y: dot(b, p) || 0, z: dot(c, p) || 0 };
}

// 左乘绕世界坐标轴的 +90° 旋转，保持索引对应全局 24 个姿态。
export function quarterTurn(rotationIndex, axis) {
  const [x, y, z] = matrix(rotationIndex);
  const neg = (row) => row.map((n) => -n);
  const rows = { X: [x, neg(z), y], Y: [z, y, neg(x)], Z: [neg(y), x, z] }[axis];
  if (!Array.isArray(rows)) throw new Error('旋转轴必须为 X、Y 或 Z');
  return CUBE_ROTATIONS.findIndex((m) => m.every((row, i) => dot(row, rows[i]) === 1));
}

export function checkCells(cells, name) {
  if (!Array.isArray(cells) || !cells.length) throw new TypeError(`${name} 必须是非空体素数组`);
  const keys = new Set();
  for (const p of cells) {
    if (!p || ![p.x, p.y, p.z].every(Number.isSafeInteger)) throw new TypeError(`${name} 需要整数坐标`);
    const key = blockKey(p);
    if (keys.has(key)) throw new Error(`${name} 坐标重复 (${key})`);
    keys.add(key);
  }
  return keys;
}

function canonical(cells) {
  const min = (axis) => Math.min(...cells.map((p) => p[axis]));
  const a = min('x'), b = min('y'), c = min('z');
  return cells.map(({ x, y, z }) => ({ x: x - a, y: y - b, z: z - c }))
    .sort((p, q) => p.x - q.x || p.y - q.y || p.z - q.z);
}

export function normalizePiece(cells) {
  checkCells(cells, 'voxels');
  return canonical(cells);
}

export function orient(cells, rotationIndex) {
  return canonical(cells.map((p) => applyRotation(p, rotationIndex)));
}

export function uniqueOrientations(cells) {
  checkCells(cells, 'voxels');
  const seen = new Set();
  const orientations = [];
  for (const rotationIndex of CUBE_ROTATIONS.keys()) {
    const voxels = orient(cells, rotationIndex);
    const key = voxels.map(blockKey).join('|');
    if (seen.has(key)) continue;
    seen.add(key);
    orientations.push({ rotationIndex, voxels });
  }
  return orientations;
}
