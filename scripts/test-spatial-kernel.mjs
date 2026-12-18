import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { OrthographicCamera, Vector3 } from 'three';
import { VIEWS, projectModel, renderSvg, validateModel } from '../src/spatialLab/kernel/index.js';
import { edit, initialEditor, PARTS, PRESETS, SIZE } from '../src/spatialLab/editor.js';
import { fitView, sceneFaces, setView } from '../src/spatialLab/scene.js';
import { ASSEMBLY_PRESETS } from '../src/spatialLab/assemblyPresets.js';

const cube = (x, y, z, partId = 'A', color = '#bc7346') => ({ x, y, z, partId, color });
const model = {
  meta: { title: '非对称折角' },
  blocks: [
    cube(1, 0, 1), cube(2, 0, 1, 'B'), cube(3, 0, 1, 'C'),
    cube(1, 1, 1, 'D'), cube(1, 2, 1, 'E', '#88a799'),
    cube(1, 0, 2, 'F'), cube(1, 0, 3, 'G'), cube(2, 0, 3, 'H'), cube(2, 1, 3, 'I', '#ddb966'),
  ],
};
const silhouette = (grid) => grid.cells.map((row) => row.map((cell) => cell?.partId ?? '.').join(''));

test('非对称折角按观察者读序排列，遮挡、深度和最近部件与输入顺序无关', () => {
  const views = projectModel(model, { connected: true });
  assert.deepEqual(silhouette(views.front), ['E..', 'DI.', 'GHC']);
  assert.deepEqual(silhouette(views.left), ['E..', 'D.I', 'AFG']);
  assert.deepEqual(silhouette(views.top), ['EBC', 'F..', 'GI.']);
  assert.deepEqual(views.front.cells[2].map((c) => c.depth), [0, 0, 2]);
  assert.equal(views.left.cells[1][2].depth, 1);
  assert.equal(views.top.cells[0][0].color, '#88a799');
  assert.equal(views.top.cells[2][1].depth, 1);
  assert.equal(views.front.cells[1][1].color, '#ddb966');
  assert.deepEqual(projectModel({ blocks: model.blocks.toReversed() }), views);
});

test('三维相机切到正、左、俯视时，非对称模型的屏幕读序与内核逐格相同', () => {
  const camera = new OrthographicCamera();
  for (const [id, grid] of Object.entries(projectModel(model))) {
    setView(camera, id);
    fitView(camera, 480, 320, model.blocks);
    const projected = sceneFaces(camera, model.blocks).filter((f) => f.block).map(({ block }) => {
      const p = new Vector3(block.x + 0.5, block.y + 0.5, block.z + 0.5).project(camera);
      return { u: p.x * 240, v: -p.y * 160, id: block.partId };
    });
    const unit = 480 / (camera.right - camera.left);
    const min = (key) => Math.min(...projected.map((p) => p[key]));
    const left = min('u'), top = min('v');
    const screen = Array.from({ length: grid.height }, () => Array(grid.width).fill('.'));
    for (const p of projected) {
      screen[Math.round((p.v - top) / unit)][Math.round((p.u - left) / unit)] = p.id;
    }
    assert.deepEqual(screen.map((row) => row.join('')), silhouette(grid), id);
  }
});

test('从底板向上堆满七层，内部面不可拾取，越界不记历史，删除后露出下一层', () => {
  const camera = new OrthographicCamera();
  setView(camera, 'top');
  let state = edit(initialEditor, { type: 'clear' });
  const center = () => sceneFaces(camera, state.current.blocks)
    .filter(({ target }) => target.x === 3 && target.z === 3);
  for (let y = 0; y <= SIZE; y++) {
    const faces = center();
    assert.equal(faces.length, 1);
    assert.deepEqual(faces[0].target, { x: 3, y, z: 3 });
    const next = edit(state, { type: 'add', block: { ...faces[0].target, ...PARTS[y % PARTS.length] } });
    if (y === SIZE) assert.equal(next, state);
    state = next;
  }
  assert.equal(state.current.blocks.length, SIZE);
  state = edit(state, { type: 'remove', block: center()[0].block });
  assert.equal(center()[0].block.y, SIZE - 2);
  setView(camera, 'iso');
  const sides = sceneFaces(camera, state.current.blocks).filter((f) => f.block?.y === 0);
  assert.deepEqual(sides.map((f) => f.target), [{ x: 2, y: 0, z: 3 }, { x: 3, y: 0, z: 4 }]);
});

