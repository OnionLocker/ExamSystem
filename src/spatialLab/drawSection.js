import { Vector3 } from 'three';
import { pointOnPlane } from './kernel/index.js';
import { cross, dot, subtract } from './kernel/plane.js';
import { previewFaces } from './kernel/solids.js';

function clipFace(points, { normal, offset }) {
  const result = [];
  points.forEach((p, i) => {
    const next = points[(i + 1) % points.length];
    const a = dot(normal, p) - offset, b = dot(normal, next) - offset;
    if (a <= 0) result.push(p);
    if (a * b < 0) result.push(p.map((x, k) => x + a / (a - b) * (next[k] - x)));
  });
  return result;
}

// 凸旋转体剖开后的外轮廓是保留的底圆和切口投影的凸包。
// 直接画整体轮廓和渐变，避免把三维预览的经线误画成截边。
function hull(points) {
  points.sort(([x, y], [a, b]) => x - a || y - b);
  function chain(ordered) {
    const result = [];
    for (const [x, y] of ordered) {
      while (result.length > 1) {
        const [a, b] = result.at(-2), [c, d] = result.at(-1);
        if ((c - a) * (y - b) > (d - b) * (x - a)) break;
        result.pop();
      }
      result.push([x, y]);
    }
    result.pop();
    return result;
  }
  return [...chain(points), ...chain(points.reverse())];
}

export function prepareSection(section, sliced) {
  const { solid, plane, basis, contours } = section;
  const curved = ['cone', 'frustum', 'cylinder'].includes(solid.type);
  const faces = previewFaces(solid);
  const profile = curved ? faces.slice(0, solid.type === 'cone' ? 1 : 2) : faces;
  const surfaces = profile.map((face) => ({
    normal: new Vector3().fromArray(cross(subtract(face[1], face[0]), subtract(face[2], face[0]))).normalize(),
    points: sliced ? clipFace(face, plane) : face,
  }));
  const contour = (contours[0] ?? []).map((p) => pointOnPlane(basis, p));
  const radius = Math.max(...faces.flat().map((p) => Math.hypot(...p)));
  const side = Math.max(radius * 0.94, ...(contours[0] ?? []).flat().map(Math.abs)) + 0.18;
  const sheet = [[-side, -side], [side, -side], [side, side], [-side, side]].map((p) => pointOnPlane(basis, p));
  const tips = solid.type === 'cone' ? [[0, solid.height / 2, 0]] : [];
  return {
    surfaces, contour, curved, radius, sheet, sliced, plane,
    tips: tips.filter((p) => !sliced || dot(p, plane.normal) <= plane.offset),
    corners: !section.metrics.curveCount,
  };
}

function pathOf(points) {
  const path = new Path2D();
  for (const [x, y] of points) path.lineTo(x, y);
  path.closePath();
  return path;
}

export function drawSection(canvas, camera, model) {
  const width = canvas.clientWidth, height = canvas.clientHeight;
  if (!width || !height) return;
  const ratio = Math.min(2, window.devicePixelRatio || 1);
  const ctx = canvas.getContext('2d');
  if (canvas.width !== Math.round(width * ratio)) canvas.width = Math.round(width * ratio);
  if (canvas.height !== Math.round(height * ratio)) canvas.height = Math.round(height * ratio);
  ctx.setTransform(ratio, 0, 0, ratio, 0, 0);
  ctx.clearRect(0, 0, width, height);
  ctx.lineJoin = 'round';

  const { surfaces, contour, curved, radius, sheet, sliced, plane, tips, corners } = model;
  camera.updateMatrixWorld();
  const eye = camera.position.clone().normalize();
  const axisX = new Vector3().setFromMatrixColumn(camera.matrixWorld, 0).toArray();
  const axisY = new Vector3().setFromMatrixColumn(camera.matrixWorld, 1).toArray();
  const extent = (axis) => Math.max(radius, ...sheet.map((p) => Math.abs(dot(p, axis))));
  const scale = camera.zoom * Math.min((width - 30) / (2 * extent(axisX)), (height - 28) / (2 * extent(axisY)));
  const project = (p) => [
    width / 2 + scale * dot(p, axisX), height / 2 - scale * dot(p, axisY),
  ];
  const paint = (points, fill, stroke, weight = 1.5, dash = []) => {
    if (points.length < 3) return;
    const path = pathOf(points);
    if (fill) {
      ctx.fillStyle = fill;
      ctx.fill(path);
    }
    ctx.setLineDash(dash);
    ctx.strokeStyle = stroke;
    ctx.lineWidth = weight;
    ctx.stroke(path);
  };

  const cut = contour.map(project);
  const shell = surfaces.map(({ points, normal }) => ({
    points: points.map(project), normal, visible: normal.dot(eye) > 1e-8,
  }));
  const ink = '#654128';
  if (curved) {
    const outline = hull([...shell.flatMap((f) => f.points), ...tips.map(project), ...cut]);
    if (outline.length) {
      const x = outline.map(([s]) => s);
      const light = ctx.createLinearGradient(Math.min(...x), 0, Math.max(...x), 0);
      light.addColorStop(0, '#d78d59');
      light.addColorStop(0.32, '#f8d298');
      light.addColorStop(1, '#bc7047');
      paint(outline, light, ink);
    }
  }
  for (const { points, normal, visible } of shell) {
    if (!visible) continue;
    const brightness = 0.5 + 0.5 * normal.dot(new Vector3(-0.5, 0.8, 0.3));
    const fill = `hsl(32 72% ${49 + 36 * brightness}%)`;
    paint(points, fill, ink);
  }
  if (!sliced) {
    for (const f of shell) if (!f.visible) paint(f.points, null, '#68442b80', 1.2, [4, 4]);
    paint(sheet.map(project), '#319b922d', '#277f76bb', 1.5, [6, 4]);
  }
  if (!cut.length) return;
  const facing = dot(eye.toArray(), plane.normal) >= 0;
  if (sliced && !facing) return;
  paint(cut, sliced ? '#94cabe' : '#72bfb2cb', '#fffcf0', 5);
  paint(cut, null, '#195e56', 2.8);
  if (corners) {
    for (const [x, y] of cut) {
      ctx.beginPath();
      ctx.arc(x, y, 4, 0, Math.PI * 2);
      ctx.fillStyle = '#195e56';
      ctx.fill();
      ctx.lineWidth = 1.2;
      ctx.strokeStyle = '#fff9e8';
      ctx.stroke();
    }
  }
}
