// Map definitions (pure data, unit-testable). world.ts turns the
// definition into a real arena.
//
// ONE MAP (Dawud's order, 2026-12-12): the game is Night Hunt in ONE
// giant kid's bedroom, Tiny-Snipers style — the players are mini
// people (~15 cm toys) and the furniture is enormous. ROOM_MAP is the
// map; currentMap() / randomMapId() always return it. The old city /
// forest / desert / snow / beach / moon definitions stay below as
// dormant data (locked: true) so old ids in saved games / net messages
// fall back to the room instead of breaking — nothing in the game
// should offer them as choices. No weather indoors (Dawud's order).

export type MapId = 'room' | 'city' | 'forest' | 'desert' | 'snow' | 'beach' | 'space';

export interface MapDef {
  id: MapId;
  name: string;
  desc: string;
  locked: boolean;          // true = dormant / not playable
  border: string;           // card border color (from Dawud's design)
  ground: number;
  patchCols: number[];
  walkCols: number[];
  buildingTints: number[];
  hedge: number;
  skyDay: number;           // window sky horizon color by day
  skyTop: number;           // window sky top color by day
  treeScale: number;        // (dormant city fields, kept for data compat)
  extraTrees: number;
  houseRatio: number;
  towerScale: number;
  gravity: number;          // 1 = Earth
  treeTint: number;
}

/** Half-size of the bedroom play area (arena is 120 x 120 units). */
export const ROOM_BOUNDS = 60;
/** Back-compat alias for older imports. */
export const CITY_BOUNDS = ROOM_BOUNDS;

/**
 * Recommended round timers for the bedroom: hiders sprint at ~7.4 u/s,
 * so 35 s crosses the 120-unit room and climbs to any high ground;
 * 210 s of hunt keeps a full sweep of bed, shelves, desk and castle
 * tense without dragging.
 */
export const ROOM_TIMERS = { hideSeconds: 35, huntSeconds: 210 } as const;
/** Back-compat alias for older imports. */
export const CITY_TIMERS = ROOM_TIMERS;

export const ROOM_MAP: MapDef = {
  id: 'room', name: 'Giant Bedroom', locked: false, border: '#5ee81e',
  desc: 'You are tiny. Hide under the bed, on the bookshelf, behind the pillows — hunt by lamp light.',
  ground: 0xb98a5a,
  patchCols: [0x7c5cd6, 0x9b7ede, 0x6a4bc4, 0x8a6ad8],
  walkCols: [0xd9b98a, 0xcfa878, 0xe6c896, 0xd4ae7c],
  buildingTints: [0xf5ead9, 0xe8dcc8, 0xd9e6f2, 0xf2d9d9, 0xddefdd, 0xf7ecc8, 0xe2ddf0],
  hedge: 0x2fae7a, skyDay: 0xcfeaff, skyTop: 0x2a7fff,
  treeScale: 1, extraTrees: 0, houseRatio: 0, towerScale: 1, gravity: 1, treeTint: 0xffffff,
};
/** Back-compat alias: the "city" slot is the bedroom now. */
export const CITY_MAP = ROOM_MAP;

