import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { Box3, Ray, Vector2, Vector3 } from 'three';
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
  assert.deepEqual([...new Set(renderAssemblySvg(exploded, 'exam').match(/#[\da-f]+/ig))].sort(),
    ['#000000', '#666666', '#cccccc', '#e8e8e8', '#fff', '#ffffff']);
  assert.throws(() => renderAssemblySvg([{ ...cell(0), color: '"><script/>' }]));
});

const cli = fileURLToPath(new URL('./spatial-kernel.mjs', import.meta.url));
function run(model, ...args) {
  const proc = spawnSync(process.execPath, [cli, 'assembly', ...args], { input: JSON.stringify(model), encoding: 'utf8' });
  assert.equal(proc.status, 0, proc.stderr);
  return proc.stdout && JSON.parse(proc.stdout);
}

test('试卷稿用三阶轴向灰度，同部件才有细缝，折边和异部件交界均为粗线', () => {
  const cube = renderAssemblySvg([cell(0)], 'exam');
  const shades = (xml) => [...xml.matchAll(/<path [^>]*fill="(#[0-9a-f]+)"/g)].map((m) => m[1]);
  assert.deepEqual(shades(cube), ['#cccccc', '#ffffff', '#e8e8e8']);
  assert.doesNotMatch(cube, /#666666/);
  assert.equal(cube, renderAssemblySvg([cell(0)], 'exam', { yaw: -36, pitch: 26 }));
  for (const [yaw, pitch, fill] of [[0, 0, '#e8e8e8'], [180, 0, '#e8e8e8'], [-90, 0, '#cccccc'],
    [90, 0, '#cccccc'], [0, 90, '#ffffff'], [0, -90, '#ffffff']]) {
    assert.deepEqual(shades(renderAssemblySvg([cell(0)], 'exam', { yaw, pitch })), [fill]);
  }
  const joined = renderAssemblySvg(domino, 'exam');
  assert.equal(shades(joined).length, 5);
  assert.equal(joined.match(/stroke="#666666" stroke-width="\.02"/g).length, 4);
  assert.match(joined, /stroke="#000000" stroke-width="\.045"/);
  const separate = renderAssemblySvg([cell(0), { ...cell(1), partId: 'B' }], 'exam');
  assert.doesNotMatch(separate, /#666666/);
  assert.deepEqual(shades(joined), shades(separate));
});

// 独立用 Three.js 对实体包围盒投射平行射线，和最终 SVG 最后覆盖采样点的面比较。
// 对整格还核对面心坐标，避免同灰度的远面覆盖近面却通过检查。
function compareRays(blocks, yaw, pitch) {
  const svg = renderAssemblySvg(blocks, 'exam', { yaw, pitch });
  const [x0, y0, w, h] = svg.match(/viewBox="([^"]+)"/)[1].split(' ').map(Number);
  const faces = [...svg.matchAll(/<path d="M([^"]+)Z" fill="(#[a-f0-9]+)"/g)].map(([, path, fill]) => {
    const points = path.split('L').map((p) => new Vector2(...p.split(' ').map(Number)));
    return { fill, points, center: points[0].clone().lerp(points[2], 0.5) };
  });
  const a = yaw * Math.PI / 180;
  const eye = new Vector3().setFromSphericalCoords(1, (90 - pitch) * Math.PI / 180, a);
  const right = new Vector3(Math.cos(a), 0, -Math.sin(a));
  const down = right.clone().cross(eye);
  const boxes = blocks.map(({ x, y, z }) => new Box3(new Vector3(x, y, z), new Vector3(x + 1, y + 1, z + 1)));
  const grid = blocks.every(({ x, y, z }) => [x, y, z].every(Number.isInteger));
  let hits = 0;
  for (let y = y0 + 0.027; y < y0 + h; y += 0.097) for (let x = x0 + 0.043; x < x0 + w; x += 0.097) {
    const origin = eye.clone().multiplyScalar(100).addScaledVector(right, x).addScaledVector(down, y);
    const ray = new Ray(origin, eye.clone().negate());
    let depth = Infinity, box, point;
    for (const candidate of boxes) {
      const hit = ray.intersectBox(candidate, new Vector3());
      if (hit && origin.distanceTo(hit) < depth) {
        depth = origin.distanceTo(hit);
        box = candidate;
        point = hit;
      }
    }
    const visible = faces.findLast(({ points: [p, q, , s] }) => {
      const u = q.clone().sub(p), v = s.clone().sub(p), delta = new Vector2(x, y).sub(p);
      const i = delta.cross(v) / u.cross(v), j = u.cross(delta) / u.cross(v);
      return i >= 0 && i <= 1 && j >= 0 && j <= 1;
    });
    const sample = `yaw=${yaw} pitch=${pitch} (${x}, ${y})`;
    assert.equal(!!visible, !!box, sample);
    if (!box) continue;
    hits++;
    const center = box.getCenter(new Vector3());
    const normal = point.sub(center);
    const side = ['x', 'y', 'z'].find((k) => Math.abs(normal[k]) > 0.5 - 1e-9);
    assert.equal(visible.fill, { x: '#cccccc', y: '#ffffff', z: '#e8e8e8' }[side], sample);
    if (grid) {
      center[side] += normal[side];
      assert.ok(visible.center.distanceTo(new Vector2(center.dot(right), center.dot(down))) < 1e-6, sample);
    }
  }
  assert.ok(hits > 50);
}

test('凹形、L 形、悬挑、螺旋、细高及错位爆炸图，逐视角核对遮挡和背面剔除', () => {
  const shapes = [
    [cell(0), cell(1), cell(2), cell(0,0,1), cell(2,0,1), cell(0,1,1), cell(2,1,1)],
    [cell(0), cell(1), cell(2), cell(0,1), cell(0,2)],
    [cell(0), cell(0,1), cell(0,2), cell(1,2), cell(2,2), cell(2,2,1), cell(2,1,1)],
    [cell(0), cell(1), cell(1,1), cell(1,1,1), cell(1,2,1), cell(0,2,1), cell(0,3,1), cell(0,3), cell(0,4)],
    [...Array.from({ length: 9 }, (_, y) => cell(0, y)), cell(1,8), cell(0,0,1)],
    [cell(0), cell(1.01,-0.7,-0.7)],
    assemblyViews(assembleModel(ASSEMBLY_PRESETS[0])).exploded,
  ];
  for (const [yaw, pitch] of [[-36,26], [12,39], [133,53], [-150,18], [45,-24], [-60,-35],
    [120,-16], [-119,-52], [0,0], [90,0], [0,90], [0,-90], [-42,90], [77,-90]]) {
    for (const blocks of shapes) compareRays(blocks.toReversed(), yaw, pitch);
  }
});

test('CLI 视角只影响 assembly 试卷图，保留报告、彩色图与文件名，拒绝无效角度', () => {
  const puzzle = ASSEMBLY_PRESETS[0];
  const { svg, ...model } = run(puzzle);
  const { svg: tilted, ...report } = run(puzzle, '--yaw=-140.5', '--pitch=48');
  assert.deepEqual(report, model);
  assert.deepEqual(Object.keys(tilted), Object.keys(svg));
  for (const [name, blocks] of Object.entries(assemblyViews(model))) {
    assert.equal(tilted[name].color, svg[name].color);
    assert.notEqual(tilted[name].exam, svg[name].exam);
    assert.equal(tilted[name].exam, renderAssemblySvg(blocks, 'exam', { yaw: -140.5, pitch: 48 }));
  }
  for (const arg of ['--yaw=NaN', '--pitch=91', '--pitch=-91', '--pitch=', '--yaw=Infinity']) {
    const result = spawnSync(process.execPath, [cli, 'assembly', arg], { input: JSON.stringify(puzzle) });
    assert.equal(result.status, 1);
    assert.equal(result.stdout.length, 0);
  }
});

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
