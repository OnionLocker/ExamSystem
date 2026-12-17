import { dot } from './plane.js';
import { CUBE_ROTATIONS, quarterTurn } from './rotations.js';
import { classifyNet, foldNet, oppositePairs, sharedEdges, SIDES, STANDARD_NETS } from './nets.js';

const visible = ['top', 'front', 'right'];
const sides = Object.entries(SIDES);

function orientedFaces({ faces }, rotationIndex) {
  const matrix = CUBE_ROTATIONS[rotationIndex];
  if (!Number.isInteger(rotationIndex) || !matrix) throw new RangeError('无效的立方体姿态');
  const rotate = (vector) => matrix.map((row) => dot(row, vector));
  const result = {};
  for (const { id, normal, v, pattern } of faces) {
    const n = rotate(normal), up = rotate(v);
    const [name, frame] = sides.find(([, side]) => dot(n, side.normal) === 1);
    // 从该面外侧正看，顺时针四个朝向依次为 v、u、−v、−u。
    const x = dot(up, frame.u), y = dot(up, frame.v);
    const turns = y === 1 ? 0 : x === 1 ? 1 : y === -1 ? 2 : 3;
    result[name] = { face: id, patternId: pattern.id, rotation: (turns + pattern.rotation) % 4 };
  }
  return result;
}

export function cubeView(cube, rotationIndex = 0) {
  const { top, front, right } = orientedFaces(cube, rotationIndex);
  return { top, front, right };
}

export function matchCubeView(cube, candidate) {
  const reject = (reason) => ({ match: false, reason });
  const slots = visible.map((side) => candidate?.[side]);
  const options = slots.map((slot) => cube.faces.filter(({ id, pattern }) =>
    slot && (slot.face !== undefined || slot.patternId !== undefined) &&
    (slot.face === undefined || slot.face === id) &&
    (slot.patternId === undefined || slot.patternId === pattern.id)));
  if (options.some((group) => !group.length)) return reject('MISMATCHED_ADJACENCY');

  let aligned = false;
  for (const i of CUBE_ROTATIONS.keys()) {
    const view = cubeView(cube, i);
    if (!visible.every((side, j) => options[j].some((f) => f.id === view[side].face))) continue;
    aligned = true;
    if (visible.every((side, j) => slots[j].rotation === view[side].rotation)) {
      return { match: true, reason: null, rotationIndex: i };
    }
  }
  if (aligned) return reject('WRONG_FACE_ORIENTATION');

  // 同一图案可以出现多次。只有三个互邻面确实存在、但没有合法的排列时才判镜像。
  let distinct = false;
  for (const a of options[0]) for (const b of options[1]) for (const c of options[2]) {
    if (a === b || b === c || a === c) continue;
    distinct = true;
    if (!dot(a.normal, b.normal) && !dot(b.normal, c.normal) && !dot(c.normal, a.normal)) {
      return reject('INSIDE_OUT_OR_MIRROR');
    }
  }
  return reject(distinct ? 'OPPOSITE_FACES_ADJACENT' : 'MISMATCHED_ADJACENCY');
}

// 沿世界轴滚动，转轴为 +Y × 行进方向。
export const ROLL_DELTAS = { up: [0, -1], down: [0, 1], left: [-1, 0], right: [1, 0] };

// 已知六个方位时可直接从骰子的局部朝向开始，或传回上一步的 faces。
function fromSides(initial) {
  const ids = new Set();
  const faces = sides.map(([name, frame]) => {
    const { face, patternId = face, rotation } = initial?.[name] ?? {};
    if (typeof face !== 'string' || !face.trim() || ids.has(face) ||
        typeof patternId !== 'string' || !patternId.trim() ||
        !Number.isInteger(rotation) || rotation < 0 || rotation > 3) {
      throw new Error('翻滚初态须给出六个不同面和各自的旋转');
    }
    ids.add(face);
    return { ...frame, id: face, pattern: { id: patternId, rotation } };
  });
  return { faces };
}

export function rollCube(cube, moves, rotationIndex = 0) {
  if (!Array.isArray(moves)) throw new TypeError('rollMoves 必须是数组');
  const initial = Array.isArray(cube?.faces) ? cube : fromSides(cube);
  let gx = 0, gz = 0;
  function state(move) {
    const faces = orientedFaces(initial, rotationIndex);
    return {
      move, gx, gz, rotationIndex, matrix: CUBE_ROTATIONS[rotationIndex], faces,
      top: faces.top.face, bottom: faces.bottom.face, front: faces.front.face,
    };
  }
  const trace = [state(null)];
  for (const move of moves) {
    if (typeof move !== 'string' || !Object.hasOwn(ROLL_DELTAS, move)) throw new Error('无效翻滚方向');
    const [dx, dz] = ROLL_DELTAS[move];
    gx += dx;
    gz += dz;
    const turns = dz - dx > 0 ? 1 : 3;
    for (let i = 0; i < turns; i++) rotationIndex = quarterTurn(rotationIndex, dx ? 'Z' : 'X');
    trace.push(state(move));
  }
  return trace;
}

export function unfoldModel({ mode = 'fold', netId, cells, patterns, candidateView, rollMoves }) {
  if (!['fold', 'match', 'roll', 'render', 'classify'].includes(mode)) throw new Error('未知展开模式');
  if ((netId === undefined) === (cells === undefined)) throw new Error('请指定 netId 或 cells 其中一项');
  if (mode === 'match' && !candidateView) throw new Error('match 需要 candidateView');
  if (mode === 'roll' && !rollMoves) throw new Error('roll 需要 rollMoves');
  if (netId !== undefined) {
    cells = STANDARD_NETS.find((n) => n.id === netId)?.cells;
    if (!cells) throw new Error('未知展开图编号');
  }
  if (mode === 'classify') return { mode, ...classifyNet(cells) };
  const cube = foldNet(cells, patterns);
  const result = {
    mode, netId: netId ?? null, ...cube, oppositePairs: oppositePairs(cube),
    sharedEdges: sharedEdges(cube), view: cubeView(cube),
  };
  if (candidateView !== undefined) result.match = matchCubeView(cube, candidateView);
  if (rollMoves !== undefined) result.rollTrace = rollCube(cube, rollMoves);
  return result;
}
