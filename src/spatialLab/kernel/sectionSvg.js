// 使用固定画框，等比缩放后再翻转 SVG 的纵轴。线稿没有填色、顶点或辅助线。
export function renderSectionSvg({ contours, metrics }, mode = 'color') {
  if (!['color', 'exam'].includes(mode)) throw new Error('未知绘图模式');
  const color = mode === 'color';
  const svg = ['<svg xmlns="http://www.w3.org/2000/svg" width="320" height="260" viewBox="0 0 320 260">'];
  if (!color) svg.push('<rect width="320" height="260" fill="#fff"/>');
  if (contours.length) {
    const [[left, right], [bottom, top]] = metrics.bounds;
    const scale = Math.min(276 / (right - left), 216 / (top - bottom));
    const coord = (n) => +n.toFixed(3);
    const points = contours[0].map(([s, t]) => [
      coord(160 + (s - (left + right) / 2) * scale),
      coord(130 - (t - (top + bottom) / 2) * scale),
    ]);
    const shape = metrics.curveCount && !metrics.edgeCount
      ? `ellipse cx="160" cy="130" rx="${coord((right - left) * scale / 2)}" ry="${coord((top - bottom) * scale / 2)}"`
      : `path d="M${points.join('L')}Z"`;
    svg.push(`<${shape} fill="${color ? '#94cabe' : 'none'}" stroke="${color ? '#195e56' : '#000'}" stroke-width="3" stroke-linejoin="round"/>`);
    if (color && !metrics.curveCount) {
      for (const [x, y] of points) svg.push(`<circle cx="${x}" cy="${y}" r="4.5" fill="#195e56"/>`);
    }
  }
  return svg.join('') + '</svg>';
}
