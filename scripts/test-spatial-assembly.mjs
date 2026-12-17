import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import {
  CUBE_ROTATIONS, applyRotation, quarterTurn, normalizePiece, uniqueOrientations,
  validatePlacement, solveAssembly, assembleModel, assemblyBlocks, assemblyViews, renderAssemblySvg, validateModel,
} from '../src/spatialLab/kernel/index.js';
import { ASSEMBLY_PRESETS } from '../src/spatialLab/assemblyPresets.js';

const cell = (x, y = 0, z = 0) => ({ x, y, z });
const piece = (id, ...voxels) => ({ id, voxels });
const pose = (pieceId, offset = [0, 0, 0], rotationIndex = 0) => ({ pieceId, offset, rotationIndex });
const domino = [cell(0), cell(1)];
const chiral = [cell(0), cell(1), cell(1, 1), cell(1, 1, 1)];

test('立方体旋转群恰有 24 个不同的整数正交矩阵，行列式恒为 +1', () => {
  assert.equal(CUBE_ROTATIONS.length, 24);
  assert.equal(new Set(CUBE_ROTATIONS.map((m) => JSON.stringify(m))).size, 24);
  for (const m of CUBE_ROTATIONS) {
    assert.ok(m.flat().every(Number.isInteger));
    for (let i = 0; i < 3; i++) {
      for (let j = 0; j < 3; j++) {
        assert.equal(m[i].reduce((s, n, k) => s + n * m[j][k], 0), Number(i === j));
      }
    }
    const [[a,b,c],[d,e,f],[g,h,i]] = m;
    assert.equal(a*(e*i-f*h) - b*(d*i-f*g) + c*(d*h-e*g), 1);
  }
});

test('右手系世界轴 +90° 满足四次复位，三种按钮可达全部 24 个姿态', () => {
  const p = cell(1, 2, 3);
  assert.deepEqual(applyRotation(p, 0), p);
  const reachable = new Set([0]);
  for (const i of reachable) {
    const { x, y, z } = applyRotation(p, i);
    for (const [axis, expected] of [['X', cell(x,-z,y)], ['Y', cell(z,y,-x)], ['Z', cell(-y,x,z)]]) {
      const next = quarterTurn(i, axis);
      assert.deepEqual(applyRotation(p, next), expected);
      reachable.add(next);
      assert.equal(Array(4).fill(axis).reduce(quarterTurn, i), i);
    }
  }
  assert.equal(reachable.size, 24);
});

test('平移、输入次序与对称旋转去重，保留全局 rotationIndex', () => {
  const input = [cell(0, 4, -2), cell(-1, 4, -2)];
  assert.deepEqual(normalizePiece(input), domino);
  assert.equal(input[1].x, -1);
  assert.equal(uniqueOrientations([cell(0)]).length, 1);
  assert.equal(uniqueOrientations(input).length, 3);
  assert.equal(uniqueOrientations(ASSEMBLY_PRESETS[0].target).length, 3);
  for (const { rotationIndex, voxels } of uniqueOrientations(chiral)) {
    assert.deepEqual(voxels, normalizePiece(chiral.map((p) => applyRotation(p, rotationIndex))));
  }
});

test('手性折链可以填自身，三轴镜像均不可达，禁止反射', () => {
  const pieces = [piece('A', ...chiral)];
  assert.equal(solveAssembly({ target: chiral, pieces }).length, 1);
  const keys = (cells) => uniqueOrientations(cells).map(({ voxels }) => JSON.stringify(voxels));
  const originals = new Set(keys(chiral));
  assert.equal(originals.size, 12);
  for (const axis of 'xyz') {
    const target = chiral.map((p) => ({ ...p, [axis]: 5 - p[axis] }));
    assert.ok(keys(target).every((k) => !originals.has(k)));
    assert.deepEqual(solveAssembly({ target, pieces }), []);
  }
});

