import assert from 'node:assert/strict';
import { SECTION_PRESETS, SOLIDS } from '../src/spatialLab/sectionPresets.js';
import { renderSectionSvg, sectionModel } from '../src/spatialLab/kernel/index.js';
import { clickAt, orbit, pixels, runSpatial, svgOf } from './spatial-browser.mjs';

await runSpatial(async ({ page, mobile, click, button, screenshot }) => {
  const canvas = page.locator('canvas[aria-label^="三维截面"]');
  const panel = page.getByRole('region', { name: '截面结果' });
  const image = panel.getByRole('img');
  const picker = page.getByRole('combobox', { name: '经典切法' });
  const check = async ({ solid, yaw, tilt, offset }, mode = 'color') => {
    const result = sectionModel({ solid, plane: { yaw, pitch: 90 - tilt, offset } });
    await panel.getByText(result.detail || result.classification, { exact: true }).waitFor();
    assert.equal(await svgOf(image), renderSectionSvg(result, mode));
  };
  await check(SECTION_PRESETS[0]);
  await screenshot('hexagon');
  for (const { name } of SOLIDS) {
    await click(button(name));
    assert.equal(await button(name).getAttribute('aria-pressed'), 'true');
  }
  for (const p of SECTION_PRESETS) {
    await picker.selectOption({ label: p.label });
    await check(p);
  }
  const parabola = SECTION_PRESETS.find((p) => p.label.includes('抛物线'));
  await picker.selectOption({ label: parabola.label });
  await check(parabola);
  const slider = page.getByRole('slider', { name: '偏移量' });
  const before = await svgOf(image);
  await slider.scrollIntoViewIfNeeded();
  const box = await slider.boundingBox();
  await clickAt(page, mobile, box.x + box.width * 0.55, box.y + box.height / 2);
  const offset = Number(await slider.inputValue());
  assert.ok(offset > 0 && offset < 0.4);
  await check({ ...parabola, offset });
  assert.notEqual(await svgOf(image), before);
  await click(button('黑白线稿'));
  await check({ ...parabola, offset }, 'exam');
  await click(button('彩色'));
  await picker.selectOption({ label: parabola.label });
  await canvas.scrollIntoViewIfNeeded();
  const original = await pixels(canvas);
  await screenshot('parabola');
  const toggle = page.getByRole('switch', { name: '剖开查看内部' });
  await click(toggle);
  assert.equal(await toggle.getAttribute('aria-checked'), 'true');
  const sliced = await pixels(canvas);
  assert.ok(sliced !== original, 'cutaway must change canvas');
  await check(parabola);
  await screenshot('sliced');
  await orbit(canvas, mobile);
  assert.ok(await pixels(canvas) !== sliced, 'orbit');
  await click(button('重置相机'));
  assert.ok(await pixels(canvas) === sliced, 'reset after orbit');
  await click(button('放大'));
  assert.ok(await pixels(canvas) !== sliced, 'zoom');
  await click(button('重置相机'));
  assert.ok(await pixels(canvas) === sliced, 'reset');
  await click(button('正对截面'));
  assert.ok(await pixels(canvas) !== sliced, 'front view');
  await click(toggle);
  await click(button('水平切'));
  await panel.getByText('圆形', { exact: true }).waitFor();
  await click(button('侧面切'));
  await panel.getByText('等腰三角形', { exact: true }).waitFor();
  return `8 种立体、${SECTION_PRESETS.length} 个预设、调平面、剖开、相机、两种 SVG`;
});
