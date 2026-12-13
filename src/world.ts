// The Mini Snipers city block: Kenney buildings/houses/cars/props, colliders,
// streetlights, and the day -> sunset -> night lighting rig.
import * as THREE from 'three';
import { placeModel } from './assets';
import { mapById } from './maps';

export interface Collider {
  minX: number; maxX: number; minZ: number; maxZ: number; h: number;
  // Ghost colliders no longer block movement but still block shots/LOS
  // (the sinking target-range walls at hunt start).
  ghost?: boolean;
}

export interface Platform { minX: number; maxX: number; minZ: number; maxZ: number; topY: number; }
export interface Ramp { minX: number; maxX: number; minZ: number; maxZ: number; axis: 'x' | 'z'; y0: number; y1: number; }
export interface RoofAccess { base: THREE.Vector3; top: THREE.Vector3; spot: THREE.Vector3; }

export interface World {
  group: THREE.Group;
  colliders: Collider[];
  platforms: Platform[];      // walkable rooftops
  ramps: Ramp[];              // walkable slopes up to rooftops
  roofAccess: RoofAccess[];   // bot waypoints: ramp base -> roof -> hide spot
  gravity: number;            // 1 = Earth (Moon Base is floaty)
  hideSpots: THREE.Vector3[];
  patrolPoints: THREE.Vector3[];
  seekerSpawn: THREE.Vector3;
  hiderSpawns: THREE.Vector3[];
  streetlights: THREE.Vector3[]; // lamp positions (for "lit" checks)
  setNight: (t: number) => void; // 0 = day, 1 = night
  // Target range drop: 0 = walls up, 1 = sunk away and gone. Movement
  // colliders release as soon as the drop starts; shot/LOS blocking
  // tracks the sinking wall height until it is fully gone.
  setRangeDrop: (amount: number) => void;
  rangeDrop: number;
  update: (time: number, dt: number) => void; // clouds, blinking antenna, crystals
  setQuality: (level: 'low' | 'medium' | 'high') => void; // graphics tiers
  bounds: number;                // half-size of play area
  sun: THREE.DirectionalLight;   // for graphics settings (shadow size)
  dispose: () => void;           // remove everything from the scene
}

const BOUNDS = 84; // expanded arena (was 60): outer ring of blocks

function addProp(
  world: World, name: string, x: number, z: number, rotY: number,
  targetH: number, opts: { targetW?: number; collide?: boolean; shrink?: number; heightScale?: number; footprintScale?: number; tint?: number; tintMix?: number; castShadow?: boolean } = {},
): THREE.Group {
  const g = placeModel(name, targetH, opts.targetW || 0);
  // Stretch vertically for taller buildings without widening the footprint.
  if (opts.heightScale) g.scale.y = opts.heightScale;
  // Or keep true proportions (doors/windows correct) and narrow the
  // footprint so a tall building still fits its city block.
  if (opts.footprintScale) { g.scale.x = opts.footprintScale; g.scale.z = opts.footprintScale; }
  if (opts.tint !== undefined) {
    const tintCol = new THREE.Color(opts.tint);
    g.traverse((o: any) => {
      if (o.isMesh && o.material) {
        o.material = o.material.clone();
        if (o.material.color) {
          if (opts.tintMix) o.material.color.lerp(tintCol, opts.tintMix);
          else o.material.color.multiply(tintCol);
        }
        if ('roughness' in o.material) o.material.roughness = 0.72;
      }
    });
  }
  if (opts.castShadow === false) g.traverse((o: any) => { if (o.isMesh) o.castShadow = false; });
  g.position.set(x, 0, z);
  g.rotation.y = rotY;
  world.group.add(g);
  const size: THREE.Vector3 = g.userData.size;
  if (opts.collide !== false) {
    const shrink = opts.shrink ?? 0.92;
    const fs = opts.footprintScale || 1;
    const hw = (Math.abs(Math.cos(rotY)) * size.x + Math.abs(Math.sin(rotY)) * size.z) / 2 * shrink * fs;
    const hd = (Math.abs(Math.sin(rotY)) * size.x + Math.abs(Math.cos(rotY)) * size.z) / 2 * shrink * fs;
    world.colliders.push({ minX: x - hw, maxX: x + hw, minZ: z - hd, maxZ: z + hd, h: size.y * (opts.heightScale || 1) });
  }
  return g;
}

