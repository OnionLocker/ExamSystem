import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { Vector3 } from 'three';
import {
  STANDARD_NETS, classifyNet, validateNet, foldNet, oppositePairs, sharedEdges, CUBE_ROTATIONS,
  cubeView, matchCubeView, rollCube, renderUnfoldSvg, unfoldModel,
} from '../src/spatialLab/kernel/index.js';
import { foldMatrices, orderedPanels, rollMatrix } from '../src/spatialLab/drawUnfold.js';
import { rotatePattern } from '../src/spatialLab/unfoldPresets.js';

const first = STANDARD_NETS[0];
const loop = ['right', 'down', 'left', 'up'];
const patterns = {
  A: { type: 'arrow', rotation: 1 }, B: { type: 'diagonal', rotation: 2 },
  C: { type: 'half-black', rotation: 3 }, D: { type: 'corner-triangle', rotation: 2 },
  E: { type: 'L-mark', rotation: 0 }, F: { type: 'number', value: 7, rotation: 3 },
};
const sample = foldNet(first.cells, patterns);
const v = (axis) => new Vector3(...axis);
const near = (a, b) => assert.ok(a.distanceTo(b) < 1e-10, a.toArray() + ' ≠ ' + b.toArray());
const at = (matrix, axis) => new Vector3().setFromMatrixColumn(matrix, axis);

// 只在去重平面格形时合并旋转和反射。立方体视图始终只允许 SO(3)。
function key(cells) {
  const codes = [];
  for (const swap of [false, true]) for (const a of [-1, 1]) for (const b of [-1, 1]) {
    const xs = cells.map(({ x, y }) => a * (swap ? y : x));
    const ys = cells.map(({ x, y }) => b * (swap ? x : y));
    codes.push(xs.map((x, i) => [x - Math.min(...xs), ys[i] - Math.min(...ys)].join()).sort().join('|'));
  }
  return codes.sort()[0];
}

test('逐格生长穷举 35 种自由六连方，恰好 11 种是标准展开图，分组为 6/3/1/1', () => {
  let shapes = [[{ x: 0, y: 0 }]];
  for (let i = 1; i < 6; i++) {
    const next = new Map();
    for (const shape of shapes) for (const p of shape) {
      for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
        const x = p.x + dx, y = p.y + dy;
        if (shape.some((q) => q.x === x && q.y === y)) continue;
        const candidate = [...shape, { x, y }];
        next.set(key(candidate), candidate);
      }
    }
    shapes = [...next.values()];
  }
  assert.equal(shapes.length, 35);
  assert.deepEqual(shapes.filter((s) => validateNet(s).valid).map(key).sort(),
    STANDARD_NETS.map((n) => key(n.cells)).sort());
  assert.deepEqual(Object.values(Object.groupBy(STANDARD_NETS, (n) => n.group)).map((g) => g.length), [6, 3, 1, 1]);
  assert.equal(new Set(STANDARD_NETS.map((n) => n.id)).size, 11);
});

test('11 种格形的旋转、反射、平移、换面与乱序输入都识别为同一模板，折叠保留原布局', () => {
  for (const { cells, id: netId, group } of STANDARD_NETS) {
    const expected = { valid: true, reason: null, netId, group };
    assert.deepEqual(classifyNet(cells), expected);
    for (const mirror of [1, -1]) {
      let shape = cells.map(({ x, y }) => ({ x: mirror * x, y })).reverse();
      for (let turn = 0; turn < 4; turn++) {
        const moved = shape.map(({ x, y }, i) => ({ x: x - 35, y: y + 7, id: 'BFADEC'[i] }));
        assert.deepEqual(classifyNet(moved), expected);
        assert.deepEqual(classifyNet(shape), expected);
        const cube = unfoldModel({ cells: moved, patterns });
        assert.deepEqual(cube.faces.map(({ x, y, id }) => ({ x, y, id })), moved);
        for (const f of cube.faces) near(v(f.u).cross(v(f.v)), v(f.normal));
        shape = shape.map(({ x, y }) => ({ x: -y, y: x }));
      }
    }
  }
});

