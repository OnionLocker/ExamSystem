import { dot } from './plane.js';
import { examCamera, EXAM_FILL } from './examCamera.js';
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
  // 同一条正交视线上，越靠近观察者，整数格坐标沿 eye 的各分量只会单调前进。
  // 因此投影有面积重叠的不同格，格心深度必然严格有序，凹形和悬挑也成立。
  const sorted = [...map.values()].sort((a, b) => dot(position(a), eye) - dot(position(b), eye));
  for (const block of sorted) {
    const pos = position(block);
    for (let k = 0; k < 3; k++) {
      if (Math.abs(eye[k]) < 1e-15) continue;
      const sign = Math.sign(eye[k]);
      const front = shift(pos, k, sign);
      if (map.has(key(front))) continue;
      const u = (k + 1) % 3, v = (k + 2) % 3;
      const a = sign > 0 ? front : pos;
      const b = shift(a, u, 1), d = shift(a, v, 1);
      const points = [a, b, shift(b, v, 1), d];
      // 同部件共面为细缝，轮廓、折边和部件分界为粗线。
      const outline = [[v, -1], [u, 1], [v, 1], [u, -1]].map(([axis, step]) => {
        const neighbor = map.get(key(shift(pos, axis, step)));
        return !neighbor || neighbor.partId !== block.partId || map.has(key(shift(front, axis, step)));
      });
      faces.push({ points, outline, side: xyz[k], block });
    }
  }
  return faces;
}

// 爆炸位移会错开各部件的格面，单靠原格心可能排反。沿所有格面细分成
// 共用坐标刻度的小矩形，再按面心深度排序。人为切口记为 null，不描线。
function orderExploded(faces, eye) {
  const planes = xyz.map((_, i) => [...new Set(faces.flatMap(({ points }) =>
    [points[0][i], points[2][i]]))].sort((a, b) => a - b));
  const tiles = [];
  for (const { points: [a, , c], side, outline, block } of faces) {
    const k = xyz.indexOf(side), u = (k + 1) % 3, v = (k + 2) % 3;
    const cuts = (axis) => planes[axis].filter((n) => n >= a[axis] && n <= c[axis]);
    const us = cuts(u), vs = cuts(v);
    const point = (i, j) => {
      const p = [...a];
      p[u] = us[i];
      p[v] = vs[j];
      return p;
    };
    for (let i = 1; i < us.length; i++) for (let j = 1; j < vs.length; j++) {
      const points = [point(i - 1, j - 1), point(i, j - 1), point(i, j), point(i - 1, j)];
      const border = [j === 1, i === us.length - 1, j === vs.length - 1, i === 1];
      tiles.push({
        points, side, block, outline: border.map((edge, n) => edge ? outline[n] : null),
        depth: dot(points[0], eye) + dot(points[2], eye),
      });
    }
  }
  return tiles.sort((a, b) => a.depth - b.depth);
}

// 与三维相机的等轴测姿态一致，视点在左、上、前。
function iso([x, y, z]) {
  return [(x + z) / Math.SQRT2, (z - x - 2 * y) / Math.sqrt(6)];
}

export function renderAssemblySvg(blocks, mode = 'color', view) {
  if (!['color', 'exam'].includes(mode)) throw new Error('未知绘图模式');
  const color = mode === 'color';
  const { eye, project } = color ? { eye: [-1, 1, 1], project: iso } : examCamera(view);
  const number = (v) => +v.toFixed(color ? 4 : 6);
  let faces = voxelFaces(blocks, eye);
  if (!color && blocks.some((b) => xyz.some((axis) => !Number.isInteger(b[axis])))) {
    faces = orderExploded(faces, eye);
  }
  const paths = [];
  let left = Infinity, top = Infinity, right = -Infinity, bottom = -Infinity;
  for (const { block, side, points, outline } of faces) {
    const { color: shade = TARGET_COLOR } = block;
    if (typeof shade !== 'string' || !/^#[\da-f]{6}$/i.test(shade)) throw new Error('部件颜色必须为 #RRGGBB');
    const corners = points.map((p) => {
      const [x, y] = project(p);
      left = Math.min(left, x);
      right = Math.max(right, x);
      top = Math.min(top, y);
      bottom = Math.max(bottom, y);
      return `${number(x)} ${number(y)}`;
    });
    const shape = 'M' + corners.join('L') + 'Z';
    const edges = (thick) => corners.map((p, i) => outline[i] === thick ? `M${p}L${corners[(i + 1) % 4]}` : '').join('');
    if (color) {
      paths.push(`<path d="${shape}" fill="${shade}" stroke="#846b49" stroke-width=".014"/>`);
      if (side !== 'z') {
        paths.push(`<path d="${shape}" fill="${side === 'x' ? '#291906' : '#fff6dc'}" opacity="${side === 'x' ? '.21' : '.32'}"/>`);
      }
    } else {
      // 仅对切分过的填色关闭抗锯齿，避免相邻小矩形之间透出白线。
      const split = outline.includes(null) ? ' shape-rendering="crispEdges"' : '';
      paths.push(`<path d="${shape}" fill="${EXAM_FILL[side]}"${split}/>`);
      const seams = edges(false);
      if (seams) paths.push(`<path d="${seams}" fill="none" stroke="#666666" stroke-width=".02"/>`);
    }
    const lines = edges(true);
    if (lines) paths.push(`<path d="${lines}" fill="none" stroke="${color ? '#463521' : '#000000'}" stroke-width=".045"/>`);
  }
  const box = faces.length ? [left - 0.18, top - 0.18, right - left + 0.36, bottom - top + 0.36] : [0, 0, 1, 1];
  const [x, y, w, h] = box.map(number);
  const ghost = blocks[0]?.ghost ? ' stroke-dasharray=".1 .08"' + (color ? ' opacity=".45"' : '') : '';
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="${x} ${y} ${w} ${h}" width="${Math.ceil(w * 48)}" height="${Math.ceil(h * 48)}">` +
    (color ? '' : `<rect x="${x}" y="${y}" width="${w}" height="${h}" fill="#fff"/>`) +
    `<g stroke-linejoin="round" stroke-linecap="round"${ghost}>${paths.join('')}</g></svg>`;
}
