import { cross, dot, resolvePlane } from './plane.js';

// 同一世界轴的两侧用同一灰阶。转到背后时仍能凭明暗辨别三个方向。
export const EXAM_FILL = { x: '#cccccc', y: '#ffffff', z: '#e8e8e8' };
export const EXAM_YAW = -36;

// 正交投影让所有深度的单位格等大。沿用截面模块的右手系，SVG 纵轴向下。
export function examCamera({ yaw = EXAM_YAW, pitch = 26 } = {}) {
  if (!Number.isFinite(yaw) || !Number.isFinite(pitch) || Math.abs(pitch) > 90) {
    throw new RangeError('yaw 须为有限角度，pitch 须在 -90 至 90 度之间');
  }
  const { normal: eye } = resolvePlane({ yaw: yaw % 360, pitch });
  // 单独取水平右向，正俯视、正仰视时仍保留 yaw，避免绕极点突然翻转。
  const { normal: right } = resolvePlane({ yaw: yaw % 360 + 90 });
  const down = cross(right, eye);
  return {
    eye,
    project: (p) => [dot(p, right), dot(p, down)],
  };
}
