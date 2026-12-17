import assert from 'node:assert/strict';
import { ASSEMBLY_PRESETS } from '../src/spatialLab/assemblyPresets.js';
import { SECTION_PRESETS } from '../src/spatialLab/sectionPresets.js';
import { UNFOLD_PRESETS } from '../src/spatialLab/unfoldPresets.js';
import {
  STANDARD_NETS, assemblyViews, renderAssemblySvg, renderCubeSvg, renderNetSvg, renderRollSvg,
  renderSectionSvg, rollCube, sectionModel, unfoldModel, validatePlacement,
} from '../src/spatialLab/kernel/index.js';
import { clickAt, orbit, pixels, runSpatial, svgOf } from './spatial-browser.mjs';

await runSpatial(async ({ page, lab, mobile, click, button, screenshot }) => {
  const select = (name) => page.getByRole('combobox', { name, exact: true });
  const image = (name) => page.getByRole('img', { name, exact: true });
  const fit = async () => assert.ok(await lab.evaluate((el) =>
    el.scrollWidth <= el.clientWidth && el.getBoundingClientRect().right <= globalThis.innerWidth));
  const { label, solid, yaw, tilt, offset } = SECTION_PRESETS[1];
  await select('经典切法').selectOption({ label });
  const section = sectionModel({ solid, plane: { yaw, pitch: 90 - tilt, offset } });
  const sectionImage = page.getByRole('region', { name: '截面结果' }).getByRole('img');
  assert.equal(await svgOf(sectionImage), renderSectionSvg(section));
  await click(button('立体拼合'));
  const puzzle = ASSEMBLY_PRESETS[1];
  await select('拼合预设').selectOption({ label: puzzle.name });
  const blocks = assemblyViews({ ...puzzle, validation: validatePlacement(puzzle) });
  assert.equal(await svgOf(image('目标立体')), renderAssemblySvg(blocks.target));

  await click(button('翻滚展开'));
  const net = select('标准展开图'), preset = select('图案预设');
  const canvas = page.locator('canvas[aria-label^="三维折纸盒"]');
  const slider = page.getByRole('slider', { name: '折叠进度' });
  const check = async (cube, mode = 'color', highlight) => {
    assert.equal(await svgOf(image('平面展开图')), renderNetSvg(cube, mode, highlight));
    assert.equal(await svgOf(image('折叠效果')), renderCubeSvg(cube, mode, highlight));
    await fit();
  };
  await screenshot('unfold');
  assert.equal(await net.locator('optgroup').count(), 4);
  assert.equal(await net.locator('optgroup option').count(), 11);
  assert.equal(await net.locator('option[value="custom"]').textContent(), '自由编辑 / 自定义');
  const { patterns } = UNFOLD_PRESETS[0], netId = STANDARD_NETS[0].id;
  const cube = unfoldModel({ netId, patterns });
  for (const { id } of STANDARD_NETS) {
    await net.selectOption(id);
    await check(unfoldModel({ netId: id, patterns }));
  }
  await net.selectOption(netId);
  for (const p of UNFOLD_PRESETS) {
    await preset.selectOption(p.name);
    await check(unfoldModel({ netId, patterns: p.patterns }));
  }
  await preset.selectOption(UNFOLD_PRESETS[0].name);
  const original = await pixels(canvas);
  await slider.scrollIntoViewIfNeeded();
  const box = await slider.boundingBox();
  await clickAt(page, mobile, box.x + box.width * 0.68, box.y + box.height / 2);
  const percent = Number(await slider.inputValue());
  assert.ok(percent > 55 && percent < 85);
  assert.ok(await pixels(canvas) !== original);
  await click(button('折叠'));
  await button('展开').waitFor();
  assert.equal(await slider.inputValue(), '100');
  const folded = await pixels(canvas);
  assert.ok(folded !== original);
  await screenshot('folded');
  await orbit(canvas, mobile);
  assert.ok(await pixels(canvas) !== folded);
  await click(button('重置相机'));
  assert.ok(await pixels(canvas) === folded);
  await click(button('编辑面 A'));
  await canvas.scrollIntoViewIfNeeded();
  const rect = await canvas.boundingBox();
  await clickAt(page, mobile, rect.x + rect.width * 0.41, rect.y + rect.height * 0.58);
  assert.equal(await button('编辑面 C').getAttribute('aria-pressed'), 'true');
  await click(button('展开'));
  await page.waitForFunction(() => globalThis.document.querySelector('input[aria-label="折叠进度"]').value === '0');
  assert.ok(await pixels(canvas) !== folded);
  await click(button('A ↔ F'));
  await check(cube, 'color', { pair: ['A', 'F'] });
  const edges = select('公共边');
  assert.equal(await edges.locator('option').count(), 13);
  await edges.selectOption('0');
  await check(cube, 'color', { edge: cube.sharedEdges[0] });
  await screenshot('seam');
  await click(button('编辑面 A'));
  await select('面图案').selectOption('arrow');
  await click(button('图案顺时针旋转 90°'));
  const edited = unfoldModel({ netId, patterns: { ...patterns, A: { type: 'arrow', rotation: 2 } } });
  await check(edited);
  await click(button('黑白线稿'));
  await check(edited, 'exam');
  await screenshot('exam');
  await click(button('彩色'));
  await check(edited);
  await click(button('六面体翻滚'));
  const grid = page.getByLabel('三维翻滚网格');
  const trace = rollCube(edited, ['right', 'down', 'left', 'up']);
  async function checkStep(i, mode = 'color') {
    const s = trace[i];
    await page.getByText(`第 ${i} 步 · (${s.gx}, ${s.gz})`, { exact: true }).waitFor();
    const readout = page.getByRole('status', { name: '当前朝向' });
    assert.equal(await readout.textContent(), `顶面${s.top}底面${s.bottom}前面${s.front}`);
    assert.equal(await page.getByRole('list', { name: '翻滚记录' }).getByRole('listitem').count(), i + 1);
    assert.equal(await svgOf(image('翻滚路径')), renderRollSvg(trace.slice(0, i + 1), mode));
    await fit();
  }
  await checkStep(0);
  const start = await pixels(grid);
  for (const [i, direction] of ['右', '下', '左', '上'].entries()) {
    await click(button(`向${direction}翻滚`));
    await checkStep(i + 1);
  }
  await page.waitForTimeout(340);
  assert.ok(await pixels(grid) !== start);
  await screenshot('roll-loop');
  await click(button('黑白线稿'));
  await checkStep(4, 'exam');
  await click(button('彩色'));
  await click(button('撤销'));
  await checkStep(3);
  await page.keyboard.press('ArrowUp');
  await checkStep(4);
  await click(button('立体拼合'));
  await page.keyboard.press('ArrowUp');
  assert.equal(await select('拼合预设').inputValue(), puzzle.name);
  await click(button('翻滚展开'));
  await checkStep(4);
  await click(button('重置'));
  await checkStep(0);
  assert.ok(await button('撤销').isDisabled());
  assert.ok(await pixels(grid) === start);
  await click(button('折拆纸盒'));
  await check(edited);

  const cw = button('对照图案顺时针旋转 90°'), ccw = button('对照图案逆时针旋转 90°');
  const degrees = button('图案顺时针旋转 90°');
  const status = page.getByRole('status', { name: '展开图校验' });
  async function chooseFace(id, model = edited) {
    const face = button('对照面 ' + id);
    // 按实际图纸坐标点 SVG 的格心，独立检查按钮在等比缩放后是否仍覆盖正确的面。
    const picture = image('平面展开图');
    await picture.scrollIntoViewIfNeeded();
    const bounds = await picture.boundingBox();
    const xs = model.faces.map((f) => f.x), ys = model.faces.map((f) => f.y);
    const { x, y } = model.faces.find((f) => f.id === id);
    const unit = await picture.evaluate((img) => 100 * Math.min(img.clientWidth / img.naturalWidth, img.clientHeight / img.naturalHeight));
    await clickAt(page, mobile,
      bounds.x + bounds.width / 2 + (x - (Math.min(...xs) + Math.max(...xs)) / 2) * unit,
      bounds.y + bounds.height / 2 + (y - (Math.min(...ys) + Math.max(...ys)) / 2) * unit);
    assert.equal(await face.getAttribute('aria-pressed'), 'true');
    assert.equal(await button('编辑面 ' + id).getAttribute('aria-pressed'), 'true');
  }
  for (const id of 'ABCDEF') await chooseFace(id);
  await chooseFace('C');
  await click(ccw);
  assert.equal(await degrees.textContent(), '270°');
  const changed = { ...patterns, A: { type: 'arrow', rotation: 2 } };
  await check(unfoldModel({ netId, patterns: { ...changed, C: { type: 'arrow', rotation: 3 } } }));
  await click(cw);
  await check(edited);

  // 从另一组模板进入，验证布局和图案都沿用当前值。
  await net.selectOption('3-3-a');
  await net.selectOption('custom');
  assert.match(await status.textContent(), /3-3 · a/);
  await check(unfoldModel({ netId: '3-3-a', patterns: changed }));
  await net.selectOption(netId);
  await net.selectOption('custom');
  assert.match(await status.textContent(), /1-4-1 · a/);
  await check(edited);
  const layout = (id) => button('布局面 ' + id);
  async function moveF(row, col) {
    await click(layout('F'));
    assert.equal(await layout('F').getAttribute('aria-pressed'), 'true');
    await click(button(`空格 ${row} 行 ${col} 列`));
    await fit();
  }
  async function invalid(reason) {
    assert.ok(await status.isVisible());
    assert.match(await status.textContent(), reason);
    assert.ok(await button('折叠').isDisabled());
    assert.ok(await slider.isDisabled());
    assert.ok(await button('六面体翻滚').isDisabled());
    assert.equal(await slider.inputValue(), '0');
    assert.equal(await canvas.count(), 0);
    assert.equal(await image('折叠效果').count(), 0);
  }
  await click(button('折叠'));
  await button('暂停').waitFor();
  await moveF(6, 6);
  await invalid(/存在不连通面块/);
  await screenshot('custom-disconnected');
  await moveF(2, 2);
  await invalid(/铰链姿态冲突/);
  await moveF(3, 6);
  await invalid(/折叠时面片重叠/);
  await moveF(4, 3);
  assert.match(await status.textContent(), /1-4-1 · a/);
  assert.ok(await button('折叠').isEnabled() && await slider.isEnabled());
  await check(edited);

  // 交换 A、F 后轮廓不变，折叠结果必须使用交换后的面号。
  await click(layout('A'));
  await click(layout('F'));
  const swapped = STANDARD_NETS[0].cells.map((p) => p.id === 'A' || p.id === 'F' ? { ...p, y: 2 - p.y } : p);
  assert.match(await status.textContent(), /1-4-1 · a/);
  await check(unfoldModel({ cells: swapped, patterns: changed }));
  await click(button('还原布局'));
  await moveF(4, 4);
  assert.match(await status.textContent(), /1-4-1 · b/);
  const cells = STANDARD_NETS[1].cells;
  const custom = unfoldModel({ cells, patterns: changed });
  await check(custom);
  await slider.scrollIntoViewIfNeeded();
  const bar = await slider.boundingBox();
  await clickAt(page, mobile, bar.x + bar.width * 0.4, bar.y + bar.height / 2);
  const progress = await slider.inputValue();
  assert.ok(Number(progress) > 25 && Number(progress) < 55);
  await click(layout('A'));
  await chooseFace('A', custom);
  await chooseFace('C', custom);
  assert.equal(await select('面图案').inputValue(), 'arrow');
  const beforeTurn = await pixels(canvas);
  await click(cw);
  assert.equal(await degrees.textContent(), '90°');
  assert.equal(await slider.inputValue(), progress);
  assert.equal(await layout('C').getAttribute('aria-pressed'), 'false');
  assert.equal(await layout('A').getAttribute('aria-pressed'), 'true');
  await check(unfoldModel({ cells, patterns: { ...changed, C: { type: 'arrow', rotation: 1 } } }));
  assert.ok(await pixels(canvas) !== beforeTurn);
  await screenshot('custom-rotated');
  await click(ccw);
  assert.equal(await degrees.textContent(), '0°');
  assert.ok(await pixels(canvas) === beforeTurn);
  await check(custom);
  await click(layout('A'));
  await click(button('折叠'));
  await button('展开').waitFor();
  assert.equal(await slider.inputValue(), '100');
  assert.ok(await pixels(canvas) !== beforeTurn);
  await screenshot('custom-folded');
  await click(button('六面体翻滚'));
  await click(button('向右翻滚'));
  assert.equal(await svgOf(image('翻滚路径')), renderRollSvg(rollCube(custom, ['right'])));
  await click(button('折拆纸盒'));
  await check(custom);
  return '截面、立体拼合、11 种展开图、预设、折叠动画和滑杆、相机、相对面和公共边、编辑、双模式 SVG、翻滚闭环、键盘与撤销重置、自由移动与交换、三类无效布局及修复、单面双向旋转与画布同步';
});
