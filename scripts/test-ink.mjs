import assert from 'node:assert/strict';
import { canvasScale, canvasWindow, paintStroke } from '../src/aiPractice/ink.js';

assert.equal(canvasScale(1200, 800, 2), 2);
assert.equal(canvasScale(600, 2400, 1), 1);
for (const [w, h] of [[1200, 8000], [600, 30000], [600, 200000], [1000, 500000]]) {
  const scale = canvasScale(w, h, 2);
  assert.ok(w * h * scale ** 2 <= 16_000_001);
  assert.ok(scale > 0 && scale < 2);
  assert.ok(Math.max(w, h) * scale <= 32767, 'very long conversations must fit the canvas dimension limit');
}
console.log('Long-paper bitmap budget and ordinary screen resolution passed.');

for (const paperHeight of [5000, 50000, 500000]) {
  const { top, height } = canvasWindow(-2000, paperHeight, 80, 900);
  assert.equal(top, 1952);
  assert.equal(height, 1076);
  assert.equal(canvasScale(1360, height, 2), 2, 'long conversations must retain the screen pixel density');
}
assert.deepEqual(canvasWindow(80, 50000, 80, 900), { top: 0, height: 948 });
assert.deepEqual(canvasWindow(-49000, 50000, 80, 900), { top: 48952, height: 1048 });
assert.deepEqual(canvasWindow(1000, 50000, 80, 900), { top: 0, height: 28 });
console.log('Visible-paper window keeps high DPI at the start, middle and end of long conversations.');

const render = (stroke, min = 1.2, max = 7) => {
  const marks = [];
  const ctx = {
    globalAlpha: 1,
    save() {}, restore() {}, beginPath() {}, moveTo() {}, lineTo() {}, quadraticCurveTo() {},
    arc(_x, _y, radius) { marks.push({ radius }); },
    stroke() { marks.push({ color: this.strokeStyle, width: this.lineWidth, alpha: this.globalAlpha, composite: this.globalCompositeOperation }); },
    fill() { marks.push({ color: this.fillStyle, alpha: this.globalAlpha, composite: this.globalCompositeOperation }); },
  };
  paintStroke(ctx, stroke, 800, min, max);
  return marks;
};
const pts = [[0.1, 0.1, 0.3], [0.3, 0.2, 0.6]];
const saved = { k: 'pen', c: '#dc2626', minW: 2, maxW: 12, pts };
assert.deepEqual(render(saved), render(saved, 8, 40), 'changing the current brush cannot change saved stroke widths');
assert.equal(render(saved)[0].color, '#dc2626');
assert.ok(render(saved)[0].width > render({ k: 'pen', c: '#1a1a1a', pts })[0].width);
assert.equal(render({ k: 'hl', c: '#eab308', width: 30, pts })[0].width, 30);
assert.equal(render({ k: 'hl', c: '#eab308', width: 30, pts })[0].alpha, 0.32);
assert.equal(render({ k: 'er', width: 9, pts })[0].width, 9);
assert.equal(render({ k: 'er', width: 9, pts })[0].composite, 'destination-out');
assert.equal(render({ k: 'hl', c: '#8d7348', pts })[0].width, 16, 'legacy highlighter width stays unchanged');
assert.equal(render({ k: 'er', pts })[0].width, 28, 'legacy eraser width stays unchanged');
assert.equal(render({ k: 'er', width: 10, pts: pts.slice(0, 1) })[0].radius, 5);
console.log('Per-stroke pen/highlighter/eraser styles and legacy rendering passed.');