test('全部展开图均生成六个外法向、三对相对面、十二条公共边及八个公共点', () => {
  for (const { cells } of STANDARD_NETS) {
    assert.deepEqual(validateNet(cells), { valid: true, reason: null });
    const cube = foldNet(cells);
    const { faces, hinges } = cube;
    assert.equal(hinges.length, 5);
    assert.equal(new Set(faces.map((f) => f.normal.join())).size, 6);
    for (const f of faces) near(v(f.u).cross(v(f.v)), v(f.normal));
    const face = (id) => faces.find((f) => f.id === id);
    assert.equal(oppositePairs(cube).length, 3);
    for (const [a, b] of oppositePairs(cube)) near(v(face(a).normal), v(face(b).normal).negate());
    const edges = sharedEdges(cube);
    assert.equal(edges.length, 12);
    const points = new Map(), used = new Set();
    function ends(id, side) {
      const { normal, u, v: up } = face(id);
      const i = ['top', 'right', 'bottom', 'left'].indexOf(side);
      used.add(id + side);
      const corners = [[-1, 1], [1, 1], [1, -1], [-1, -1]];
      return [corners[i], corners[(i + 1) % 4]].map(([x, y]) =>
        v(normal).addScaledVector(v(u), x).addScaledVector(v(up), y).toArray().join());
    }
    for (const { a, edgeA, b, edgeB } of edges) {
      const pair = ends(a, edgeA);
      assert.deepEqual(pair, ends(b, edgeB).reverse());
      for (const p of pair) points.set(p, (points.get(p) ?? 0) + 1);
    }
    assert.equal(used.size, 24);
    assert.equal(points.size, 8);
    for (const count of points.values()) assert.equal(count, 3);
  }
});

test('拒绝格数错误、重复、非整数、断开、2×2 环及五格直线导致的重面', () => {
  const row = Array.from({ length: 5 }, (_, x) => ({ x, y: 0 }));
  for (const [cells, reason] of [
    [row, 'CELL_COUNT'], [[...row, row[0]], 'DUPLICATE_CELL'], [[...row, { x: 1.5, y: 1 }], 'INVALID_COORDINATE'],
    [[...row, { x: 5, y: 1 }], 'DISCONNECTED'], [[...row, { x: 1, y: 1 }], 'FACE_OVERLAP'],
    [[...row.slice(1), { x: 1, y: 1 }, { x: 2, y: 1 }], 'HINGE_CYCLE'],
    [first.cells.map((p) => ({ ...p, id: 'A' })), 'INVALID_FACE_ID'],
  ]) {
    assert.deepEqual(validateNet(cells), { valid: false, reason });
    const { chineseReason, ...classification } = classifyNet(cells);
    assert.deepEqual(classification, { valid: false, reason });
    assert.match(chineseReason, /[\u4e00-\u9fff]/);
    assert.throws(() => foldNet(cells), new RegExp(reason));
  }
});

test('单面图案按顺逆时针模 4 旋转，保持其他面、图案值和折叠姿态不变', () => {
  let current = patterns;
  for (const [step, turns] of [[1, 0], [-1, 3], [-1, 2], [-1, 1], [-1, 0], [-1, 3]]) {
    current = rotatePattern(current, 'C', step);
    assert.deepEqual(current, { ...patterns, C: { type: 'half-black', rotation: turns } });
    const cube = unfoldModel({ cells: first.cells, patterns: current });
    assert.equal(cube.faces.find((f) => f.id === 'C').pattern.rotation, turns);
    assert.deepEqual(cube.view, { ...cubeView(sample), front: { ...cubeView(sample).front, rotation: turns } });
    assert.deepEqual(cube.hinges, sample.hinges);
  }
  assert.equal(patterns.C.rotation, 3);
  assert.deepEqual(rotatePattern(patterns, 'F', 1).F, { type: 'number', value: 7, rotation: 0 });
});

test('任意平移和显式面编号不改变折叠几何，未编号时按输入顺序补 A–F', () => {
  const cells = first.cells.map(({ x, y }) => ({ x: x - 21, y: y + 51 }));
  assert.deepEqual(unfoldModel({ cells }).view, cubeView(foldNet(first.cells)));
  const custom = cells.map((p, i) => ({ ...p, id: 'face-' + i }));
  const result = unfoldModel({ cells: custom, patterns: { 'face-2': { type: 'dot' } } });
  assert.equal(result.view.front.face, 'face-2');
  assert.equal(result.faces[2].pattern.type, 'dot');
});

