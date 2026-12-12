export type V3 = [number, number, number];
export interface Box { min: V3; max: V3; }

function b(cx: number, cz: number, w: number, d: number, h: number, y0 = 0): Box {
  return { min: [cx - w / 2, y0, cz - d / 2], max: [cx + w / 2, y0 + h, cz + d / 2] };
}

export const MAP_HALF = 30;
export const MAP_BOXES: Box[] = [
  // outer walls
  b(0, -30.5, 62, 1, 5), b(0, 30.5, 62, 1, 5), b(-30.5, 0, 1, 62, 5), b(30.5, 0, 1, 62, 5),
  // center platform (jumpable) + cover on it
  b(0, 0, 8, 8, 1.0), b(0, 0, 2, 2, 1.2, 1.0),
  // crates
  b(-10, -10, 3, 3, 2.2), b(10, 10, 3, 3, 2.2), b(-10, 10, 2, 6, 1.0), b(10, -10, 6, 2, 1.0),
  // long walls
  b(-18, 0, 1, 14, 3), b(18, 0, 1, 14, 3), b(0, -18, 14, 1, 3), b(0, 18, 14, 1, 3),
  // corner towers
  b(-24, -24, 4, 4, 3), b(24, 24, 4, 4, 3), b(-24, 24, 4, 4, 1.0), b(24, -24, 4, 4, 1.0),
  // small cover
  b(-5, -23, 2, 2, 1.0), b(5, 23, 2, 2, 1.0), b(-23, 5, 2, 2, 1.0), b(23, -5, 2, 2, 1.0),
  b(-14, -22, 4, 1, 2), b(14, 22, 4, 1, 2), b(-22, 14, 1, 4, 2), b(22, -14, 1, 4, 2),
];

// team spawns: team 0 (red) west side, team 1 (blue) east side
export const TEAM_SPAWNS: V3[][] = [
  [[-28, 0, -27], [-28, 0, -14], [-28, 0, 0], [-28, 0, 14], [-28, 0, 27], [-26, 0, -8], [-26, 0, 8]],
  [[28, 0, 27], [28, 0, 14], [28, 0, 0], [28, 0, -14], [28, 0, -27], [26, 0, 8], [26, 0, -8]],
];
export const SPAWNS: V3[] = [
  [-27, 0, -27], [27, 0, 27], [-27, 0, 27], [27, 0, -27],
  [0, 0, -27], [0, 0, 27], [-27, 0, 0], [27, 0, 0],
  [-13, 0, -5], [13, 0, 5], [-5, 0, 13], [5, 0, -13],
];
