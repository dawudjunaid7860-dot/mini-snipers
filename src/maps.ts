// Map variants: pure definitions (unit-testable). world.ts turns each
// definition into a real arena — palette, prop density and building mix
// change, while hide spots / patrol / lights / spawns stay valid.
// Dawud's order (2026-12-12): no map picking — every round rolls a random
// map from the unlocked pool. Locked defs join the pool when built.

export type MapId = 'city' | 'forest' | 'desert' | 'snow' | 'beach' | 'space';

export interface MapDef {
  id: MapId;
  name: string;
  desc: string;
  locked: boolean;          // true = "coming soon" card, not selectable
  border: string;           // card border color (from Dawud's design)
  ground: number;
  patchCols: number[];
  walkCols: number[];
  buildingTints: number[];
  hedge: number;
  skyDay: number;           // horizon color by day
  skyTop: number;           // sky dome top by day
  treeScale: number;        // tree size multiplier
  extraTrees: number;       // extra trees scattered on blocks
  houseRatio: number;       // 0..1 chance a shop slot becomes a house
  towerScale: number;       // building height multiplier
}

export const MAPS: MapDef[] = [
  {
    id: 'city', name: 'Sunny City', locked: false, border: '#5ee81e',
    desc: 'The classic bright city block. Tall towers, alleys and streetlights everywhere.',
    ground: 0x35b84a,
    patchCols: [0x63e06e, 0xffcf3d, 0xff8fd0, 0x4fc3ff],
    walkCols: [0xd8e2f0, 0xf2e3c9, 0xdcefe2, 0xf6dbe8],
    buildingTints: [0xffffff, 0xffe3c2, 0xd6ecff, 0xffd9e8, 0xd9ffd9, 0xfff3b0, 0xe4dcff],
    hedge: 0x1da653, skyDay: 0xbfe9ff, skyTop: 0x1f8fff,
    treeScale: 1, extraTrees: 0, houseRatio: 0, towerScale: 1,
  },
  {
    id: 'forest', name: 'Forest Town', locked: false, border: '#2b9fff',
    desc: 'A cozy town swallowed by the forest. Trees everywhere — dark corners are your friend.',
    ground: 0x1f8a3d,
    patchCols: [0x2fae4e, 0x7ee08a, 0x1f7a34, 0xa6f750],
    walkCols: [0xc9b18c, 0xbfae94, 0xd8c9a8, 0xcbb894],
    buildingTints: [0xf2e3c9, 0xd9c9a8, 0xc9e8c9, 0xe8d9b0, 0xd6ecff, 0xf6e8d8, 0xcfe0c0],
    hedge: 0x146b32, skyDay: 0xc9f2d8, skyTop: 0x1f9e6e,
    treeScale: 1.35, extraTrees: 26, houseRatio: 0.65, towerScale: 0.8,
  },
  {
    id: 'desert', name: 'Desert Town', locked: false, border: '#ff9a1f',
    desc: 'Hot sand, warm walls, long sight lines. Streetlights glow extra bright out here.',
    ground: 0xe8c47a,
    patchCols: [0xf2d492, 0xe0aa54, 0xf6e3ae, 0xd9963f],
    walkCols: [0xf6e8c9, 0xeed9ae, 0xf2dfba, 0xe8cf9e],
    buildingTints: [0xffe3c2, 0xf6d9ae, 0xffd2a0, 0xf2e3c9, 0xffe9d2, 0xf6cfa0, 0xfff0d8],
    hedge: 0xb07a2e, skyDay: 0xffe3b0, skyTop: 0x3fa9e0,
    treeScale: 0.62, extraTrees: 0, houseRatio: 0.35, towerScale: 0.9,
  },
  {
    id: 'snow', name: 'Snow Village', locked: true, border: '#b06bff',
    desc: 'Coming soon — a frosty village under the northern lights.',
    ground: 0xffffff, patchCols: [], walkCols: [], buildingTints: [],
    hedge: 0xffffff, skyDay: 0xbfe9ff, skyTop: 0x1f8fff,
    treeScale: 1, extraTrees: 0, houseRatio: 0, towerScale: 1,
  },
  {
    id: 'beach', name: 'Beach Town', locked: true, border: '#ff5964',
    desc: 'Coming soon — palm trees, sand and sea breeze sniping.',
    ground: 0xffffff, patchCols: [], walkCols: [], buildingTints: [],
    hedge: 0xffffff, skyDay: 0xbfe9ff, skyTop: 0x1f8fff,
    treeScale: 1, extraTrees: 0, houseRatio: 0, towerScale: 1,
  },
  {
    id: 'space', name: 'Moon Base', locked: true, border: '#22d3ee',
    desc: 'Coming soon — low gravity hide and seek on the moon.',
    ground: 0xffffff, patchCols: [], walkCols: [], buildingTints: [],
    hedge: 0xffffff, skyDay: 0xbfe9ff, skyTop: 0x1f8fff,
    treeScale: 1, extraTrees: 0, houseRatio: 0, towerScale: 1,
  },
];

export function mapById(id: string): MapDef {
  const m = MAPS.find(x => x.id === id);
  return m && !m.locked ? m : MAPS[0];
}

export function unlockedMaps(): MapDef[] {
  return MAPS.filter(m => !m.locked);
}

/** Random playable map for a round. rng injectable for unit tests. */
export function randomMapId(rng: () => number = Math.random): MapId {
  const pool = unlockedMaps();
  const i = Math.min(pool.length - 1, Math.max(0, Math.floor(rng() * pool.length)));
  return pool[i].id;
}
