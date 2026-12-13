// Arenas. Every map is 60 x 60 m (MAP_HALF), team 0 spawns on the west edge, team 1 on the east edge, and the layout is
// point-symmetric ((x, z) -> (-x, -z)) so neither side has an advantage. Collision is these axis-aligned boxes only, and
// the renderer draws exactly these boxes, so what you see is what blocks you, your shots and your grenades.
// The server and the client share this file: both switch to the same map (useMap) from the map id in every snapshot.
export type V3 = [number, number, number];
/** k = surface kind for the renderer (collision ignores it), t = colour tint */
export interface Box { min: V3; max: V3; k?: string; t?: number; }

function b(cx: number, cz: number, w: number, d: number, h: number, y0 = 0, k?: string, t?: number): Box {
  return { min: [cx - w / 2, y0, cz - d / 2], max: [cx + w / 2, y0 + h, cz + d / 2], k, t };
}
/** the list plus its point-mirrored copy (fair for both teams) */
function sym(list: Box[]): Box[] {
  return [...list, ...list.map(x => ({ min: [-x.max[0], x.min[1], -x.max[2]] as V3, max: [-x.min[0], x.max[1], -x.min[2]] as V3, k: x.k, t: x.t }))];
}
function walls(h: number, k?: string): Box[] {
  return [b(0, -30.5, 62, 1, h, 0, k), b(0, 30.5, 62, 1, h, 0, k), b(-30.5, 0, 1, 62, h, 0, k), b(30.5, 0, 1, 62, h, 0, k)];
}
/** a wrecked car lying along x (body + cabin, both solid) */
function car(x: number, z: number, t: number, alongZ = false): Box[] {
  const w = alongZ ? 1.9 : 4.2, d = alongZ ? 4.2 : 1.9, cw = alongZ ? 1.7 : 2.2, cd = alongZ ? 2.2 : 1.7;
  return [b(x, z, w, d, 1.0, 0, 'car', t), b(x + (alongZ ? 0 : 0.3), z + (alongZ ? 0.3 : 0), cw, cd, 0.55, 1.0, 'car', 0x3a4048)];
}

export interface MapDef { id: number; name: string; sub: string; theme: string; boxes: Box[]; spawns: V3[][]; nav: [number, number][]; }

const SPAWNS_EDGE: V3[][] = [
  [[-28, 0, -27], [-28, 0, -14], [-28, 0, 0], [-28, 0, 14], [-28, 0, 27], [-26, 0, -8], [-26, 0, 8]],
  [[28, 0, 27], [28, 0, 14], [28, 0, 0], [28, 0, -14], [28, 0, -27], [26, 0, 8], [26, 0, -8]],
];

