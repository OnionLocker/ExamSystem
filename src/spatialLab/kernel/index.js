import { validateModel } from './model.js';

export { validateModel } from './model.js';
export { renderSvg } from './svg.js';
export { sectionModel } from './section.js';
export { renderSectionSvg } from './sectionSvg.js';
export { planeFromPoints, pointOnPlane } from './plane.js';
export { CUBE_ROTATIONS, applyRotation, quarterTurn, normalizePiece, uniqueOrientations } from './rotations.js';
export { validatePlacement, solveAssembly, assembleModel } from './assembly.js';
export { assemblyBlocks, assemblyViews, renderAssemblySvg } from './assemblySvg.js';
export { STANDARD_NETS, PATTERN_TYPES, validateNet, classifyNet, foldNet, oppositePairs, sharedEdges } from './nets.js';
export { cubeView, matchCubeView, rollCube, unfoldModel } from './unfold.js';
export { renderUnfoldSvg, renderNetSvg, renderCubeSvg, renderRollSvg } from './unfoldSvg.js';

// 右手系，Y 向上，X 向右，Z 朝前。eye 指向观察者，视线沿 -eye。
// right × up = eye。左视图右边是物体前方，俯视图上边是物体后方。
export const VIEWS = {
  front: { name: '正视', eye: [0, 0, 1], right: [1, 0, 0], up: [0, 1, 0] },
  left: { name: '左视', eye: [-1, 0, 0], right: [0, 0, 1], up: [0, 1, 0] },
  top: { name: '俯视', eye: [0, 1, 0], right: [1, 0, 0], up: [0, 0, -1] },
};

export function axisLabel(vector) {
  const i = vector.findIndex(Boolean);
  return (vector[i] > 0 ? '+' : '−') + 'XYZ'[i];
}

const dot = ({ x, y, z }, [dx, dy, dz]) => x * dx + y * dy + z * dz;

// 每条网格边只处理一次。遮挡只取最近面，等深共面处不产生台阶线。
function visibleEdges(cells, width, height) {
  const edges = [];
  function compare(a, b, x1, y1, x2, y2) {
    if (!a && !b) return;
    let kind;
    if (!a || !b) kind = 'outline';
    else if (a.depth !== b.depth) kind = 'step';
    else if (a.partId !== b.partId) kind = 'part';
    else return;
    edges.push({ kind, x1, y1, x2, y2 });
  }
  for (let y = 0; y <= height; y++) {
    for (let x = 0; x <= width; x++) {
      const here = cells[y]?.[x];
      if (x < width) compare(here, cells[y - 1]?.[x], x, y, x + 1, y);
      if (y < height) compare(here, cells[y][x - 1], x, y, x, y + 1);
    }
  }
  return edges;
}

function project(blocks, view) {
  const { eye, right, up } = VIEWS[view];
  if (!blocks.length) return { view, width: 0, height: 0, cells: [], edges: [] };

  let minU = Infinity, minV = Infinity, maxU = -Infinity, maxV = -Infinity, nearest = -Infinity;
  for (const block of blocks) {
    const u = dot(block, right), v = dot(block, up);
    minU = Math.min(minU, u);
    maxU = Math.max(maxU, u);
    minV = Math.min(minV, v);
    maxV = Math.max(maxV, v);
    nearest = Math.max(nearest, dot(block, eye));
  }

  const width = maxU - minU + 1, height = maxV - minV + 1;
  const cells = Array.from({ length: height }, () => Array(width).fill(null));
  for (const block of blocks) {
    const col = dot(block, right) - minU;
    const row = maxV - dot(block, up);
    const depth = nearest - dot(block, eye);
    if (cells[row][col] && cells[row][col].depth <= depth) continue;
    const { x, y, z, partId, color } = block;
    cells[row][col] = { x, y, z, depth, partId, color };
  }
  return { view, width, height, cells, edges: visibleEdges(cells, width, height) };
}

export function projectModel(model, options) {
  const { blocks } = validateModel(model, options);
  return Object.fromEntries(Object.keys(VIEWS).map((view) => [view, project(blocks, view)]));
}