// Dormant map definitions — kept for data compatibility only. All locked,
// so mapById() falls back to the bedroom for any of these ids.
const DORMANT_MAPS: MapDef[] = [
  {
    id: 'city', name: 'Sunny City', locked: true, border: '#5ee81e',
    desc: 'The old city map, parked when the game moved into the giant bedroom.',
    ground: 0x46a85c,
    patchCols: [0x57bd6b, 0x6fce7d, 0x3d9e57, 0x63c774],
    walkCols: [0xd9dee6, 0xd2d9e2, 0xe0e5ec, 0xd6dce4],
    buildingTints: [0xf5ead9, 0xe8dcc8, 0xd9e6f2, 0xf2d9d9, 0xddefdd, 0xf7ecc8, 0xe2ddf0],
    hedge: 0x1e7a46, skyDay: 0xcfeaff, skyTop: 0x2a7fff,
    treeScale: 1, extraTrees: 0, houseRatio: 0, towerScale: 1, gravity: 1, treeTint: 0xffffff,
  },
  {
    id: 'forest', name: 'Forest Town', locked: true, border: '#2b9fff',
    desc: 'A cozy town swallowed by the forest. Trees everywhere — dark corners are your friend.',
    ground: 0x1f8a3d,
    patchCols: [0x2fae4e, 0x7ee08a, 0x1f7a34, 0xa6f750],
    walkCols: [0xc9b18c, 0xbfae94, 0xd8c9a8, 0xcbb894],
    buildingTints: [0xf2e3c9, 0xd9c9a8, 0xc9e8c9, 0xe8d9b0, 0xd6ecff, 0xf6e8d8, 0xcfe0c0],
    hedge: 0x146b32, skyDay: 0xc9f2d8, skyTop: 0x1f9e6e,
    treeScale: 1.35, extraTrees: 26, houseRatio: 0.65, towerScale: 0.8, gravity: 1, treeTint: 0xd8ffd8,
  },
  {
    id: 'desert', name: 'Desert Town', locked: true, border: '#ff9a1f',
    desc: 'Hot sand, warm walls, long sight lines.',
    ground: 0xe8c47a,
    patchCols: [0xf2d492, 0xe0aa54, 0xf6e3ae, 0xd9963f],
    walkCols: [0xf6e8c9, 0xeed9ae, 0xf2dfba, 0xe8cf9e],
    buildingTints: [0xffe3c2, 0xf6d9ae, 0xffd2a0, 0xf2e3c9, 0xffe9d2, 0xf6cfa0, 0xfff0d8],
    hedge: 0xb07a2e, skyDay: 0xffe3b0, skyTop: 0x3fa9e0,
    treeScale: 0.62, extraTrees: 0, houseRatio: 0.35, towerScale: 0.9, gravity: 1, treeTint: 0xffe0b0,
  },
  {
    id: 'snow', name: 'Snow Village', locked: true, border: '#b06bff',
    desc: 'A frosty village under pale winter skies.',
    ground: 0xeef4fb,
    patchCols: [0xdcecfb, 0xc9e2f7, 0xe6f2ff, 0xbcd9f5],
    walkCols: [0xd4e2f0, 0xc9d9ec, 0xe2ecf7, 0xc2d6ee],
    buildingTints: [0xf2e3c9, 0xd9e6f5, 0xf6d9d9, 0xd9f0e2, 0xe8dcff, 0xfff0d8, 0xd6ecff],
    hedge: 0x9fc6e8, skyDay: 0xd8ecff, skyTop: 0x6fb3e8,
    treeScale: 1.1, extraTrees: 14, houseRatio: 0.8, towerScale: 0.75, gravity: 1, treeTint: 0xeaf6ff,
  },
  {
    id: 'beach', name: 'Beach Town', locked: true, border: '#ff5964',
    desc: 'Sand, sea breeze and bright beach houses.',
    ground: 0xf2dc9e,
    patchCols: [0xf6e3ae, 0xeed9a8, 0xf2dc9e, 0xe8d096],
    walkCols: [0xf6ecd2, 0xeedfb8, 0xf2e6c4, 0xe8d9ae],
    buildingTints: [0xffffff, 0xffd9e8, 0xb8f0e8, 0xfff3b0, 0xd6ecff, 0xffd2a0, 0xd9ffd9],
    hedge: 0x2fae7a, skyDay: 0xc9f2ff, skyTop: 0x1493e8,
    treeScale: 0.9, extraTrees: 10, houseRatio: 0.55, towerScale: 0.8, gravity: 1, treeTint: 0xb8ffd8,
  },
  {
    id: 'space', name: 'Moon Base', locked: true, border: '#22d3ee',
    desc: 'Low gravity hide and seek on the moon.',
    ground: 0x8d8fa8,
    patchCols: [0x6e7090, 0x7d7f9c, 0x5d5f7d, 0x84869e],
    walkCols: [0xa8aac0, 0x9698b2, 0xb2b4c8, 0x8d8fa8],
    buildingTints: [0xd8dcf0, 0xb8c4e8, 0xe8dcff, 0xc9f2e8, 0xf0e8ff, 0xd6ecff, 0xe8e8f5],
    hedge: 0x4a4d6e, skyDay: 0xc3cdf5, skyTop: 0x5568b8,
    treeScale: 0.7, extraTrees: 0, houseRatio: 0.25, towerScale: 0.9, gravity: 0.42, treeTint: 0x9a7ee0,
  },
];

/** All definitions, bedroom first. Only the bedroom is unlocked/playable. */
export const MAPS: MapDef[] = [ROOM_MAP, ...DORMANT_MAPS];

/** The one map the game is played on. */
export function currentMap(): MapDef {
  return ROOM_MAP;
}

/** Any id (old saves, net messages, dormant maps) resolves to the bedroom. */
export function mapById(id: string): MapDef {
  void id;
  return ROOM_MAP;
}

export function unlockedMaps(): MapDef[] {
  return [ROOM_MAP];
}

/**
 * Kept for call-site compatibility: there is no map roll any more,
 * every round is the giant bedroom. rng is accepted and ignored.
 */
export function randomMapId(rng: () => number = Math.random): MapId {
  void rng;
  return ROOM_MAP.id;
}
