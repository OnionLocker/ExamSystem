import { ROLL_DELTAS } from './unfold.js';
import { dot } from './plane.js';
import { examCamera, EXAM_FILL, EXAM_YAW } from './examCamera.js';

// 图案共用 100 × 100 纸面，原点在格心，+y 向下。Canvas 与 SVG 共用同一套路径。
export const FACE_COLORS = ['#95d2bf', '#efae91', '#f4cc78', '#aac6e3', '#c1b2d9', '#c1d392'];
export const MARKS = {
  arrow: 'M0 -35L29 -4H10V32H-10V-4H-29Z',
  diagonal: 'M-50 44L44 -50H50V-44L-44 50H-50Z',
  'half-black': 'M-50 -50H50V0H-50Z',
  'corner-triangle': 'M-50 -50H20L-50 20Z',
  'L-mark': 'M-28 -30H-12V14H28V30H-28Z',
  dot: 'M-14 0a14 14 0 1 0 28 0a14 14 0 1 0 -28 0',
};
export const EDGE_PATHS = {
  top: 'M-50 -50H50', right: 'M50 -50V50', bottom: 'M50 50H-50', left: 'M-50 50V-50',
};

export function faceStyle(id, index, highlight) {
  const edge = highlight?.edge;
  const side = edge?.a === id ? edge.edgeA : edge?.b === id ? edge.edgeB : null;
  const active = side || highlight?.pair?.includes(id);
  const muted = (edge || highlight?.pair) && !active;
  return {
    fill: muted ? '#eee4d1' : FACE_COLORS[index], ink: muted ? '#9d8e75' : '#242c2c',
    line: active ? '#a43d28' : '#42382a', side, thickness: active ? 4 : 2.2,
  };
}

const number = (n) => +n.toFixed(6);
const margin = 12;
function svg(mode, width, height, content) {
  if (!['exam', 'color'].includes(mode)) throw new Error('未知绘图模式');
  const w = Math.ceil(width + 2 * margin), h = Math.ceil(height + 2 * margin);
  const bg = mode === 'exam' ? `<rect x="-${margin}" y="-${margin}" width="100%" height="100%" fill="#fff"/>` : '';
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}" viewBox="-${margin} -${margin} ${w} ${h}">` +
    bg + '<g stroke-linejoin="round" stroke-linecap="round" font-family="sans-serif" font-weight="bold" text-anchor="middle">' +
    content.join('') + '</g></svg>';
}

function panel({ pattern, id }, index, matrix, mode, highlight, cubeSide) {
  const { fill, ink, line, side, thickness } = mode === 'exam'
    ? { fill: EXAM_FILL[cubeSide] ?? '#fff', ink: '#000', line: '#000', thickness: 2.8 }
    : faceStyle(id, index, highlight);
  const square = 'M-50 -50H50V50H-50Z';
  const mark = MARKS[pattern.type];
  if (!Object.hasOwn(MARKS, pattern.type) && !/^[a-zA-Z0-9]$/.test(pattern.value)) throw new Error('图案无效');
  const content = mark ? `<path d="${mark}"/>` : `<text y="25" font-size="70">${pattern.value}</text>`;
  return `<g transform="matrix(${matrix.map(number).join(' ')})">` +
    `<path d="${square}" fill="${fill}"/><g fill="${ink}" transform="rotate(${90 * pattern.rotation})">${content}</g>` +
    (cubeSide && mode === 'exam' ? '' : `<path d="${square}" stroke="${line}" stroke-width="${thickness}" fill="none"/>`) +
    (side ? `<path d="${EDGE_PATHS[side]}" stroke="#d54017" stroke-width="8"/>` : '') + '</g>';
}

// 图案和交互热区共用格子原点、尺寸与留白，窄屏等比缩放时仍逐面重合。
export function netLayout(faces) {
  const xs = faces.map((f) => f.x), ys = faces.map((f) => f.y);
  const left = Math.min(...xs), top = Math.min(...ys);
  const size = 100;
  return {
    margin, size, width: (Math.max(...xs) - left + 1) * size, height: (Math.max(...ys) - top + 1) * size,
    cells: faces.map(({ id, x, y }) => ({ id, x: (x - left) * size, y: (y - top) * size })),
  };
}

export function renderNetSvg({ faces }, mode = 'color', highlight) {
  const { width, height, cells, size } = netLayout(faces);
  const panels = cells.map(({ x, y }, i) => panel(faces[i], i,
    [1, 0, 0, 1, x + size / 2, y + size / 2], mode, highlight));
  return svg(mode, width, height, panels);
}