export function buildWorld(scene: THREE.Scene, mapId = 'city'): World {
  const def = mapById(mapId);
  const group = new THREE.Group();
  scene.add(group);
  const world: World = {
    group, colliders: [], platforms: [], ramps: [], roofAccess: [], gravity: def.gravity,
    hideSpots: [], patrolPoints: [],
    seekerSpawn: new THREE.Vector3(0, 0, 55.5),
    hiderSpawns: [], streetlights: [], setNight: () => {}, setRangeDrop: () => {}, rangeDrop: 0,
    update: () => {}, setQuality: () => {}, bounds: BOUNDS,
    sun: undefined as unknown as THREE.DirectionalLight,
    dispose: () => { scene.remove(group); },
  };

  // ---------- Ground ----------
  // Procedural speckle texture so the ground has detail up close instead
  // of one flat color (grass dots / sand grains / snow sparkle / moon dust).
  const groundTex = (() => {
    const c = document.createElement('canvas'); c.width = c.height = 256;
    const g2 = c.getContext('2d')!;
    g2.fillStyle = '#ffffff'; g2.fillRect(0, 0, 256, 256);
    for (let i = 0; i < 2600; i++) {
      const v = 205 + Math.floor(Math.random() * 50);
      g2.fillStyle = `rgb(${v - 25},${v},${v - 25})`;
      g2.fillRect(Math.random() * 256, Math.random() * 256, 2.2, 2.2);
    }
    for (let i = 0; i < 260; i++) {
      g2.fillStyle = 'rgba(120,120,120,0.35)';
      g2.fillRect(Math.random() * 256, Math.random() * 256, 3.5, 1.6);
    }
    const tex = new THREE.CanvasTexture(c);
    tex.wrapS = tex.wrapT = THREE.RepeatWrapping;
    tex.repeat.set(46, 46);
    tex.colorSpace = THREE.SRGBColorSpace;
    tex.anisotropy = 4;
    return tex;
  })();
  const ground = new THREE.Mesh(
    new THREE.PlaneGeometry(BOUNDS * 2 + 60, BOUNDS * 2 + 60),
    new THREE.MeshLambertMaterial({ color: def.ground, map: groundTex }),
  );
  ground.rotation.x = -Math.PI / 2;
  ground.receiveShadow = true;
  group.add(ground);

  // Park patches (bright color pops)
  const patchCols = def.patchCols;
  [[-62, -62], [62, -62], [-62, 62], [62, 62]].forEach(([x, z], i) => {
    const p = new THREE.Mesh(
      new THREE.CircleGeometry(18, 24),
      new THREE.MeshLambertMaterial({ color: patchCols[i] }),
    );
    p.rotation.x = -Math.PI / 2;
    p.position.set(x, 0.012, z);
    p.receiveShadow = true;
    group.add(p);
  });

  // Sidewalk slabs under every city block: pale concrete against the
  // saturated grass and darker roads, so streets/blocks read clearly.
  const walkCols = def.walkCols;
  let walkIdx = 0;
  for (const sx of [-1, 1]) for (const sz of [-1, 1]) {
    for (const [cx, cz, w, d] of [[18, 18, 24, 24], [51, 18, 18, 24], [18, 51, 24, 18], [51, 51, 18, 18], [74, 18, 16, 24], [18, 74, 24, 16], [74, 51, 16, 18], [51, 74, 18, 16], [74, 74, 16, 16]] as const) {
      const curb = new THREE.Mesh(
        new THREE.BoxGeometry(w + 0.55, 0.09, d + 0.55),
        new THREE.MeshLambertMaterial({ color: 0x8d99ad }),
      );
      curb.position.set(sx * cx, 0.045, sz * cz);
      curb.receiveShadow = true;
      group.add(curb);
      const slab = new THREE.Mesh(
        new THREE.BoxGeometry(w, 0.07, d),
        new THREE.MeshLambertMaterial({ color: walkCols[walkIdx++ % walkCols.length] }),
      );
      slab.position.set(sx * cx, 0.085, sz * cz);
      slab.receiveShadow = true;
      group.add(slab);
    }
  }

  // ---------- Roads (Kenney tiles, 12 units wide) ----------
  // Main cross through the center plus avenues at x/z = +-36, so the city
  // is a real grid of blocks with alleys between buildings.
  const TILE = 12;
  const roadAt = (x: number, z: number, rotY: number, cross = false) => {
    const r = placeModel(cross ? 'road-crossroad' : 'road-straight', 0, TILE);
    r.position.set(x, 0.02, z);
    r.rotation.y = rotY;
    group.add(r);
  };
  const crossings = new Set<string>();
  for (const a of [0, -36, 36, -60, 60]) for (const b of [0, -36, 36, -60, 60]) crossings.add(`${a},${b}`);
  for (let i = -6; i <= 6; i++) {
    const c = i * TILE;
    if (!crossings.has(`${c},0`)) roadAt(c, 0, Math.PI / 2);
    if (!crossings.has(`0,${c}`)) roadAt(0, c, 0);
    for (const a of [-36, 36, -60, 60]) {
      if (!crossings.has(`${a},${c}`)) roadAt(a, c, 0);
      if (!crossings.has(`${c},${a}`)) roadAt(c, a, Math.PI / 2);
    }
  }
  for (const key of crossings) {
    const [x, z] = key.split(',').map(Number);
    roadAt(x, z, 0, true);
  }

  // ---------- Buildings & houses ----------
  const shops = ['building-a', 'building-b', 'building-c', 'building-d', 'building-e', 'building-f', 'building-h'];
  const houses = ['building-type-a', 'building-type-b', 'building-type-c', 'building-type-d', 'building-type-e'];
  // City blocks: [x, z, rotY, height, kind, heightScale]
  // Inner blocks are pairs of buildings with an alley between them;
  // outer blocks are single tall towers. heightScale stretches the
  // Kenney model vertically so towers are tall without huge footprints.
  const blocks: [number, number, number, number, string, number][] = [
    // NW — shops, skyscraper corner
    [-13, -18, 0, 10, 'shop', 1.7], [-25, -18, 0.15, 9, 'shop', 1.55],
    [-50, -18, Math.PI / 2, 12, 'shop', 1.9], [-18, -50, 0, 11, 'shop', 1.8],
    [-50, -50, 0, 15, 'sky', 2.2],
    // NE — houses + tall shop corner
    [13, -18, Math.PI, 6.5, 'house', 1.25], [25, -18, Math.PI, 7, 'house', 1.3],
    [50, -18, -Math.PI / 2, 7.5, 'house', 1.35], [18, -50, 0, 12, 'shop', 1.9],
    [50, -50, Math.PI, 13, 'shop', 2.0],
    // SW — houses + tall shop corner
    [-13, 18, 0, 6.5, 'house', 1.25], [-25, 18, 0, 7, 'house', 1.3],
    [-50, 18, Math.PI / 2, 12, 'shop', 1.9], [-18, 50, Math.PI, 7.5, 'house', 1.35],
    [-50, 50, 0, 13, 'shop', 2.0],
    // SE — shops, skyscraper corner
    [13, 18, Math.PI, 10, 'shop', 1.7], [25, 18, Math.PI, 9, 'shop', 1.55],
    [50, 18, -Math.PI / 2, 12, 'shop', 1.9], [18, 50, -Math.PI / 2, 11, 'shop', 1.8],
    [50, 50, 0, 15, 'sky', 2.2],
    // Outer ring (expanded arena): more blocks, alleys and landmarks
    [-74, -18, Math.PI / 2, 11, 'shop', 1.8], [-74, -50, Math.PI / 2, 8, 'house', 1.35],
    [-18, -74, 0, 12, 'shop', 1.9], [-50, -74, 0, 8, 'house', 1.35], [-74, -74, 0, 16, 'sky', 2.3],
    [74, -18, -Math.PI / 2, 8, 'house', 1.35], [74, -50, -Math.PI / 2, 12, 'shop', 1.9],
    [18, -74, 0, 8, 'house', 1.35], [50, -74, Math.PI, 11, 'shop', 1.8], [74, -74, 0, 14, 'shop', 2.0],
    [-74, 18, Math.PI / 2, 8, 'house', 1.35], [-74, 50, Math.PI / 2, 12, 'shop', 1.9],
    [-18, 74, Math.PI, 8, 'house', 1.35], [-50, 74, 0, 11, 'shop', 1.8], [-74, 74, 0, 14, 'shop', 2.0],
    [74, 18, -Math.PI / 2, 11, 'shop', 1.8], [74, 50, -Math.PI / 2, 8, 'house', 1.35],
    [18, 74, Math.PI, 11, 'shop', 1.8], [50, 74, 0, 8, 'house', 1.35], [74, 74, 0, 16, 'sky', 2.3],
  ];
  let si = 0, hi = 0;
  const buildingInfo: { x: number; z: number; rot: number; w: number; d: number; top: number; kind: string }[] = [];
  // Deliberate bright pastel palette so the city reads cheerful and cohesive.
  const buildingTints = def.buildingTints;
  blocks.forEach(([x, z, rot, h, kind, hs], bi) => {
    // Map variants: some shop slots become houses (forest/desert towns),
    // and tower height scales per map. Deterministic per block index.
    let k = kind;
    if (k === 'shop' && def.houseRatio > 0 && ((bi * 37) % 10) / 10 < def.houseRatio) k = 'house';
    const name = k === 'sky' ? 'building-skyscraper-a' : k === 'shop' ? shops[si++ % shops.length] : houses[hi++ % houses.length];
    const hh = k === 'house' && kind !== 'house' ? Math.min(h, 7.5) : h;
    // Full height with true proportions (no vertical stretch, so doors
    // and windows stay person-sized); footprint narrowed to fit the block.
    const fullH = hh * hs * def.towerScale;
    const fs = Math.min(0.68, 1.02 / hs); // preserve block footprint
    const g = addProp(world, name, x, z, rot, fullH, { shrink: 1.0, footprintScale: fs, tint: buildingTints[bi % buildingTints.length] });
    const size: THREE.Vector3 = g.userData.size;
    const bw = size.x * fs, bd = size.z * fs;
    buildingInfo.push({ x, z, rot, w: bw, d: bd, top: fullH, kind: k });
    // Ground plinth + roof cap so buildings sit on the block, not float
    // or end in a raw cut edge.
    const plinth = new THREE.Mesh(new THREE.BoxGeometry(bw + 0.24, 0.55, bd + 0.24),
      new THREE.MeshStandardMaterial({ color: 0x9aa7ba, roughness: 0.85 }));
    plinth.position.set(x, 0.27, z);
    plinth.rotation.y = rot;
    plinth.receiveShadow = true;
    group.add(plinth);
    if (k !== 'house') {
      const cap = new THREE.Mesh(new THREE.BoxGeometry(bw * 0.94, 0.34, bd * 0.94),
        new THREE.MeshStandardMaterial({ color: 0x707d94, roughness: 0.8 }));
      cap.position.set(x, fullH + 0.05, z);
      cap.rotation.y = rot;
      cap.castShadow = true;
      group.add(cap);
    }
  });

  // ---------- Cover props ----------
  const cars: [string, number, number, number][] = [
    ['car-sedan', -22, 3.4, Math.PI / 2], ['car-hatchback', 20, -3.4, Math.PI / 2],
    ['car-suv', 3.4, -24, 0], ['car-sedan', -3.4, 26, 0], ['car-hatchback', 48, 3.4, Math.PI / 2],
    ['car-suv', -48, -3.4, Math.PI / 2], ['car-sedan', 39.4, -18, 0], ['car-hatchback', -39.4, 18, 0],
    ['car-suv', 18, 39.4, Math.PI / 2], ['car-sedan', -18, -39.4, Math.PI / 2],
    ['car-hatchback', 52, -39.4, Math.PI / 2], ['car-suv', -52, 39.4, Math.PI / 2],
    ['car-sedan', -70, 3.4, Math.PI / 2], ['car-suv', 70, -3.4, Math.PI / 2], ['car-hatchback', 3.4, -70, 0],
    ['car-sedan', 63.4, 30, 0], ['car-suv', -63.4, -30, 0], ['car-hatchback', 30, 63.4, Math.PI / 2],
  ];
  for (const [n, x, z, r] of cars) addProp(world, n, x, z, r, n === 'car-suv' ? 1.72 : 1.48, { shrink: 0.97 });

  const crates: [number, number][] = [[-9, -9], [9, 9], [-9, 10], [10, -10], [-19, -13], [19, 13], [19, -23], [-19, 23], [44, -12], [-44, 12], [12, 44], [-12, -44], [55, 28], [-55, -28], [68, -28], [-68, 28], [28, 68], [-28, -68], [68, 68], [-68, -68], [12, -68], [-12, 68]];
  for (const [x, z] of crates) {
    addProp(world, 'crate-medium', x, z, Math.random() * 0.6, 1.08, { shrink: 0.97, castShadow: false, footprintScale: 0.62 });
    addProp(world, 'crate-small', x + 1.15, z + 0.55, 0.4, 0.72, { shrink: 0.97, castShadow: false, footprintScale: 0.7 });
  }
  const dumpsters: [number, number, number][] = [[-19, -24, 0], [19, 24, Math.PI / 2], [44, 24, 0], [-44, -24, Math.PI / 2], [24, -44, 0], [-24, 44, Math.PI / 2], [68, 44, 0], [-68, -44, Math.PI / 2], [44, -68, 0], [-44, 68, Math.PI / 2]];
  for (const [x, z, r] of dumpsters) addProp(world, 'dumpster', x, z, r, 1.28, { shrink: 0.97, footprintScale: 0.8 });

  // Trees everywhere (trunk collider only)
  const treeSpots: [number, number][] = [
    [-19, -8], [19, 8], [-8, 19], [8, -19], [-28, -28], [28, -28], [-28, 28], [28, 28],
    [-44, -8], [44, 8], [-8, 44], [8, -44], [-56, -36], [56, -36], [-56, 36], [56, 36],
    [-36, -56], [36, -56], [-36, 56], [36, 56], [-57, -57], [57, -57], [-57, 57], [57, 57],
    [-13, -27], [13, 27], [-27, 13], [27, -13], [44, -28], [-44, 28],
    [-68, -8], [68, 8], [-8, 68], [8, -68], [-68, 36], [68, -36], [-36, 68], [36, -68], [-80, -80], [80, 80], [-80, 80], [80, -80],
  ];
  // Extra trees for forest-style maps, on block interiors (off the roads).
  if (def.extraTrees > 0) {
    const extra: [number, number][] = [];
    for (const sx of [-1, 1]) for (const sz of [-1, 1]) {
      extra.push(
        [sx * 10, sz * 28], [sx * 28, sz * 10], [sx * 44, sz * 28], [sx * 28, sz * 44],
        [sx * 52, sz * 52], [sx * 10, sz * 44], [sx * 44, sz * 10],
      );
    }
    treeSpots.push(...extra.slice(0, def.extraTrees));
  }
  treeSpots.forEach(([x, z], i) => {
    addProp(world, i % 2 ? 'tree-large' : 'tree-small', x, z, i * 1.3, (i % 2 ? 5.6 : 4.2) * def.treeScale, { collide: false, tint: def.treeTint, tintMix: def.id === 'city' || def.id === 'forest' ? 0 : 0.55 });
    world.colliders.push({ minX: x - 0.42, maxX: x + 0.42, minZ: z - 0.42, maxZ: z + 0.42, h: 3 });
  });

  // Fences + barriers + cones (low cover you can crouch behind)
  const fences: [number, number, number][] = [[-20, -10, 0], [20, 10, 0], [-10, 20, Math.PI / 2], [10, -20, Math.PI / 2], [46, 28, 0.7], [-46, -28, 0.7], [28, -46, 0], [-28, 46, Math.PI / 2], [68, -18, 0], [-68, 18, Math.PI / 2], [18, 68, 0], [-18, -68, Math.PI / 2]];
  for (const [x, z, r] of fences) addProp(world, 'fence', x, z, r, 1.18, { shrink: 1.0 });
  const barriers: [number, number, number][] = [[-14, 3.6, Math.PI / 2], [14, -3.6, Math.PI / 2], [3.6, 14, 0], [-3.6, -14, 0], [32.6, 18, 0], [-32.6, -18, 0], [18, 32.6, Math.PI / 2], [-18, -32.6, Math.PI / 2], [56.6, 18, 0], [-56.6, -18, 0], [18, 56.6, Math.PI / 2], [-18, -56.6, Math.PI / 2]];
  for (const [x, z, r] of barriers) addProp(world, 'construction-barrier', x, z, r, 1.02, { shrink: 0.97, footprintScale: 0.75 });
  [[-6, 6], [6, -6], [-6, -18], [18, 6], [6, 18], [-18, -6], [42, 42], [-42, -42], [42, -6], [-42, 6], [66, 6], [-66, -6], [6, 66], [-6, -66]].forEach(([x, z]) =>
    addProp(world, 'construction-cone', x, z, 0, 0.62, { shrink: 0.85, castShadow: false }));

  // Traffic lights at the crossroads
  [[7, 7], [-7, -7], [7, -7], [-7, 7], [43, 43], [-43, -43], [43, -43], [-43, 43], [67, 7], [-67, -7], [7, 67], [-7, -67]].forEach(([x, z], i) =>
    addProp(world, 'traffic-light', x, z, i * Math.PI / 2, 3.4, { shrink: 0.5, castShadow: false }));

  // Boundary hedge (visual) + invisible walls via bounds clamp
  const hedgeMat = new THREE.MeshLambertMaterial({ color: def.hedge });
  const mkHedge = (x: number, z: number, w: number, d: number) => {
    const m = new THREE.Mesh(new THREE.BoxGeometry(w, 2.2, d), hedgeMat);
    m.position.set(x, 1.1, z);
    m.castShadow = true; m.receiveShadow = true;
    group.add(m);
  };
  mkHedge(0, -BOUNDS - 1, BOUNDS * 2 + 4, 2);
  mkHedge(0, BOUNDS + 1, BOUNDS * 2 + 4, 2);
  mkHedge(-BOUNDS - 1, 0, 2, BOUNDS * 2 + 4);
  mkHedge(BOUNDS + 1, 0, 2, BOUNDS * 2 + 4);

  // Seeker cage is the target range at the south edge (built below).

  // ---------- Rooftop garages (hide / snipe from the roof) ----------
  // Four flat-roof garages with a walkable ramp, parapet cover and an AC
  // unit to crouch behind. Platforms/ramps feed groundHeightAt(); bots
  // use roofAccess waypoints (ramp base -> roof top -> hide spot).
  const roofMat = new THREE.MeshStandardMaterial({ color: 0x9aa7ba, roughness: 0.8 });
  const garageMat = new THREE.MeshStandardMaterial({ color: def.buildingTints[1] ?? 0xffe3c2, roughness: 0.75 });
  const rampMat = new THREE.MeshStandardMaterial({ color: 0x7c8aa0, roughness: 0.85 });
  const ROOF_H = 3.4;
  const garages: { x: number; z: number; rampDir: 1 | -1 }[] = [
    { x: 11, z: -28, rampDir: 1 }, { x: -11, z: 28, rampDir: -1 },
    { x: 29, z: 10, rampDir: -1 }, { x: -29, z: -10, rampDir: 1 },
    { x: 63, z: -44, rampDir: 1 }, { x: -63, z: 44, rampDir: -1 },
  ];
  for (const gr of garages) {
    const W = 9, D = 7;
    const body = new THREE.Mesh(new THREE.BoxGeometry(W, ROOF_H, D), garageMat);
    body.position.set(gr.x, ROOF_H / 2, gr.z);
    body.castShadow = true; body.receiveShadow = true;
    group.add(body);
    const slab = new THREE.Mesh(new THREE.BoxGeometry(W + 0.5, 0.22, D + 0.5), roofMat);
    slab.position.set(gr.x, ROOF_H + 0.11, gr.z);
    slab.castShadow = true; slab.receiveShadow = true;
    group.add(slab);
    // garage door + stripe so it reads as a building, not a block
    const door = new THREE.Mesh(new THREE.BoxGeometry(4.6, 2.3, 0.12),
      new THREE.MeshStandardMaterial({ color: 0x5d6b82, roughness: 0.6, metalness: 0.3 }));
    door.position.set(gr.x, 1.15, gr.z + (D / 2 + 0.07) * -gr.rampDir);
    group.add(door);
    const stripe = new THREE.Mesh(new THREE.BoxGeometry(W + 0.06, 0.4, D + 0.06),
      new THREE.MeshStandardMaterial({ color: def.hedge, roughness: 0.7 }));
    stripe.position.set(gr.x, ROOF_H - 0.45, gr.z);
    group.add(stripe);
    world.colliders.push({ minX: gr.x - W / 2, maxX: gr.x + W / 2, minZ: gr.z - D / 2, maxZ: gr.z + D / 2, h: ROOF_H + 0.22 });
    world.platforms.push({ minX: gr.x - W / 2 - 0.2, maxX: gr.x + W / 2 + 0.2, minZ: gr.z - D / 2 - 0.2, maxZ: gr.z + D / 2 + 0.2, topY: ROOF_H + 0.22 });
    // parapet on three sides (ramp side open in the middle)
    const parapet = (x: number, z: number, w: number, d: number) => {
      const m = new THREE.Mesh(new THREE.BoxGeometry(w, 0.55, d), roofMat);
      m.position.set(x, ROOF_H + 0.45, z);
      m.castShadow = true; m.receiveShadow = true;
      group.add(m);
      world.colliders.push({ minX: x - w / 2, maxX: x + w / 2, minZ: z - d / 2, maxZ: z + d / 2, h: ROOF_H + 0.72 });
    };
    parapet(gr.x - W / 2, gr.z, 0.35, D);
    parapet(gr.x + W / 2, gr.z, 0.35, D);
    parapet(gr.x, gr.z - (D / 2) * gr.rampDir, W, 0.35);
    parapet(gr.x - 3.1, gr.z + (D / 2) * gr.rampDir, 2.8, 0.35);
    parapet(gr.x + 3.1, gr.z + (D / 2) * gr.rampDir, 2.8, 0.35);
    // AC unit + crate cover on the roof
    const ac = new THREE.Mesh(new THREE.BoxGeometry(1.7, 0.95, 1.3),
      new THREE.MeshStandardMaterial({ color: 0xb9c4d4, roughness: 0.55, metalness: 0.35 }));
    ac.position.set(gr.x - 2.6, ROOF_H + 0.7, gr.z - 1.6 * gr.rampDir);
    ac.castShadow = true; ac.receiveShadow = true;
    group.add(ac);
    world.colliders.push({ minX: gr.x - 3.45, maxX: gr.x - 1.75, minZ: ac.position.z - 0.65, maxZ: ac.position.z + 0.65, h: ROOF_H + 1.18 });
    addProp(world, 'crate-medium', gr.x + 2.7, gr.z + 1.4 * gr.rampDir, 0.3, 0.95, { collide: false, castShadow: false, footprintScale: 0.62 })
      .position.y = ROOF_H + 0.22;
    world.colliders.push({ minX: gr.x + 2.1, maxX: gr.x + 3.3, minZ: gr.z + 1.4 * gr.rampDir - 0.6, maxZ: gr.z + 1.4 * gr.rampDir + 0.6, h: ROOF_H + 1.1 });
    // ramp: wedge from ground up to the roof edge (walkable slope)
    const rampLen = 7.5, rampW = 3.2;
    const rampShape = new THREE.Shape();
    rampShape.moveTo(0, 0); rampShape.lineTo(rampLen, 0); rampShape.lineTo(rampLen, ROOF_H + 0.22); rampShape.closePath();
    const rampGeo = new THREE.ExtrudeGeometry(rampShape, { depth: rampW, bevelEnabled: false });
    const ramp = new THREE.Mesh(rampGeo, rampMat);
    // local +X runs up the slope; rotate so it climbs toward the garage
    ramp.rotation.y = gr.rampDir > 0 ? Math.PI / 2 : -Math.PI / 2;
    const edgeZ = gr.z + (D / 2) * gr.rampDir;
    ramp.position.set(gr.x + rampW / 2, 0, edgeZ + rampLen * gr.rampDir);
    if (gr.rampDir < 0) ramp.position.x = gr.x - rampW / 2;
    ramp.castShadow = true; ramp.receiveShadow = true;
    group.add(ramp);
    const rampMinZ = Math.min(edgeZ, edgeZ + rampLen * gr.rampDir);
    const rampMaxZ = Math.max(edgeZ, edgeZ + rampLen * gr.rampDir);
    world.ramps.push({
      minX: gr.x - rampW / 2, maxX: gr.x + rampW / 2, minZ: rampMinZ, maxZ: rampMaxZ,
      axis: 'z', y0: gr.rampDir > 0 ? ROOF_H + 0.22 : 0, y1: gr.rampDir > 0 ? 0 : ROOF_H + 0.22,
    });
    // side rails on the ramp so it reads as a ramp, not a slide
    for (const sx of [-1, 1]) {
      const rail = new THREE.Mesh(new THREE.BoxGeometry(0.14, 0.14, rampLen + 0.6),
        new THREE.MeshStandardMaterial({ color: 0xffd23f, roughness: 0.5 }));
      rail.position.set(gr.x + sx * (rampW / 2), (ROOF_H + 0.22) / 2 + 0.55, (rampMinZ + rampMaxZ) / 2);
      rail.rotation.x = gr.rampDir * Math.atan2(ROOF_H + 0.22, rampLen);
      group.add(rail);
      // posts from the ramp surface up to the rail (no floating bars)
      for (const f of [0.08, 0.5, 0.92]) {
        const pz = rampMinZ + (rampMaxZ - rampMinZ) * f;
        const slopeY = gr.rampDir > 0 ? (1 - f) * (ROOF_H + 0.22) : f * (ROOF_H + 0.22);
        const post = new THREE.Mesh(new THREE.BoxGeometry(0.11, 0.62, 0.11),
          new THREE.MeshStandardMaterial({ color: 0xd9a91f, roughness: 0.55 }));
        post.position.set(gr.x + sx * (rampW / 2), slopeY + 0.28, pz);
        group.add(post);
      }
    }
    const spot = new THREE.Vector3(gr.x + 1.6, ROOF_H + 0.22, gr.z - 1.8 * gr.rampDir);
    world.roofAccess.push({
      base: new THREE.Vector3(gr.x, 0, edgeZ + (rampLen + 1.2) * gr.rampDir),
      top: new THREE.Vector3(gr.x, ROOF_H + 0.22, edgeZ - 1.2 * gr.rampDir),
      spot,
    });
  }

  // ---------- Seeker cage + target range backstop ----------
  // While hiders hide, seekers shoot moving targets on this wall for
  // bonus coins (src/range.ts). The solid backstop also blocks the
  // seekers' view of the city during the hide phase — fair and fun.
  const rangeGroup = new THREE.Group();
  group.add(rangeGroup);
  const rangeColliders: { c: Collider; h: number }[] = [];
  const addRangeCollider = (c: Collider) => {
    world.colliders.push(c);
    rangeColliders.push({ c, h: c.h });
  };
  const rangeWall = new THREE.Mesh(new THREE.BoxGeometry(17, 3.6, 0.5),
    new THREE.MeshStandardMaterial({ color: 0x2b3a67, roughness: 0.8 }));
  rangeWall.position.set(0, 1.8, 48.9);
  rangeWall.castShadow = true; rangeWall.receiveShadow = true;
  rangeGroup.add(rangeWall);
  addRangeCollider({ minX: -8.5, maxX: 8.5, minZ: 48.65, maxZ: 49.15, h: 3.6 });
  const rangeSign = (() => {
    const c = document.createElement('canvas'); c.width = 1024; c.height = 128;
    const g2 = c.getContext('2d')!;
    g2.fillStyle = '#16224d'; g2.fillRect(0, 0, 1024, 128);
    g2.fillStyle = '#ffd23f';
    g2.font = '900 74px Trebuchet MS, sans-serif';
    g2.textAlign = 'center'; g2.textBaseline = 'middle';
    g2.fillText('TARGET RANGE', 512, 66);
    const tex = new THREE.CanvasTexture(c);
    tex.colorSpace = THREE.SRGBColorSpace;
    const sign = new THREE.Mesh(new THREE.PlaneGeometry(9, 1.12),
      new THREE.MeshBasicMaterial({ map: tex }));
    sign.position.set(0, 2.92, 49.17);
    return sign;
  })();
  rangeGroup.add(rangeSign);
  for (const sx of [-1, 1]) {
    const side = new THREE.Mesh(new THREE.BoxGeometry(0.4, 2.6, 10.5),
      new THREE.MeshStandardMaterial({ color: 0x3a4a7a, roughness: 0.85 }));
    side.position.set(sx * 8.5, 1.3, 54);
    side.castShadow = true; side.receiveShadow = true;
    rangeGroup.add(side);
    addRangeCollider({ minX: sx * 8.5 - 0.2, maxX: sx * 8.5 + 0.2, minZ: 48.75, maxZ: 59.25, h: 2.6 });
  }
  // range floor mat + lane stripes
  const rangeFloor = new THREE.Mesh(new THREE.BoxGeometry(16.6, 0.06, 10.2),
    new THREE.MeshLambertMaterial({ color: 0x35477d }));
  rangeFloor.position.set(0, 0.03, 54);
  rangeFloor.receiveShadow = true;
  rangeGroup.add(rangeFloor);
  for (let i = 0; i < 5; i++) {
    const lane = new THREE.Mesh(new THREE.BoxGeometry(0.16, 0.075, 9.6),
      new THREE.MeshBasicMaterial({ color: i % 2 ? 0xffd23f : 0xffffff }));
    lane.position.set(-6 + i * 3, 0.04, 54);
    rangeGroup.add(lane);
  }
  // Hunt start: the whole range (backstop, sign, side walls, floor mat,
  // lane stripes) sinks into the ground and disappears. Seekers are
  // released immediately (movement colliders ghost), while shots/LOS
  // still respect the visible sinking wall until it is under.
  world.setRangeDrop = (amountRaw: number) => {
    const amount = Math.min(1, Math.max(0, amountRaw));
    world.rangeDrop = amount;
    const drop = 4.4 * amount;
    rangeGroup.position.y = -drop;
    rangeGroup.visible = amount < 1;
    for (const { c, h } of rangeColliders) {
      c.ghost = amount > 0;
      c.h = Math.max(0, h - drop);
    }
  };

  // ---------- Map extras (snow / beach / moon character) ----------
  const highFx = new THREE.Group();   // hidden on Low graphics
  group.add(highFx);
  if (def.id === 'snow') {
    const moundMat = new THREE.MeshLambertMaterial({ color: 0xffffff });
    [[-20, -30], [24, 30], [-34, 8], [34, -8], [8, 34], [-8, -34], [46, 46], [-46, -46], [66, -34], [-66, 34], [34, 66], [-34, -66]].forEach(([x, z]) => {
      const m = new THREE.Mesh(new THREE.SphereGeometry(2.6, 14, 10), moundMat);
      m.scale.y = 0.32;
      m.position.set(x, 0, z);
      m.receiveShadow = true;
      group.add(m);
      world.colliders.push({ minX: x - 2.2, maxX: x + 2.2, minZ: z - 2.2, maxZ: z + 2.2, h: 0.85 });
    });
    const iceMat = new THREE.MeshStandardMaterial({ color: 0xbfe6ff, roughness: 0.15, metalness: 0.1 });
    [[0, -18], [18, 0], [-18, 18]].forEach(([x, z]) => {
      const ice = new THREE.Mesh(new THREE.CircleGeometry(5.5, 22), iceMat);
      ice.rotation.x = -Math.PI / 2;
      ice.position.set(x, 0.16, z);
      ice.receiveShadow = true;
      group.add(ice);
    });
  } else if (def.id === 'beach') {
    // sea strip along the north edge + umbrellas
    const sea = new THREE.Mesh(new THREE.PlaneGeometry(180, 26),
      new THREE.MeshStandardMaterial({ color: 0x1493d8, roughness: 0.25, metalness: 0.1 }));
    sea.rotation.x = -Math.PI / 2;
    sea.position.set(0, 0.02, -74);
    group.add(sea);
    const foam = new THREE.Mesh(new THREE.BoxGeometry(180, 0.07, 1.6),
      new THREE.MeshLambertMaterial({ color: 0xffffff }));
    foam.position.set(0, 0.035, -61.2);
    group.add(foam);
    const umbCols = [0xff5964, 0xffd23f, 0x22d3ee, 0xff8fd8];
    [[-24, -30], [24, 30], [-34, 20], [34, -20], [64, -52], [-64, 52], [52, 64], [-52, -64]].forEach(([x, z], i) => {
      const pole = new THREE.Mesh(new THREE.CylinderGeometry(0.06, 0.06, 2.6, 8),
        new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.6 }));
      pole.position.set(x, 1.3, z);
      group.add(pole);
      const top = new THREE.Mesh(new THREE.ConeGeometry(2.1, 0.8, 10),
        new THREE.MeshStandardMaterial({ color: umbCols[i % 4], roughness: 0.7 }));
      top.position.set(x, 2.75, z);
      top.castShadow = true;
      group.add(top);
      world.colliders.push({ minX: x - 0.25, maxX: x + 0.25, minZ: z - 0.25, maxZ: z + 0.25, h: 2.6 });
    });
  } else if (def.id === 'space') {
    const craterMat = new THREE.MeshLambertMaterial({ color: 0x5d5f7d });
    [[-22, -26], [26, 24], [-30, 30], [12, -34], [62, -30], [-62, 30], [30, 62], [-30, -62]].forEach(([x, z]) => {
      const rim = new THREE.Mesh(new THREE.TorusGeometry(3.2, 0.55, 8, 22), craterMat);
      rim.rotation.x = Math.PI / 2;
      rim.position.set(x, 0.1, z);
      rim.receiveShadow = true;
      group.add(rim);
      const pit = new THREE.Mesh(new THREE.CircleGeometry(3.1, 22),
        new THREE.MeshLambertMaterial({ color: 0x43455e }));
      pit.rotation.x = -Math.PI / 2;
      pit.position.set(x, 0.025, z);
      group.add(pit);
      world.colliders.push({ minX: x - 3.4, maxX: x + 3.4, minZ: z - 3.4, maxZ: z + 3.4, h: 0.65 });
    });
  }
  // glowing crystals (moon) / flowers (others) — small color pops
  const crystalMat = new THREE.MeshStandardMaterial({
    color: def.id === 'space' ? 0x22d3ee : 0xff8fd8,
    emissive: def.id === 'space' ? 0x0e7a96 : 0x662244,
    roughness: 0.25, metalness: 0.1,
  });
  const crystals: THREE.Mesh[] = [];
  if (def.id === 'space') {
    [[-16, -12], [16, 12], [-40, 24], [40, -24], [24, -40], [-24, 40], [64, 16], [-64, -16], [16, -64], [-16, 64]].forEach(([x, z]) => {
      for (let i = 0; i < 3; i++) {
        const c = new THREE.Mesh(new THREE.ConeGeometry(0.32 - i * 0.07, 1.5 - i * 0.32, 6), crystalMat);
        c.position.set(x + (i - 1) * 0.5, (1.5 - i * 0.32) / 2 - 0.14, z + (i % 2) * 0.4);
        c.rotation.z = (i - 1) * 0.22;
        group.add(c);
        crystals.push(c);
      }
      world.colliders.push({ minX: x - 0.7, maxX: x + 0.7, minZ: z - 0.7, maxZ: z + 0.7, h: 1.5 });
    });
  }

  // ---------- Streetlights ----------
  const lampMat = new THREE.MeshBasicMaterial({ color: 0xfff2b0 });
  const coneMat = new THREE.MeshBasicMaterial({
    color: 0xffdf80, transparent: true, opacity: 0, depthWrite: false,
    blending: THREE.AdditiveBlending, side: THREE.DoubleSide,
  });
  const lampLights: THREE.PointLight[] = [];
  const lampMeshes: THREE.Mesh[] = [];
  const coneMeshes: THREE.Mesh[] = [];
  const lampSpots: [number, number, number][] = [
    [-18, 6.4, Math.PI], [18, -6.4, 0], [6.4, -18, -Math.PI / 2], [-6.4, 18, Math.PI / 2],
    [-76, -6.4, 0], [76, 6.4, Math.PI], [6.4, 76, -Math.PI / 2], [-6.4, -76, Math.PI / 2],
    [53.6, -18, Math.PI / 2], [-53.6, 18, -Math.PI / 2], [18, 53.6, Math.PI], [-18, -53.6, 0],
  ];
  for (const [x, z, r] of lampSpots) {
    addProp(world, 'light-curved', x, z, r, 4.6, { collide: false, castShadow: false });
    world.colliders.push({ minX: x - 0.25, maxX: x + 0.25, minZ: z - 0.25, maxZ: z + 0.25, h: 4.6 });
    // Lamp head hangs toward the road: offset in facing direction
    const lx = x + Math.sin(r) * 1.1, lz = z + Math.cos(r) * 1.1;
    const lamp = new THREE.Mesh(new THREE.SphereGeometry(0.32, 12, 10), lampMat.clone());
    lamp.position.set(lx, 4.45, lz);
    group.add(lamp);
    lampMeshes.push(lamp);
    const cone = new THREE.Mesh(new THREE.ConeGeometry(3.4, 4.4, 20, 1, true), coneMat.clone());
    cone.position.set(lx, 2.25, lz);
    group.add(cone);
    coneMeshes.push(cone);
    const pl = new THREE.PointLight(0xffb84d, 0, 20, 1.5);
    pl.position.set(lx, 4.3, lz);
    group.add(pl);
    lampLights.push(pl);
    world.streetlights.push(new THREE.Vector3(lx, 4.45, lz));
  }

  // ---------- Graphics dressing (glow, clouds, windows, headlights) ----------
  const glowTex = (() => {
    const c = document.createElement('canvas'); c.width = c.height = 128;
    const g2 = c.getContext('2d')!;
    const grad = g2.createRadialGradient(64, 64, 2, 64, 64, 62);
    grad.addColorStop(0, 'rgba(255,244,200,1)');
    grad.addColorStop(0.35, 'rgba(255,205,110,0.55)');
    grad.addColorStop(1, 'rgba(255,180,80,0)');
    g2.fillStyle = grad; g2.fillRect(0, 0, 128, 128);
    return new THREE.CanvasTexture(c);
  })();
  const lampGlows: THREE.Sprite[] = [];
  for (const l of world.streetlights) {
    const sp = new THREE.Sprite(new THREE.SpriteMaterial({
      map: glowTex, transparent: true, opacity: 0, depthWrite: false,
      blending: THREE.AdditiveBlending,
    }));
    sp.position.copy(l);
    sp.scale.setScalar(4.6);
    highFx.add(sp);
    lampGlows.push(sp);
  }
  // Lit windows at night: one InstancedMesh of warm window planes on the
  // building faces that look onto streets. Fades in with the night.
  const windowMat = new THREE.MeshBasicMaterial({ color: 0xffd98a, transparent: true, opacity: 0 });
  {
    const spots: { x: number; y: number; z: number; ry: number }[] = [];
    let seed = 7;
    const rnd = () => { seed = (seed * 16807) % 2147483647; return seed / 2147483647; };
    for (const b of buildingInfo) {
      const rows = Math.max(2, Math.floor(b.top / 3.1));
      const cols = Math.max(2, Math.floor(b.w / 2.6));
      for (let r = 0; r < rows; r++) {
        for (let col = 0; col < cols; col++) {
          if (rnd() < 0.42) continue;
          const y = 2.3 + r * 3.05;
          if (y > b.top - 1.1) continue;
          const face = rnd() < 0.5 ? 1 : -1;
          const lx = cols === 1 ? 0 : -b.w / 2 + 1.3 + col * ((b.w - 2.6) / (cols - 1));
          const lz = face * (b.d / 2 + 0.04);
          const cos = Math.cos(b.rot), sin = Math.sin(b.rot);
          spots.push({
            x: b.x + lx * cos + lz * sin,
            y,
            z: b.z - lx * sin + lz * cos,
            ry: b.rot + (face > 0 ? 0 : Math.PI),
          });
        }
      }
    }
    const inst = new THREE.InstancedMesh(new THREE.PlaneGeometry(0.85, 1.15), windowMat, spots.length);
    const m4 = new THREE.Matrix4();
    const q = new THREE.Quaternion();
    const e = new THREE.Euler();
    spots.forEach((s, i) => {
      e.set(0, s.ry, 0); q.setFromEuler(e);
      m4.compose(new THREE.Vector3(s.x, s.y, s.z), q, new THREE.Vector3(1, 1, 1));
      inst.setMatrixAt(i, m4);
    });
    inst.instanceMatrix.needsUpdate = true;
    highFx.add(inst);
  }
  // Car headlights at night (glow sprites at each car's nose)
  const carGlows: THREE.Sprite[] = [];
  for (const [, x, z, r] of cars) {
    const sp = new THREE.Sprite(new THREE.SpriteMaterial({
      map: glowTex, color: 0xfff6d8, transparent: true, opacity: 0, depthWrite: false,
      blending: THREE.AdditiveBlending,
    }));
    sp.position.set(x + Math.sin(r) * 2.1, 0.65, z + Math.cos(r) * 2.1);
    sp.scale.set(2.6, 1.5, 1);
    highFx.add(sp);
    carGlows.push(sp);
  }
  // Drifting cartoon clouds (day) — soft sprite puffs
  const cloudTex = (() => {
    const c = document.createElement('canvas'); c.width = 256; c.height = 128;
    const g2 = c.getContext('2d')!;
    for (const [x, y, r] of [[70, 82, 42], [128, 62, 54], [186, 82, 44], [104, 88, 40], [156, 88, 42]] as const) {
      const grad = g2.createRadialGradient(x, y, 4, x, y, r);
      grad.addColorStop(0, 'rgba(255,255,255,0.95)');
      grad.addColorStop(0.7, 'rgba(255,255,255,0.55)');
      grad.addColorStop(1, 'rgba(255,255,255,0)');
      g2.fillStyle = grad;
      g2.beginPath(); g2.arc(x, y, r, 0, Math.PI * 2); g2.fill();
    }
    return new THREE.CanvasTexture(c);
  })();
  const clouds: THREE.Sprite[] = [];
  for (let i = 0; i < 13; i++) {
    const sp = new THREE.Sprite(new THREE.SpriteMaterial({
      map: cloudTex, transparent: true, opacity: 0.85, depthWrite: false,
    }));
    const a = (i / 13) * Math.PI * 2;
    sp.position.set(Math.cos(a) * (95 + (i % 4) * 22), 52 + (i % 5) * 7, Math.sin(a) * (95 + (i % 4) * 22));
    sp.scale.set(46 + (i % 3) * 14, 17 + (i % 3) * 5, 1);
    highFx.add(sp);
    clouds.push(sp);
  }
  // Blinking red antenna on a corner tower + Earth in the moon sky
  const antenna = new THREE.Mesh(new THREE.CylinderGeometry(0.07, 0.12, 7, 6),
    new THREE.MeshStandardMaterial({ color: 0x555c6e, roughness: 0.6, metalness: 0.5 }));
  antenna.position.set(-50, 15 * 2.2 * def.towerScale + 3.2, -50);
  group.add(antenna);
  const antennaBase = new THREE.Mesh(new THREE.BoxGeometry(1.5, 0.8, 1.5),
    new THREE.MeshStandardMaterial({ color: 0x707d94, roughness: 0.7, metalness: 0.3 }));
  antennaBase.position.set(-50, 15 * 2.2 * def.towerScale + 0.35, -50);
  group.add(antennaBase);
  const antennaLight = new THREE.Mesh(new THREE.SphereGeometry(0.34, 10, 8),
    new THREE.MeshBasicMaterial({ color: 0xff3355, transparent: true, opacity: 0.9 }));
  antennaLight.position.set(-50, 15 * 2.2 * def.towerScale + 6.8, -50);
  group.add(antennaLight);
  let earth: THREE.Mesh | null = null;
  if (def.id === 'space') {
    earth = new THREE.Mesh(new THREE.SphereGeometry(11, 24, 18),
      new THREE.MeshBasicMaterial({ color: 0x3f8fe8 }));
    earth.position.set(85, 78, -150);
    group.add(earth);
    const land = new THREE.Mesh(new THREE.SphereGeometry(11.15, 18, 12, 0.6, 1.5, 0.7, 1.1),
      new THREE.MeshBasicMaterial({ color: 0x3ddc84 }));
    land.position.copy(earth.position);
    group.add(land);
  }
  let quality: 'low' | 'medium' | 'high' = 'high';
  world.setQuality = (level) => {
    quality = level;
    highFx.visible = level !== 'low';
    clouds.forEach(c => (c.visible = level === 'high'));
  };
  world.update = (time, dt) => {
    for (const c of clouds) {
      c.position.x += dt * 1.1;
      if (c.position.x > 190) c.position.x = -190;
    }
    (antennaLight.material as THREE.MeshBasicMaterial).opacity =
      0.25 + 0.75 * Math.max(0, Math.sin(time * 2.4));
    if (crystals.length) {
      const pulse = 0.75 + 0.45 * Math.sin(time * 2.1);
      crystalMat.emissiveIntensity = pulse;
    }
    void quality;
  };

  // ---------- Sky, sun, moon, stars ----------
  // Gradient sky dome: vivid blue day -> orange/purple sunset -> deep
  // blue-purple night, with a warm sun glow that tracks the sun light.
  const skyUniforms = {
    topColor: { value: new THREE.Color(def.skyTop) },
    horizonColor: { value: new THREE.Color(def.skyDay) },
    sunDir: { value: new THREE.Vector3(0.45, 0.72, 0.3).normalize() },
    sunColor: { value: new THREE.Color(0xffe9b0) },
    sunAmt: { value: 1 },
  };
  const skyDome = new THREE.Mesh(
    new THREE.SphereGeometry(330, 24, 14),
    new THREE.ShaderMaterial({
      uniforms: skyUniforms,
      side: THREE.BackSide,
      depthWrite: false,
      fog: false,
      vertexShader: `varying vec3 vDir; void main(){ vDir = normalize(position); gl_Position = projectionMatrix * modelViewMatrix * vec4(position,1.0); }`,
      fragmentShader: `
        uniform vec3 topColor; uniform vec3 horizonColor;
        uniform vec3 sunDir; uniform vec3 sunColor; uniform float sunAmt;
        varying vec3 vDir;
        void main(){
          float h = clamp(vDir.y, -0.08, 1.0);
          vec3 col = mix(horizonColor, topColor, pow(max(h, 0.0), 0.58));
          float sunDot = max(dot(normalize(vDir), normalize(sunDir)), 0.0);
          col += sunColor * (pow(sunDot, 220.0) * 0.95 + pow(sunDot, 7.0) * 0.30) * sunAmt;
          gl_FragColor = vec4(col, 1.0);
        }`,
    }),
  );
  group.add(skyDome);
  const skyDay = new THREE.Color(def.skyDay);
  const skySunset = new THREE.Color(0xff9a5c);
  const skyNight = new THREE.Color(0x3a3f8f);
  const topDay = new THREE.Color(def.skyTop);
  const topSunset = new THREE.Color(0x5a4fcf);
  const topNight = new THREE.Color(0x0d1445);
  scene.background = skyDay.clone();
  scene.fog = new THREE.Fog(skyDay.clone(), 95, 270);

  const hemi = new THREE.HemisphereLight(0xcfeaff, 0x3fae4e, 1.05);
  group.add(hemi);
  const sun = new THREE.DirectionalLight(0xfff0d0, 2.7);
  sun.position.set(46, 68, 28);
  sun.castShadow = true;
  sun.shadow.mapSize.set(2048, 2048);
  sun.shadow.camera.left = -95; sun.shadow.camera.right = 95;
  sun.shadow.camera.top = 95; sun.shadow.camera.bottom = -95;
  sun.shadow.camera.far = 190;
  sun.shadow.bias = -0.0003;
  sun.shadow.normalBias = 0.035;
  group.add(sun);
  group.add(sun.target);
  world.sun = sun;
  const amb = new THREE.AmbientLight(0xffffff, 0.28);
  group.add(amb);

  const moon = new THREE.Mesh(
    new THREE.SphereGeometry(4, 20, 16),
    new THREE.MeshBasicMaterial({ color: 0xf5f0d0, transparent: true, opacity: 0 }),
  );
  moon.position.set(-70, 62, -110);
  group.add(moon);

  const starGeo = new THREE.BufferGeometry();
  const starPos: number[] = [];
  for (let i = 0; i < 700; i++) {
    const a = Math.random() * Math.PI * 2, e = Math.random() * Math.PI * 0.45 + 0.08, r = 170;
    starPos.push(Math.cos(a) * Math.cos(e) * r, Math.sin(e) * r, Math.sin(a) * Math.cos(e) * r);
  }
  starGeo.setAttribute('position', new THREE.Float32BufferAttribute(starPos, 3));
  const starMat = new THREE.PointsMaterial({ color: 0xffffff, size: 1.6, sizeAttenuation: false, transparent: true, opacity: 0 });
  group.add(new THREE.Points(starGeo, starMat));

  const tmpColor = new THREE.Color();
  world.setNight = (t: number) => {
    // t: 0 day -> 0.5 sunset -> 1 night
    if (t < 0.5) tmpColor.copy(skyDay).lerp(skySunset, t * 2);
    else tmpColor.copy(skySunset).lerp(skyNight, (t - 0.5) * 2);
    (scene.background as THREE.Color).copy(tmpColor);
    (scene.fog as THREE.Fog).color.copy(tmpColor);
    if (t < 0.5) skyUniforms.topColor.value.copy(topDay).lerp(topSunset, t * 2);
    else skyUniforms.topColor.value.copy(topSunset).lerp(topNight, (t - 0.5) * 2);
    skyUniforms.horizonColor.value.copy(tmpColor);
    const dayAmt = 1 - t;
    sun.intensity = 0.4 + dayAmt * 2.3;
    sun.color.setHex(0xfff0d0).lerp(new THREE.Color(0xff8c42), Math.min(1, t * 1.6));
    sun.position.set(46 - t * 88, 68 - t * 50, 28);
    skyUniforms.sunDir.value.copy(sun.position).normalize();
    skyUniforms.sunColor.value.copy(sun.color);
    skyUniforms.sunAmt.value = Math.max(0, 1 - t * 1.25);
    hemi.intensity = 0.55 + dayAmt * 0.5;
    hemi.color.setHex(0xcfeaff).lerp(new THREE.Color(0x6678e8), t);
    hemi.groundColor.setHex(0x3fae4e).lerp(new THREE.Color(0x27356e), t);
    amb.intensity = 0.22 + dayAmt * 0.08;
    const lampAmt = THREE.MathUtils.smoothstep(t, 0.45, 0.85);
    lampLights.forEach(l => (l.intensity = lampAmt * 78));
    lampGlows.forEach(sp => ((sp.material as THREE.SpriteMaterial).opacity = lampAmt * 0.75));
    carGlows.forEach(sp => ((sp.material as THREE.SpriteMaterial).opacity = lampAmt * 0.55));
    windowMat.opacity = lampAmt * 0.92;
    clouds.forEach(sp => ((sp.material as THREE.SpriteMaterial).opacity = 0.85 * (1 - t * 0.82)));
    lampMeshes.forEach(m => ((m.material as THREE.MeshBasicMaterial).color.setHex(0xfff2b0).multiplyScalar(0.35 + lampAmt * 1.4)));
    coneMeshes.forEach(m => ((m.material as THREE.MeshBasicMaterial).opacity = lampAmt * 0.17));
    (moon.material as THREE.MeshBasicMaterial).opacity = THREE.MathUtils.smoothstep(t, 0.6, 1);
    starMat.opacity = THREE.MathUtils.smoothstep(t, 0.65, 1) * 0.95;
  };
  world.setNight(0);

  // ---------- Spawns / hide spots / patrol ----------
  world.hiderSpawns = [
    new THREE.Vector3(-14, 0, -14), new THREE.Vector3(14, 0, -14),
    new THREE.Vector3(-14, 0, 14), new THREE.Vector3(14, 0, 14),
    new THREE.Vector3(0, 0, -20), new THREE.Vector3(-20, 0, 0),
    new THREE.Vector3(44, 0, -14), new THREE.Vector3(-44, 0, 14),
    new THREE.Vector3(-68, 0, -68), new THREE.Vector3(68, 0, 68),
  ];
  // Hide spots: alleys between paired buildings, behind towers, by cars,
  // crates, dumpsters and trees — spread across the whole bigger city.
  const hs: [number, number][] = [];
  for (const sx of [-1, 1]) for (const sz of [-1, 1]) {
    hs.push(
      [sx * 19, sz * 18],        // inner alley
      [sx * 13, sz * 24.5],      // behind inner building
      [sx * 25, sz * 11.5],      // front corner of inner pair
      [sx * 56.5, sz * 18],      // beside outer tower
      [sx * 18, sz * 56.5],      // behind outer building
      [sx * 44, sz * 50],        // beside corner tower
      [sx * 50, sz * 44],        // front of corner tower
      [sx * 28, sz * 28],        // trees at block corner
      [sx * 67, sz * 18],        // outer alley
      [sx * 74, sz * 33],        // between outer buildings
      [sx * 33, sz * 74],        // outer back street
      [sx * 80, sz * 80],        // far corner
      [sx * 63, sz * 63],        // outer block corner trees
    );
  }
  hs.push(
    [-22, 5.8], [20, -5.8], [5.8, -24], [-5.8, 26], [48, 5.8], [-48, -5.8],
    [41.8, -18], [-41.8, 18], [18, 41.8], [-18, -41.8],
    [-10.6, -9], [10.6, 9], [45.6, -12], [-45.6, 12], [69.6, -28], [-69.6, 28], [28, 69.6], [-28, -69.6],
  );
  world.hideSpots = hs.map(([x, z]) => new THREE.Vector3(x, 0, z));
  // Rooftop hide spots (bots navigate via roofAccess waypoints)
  for (const ra of world.roofAccess) world.hideSpots.push(ra.spot.clone());
  world.patrolPoints = [];
  for (const x of [-60, -36, 0, 36, 60]) for (const z of [-60, -36, 0, 36, 60]) {
    world.patrolPoints.push(new THREE.Vector3(x, 0, z));
  }
  world.patrolPoints.push(
    new THREE.Vector3(-76, 0, 0), new THREE.Vector3(76, 0, 0),
    new THREE.Vector3(0, 0, -76), new THREE.Vector3(0, 0, 44),
    new THREE.Vector3(-18, 0, 0), new THREE.Vector3(18, 0, 0),
    new THREE.Vector3(0, 0, -18), new THREE.Vector3(0, 0, 18),
    new THREE.Vector3(-19, 0, -18), new THREE.Vector3(19, 0, 18),
    new THREE.Vector3(19, 0, -18), new THREE.Vector3(-19, 0, 18),
  );

  return world;
}

