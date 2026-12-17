import assert from 'node:assert/strict';
import { ASSEMBLY_PRESETS } from '../src/spatialLab/assemblyPresets.js';
import { SECTION_PRESETS } from '../src/spatialLab/sectionPresets.js';
import {
  assemblyViews, renderAssemblySvg, renderSectionSvg, sectionModel, solveAssembly, validatePlacement,
} from '../src/spatialLab/kernel/index.js';
import { clickAt, orbit, pixels, runSpatial, svgOf } from './spatial-browser.mjs';

await runSpatial(async ({ page, lab, mobile, click, button, screenshot }) => {
  const { label, solid, yaw, tilt, offset } = SECTION_PRESETS[1];
  const cut = page.getByRole('combobox', { name: '经典切法' });
  await cut.selectOption({ label });
  const section = sectionModel({ solid, plane: { yaw, pitch: 90 - tilt, offset } });
  const sectionImage = page.getByRole('region', { name: '截面结果' }).getByRole('img');
  assert.equal(await svgOf(sectionImage), renderSectionSvg(section));
  await click(button('立体拼合'));

  const picker = page.getByRole('combobox', { name: '拼合预设' });
  const canvas = page.locator('canvas[aria-label^="三维拼合"]');
  const slider = page.getByRole('slider', { name: '爆炸拆解' });
  const status = page.getByRole('region', { name: '拼合操作' }).getByRole('status');
  const panel = page.getByRole('region', { name: '拼合图解' });
  const image = (name) => panel.getByRole('img', { name, exact: true });
  const check = async (puzzle, placements, mode = 'color') => {
    const validation = validatePlacement({ ...puzzle, placements });
    const views = assemblyViews({ ...puzzle, validation });
    const labels = { target: '目标立体', assembled: '当前拼合', exploded: '拆解图' };
    for (const [id, blocks] of Object.entries(views)) {
      const img = image(labels[id] ?? id.replace('piece-', '部件 '));
      assert.equal(await svgOf(img), renderAssemblySvg(blocks, mode), id);
    }
    assert.ok(await lab.evaluate((el) => el.scrollWidth <= el.clientWidth && el.getBoundingClientRect().right <= globalThis.innerWidth));
  };

  const first = ASSEMBLY_PRESETS[0];
  assert.equal(await picker.inputValue(), first.name);
  await check(first, first.placements);
  const initial = await pixels(canvas);
  await screenshot('assembly');
  assert.equal(await status.textContent(), '未覆盖 4 格');
  await click(button('绕 Z 轴旋转 90°'));
  assert.match(await status.textContent(), /碰撞 1 格/);
  assert.ok(await pixels(canvas) !== initial);
  await click(button('重置部件'));
  await click(button('−X'));
  assert.match(await status.textContent(), /越界 3 格/);
  await screenshot('outside');
  await click(button('+X'));
  assert.equal(await status.textContent(), '未覆盖 4 格');
  await click(button('选择部件 B'));
  await click(button('取出'));
  assert.equal(await status.textContent(), '未覆盖 8 格');
  await click(button('放入部件 B'));
  await click(button('重置拼图'));
  assert.ok(await pixels(canvas) === initial);
  await orbit(canvas, mobile);
  assert.ok(await pixels(canvas) !== initial);
  await click(button('重置相机'));
  assert.ok(await pixels(canvas) === initial);

  // 亲手完成第一题。C 的初始 T 形绕 Z 轴转三次后沿 +Z 向前一格。
  await click(button('放入部件 C'));
  for (let n = 0; n < 3; n++) await click(button('绕 Z 轴旋转 90°'));
  await click(button('+Z'));
  assert.equal(await status.textContent(), '已完成');
  await click(button('重置拼图'));
  for (const [i, puzzle] of ASSEMBLY_PRESETS.entries()) {
    await picker.selectOption({ label: puzzle.name });
    await check(puzzle, puzzle.placements);
    for (const { pieceId } of puzzle.fixed) assert.ok(await button('固定部件 ' + pieceId).isDisabled());
    await click(button('一键拼合'));
    if (i === 3) {
      assert.match(await status.textContent(), /无解.*镜像/);
      await check(puzzle, puzzle.placements);
      await screenshot('mirror');
      continue;
    }
    assert.equal(await status.textContent(), '已完成', puzzle.name);
    const fixed = [...puzzle.fixed, ...puzzle.placements];
    const [solution] = solveAssembly({ ...puzzle, fixed, maxSolutions: 1 });
    await check(puzzle, solution);
    if (i !== 0) continue;
    const solved = await pixels(canvas);
    await screenshot('solved');
    await slider.scrollIntoViewIfNeeded();
    const box = await slider.boundingBox();
    await clickAt(page, mobile, box.x + box.width * 0.8, box.y + box.height / 2);
    assert.ok(Number(await slider.inputValue()) > 70);
    assert.ok(await pixels(canvas) !== solved);
    assert.equal(await status.textContent(), '已完成');
    await screenshot('exploded');
    await click(button('黑白线稿'));
    await check(puzzle, solution, 'exam');
    await screenshot('exam');
    await click(button('彩色'));
    await check(puzzle, solution);
    await click(button('截面实验'));
    assert.equal(await cut.inputValue(), label);
    assert.equal(await svgOf(sectionImage), renderSectionSvg(section));
    await click(button('立体拼合'));
    assert.ok(Number(await slider.inputValue()) > 70);
    assert.equal(await status.textContent(), '已完成');
  }
  return `截面实验、${ASSEMBLY_PRESETS.length} 个拼合预设、手动拼合、碰撞和越界、相机、固定块、镜像无解、自动求解、拆解及两种 SVG`;
});
