import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { join } from 'node:path';
import { PRESETS } from '../src/spatialLab/editor.js';
import { SECTION_PRESETS, SOLIDS } from '../src/spatialLab/sectionPresets.js';
import { projectModel, renderSectionSvg, renderSvg, sectionModel, VIEWS } from '../src/spatialLab/kernel/index.js';

// 可复用本机的 Playwright 安装。只从 5173 取生产静态资源，所有 API 均由本地夹具回答。
const { chromium } = createRequire(import.meta.url)(process.env.PW_MODULE || 'playwright');
const base = 'http://127.0.0.1:5173';

async function svgOf(picture) {
  return picture.evaluate(async (img) => {
    await img.decode();
    if (!img.naturalWidth || !img.clientWidth || !img.src.startsWith('data:image/svg+xml;')) throw Error('missing SVG');
    const xml = decodeURIComponent(img.src.split(',')[1]);
    const doc = new globalThis.DOMParser().parseFromString(xml, 'image/svg+xml');
    if (doc.querySelector('parsererror') || !doc.querySelector('path,ellipse')) throw Error('invalid contour');
    return xml;
  });
}

async function pixels(canvas) {
  return canvas.evaluate(async (el) => {
    await new Promise((resolve) => globalThis.requestAnimationFrame(() => globalThis.requestAnimationFrame(resolve)));
    const ctx = el.getContext('2d');
    if (!ctx || !el.clientWidth || !el.clientHeight) throw Error('empty canvas');
    return el.toDataURL();
  });
}

async function orbit(canvas, mobile) {
  await canvas.scrollIntoViewIfNeeded();
  const page = canvas.page();
  const rect = await canvas.boundingBox();
  const x = rect.x + rect.width / 2, y = rect.y + rect.height / 2;
  if (mobile) {
    const session = await page.context().newCDPSession(page);
    const touch = (type, touchPoints) => session.send('Input.dispatchTouchEvent', { type, touchPoints });
    await touch('touchStart', [{ x, y }]);
    // 模拟手指逐渐停稳再松开，避免瞬时甩动后浏览器吞掉紧接着的点击。
    for (let step = 1; step <= 6; step++) {
      const t = 1 - (1 - step / 6) ** 2;
      await touch('touchMove', [{ x: x + 45 * t, y: y - 20 * t }]);
    }
    await page.waitForTimeout(120);
    await touch('touchEnd', []);
    await session.detach();
  } else {
    await page.mouse.move(x, y);
    await page.mouse.down();
    await page.mouse.move(x + 65, y - 20, { steps: 4 });
    await page.mouse.up();
  }
}

async function exercise(browser, mobile) {
  const viewport = mobile ? { width: 390, height: 844 } : { width: 1440, height: 1050 };
  const context = await browser.newContext({
    viewport, isMobile: mobile, hasTouch: mobile, deviceScaleFactor: mobile ? 2 : 1,
    locale: 'zh-CN', serviceWorkers: 'block',
  });
  const errors = [];
  await context.route('**/*', (route) => {
    const request = route.request();
    const { origin, pathname } = new URL(request.url());
    if (origin === base && pathname.startsWith('/api/')) {
      return route.fulfill({ json: pathname === '/api/auth/check' ? { authed: true } : {} });
    }
    if (origin === base && request.method() === 'GET') return route.continue();
    errors.push('unexpected request ' + pathname);
    return route.abort();
  });
  await context.addInitScript(() => localStorage.setItem('exam_token', 'spatial-fixture'));
  const page = await context.newPage();
  page.setDefaultTimeout(10000);
  page.on('pageerror', (error) => errors.push(error.message));
  page.on('crash', () => errors.push('crash'));
  page.on('console', (msg) => { if (msg.type() === 'error') errors.push(msg.text()); });
  page.on('response', (res) => { if (res.status() >= 400) errors.push(res.status() + ' ' + res.url()); });
  page.on('requestfailed', (req) => errors.push(req.url() + ' ' + req.failure().errorText));
  const click = (locator) => mobile ? locator.tap() : locator.click();
  const button = (name) => page.getByRole('button', { name, exact: true });
  const screenshot = async (name) => {
    if (process.env.SPATIAL_SCREENSHOTS) {
      await page.screenshot({ path: join(process.env.SPATIAL_SCREENSHOTS, viewport.width + '-' + name + '.png'), scale: 'css' });
    }
  };
  try {
    const response = await page.goto(base + '/');
    assert.equal(response.status(), 200);
    assert.deepEqual(await response.body(), await readFile(new URL('../dist/index.html', import.meta.url)));
    await click(page.locator('aside [data-nav-id="spatialLab"]'));
    await click(button('三视图'));
    const preset = PRESETS[1];
    await click(button(preset.name));
    const views = projectModel(preset);
    const frame = Math.max(3, ...Object.values(views).flatMap(({ width, height }) => [width, height]));
    for (const [key, view] of Object.entries(views)) {
      const pic = page.getByRole('img', { name: VIEWS[key].name + '图', exact: true });
      assert.equal(await svgOf(pic), renderSvg(view, 'color', frame));
    }
    await click(button('截面实验'));
    for (const name of [/立体拼合.*即将上线/, /翻滚展开.*即将上线/]) {
      assert.ok(await page.getByRole('button', { name }).isDisabled());
    }
    const lab = page.locator('nav[aria-label="空间工具"]').locator('..');
    assert.ok(await lab.evaluate((el) => el.scrollWidth <= el.clientWidth && el.getBoundingClientRect().right <= globalThis.innerWidth));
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
    await click(button('三视图'));
    assert.equal(await button(preset.name).getAttribute('aria-pressed'), 'true');
    assert.equal(await svgOf(page.getByRole('img', { name: '正视图', exact: true })), renderSvg(views.front, 'color', frame));
    assert.deepEqual(errors, []);
    console.log(`PASS ${viewport.width}×${viewport.height} 三视图、8 种立体、${SECTION_PRESETS.length} 个预设、调平面、剖开、相机、两种 SVG，错误 0`);
  } catch (error) {
    await screenshot('failure');
    console.error({ viewport, errors });
    throw error;
  } finally {
    await context.close();
  }
}

function clickAt(page, mobile, x, y) {
  return mobile ? page.touchscreen.tap(x, y) : page.mouse.click(x, y);
}

const browser = await chromium.launch({ executablePath: process.env.CHROMIUM_PATH });
try {
  console.log('Chromium', browser.version(), base);
  await exercise(browser, false);
  await exercise(browser, true);
} finally {
  await browser.close();
}
