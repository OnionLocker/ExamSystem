import { dot, subtract } from './plane.js';

const length = ([x, y]) => Math.hypot(x, y);
const determinant = ([x, y], [a, b]) => x * b - y * a;
const near = (a, b) => Math.abs(a - b) <= 1e-8 * Math.max(a, b);

function describe(points) {
  const edges = points.map((p, i) => subtract(points[(i + 1) % points.length], p));
  const sides = edges.map(length);
  const equal = sides.every((s) => near(s, sides[0]));
  const parallel = (i, j) => Math.abs(determinant(edges[i], edges[j])) <= 1e-8 * sides[i] * sides[j];
  switch (points.length) {
    case 3: {
      const isosceles = sides.some((s, i) => near(s, sides[(i + 1) % 3]));
      return { classification: isosceles ? '等腰三角形' : '三角形', detail: equal ? '等边三角形' : '' };
    }
    case 4: {
      const a = parallel(0, 2), b = parallel(1, 3);
      if (a && b) {
        const right = Math.abs(edges[0][0] * edges[1][0] + edges[0][1] * edges[1][1]) <= 1e-8 * sides[0] * sides[1];
        if (right) return { classification: '矩形', detail: equal ? '正方形' : '' };
        return { classification: '平行四边形', detail: equal ? '菱形' : '' };
      }
      if (a || b) {
        const isosceles = a ? near(sides[1], sides[3]) : near(sides[0], sides[2]);
        return { classification: '梯形', detail: isosceles ? '等腰梯形' : '' };
      }
      return { classification: '四边形' };
    }
    case 5: return { classification: '五边形' };
    case 6: {
      const regular = equal && edges.every((e, i) =>
        near(determinant(e, edges[(i + 1) % 6]), sides[i] ** 2 * Math.sqrt(3) / 2));
      return { classification: '六边形', detail: regular ? '正六边形' : '' };
    }
    default: throw new Error('截面边数超过实体面数');
  }
}

export function polygonSection(faces, { normal, offset }, { u, v }) {
  const eps = Math.max(...faces.flat(2).map(Math.abs)) * 1e-10;
  const points = [];
  const add = (p) => {
    const next = [dot(p, u), dot(p, v)];
    if (!points.some((q) => length(subtract(q, next)) <= eps)) points.push(next);
  };
  let above = false, below = false;
  for (const face of faces) {
    const dist = face.map((p) => dot(p, normal) - offset);
    face.forEach((p, i) => {
      const j = (i + 1) % face.length, a = dist[i], b = dist[j];
      if (Math.abs(a) <= eps) return add(p);
      if (a > 0) above = true;
      else below = true;
      if (Math.abs(b) > eps && a * b < 0) {
        const t = a / (a - b);
        add(p.map((x, k) => x + t * (face[j][k] - x)));
      }
    });
  }
  if (points.length < 3) return null;
  const center = [0, 1].map((k) => points.reduce((sum, p) => sum + p[k], 0) / points.length);
  const angle = ([x, y]) => Math.atan2(y - center[1], x - center[0]);
  points.sort((a, b) => angle(a) - angle(b));
  const area = points.slice(2).reduce((sum, p, i) =>
    sum + determinant(subtract(points[i + 1], points[0]), subtract(p, points[0])) / 2, 0);
  if (area <= eps * eps) return null;
  return { points, area, ...describe(points), edgeCount: points.length, interior: above && below };
}
