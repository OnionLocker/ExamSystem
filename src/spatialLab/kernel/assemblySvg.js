import { dot } from './plane.js';
import { PARTS } from './parts.js';
import { normalizePiece } from './rotations.js';

const xyz = ['x', 'y', 'z'];
const TARGET_COLOR = '#d9ad6d';
function center(cells) {
  return xyz.map((key) => cells.reduce((s, cell) => s + cell[key], 0) / cells.length);
}

// 爆炸位移只用于显示。方向以全部已放体素的质心为原点，同心部件沿不同方向错开。
export function assemblyBlocks(perPiece, amount = 0) {
  if (!perPiece.length) return [];
  const origin = center(perPiece.flatMap((p) => p.cells));
  return perPiece.flatMap(({ cells, color, pieceId }, i) => {
    let direction = center(cells).map((n, k) => n - origin[k]);
    if (Math.hypot(...direction) < 1e-9 && perPiece.length > 1) {
      const angle = 2 * Math.PI * i / perPiece.length;
      direction = [Math.cos(angle), 0, Math.sin(angle)];
    }
    const distance = amount * 1.35 / Math.max(0.6, Math.hypot(...direction));
    const [dx, dy, dz] = direction.map((n) => n * distance);
    return cells.map(({ x, y, z }) => ({ x: x + dx, y: y + dy, z: z + dz, partId: pieceId, color }));
  });
}

export function assemblyViews({ target, pieces, validation }) {
  const solid = target.map(({ x, y, z }) => ({ x, y, z, color: TARGET_COLOR }));
  const views = { target: solid };
  pieces.forEach(({ id, voxels, color }, i) => {
    color ??= PARTS[i % PARTS.length].color;
    views[`piece-${id}`] = normalizePiece(voxels).map((p) => ({ ...p, color, partId: id }));
  });
  // 无解或空摆放只显示目标虚影，不能把完整目标冒充求解结果。
  const empty = solid.map((b) => ({ ...b, ghost: true }));
  views.assembled = validation.perPiece.length ? assemblyBlocks(validation.perPiece) : empty;
  views.exploded = validation.perPiece.length ? assemblyBlocks(validation.perPiece, 1) : empty;
  return views;
}

const position = ({ x, y, z }) => [x, y, z];
// 爆炸位移带有小数。相邻面查找消除浮点尾差，实际绘制仍用原坐标。
const key = (p) => p.map((v) => Math.round(v * 1e6)).join(',');
function shift(point, axis, delta) {
  const next = [...point];
  next[axis] += delta;
  return next;
}

export function voxelFaces(blocks, eye) {
  const map = new Map(blocks.map((b) => [key(position(b)), b]));
  const faces = [];
  const sorted = [...map.values()].sort((a, b) => dot(position(a), eye) - dot(position(b), eye));
  for (const block of sorted) {
    const pos = position(block);
    for (let k = 0; k < 3; k++) {
      if (Math.abs(eye[k]) < 1e-7) continue;
      const sign = Math.sign(eye[k]);
      const front = shift(pos, k, sign);
      if (map.has(key(front))) continue;
      const u = (k + 1) % 3, v = (k + 2) % 3;
      const a = sign > 0 ? front : pos;
      const b = shift(a, u, 1), d = shift(a, v, 1);
      const points = [a, b, shift(b, v, 1), d];
      // 同一部件的相邻共面格只在彩色图上留细线，保留折边和部件分界。
      const outline = [[v, -1], [u, 1], [v, 1], [u, -1]].map(([axis, step]) => {
        const neighbor = map.get(key(shift(pos, axis, step)));
        return !neighbor || neighbor.partId !== block.partId || map.has(key(shift(front, axis, step)));
      });
      faces.push({ points, outline, side: xyz[k], block });
    }
  }
  return faces;
}

// 与三维相机的等轴测姿态一致，视点在左、上、前。
function iso([x, y, z]) {
  return [(x + z) / Math.SQRT2, (z - x - 2 * y) / Math.sqrt(6)];
}

const number = (v) => +v.toFixed(4);
export function renderAssemblySvg(blocks, mode = 'color') {
  if (!['color', 'exam'].includes(mode)) throw new Error('未知绘图模式');
  const color = mode === 'color';
  const faces = voxelFaces(blocks, [-1, 1, 1]);
  const paths = [];
  let left = Infinity, top = Infinity, right = -Infinity, bottom = -Infinity;
  for (const { block, side, points, outline } of faces) {
    const { color: shade = TARGET_COLOR } = block;
    if (typeof shade !== 'string' || !/^#[\da-f]{6}$/i.test(shade)) throw new Error('部件颜色必须为 #RRGGBB');
    const corners = points.map((p) => {
      const [x, y] = iso(p);
      left = Math.min(left, x);
      right = Math.max(right, x);
      top = Math.min(top, y);
      bottom = Math.max(bottom, y);
      return `${number(x)} ${number(y)}`;
    });
    const shape = 'M' + corners.join('L') + 'Z';
    const lines = corners.map((p, i) => outline[i] ? `M${p}L${corners[(i + 1) % 4]}` : '').join('');
    const fill = color ? shade : '#fff';
    paths.push(`<path d="${shape}" fill="${fill}" stroke="${color ? '#846b49' : '#fff'}" stroke-width=".014"/>`);
    if (color && side !== 'z') {
      paths.push(`<path d="${shape}" fill="${side === 'x' ? '#291906' : '#fff6dc'}" opacity="${side === 'x' ? '.21' : '.32'}"/>`);
    }
    if (lines) paths.push(`<path d="${lines}" fill="none" stroke="${color ? '#463521' : '#000'}" stroke-width=".045"/>`);
  }
  const box = faces.length ? [left - 0.18, top - 0.18, right - left + 0.36, bottom - top + 0.36] : [0, 0, 1, 1];
  const [x, y, w, h] = box.map(number);
  const ghost = blocks[0]?.ghost ? ' stroke-dasharray=".1 .08"' + (color ? ' opacity=".45"' : '') : '';
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="${x} ${y} ${w} ${h}" width="${Math.ceil(w * 48)}" height="${Math.ceil(h * 48)}">` +
    (color ? '' : `<rect x="${x}" y="${y}" width="${w}" height="${h}" fill="#fff"/>`) +
    `<g stroke-linejoin="round" stroke-linecap="round"${ghost}>${paths.join('')}</g></svg>`;
}