test('Three.js 铰链全程不分离，终点每面的位置、纹理轴和外法向与整数内核一致', () => {
  for (const { cells } of STANDARD_NETS) {
    const cube = foldNet(cells, patterns);
    const root = cube.faces.find((f) => f.id === cube.root);
    for (const t of [0, 0.19, 0.5, 0.92, 1]) {
      const frames = foldMatrices(cube, t);
      for (const { parent, child, dx, dy } of cube.hinges) {
        for (const k of [-0.5, 0.5]) {
          const p = new Vector3(dx / 2 + dy * k, -dy / 2 + dx * k, 0);
          near(p.clone().applyMatrix4(frames.get(parent)), p.sub(new Vector3(dx, -dy, 0)).applyMatrix4(frames.get(child)));
        }
      }
      for (const { id, x, y, u, v: up, normal } of cube.faces) {
        const m = frames.get(id);
        assert.ok(Math.abs(m.determinant() - 1) < 1e-10);
        if (!t) near(at(m, 3), new Vector3(x - root.x, root.y - y, 0.5));
        if (t === 1) {
          near(at(m, 0), v(u));
          near(at(m, 1), v(up));
          near(at(m, 2), v(normal));
          near(at(m, 3), v(normal).multiplyScalar(0.5));
        }
      }
    }
  }
});

test('3-3 快合拢时，F 面右下角遮住 A 的上边，不能只按面心深度排序', () => {
  const cube = unfoldModel({ netId: '3-3-a' });
  const frames = foldMatrices(cube, 0.9);
  const eye = new Vector3(-2, 12, 22).normalize();
  const panels = orderedPanels(cube, frames, eye);
  const a = panels.find((p) => p.face.id === 'A'), f = panels.find((p) => p.face.id === 'F');
  assert.ok(a.center.dot(eye) > f.center.dot(eye));
  const corner = new Vector3(0.49, -0.49, 0).applyMatrix4(frames.get('F'));
  const distance = corner.clone().sub(a.center).dot(a.normal) / eye.dot(a.normal);
  const hit = corner.addScaledVector(eye, -distance).applyMatrix4(frames.get('A').clone().invert());
  assert.ok(distance > 0 && Math.abs(hit.x) < 0.5 && Math.abs(hit.y) < 0.5);
  assert.ok(panels.indexOf(f) > panels.indexOf(a));
});

test('11 × 24 个外视图用独立向量变换验证全部方向，且各自只有一种正旋转', () => {
  const slots = {
    top: [[0, 1, 0], [0, 0, -1]], front: [[0, 0, 1], [0, 1, 0]], right: [[1, 0, 0], [0, 1, 0]],
  };
  for (const { cells } of STANDARD_NETS) {
    const cube = foldNet(cells, patterns);
    const seen = new Set();
    for (const [i, matrix] of CUBE_ROTATIONS.entries()) {
      const rotate = (p) => new Vector3(...matrix.map((row) => v(row).dot(p)));
      const view = cubeView(cube, i);
      for (const [key, [normal, up]] of Object.entries(slots)) {
        const { face, rotation } = view[key];
        const f = cube.faces.find((f) => f.id === face);
        near(rotate(v(f.normal)), v(normal));
        const printedUp = v(f.v).applyAxisAngle(v(f.normal), -f.pattern.rotation * Math.PI / 2);
        near(rotate(printedUp), v(up).applyAxisAngle(v(normal), -rotation * Math.PI / 2));
      }
      assert.deepEqual(matchCubeView(cube, view), { match: true, rotationIndex: i, reason: null });
      seen.add(Object.values(view).map((s) => s.face).join());
    }
    assert.equal(seen.size, 24);
  }
});

test('四选一精确区分单面错转、相对面相邻、镜像；重复面与未知面给出邻接错误', () => {
  const view = cubeView(sample);
  const { top, right, front } = view;
  const wrong = (changes) => matchCubeView(sample, { ...view, ...changes });
  assert.equal(top.rotation, 1);
  for (const turn of [1, 2, 3]) {
    assert.deepEqual(wrong({ top: { ...top, rotation: (top.rotation + turn) % 4 } }),
      { match: false, reason: 'WRONG_FACE_ORIENTATION' });
  }
  assert.equal(wrong({ right: { face: 'F', rotation: 0 } }).reason, 'OPPOSITE_FACES_ADJACENT');
  assert.equal(wrong({ right: front, front: right }).reason, 'INSIDE_OUT_OR_MIRROR');
  for (const slot of [top, { face: 'X', rotation: 0 }, null]) {
    assert.equal(wrong({ front: slot }).reason, 'MISMATCHED_ADJACENCY');
  }
});

