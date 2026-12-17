// 各实体的上下底位于 y = ±height/2，底面中心在 Y 轴上。
// 两圈顶点从 +Y 看均顺时针。各面的顶点按外法向右手定则排列。
function loft(bottom, top) {
  const faces = [bottom];
  const apex = top.length === 1;
  if (!apex) faces.push(top.toReversed());
  bottom.forEach((a, i) => {
    const j = (i + 1) % bottom.length;
    faces.push(apex ? [a, top[0], bottom[j]] : [a, top[i], top[j], bottom[j]]);
  });
  return faces;
}

function positive(value) {
  if (!Number.isFinite(value) || value <= 0) throw new Error('立体尺寸必须为正数');
  return value;
}

function ring(count, radius, y) {
  if (!radius) return [[0, y, 0]];
  return Array.from({ length: count }, (_, i) => {
    const angle = 2 * Math.PI * i / count;
    return [-radius * Math.sin(angle), y, radius * Math.cos(angle)];
  });
}

const boxBase = (x, y, z) => [[-x, y, -z], [x, y, -z], [x, y, z], [-x, y, z]];

export function solidGeometry(solid) {
  const { type, size = 2 } = solid ?? {};
  switch (type) {
    case 'cube':
    case 'cuboid': {
      const dims = type === 'cube' ? [size, size, size] : size;
      if (!Array.isArray(dims) || dims.length !== 3) throw new Error('长方体需要三个尺寸');
      const [x, y, z] = dims.map((d) => positive(d) / 2);
      return { faces: loft(boxBase(x, -y, z), boxBase(x, y, z)) };
    }
    case 'squarePyramid': {
      const x = positive(size) / 2, y = positive(solid.height ?? 2) / 2;
      return { faces: loft(boxBase(x, -y, x), [[0, y, 0]]) };
    }
    case 'tetrahedron':
    case 'triangularPrism': {
      const r = positive(size) / Math.sqrt(3);
      const pyramid = type === 'tetrahedron';
      const y = (pyramid ? size * Math.sqrt(2 / 3) : positive(solid.height ?? 2)) / 2;
      return { faces: loft(ring(3, r, -y), ring(3, pyramid ? 0 : r, y)) };
    }
    case 'cylinder':
    case 'cone':
    case 'frustum': {
      const height = positive(solid.height ?? 2);
      const bottom = positive(type === 'frustum' ? solid.radiusBottom ?? 1 : solid.radius ?? 1);
      const top = type === 'cone' ? 0 : type === 'frustum' ? positive(solid.radiusTop ?? 0.5) : bottom;
      return { height, bottom, top };
    }
    default:
      throw new Error('未知立体类型');
  }
}

// 离散圆周只供三维预览使用。求截面时始终使用真实半径和高度。
export function previewFaces(solid) {
  const { faces, height, bottom, top } = solidGeometry(solid);
  return faces ?? loft(ring(128, bottom, -height / 2), ring(128, top, height / 2));
}
