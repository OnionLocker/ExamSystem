import { Vector3 } from 'three';
import { SIZE } from './editor.js';
import { VIEWS } from './kernel/index.js';
import { blockKey } from './kernel/model.js';

const ISO = { eye: [-1, 1, 1], up: [0, 1, 0] };
export const TARGET = new Vector3(SIZE / 2, 1.5, SIZE / 2);

export function setView(camera, id) {
  const { eye, up } = id === 'iso' ? ISO : VIEWS[id];
  camera.position.fromArray(eye).setLength(24).add(TARGET);
  camera.up.fromArray(up);
  camera.lookAt(TARGET);
  // 俯视时屏幕向上为 −Z。锁定该姿态后，下一次自由旋转仍绕世界 Y 轴。
  camera.up.set(0, 1, 0);
  camera.zoom = 1;
  camera.updateMatrixWorld();
}

// 固定底板中心，堆高时为顶层留出空间。缩放独立于窗口尺寸。
export function fitView(camera, width, height, blocks) {
  camera.updateMatrixWorld();
  const up = new Vector3().setFromMatrixColumn(camera.matrixWorld, 1);
  const right = new Vector3().setFromMatrixColumn(camera.matrixWorld, 0);
  const floor = (Math.abs(up.x) + Math.abs(up.z)) * SIZE / 2;
  const bottom = -floor - TARGET.y * up.y;
  let top = floor - TARGET.y * up.y;
  for (const { x, y, z } of blocks) {
    const center = new Vector3(x + 0.5, y + 0.5, z + 0.5).sub(TARGET);
    top = Math.max(top, center.dot(up) + floor / SIZE + up.y / 2);
  }
  const mid = (bottom + top) / 2;
  const span = SIZE * (Math.abs(right.x) + Math.abs(right.z));
  const unit = Math.min(width / (span + 1), height / (Math.max(top - bottom, 4) + 1));
  camera.left = -width / (2 * unit);
  camera.right = -camera.left;
  camera.bottom = mid - height / (2 * unit);
  camera.top = mid + height / (2 * unit);
  camera.updateProjectionMatrix();
}

// 在正交视角下，同一条射线穿过的整数格沿三个轴都单调，按格心深度即可从远到近绘制。
// 三维场景只生成可见面，右侧的三张 SVG 统一由 kernel.projectModel / renderSvg 生成。
export function sceneFaces(camera, blocks) {
  const eye = camera.position.clone().sub(TARGET).normalize();
  const faces = [];
  const horizontal = (x, y, z) => [[x, y, z], [x + 1, y, z], [x + 1, y, z + 1], [x, y, z + 1]];
  const occupied = new Set(blocks.map(blockKey));
  const empty = (x, y, z) => !occupied.has(blockKey({ x, y, z }));
  if (eye.y > 1e-5) {
    for (let x = 0; x < SIZE; x++) {
      for (let z = 0; z < SIZE; z++) {
        if (empty(x, 0, z)) faces.push({ points: horizontal(x, 0, z), target: { x, y: 0, z } });
      }
    }
  }
  const depth = ({ x, y, z }) => x * eye.x + y * eye.y + z * eye.z;
  const dx = Math.sign(eye.x), dz = Math.sign(eye.z);
  for (const block of [...blocks].sort((a, b) => depth(a) - depth(b))) {
    const { x, y, z } = block;
    if (Math.abs(eye.x) > 1e-5 && empty(x + dx, y, z)) {
      const a = dx > 0 ? x + 1 : x;
      faces.push({ block, side: 'x', target: { x: x + dx, y, z },
        points: [[a, y, z], [a, y, z + 1], [a, y + 1, z + 1], [a, y + 1, z]] });
    }
    if (Math.abs(eye.z) > 1e-5 && empty(x, y, z + dz)) {
      const b = dz > 0 ? z + 1 : z;
      faces.push({ block, side: 'z', target: { x, y, z: z + dz },
        points: [[x, y, b], [x + 1, y, b], [x + 1, y + 1, b], [x, y + 1, b]] });
    }
    if (eye.y > 1e-5 && empty(x, y + 1, z)) {
      faces.push({ block, side: 'y', target: { x, y: y + 1, z },
        points: horizontal(x, y + 1, z) });
    }
  }
  return faces;
}
