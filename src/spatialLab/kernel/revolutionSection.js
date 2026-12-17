// 平面局部坐标 (s,t)，s 沿水平的 u，t 沿 v。令 q 为法向的水平分量长度，
// b 为竖直分量。高度 y = bd + qt，沿水平法向的距离 w = qd - bt。
// 每行的截弦满足 s² ≤ (r(y) - w)(r(y) + w)。两个因子都是一次式，
// 必须同时非负。先求精确区间再采样，避免漏掉很薄的弓形或画出锥的另一支。
export function revolutionSection({ height, top, bottom }, { normal, offset: d }) {
  const q = Math.hypot(normal[0], normal[2]), b = normal[1];
  const k = (top - bottom) / height, mid = (top + bottom) / 2;
  const eps = 1e-11 * Math.max(height, top, bottom);
  const half = height / 2;
  if (!q && Math.abs(d) > half + eps) return null;
  const capLow = q ? (-half - b * d) / q : -Infinity;
  const capHigh = q ? (half - b * d) / q : Infinity;
  let low = capLow, high = capHigh;
  const r = mid + k * b * d;
  const factors = [[r - q * d, k * q + b], [r + q * d, k * q - b]];
  for (const [c, m] of factors) {
    if (Math.abs(m) < 1e-14) {
      if (c <= eps) return null;
    } else if (m > 0) low = Math.max(low, -c / m);
    else high = Math.min(high, -c / m);
  }
  if (high - low <= eps) return null;

  const [[c1, m1], [c2, m2]] = factors;
  const width = (t) => Math.sqrt(Math.max(0, (c1 + m1 * t) * (c2 + m2 * t)));
  const capWidth = (t) => factors.some(([c, m]) => c + m * t <= eps) ? 0 : width(t);
  const lower = low === capLow ? capWidth(low) : 0;
  const upper = high === capHigh ? capWidth(high) : 0;
  const caps = Number(lower > 0) + Number(upper > 0);

  // 过圆锥顶点（圆台延长后的虚顶点），或与圆柱轴平行时，两侧均为直线。
  if (Math.abs(b * mid + k * d) <= eps) {
    if (!caps) return null;
    const points = [
      ...(lower ? [[-lower, low], [lower, low]] : [[0, low]]),
      ...(upper ? [[upper, high], [-upper, high]] : [[0, high]]),
    ];
    const classification = caps === 1 ? '等腰三角形' : top === bottom ? '矩形' : '梯形';
    return {
      points, classification, detail: classification === '梯形' ? '等腰梯形' : '',
      area: (lower + upper) * (high - low), edgeCount: points.length, interior: true,
    };
  }

  const center = (high + low) / 2, span = (high - low) / 2;
  const a = m1 * m2;
  let classification;
  if (!caps) classification = q ? '椭圆' : '圆形';
  else if (Math.min(Math.abs(m1), Math.abs(m2)) < 1e-14) classification = '抛物线弓形';
  else classification = a < 0 ? '椭圆弓形' : '双曲线弓形';

  // 半周余弦取样在两个端点加密。未截断的椭圆用解析面积，弓形对弦长
  // 作 Simpson 积分，dt/dθ = span·sinθ。上下底的直线段由镜像端点闭合。
  const steps = 512;
  const right = [[lower, low]];
  let integral = 0;
  const radius = width(center);
  for (let i = 1; i < steps; i++) {
    const angle = Math.PI * i / steps;
    const t = center - span * Math.cos(angle);
    const s = caps ? width(t) : radius * Math.sin(angle);
    right.push([s, t]);
    integral += (i % 2 ? 4 : 2) * s * Math.sin(angle);
  }
  right.push([upper, high]);
  // 单底截断时椭圆的最宽弦可能不在取样线上，显式保留精确极值。
  if (caps && a < 0) {
    const t = -(r * k * q + q * d * b) / a;
    if (t > low && t < high && !right.some((p) => Math.abs(p[1] - t) < eps)) {
      right.splice(right.findIndex((p) => p[1] > t), 0, [width(t), t]);
    }
  }
  const left = right.filter(([s]) => s > 0).reverse().map(([s, t]) => [-s, t]);
  return {
    points: [...right, ...left], classification,
    area: caps ? 2 * span * integral * Math.PI / (3 * steps) : Math.PI * radius * span,
    edgeCount: caps, curveCount: caps === 2 ? 2 : 1,
    interior: q > 0 || Math.abs(d) < half - eps,
  };
}
