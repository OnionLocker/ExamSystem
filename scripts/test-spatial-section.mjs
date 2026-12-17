import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { planeFromPoints, pointOnPlane, renderSectionSvg, sectionModel } from '../src/spatialLab/kernel/index.js';
import { cross, dot, subtract } from '../src/spatialLab/kernel/plane.js';
import { previewFaces } from '../src/spatialLab/kernel/solids.js';
import { prepareSection } from '../src/spatialLab/drawSection.js';
import { SECTION_PRESETS } from '../src/spatialLab/sectionPresets.js';

const close = (a, b, tolerance = 1e-8) => assert.ok(Math.abs(a - b) <= tolerance, `${a} ≠ ${b}`);
const cut = (type, normal, offset = 0, dimensions = {}) =>
  sectionModel({ solid: { type, ...dimensions }, plane: { normal, offset } });
const up = [0, 1, 0], front = [0, 0, 1];
const cubeHex = { solid: { type: 'cube', size: 2 }, plane: { normal: [1, 1, 1] } };
const conePara = { solid: { type: 'cone', height: 2, radius: 1 }, plane: { normal: [0, 1, 2] } };

function shape(section, name, edges, curves = 0) {
  const { metrics, contours, classicExamValid, classification } = section;
  assert.equal(classification, name);
  assert.equal(metrics.edgeCount, edges);
  assert.equal(metrics.curveCount, curves);
  assert.equal(metrics.vertexCount, curves ? 2 * edges : edges);
  assert.equal(classicExamValid, true);
  assert.ok(metrics.area > 0 && section.hint.length);
  assert.equal(contours.length, 1);
  const points = contours[0];
  assert.equal(new Set(points.map(String)).size, points.length);
  let twiceArea = 0;
  points.forEach(([x, y], i) => {
    const [u, v] = points[(i + 1) % points.length];
    twiceArea += x * v - y * u;
  });
  close(twiceArea / 2, metrics.area, metrics.area * 1e-5);
}

test('正方体可截三、四、五、六边形，正六边形经过六条棱的中点', () => {
  shape(cut('cube', [1, 2, 3], 1.3), '三角形', 3);
  shape(cut('cube', [1, 1, 1], 1), '等腰三角形', 3);
  const rect = cut('cube', [1, 0, 1]);
  shape(rect, '矩形', 4);
  close(rect.metrics.area, 4 * Math.SQRT2);
  shape(cut('cube', [1, 2, 2], 0.4), '梯形', 4);
  shape(cut('cube', [1, 1, 2], 0.55), '五边形', 5);
  const hex = sectionModel(cubeHex);
  shape(hex, '六边形', 6);
  assert.equal(hex.detail, '正六边形');
  close(hex.metrics.area, 3 * Math.sqrt(3));
  for (const p of hex.contours[0]) {
    const lengths = pointOnPlane(hex.basis, p).map(Math.abs).sort((a, b) => a - b);
    lengths.forEach((n, i) => close(n, [0, 1, 1][i]));
  }
});

test('正方体任意截边均对应不同的面，最多六边，含过棱和过顶点的临界位置', () => {
  const seen = new Set();
  for (let x = 0; x <= 4; x++) for (let y = x; y <= 4; y++) for (let z = y || 1; z <= 4; z++) {
    // 对称性允许只测这个象限。枚举所有顶点投影高度及每个相邻高度区间。
    for (let d = 0; d <= x + y + z + 1; d += 0.5) {
      const s = cut('cube', [x, y, z], d / Math.hypot(x, y, z));
      if (!s.classicExamValid) continue;
      const points = s.contours[0].map((p) => pointOnPlane(s.basis, p));
      const faces = new Set();
      points.forEach((p, i) => {
        const next = points[(i + 1) % points.length];
        const axis = p.findIndex((n, k) => Math.abs(Math.abs(n) - 1) < 1e-8 && Math.abs(n - next[k]) < 1e-8);
        assert.notEqual(axis, -1);
        faces.add([axis, Math.sign(p[axis])].join());
      });
      assert.equal(faces.size, points.length);
      assert.ok(points.length <= 6);
      seen.add(points.length);
    }
  }
  assert.deepEqual([...seen].sort(), [3, 4, 5, 6]);
});