test('正交基与三维相机坐标一致，每个屏幕单元取视线第一块', () => {
  for (const { eye: [a, b, c], up: [i, j, k], right } of Object.values(VIEWS)) {
    assert.deepEqual([j*c-k*b, k*a-i*c, i*b-j*a].map((n) => n || 0), right);
  }
  // 穷举 2×2×2 的非空子集。哨兵角固定外包范围，用独立扫描核对三条射线。
  for (let mask = 1; mask < 256; mask++) {
    const blocks = [cube(0, 0, 0), cube(3, 3, 3)];
    for (let i = 0; i < 8; i++) {
      if (mask & (1 << i)) blocks.push(cube(1 + (i & 1), 1 + (i >> 1 & 1), 1 + (i >> 2), i));
    }
    const { front, left, top } = projectModel({ blocks });
    for (let r = 1; r <= 2; r++) {
      for (let u = 1; u <= 2; u++) {
        const first = (condition) => blocks.find(condition)?.partId;
        const last = (condition) => blocks.findLast(condition)?.partId;
        assert.equal(front.cells[r][u]?.partId, last((p) => p.x === u && p.y === 3-r));
        assert.equal(left.cells[r][u]?.partId, first((p) => p.z === u && p.y === 3-r));
        assert.equal(top.cells[r][u]?.partId, last((p) => p.x === u && p.z === r));
      }
    }
  }
});

