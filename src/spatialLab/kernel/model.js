import schema from './model.schema.json' with { type: 'json' };

const { minimum, maximum } = schema.$defs.coordinate;
const colorPattern = new RegExp(schema.properties.blocks.items.properties.color.pattern);
const NEIGHBORS = [[1, 0, 0], [-1, 0, 0], [0, 1, 0], [0, -1, 0], [0, 0, 1], [0, 0, -1]];
const isObject = (value) => value !== null && typeof value === 'object' && !Array.isArray(value);

export const blockKey = ({ x, y, z }) => `${x},${y},${z}`;
export const inBounds = ({ x, y, z }, size = maximum + 1) =>
  [x, y, z].every((n) => Number.isInteger(n) && n >= minimum && n < size && n <= maximum);

function checkConnected(blocks, remaining) {
  if (!blocks.length) return;
  const stack = [blocks[0]];
  remaining.delete(blockKey(blocks[0]));
  while (stack.length) {
    const { x, y, z } = stack.pop();
    for (const [dx, dy, dz] of NEIGHBORS) {
      const next = { x: x + dx, y: y + dy, z: z + dz };
      if (remaining.delete(blockKey(next))) stack.push(next);
    }
  }
  if (remaining.size) throw new Error('积木未通过共面相邻的六连通检查');
}

export function validateModel(model, { connected = false } = {}) {
  if (!isObject(model) || !Array.isArray(model.blocks)) throw new TypeError('需要 blocks 数组');
  if ('meta' in model && !isObject(model.meta)) throw new TypeError('meta 必须是对象');
  const occupied = new Set();
  for (const [index, block] of model.blocks.entries()) {
    const name = `blocks[${index}]`;
    if (!isObject(block) || !inBounds(block)) {
      throw new RangeError(`${name} 的 x、y、z 必须为 ${minimum} 至 ${maximum} 的整数`);
    }
    const { partId, color } = block;
    if (!(typeof partId === 'string' && partId.trim()) && !(Number.isSafeInteger(partId) && partId >= 0)) {
      throw new TypeError(`${name}.partId 必须是非空字符串或非负安全整数`);
    }
    if (typeof color !== 'string' || !colorPattern.test(color)) {
      throw new TypeError(`${name}.color 必须是 #RRGGBB`);
    }
    const key = blockKey(block);
    if (occupied.has(key)) throw new Error(`${name} 坐标重复 (${key})`);
    occupied.add(key);
  }
  if (connected) checkConnected(model.blocks, occupied);
  return model;
}
