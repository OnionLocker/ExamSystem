import { Vector3 } from 'three';
import { assemblyBlocks } from './kernel/index.js';
import { voxelFaces } from './kernel/assemblySvg.js';
import { blockKey } from './kernel/model.js';
import { dot } from './kernel/plane.js';

export const AXES = [
  { name: 'X', direction: '右', color: '#a43d28' },
  { name: 'Y', direction: '上', color: '#207363' },
  { name: 'Z', direction: '前', color: '#385b91' },
];

function polygon(points) {
  const path = new Path2D();
  for (const [x, y] of points) path.lineTo(x, y);
  path.closePath();
  return path;
}

function marker(ctx, [x, y], text, fill, ink, size) {
  ctx.beginPath();
  ctx.arc(x, y, size, 0, Math.PI * 2);
  ctx.fillStyle = fill;
  ctx.fill();
  ctx.strokeStyle = '#fffaf0';
  ctx.lineWidth = 1.5;
  ctx.stroke();
  ctx.fillStyle = ink;
  ctx.font = `bold ${size + 2}px sans-serif`;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText(text, x, y + 0.5);
}

function compass(ctx, height, right, up, eye) {
  const origin = [44, height - 43];
  const tips = AXES.map((axis, i) => ({
    ...axis, depth: eye[i], point: [origin[0] + 29 * right[i], origin[1] - 29 * up[i]],
  })).sort((a, b) => a.depth - b.depth);
  for (const { color, point } of tips) {
    ctx.strokeStyle = color;
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.moveTo(...origin);
    ctx.lineTo(...point);
    ctx.stroke();
  }
  for (const { name, color, point } of tips) marker(ctx, point, name, color, '#fff', 9);
}

const center = ({ x, y, z }) => [x + 0.5, y + 0.5, z + 0.5];

export function drawAssembly(canvas, camera, { target, validation, amount, selected }) {
  const width = canvas.clientWidth, height = canvas.clientHeight;
  if (!width || !height) return () => null;
  const ratio = Math.min(2, window.devicePixelRatio || 1);
  if (canvas.width !== Math.round(width * ratio)) canvas.width = Math.round(width * ratio);
  if (canvas.height !== Math.round(height * ratio)) canvas.height = Math.round(height * ratio);
  const ctx = canvas.getContext('2d');
  ctx.save();
  ctx.scale(ratio, ratio);
  ctx.clearRect(0, 0, width, height);
  ctx.lineJoin = 'round';
  camera.updateMatrixWorld();
  const column = (i) => new Vector3().setFromMatrixColumn(camera.matrixWorld, i).toArray();
  const right = column(0), up = column(1), eye = column(2);
  const { perPiece, collisions, outOfBounds, uncovered } = validation;
  const invalid = new Set([...collisions, ...outOfBounds].map(blockKey));
  const missing = new Set(uncovered.map(blockKey));
  const source = perPiece.flatMap((p) => p.cells);
  const blocks = assemblyBlocks(perPiece, amount).map((b, i) => ({ ...b, invalid: invalid.has(blockKey(source[i])) }));
  const shell = voxelFaces(target, eye);
  const faces = voxelFaces(blocks, eye);
  const corners = [...shell, ...faces].flatMap((f) => f.points);
  function extent(axis) {
    const values = corners.map((p) => dot(p, axis));
    const min = Math.min(...values), max = Math.max(...values);
    return { mid: (min + max) / 2, span: max - min };
  }
  const u = extent(right), v = extent(up);
  const scale = camera.zoom * Math.min((width - 68) / u.span, (height - 78) / v.span);
  const project = (p) => [
    width / 2 + scale * (dot(p, right) - u.mid),
    height / 2 + 5 - scale * (dot(p, up) - v.mid),
  ];

  // 显示原目标轮廓。拆解时让虚影留在原处，分离位移不参与覆盖或碰撞计算。
  function ghost(overlay) {
    ctx.setLineDash([4, 4]);
    for (const { block, points } of shell) {
      if (overlay && (amount > 0 || !missing.has(blockKey(block)))) continue;
      const path = polygon(points.map(project));
      ctx.fillStyle = overlay ? '#5c9caa1a' : '#88bdb624';
      ctx.fill(path);
      ctx.strokeStyle = overlay ? '#235e64bc' : '#417b7f65';
      ctx.lineWidth = overlay ? 1.5 : 1;
      ctx.stroke(path);
    }
    ctx.setLineDash([]);
  }
  ghost(false);
  for (const face of faces) {
    const { block, side, outline } = face;
    const points = face.points.map(project);
    const path = polygon(points);
    face.path = path;
    ctx.fillStyle = block.invalid ? '#ed6555' : block.color;
    ctx.fill(path);
    ctx.fillStyle = { x: '#29190839', y: '#fff7db55', z: '#fff3cf08' }[side];
    ctx.fill(path);
    ctx.lineWidth = 1;
    ctx.strokeStyle = '#30201255';
    ctx.stroke(path);
    ctx.beginPath();
    points.forEach((p, i) => {
      if (!outline[i]) return;
      ctx.moveTo(...p);
      ctx.lineTo(...points[(i + 1) % 4]);
    });
    ctx.strokeStyle = block.invalid ? '#9f1c0d' : '#352a20';
    ctx.lineWidth = block.partId === selected ? 2.4 : 1.5;
    ctx.stroke();
  }
  ghost(true);
  // 逆绘制顺序拾取，标签只落在没有被遮住的面上。
  ctx.restore();
  const pick = ([x, y]) => faces.findLast(({ path }) => ctx.isPointInPath(path, x, y))?.block.partId;
  const labels = new Map();
  for (const { block, points, side } of faces) {
    const pos = project(points[0].map((v, i) => (v + points[2][i]) / 2));
    if (block.invalid || pick(pos) !== block.partId) continue;
    const score = Math.abs(eye['xyz'.indexOf(side)]) + (side === 'z' ? 0.08 : 0);
    if (score >= (labels.get(block.partId)?.score ?? 0)) labels.set(block.partId, { pos, score });
  }
  ctx.save();
  ctx.scale(ratio, ratio);
  for (const [id, { pos }] of labels) {
    const active = id === selected;
    marker(ctx, pos, id, active ? '#1a1a1a' : '#fffaf0dc', active ? '#fff' : '#372818', width < 450 ? 10 : 13);
  }
  for (const block of blocks) {
    if (block.invalid) marker(ctx, project(center(block)), '×', '#ac251a', '#fff', 10);
  }
  compass(ctx, height, right, up, eye);
  ctx.restore();
  return pick;
}