export const MAPS: MapDef[] = [
  { id: 0, name: '옥상 기지', sub: 'ROOFTOP', theme: 'dusk', spawns: SPAWNS_EDGE, nav: [],
    boxes: [
      ...walls(5),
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
    ] },
  // urban warfare: a ruined avenue between apartment blocks, wrecked cars and barricades; long sight line down the middle,
  // close-quarters alleys at the flanks
  { id: 1, name: '폐허 시가지', sub: 'URBAN', theme: 'smoke', spawns: SPAWNS_EDGE,
    nav: [[-22, -6], [-22, 6], [-12, -9.8], [-12, 9.8], [0, -8], [0, 8], [-6, 0], [6, 0], [-21.5, -27], [-6, -26], [-6, 26], [12, -9.8], [12, 9.8], [22, -6], [22, 6], [21.5, 27], [6, 26], [6, -26], [-25, 18], [25, -18]],
    boxes: [
      ...walls(14, 'building'),
      b(0, 0, 5, 5, 0.8, 0, 'deck'), b(0, 0, 1.1, 1.1, 3.4, 0.8, 'wall'), // shattered fountain + broken column
      ...sym([
        b(-14, -21, 12, 18, 12, 0, 'building'),             // apartment block (north-west)
        b(14, -22, 12, 16, 9, 0, 'building'),               // office block (north-east)
        b(0, -18.5, 7, 9, 6.5, 0, 'building'),              // corner shop between them
        ...car(-12, -6.5, 0x8a2a22), ...car(9.5, -7, 0xc9c6bd), ...car(-24, -16, 0x2c4f7c, true),
        b(-3.5, -8.5, 2.6, 0.6, 1.0, 0, 'barrier'), b(-17, -9.5, 3, 0.6, 1.0, 0, 'barrier'), b(17, -2, 0.6, 3, 1.0, 0, 'barrier'),
        b(-22, -3, 0.6, 3.2, 1.0, 0, 'barrier'), b(-25.5, -9, 2.8, 0.6, 1.0, 0, 'barrier'),
        b(-7, 4.5, 2.6, 2.2, 0.7, 0, 'rubble'), b(-7.4, 4.3, 1.3, 1.2, 0.6, 0.7, 'rubble'),   // rubble heap (climbable)
        b(-24.5, -26, 3, 3, 2.6, 0, 'cargo', 0x6e7a55),     // newsstand / kiosk
        b(5, -12.5, 2, 1, 1.6, 0, 'cargo', 0x8a5a2a),       // dumpster
      ]),
    ] },
  // industrial: a desert refinery yard with storage silos, overhead pipe racks you can walk under and container stacks
  { id: 2, name: '사막 정제소', sub: 'REFINERY', theme: 'desert', spawns: SPAWNS_EDGE,
    nav: [[-22, 0], [-14, -4], [-14, 6], [-6, -12], [-6, 12], [0, -4], [0, 4], [6, -12], [6, 12], [14, 4], [14, -6], [22, 0], [-20, -24], [20, 24], [-1, -28], [1, 28]],
    boxes: [
      ...walls(4, 'steel'),
      b(0, 0, 3, 3, 1.0, 0, 'barrier'), b(0, 0, 1.4, 1.4, 1.0, 1.0, 'cargo', 0x9a6a30),
      ...sym([
        b(-12, -14, 6, 6, 7, 0, 'tank', 0xd9d3c4), b(-3, -23, 5, 5, 6, 0, 'tank', 0xd9d3c4), // storage silos
        b(-6, -8, 0.5, 0.5, 3.2), b(-6, 8, 0.5, 0.5, 3.2), b(-6, 0, 1.4, 17, 0.8, 3.2, 'steel'), // pipe rack (walk under)
        b(-20, 5, 6, 2.5, 2.6, 0, 'cargo', 0xb5652b), b(-20, 7.5, 6, 2.5, 2.6, 0, 'cargo', 0x2f5d8a), b(-21, 6.25, 4, 5, 2.6, 2.6, 'cargo', 0x6d7f47), // stacked containers
        b(-14, 1, 1.5, 1.5, 1.0, 0, 'barrier'), b(-12.5, 1.6, 1.2, 1.2, 1.0, 0, 'cargo', 0x8a6a3a),
        b(-24, -20, 5, 4, 1.0, 0, 'deck'), b(-24.8, -20.6, 1.6, 1.6, 1.2, 1.0, 'cargo', 0x8a6a3a), // loading dock
        b(-8, -26.5, 6, 1, 2.2, 0, 'steel'),                // pump house wall
        b(-25, 13, 0.6, 3.4, 1.0, 0, 'barrier'), b(-16, 14, 3.4, 0.6, 1.0, 0, 'barrier'),
      ]),
    ] },
  // night harbour: container yard under floodlights, gantry crane overhead, narrow lanes and stacks two high
  { id: 3, name: '야간 항만', sub: 'HARBOR', theme: 'night', spawns: SPAWNS_EDGE,
    nav: [[-22, -4], [-22, 4], [-14, -16], [-14, 0], [-6, -6], [-6, 6], [0, -14], [0, 14], [6, -6], [6, 6], [14, 0], [14, 16], [22, -4], [22, 4], [-24, -26], [24, 26]],
    boxes: [
      ...walls(4.5, 'steel'),
      b(0, 0, 6, 2.5, 2.6, 0, 'cargo', 0x7a7f86),
      ...sym([
        b(-18, -21, 6, 2.5, 5.2, 0, 'cargo', 0x9c2f26), b(-9, -21, 6, 2.5, 2.6, 0, 'cargo', 0x2c5b8f), b(-1, -22, 6, 2.5, 5.2, 0, 'cargo', 0x3f7a4a),
        b(-14, -11, 2.5, 6, 2.6, 0, 'cargo', 0xc0762a), b(-5, -11, 6, 2.5, 2.6, 0, 'cargo', 0x8c8f94), b(-5, -11, 6, 2.5, 2.6, 2.6, 'cargo', 0x9c2f26),
        b(-22, 9, 2.5, 6, 2.6, 0, 'cargo', 0x2c5b8f), b(-10, 5, 1.5, 1.5, 1.0, 0, 'barrier'), b(-8.5, 5.4, 1.2, 1.2, 1.0, 0, 'cargo', 0x6a5a3a),
        b(-12, -28, 1.2, 1.2, 10), b(-12, -4.5, 1.2, 1.2, 10), b(-12, -16.25, 1.4, 24.7, 1.3, 10, 'steel'), // gantry crane legs + girder
        b(-25, -6, 0.6, 3, 1.0, 0, 'barrier'), b(-17, 1.5, 3, 0.6, 1.0, 0, 'barrier'),
      ]),
    ] },
];

export const MAP_HALF = 30;
/** the map the physics currently runs on (contents swapped in place by useMap, so every importer sees the change) */
export const MAP_BOXES: Box[] = [];
export const TEAM_SPAWNS: V3[][] = [[], []];
export let mapId = -1;
export function currentMap(): MapDef { return MAPS[Math.max(0, mapId)]; }
export function useMap(id: number) {
  if (id === mapId) return;
  const m = MAPS[id] ?? MAPS[0]; mapId = m.id;
  MAP_BOXES.length = 0; MAP_BOXES.push(...m.boxes);
  TEAM_SPAWNS[0] = m.spawns[0]; TEAM_SPAWNS[1] = m.spawns[1];
}
useMap(0);