test('长方体尺寸、正三棱柱、正四面体与正四棱锥的真实棱和截面', () => {
  close(cut('cuboid', up, 0, { size: [3, 4, 5] }).metrics.area, 15);
  close(cut('triangularPrism', up).metrics.area, Math.sqrt(3));
  shape(cut('triangularPrism', [1, 1, 1]), '五边形', 5);
  const tetra = cut('tetrahedron', up);
  assert.equal(tetra.detail, '等边三角形');
  close(tetra.metrics.area, Math.sqrt(3) / 4);
  const square = cut('squarePyramid', up);
  assert.equal(square.detail, '正方形');
  close(square.metrics.area, 1);
  shape(cut('squarePyramid', front), '等腰三角形', 3);
  for (const type of ['cube', 'triangularPrism', 'tetrahedron', 'squarePyramid', 'cylinder', 'cone', 'frustum']) {
    for (const face of previewFaces({ type })) {
      const [a, b, c] = face;
      assert.ok(dot(cross(subtract(b, a), subtract(c, a)), a) > 0, type);
      if (type === 'tetrahedron') face.forEach((p, i) => close(Math.hypot(...subtract(p, face[(i + 1) % 3])), 2));
    }
  }
});

test('圆柱横切、斜切、过轴纵切，以及一个或两个底面截短的椭圆', () => {
  const circle = cut('cylinder', up, -0.5, { radius: 2 });
  shape(circle, '圆形', 0, 1);
  close(circle.metrics.area, Math.PI * 4);
  const ellipse = cut('cylinder', [0, 2, 1]);
  shape(ellipse, '椭圆', 0, 1);
  close(ellipse.metrics.area, Math.PI * Math.sqrt(5) / 2);
  shape(cut('cylinder', front), '矩形', 4);
  close(cut('cylinder', front, 0.5).metrics.area, 2 * Math.sqrt(3));
  const half = cut('cylinder', [0, 2, 1], 2 / Math.sqrt(5));
  shape(half, '椭圆弓形', 1, 1);
  close(half.metrics.area, ellipse.metrics.area / 2);
  shape(cut('cylinder', [0, 1, 2]), '椭圆弓形', 2, 2);
  shape(cut('cylinder', [0, 1, 1]), '椭圆', 0, 1);
});

test('近竖直的圆柱截线仍是椭圆弧，近相切的薄弓形有解析边界', () => {
  shape(cut('cylinder', [0, 1e-7, 1], 0.25), '椭圆弓形', 2, 2);
  const delta = 1e-5;
  const sliver = cut('cylinder', [0, 1, 1], (2 - delta) / Math.SQRT2);
  shape(sliver, '椭圆弓形', 1, 1);
  const [[left, right], [low, high]] = sliver.metrics.bounds;
  close(right, Math.sqrt(1 - (1 - delta) ** 2), 1e-12);
  close(left, -right, 1e-12);
  close(high - low, delta * Math.SQRT2, 1e-12);
  assert.equal(cut('cylinder', [0, 1, 1], Math.SQRT2).classification, '空截面');
});

test('圆锥的横切圆、完整椭圆、过顶点等腰三角形、平行母线及更陡的截面', () => {
  const circle = cut('cone', up);
  shape(circle, '圆形', 0, 1);
  close(circle.metrics.area, Math.PI / 4);
  shape(cut('cone', [0, 2, 1]), '椭圆', 0, 1);
  shape(cut('cone', [0, 1, 4], 1 / Math.sqrt(17)), '等腰三角形', 3);
  const parabola = sectionModel(conePara);
  shape(parabola, '抛物线弓形', 1, 1);
  close(parabola.metrics.area, Math.sqrt(15) / 2);
  const hyperbola = cut('cone', front, 0.5);
  shape(hyperbola, '双曲线弓形', 1, 1);
  close(hyperbola.metrics.area, 2 * (Math.sqrt(0.75) - 0.25 * Math.acosh(2)));
});