test('共面分色仅彩色版有部件线，遮挡块不影响线稿', () => {
  const { front } = projectModel({ blocks: [
    cube(1, 0, 2), cube(2, 0, 2, 'B', '#789abc'), cube(2, 0, 1, 'C', '#101010'),
  ] });
  assert.equal(front.edges.filter((e) => e.kind === 'outline').length, 6);
  assert.equal(front.edges.filter((e) => e.kind === 'part').length, 1);
  const color = renderSvg(front);
  assert.match(color, /#789abc/);
  assert.doesNotMatch(color, /#101010/);
  assert.match(color, /data-kind="part"/);
  const exam = renderSvg(front, 'exam');
  assert.match(exam, /stroke="#000"/);
  assert.doesNotMatch(exam, /part|step|#789abc|#bc7346/);
  assert.equal(projectModel({ blocks: [cube(1, 0, 0), cube(2, 0, 0)] }).front.edges.length, 6);
});

test('水平、竖直台阶边只描一次，保留孔内轮廓', () => {
  const { front } = projectModel({ blocks: [cube(0, 1, 0), cube(1, 1, 1), cube(0, 0, 1), cube(1, 0, 1)] });
  assert.equal(front.edges.filter((e) => e.kind === 'step').length, 2);
  for (const mode of ['exam', 'color']) {
    assert.match(renderSvg(front, mode), /data-kind="step" d="M1 0L1 1M0 1L1 1"/);
  }
  const ring = Array.from({ length: 9 }, (_, i) => cube(i%3, Math.floor(i/3), 1));
  ring.splice(4, 1);
  const grid = projectModel({ blocks: ring }).front;
  assert.equal(grid.edges.length, 16);
  assert.equal(grid.cells[1][1], null);
});

test('拒绝异常字段、重复占位和注入颜色，六连通可选，空模型仍输出 SVG', () => {
  const block = cube(0, 0, 0);
  for (const invalid of [null, {}, { blocks: {} }, { blocks: [], meta: [] }, { blocks: [null] }]) {
    assert.throws(() => projectModel(invalid));
  }
  for (const change of [{ x: -1 }, { y: 64 }, { z: 0.5 }, { partId: '' }, { partId: null },
    { color: '#123' }, { color: '"><script/>' }]) {
    assert.throws(() => projectModel({ blocks: [{ ...block, ...change }] }));
  }
  assert.throws(() => validateModel({ blocks: [block, { ...block, partId: 'B' }] }), /重复/);
  const diagonal = { blocks: [block, cube(1, 1, 0)] };
  validateModel(diagonal);
  assert.throws(() => projectModel(diagonal, { connected: true }), /六连通/);
  validateModel({ blocks: [cube(63, 63, 63, 0)] });
  const blank = projectModel({ blocks: [] }, { connected: true }).top;
  assert.deepEqual(blank.cells, []);
  assert.match(renderSvg(blank), /^<svg .*<\/svg>$/);
});

test('四种预设可连通，增删、清空和换预设可撤回，分支编辑丢弃重做', () => {
  for (const preset of PRESETS) validateModel(preset, { connected: true });
  const block = { x: 0, y: 0, z: 0, ...PARTS[3] };
  const added = edit(initialEditor, { type: 'add', block });
  assert.equal(added.current.blocks.at(-1).partId, 'D');
  assert.equal(edit(added, { type: 'add', block }), added);
  assert.equal(edit(added, { type: 'add', block: { ...block, y: SIZE } }), added);
  const removed = edit(added, { type: 'remove', block });
  assert.deepEqual(removed.current.blocks, initialEditor.current.blocks);
  const cleared = edit(removed, { type: 'clear' });
  assert.equal(cleared.current.blocks.length, 0);
  const loaded = edit(cleared, { type: 'load', preset: PRESETS[2] });
  const back = edit(loaded, { type: 'undo' });
  assert.equal(back.current, cleared.current);
  assert.deepEqual(edit(back, { type: 'redo' }), loaded);
  assert.equal(edit(back, { type: 'add', block }).future.length, 0);
});

const cli = fileURLToPath(new URL('./spatial-kernel.mjs', import.meta.url));
const run = (args, value) => spawnSync(process.execPath, [cli, 'project', ...args], {
  input: JSON.stringify(value), encoding: 'utf8',
});

test('CLI stdin / 文件往返保留元数据，六张 SVG 与内核逐字一致', (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'spatial-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const result = run(['--connected'], model);
  assert.equal(result.status, 0, result.stderr);
  const data = JSON.parse(result.stdout);
  assert.deepEqual(data.model, model);
  assert.deepEqual(data.views, projectModel(model));
  const input = join(dir, 'sample.json');
  writeFileSync(input, JSON.stringify(data.model));
  const written = run(['--input', input, '--out-dir', dir]);
  assert.equal(written.status, 0, written.stderr);
  assert.deepEqual(JSON.parse(readFileSync(join(dir, 'projections.json'), 'utf8')), { model, views: data.views });
  for (const name of Object.keys(VIEWS)) {
    for (const mode of ['color', 'exam']) {
      const svg = readFileSync(join(dir, `${name}.${mode}.svg`), 'utf8');
      assert.equal(svg, data.svg[name][mode]);
      assert.equal(svg, renderSvg(data.views[name], mode));
    }
  }
});

test('CLI 拒绝断开的模型，错误只走 stderr', () => {
  const result = run(['--connected'], { blocks: [cube(1, 2, 0), cube(0, 1, 0)] });
  assert.equal(result.status, 1);
  assert.equal(result.stdout, '');
  assert.match(result.stderr, /六连通/);
});

test('四条 CLI 及自选拼合视角的全部试卷图通过正式 SVG 校验', (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'spatial-exam-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const inputs = [
    ['project', model],
    ['section', { solid: { type: 'cube', size: 2 }, plane: { normal: [1, 1, 1] } }],
    ['unfold', { netId: '3-3-a', rollMoves: ['up', 'left'] }],
    ['assembly', ASSEMBLY_PRESETS[0]],
    ['assembly', ASSEMBLY_PRESETS[2], '--yaw=132', '--pitch=-25'],
  ];
  const files = inputs.flatMap(([command, input, ...args], i) => {
    const out = join(dir, String(i));
    const proc = spawnSync(process.execPath, [cli, command, '--out-dir', out, ...args],
      { input: JSON.stringify(input), encoding: 'utf8' });
    assert.equal(proc.status, 0, proc.stderr);
    const exam = readdirSync(out).filter((name) => name.endsWith('.exam.svg'));
    assert.ok(exam.length);
    return exam.map((name) => join(out, name));
  });
  const check = spawnSync('python3', [fileURLToPath(new URL('./validate-svg.py', import.meta.url))],
    { input: JSON.stringify(files), encoding: 'utf8' });
  assert.equal(check.status, 0, check.stderr);
  assert.deepEqual(JSON.parse(check.stdout), {});
  assert.match(run(['--yaw=15'], model).stderr, /仅适用于 assembly/);
});
