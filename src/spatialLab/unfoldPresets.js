const preset = (name, types, rotations) => ({
  name,
  patterns: Object.fromEntries(types.map((type, i) => ['ABCDEF'[i], { type, rotation: rotations[i] }])),
});

export function rotatePattern(patterns, face, step) {
  const pattern = patterns[face];
  return { ...patterns, [face]: { ...pattern, rotation: (pattern.rotation + step + 4) % 4 } };
}

export const UNFOLD_PRESETS = [
  preset('综合图案', ['corner-triangle', 'diagonal', 'arrow', 'half-black', 'L-mark', 'dot'], [1, 0, 0, 1, 3, 0]),
  preset('箭头辨向', ['arrow', 'arrow', 'arrow', 'arrow', 'arrow', 'arrow'], [0, 3, 1, 2, 0, 2]),
  preset('黑白分区', ['half-black', 'corner-triangle', 'diagonal', 'corner-triangle', 'dot', 'half-black'], [2, 1, 0, 3, 0, 1]),
  preset('字母标记', Array(6).fill('letter'), Array(6).fill(0)),
  preset('数字骰子', Array(6).fill('number'), Array(6).fill(0)),
];
