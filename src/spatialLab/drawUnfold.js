import { Matrix4, Vector3 } from 'three';
import { EDGE_PATHS, MARKS, faceStyle } from './kernel/unfoldSvg.js';
import { ROLL_DELTAS } from './kernel/unfold.js';

const translate = (x, y, z) => new Matrix4().makeTranslation(x, y, z);
const rotation = (x, y, z, amount) => new Matrix4().makeRotationAxis(new Vector3(x, y, z), amount * Math.PI / 2);

// 每块纸先随父面运动，再绕父面边上的铰链转动。固定面的中心在 (0,0,½)。
export function foldMatrices({ root, hinges }, amount) {
  const frames = new Map([[root, translate(0, 0, 0.5)]]);
  for (const { parent, child, dx, dy } of hinges) {
    const half = translate(dx / 2, -dy / 2, 0);
    frames.set(child, frames.get(parent).clone().multiply(half)
      .multiply(rotation(dy, dx, 0, amount)).multiply(half));
  }
  return frames;
}

// 绕前进方向底棱滚动，格心会先升高再落下。每一步都从内核的整数矩阵重新开始。
export function rollMatrix(trace, amount) {
  const moving = trace.length > 1 && amount < 1;
  const { gx, gz, matrix: [a, b, c] } = trace.at(moving ? -2 : -1);
  const pose = new Matrix4().set(...a, 0, ...b, 0, ...c, 0, 0, 0, 0, 1);
  if (!moving) return pose.setPosition(gx, 0.5, gz);
  const [dx, dz] = ROLL_DELTAS[trace.at(-1).move];
  return translate(gx + dx / 2, 0, gz + dz / 2).multiply(rotation(dz, 0, -dx, amount))
    .multiply(translate(-dx / 2, 0.5, -dz / 2)).multiply(pose);
}

function rollFrames(cube, pose) {
  return new Map(cube.faces.map(({ id, u, v, normal }) => {
    const n = new Vector3(...normal);
    const local = new Matrix4().makeBasis(new Vector3(...u), new Vector3(...v), n);
    return [id, pose.clone().multiply(local.setPosition(n.multiplyScalar(0.5)))];
  }));
}

function polygon(points) {
  const path = new Path2D();
  for (const { x, y } of points) path.lineTo(x, y);
  path.closePath();
  return path;
}

function grid(ctx, project, target, trace, unit, width, height) {
  const visited = new Set(trace.map(({ gx, gz }) => [gx, gz].join()));
  const x = Math.round(target.x), z = Math.round(target.z);
  const radius = Math.ceil(Math.max(width, height) / unit) + 2;
  const floor = (i, j) => project(new Vector3(i, 0, j));
  ctx.save();
  ctx.strokeStyle = '#d7c39f';
  ctx.lineWidth = 1;
  for (let i = x - radius; i <= x + radius; i++) {
    for (let j = z - radius; j <= z + radius; j++) {
      const tile = polygon([floor(i - 0.5, j - 0.5), floor(i + 0.5, j - 0.5),
        floor(i + 0.5, j + 0.5), floor(i - 0.5, j + 0.5)]);
      if (visited.has([i, j].join())) {
        ctx.fillStyle = i || j ? '#b5d8cb' : '#f1cf86';
        ctx.fill(tile);
      }
      ctx.stroke(tile);
    }
  }
  const center = floor(target.x, target.z);
  const shade = ctx.createRadialGradient(center.x, center.y, unit / 5, center.x, center.y, unit);
  shade.addColorStop(0, '#50321944');
  shade.addColorStop(1, '#50321900');
  ctx.fillStyle = shade;
  ctx.fillRect(0, 0, width, height);
  ctx.restore();
}

const corners = [[-0.5, 0.5], [0.5, 0.5], [0.5, -0.5], [-0.5, -0.5]];

// 3-3 两端接近合拢时，面心深度不能代表重叠处的前后关系。先用分离轴排除
// 投影不重叠的面，再沿空间分离轴比较两面的投影区间与视线的方向。
function occlusion(a, b, eye) {
  const offset = a.center.clone().sub(b.center);
  const edges = [...a.axes, ...b.axes];
  const cross = (x, y) => new Vector3().crossVectors(x, y);
  const separate = (axis) => {
    const span = edges.reduce((sum, edge) => sum + Math.abs(edge.dot(axis)), 0) / 2;
    return Math.abs(offset.dot(axis)) >= span - 1e-9;
  };
  if (edges.some((edge) => separate(cross(edge, eye)))) return 0;
  const axes = [a.normal, b.normal, ...a.axes.flatMap((u) => b.axes.map((v) => cross(u, v)))];
  const axis = axes.find((n) => Math.abs(n.dot(eye)) > 1e-9 && separate(n));
  return axis ? Math.sign(offset.dot(axis) * eye.dot(axis)) : 0;
}

