import { Vector3 } from 'three';
import { SIZE } from './editor.js';
import { VIEWS } from './kernel/index.js';
import { inBounds } from './kernel/model.js';
import { fitView, sceneFaces } from './scene.js';

export const INKS = { front: '#ac4936', left: '#306a63', top: '#425e92' };

// 三个端点表示观察者所在方向。视线与轴平行时，端点落在圆心。
export function drawCompass(canvas, camera) {
  const ctx = canvas.getContext('2d');
  ctx.save();
  ctx.clearRect(0, 0, canvas.width, canvas.height);
  ctx.scale(2, 2);
  ctx.translate(40, 40);
  ctx.fillStyle = '#fffaf0da';
  ctx.beginPath();
  ctx.arc(0, 0, 39, 0, 2 * Math.PI);
  ctx.fill();
  ctx.font = 'bold 13px sans-serif';
  ctx.textBaseline = 'middle';
  ctx.textAlign = 'center';
  const axes = Object.entries(VIEWS).map(([id, { eye, name }]) => ({
    color: INKS[id], label: name[0],
    dir: new Vector3(...eye).transformDirection(camera.matrixWorldInverse),
  })).sort((a, b) => a.dir.z - b.dir.z);
  for (const { color, dir } of axes) {
    ctx.strokeStyle = color;
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.moveTo(0, 0);
    ctx.lineTo(dir.x * 28, -dir.y * 28);
    ctx.stroke();
  }
  for (const { color, label, dir } of axes) {
    const x = dir.x * 28, y = -dir.y * 28;
    ctx.fillStyle = color;
    ctx.beginPath();
    ctx.arc(x, y, 10, 0, 2 * Math.PI);
    ctx.fill();
    ctx.fillStyle = '#fff';
    ctx.fillText(label, x, y + 0.5);
  }
  ctx.restore();
}

function polygon(points, camera, width, height) {
  const path = new Path2D();
  for (const point of points) {
    const { x, y } = new Vector3(...point).project(camera);
    path.lineTo((1 + x) * width / 2, (1 - y) * height / 2);
  }
  path.closePath();
  return path;
}

function paintFace(ctx, { block, side, target, path }, hovered, mode, part) {
  ctx.fillStyle = block ? block.color : (target.x + target.z) % 2 ? '#eee1c5' : '#f6ead2';
  ctx.fill(path);
  if (block) {
    ctx.fillStyle = { x: '#2c1c1450', y: '#fff6d94d', z: '#48322508' }[side];
    ctx.fill(path);
  }
  ctx.lineWidth = block ? 1.25 : 0.9;
  ctx.strokeStyle = block ? '#382c22b0' : '#9d815b95';
  ctx.stroke(path);
  if (!hovered || (mode === 'remove' && !block)) return;
  const remove = mode === 'remove';
  const accent = remove || !inBounds(target, SIZE) ? '#c43625' : part.color;
  ctx.fillStyle = accent + '80';
  ctx.fill(path);
  ctx.lineWidth = 2.5;
  ctx.strokeStyle = remove ? '#a92c19' : '#31261b';
  ctx.stroke(path);
  ctx.lineWidth = 1.25;
  ctx.strokeStyle = '#fff5df';
  ctx.stroke(path);
}

// 只在尺寸、相机、模型或悬停变化时重绘。拾取逆序复用屏幕多边形，遮挡的面不会被选中。
export function drawScene(canvas, camera, { blocks, mode, part }, pointer) {
  const width = canvas.clientWidth, height = canvas.clientHeight;
  if (!width || !height) return () => null;
  const ratio = Math.min(2, window.devicePixelRatio || 1);
  if (canvas.width !== Math.round(width * ratio)) canvas.width = Math.round(width * ratio);
  if (canvas.height !== Math.round(height * ratio)) canvas.height = Math.round(height * ratio);
  const ctx = canvas.getContext('2d');
  fitView(camera, width, height, blocks);
  const project = (points) => polygon(points, camera, width, height);
  const faces = sceneFaces(camera, blocks).map((face) => ({ ...face, path: project(face.points) }));
  const pick = ({ x, y }) => faces.findLast(({ path }) => ctx.isPointInPath(path, x, y));
  const hovered = pointer && pick(pointer);
  ctx.save();
  ctx.scale(ratio, ratio);
  ctx.clearRect(0, 0, width, height);
  ctx.lineJoin = 'round';

  const base = project([[0, 0, 0], [SIZE, 0, 0], [SIZE, 0, SIZE], [0, 0, SIZE]]);
  ctx.save();
  ctx.translate(0, 4);
  ctx.shadowColor = '#54371c40';
  ctx.shadowBlur = 12 * ratio;
  ctx.shadowOffsetY = 4 * ratio;
  ctx.fillStyle = '#c5ab80';
  ctx.fill(base);
  ctx.restore();
  ctx.strokeStyle = '#ac926b';
  ctx.lineWidth = 1.5;
  ctx.stroke(base);
  for (const face of faces) paintFace(ctx, face, face === hovered, mode, part);
  ctx.restore();
  return pick;
}
