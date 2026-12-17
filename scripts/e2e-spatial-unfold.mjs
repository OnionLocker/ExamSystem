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
  assert.equal(await net.locator('option').count(), 11);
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
  return '截面、立体拼合、11 种展开图、预设、折叠动画和滑杆、相机、相对面和公共边、编辑、双模式 SVG、翻滚闭环、键盘与撤销重置';
});