test('图案编号可重复，匹配器检查所有合法姿态并逐面比对旋转', () => {
  const cube = foldNet(first.cells, Object.fromEntries(first.cells.map(({ id }, i) =>
    [id, { type: 'arrow', id: 'pointer', rotation: i % 4 }])));
  const views = CUBE_ROTATIONS.map((_, i) => cubeView(cube, i));
  const candidate = Object.fromEntries(Object.entries(views.at(-1)).map(([side, { patternId, rotation }]) =>
    [side, { patternId, rotation }]));
  const result = matchCubeView(cube, candidate);
  assert.equal(result.match, true);
  for (const side of Object.keys(candidate)) assert.equal(candidate[side].rotation, views[result.rotationIndex][side].rotation);
});

test('四方向分别从 24 个初态滚四次，所有面、旋转和矩阵复原，位置累计四格', () => {
  for (const [move, dx, dz, newTop] of [
    ['up', 0, -1, 'front'], ['down', 0, 1, 'back'], ['right', 1, 0, 'left'], ['left', -1, 0, 'right'],
  ]) {
    for (const i of CUBE_ROTATIONS.keys()) {
      const trace = rollCube(sample, Array(4).fill(move), i);
      assert.equal(trace.length, 5);
      assert.deepEqual(trace[4].matrix, CUBE_ROTATIONS[i]);
      assert.deepEqual(trace[4].faces, trace[0].faces);
      for (const [n, step] of trace.entries()) {
        assert.equal(step.gx, n * dx || 0);
        assert.equal(step.gz, n * dz || 0);
        assert.equal(Object.keys(step.faces).length, 6);
        if (n) assert.equal(step.top, trace[n - 1].faces[newTop].face);
        assert.equal(matchCubeView(sample, step.faces).rotationIndex, step.rotationIndex);
      }
    }
  }
});

test('可从任意六面局部朝向开始，分段翻滚保留所有图案方向', () => {
  const trace = rollCube(sample, loop, 17);
  const initial = trace[2].faces;
  const resumed = rollCube(initial, loop.slice(2));
  assert.deepEqual(resumed[0].faces, initial);
  assert.deepEqual(resumed.at(-1).faces, trace.at(-1).faces);
  assert.throws(() => rollCube({ ...initial, top: initial.front }, loop));
  assert.throws(() => rollCube(cubeView(sample), loop));
});

test('右下左上闭环的 holonomy 矩阵绕体对角线转 120°，三圈复原', () => {
  const trace = rollCube(sample, [...loop, ...loop, ...loop]);
  assert.deepEqual(trace.slice(0, 5).map((s) => [s.gx, s.gz]), [[0, 0], [1, 0], [1, 1], [0, 1], [0, 0]]);
  // Rₓ(−90°) Rᶻ(+90°) Rₓ(+90°) Rᶻ(−90°)
  assert.deepEqual(trace[4].matrix, [[0, 0, 1], [-1, 0, 0], [0, -1, 0]]);
  assert.deepEqual([trace[4].top, trace[4].bottom, trace[4].front], ['B', 'D', 'F']);
  assert.notDeepEqual(trace[4].faces, trace[0].faces);
  assert.deepEqual(trace[12].faces, trace[0].faces);
});

test('动画绕固定接地棱滚动，中点升高，落地位置和姿态严格对应内核', () => {
  for (const i of CUBE_ROTATIONS.keys()) for (const move of loop) {
    const trace = rollCube(sample, [move], i);
    const { gx, gz, matrix } = trace[1];
    const half = rollMatrix(trace, 0.5);
    near(at(half, 3), new Vector3(gx / 2, Math.SQRT1_2, gz / 2));
    const hinge = new Vector3(gx / 2, 0, gz / 2);
    near(hinge.clone().applyMatrix4(rollMatrix(trace, 0).invert()).applyMatrix4(half), hinge);
    for (const t of [1 - 1e-12, 1]) {
      const pose = rollMatrix(trace, t);
      near(at(pose, 3), new Vector3(gx, 0.5, gz));
      for (let j = 0; j < 3; j++) near(at(pose, j), new Vector3(...matrix.map((row) => row[j])));
    }
  }
});

test('拒绝无效模式、方向、姿态、面图案、旋转和 XML 注入', () => {
  for (const change of [
    { netId: '4-4' }, { mode: 'other' }, { mode: 'match' }, { mode: 'roll' }, { cells: first.cells },
    { rollMoves: ['toString'] }, { rollMoves: 'left' }, { patterns: { G: patterns.A } },
    ...[{ type: 'circle' }, { type: 'letter', value: '<script/>' }, { type: 'number', value: 'a' },
      { type: 'arrow', rotation: 4 }, { type: 'arrow', rotation: 1.2 }].map((A) => ({ patterns: { A } })),
  ]) assert.throws(() => unfoldModel({ netId: first.id, ...change }));
  assert.throws(() => cubeView(sample, 24));
  assert.throws(() => rollCube(sample, [], -1));
  assert.throws(() => renderUnfoldSvg(sample, 'other'));
});

