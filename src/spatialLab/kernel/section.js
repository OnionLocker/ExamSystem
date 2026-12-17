import { planeBasis, resolvePlane } from './plane.js';
import { polygonSection } from './polygonSection.js';
import { revolutionSection } from './revolutionSection.js';
import { solidGeometry } from './solids.js';

function examHint(type, result) {
  if (!result) return '截平面没有切出面积。向中心移动，或改变倾角再试。';
  if (!result.interior) return '截平面与外表面重合。稍向内移，才能把立体分成两部分。';
  if (result.detail === '正六边形') return '过正方体中心并垂直于体对角线，截平面恰好经过六条棱的中点。';
  if (result.classification === '椭圆弓形') return '底面把椭圆截短了。数一数轮廓上有几段来自底面的直线。';
  if (result.classification === '抛物线弓形') return '截平面平行于一条母线，弧线是抛物线，底面上的弦封住开口。';
  if (result.classification === '双曲线弓形') return '把锥面向两端延长，截平面会切到两支。这里只保留实体内的曲线。';
  if (result.classification === '圆形') return '截平面平行于底面。圆柱的截面半径不变，圆锥和圆台的截面半径随高度线性变化。';
  if (result.classification === '椭圆') return '斜切得到完整的椭圆。若底面切断弧线，轮廓就会出现直线段。';
  if (type === 'cone') return '截平面经过锥顶，两条腰是等长的母线，底边是底圆的一条弦。';
  if (type === 'frustum' && result.detail === '等腰梯形') return '上下底面的两条截弦互相平行，两腰是等长的母线。';
  if (type === 'cylinder' || type === 'frustum') return '截平面平行于轴线，上下两条截弦等长，另两边与轴线平行。';
  if (result.classification === '梯形') return '四条截边中，只有一组对边平行。正对截面看，能避开斜视造成的错觉。';
  if (type === 'cube' || type === 'cuboid') return '每个面最多贡献一条截边。六个面最多截出六边形，不可能截出七边形。';
  return '沿轮廓依次找出每条边所在的面。经过顶点时，相邻棱上的同一个交点只数一次。';
}

export function sectionModel({ solid, plane: input }) {
  const geometry = solidGeometry(solid);
  const plane = resolvePlane(input);
  const basis = planeBasis(plane);
  const result = geometry.faces
    ? polygonSection(geometry.faces, plane, basis)
    : revolutionSection(geometry, plane);
  const { points, classification = '空截面', detail = '', edgeCount = 0, curveCount = 0, area = 0 } = result ?? {};
  const bounds = points && [0, 1].map((i) => {
    const values = points.map((p) => p[i]);
    return [Math.min(...values), Math.max(...values)];
  });
  return {
    solid, plane, basis, contours: points ? [points] : [],
    classification, detail, classicExamValid: result?.interior ?? false,
    hint: examHint(solid.type, result),
    metrics: {
      vertexCount: curveCount ? 2 * edgeCount : edgeCount, edgeCount, curveCount, area,
      bounds: bounds ?? null,
    },
  };
}