/** Walkable ground height at x/z: rooftops and ramps included. */
export function groundHeightAt(world: World, x: number, z: number): number {
  let y = 0;
  for (const p of world.platforms) {
    if (x >= p.minX && x <= p.maxX && z >= p.minZ && z <= p.maxZ) y = Math.max(y, p.topY);
  }
  for (const r of world.ramps) {
    if (x >= r.minX && x <= r.maxX && z >= r.minZ && z <= r.maxZ) {
      const f = r.axis === 'z'
        ? (z - r.minZ) / Math.max(0.001, r.maxZ - r.minZ)
        : (x - r.minX) / Math.max(0.001, r.maxX - r.minX);
      y = Math.max(y, r.y0 + (r.y1 - r.y0) * f);
    }
  }
  return y;
}

/**
 * Push a circle (actor) out of all colliders + clamp to bounds.
 * feetY makes it height-aware: an actor standing on a roof is not pushed
 * out by the building under them, but parapets still block.
 */
export function collideCircle(world: World, pos: THREE.Vector3, radius: number, feetY = 0) {
  for (const c of world.colliders) {
    if (c.ghost) continue; // sinking range walls release movement at once
    if (feetY >= c.h - 0.35) continue;
    const nx = Math.max(c.minX, Math.min(pos.x, c.maxX));
    const nz = Math.max(c.minZ, Math.min(pos.z, c.maxZ));
    const dx = pos.x - nx, dz = pos.z - nz;
    const d2 = dx * dx + dz * dz;
    if (d2 < radius * radius) {
      if (d2 > 1e-8) {
        const d = Math.sqrt(d2);
        pos.x = nx + (dx / d) * radius;
        pos.z = nz + (dz / d) * radius;
      } else {
        // center inside box: push out along smallest penetration
        const pl = pos.x - c.minX, pr = c.maxX - pos.x, pb = pos.z - c.minZ, pt = c.maxZ - pos.z;
        const m = Math.min(pl, pr, pb, pt);
        if (m === pl) pos.x = c.minX - radius;
        else if (m === pr) pos.x = c.maxX + radius;
        else if (m === pb) pos.z = c.minZ - radius;
        else pos.z = c.maxZ + radius;
      }
    }
  }
  const b = world.bounds - radius;
  pos.x = Math.max(-b, Math.min(b, pos.x));
  pos.z = Math.max(-b, Math.min(b, pos.z));
}