const cli = fileURLToPath(new URL('./spatial-kernel.mjs', import.meta.url));
function run(input, ...args) {
  const p = spawnSync(process.execPath, [cli, 'unfold', ...args], { encoding: 'utf8', input: JSON.stringify(input) });
  assert.equal(p.status, 0, p.stderr);
  return p.stdout && JSON.parse(p.stdout);
}

test('CLI classify 只报告格形或中文错误，断开的草稿不进入折叠或绘图', () => {
  const mode = 'classify';
  const cells = STANDARD_NETS.at(-1).cells;
  assert.deepEqual(run({ mode, cells }), { mode, valid: true, reason: null, netId: '3-3-a', group: '3-3' });
  const disconnected = [...cells.slice(1), { id: 'A', x: 7, y: -5 }];
  const error = run({ mode, cells: disconnected });
  assert.deepEqual(error, { mode, ...classifyNet(disconnected) });
  assert.equal(error.reason, 'DISCONNECTED');
  assert.match(error.chineseReason, /不连通/);
});

test('11 种展开图的试卷立方体始终画顶、前、右三面，灰阶按轴分配且图案不镜像', () => {
  for (const { id } of STANDARD_NETS) {
    const model = unfoldModel({ netId: id });
    const { cube, net } = renderUnfoldSvg(model, 'exam');
    const panels = [...cube.matchAll(/<g transform="matrix\(([^)]+)\)"><path [^>]*fill="(#[0-9a-f]+)"\/><g [^>]+><text [^>]+>([A-F])<\/text>/g)];
    assert.equal(panels.length, 3);
    const fills = {};
    for (const [, matrix, fill, face] of panels) {
      const [a, b, c, d] = matrix.split(' ').map(Number);
      assert.ok(a * d - b * c > 0);
      fills[face] = fill;
    }
    const { top, front, right } = model.view;
    assert.deepEqual(fills, { [top.face]: '#ffffff', [front.face]: '#e8e8e8', [right.face]: '#cccccc' });
    assert.doesNotMatch(net, /#cccccc|#e8e8e8/);
  }
});

test('CLI 文件、stdin、--input - 往返一致，六份 SVG 通过 XML 解析，仅立方体有三阶底色', (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'unfold-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const spec = { mode: 'match', netId: first.id, patterns, rollMoves: loop, candidateView: cubeView(sample, 17) };
  const { svg, ...model } = run(spec);
  assert.deepEqual(model, unfoldModel(spec));
  assert.equal(model.match.rotationIndex, 17);
  assert.equal(model.rollTrace.length, 5);
  const input = join(dir, 'input.json');
  writeFileSync(input, JSON.stringify(spec));
  run(undefined, '--input', input, '--out-dir', dir);
  assert.deepEqual(JSON.parse(readFileSync(join(dir, 'unfold.json'), 'utf8')), model);
  const images = [];
  for (const mode of ['color', 'exam']) {
    const expected = renderUnfoldSvg(model, mode);
    for (const name of ['net', 'cube', 'roll']) {
      const xml = readFileSync(join(dir, name + '.' + mode + '.svg'), 'utf8');
      assert.equal(xml, expected[name]);
      assert.equal(xml, svg[name][mode]);
      assert.match(xml, /^<svg .*<\/svg>$/);
      if (mode === 'exam') assert.deepEqual([...new Set(xml.match(/#[\da-f]+/ig))].sort(),
        name === 'cube' ? ['#000', '#cccccc', '#e8e8e8', '#fff', '#ffffff'] : ['#000', '#fff']);
      images.push(xml);
    }
  }
  const parse = spawnSync('python3', ['-c', 'import json,sys,xml.etree.ElementTree as ET\nfor s in json.load(sys.stdin): assert ET.fromstring(s).tag=="{http://www.w3.org/2000/svg}svg"'],
    { input: JSON.stringify(images), encoding: 'utf8' });
  assert.equal(parse.status, 0, parse.stderr);
  const other = run({ mode: 'render', cells: first.cells, patterns }, '--input', '-');
  assert.deepEqual(Object.keys(other.svg), ['net', 'cube']);
  assert.equal(other.svg.cube.exam, svg.cube.exam);
});