for (const [index, size] of [[0, [3,2,2]], [1, [3,3,2]], [5, [4,2,2]], [2, null]]) {
  const puzzle = ASSEMBLY_PRESETS[index];
  test(`${puzzle.name} 的每组精确覆盖都能反向校验，预摆后仍可续解`, () => {
    const { target, pieces } = puzzle;
    if (size) {
      assert.equal(target.length, size[0] * size[1] * size[2]);
      assert.ok(target.every(({ x, y, z }) => [x,y,z].every((v, i) => v >= 0 && v < size[i])));
    } else {
      assert.ok(!target.some((p) => p.x === 2 && p.z === 1));
    }
    for (const { id, voxels, color } of pieces) {
      validateModel({ blocks: voxels.map((p) => ({ ...p, partId: id, color })) }, { connected: true });
    }
    const results = solveAssembly({ ...puzzle, maxSolutions: 10 });
    assert.ok(results.length > 0 && results.length <= 10);
    for (const placements of results) {
      const result = validatePlacement({ ...puzzle, placements });
      assert.equal(result.complete, true);
      assert.deepEqual(normalizePiece(result.occupied), normalizePiece(target));
      assert.deepEqual([result.collisions, result.outOfBounds, result.uncovered], [[], [], []]);
    }
    assert.ok(solveAssembly({ ...puzzle, fixed: puzzle.placements }).length);
  });
}

test('同体积干扰项：T 形四格中的两根骨牌必须争用同一格', () => {
  const target = [cell(0), cell(1), cell(2), cell(1,1)];
  const pieces = ['A','B'].map((id) => piece(id, ...domino));
  assert.deepEqual(solveAssembly({ target, pieces }), []);
  assert.deepEqual(solveAssembly({ target, pieces: pieces.slice(1) }), []);
});

test('按部件编号计解，限制返回数量，固定块不移动，非法预摆无解', () => {
  const puzzle = { target: [cell(-2), cell(-1), cell(0)], pieces: ['A','B','C'].map((id) => piece(id, cell(0))) };
  for (const maxSolutions of [1, 2, 10]) {
    assert.equal(solveAssembly({ ...puzzle, maxSolutions }).length, Math.min(maxSolutions, 6));
  }
  const fixed = [pose('A', [-2,0,0])];
  const solutions = solveAssembly({ ...puzzle, fixed, maxSolutions: 10 });
  assert.equal(solutions.length, 2);
  for (const placements of solutions) {
    assert.deepEqual(placements[0], fixed[0]);
    assert.ok(validatePlacement({ ...puzzle, fixed, placements }).complete);
  }
  assert.deepEqual(solveAssembly({ ...puzzle, fixed: [pose('A'), pose('B')] }), []);
  assert.deepEqual(solveAssembly({ ...puzzle, fixed: [pose('A', [1,0,0])] }), []);
  const result = assembleModel(ASSEMBLY_PRESETS[4]);
  assert.equal(result.solutionCount, 1);
  assert.equal(result.reachedLimit, false);
  assert.ok(result.validation.complete);
  assert.deepEqual(result.placements.slice(0, 2), result.fixed);
});

test('碰撞、目标内部缺口、越界和未覆盖按格去重，偏移以旋转后的最小角为准', () => {
  const result = validatePlacement({
    target: [cell(0), cell(0,1), cell(1,1)],
    pieces: [piece('A', ...domino), piece('B', ...domino), piece('C', ...domino)],
    placements: [pose('A'), pose('B'), pose('C', [1,0,0], quarterTurn(0, 'Z'))],
  });
  assert.deepEqual(result.collisions, [cell(0), cell(1)]);
  assert.deepEqual(result.outOfBounds, [cell(1)]);
  assert.deepEqual(result.uncovered, [cell(0,1)]);
  assert.deepEqual(result.perPiece[2].cells, [cell(1), cell(1,1)]);
  assert.equal(result.occupied.length, 3);
  assert.equal(result.complete, false);
});

test('拒绝重复体素、重复部件、移动固定块、无效整数、注入颜色和缺少摆放的请求', () => {
  const sample = { target: domino, pieces: [piece('A', ...domino)] };
  for (const fields of [
    { target: [cell(0), cell(0)] }, { pieces: [piece('A', cell(0.5))] },
    { pieces: [...sample.pieces, ...sample.pieces] }, { pieces: [{ ...sample.pieces[0], color: '"><script/>' }] },
    { mode: 'render' }, { mode: 'validate' }, { mode: 'mirror' }, { maxSolutions: 0 },
  ]) assert.throws(() => assembleModel({ ...sample, ...fields }));
  for (const placements of [[pose('B')], [pose('A'), pose('A')], [pose('A', [1.2,0,0])],
    [pose('A', [0,0,0], 24)], [pose('A', [0,0,0], -1)]]) {
    assert.throws(() => validatePlacement({ ...sample, placements }));
  }
  assert.throws(() => validatePlacement({ ...sample, fixed: [pose('A')], placements: [pose('A', [1,0,0])] }));
});