test('圆台过轴与过虚顶点时为等腰梯形，偏轴有双曲线，两底半径可交换', () => {
  for (const radiusTop of [0.5, 1.5]) {
    const axis = cut('frustum', front, 0, { radiusTop });
    shape(axis, '梯形', 4);
    assert.equal(axis.detail, '等腰梯形');
    close(axis.metrics.area, (radiusTop + 1) * 2);
  }
  shape(cut('frustum', [0, 1, 5], 3 / Math.sqrt(26)), '梯形', 4);
  shape(cut('frustum', front, 0.25), '双曲线弓形', 2, 2);
  shape(cut('frustum', front, 0.75), '双曲线弓形', 1, 1);
  shape(cut('frustum', front, 0, { radiusTop: 1 }), '矩形', 4);
});

test('角度、法向和反向法向得到同一面积，三点平面右手正交且可还原空间点', () => {
  const solid = { type: 'cube' };
  const a = sectionModel({ solid, plane: { yaw: 45, pitch: Math.asin(1 / Math.sqrt(3)) * 180 / Math.PI } });
  assert.equal(a.detail, '正六边形');
  close(cut('cone', [1, 2, 4], 0.15).metrics.area, cut('cone', [-3, -6, -12], -0.15).metrics.area);
  const points = [[0, 0.2, 0], [1, 0.3, 0], [0, 0.2, -1]];
  const s = sectionModel({ solid, plane: { points } });
  assert.deepEqual(s.plane, planeFromPoints(...points));
  const { u, v } = s.basis;
  close(Math.hypot(...u), 1);
  close(Math.hypot(...v), 1);
  close(dot(u, v), 0);
  close(dot(cross(u, v), s.plane.normal), 1);
  for (const p of [...points, ...s.contours[0].map((p) => pointOnPlane(s.basis, p))]) {
    close(dot(p, s.plane.normal), s.plane.offset);
  }
});

test('曲面轮廓严格成对镜像，所有采样点均落在截平面、实体表面和上下底界内', () => {
  for (const [type, top] of [['cylinder', 1], ['cone', 0], ['frustum', 0.5]]) {
    for (const pitch of [-90, -60, -28, -1, 0, 1, 25, 45, 85, 90]) {
      for (const offset of [-0.98, 0, 0.41, 0.99999]) {
        const s = sectionModel({ solid: { type }, plane: { pitch, yaw: 123, offset } });
        const points = s.contours[0] ?? [];
        const keys = new Set(points.map(String));
        for (const [x, y] of points) {
          assert.ok(keys.has(String([-x, y])));
          const p = pointOnPlane(s.basis, [x, y]);
          close(dot(p, s.plane.normal), offset);
          assert.ok(Math.abs(p[1]) <= 1 + 1e-10);
          close(Math.hypot(p[0], p[2]), 1 + (top - 1) * (p[1] + 1) / 2);
        }
      }
    }
  }
});

test('相离、相切于一点或一条线都为空，贴面时保留轮廓但不是有效内截面', () => {
  for (const s of [cut('cube', up, 5), cut('cube', [1, 1, 1], Math.sqrt(3)),
    cut('cube', [1, 1, 0], Math.sqrt(2)), cut('cylinder', front, 1), cut('cone', up, 1),
    cut('cone', [0, 1, 2], 1 / Math.sqrt(5)), cut('frustum', up, -2)]) {
    assert.equal(s.classification, '空截面');
    assert.equal(s.classicExamValid, false);
    assert.deepEqual(s.contours, []);
    assert.equal(s.metrics.area, 0);
    assert.doesNotMatch(renderSectionSvg(s), /path|NaN|Infinity/);
  }
  for (const s of [cut('cube', up, -1), cut('cylinder', up, 1), cut('cone', up, -1)]) {
    assert.equal(s.classicExamValid, false);
    assert.ok(s.metrics.area > 0);
  }
});

