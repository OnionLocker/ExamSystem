import { blockKey, inBounds } from './kernel/model.js';

export const SIZE = 7;
export const PARTS = [
  { partId: 'A', color: '#ca7051', name: '陶红' },
  { partId: 'B', color: '#63968b', name: '松绿' },
  { partId: 'C', color: '#dba54d', name: '琥珀' },
  { partId: 'D', color: '#738ca9', name: '雾蓝' },
  { partId: 'E', color: '#aa7b88', name: '豆沙' },
];

// 每层从后向前、从左向右写，层序从下往上，与俯视图读序相同。
function preset(name, layers) {
  const x0 = Math.floor((SIZE - layers[0][0].length) / 2);
  const z0 = Math.floor((SIZE - layers[0].length) / 2);
  const blocks = [];
  layers.forEach((rows, y) => rows.forEach((row, z) => {
    [...row].forEach((id, x) => {
      if (id === '.') return;
      const { partId, color } = PARTS.find((part) => part.partId === id);
      blocks.push({ x: x + x0, y, z: z + z0, partId, color });
    });
  }));
  return { name, blocks };
}

export const PRESETS = [
  preset('多部件拼装', [
    ['.BAA', 'BBAC', 'B.CC'],
    ['.BAA', 'BBA.', '...C'],
    ['..AA', '....', '....'],
  ]),
  preset('L 形转角', [
    ['D..', 'D..', 'DDD'],
    ['D..', '...', '...'],
  ]),
  preset('阶梯塔', [
    ['AAAA', 'AAAA', 'AAA.', 'AA..'],
    ['.CCC', '.CCC', '.CC.', '....'],
    ['..BB', '..BB', '....', '....'],
    ['...D', '....', '....', '....'],
  ]),
  preset('中空拱门', [
    ['A...A', 'A...A'],
    ['A...A', 'A...A'],
    ['CCCCC', 'CCCCC'],
  ]),
];

export const initialEditor = { past: [], current: PRESETS[0], future: [] };

export function edit(state, action) {
  const { past, current, future } = state;
  const { blocks } = current;
  let next;
  switch (action.type) {
    case 'undo':
      if (!past.length) return state;
      return { past: past.slice(0, -1), current: past.at(-1), future: [current, ...future] };
    case 'redo':
      if (!future.length) return state;
      return { past: [...past, current], current: future[0], future: future.slice(1) };
    case 'load':
      if (current === action.preset) return state;
      next = action.preset;
      break;
    case 'clear':
      if (!blocks.length) return state;
      next = { blocks: [] };
      break;
    case 'add':
    case 'remove': {
      if (!inBounds(action.block, SIZE)) return state;
      const index = blocks.findIndex((b) => blockKey(b) === blockKey(action.block));
      if (action.type === 'remove') {
        if (index < 0) return state;
        next = { blocks: blocks.filter((_, i) => i !== index) };
      } else {
        if (index >= 0) return state;
        next = { blocks: [...blocks, action.block] };
      }
      break;
    }
    default:
      return state;
  }
  return { past: [...past.slice(-99), current], current: next, future: [] };
}