test('爆炸图使各部件沿质心方向整体平移，不改变摆放或线稿的黑白配色', () => {
  const model = assembleModel(ASSEMBLY_PRESETS[0]);
  const { assembled, exploded, target } = assemblyViews(model);
  const half = assemblyBlocks(model.validation.perPiece, 0.5);
  for (const [i, p] of assembled.entries()) {
    for (const key of 'xyz') {
      assert.ok(Math.abs(2 * half[i][key] - p[key] - exploded[i][key]) < 1e-9);
    }
  }
  assert.notDeepEqual(exploded, assembled);
  assert.deepEqual(assembled, assemblyBlocks(model.validation.perPiece));
  assert.notEqual(renderAssemblySvg(target, 'exam'), renderAssemblySvg(assembled, 'exam'));
  assert.match(renderAssemblySvg(assembled), /#ca7051/);
  assert.deepEqual([...new Set(renderAssemblySvg(exploded, 'exam').match(/#[\da-f]+/ig))].sort(), ['#000', '#fff']);
  assert.throws(() => renderAssemblySvg([{ ...cell(0), color: '"><script/>' }]));
});

const cli = fileURLToPath(new URL('./spatial-kernel.mjs', import.meta.url));
function run(model, ...args) {
  const proc = spawnSync(process.execPath, [cli, 'assembly', ...args], { input: JSON.stringify(model), encoding: 'utf8' });
  assert.equal(proc.status, 0, proc.stderr);
  return proc.stdout && JSON.parse(proc.stdout);
}

test('CLI 通过标准输入、文件往返，逐份用 XML 解析器检查彩色和线稿', (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'assembly-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const puzzle = ASSEMBLY_PRESETS[0];
  const { svg, ...report } = run(puzzle);
  assert.deepEqual(report, assembleModel(puzzle));
  assert.equal(report.solvable, true);
  assert.equal(report.solutionCount, 2);
  assert.equal(report.reachedLimit, true);
  assert.equal(report.pieceStats[0].orientationCount, 8);
  const input = join(dir, 'puzzle.json');
  writeFileSync(input, JSON.stringify(puzzle));
  run(undefined, '--input', input, '--out-dir', dir);
  assert.deepEqual(JSON.parse(readFileSync(join(dir, 'assembly.json'), 'utf8')), report);
  const images = [];
  for (const name of ['target', 'piece-A', 'piece-B', 'piece-C', 'assembled', 'exploded']) {
    for (const mode of ['color', 'exam']) {
      const xml = readFileSync(join(dir, `${name}.${mode}.svg`), 'utf8');
      assert.equal(xml, svg[name][mode]);
      assert.equal(xml, renderAssemblySvg(assemblyViews(report)[name], mode));
      assert.match(xml, /^<svg .*<\/svg>$/);
      images.push(xml);
    }
  }
  const parse = spawnSync('python3', ['-c', 'import sys,json,xml.etree.ElementTree as ET\nfor s in json.load(sys.stdin): assert ET.fromstring(s).tag=="{http://www.w3.org/2000/svg}svg"'],
    { input: JSON.stringify(images), encoding: 'utf8' });
  assert.equal(parse.status, 0, parse.stderr);
});

test('CLI --input - 验证和渲染只用给定摆放，镜像无解不伪造拼合图', () => {
  for (const mode of ['validate', 'render']) {
    const result = run({ ...ASSEMBLY_PRESETS[0], mode }, '--input', '-');
    assert.equal(result.validation.complete, false);
    assert.equal(result.validation.uncovered.length, 4);
    assert.equal(result.solutionCount, null);
    assert.equal(result.solvable, null);
  }
  const mirror = run(ASSEMBLY_PRESETS[3]);
  assert.equal(mirror.solvable, false);
  assert.equal(mirror.solutionCount, 0);
  assert.deepEqual(mirror.placements, []);
  assert.match(mirror.svg.assembled.exam, /stroke-dasharray/);
});