test('拦截退化法向、共线点、冲突的平面定义和无效尺寸', () => {
  for (const plane of [{}, { normal: [0, 0, 0] }, { normal: [0, 0] }, { yaw: NaN },
    { normal: up, pitch: 20 }, { normal: up, offset: Infinity }, { points: [up, up, front] },
    { points: [front, [0, 0, 0], [0, 0, 2]] }]) {
    assert.throws(() => sectionModel({ solid: { type: 'cone' }, plane }));
  }
  for (const solid of [{}, { type: 'cube', size: 0 }, { type: 'cone', radius: -1 },
    { type: 'cuboid', size: [1, 2] }, { type: 'frustum', radiusTop: '2' }]) {
    assert.throws(() => sectionModel({ solid, plane: { normal: up } }));
  }
  assert.throws(() => renderSectionSvg(sectionModel(cubeHex), 'unknown'));
});

test('全部经典切法保留临界角，三维剖开只留下负半空间，切口与二维逐点对应', () => {
  const expected = ['正六边形', '等腰梯形', '五边形', '三角形', '矩形', '五边形', '等边三角形',
    '等腰三角形', '椭圆', '椭圆弓形', '椭圆', '抛物线弓形', '双曲线弓形', '等腰三角形', '等腰梯形'];
  assert.equal(SECTION_PRESETS.length, expected.length);
  SECTION_PRESETS.forEach(({ solid, yaw, tilt, offset, label }, i) => {
    const result = sectionModel({ solid, plane: { yaw, pitch: 90 - tilt, offset } });
    assert.equal(result.detail || result.classification, expected[i], label);
    assert.ok(result.classicExamValid);
    const { contour, surfaces, tips, plane } = prepareSection(result, true);
    assert.equal(contour.length, result.contours[0].length);
    contour.forEach((p, j) => {
      close(dot(p, plane.normal), offset);
      close(dot(p, result.basis.u), result.contours[0][j][0]);
      close(dot(p, result.basis.v), result.contours[0][j][1]);
    });
    for (const p of [...surfaces.flatMap((f) => f.points), ...tips]) {
      assert.ok(dot(p, plane.normal) <= offset + 1e-10, label);
    }
  });
});

test('section CLI 标准输入、文件和两种 SVG 与共享内核一致，失败只写 stderr', (t) => {
  const cli = fileURLToPath(new URL('./spatial-kernel.mjs', import.meta.url));
  const run = (input, ...args) => spawnSync(process.execPath, [cli, 'section', ...args], { input, encoding: 'utf8' });
  const dir = mkdtempSync(join(tmpdir(), 'spatial-section-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  for (const sample of [cubeHex, conePara]) {
    const stdin = run(JSON.stringify(sample));
    assert.equal(stdin.status, 0, stdin.stderr);
    const { svg, ...section } = JSON.parse(stdin.stdout);
    assert.deepEqual(section, JSON.parse(JSON.stringify(sectionModel(sample))));
    const file = join(dir, 'input.json');
    writeFileSync(file, JSON.stringify(sample));
    const output = run('', '--input', file, '--out-dir', dir);
    assert.equal(output.status, 0, output.stderr);
    assert.deepEqual(JSON.parse(readFileSync(join(dir, 'section.json'))), section);
    for (const mode of ['color', 'exam']) {
      assert.equal(readFileSync(join(dir, `section.${mode}.svg`), 'utf8'), svg[mode]);
      assert.equal(svg[mode], renderSectionSvg(section, mode));
    }
    assert.match(svg.exam, /stroke="#000"/);
    assert.doesNotMatch(svg.exam, /circle|#195e56|#94cabe/);
    assert.match(svg.color, /#94cabe/);
  }
  const failed = run('{"solid":{"type":"cone"},"plane":{"normal":[0,0,0]}}');
  assert.equal(failed.status, 1);
  assert.equal(failed.stdout, '');
  assert.match(failed.stderr, /法向/);
});
