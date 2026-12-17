import { blockKey } from './model.js';
import { PARTS } from './parts.js';
import { checkCells, orient, uniqueOrientations } from './rotations.js';

function checkPuzzle({ target, pieces }) {
  const keys = checkCells(target, 'target');
  if (!Array.isArray(pieces) || !pieces.length) throw new TypeError('需要非空 pieces 数组');
  const byId = new Map();
  for (const [i, { id, voxels, color = PARTS[i % PARTS.length].color }] of pieces.entries()) {
    if (typeof id !== 'string' || !id.trim() || byId.has(id)) throw new Error('部件 id 必须为不重复的非空字符串');
    if (typeof color !== 'string' || !/^#[\da-f]{6}$/i.test(color)) throw new Error('部件颜色必须为 #RRGGBB');
    checkCells(voxels, id);
    byId.set(id, { id, voxels, color });
  }
  return { keys, byId };
}

function translate(voxels, [a, b, c]) {
  return voxels.map(({ x, y, z }) => ({ x: x + a, y: y + b, z: z + c }));
}

// 解中包含固定块。允许把整组解或仅可动块传回校验，但不得改动固定块。
function combine(fixed, placements) {
  const result = new Map();
  for (const list of [fixed, placements]) {
    if (!Array.isArray(list)) throw new TypeError('fixed 和 placements 必须为数组');
    const seen = new Set();
    for (const { pieceId, rotationIndex, offset } of list) {
      if (seen.has(pieceId)) throw new Error('部件重复放置');
      seen.add(pieceId);
      if (!Array.isArray(offset) || offset.length !== 3 || !offset.every(Number.isSafeInteger)) {
        throw new Error('offset 必须为三个整数');
      }
      const prior = result.get(pieceId);
      if (prior && (prior.rotationIndex !== rotationIndex || offset.some((n, i) => prior.offset[i] !== n))) {
        throw new Error('不能移动固定部件');
      }
      result.set(pieceId, { pieceId, rotationIndex, offset });
    }
  }
  return [...result.values()];
}

export function validatePlacement({ target, pieces, fixed = [], placements }) {
  const { keys, byId } = checkPuzzle({ target, pieces });
  const occupied = new Map(), collisions = new Map(), outside = new Map();
  const perPiece = combine(fixed, placements).map(({ pieceId, rotationIndex, offset }) => {
    const piece = byId.get(pieceId);
    if (!piece) throw new Error(`未知部件 ${pieceId}`);
    const cells = translate(orient(piece.voxels, rotationIndex), offset);
    checkCells(cells, pieceId);
    for (const cell of cells) {
      const key = blockKey(cell);
      if (occupied.has(key)) collisions.set(key, cell);
      if (!keys.has(key)) outside.set(key, cell);
      occupied.set(key, cell);
    }
    return { pieceId, rotationIndex, offset, cells, color: piece.color };
  });
  const uncovered = target.filter((cell) => !occupied.has(blockKey(cell)));
  return {
    perPiece, occupied: [...occupied.values()], collisions: [...collisions.values()],
    outOfBounds: [...outside.values()], uncovered,
    complete: !collisions.size && !outside.size && !uncovered.length && perPiece.length === pieces.length,
  };
}

// 精确覆盖矩阵的列是待填格和待用部件。每一行表示一个可行摆法，位集记录它覆盖的列。
function search(puzzle, orientations) {
  const { pieces, target, fixed = [], maxSolutions = 2 } = puzzle;
  if (!Number.isSafeInteger(maxSolutions) || maxSolutions < 1) throw new Error('maxSolutions 必须为正整数');
  const start = validatePlacement({ target, pieces, fixed, placements: [] });
  if (start.collisions.length || start.outOfBounds.length ||
      pieces.reduce((sum, piece) => sum + piece.voxels.length, 0) !== target.length) return [];

  const locked = new Set(fixed.map((p) => p.pieceId));
  const remaining = pieces.filter((p) => !locked.has(p.id));
  const free = start.uncovered;
  const index = new Map(free.map((p, i) => [blockKey(p), i]));
  const columns = Array.from({ length: free.length + remaining.length }, (_, i) => ({ bit: 1n << BigInt(i), rows: [] }));
  for (const [i, { id }] of remaining.entries()) {
    for (const { rotationIndex, voxels } of orientations.get(id)) {
      // 最小角不一定是实心格。用一个真实体素逐一对齐空格，避免漏掉凹形部件。
      const anchor = voxels[0];
      for (const { x, y, z } of free) {
        const offset = [x - anchor.x, y - anchor.y, z - anchor.z];
        const ids = translate(voxels, offset).map((p) => index.get(blockKey(p)));
        if (ids.includes(undefined)) continue;
        ids.push(free.length + i);
        const mask = ids.reduce((bits, j) => bits | columns[j].bit, 0n);
        const row = { mask, placement: { pieceId: id, rotationIndex, offset } };
        for (const j of ids) columns[j].rows.push(row);
      }
    }
  }

  const solutions = [], path = [...fixed];
  function visit(covered) {
    let choices;
    for (const column of columns) {
      if (covered & column.bit) continue;
      const legal = column.rows.filter((r) => !(r.mask & covered));
      if (!legal.length) return;
      if (!choices || legal.length < choices.length) choices = legal;
    }
    if (!choices) {
      solutions.push([...path]);
      return;
    }
    for (const row of choices) {
      path.push(row.placement);
      visit(covered | row.mask);
      path.pop();
      if (solutions.length >= maxSolutions) return;
    }
  }
  visit(0n);
  return solutions;
}

function orientationsOf(pieces) {
  return new Map(pieces.map(({ id, voxels }) => [id, uniqueOrientations(voxels)]));
}

export function solveAssembly(puzzle) {
  checkPuzzle(puzzle);
  return search(puzzle, orientationsOf(puzzle.pieces));
}

export function assembleModel(puzzle) {
  const { mode = 'solve', target, pieces, fixed = [], maxSolutions = 2 } = puzzle;
  if (!['solve', 'validate', 'render'].includes(mode)) throw new Error('未知拼合模式');
  checkPuzzle(puzzle);
  const orientations = orientationsOf(pieces);
  const solutions = mode === 'solve' ? search(puzzle, orientations) : null;
  const validation = validatePlacement({
    target, pieces, fixed, placements: solutions ? solutions[0] ?? [] : puzzle.placements,
  });
  return {
    mode, target, pieces,
    pieceStats: pieces.map(({ id, voxels }) => ({
      id, volume: voxels.length, orientationCount: orientations.get(id).length,
    })),
    fixed, solutions, maxSolutions, solutionCount: solutions?.length ?? null,
    reachedLimit: solutions?.length === maxSolutions,
    solvable: solutions ? solutions.length > 0 : validation.complete || null,
    placements: validation.perPiece.map(({ pieceId, rotationIndex, offset }) => ({ pieceId, rotationIndex, offset })),
    validation,
  };
}
