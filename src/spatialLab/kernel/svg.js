// CLI 与页面共享同一份 SVG。线稿只画几何边，忽略同平面的拼缝、分色和遮挡线。
export function renderSvg({ width, height, cells, edges }, mode = 'color', frame = 0) {
  if (!['color', 'exam'].includes(mode)) throw new Error('未知绘图模式');
  const color = mode === 'color';
  const cols = Math.max(1, width, frame), rows = Math.max(1, height, frame);
  const w = cols + 0.4, h = rows + 0.4;
  const x0 = (width - cols) / 2 - 0.2, y0 = (height - rows) / 2 - 0.2;
  const svg = [
    `<svg xmlns="http://www.w3.org/2000/svg" viewBox="${x0} ${y0} ${w} ${h}" width="${cols * 40 + 16}" height="${rows * 40 + 16}">`,
  ];
  if (color) {
    // 同色共面方块用浅色拼缝标出单元格，便于数块。
    svg.push('<g stroke="#443523" stroke-opacity=".28" stroke-width=".02">');
    cells.forEach((row, y) => row.forEach((cell, x) => {
      if (cell) svg.push(`<rect x="${x}" y="${y}" width="1" height="1" fill="${cell.color}"/>`);
    }));
    svg.push('</g>');
  } else {
    svg.push(`<rect x="${x0}" y="${y0}" width="${w}" height="${h}" fill="#fff"/>`);
  }

  const strokes = color ? { part: 0.032, step: 0.055, outline: 0.065 } : { step: 0.05, outline: 0.065 };
  for (const [kind, weight] of Object.entries(strokes)) {
    const path = edges.filter((e) => e.kind === kind)
      .map(({ x1, y1, x2, y2 }) => `M${x1} ${y1}L${x2} ${y2}`).join('');
    if (path) svg.push(`<path data-kind="${kind}" d="${path}" fill="none" stroke="${color ? '#40372a' : '#000'}" stroke-width="${weight}" stroke-linecap="square"/>`);
  }
  return svg.join('') + '</svg>';
}