export function orderedPanels(cube, frames, eye) {
  const panels = cube.faces.map((face, index) => {
    const frame = frames.get(face.id);
    const [u, v, normal, center] = [0, 1, 2, 3].map((i) => new Vector3().setFromMatrixColumn(frame, i));
    const points = corners.map(([x, y]) => new Vector3(x, y, 0).applyMatrix4(frame));
    return { face, index, points, normal, center, axes: [u, v], front: normal.dot(eye) > 0, behind: [] };
  });
  panels.sort((a, b) => a.center.dot(eye) - b.center.dot(eye));
  for (const [i, a] of panels.entries()) for (const b of panels.slice(i + 1)) {
    const order = occlusion(a, b, eye);
    if (order > 0) a.behind.push(b);
    if (order < 0) b.behind.push(a);
  }
  const seen = new Set(), sorted = [];
  function visit(panel) {
    if (seen.has(panel)) return;
    seen.add(panel);
    panel.behind.forEach(visit);
    sorted.push(panel);
  }
  panels.forEach(visit);
  return sorted;
}

function drawPanel(ctx, panel, project, selected, highlight) {
  const { face: { id, pattern }, index, front } = panel;
  const { fill, ink, line, side, thickness } = faceStyle(id, index, highlight);
  const points = panel.points.map(project);
  const [a, b, , d] = points;
  const path = polygon(points);
  panel.path = path;
  ctx.fillStyle = front ? fill : '#ecdfc8';
  ctx.fill(path);
  ctx.save();
  ctx.transform((b.x - a.x) / 100, (b.y - a.y) / 100, (d.x - a.x) / 100, (d.y - a.y) / 100, a.x, a.y);
  ctx.translate(50, 50);
  // 纸背不印图案，避免从内侧看到镜像。
  if (front) {
    ctx.save();
    ctx.rotate(pattern.rotation * Math.PI / 2);
    ctx.fillStyle = ink;
    if (pattern.value) {
      ctx.font = 'bold 70px sans-serif';
      ctx.fillText(pattern.value, 0, 25);
    } else ctx.fill(new Path2D(MARKS[pattern.type]));
    ctx.restore();
    ctx.beginPath();
    ctx.roundRect(-45, -45, 20, 20, 5);
    ctx.fillStyle = id === selected ? '#1a1a1a' : '#fffaf0eb';
    ctx.fill();
    ctx.font = 'bold 14px sans-serif';
    ctx.fillStyle = id === selected ? '#fff' : '#36291a';
    ctx.fillText(id, -35, -30);
  }
  ctx.restore();
  ctx.lineWidth = id === selected ? 2.8 : thickness * 0.65;
  ctx.strokeStyle = id === selected ? '#1a1a1a' : line;
  ctx.stroke(path);
  if (side) {
    const i = Object.keys(EDGE_PATHS).indexOf(side);
    const p = points[i], q = points[(i + 1) % 4];
    ctx.beginPath();
    ctx.moveTo(p.x, p.y);
    ctx.lineTo(q.x, q.y);
    ctx.strokeStyle = '#d54017';
    ctx.lineWidth = 5;
    ctx.stroke();
  }
}

export function drawUnfold(canvas, camera, { cube, amount, trace, highlight, selected }, progress) {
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
  ctx.lineCap = 'round';
  ctx.textAlign = 'center';

  const pose = trace && rollMatrix(trace, progress);
  const frames = trace ? rollFrames(cube, pose) : foldMatrices(cube, amount);
  camera.updateMatrixWorld();
  const eye = camera.position.clone().normalize();
  const panels = orderedPanels(cube, frames, eye);
  const axes = [0, 1].map((i) => new Vector3().setFromMatrixColumn(camera.matrixWorld, i));
  const target = pose && new Vector3().setFromMatrixPosition(pose).setY(0.35);
  const [horizontal, vertical] = axes.map((axis) => {
    if (trace) return { mid: target.dot(axis) };
    const coords = panels.flatMap(({ points }) => points.map((p) => p.dot(axis)));
    const lo = Math.min(...coords), hi = Math.max(...coords);
    return { mid: (hi + lo) / 2, span: hi - lo };
  });
  const unit = camera.zoom * (trace ? Math.min(width / 3.6, height / 3.3) :
    Math.min((width - 44) / horizontal.span, (height - 76) / vertical.span, height * 0.56));
  const project = (p) => ({
    x: width / 2 + (p.dot(axes[0]) - horizontal.mid) * unit,
    y: height / 2 - (p.dot(axes[1]) - vertical.mid) * unit,
  });
  if (trace) grid(ctx, project, target, trace, unit, width, height);
  for (const panel of panels) drawPanel(ctx, panel, project, selected, highlight);
  ctx.restore();
  return (x, y) => panels.findLast(({ path }) => ctx.isPointInPath(path, x, y))?.face.id;
}