// cubeView 约定可见面为顶、前、右。相机从右前方看，图案的两列仍为 u 与 −v 的投影。
const iso = ([x, y, z]) => [(x - z) / Math.SQRT2, (x + z - 2 * y) / Math.sqrt(6)];
export function renderCubeSvg({ faces }, mode = 'color', highlight) {
  const { eye, project } = mode === 'exam' ? examCamera({ yaw: -EXAM_YAW }) : { eye: [1, 1, 1], project: iso };
  // 投影包围盒的宽高分别为三条单位边在该方向上长度之和。
  const axes = [[1, 0, 0], [0, 1, 0], [0, 0, 1]].map(project);
  const [w, h] = [0, 1].map((k) => 100 * axes.reduce((s, axis) => s + Math.abs(axis[k]), 0));
  const panels = [];
  faces.forEach((face, i) => {
    if (dot(face.normal, eye) <= 0) return;
    const [cx, cy] = project(face.normal);
    const matrix = [...project(face.u), ...project(face.v).map((n) => -n), w / 2 + cx * 50, h / 2 + cy * 50];
    const side = 'xyz'[face.normal.findIndex(Boolean)];
    panels.push(panel(face, i, matrix, mode, highlight, side));
  });
  if (mode === 'exam') {
    // 在纸面上统一描九条可见棱，避免面内仿射变换把顶面的线宽压细。
    const corner = (x, y, z) => {
      const [a, b] = project([x, y, z]);
      return `${number(w / 2 + 50 * a)} ${number(h / 2 + 50 * b)}`;
    };
    const center = corner(1, 1, 1);
    const rim = [corner(-1, 1, 1), corner(-1, 1, -1), corner(1, 1, -1),
      corner(1, -1, -1), corner(1, -1, 1), corner(-1, -1, 1)];
    const lines = 'M' + rim.join('L') + 'Z' + [0, 2, 4].map((i) => `M${center}L${rim[i]}`).join('');
    panels.push(`<path d="${lines}" fill="none" stroke="#000" stroke-width="3.2"/>`);
  }
  return svg(mode, w, h, panels);
}

export function renderRollSvg(trace, mode = 'color') {
  if (!trace?.length) throw new Error('需要翻滚轨迹');
  const visited = new Map(), arrows = new Set();
  let left = 0, top = 0, right = 0, bottom = 0;
  for (const [step, { gx, gz, move }] of trace.entries()) {
    left = Math.min(gx, left);
    top = Math.min(gz, top);
    right = Math.max(gx, right);
    bottom = Math.max(gz, bottom);
    const key = [gx, gz].join();
    if (!visited.has(key)) visited.set(key, { gx, gz, steps: [] });
    visited.get(key).steps.push(step);
    if (step) {
      const [dx, dz] = ROLL_DELTAS[move];
      const angle = dx === 1 ? 0 : dx === -1 ? 180 : dz === 1 ? 90 : -90;
      arrows.add(`<path transform="translate(${gx * 100 + 50 - dx * 50} ${gz * 100 + 50 - dz * 50}) rotate(${angle})" d="M-13 9H2V4L15 13 2 22V17H-13Z"/>`);
    }
  }
  const color = mode === 'color', ink = color ? '#244d46' : '#000';
  const paths = [];
  for (const { gx, gz, steps } of visited.values()) {
    const end = steps.at(-1) === trace.length - 1;
    const fill = color ? end ? '#95d2bf' : steps[0] === 0 ? '#f4cc78' : '#f9edd3' : '#fff';
    const label = steps.length > 3 ? steps[0] + '…' + steps.at(-1) : steps.join('·');
    const size = Math.min(32, 120 / label.length);
    paths.push(`<g transform="translate(${gx * 100 + 50} ${gz * 100 + 50})">` +
      `<path d="M-50 -50H50V50H-50Z" fill="${fill}" stroke="${ink}" stroke-width="2"/>` +
      `<text y="${size * 0.34}" font-size="${size}" fill="${ink}">${label}</text></g>`);
  }
  return svg(mode, (right - left + 1) * 100, (bottom - top + 1) * 100,
    [`<g transform="translate(${-left * 100} ${-top * 100})" fill="${ink}">`, ...paths, ...arrows, '</g>']);
}

export function renderUnfoldSvg(model, mode = 'color') {
  const images = { net: renderNetSvg(model, mode), cube: renderCubeSvg(model, mode) };
  if (model.rollTrace) images.roll = renderRollSvg(model.rollTrace, mode);
  return images;
}
