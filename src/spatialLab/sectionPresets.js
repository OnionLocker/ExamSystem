export const SOLIDS = [
  ['cube', '正方体', { size: 2 }],
  ['cuboid', '长方体', { size: [2.6, 1.6, 1.8] }],
  ['triangularPrism', '正三棱柱', { size: 2, height: 2 }],
  ['tetrahedron', '正四面体', { size: 2.4 }],
  ['squarePyramid', '正四棱锥', { size: 2, height: 2 }],
  ['cylinder', '圆柱', { radius: 1, height: 2.6 }],
  ['cone', '圆锥', { radius: 1, height: 2 }],
  ['frustum', '圆台', { radiusBottom: 1, radiusTop: 0.55, height: 2 }],
].map(([type, name, dimensions]) => ({ name, solid: { type, ...dimensions } }));

// 用法向保留过棱、平行母线等临界角的精度。显示时才舍入角度。
function preset(type, name, [x, y, z], offset = 0) {
  const yaw = Math.atan2(x, z) * 180 / Math.PI;
  const tilt = Math.atan2(Math.hypot(x, z), y) * 180 / Math.PI;
  const item = SOLIDS.find((entry) => entry.solid.type === type);
  return { solid: item.solid, label: item.name + ' · ' + name, yaw, tilt, offset };
}

export const SECTION_PRESETS = [
  preset('cube', '正六边形', [1, 1, 1]),
  preset('cube', '梯形', [1, 2, 2], 0.4),
  preset('cube', '五边形', [1, 1, 2], 0.55),
  preset('cube', '切角三角形', [1, 2, 3], 1.3),
  preset('cuboid', '斜切矩形', [0, 1, 1]),
  preset('triangularPrism', '五边形', [1, 1, 1]),
  preset('tetrahedron', '等边三角形', [0, 1, 0], -0.35),
  preset('squarePyramid', '过顶点三角形', [0, 0, 1]),
  preset('cylinder', '斜切椭圆', [0, 1, 1]),
  preset('cylinder', '椭圆弓形', [0, 1, 1], 0.65),
  preset('cone', '椭圆', [0, 3, 2]),
  preset('cone', '抛物线弓形', [0, 1, 2]),
  preset('cone', '双曲线弓形', [0, 0, 1], 0.35),
  preset('cone', '过锥顶三角形', [0, 0, 1]),
  preset('frustum', '纵切等腰梯形', [0, 0, 1]),
];
