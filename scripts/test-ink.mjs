import assert from 'node:assert/strict';
import { canvasScale } from '../src/aiPractice/ink.js';

assert.equal(canvasScale(1200, 800, 2), 2);
assert.equal(canvasScale(600, 2400, 1), 1);
for (const [w, h] of [[1200, 8000], [600, 30000]]) {
  const scale = canvasScale(w, h, 2);
  assert.ok(w * h * scale ** 2 <= 16_000_001);
  assert.ok(scale > 0 && scale < 2);
}
console.log('Long-paper bitmap budget and ordinary screen resolution passed.');
