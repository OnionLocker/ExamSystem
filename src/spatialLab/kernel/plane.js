export const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
export const subtract = (a, b) => a.map((x, i) => x - b[i]);
export const cross = ([x, y, z], [a, b, c]) => [y * c - z * b, z * a - x * c, x * b - y * a];
const isVector = (v) => Array.isArray(v) && v.length === 3 && v.every(Number.isFinite);

function unit(v) {
  if (!isVector(v)) throw new Error('需要三维法向量');
  const length = Math.hypot(...v);
  if (!length || !Number.isFinite(length)) throw new Error('法向量长度无效');
  return v.map((x) => x / length);
}

export function planeFromPoints(a, b, c) {
  if (![a, b, c].every(isVector)) throw new Error('需要三个三维点');
  const direction = cross(unit(subtract(b, a)), unit(subtract(c, a)));
  if (Math.hypot(...direction) < 1e-12) throw new Error('三个点不能共线');
  const normal = unit(direction);
  return { normal, offset: dot(normal, a) };
}

// 单位法向 n，平面方程 n·P = offset。yaw 从 +Z 转向 +X，pitch 从水平抬向 +Y。
export function resolvePlane(plane) {
  if (!plane || typeof plane !== 'object') throw new Error('需要截平面');
  const angles = 'yaw' in plane || 'pitch' in plane;
  if (Number(angles) + Number('normal' in plane) + Number('points' in plane) !== 1) {
    throw new Error('请选择一种截平面定义');
  }
  if ('points' in plane) {
    if ('offset' in plane || !Array.isArray(plane.points) || plane.points.length !== 3) {
      throw new Error('三点定面只需三个点');
    }
    return planeFromPoints(...plane.points);
  }
  const { yaw = 0, pitch = 0, offset = 0 } = plane;
  if (![yaw, pitch, offset].every(Number.isFinite)) throw new Error('角度和偏移量必须为有限数');
  if (!angles) return { normal: unit(plane.normal), offset };
  const a = yaw * (Math.PI / 180), b = pitch * (Math.PI / 180);
  const normal = [Math.sin(a) * Math.cos(b), Math.sin(b), Math.cos(a) * Math.cos(b)];
  return { normal: unit(normal.map((x) => Math.abs(x) < 1e-15 ? 0 : x)), offset };
}

export function planeBasis({ normal, offset }) {
  const [x, , z] = normal, q = Math.hypot(x, z);
  const u = q ? [z / q, 0, -x / q] : [1, 0, 0];
  return { origin: normal.map((c) => c * offset), u, v: cross(normal, u) };
}

export function pointOnPlane({ origin, u, v }, [s, t]) {
  return origin.map((x, i) => x + u[i] * s + v[i] * t);
}