/** Ray vs world colliders. Returns nearest hit distance or Infinity. */
export function raycastWorld(world: World, origin: THREE.Vector3, dir: THREE.Vector3, maxDist: number): number {
  let best = Infinity;
  for (const c of world.colliders) {
    // slab test in XZ, then check Y at entry/exit
    let tmin = 0, tmax = maxDist;
    if (Math.abs(dir.x) < 1e-8) { if (origin.x < c.minX || origin.x > c.maxX) continue; }
    else {
      let t1 = (c.minX - origin.x) / dir.x, t2 = (c.maxX - origin.x) / dir.x;
      if (t1 > t2) [t1, t2] = [t2, t1];
      tmin = Math.max(tmin, t1); tmax = Math.min(tmax, t2);
      if (tmin > tmax) continue;
    }
    if (Math.abs(dir.z) < 1e-8) { if (origin.z < c.minZ || origin.z > c.maxZ) continue; }
    else {
      let t1 = (c.minZ - origin.z) / dir.z, t2 = (c.maxZ - origin.z) / dir.z;
      if (t1 > t2) [t1, t2] = [t2, t1];
      tmin = Math.max(tmin, t1); tmax = Math.min(tmax, t2);
      if (tmin > tmax) continue;
    }
    const yAt = origin.y + dir.y * tmin;
    const yAt2 = origin.y + dir.y * tmax;
    const yLo = Math.min(yAt, yAt2), yHi = Math.max(yAt, yAt2);
    if (yHi < 0 || yLo > c.h) continue;
    // find t where y crosses into [0,h]
    let tHit = tmin;
    if (yAt > c.h && dir.y < -1e-8) tHit = (c.h - origin.y) / dir.y;
    else if (yAt < 0 && dir.y > 1e-8) tHit = -origin.y / dir.y;
    if (tHit >= 0 && tHit <= tmax && tHit < best) best = tHit;
  }
  // ground
  if (dir.y < -1e-8) {
    const t = -origin.y / dir.y;
    if (t > 0 && t < best) best = t;
  }
  return best;
}

/** Is there a clear line of sight between two points? */
export function hasLOS(world: World, a: THREE.Vector3, b: THREE.Vector3): boolean {
  const dir = new THREE.Vector3().subVectors(b, a);
  const dist = dir.length();
  if (dist < 0.01) return true;
  dir.divideScalar(dist);
  return raycastWorld(world, a, dir, dist) >= dist - 0.05;
}

/** How "lit" a position is at night (0 dark .. 1 under a streetlight). */
export function litAmount(world: World, pos: THREE.Vector3): number {
  let best = 0;
  for (const l of world.streetlights) {
    const d = Math.hypot(pos.x - l.x, pos.z - l.z);
    best = Math.max(best, THREE.MathUtils.clamp(1 - d / 8, 0, 1));
  }
  return best;
}
