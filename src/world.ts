// The Mini Snipers city: ONE big city map (216 x 216 m) for Night Hunt.
// Avenues on a 36 m grid, 36 blocks — shop/house pairs with alleys,
// corner skyscrapers, a park, a market, a clock-tower plaza, a parking
// deck and ramp-access rooftops. Everything is scaled against the
// 1.72 m characters: doors 2.15 m, floors 3 m, cars ~4.4 m long,
// streetlights 5.8 m, trees 5.5-7.5 m. Colliders match the visuals.
// Graphics: canvas textures (asphalt/concrete/grass/brick/roof), instanced
// facade windows/doors/trim/markings, gradient sky, day->sunset->night
// rig, lit windows + lamp glow at night, weather hook (rain/fog/wet).
import * as THREE from 'three';
import { placeModel } from './assets';
import { mapById, CITY_BOUNDS } from './maps';

export interface Collider {
  minX: number; maxX: number; minZ: number; maxZ: number; h: number;
  // Ghost colliders no longer block movement but still block shots/LOS
  // (the sinking target-range walls at hunt start).
  ghost?: boolean;
}

export interface Platform { minX: number; maxX: number; minZ: number; maxZ: number; topY: number; }
export interface Ramp { minX: number; maxX: number; minZ: number; maxZ: number; axis: 'x' | 'z'; y0: number; y1: number; }
export interface RoofAccess { base: THREE.Vector3; top: THREE.Vector3; spot: THREE.Vector3; }

export type WeatherKind = 'clear' | 'rain' | 'fog';

export interface World {
  group: THREE.Group;
  colliders: Collider[];
  platforms: Platform[];      // walkable rooftops
  ramps: Ramp[];              // walkable slopes up to rooftops
  roofAccess: RoofAccess[];   // bot waypoints: ramp base -> roof -> hide spot
  gravity: number;            // 1 = Earth
  hideSpots: THREE.Vector3[];
  patrolPoints: THREE.Vector3[];
  seekerSpawn: THREE.Vector3;
  hiderSpawns: THREE.Vector3[];
  streetlights: THREE.Vector3[]; // lamp positions (for "lit" checks)
  setNight: (t: number) => void; // 0 = day, 1 = night
  // Weather hook for gameplay: rain = falling rain + wet dark/glossy
  // ground + closer fog; fog = thick fog + damp ground; clear resets.
  // amount 0..1 blends the effect. Safe to call any time; combines with
  // setNight (fog/sky colors stay matched to the time of day).
  setWeather: (kind: WeatherKind, amount?: number) => void;
  weather: { kind: WeatherKind; amount: number };
  // Target range drop: 0 = walls up, 1 = sunk away and gone. Movement
  // colliders release as soon as the drop starts; shot/LOS blocking
  // tracks the sinking wall height until it is fully gone.
  setRangeDrop: (amount: number) => void;
  rangeDrop: number;
  update: (time: number, dt: number) => void; // clouds, antenna, rain, fountain
  setQuality: (level: 'low' | 'medium' | 'high') => void; // graphics tiers
  bounds: number;                // half-size of play area
  sun: THREE.DirectionalLight;   // for graphics settings (shadow size)
  dispose: () => void;           // remove everything from the scene
}

const BOUNDS = CITY_BOUNDS; // 108 -> 216 x 216 m arena (was 84 / 168 m)
const AVENUES = [-72, -36, 0, 36, 72];       // road centre lines, 12 m wide
const BLOCKS = [-93, -54, -18, 18, 54, 93];  // block centre lines
const CHAR_H = 1.72;                          // character height = scale ref

// Deterministic RNG so every client builds the identical city (net play).
function mulberry32(seed: number) {
  let a = seed >>> 0;
  return () => {
    a |= 0; a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

interface PropOpts {
  targetW?: number; collide?: boolean; shrink?: number;
  heightScale?: number; footprintScale?: number;
  scaleX?: number; scaleZ?: number; y?: number;
  tint?: number; tintMix?: number; castShadow?: boolean;
}

function addProp(
  world: World, name: string, x: number, z: number, rotY: number,
  targetH: number, opts: PropOpts = {},
): THREE.Group {
  const g = placeModel(name, targetH, opts.targetW || 0);
  if (opts.heightScale) g.scale.y = opts.heightScale;
  const fs = opts.footprintScale || 1;
  g.scale.x = fs * (opts.scaleX || 1);
  g.scale.z = fs * (opts.scaleZ || 1);
  if (opts.tint !== undefined && opts.tintMix !== 0) {
    const tintCol = new THREE.Color(opts.tint);
    g.traverse((o: any) => {
      if (o.isMesh && o.material) {
        o.material = o.material.clone();
        if (o.material.color) {
          if (opts.tintMix) o.material.color.lerp(tintCol, opts.tintMix);
          else o.material.color.multiply(tintCol);
        }
        if ('roughness' in o.material) o.material.roughness = 0.74;
      }
    });
  }
  if (opts.castShadow === false) g.traverse((o: any) => { if (o.isMesh) o.castShadow = false; });
  g.position.set(x, opts.y || 0, z);
  g.rotation.y = rotY;
  world.group.add(g);
  const size: THREE.Vector3 = g.userData.size;
  if (opts.collide !== false) {
    const shrink = opts.shrink ?? 0.97;
    const sw = size.x * g.scale.x, sd = size.z * g.scale.z;
    const hw = (Math.abs(Math.cos(rotY)) * sw + Math.abs(Math.sin(rotY)) * sd) / 2 * shrink;
    const hd = (Math.abs(Math.sin(rotY)) * sw + Math.abs(Math.cos(rotY)) * sd) / 2 * shrink;
    world.colliders.push({
      minX: x - hw, maxX: x + hw, minZ: z - hd, maxZ: z + hd,
      h: (opts.y || 0) + size.y * (opts.heightScale || 1),
    });
  }
  return g;
}

// ---- canvas textures (detail up close instead of flat color) ----
function canvasTex(size: number, draw: (g: CanvasRenderingContext2D, s: number) => void, repeat = 1): THREE.CanvasTexture {
  const c = document.createElement('canvas'); c.width = c.height = size;
  draw(c.getContext('2d')!, size);
  const tex = new THREE.CanvasTexture(c);
  tex.wrapS = tex.wrapT = THREE.RepeatWrapping;
  tex.repeat.set(repeat, repeat);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 4;
  return tex;
}
function speckle(g: CanvasRenderingContext2D, s: number, n: number, cols: string[], w = 2.4, h = 2.4, rng = Math.random) {
  for (let i = 0; i < n; i++) {
    g.fillStyle = cols[Math.floor(rng() * cols.length)];
    g.fillRect(rng() * s, rng() * s, w * (0.5 + rng()), h * (0.5 + rng()));
  }
}

export function buildWorld(scene: THREE.Scene, mapId = 'city'): World {
  const def = mapById(mapId); // always the city now (single map)
  const rng = mulberry32(20261212);
  const group = new THREE.Group();
  scene.add(group);
  const world: World = {
    group, colliders: [], platforms: [], ramps: [], roofAccess: [], gravity: def.gravity,
    hideSpots: [], patrolPoints: [],
    seekerSpawn: new THREE.Vector3(0, 0, 55.5),
    hiderSpawns: [], streetlights: [], setNight: () => {},
    setWeather: () => {}, weather: { kind: 'clear', amount: 0 },
    setRangeDrop: () => {}, rangeDrop: 0,
    update: () => {}, setQuality: () => {}, bounds: BOUNDS,
    sun: undefined as unknown as THREE.DirectionalLight,
    dispose: () => { scene.remove(group); },
  };
  const highFx = new THREE.Group(); // glow/clouds/cones: hidden on Low
  group.add(highFx);

  // Wet-look registry: materials that darken + gloss up in rain.
  const wetMats: { mat: THREE.MeshStandardMaterial; base: THREE.Color; rough: number }[] = [];
  const std = (color: number, rough = 0.9, map?: THREE.Texture, wet = false) => {
    const m = new THREE.MeshStandardMaterial(map ? { color, roughness: rough, metalness: 0, map } : { color, roughness: rough, metalness: 0 });
    if (wet) wetMats.push({ mat: m, base: new THREE.Color(color), rough });
    return m;
  };

  const grassTex = canvasTex(256, (g, s) => {
    g.fillStyle = '#ffffff'; g.fillRect(0, 0, s, s);
    speckle(g, s, 4200, ['#d8e8d2', '#c2dcba', '#e6f2e0', '#b4d4ac', '#cfe6c6'], 2, 3.4, rng);
    speckle(g, s, 240, ['rgba(90,110,80,0.35)'], 4, 1.8, rng);
  }, 60);
  const asphaltTex = canvasTex(256, (g, s) => {
    g.fillStyle = '#4a4f58'; g.fillRect(0, 0, s, s);
    speckle(g, s, 3600, ['#565c66', '#3f444d', '#616874', '#383d45', '#6b7280'], 2, 2, rng);
    g.strokeStyle = 'rgba(30,33,38,0.5)'; g.lineWidth = 1.4;
    for (let i = 0; i < 5; i++) {
      g.beginPath(); let x = rng() * s, y = rng() * s; g.moveTo(x, y);
      for (let j = 0; j < 4; j++) { x += (rng() - 0.5) * 70; y += (rng() - 0.5) * 70; g.lineTo(x, y); }
      g.stroke();
    }
  }, 1);
  const concreteTex = canvasTex(256, (g, s) => {
    g.fillStyle = '#ffffff'; g.fillRect(0, 0, s, s);
    speckle(g, s, 2600, ['#e8ebef', '#dde1e7', '#f2f4f7', '#d3d9e0'], 2.2, 2.2, rng);
    g.strokeStyle = 'rgba(120,130,145,0.55)'; g.lineWidth = 3;
    g.strokeRect(0, 0, s, s);
    g.beginPath(); g.moveTo(s / 2, 0); g.lineTo(s / 2, s); g.moveTo(0, s / 2); g.lineTo(s, s / 2); g.stroke();
  }, 6);
  const plazaTex = canvasTex(256, (g, s) => {
    g.fillStyle = '#e9dcc4'; g.fillRect(0, 0, s, s);
    speckle(g, s, 2200, ['#e0d0ae', '#f2e7cf', '#d8c69e', '#efe0c2'], 2.4, 2.4, rng);
    g.strokeStyle = 'rgba(150,130,95,0.6)'; g.lineWidth = 4;
    for (let i = 0; i <= 4; i++) {
      g.beginPath(); g.moveTo((i * s) / 4, 0); g.lineTo((i * s) / 4, s); g.stroke();
      g.beginPath(); g.moveTo(0, (i * s) / 4); g.lineTo(s, (i * s) / 4); g.stroke();
    }
  }, 8);
  const brickTex = canvasTex(256, (g, s) => {
    g.fillStyle = '#cbb9a8'; g.fillRect(0, 0, s, s);
    const bh = s / 10, bw = s / 4;
    for (let r = 0; r < 10; r++) {
      for (let col = -1; col < 5; col++) {
        const x = col * bw + (r % 2 ? bw / 2 : 0);
        const v = 0.88 + rng() * 0.24;
        g.fillStyle = `rgb(${Math.floor(168 * v)},${Math.floor(96 * v)},${Math.floor(74 * v)})`;
        g.fillRect(x + 2, r * bh + 2, bw - 4, bh - 4);
      }
    }
    speckle(g, s, 900, ['rgba(80,50,40,0.25)', 'rgba(255,230,210,0.2)'], 2, 2, rng);
  }, 2);
  const stoneTex = canvasTex(256, (g, s) => {
    g.fillStyle = '#d8d2c4'; g.fillRect(0, 0, s, s);
    speckle(g, s, 2400, ['#cfc7b4', '#e4ddcd', '#c2b9a4', '#ded6c6'], 2.6, 2.6, rng);
    g.strokeStyle = 'rgba(130,120,100,0.5)'; g.lineWidth = 3;
    for (let i = 0; i <= 4; i++) { g.beginPath(); g.moveTo(0, (i * s) / 4); g.lineTo(s, (i * s) / 4); g.stroke(); }
  }, 2);
  const roofTex = canvasTex(256, (g, s) => {
    g.fillStyle = '#5d6470'; g.fillRect(0, 0, s, s);
    speckle(g, s, 3800, ['#6a7280', '#525965', '#767f8d', '#49505c'], 2, 2, rng);
  }, 3);
  const hedgeTex = canvasTex(256, (g, s) => {
    g.fillStyle = '#2c7a44'; g.fillRect(0, 0, s, s);
    speckle(g, s, 5200, ['#359653', '#226638', '#41ad63', '#1c5730', '#4cbb70'], 3.4, 3.4, rng);
  }, 24);

  // Shared geometry/materials + box helper (unit box, scaled per mesh).
  const unitBox = new THREE.BoxGeometry(1, 1, 1);
  const matConcrete = std(0xd9dee6, 0.92, concreteTex, true);
  const matCurb = std(0x9aa3b1, 0.95, undefined, true);
  const matAsphalt = std(0xffffff, 0.94, asphaltTex, true);
  const matPlaza = std(0xffffff, 0.9, plazaTex, true);
  const matBrick = std(0xffffff, 0.92, brickTex);
  const matStone = std(0xffffff, 0.9, stoneTex);
  const matRoof = std(0xffffff, 0.96, roofTex, true);
  const matTrim = std(0xf2f0e8, 0.8);
  const matDarkMetal = std(0x3d4654, 0.55);
  const matWood = std(0x9a6b42, 0.85);
  const matYellow = std(0xf5c542, 0.6);

  function addBox(
    x: number, y: number, z: number, w: number, h: number, d: number,
    mat: THREE.Material, opts: { rotY?: number; collide?: boolean; cast?: boolean; parent?: THREE.Group } = {},
  ): THREE.Mesh {
    const m = new THREE.Mesh(unitBox, mat);
    m.scale.set(w, h, d);
    m.position.set(x, y, z);
    if (opts.rotY) m.rotation.y = opts.rotY;
    m.castShadow = !!opts.cast;
    m.receiveShadow = true;
    (opts.parent || group).add(m);
    if (opts.collide) {
      const rot = Math.abs(Math.sin(opts.rotY || 0)) > 0.5;
      const hw = (rot ? d : w) / 2, hd = (rot ? w : d) / 2;
      world.colliders.push({ minX: x - hw, maxX: x + hw, minZ: z - hd, maxZ: z + hd, h: y + h / 2 });
    }
    return m;
  }

  // Instanced detail collectors (one draw call each).
  interface Inst { x: number; y: number; z: number; sx: number; sy: number; sz: number; ry: number; rx?: number; rz?: number; col?: number }
  const instLists = new Map<string, Inst[]>();
  const inst = (key: string, i: Inst) => {
    if (!instLists.has(key)) instLists.set(key, []);
    instLists.get(key)!.push(i);
  };
  function buildInstanced(key: string, mat: THREE.Material, parent: THREE.Group = group, geo: THREE.BufferGeometry = unitBox): THREE.InstancedMesh | null {
    const list = instLists.get(key);
    if (!list || !list.length) return null;
    const im = new THREE.InstancedMesh(geo, mat, list.length);
    const m4 = new THREE.Matrix4(), q = new THREE.Quaternion(), e = new THREE.Euler();
    list.forEach((s, i) => {
      e.set(s.rx || 0, s.ry, s.rz || 0); q.setFromEuler(e);
      m4.compose(new THREE.Vector3(s.x, s.y, s.z), q, new THREE.Vector3(s.sx, s.sy, s.sz));
      im.setMatrixAt(i, m4);
      if (s.col !== undefined) im.setColorAt(i, new THREE.Color(s.col));
    });
    im.instanceMatrix.needsUpdate = true;
    if (im.instanceColor) im.instanceColor.needsUpdate = true;
    im.receiveShadow = true;
    parent.add(im);
    return im;
  }

  // ---------- Ground ----------
  const ground = new THREE.Mesh(
    new THREE.PlaneGeometry(BOUNDS * 2 + 90, BOUNDS * 2 + 90),
    std(def.ground, 0.98, grassTex, true),
  );
  ground.rotation.x = -Math.PI / 2;
  ground.receiveShadow = true;
  group.add(ground);
  // Park-green patches in the four far corners (outside the outer blocks)
  def.patchCols.forEach((col, i) => {
    const sx = i % 2 ? 1 : -1, sz = i < 2 ? -1 : 1;
    const p = new THREE.Mesh(new THREE.CircleGeometry(15, 24), std(col, 0.98, grassTex));
    p.rotation.x = -Math.PI / 2;
    p.position.set(sx * 99, 0.012, sz * 99);
    p.receiveShadow = true;
    group.add(p);
  });

  // Sidewalk slabs + curbs under every block (top at y=0.12).
  for (const cx of BLOCKS) for (const cz of BLOCKS) {
    const w = Math.abs(cx) > 80 ? 30 : 24, d = Math.abs(cz) > 80 ? 30 : 24;
    inst('curbSlab', { x: cx, y: 0.045, z: cz, sx: w + 0.6, sy: 0.09, sz: d + 0.6, ry: 0 });
    inst('slab', { x: cx, y: 0.06, z: cz, sx: w, sy: 0.12, sz: d, ry: 0 });
  }

  // ---------- Roads: asphalt avenues + markings ----------
  // Horizontal avenues full length; vertical avenues segmented between
  // them so surfaces never z-fight at intersections.
  const roadY = 0.02;
  for (const a of AVENUES) {
    const tex = asphaltTex.clone(); tex.needsUpdate = true; tex.repeat.set(36, 2);
    const m = std(0xffffff, 0.94, tex, true);
    const road = new THREE.Mesh(new THREE.PlaneGeometry(BOUNDS * 2, 12), m);
    road.rotation.x = -Math.PI / 2;
    road.position.set(0, roadY, a);
    road.receiveShadow = true;
    group.add(road);
  }
  const segEdges = [-BOUNDS, ...AVENUES.flatMap(a => [a - 6, a + 6]), BOUNDS];
  for (const a of AVENUES) {
    for (let i = 0; i < segEdges.length; i += 2) {
      const z0 = segEdges[i], z1 = segEdges[i + 1], len = z1 - z0;
      if (len <= 0) continue;
      const tex = asphaltTex.clone(); tex.needsUpdate = true; tex.repeat.set(2, len / 6);
      const m = std(0xffffff, 0.94, tex, true);
      const road = new THREE.Mesh(new THREE.PlaneGeometry(12, len), m);
      road.rotation.x = -Math.PI / 2;
      road.position.set(a, roadY, (z0 + z1) / 2);
      road.receiveShadow = true;
      group.add(road);
    }
  }
  // Centre dashes + edge lines + crosswalks (instanced paint, y just
  // above asphalt; no colliders — paint is flat).
  const paintY = 0.035;
  for (const a of AVENUES) {
    for (let c = -BOUNDS + 3; c < BOUNDS - 2; c += 6) {
      if (AVENUES.some(v => Math.abs(c - v) < 9)) continue; // keep crossings clear
      inst('dash', { x: c, y: paintY, z: a, sx: 3, sy: 0.012, sz: 0.28, ry: 0 });
      inst('dash', { x: a, y: paintY, z: c, sx: 0.28, sy: 0.012, sz: 3, ry: 0 });
    }
    for (const s of [-5.4, 5.4]) {
      inst('edge', { x: 0, y: paintY, z: a + s, sx: BOUNDS * 2, sy: 0.012, sz: 0.22, ry: 0 });
      inst('edge', { x: a + s, y: paintY, z: 0, sx: 0.22, sy: 0.012, sz: BOUNDS * 2, ry: 0 });
    }
  }
  for (const a of AVENUES) for (const b of AVENUES) {
    // zebra stripes on all four arms of every intersection
    for (let i = -2; i <= 2; i++) {
      inst('cross', { x: a + i * 2.1, y: paintY, z: b - 7.6, sx: 1.15, sy: 0.012, sz: 2.6, ry: 0 });
      inst('cross', { x: a + i * 2.1, y: paintY, z: b + 7.6, sx: 1.15, sy: 0.012, sz: 2.6, ry: 0 });
      inst('cross', { x: a - 7.6, y: paintY, z: b + i * 2.1, sx: 2.6, sy: 0.012, sz: 1.15, ry: 0 });
      inst('cross', { x: a + 7.6, y: paintY, z: b + i * 2.1, sx: 2.6, sy: 0.012, sz: 1.15, ry: 0 });
    }
  }

  // ---------- Shared prop helpers (real-world sizes vs 1.72 m people) ----------
  const hideCand: THREE.Vector3[] = [];
  const lampSpots: { x: number; z: number; ry: number; point: boolean }[] = [];
  const buildingRects: { x: number; z: number; w: number; d: number; h: number; kind: string }[] = [];
  let tallest = { x: -93, z: -93, h: 30 };

  const CAR_TYPES: Record<string, { h: number; sx: number; sz: number }> = {
    // native lengths are too short; stretch length to ~4.1-4.6 m, keep
    // height/width true (sedan 1.45 m tall, SUV 1.72 m = person height)
    'car-sedan': { h: 1.45, sx: 1.02, sz: 1.55 },
    'car-hatchback': { h: 1.5, sx: 0.98, sz: 1.08 },
    'car-suv': { h: 1.72, sx: 0.95, sz: 1.29 },
  };
  const carList: { x: number; z: number; ry: number }[] = [];
  function addCar(x: number, z: number, ry: number, y = 0.02) {
    const names = Object.keys(CAR_TYPES);
    const name = names[Math.floor(rng() * names.length)];
    const t = CAR_TYPES[name];
    addProp(world, name, x, z, ry, t.h, { y, scaleX: t.sx, scaleZ: t.sz, shrink: 0.98 });
    carList.push({ x, z, ry });
    hideCand.push(new THREE.Vector3(x + Math.cos(ry) * 1.6, 0, z - Math.sin(ry) * 1.6));
  }
  function addCrate(x: number, z: number, y: number, s = 0.9, ry = 0) {
    // crate-medium native is a long box; squash to a ~0.9 m cube
    addProp(world, 'crate-medium', x, z, ry, s, { y, scaleX: 0.68, scaleZ: 0.37, shrink: 0.98, castShadow: false });
  }
  function addCrateStack(x: number, z: number, y = 0.12) {
    const ry = Math.floor(rng() * 4) * (Math.PI / 2) + (rng() - 0.5) * 0.24;
    addCrate(x, z, y, 0.92, ry);
    addCrate(x + 0.98, z + 0.3, y, 0.72, ry + 0.4);
    if (rng() < 0.65) addCrate(x + 0.1, z - 0.05, y + 0.92, 0.68, ry + 0.18);
    hideCand.push(new THREE.Vector3(x - 1.15, 0, z + 0.4));
  }
  function addDumpster(x: number, z: number, ry: number) {
    // 2.0 m long x 1.1 m deep x 1.25 m tall
    addProp(world, 'dumpster', x, z, ry, 1.25, { y: 0.12, scaleX: 0.68, scaleZ: 0.9, shrink: 0.98 });
    hideCand.push(new THREE.Vector3(x + Math.sin(ry) * 1.7, 0, z + Math.cos(ry) * 1.7));
  }
  function addTree(x: number, z: number, big = rng() < 0.55) {
    const h = big ? 6.4 + rng() * 1.3 : 5.2 + rng() * 0.9;
    addProp(world, big ? 'tree-large' : 'tree-small', x, z, rng() * Math.PI * 2, h,
      { y: 0.1, collide: false, scaleX: 1.4, scaleZ: 1.4 });
    world.colliders.push({ minX: x - 0.34, maxX: x + 0.34, minZ: z - 0.34, maxZ: z + 0.34, h: 3.2 });
    // mulch ring so the trunk meets the ground cleanly
    const ring = new THREE.Mesh(new THREE.CircleGeometry(0.85, 14), std(0x6b4a2f, 1));
    ring.rotation.x = -Math.PI / 2; ring.position.set(x, 0.135, z); ring.receiveShadow = true;
    group.add(ring);
  }
  function addBench(x: number, z: number, ry: number) {
    const c = Math.cos(ry), s = Math.sin(ry);
    const at = (lx: number, lz: number) => [x + lx * c + lz * s, z - lx * s + lz * c] as const;
    inst('benchWood', { x, y: 0.58, z, sx: 1.9, sy: 0.09, sz: 0.52, ry });
    const [bx, bz] = at(0, -0.3);
    inst('benchWood', { x: bx, y: 0.92, z: bz, sx: 1.9, sy: 0.5, sz: 0.08, ry });
    for (const lx of [-0.8, 0.8]) {
      const [lx2, lz2] = at(lx, 0);
      inst('benchLeg', { x: lx2, y: 0.3, z: lz2, sx: 0.09, sy: 0.6, sz: 0.48, ry });
    }
    const rot = Math.abs(Math.sin(ry)) > 0.5;
    world.colliders.push({
      minX: x - (rot ? 0.3 : 0.95), maxX: x + (rot ? 0.3 : 0.95),
      minZ: z - (rot ? 0.95 : 0.3), maxZ: z + (rot ? 0.95 : 0.3), h: 1.05,
    });
  }
  function addPlanter(x: number, z: number, ry: number) {
    inst('planter', { x, y: 0.4, z, sx: 1.7, sy: 0.56, sz: 0.75, ry });
    inst('planterHedge', { x, y: 0.9, z, sx: 1.55, sy: 0.5, sz: 0.62, ry });
    const rot = Math.abs(Math.sin(ry)) > 0.5;
    world.colliders.push({
      minX: x - (rot ? 0.38 : 0.85), maxX: x + (rot ? 0.38 : 0.85),
      minZ: z - (rot ? 0.85 : 0.38), maxZ: z + (rot ? 0.85 : 0.38), h: 1.15,
    });
    hideCand.push(new THREE.Vector3(x + Math.sin(ry) * 1.1, 0, z + Math.cos(ry) * 1.1));
  }
  function addBarrel(x: number, z: number, y = 0.12) {
    const cols = [0x3a7bd5, 0xd5533a, 0x3aa655, 0xe0a52e];
    const b = new THREE.Mesh(new THREE.CylinderGeometry(0.32, 0.32, 0.9, 14),
      std(cols[Math.floor(rng() * cols.length)], 0.55));
    b.position.set(x, y + 0.45, z); b.castShadow = true; b.receiveShadow = true;
    group.add(b);
    world.colliders.push({ minX: x - 0.32, maxX: x + 0.32, minZ: z - 0.32, maxZ: z + 0.32, h: y + 0.9 });
  }

  // ---------- Facades: person-sized doors/windows/trim (instanced) ----------
  // The Kenney models are scaled to multi-storey heights, which would make
  // their baked-in doors giant; these overlays put a true 2.15 m door,
  // 3 m floor rhythm and lit windows on every street face.
  function facade(x: number, z: number, w: number, d: number, h: number, kind: string, doorFace: number) {
    // floor bands + cornice wrapping the building
    const floors = Math.max(1, Math.floor(h / 3));
    for (let f = 1; f < floors; f++) {
      inst('band', { x, y: f * 3, z, sx: w + 0.2, sy: 0.2, sz: d + 0.2, ry: 0 });
    }
    inst('band', { x, y: h - 0.18, z, sx: w + 0.42, sy: 0.36, sz: d + 0.42, ry: 0 });
    // faces: 0=+z 1=-z 2=+x 3=-x ; shops/houses show street+alley faces
    const faces = kind === 'sky' || kind === 'single' ? [0, 1, 2, 3] : [0, 1, 2, 3];
    for (const face of faces) {
      const alongX = face < 2;
      const faceW = alongX ? w : d;
      const off = (alongX ? d : w) / 2 + 0.045;
      const sgn = face % 2 === 0 ? 1 : -1;
      const ry = face === 0 ? 0 : face === 1 ? Math.PI : face === 2 ? Math.PI / 2 : -Math.PI / 2;
      const cols = Math.max(2, Math.floor(faceW / 2.7));
      for (let f = 0; f < floors; f++) {
        const isGround = f === 0;
        if (kind === 'house' && f > 1) continue;
        const wy = isGround ? (kind === 'shop' ? 1.5 : 1.75) : f * 3 + 1.75;
        if (wy + 0.8 > h) continue;
        for (let col = 0; col < cols; col++) {
          const t = cols === 1 ? 0 : -faceW / 2 + (faceW / cols) * (col + 0.5);
          if (isGround && face === doorFace && col === Math.floor(cols / 2)) continue; // door slot
          if (!isGround && rng() < 0.14) continue; // some blank wall
          const px = alongX ? x + t : x + sgn * off;
          const pz = alongX ? z + sgn * off : z + t;
          const storefront = isGround && kind === 'shop' && face === doorFace;
          const ww = storefront ? 1.9 : 1.05, wh = storefront ? 2.3 : 1.4;
          inst('winFrame', { x: px, y: wy, z: pz, sx: ww + 0.18, sy: wh + 0.18, sz: 0.07, ry });
          const glassCol = [0x2c4258, 0x35506b, 0x24384c, 0x3d5a74][Math.floor(rng() * 4)];
          inst('winGlass', { x: px, y: wy, z: pz, sx: ww, sy: wh, sz: 0.1, ry, col: glassCol });
          if (rng() < 0.58) {
            const litCol = [0xffd98a, 0xffe9b0, 0xffc46b, 0xcfe4ff][Math.floor(rng() * 4)];
            inst('winLit', { x: px, y: wy, z: pz, sx: ww - 0.08, sy: wh - 0.08, sz: 0.12, ry, col: litCol });
          }
          if (!isGround) inst('sill', { x: px, y: wy - wh / 2 - 0.07, z: pz, sx: ww + 0.3, sy: 0.1, sz: 0.2, ry });
        }
      }
      if (face === doorFace) {
        const px = alongX ? x : x + sgn * off;
        const pz = alongX ? z + sgn * off : z;
        // 2.15 m door + frame + step + (shops) striped awning
        inst('winFrame', { x: px, y: 1.2, z: pz, sx: 1.3, sy: 2.4, sz: 0.08, ry });
        inst('door', { x: px, y: 1.16, z: pz, sx: 1.05, sy: 2.15, sz: 0.12, ry, col: [0x5d4030, 0x2f4a67, 0x6e2f2f, 0x2f5d46][Math.floor(rng() * 4)] });
        const sx2 = alongX ? px : px + sgn * 0.45, sz2 = alongX ? pz + sgn * 0.45 : pz;
        inst('sill', { x: sx2, y: 0.17, z: sz2, sx: 1.7, sy: 0.12, sz: 0.95, ry });
        if (kind === 'shop') {
          const ax = alongX ? px : px + sgn * 0.62, az = alongX ? pz + sgn * 0.62 : pz;
          const aw = Math.min(faceW - 1, 5.2);
          inst('awning', {
            x: ax, y: 2.78, z: az,
            sx: alongX ? aw : 1.35, sy: 0.09, sz: alongX ? 1.35 : aw, ry: 0,
            rx: face === 0 ? 0.42 : face === 1 ? -0.42 : 0,
            rz: face === 2 ? -0.42 : face === 3 ? 0.42 : 0,
            col: [0xd5533a, 0x2f7a5d, 0x3a6bd5, 0xe0a52e, 0x8a4fb5][Math.floor(rng() * 5)],
          });
        }
      }
    }
  }

  // ---------- Buildings ----------
  const shopPool: Record<number, string[]> = {
    2: ['building-e', 'building-c'],
    3: ['building-a', 'building-b', 'building-d', 'building-h', 'building-c'],
    4: ['building-a', 'building-b', 'building-d', 'building-h', 'building-f'],
    5: ['building-f', 'building-a', 'building-b', 'building-h'],
  };
  const housePairPool = ['building-type-a', 'building-type-c', 'building-type-e'];
  const houseWidePool = ['building-type-b', 'building-type-d', 'building-type-a'];
  let tintIdx = 0;
  function addBuilding(x: number, z: number, kind: 'shop' | 'house' | 'sky', floors: number, doorFace: number, wide = false): { w: number; d: number; h: number } {
    let name: string, h: number;
    if (kind === 'sky') { name = 'building-skyscraper-a'; h = floors * 3; }
    else if (kind === 'house') {
      const pool = wide ? houseWidePool : housePairPool;
      name = pool[Math.floor(rng() * pool.length)];
      h = 6.4 + rng() * 1.0;
    } else {
      const pool = shopPool[Math.min(5, Math.max(2, floors))];
      name = pool[Math.floor(rng() * pool.length)];
      h = name === 'building-e' ? 6 : name === 'building-c' ? Math.min(floors * 3, 10.5) : floors * 3;
    }
    const tint = def.buildingTints[tintIdx++ % def.buildingTints.length];
    const g = addProp(world, name, x, z, 0, h, { y: 0.12, shrink: 1.0, tint, tintMix: 0.38 });
    const size: THREE.Vector3 = g.userData.size;
    const w = size.x, d = size.z;
    buildingRects.push({ x, z, w, d, h, kind });
    if (h > tallest.h) tallest = { x, z, h };
    // plinth so the building sits on the sidewalk, not sunk into it
    inst('plinth', { x, y: 0.32, z, sx: w + 0.3, sy: 0.42, sz: d + 0.3, ry: 0 });
    facade(x, z, w, d, h + 0.12, kind === 'sky' ? 'sky' : kind, doorFace);
    if (kind !== 'house') {
      // flat roof: gravel slab + parapet + AC unit(s)
      inst('roofSlab', { x, y: h + 0.2, z, sx: w - 0.25, sy: 0.18, sz: d - 0.25, ry: 0 });
      const py = h + 0.52;
      const parapet = (px: number, pz: number, pw: number, pd: number) => {
        inst('parapet', { x: px, y: py, z: pz, sx: pw, sy: 0.55, sz: pd, ry: 0 });
      };
      parapet(x, z - d / 2 + 0.16, w, 0.32);
      parapet(x, z + d / 2 - 0.16, w, 0.32);
      parapet(x - w / 2 + 0.16, z, 0.32, d);
      parapet(x + w / 2 - 0.16, z, 0.32, d);
      const acx = x + (rng() - 0.5) * (w - 3), acz = z + (rng() - 0.5) * (d - 3);
      inst('acUnit', { x: acx, y: h + 0.72, z: acz, sx: 1.7, sy: 0.95, sz: 1.3, ry: 0 });
      world.colliders.push({ minX: acx - 0.85, maxX: acx + 0.85, minZ: acz - 0.65, maxZ: acz + 0.65, h: h + 1.2 });
      if (rng() < 0.3 && h >= 12) {
        // rooftop water tower for skyline silhouette
        const tx = x - w / 4, tz = z - d / 4;
        for (const [lx, lz] of [[-0.9, -0.9], [0.9, -0.9], [-0.9, 0.9], [0.9, 0.9]] as const) {
          addBox(tx + lx, h + 1.1, tz + lz, 0.16, 1.9, 0.16, matDarkMetal);
        }
        const tank = new THREE.Mesh(new THREE.CylinderGeometry(1.5, 1.5, 2.4, 14), matWood);
        tank.position.set(tx, h + 3.2, tz); tank.castShadow = true;
        group.add(tank);
        const cap = new THREE.Mesh(new THREE.ConeGeometry(1.75, 1.1, 14), std(0x6e4a30, 0.85));
        cap.position.set(tx, h + 4.95, tz); cap.castShadow = true;
        group.add(cap);
        world.colliders.push({ minX: tx - 1.5, maxX: tx + 1.5, minZ: tz - 1.5, maxZ: tz + 1.5, h: h + 5.5 });
      }
    }
    return { w, d, h };
  }

  function yardProps(cx: number, cz: number, half: number) {
    // trees / crates / planters in the gaps of a block, never inside a
    // building footprint (checked against buildingRects + margin)
    const clear = (x: number, z: number, m: number) =>
      buildingRects.every(b => Math.abs(x - b.x) > b.w / 2 + m || Math.abs(z - b.z) > b.d / 2 + m);
    let placed = 0;
    for (let i = 0; i < 14 && placed < 6; i++) {
      const x = cx + (rng() * 2 - 1) * (half - 2), z = cz + (rng() * 2 - 1) * (half - 2);
      if (!clear(x, z, 1.6)) continue;
      placed++;
      const r = rng();
      if (r < 0.42) addTree(x, z);
      else if (r < 0.66) addCrateStack(x, z);
      else if (r < 0.84) addPlanter(x, z, Math.floor(rng() * 2) * Math.PI / 2);
      else addBench(x, z, Math.floor(rng() * 4) * Math.PI / 2);
    }
  }

  function pairBlock(cx: number, cz: number, kind: 'shop' | 'house', floors: number, axisX: boolean) {
    const doorFace = axisX ? (cz > 0 ? 1 : 0) : (cx > 0 ? 3 : 2);
    const off = kind === 'house' ? 6.3 : 6.2;
    for (const s of [-1, 1]) {
      const bx = axisX ? cx + s * off : cx + (rng() - 0.5) * 2;
      const bz = axisX ? cz + (rng() - 0.5) * 2 : cz + s * off;
      addBuilding(bx, bz, kind, floors + (rng() < 0.4 ? 1 : 0), doorFace);
    }
    // paved alley between the pair + dumpster/crates to hide behind
    if (axisX) {
      addBox(cx, 0.135, cz, 3.6, 0.03, 23, matAsphalt);
      addDumpster(cx, cz - 6.5, 0);
      addCrateStack(cx + 0.6, cz + 6.8);
      hideCand.push(new THREE.Vector3(cx, 0, cz), new THREE.Vector3(cx, 0, cz - 10), new THREE.Vector3(cx, 0, cz + 10));
    } else {
      addBox(cx, 0.135, cz, 23, 0.03, 3.6, matAsphalt);
      addDumpster(cx - 6.5, cz, Math.PI / 2);
      addCrateStack(cx + 6.8, cz + 0.6);
      hideCand.push(new THREE.Vector3(cx, 0, cz), new THREE.Vector3(cx - 10, 0, cz), new THREE.Vector3(cx + 10, 0, cz));
    }
    yardProps(cx, cz, 11);
  }

  function singleBlock(cx: number, cz: number, kind: 'shop' | 'house' | 'sky', floors: number) {
    const doorFace = Math.abs(cx) > Math.abs(cz) ? (cx > 0 ? 3 : 2) : (cz > 0 ? 1 : 0);
    const bx = cx + (rng() - 0.5) * 5, bz = cz + (rng() - 0.5) * 5;
    const { w, d } = addBuilding(bx, bz, kind, floors, doorFace, true);
    // hide spots hugging the back/side walls
    hideCand.push(
      new THREE.Vector3(bx, 0, bz - d / 2 - 1.3),
      new THREE.Vector3(bx - w / 2 - 1.3, 0, bz),
      new THREE.Vector3(bx + w / 2 + 1.3, 0, bz + d / 4),
    );
    // annex building in a clear corner so outer blocks feel built-up
    if (kind !== 'sky') {
      for (const [ox, oz] of [[-8.2, -8.2], [8.2, 8.2], [-8.2, 8.2], [8.2, -8.2]] as const) {
        const ax2 = cx + ox, az2 = cz + oz;
        const clear = buildingRects.every(b =>
          Math.abs(ax2 - b.x) > b.w / 2 + 4.6 || Math.abs(az2 - b.z) > b.d / 2 + 4.6);
        if (clear) {
          addBuilding(ax2, az2, rng() < 0.5 ? 'house' : 'shop', 2 + Math.floor(rng() * 2), doorFace);
          break;
        }
      }
    }
    yardProps(cx, cz, Math.abs(cx) > 80 || Math.abs(cz) > 80 ? 13.5 : 11);
  }

  // ---------- Rooftop structures (garages + parking deck) ----------
  // Solid body (groundHeightAt has no under-deck concept), walkable roof
  // via a 9-11 m ramp (no jump/crouch needed), parapet cover, AC + crates.
  const ROOF_TOP = 3.82;
  function rooftop(cx: number, cz: number, W: number, D: number, dirX: number, dirZ: number, rampLen: number, deck = false) {
    const ry = Math.atan2(dirX, dirZ); // local +z faces the ramp exit
    const gg = new THREE.Group();
    gg.position.set(cx, 0, cz); gg.rotation.y = ry;
    group.add(gg);
    const bodyMat = deck ? matConcrete : matBrick;
    addBox(0, 1.8, 0, W, 3.6, D, bodyMat, { parent: gg, cast: true });
    addBox(0, 3.71, 0, W + 0.5, 0.22, D + 0.5, matRoof, { parent: gg, cast: true });
    addBox(0, 3.32, 0, W + 0.14, 0.42, D + 0.14, deck ? matYellow : matTrim, { parent: gg });
    if (deck) {
      // open parking slots read as dark bands on both long sides
      for (const s of [-1, 1]) {
        addBox(0, 1.15, s * (D / 2 + 0.04), W - 1.6, 1.5, 0.08, std(0x22282f, 0.9), { parent: gg });
        addBox(0, 2.55, s * (D / 2 + 0.04), W - 1.6, 0.75, 0.08, std(0x2c333c, 0.9), { parent: gg });
      }
    } else {
      // segmented garage door (2.4 m tall) on the back face + side door
      const doorTex = canvasTex(128, (g, s) => {
        g.fillStyle = '#7d8aa0'; g.fillRect(0, 0, s, s);
        g.strokeStyle = 'rgba(40,48,62,0.65)'; g.lineWidth = 3;
        for (let i = 1; i < 5; i++) { g.beginPath(); g.moveTo(0, (i * s) / 5); g.lineTo(s, (i * s) / 5); g.stroke(); }
        g.fillStyle = '#39445a';
        for (let i = 0; i < 4; i++) g.fillRect(12 + i * 30, 14, 20, 14);
      });
      const door = new THREE.Mesh(new THREE.BoxGeometry(4.8, 2.4, 0.12), std(0xffffff, 0.55, doorTex));
      door.position.set(-1.6, 1.32, -D / 2 - 0.07); gg.add(door);
      addBox(2.9, 1.16, -D / 2 - 0.06, 1.05, 2.15, 0.12, std(0x2f4a67, 0.7), { parent: gg });
      addBox(0, 2.95, -D / 2 - 0.05, W - 2, 0.65, 0.1, std(0x35506b, 0.3), { parent: gg }); // window band
    }
    // parapet (gap in the middle of the ramp side)
    const parapet = (lx: number, lz: number, w: number, d: number) => {
      addBox(lx, ROOF_TOP + 0.28, lz, w, 0.56, d, matCurb, { parent: gg, cast: true });
      const [wx, wz] = [cx + lx * Math.cos(ry) + lz * Math.sin(ry), cz - lx * Math.sin(ry) + lz * Math.cos(ry)];
      const rot = Math.abs(dirX) > 0;
      world.colliders.push({
        minX: wx - (rot ? d : w) / 2, maxX: wx + (rot ? d : w) / 2,
        minZ: wz - (rot ? w : d) / 2, maxZ: wz + (rot ? w : d) / 2, h: ROOF_TOP + 0.56,
      });
    };
    parapet(-W / 2 + 0.18, 0, 0.36, D);
    parapet(W / 2 - 0.18, 0, 0.36, D);
    parapet(0, -D / 2 + 0.18, W, 0.36);
    const gapHalf = 2.1, segW = W / 2 - gapHalf;
    parapet(-gapHalf - segW / 2, D / 2 - 0.18, segW, 0.36);
    parapet(gapHalf + segW / 2, D / 2 - 0.18, segW, 0.36);
    // roof cover: AC unit + crate stack (colliders in world space)
    const toWorld = (lx: number, lz: number): [number, number] =>
      [cx + lx * Math.cos(ry) + lz * Math.sin(ry), cz - lx * Math.sin(ry) + lz * Math.cos(ry)];
    const [acx, acz] = toWorld(-W / 2 + 2.2, -D / 2 + 1.9);
    addBox(acx, ROOF_TOP + 0.48, acz, 1.7, 0.95, 1.3, std(0xb9c4d4, 0.5), { collide: true, cast: true });
    const [crx, crz] = toWorld(W / 2 - 2.1, D / 2 - 2.2);
    addCrate(crx, crz, ROOF_TOP, 0.92, 0.3);
    addCrate(crx, crz, ROOF_TOP + 0.92, 0.68, 0.55);
    if (deck) {
      // parked cars on the deck + painted bays
      for (const lx of [-6.5, -1.5, 4.5]) {
        const [px, pz] = toWorld(lx, -D / 2 + 2.6);
        addCar(px, pz, ry, ROOF_TOP);
      }
      for (let i = 0; i < 6; i++) {
        const [px, pz] = toWorld(-7.5 + i * 3, -D / 2 + 2.6);
        inst('bay', { x: px, y: ROOF_TOP + 0.015, z: pz, sx: 0.16, sy: 0.012, sz: 4.6, ry });
      }
    }
    // body collider + walkable platform (exact footprint)
    const rot = Math.abs(dirX) > 0;
    const bw = rot ? D : W, bd = rot ? W : D;
    world.colliders.push({ minX: cx - bw / 2, maxX: cx + bw / 2, minZ: cz - bd / 2, maxZ: cz + bd / 2, h: ROOF_TOP });
    world.platforms.push({ minX: cx - bw / 2 - 0.25, maxX: cx + bw / 2 + 0.25, minZ: cz - bd / 2 - 0.25, maxZ: cz + bd / 2 + 0.25, topY: ROOF_TOP });
    buildingRects.push({ x: cx, z: cz, w: bw, d: bd, h: ROOF_TOP, kind: 'garage' });
    // ramp wedge (local: climbs from z=D/2+rampLen up to z=D/2)
    const rampW = 3.6;
    const shape = new THREE.Shape();
    shape.moveTo(0, 0); shape.lineTo(rampLen, 0); shape.lineTo(rampLen, ROOF_TOP); shape.closePath();
    const rampMesh = new THREE.Mesh(new THREE.ExtrudeGeometry(shape, { depth: rampW, bevelEnabled: false }), matConcrete);
    rampMesh.rotation.y = Math.PI / 2; // local +x (up-slope) -> -z toward roof
    rampMesh.position.set(rampW / 2, 0, D / 2 + rampLen);
    rampMesh.castShadow = true; rampMesh.receiveShadow = true;
    gg.add(rampMesh);
    // yellow edge stripes + rails with posts (nothing floating)
    const slope = Math.atan2(ROOF_TOP, rampLen);
    for (const s of [-1, 1]) {
      const rail = addBox(s * (rampW / 2 - 0.08), ROOF_TOP / 2 + 0.62, D / 2 + rampLen / 2,
        0.13, 0.13, rampLen + 0.5, matYellow, { parent: gg });
      rail.rotation.x = slope;
      for (const f of [0.06, 0.38, 0.7, 0.96]) {
        const lz = D / 2 + rampLen * f;
        const surfY = ROOF_TOP * (1 - f);
        addBox(s * (rampW / 2 - 0.08), surfY + 0.3, lz, 0.11, 0.62, 0.11, matYellow, { parent: gg });
      }
    }
    // ramp walkable rect in world space
    const edge = (rot ? bw : bd) / 2;
    if (dirZ > 0) world.ramps.push({ minX: cx - rampW / 2, maxX: cx + rampW / 2, minZ: cz + edge, maxZ: cz + edge + rampLen, axis: 'z', y0: ROOF_TOP, y1: 0 });
    else if (dirZ < 0) world.ramps.push({ minX: cx - rampW / 2, maxX: cx + rampW / 2, minZ: cz - edge - rampLen, maxZ: cz - edge, axis: 'z', y0: 0, y1: ROOF_TOP });
    else if (dirX > 0) world.ramps.push({ minX: cx + edge, maxX: cx + edge + rampLen, minZ: cz - rampW / 2, maxZ: cz + rampW / 2, axis: 'x', y0: ROOF_TOP, y1: 0 });
    else world.ramps.push({ minX: cx - edge - rampLen, maxX: cx - edge, minZ: cz - rampW / 2, maxZ: cz + rampW / 2, axis: 'x', y0: 0, y1: ROOF_TOP });
    const perpX = dirZ, perpZ = dirX;
    const spot = new THREE.Vector3(cx + perpX * (bw / 4) - dirX * 1.5, ROOF_TOP, cz + perpZ * (bd / 4) - dirZ * 1.5);
    world.roofAccess.push({
      base: new THREE.Vector3(cx + dirX * (edge + rampLen + 1.6), 0, cz + dirZ * (edge + rampLen + 1.6)),
      top: new THREE.Vector3(cx + dirX * (edge - 1.6), ROOF_TOP, cz + dirZ * (edge - 1.6)),
      spot,
    });
    hideCand.push(new THREE.Vector3(cx - dirX * (edge + 1.4), 0, cz - dirZ * (edge + 1.4)));
  }

  function garageLot(cx: number, cz: number, dirX: number, dirZ: number) {
    // asphalt lot over the sidewalk slab + painted bays + cars/props
    const half = Math.abs(cx) > 80 || Math.abs(cz) > 80 ? 15 : 12;
    addBox(cx, 0.135, cz, half * 2 - 1, 0.03, half * 2 - 1, matAsphalt);
    const gx = cx - dirX * 5, gz = cz - dirZ * 5;
    rooftop(gx, gz, 10, 8, dirX, dirZ, 9);
    // parked cars along the lot edge opposite the ramp
    const perpX = dirZ, perpZ = dirX;
    for (const s of [-7.5, 7.5]) {
      addCar(cx + perpX * s - dirX * 8, cz + perpZ * s - dirZ * 8, Math.atan2(dirX, dirZ), 0.15);
    }
    addDumpster(cx + perpX * 9 + dirX * 4, cz + perpZ * 9 + dirZ * 4, Math.atan2(dirX, dirZ));
    addCrateStack(cx - perpX * 9 + dirX * 5, cz - perpZ * 9 + dirZ * 5, 0.15);
    addTree(cx - perpX * (half - 2.5) - dirX * (half - 2.5), cz - perpZ * (half - 2.5) - dirZ * (half - 2.5));
    lampSpots.push({ x: cx + perpX * (half - 2) + dirX * (half - 2), z: cz + perpZ * (half - 2) + dirZ * (half - 2), ry: Math.atan2(-dirX, -dirZ), point: false });
  }

  // ---------- Landmarks ----------
  function parkBlock(cx: number, cz: number) {
    addBox(cx, 0.135, cz, 23, 0.03, 23, std(0x57bd6b, 0.98, grassTex, true));
    addBox(cx, 0.15, cz, 23, 0.03, 3.4, matPlaza); // cross paths
    addBox(cx, 0.15, cz, 3.4, 0.03, 23, matPlaza);
    // fountain: basin wall, water disc, centre column + jet
    const basin = new THREE.Mesh(new THREE.CylinderGeometry(3.4, 3.6, 0.75, 24, 1, true), matStone);
    basin.position.set(cx, 0.5, cz); basin.castShadow = true; basin.receiveShadow = true;
    group.add(basin);
    const rim = new THREE.Mesh(new THREE.TorusGeometry(3.4, 0.18, 10, 28), matStone);
    rim.rotation.x = Math.PI / 2; rim.position.set(cx, 0.88, cz); rim.castShadow = true;
    group.add(rim);
    const water = new THREE.Mesh(new THREE.CircleGeometry(3.25, 24),
      new THREE.MeshStandardMaterial({ color: 0x2e9fd8, roughness: 0.12, metalness: 0.1, transparent: true, opacity: 0.92 }));
    water.rotation.x = -Math.PI / 2; water.position.set(cx, 0.72, cz);
    group.add(water);
    fountainWater = water;
    const column = new THREE.Mesh(new THREE.CylinderGeometry(0.32, 0.45, 1.7, 12), matStone);
    column.position.set(cx, 1.15, cz); column.castShadow = true;
    group.add(column);
    const jet = new THREE.Mesh(new THREE.ConeGeometry(0.85, 1.5, 14, 1, true),
      new THREE.MeshStandardMaterial({ color: 0xbfe8ff, roughness: 0.1, transparent: true, opacity: 0.5, side: THREE.DoubleSide }));
    jet.position.set(cx, 2.55, cz);
    group.add(jet);
    fountainJet = jet;
    world.colliders.push({ minX: cx - 3.4, maxX: cx + 3.4, minZ: cz - 3.4, maxZ: cz + 3.4, h: 0.95 });
    for (let i = 0; i < 4; i++) {
      const a = (i / 4) * Math.PI * 2 + Math.PI / 4;
      addBench(cx + Math.cos(a) * 5.6, cz + Math.sin(a) * 5.6, -a + Math.PI / 2);
      addTree(cx + Math.cos(a) * 9.3, cz + Math.sin(a) * 9.3, true);
      addPlanter(cx + Math.cos(a + 0.78) * 7.6, cz + Math.sin(a + 0.78) * 7.6, a);
    }
    // statue plinth + sphere sculpture
    addBox(cx + 8.6, 0.75, cz - 8.6, 1.3, 1.5, 1.3, matStone, { collide: true, cast: true });
    const orb = new THREE.Mesh(new THREE.SphereGeometry(0.85, 18, 14), std(0xc9a24d, 0.35));
    orb.position.set(cx + 8.6, 2.35, cz - 8.6); orb.castShadow = true;
    group.add(orb);
    hideCand.push(
      new THREE.Vector3(cx + 4.6, 0, cz), new THREE.Vector3(cx - 4.6, 0, cz),
      new THREE.Vector3(cx, 0, cz + 4.6), new THREE.Vector3(cx + 9.3, 0, cz + 9.3),
      new THREE.Vector3(cx - 9.3, 0, cz - 9.3), new THREE.Vector3(cx + 8.6, 0, cz - 6.8),
    );
    lampSpots.push({ x: cx - 10, z: cz - 10, ry: Math.PI / 4, point: true }, { x: cx + 10, z: cz + 10, ry: -3 * Math.PI / 4, point: false });
  }

  function towerBlock(cx: number, cz: number) {
    addBox(cx, 0.135, cz, 23, 0.03, 23, matPlaza);
    const tx = cx, tz = cz - 3;
    addBox(tx, 10.5, tz, 11, 21, 11, matStone, { collide: true, cast: true });
    addBox(tx, 0.5, tz, 12.2, 1, 12.2, matCurb, { cast: true });
    addBox(tx, 21.3, tz, 12, 0.6, 12, matTrim, { cast: true });
    addBox(tx, 24.3, tz, 8.4, 5.4, 8.4, matStone, { collide: true, cast: true });
    addBox(tx, 27.3, tz, 9.4, 0.6, 9.4, matTrim, { cast: true });
    const spire = new THREE.Mesh(new THREE.ConeGeometry(5.6, 7.5, 4), std(0x3d5a74, 0.7));
    spire.rotation.y = Math.PI / 4;
    spire.position.set(tx, 31.35, tz); spire.castShadow = true;
    group.add(spire);
    const finial = new THREE.Mesh(new THREE.SphereGeometry(0.55, 12, 10), std(0xc9a24d, 0.35));
    finial.position.set(tx, 35.4, tz);
    group.add(finial);
    buildingRects.push({ x: tx, z: tz, w: 11, d: 11, h: 27, kind: 'tower' });
    // clock faces on all four sides (canvas dial, ~7:05 — dusk o'clock)
    const clockTex = canvasTex(256, (g, s) => {
      g.fillStyle = '#f7f2df'; g.beginPath(); g.arc(s / 2, s / 2, s / 2 - 4, 0, Math.PI * 2); g.fill();
      g.strokeStyle = '#2b3a67'; g.lineWidth = 10; g.stroke();
      g.fillStyle = '#2b3a67';
      for (let i = 0; i < 12; i++) {
        const a = (i / 12) * Math.PI * 2;
        g.beginPath(); g.arc(s / 2 + Math.sin(a) * (s / 2 - 26), s / 2 - Math.cos(a) * (s / 2 - 26), i % 3 ? 5 : 9, 0, Math.PI * 2); g.fill();
      }
      g.lineWidth = 13; g.lineCap = 'round';
      g.beginPath(); g.moveTo(s / 2, s / 2);
      g.lineTo(s / 2 + Math.sin(3.7) * 58, s / 2 - Math.cos(3.7) * 58); g.stroke();
      g.lineWidth = 9;
      g.beginPath(); g.moveTo(s / 2, s / 2);
      g.lineTo(s / 2 + Math.sin(0.52) * 88, s / 2 - Math.cos(0.52) * 88); g.stroke();
    });
    clockMat = new THREE.MeshBasicMaterial({ map: clockTex });
    for (let i = 0; i < 4; i++) {
      const a = (i / 4) * Math.PI * 2;
      const face = new THREE.Mesh(new THREE.CircleGeometry(2.5, 28), clockMat);
      face.position.set(tx + Math.sin(a) * 4.26, 24.3, tz + Math.cos(a) * 4.26);
      face.rotation.y = a;
      group.add(face);
    }
    facade(tx, tz, 11, 11, 21, 'sky', 0);
    // plaza dressing
    for (const [bx, bz, ry] of [[-8, 7, 0], [8, 7, 0], [-8, -8, Math.PI / 2], [8, -8, Math.PI / 2]] as const) {
      addBench(cx + bx, cz + bz, ry);
      addPlanter(cx + bx * 0.72, cz + bz + 2.6, ry);
    }
    addTree(cx - 9.5, cz + 9.5, true); addTree(cx + 9.5, cz + 9.5, true);
    addCrateStack(cx + 8.8, cz - 1);
    hideCand.push(
      new THREE.Vector3(tx + 6.8, 0, tz), new THREE.Vector3(tx - 6.8, 0, tz),
      new THREE.Vector3(tx, 0, tz - 6.8), new THREE.Vector3(cx - 8, 0, cz + 8.6),
      new THREE.Vector3(cx + 9.5, 0, cz + 8), new THREE.Vector3(cx - 9.5, 0, cz + 8),
    );
    lampSpots.push({ x: cx - 10, z: cz + 10, ry: -Math.PI / 4, point: true }, { x: cx + 10, z: cz - 10, ry: 3 * Math.PI / 4, point: false });
  }

  const stringLightMat = new THREE.MeshBasicMaterial({ color: 0xffe2a0, transparent: true, opacity: 0.25 });
  function marketBlock(cx: number, cz: number) {
    addBox(cx, 0.135, cz, 23, 0.03, 23, matPlaza);
    const stripeTex = (colA: string) => canvasTex(128, (g, s) => {
      for (let i = 0; i < 8; i++) { g.fillStyle = i % 2 ? '#f7f2df' : colA; g.fillRect((i * s) / 8, 0, s / 8, s); }
    }, 1);
    const awningMats = ['#d5533a', '#2f7a5d', '#3a6bd5', '#e0a52e'].map(c => std(0xffffff, 0.85, stripeTex(c)));
    let mi = 0;
    for (const sz of [-6.2, 6.2]) for (const sx of [-7.4, 0, 7.4]) {
      const x = cx + sx, z = cz + sz, face = sz > 0 ? -1 : 1;
      inst('marketWood', { x, y: 0.65, z, sx: 3.6, sy: 1.05, sz: 1.7, ry: 0 }); // counter
      world.colliders.push({ minX: x - 1.8, maxX: x + 1.8, minZ: z - 0.85, maxZ: z + 0.85, h: 1.18 });
      inst('marketTop', { x, y: 1.22, z, sx: 3.8, sy: 0.1, sz: 1.95, ry: 0 });
      // goods: colourful crates of produce on the counter
      for (let i = 0; i < 3; i++) {
        inst('goods', { x: x - 1.15 + i * 1.15, y: 1.45, z, sx: 0.85, sy: 0.36, sz: 0.85, ry: 0, col: [0xe0532e, 0x7ac74f, 0xf2b13c, 0xd5537a][(mi + i) % 4] });
      }
      for (const [px, pz] of [[-1.75, -1.05], [1.75, -1.05], [-1.75, 1.05], [1.75, 1.05]] as const) {
        inst('post', { x: x + px, y: 1.45, z: z + pz, sx: 0.12, sy: 2.9, sz: 0.12, ry: 0 });
      }
      const awn = addBox(x, 3.0, z, 4.3, 0.09, 3.1, awningMats[mi % awningMats.length], { cast: true });
      awn.rotation.x = face * 0.22;
      world.colliders.push({ minX: x - 2.1, maxX: x + 2.1, minZ: z - 1.5, maxZ: z + 1.5, h: 3.35 });
      addBarrel(x + 2.35, z + face * 0.6);
      addCrate(x - 2.45, z - face * 0.5, 0.15, 0.85, 0.2);
      hideCand.push(new THREE.Vector3(x, 0, z - face * 2.2), new THREE.Vector3(x + 2.6, 0, z + face * 1.8));
      mi++;
    }
    // string lights across the central aisle (glow at night)
    const bulbGeo = new THREE.SphereGeometry(0.11, 8, 6);
    const bulbs: THREE.Vector3[] = [];
    for (const px of [-10.5, 10.5]) {
      addBox(cx + px, 2.1, cz, 0.14, 4.2, 0.14, matDarkMetal, { collide: true });
    }
    for (let i = 0; i <= 16; i++) {
      const f = i / 16;
      bulbs.push(new THREE.Vector3(cx - 10.5 + f * 21, 4.15 - Math.sin(f * Math.PI) * 0.85, cz));
    }
    const bulbInst = new THREE.InstancedMesh(bulbGeo, stringLightMat, bulbs.length);
    const m4 = new THREE.Matrix4();
    bulbs.forEach((b, i) => { m4.makeTranslation(b.x, b.y, b.z); bulbInst.setMatrixAt(i, m4); });
    bulbInst.instanceMatrix.needsUpdate = true;
    highFx.add(bulbInst);
    addBench(cx - 4, cz, 0); addBench(cx + 4, cz, Math.PI);
    addTree(cx - 10, cz - 10); addTree(cx + 10, cz + 10);
    lampSpots.push({ x: cx, z: cz - 10.5, ry: 0, point: true }, { x: cx, z: cz + 10.5, ry: Math.PI, point: false });
  }

  function parkingBlock(cx: number, cz: number) {
    addBox(cx, 0.135, cz, 23, 0.03, 23, matAsphalt);
    rooftop(cx, cz - 5.5, 20, 12, 0, 1, 10.5, true); // deck + ramp to the south
    for (const s of [-8, -3, 3, 8]) {
      inst('bay', { x: cx + s, y: 0.165, z: cz + 9.8, sx: 0.16, sy: 0.012, sz: 4.8, ry: 0 });
    }
    addCar(cx - 6, cz + 9.8, 0, 0.15);
    addCar(cx + 5.5, cz + 9.8, Math.PI, 0.15);
    addDumpster(cx - 10, cz - 9.5, Math.PI / 2);
    addCrateStack(cx + 9.8, cz - 9.8, 0.15);
    // blue P sign on a pole
    const pTex = canvasTex(128, (g, s) => {
      g.fillStyle = '#2456c8'; g.fillRect(0, 0, s, s);
      g.fillStyle = '#ffffff'; g.font = '900 96px Trebuchet MS, sans-serif';
      g.textAlign = 'center'; g.textBaseline = 'middle'; g.fillText('P', s / 2, s / 2 + 4);
    });
    addBox(cx + 10.4, 1.6, cz + 6, 0.14, 3.2, 0.14, matDarkMetal, { collide: true });
    const sign = new THREE.Mesh(new THREE.BoxGeometry(1.15, 1.15, 0.08), std(0xffffff, 0.6, pTex));
    sign.position.set(cx + 10.4, 3.5, cz + 6); sign.castShadow = true;
    group.add(sign);
    lampSpots.push({ x: cx - 10.4, z: cz + 6, ry: Math.PI / 2, point: true });
  }

  let fountainWater: THREE.Mesh | null = null;
  let fountainJet: THREE.Mesh | null = null;
  let clockMat: THREE.MeshBasicMaterial | null = null;

  // ---------- Lay out the 36 blocks ----------
  const garageBlocks = new Map<string, [number, number]>([
    ['-93,-54', [1, 0]], ['93,-18', [-1, 0]], ['-18,-93', [0, 1]],
    ['-93,18', [1, 0]], ['93,54', [-1, 0]], ['-54,93', [0, -1]], ['18,93', [0, -1]],
  ]);
  for (const cx of BLOCKS) for (const cz of BLOCKS) {
    const key = `${cx},${cz}`;
    const ax = Math.abs(cx), az = Math.abs(cz);
    if (key === '-54,-54') { parkBlock(cx, cz); continue; }
    if (key === '54,-54') { towerBlock(cx, cz); continue; }
    if (key === '-54,54') { marketBlock(cx, cz); continue; }
    if (key === '54,54') { parkingBlock(cx, cz); continue; }
    const gdir = garageBlocks.get(key);
    if (gdir) { garageLot(cx, cz, gdir[0], gdir[1]); continue; }
    if (ax > 80 && az > 80) { singleBlock(cx, cz, 'sky', 9 + Math.floor(rng() * 3)); continue; } // corner towers 27-33 m
    if (ax < 30 && az < 30) { pairBlock(cx, cz, 'shop', 4, rng() < 0.5); continue; }              // downtown core
    if (ax > 80 || az > 80) {                                                                     // outer ring
      if (rng() < 0.45) pairBlock(cx, cz, 'house', 2, rng() < 0.5);
      else singleBlock(cx, cz, rng() < 0.6 ? 'shop' : 'house', 3 + Math.floor(rng() * 3));
      continue;
    }
    // mid ring: mixed pairs
    const r = rng();
    if (r < 0.45) pairBlock(cx, cz, 'shop', 3, rng() < 0.5);
    else if (r < 0.8) pairBlock(cx, cz, 'house', 2, rng() < 0.5);
    else singleBlock(cx, cz, 'shop', 5);
  }

  // ---------- Street dressing ----------
  // Parallel-parked cars along the avenues (clear of crossings + range).
  for (const a of AVENUES) {
    for (let c = -96; c <= 96; c += 16) {
      if (AVENUES.some(v => Math.abs(c - v) < 13)) continue;
      if (a === 0 && c > 34 && c < 70) continue; // target range frontage
      if (rng() < 0.42) continue;
      const side = rng() < 0.5 ? -4.25 : 4.25;
      if (rng() < 0.5) addCar(a + side, c + (rng() - 0.5) * 3, side > 0 ? 0 : Math.PI);
      else addCar(c + (rng() - 0.5) * 3, a + side, side > 0 ? Math.PI / 2 : -Math.PI / 2);
    }
  }
  // Sidewalk trees along avenues (on block edges, clear of crossings).
  for (const a of AVENUES) {
    for (let c = -99; c <= 99; c += 18) {
      if (AVENUES.some(v => Math.abs(c - v) < 10)) continue;
      if (a === 0 && c > 38 && c < 66) continue;
      if (rng() < 0.45) continue;
      const side = rng() < 0.5 ? -7.6 : 7.6;
      if (rng() < 0.5) addTree(a + side, c);
      else addTree(c, a + side);
    }
  }
  // Traffic lights at the busiest intersections (3.6 m poles).
  for (const [x, z] of [[7.4, 7.4], [-7.4, -7.4], [43.4, -43.4], [-43.4, 43.4], [43.4, 43.4], [-43.4, -43.4], [79.4, 7.4], [-79.4, -7.4], [7.4, 79.4], [-7.4, -79.4]] as const) {
    addProp(world, 'traffic-light', x, z, Math.atan2(-x, -z), 3.6, { y: 0.12, shrink: 0.35, castShadow: false });
  }
  // Construction corner: barriers (1.0 m) + cones (0.62 m) + crates.
  const barriers: [number, number, number][] = [
    [31.5, -66, 0], [40.5, -66, 0], [36, -61.5, Math.PI / 2],
    [-31.5, 66, 0], [-40.5, 66, 0], [-36, 61.5, Math.PI / 2],
    [13.5, 31.5, Math.PI / 2], [-13.5, -31.5, Math.PI / 2],
  ];
  for (const [x, z, r] of barriers) {
    addProp(world, 'construction-barrier', x, z, r, 1.0, { y: 0.02, scaleX: 0.4, scaleZ: 1.05, shrink: 0.95, castShadow: false });
    hideCand.push(new THREE.Vector3(x + 1.4, 0, z));
  }
  for (const [x, z] of [[33, -63], [39, -63], [36, -58], [-33, 63], [-39, 63], [-36, 58], [10, 28], [-10, -28], [64, 10], [-64, -10]] as const) {
    addProp(world, 'construction-cone', x, z, 0, 0.62, { y: 0.02, shrink: 0.8, castShadow: false });
  }
  addCrateStack(36, -69, 0.02);
  addCrateStack(-36, 69, 0.02);
  // Low fences (1.15 m) edging some yards / the park.
  const fences: [number, number, number][] = [
    [-54, -41.5, 0], [-66.5, -54, Math.PI / 2], [18, -41.5, 0], [-18, 41.5, 0],
    [41.5, 18, Math.PI / 2], [-41.5, -18, Math.PI / 2], [84, -41.5, 0], [-84, 41.5, 0],
  ];
  for (const [x, z, r] of fences) {
    for (let i = -1; i <= 1; i++) {
      addProp(world, 'fence', x + Math.cos(r) * i * 2.05, z - Math.sin(r) * i * 2.05, r + Math.PI / 2, 1.15,
        { y: 0.12, shrink: 0.95, castShadow: false });
    }
  }

  // ---------- Boundary hedge + pillars ----------
  const hedgeMat = std(def.hedge, 1, hedgeTex);
  const mkHedge = (x: number, z: number, w: number, d: number) => {
    const m = new THREE.Mesh(unitBox, hedgeMat);
    m.scale.set(w, 2.4, d); m.position.set(x, 1.2, z);
    m.castShadow = true; m.receiveShadow = true;
    group.add(m);
  };
  mkHedge(0, -BOUNDS - 1.2, BOUNDS * 2 + 5, 2.4);
  mkHedge(0, BOUNDS + 1.2, BOUNDS * 2 + 5, 2.4);
  mkHedge(-BOUNDS - 1.2, 0, 2.4, BOUNDS * 2 + 5);
  mkHedge(BOUNDS + 1.2, 0, 2.4, BOUNDS * 2 + 5);
  for (let c = -BOUNDS; c <= BOUNDS; c += 36) {
    for (const [x, z] of [[c, -BOUNDS - 1.2], [c, BOUNDS + 1.2], [-BOUNDS - 1.2, c], [BOUNDS + 1.2, c]] as const) {
      inst('pillar', { x, y: 1.55, z, sx: 1.1, sy: 3.1, sz: 1.1, ry: 0 });
      inst('pillarCap', { x, y: 3.25, z, sx: 1.4, sy: 0.3, sz: 1.4, ry: 0 });
    }
  }

  // ---------- Streetlights (5.8 m; 12 real point lights, rest emissive) ----------
  for (const a of AVENUES) for (const b of AVENUES) {
    // one lamp per intersection corner, alternating corners
    const sx = ((a + b) / 36) % 2 === 0 ? 1 : -1;
    lampSpots.push({ x: a + sx * 7.3, z: b + sx * 7.3, ry: Math.atan2(-sx, -sx), point: Math.abs(a) <= 36 && Math.abs(b) <= 36 });
  }
  for (const a of AVENUES) {
    for (const c of [-90, -54, -18, 18, 54, 90]) {
      if (rng() < 0.35) continue;
      if (a === 0 && c > 36 && c < 72) continue;
      const side = (c / 18) % 2 === 0 ? 7.3 : -7.3;
      lampSpots.push({ x: a + side, z: c, ry: side > 0 ? -Math.PI / 2 : Math.PI / 2, point: false });
    }
  }
  const lampHeadMat = new THREE.MeshBasicMaterial({ color: 0xfff2b0 });
  const coneMat = new THREE.MeshBasicMaterial({
    color: 0xffdf80, transparent: true, opacity: 0, depthWrite: false,
    blending: THREE.AdditiveBlending, side: THREE.DoubleSide,
  });
  const lampLights: THREE.PointLight[] = [];
  const lampHeadPos: THREE.Vector3[] = [];
  const headGeo = new THREE.SphereGeometry(0.3, 12, 10);
  const coneGeo = new THREE.ConeGeometry(4.1, 5.5, 20, 1, true);
  for (const spot of lampSpots) {
    const dx = Math.sin(spot.ry), dz = Math.cos(spot.ry);
    addProp(world, 'light-curved', spot.x + dx * 0.75, spot.z + dz * 0.75, spot.ry + Math.PI, 5.8,
      { y: 0.12, collide: false, castShadow: false });
    world.colliders.push({ minX: spot.x - 0.26, maxX: spot.x + 0.26, minZ: spot.z - 0.26, maxZ: spot.z + 0.26, h: 5.9 });
    const lx = spot.x + dx * 1.65, lz = spot.z + dz * 1.65;
    lampHeadPos.push(new THREE.Vector3(lx, 5.72, lz));
    inst('lampCone', { x: lx, y: 2.95, z: lz, sx: 1, sy: 1, sz: 1, ry: 0 });
    if (spot.point && lampLights.length < 12) {
      const pl = new THREE.PointLight(0xffb84d, 0, 27, 1.8);
      pl.position.set(lx, 5.5, lz);
      group.add(pl);
      lampLights.push(pl);
    }
    world.streetlights.push(new THREE.Vector3(lx, 5.72, lz));
  }

  // ---------- Seeker cage + target range backstop ----------
  // Wall plane stays at z=48.9 (range.ts hard-codes target z=49.35);
  // the range is widened for the bigger city. At hunt start the whole
  // range sinks away: movement colliders ghost at once, shot/LOS
  // blocking tracks the sinking wall height.
  const rangeGroup = new THREE.Group();
  group.add(rangeGroup);
  const rangeColliders: { c: Collider; h: number }[] = [];
  const addRangeCollider = (c: Collider) => { world.colliders.push(c); rangeColliders.push({ c, h: c.h }); };
  const rangeWall = new THREE.Mesh(unitBox, std(0x2b3a67, 0.85, brickTex));
  rangeWall.scale.set(21, 3.8, 0.5);
  rangeWall.position.set(0, 1.9, 48.9);
  rangeWall.castShadow = true; rangeWall.receiveShadow = true;
  rangeGroup.add(rangeWall);
  addRangeCollider({ minX: -10.5, maxX: 10.5, minZ: 48.65, maxZ: 49.15, h: 3.8 });
  const rangeTrim = new THREE.Mesh(unitBox, matYellow);
  rangeTrim.scale.set(21.3, 0.28, 0.7);
  rangeTrim.position.set(0, 3.92, 48.9);
  rangeGroup.add(rangeTrim);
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
    const sign = new THREE.Mesh(new THREE.PlaneGeometry(12, 1.5), new THREE.MeshBasicMaterial({ map: tex }));
    sign.position.set(0, 3.05, 49.17);
    return sign;
  })();
  rangeGroup.add(rangeSign);
  for (const sx of [-1, 1]) {
    const side = new THREE.Mesh(unitBox, std(0x3a4a7a, 0.85, brickTex));
    side.scale.set(0.4, 2.7, 11.5);
    side.position.set(sx * 10.5, 1.35, 54.5);
    side.castShadow = true; side.receiveShadow = true;
    rangeGroup.add(side);
    addRangeCollider({ minX: sx * 10.5 - 0.2, maxX: sx * 10.5 + 0.2, minZ: 48.75, maxZ: 60.25, h: 2.7 });
    const cap = new THREE.Mesh(unitBox, matYellow);
    cap.scale.set(0.55, 0.18, 11.6);
    cap.position.set(sx * 10.5, 2.79, 54.5);
    rangeGroup.add(cap);
  }
  const rangeFloor = new THREE.Mesh(unitBox, std(0x35477d, 0.9, concreteTex, true));
  rangeFloor.scale.set(20.6, 0.06, 11.4);
  rangeFloor.position.set(0, 0.05, 54.5);
  rangeFloor.receiveShadow = true;
  rangeGroup.add(rangeFloor);
  for (let i = 0; i < 7; i++) {
    const lane = new THREE.Mesh(unitBox, new THREE.MeshBasicMaterial({ color: i % 2 ? 0xffd23f : 0xffffff }));
    lane.scale.set(0.16, 0.02, 10.6);
    lane.position.set(-9 + i * 3, 0.09, 54.5);
    rangeGroup.add(lane);
  }
  world.setRangeDrop = (amountRaw: number) => {
    const amount = Math.min(1, Math.max(0, amountRaw));
    world.rangeDrop = amount;
    const drop = 4.6 * amount;
    rangeGroup.position.y = -drop;
    rangeGroup.visible = amount < 1;
    for (const { c, h } of rangeColliders) {
      c.ghost = amount > 0;
      c.h = Math.max(0, h - drop);
    }
  };

  // Antenna + blinking beacon on the tallest tower
  const antennaBase = addBox(tallest.x, tallest.h + 0.7, tallest.z, 1.6, 0.9, 1.6, matCurb, { cast: true });
  void antennaBase;
  const antenna = new THREE.Mesh(new THREE.CylinderGeometry(0.07, 0.13, 7, 6), matDarkMetal);
  antenna.position.set(tallest.x, tallest.h + 4.4, tallest.z);
  group.add(antenna);
  const antennaLight = new THREE.Mesh(new THREE.SphereGeometry(0.36, 10, 8),
    new THREE.MeshBasicMaterial({ color: 0xff3355, transparent: true, opacity: 0.9 }));
  antennaLight.position.set(tallest.x, tallest.h + 7.9, tallest.z);
  group.add(antennaLight);

  // ---------- Sky, sun, moon, stars, clouds, glow ----------
  const skyUniforms = {
    topColor: { value: new THREE.Color(def.skyTop) },
    horizonColor: { value: new THREE.Color(def.skyDay) },
    sunDir: { value: new THREE.Vector3(0.45, 0.72, 0.3).normalize() },
    sunColor: { value: new THREE.Color(0xffe9b0) },
    sunAmt: { value: 1 },
  };
  const skyDome = new THREE.Mesh(
    new THREE.SphereGeometry(430, 28, 16),
    new THREE.ShaderMaterial({
      uniforms: skyUniforms, side: THREE.BackSide, depthWrite: false, fog: false,
      vertexShader: `varying vec3 vDir; void main(){ vDir = normalize(position); gl_Position = projectionMatrix * modelViewMatrix * vec4(position,1.0); }`,
      fragmentShader: `
        uniform vec3 topColor; uniform vec3 horizonColor;
        uniform vec3 sunDir; uniform vec3 sunColor; uniform float sunAmt;
        varying vec3 vDir;
        void main(){
          float h = clamp(vDir.y, -0.08, 1.0);
          vec3 col = mix(horizonColor, topColor, pow(max(h, 0.0), 0.55));
          float sunDot = max(dot(normalize(vDir), normalize(sunDir)), 0.0);
          col += sunColor * (pow(sunDot, 260.0) * 1.1 + pow(sunDot, 6.0) * 0.32) * sunAmt;
          gl_FragColor = vec4(col, 1.0);
        }`,
    }),
  );
  group.add(skyDome);
  const skyDay = new THREE.Color(def.skyDay), skySunset = new THREE.Color(0xff9a5c), skyNight = new THREE.Color(0x39408f);
  const topDay = new THREE.Color(def.skyTop), topSunset = new THREE.Color(0x5a4fcf), topNight = new THREE.Color(0x0b123f);
  const greyDay = new THREE.Color(0x9fb4c4), greyNight = new THREE.Color(0x2c3350);
  scene.background = skyDay.clone();
  scene.fog = new THREE.Fog(skyDay.clone(), 135, 380);

  const hemi = new THREE.HemisphereLight(0xcfeaff, 0x4a9e57, 1.05);
  group.add(hemi);
  const sun = new THREE.DirectionalLight(0xfff0d0, 2.7);
  sun.position.set(58, 84, 34);
  sun.castShadow = true;
  sun.shadow.mapSize.set(2048, 2048);
  sun.shadow.camera.left = -124; sun.shadow.camera.right = 124;
  sun.shadow.camera.top = 124; sun.shadow.camera.bottom = -124;
  sun.shadow.camera.near = 10; sun.shadow.camera.far = 260;
  sun.shadow.bias = -0.0003;
  sun.shadow.normalBias = 0.06;
  group.add(sun);
  group.add(sun.target);
  world.sun = sun;
  const moonLight = new THREE.DirectionalLight(0x8fb0ff, 0);
  moonLight.position.set(-70, 90, -50);
  group.add(moonLight);
  const amb = new THREE.AmbientLight(0xffffff, 0.26);
  group.add(amb);

  // Moon with crater texture + halo
  const moonTex = canvasTex(256, (g, s) => {
    g.fillStyle = '#f5f0d8'; g.fillRect(0, 0, s, s);
    speckle(g, s, 900, ['#e6dec2', '#efe8ce', '#ddd2b2'], 3, 3, rng);
    for (let i = 0; i < 16; i++) {
      g.fillStyle = 'rgba(190,178,145,0.55)';
      g.beginPath(); g.arc(rng() * s, rng() * s, 6 + rng() * 20, 0, Math.PI * 2); g.fill();
    }
  });
  const moon = new THREE.Mesh(new THREE.SphereGeometry(9, 24, 18),
    new THREE.MeshBasicMaterial({ map: moonTex, transparent: true, opacity: 0, fog: false }));
  moon.position.set(-165, 150, -260);
  group.add(moon);

  const starGeo = new THREE.BufferGeometry();
  const starPos: number[] = [];
  for (let i = 0; i < 900; i++) {
    const a = rng() * Math.PI * 2, e = rng() * Math.PI * 0.46 + 0.07, r = 390;
    starPos.push(Math.cos(a) * Math.cos(e) * r, Math.sin(e) * r, Math.sin(a) * Math.cos(e) * r);
  }
  starGeo.setAttribute('position', new THREE.Float32BufferAttribute(starPos, 3));
  const starMat = new THREE.PointsMaterial({ color: 0xffffff, size: 1.7, sizeAttenuation: false, transparent: true, opacity: 0, fog: false });
  group.add(new THREE.Points(starGeo, starMat));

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
  for (const l of lampLights.map(pl => pl.position)) {
    const sp = new THREE.Sprite(new THREE.SpriteMaterial({
      map: glowTex, transparent: true, opacity: 0, depthWrite: false, blending: THREE.AdditiveBlending,
    }));
    sp.position.copy(l);
    sp.scale.setScalar(6.2);
    highFx.add(sp);
    lampGlows.push(sp);
  }
  const moonGlow = new THREE.Sprite(new THREE.SpriteMaterial({
    map: glowTex, color: 0xdfe8ff, transparent: true, opacity: 0, depthWrite: false, blending: THREE.AdditiveBlending, fog: false,
  }));
  moonGlow.position.copy(moon.position);
  moonGlow.scale.setScalar(70);
  highFx.add(moonGlow);
  const carGlows: THREE.Sprite[] = [];
  for (const car of carList) {
    const sp = new THREE.Sprite(new THREE.SpriteMaterial({
      map: glowTex, color: 0xfff6d8, transparent: true, opacity: 0, depthWrite: false, blending: THREE.AdditiveBlending,
    }));
    sp.position.set(car.x + Math.sin(car.ry) * 2.3, 0.7, car.z + Math.cos(car.ry) * 2.3);
    sp.scale.set(2.8, 1.6, 1);
    highFx.add(sp);
    carGlows.push(sp);
  }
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
  for (let i = 0; i < 15; i++) {
    const sp = new THREE.Sprite(new THREE.SpriteMaterial({ map: cloudTex, transparent: true, opacity: 0.85, depthWrite: false, fog: false }));
    const a = (i / 15) * Math.PI * 2;
    sp.position.set(Math.cos(a) * (150 + (i % 4) * 35), 78 + (i % 5) * 10, Math.sin(a) * (150 + (i % 4) * 35));
    sp.scale.set(64 + (i % 3) * 20, 23 + (i % 3) * 7, 1);
    highFx.add(sp);
    clouds.push(sp);
  }

  // Rain: falling streaks in a box over the city (visible in rain only)
  const RAIN_N = 650;
  const rainPos = new Float32Array(RAIN_N * 6);
  const rainDrops: { x: number; y: number; z: number }[] = [];
  for (let i = 0; i < RAIN_N; i++) {
    rainDrops.push({ x: (rng() * 2 - 1) * 120, y: rng() * 42, z: (rng() * 2 - 1) * 120 });
  }
  const rainGeo = new THREE.BufferGeometry();
  rainGeo.setAttribute('position', new THREE.BufferAttribute(rainPos, 3));
  const rainMat = new THREE.LineBasicMaterial({ color: 0xbcd8ff, transparent: true, opacity: 0 });
  const rain = new THREE.LineSegments(rainGeo, rainMat);
  rain.visible = false;
  rain.frustumCulled = false;
  group.add(rain);

  // ---------- Night + weather (combined environment state) ----------
  let nightT = 0;
  let quality: 'low' | 'medium' | 'high' = 'high';
  const winLitMat = new THREE.MeshBasicMaterial({ transparent: true, opacity: 0, toneMapped: false });
  const tmpColor = new THREE.Color(), tmpColor2 = new THREE.Color();
  function applyEnvironment() {
    const t = nightT;
    const w = world.weather;
    const wAmt = w.kind === 'clear' ? 0 : w.amount;
    if (t < 0.5) tmpColor.copy(skyDay).lerp(skySunset, t * 2);
    else tmpColor.copy(skySunset).lerp(skyNight, (t - 0.5) * 2);
    tmpColor2.copy(greyDay).lerp(greyNight, t);
    tmpColor.lerp(tmpColor2, wAmt * 0.75);
    (scene.background as THREE.Color).copy(tmpColor);
    const fog = scene.fog as THREE.Fog;
    fog.color.copy(tmpColor);
    if (w.kind === 'fog') { fog.near = THREE.MathUtils.lerp(135, 16, wAmt); fog.far = THREE.MathUtils.lerp(380, 92, wAmt); }
    else if (w.kind === 'rain') { fog.near = THREE.MathUtils.lerp(135, 52, wAmt); fog.far = THREE.MathUtils.lerp(380, 195, wAmt); }
    else { fog.near = 135; fog.far = 380; }
    if (t < 0.5) skyUniforms.topColor.value.copy(topDay).lerp(topSunset, t * 2);
    else skyUniforms.topColor.value.copy(topSunset).lerp(topNight, (t - 0.5) * 2);
    skyUniforms.topColor.value.lerp(tmpColor2, wAmt * 0.7);
    skyUniforms.horizonColor.value.copy(tmpColor);
    const dayAmt = 1 - t;
    sun.intensity = (0.35 + dayAmt * 2.35) * (1 - wAmt * 0.55);
    sun.color.setHex(0xfff0d0).lerp(new THREE.Color(0xff8c42), Math.min(1, t * 1.6));
    sun.position.set(58 - t * 116, 84 - t * 62, 34);
    skyUniforms.sunDir.value.copy(sun.position).normalize();
    skyUniforms.sunColor.value.copy(sun.color);
    skyUniforms.sunAmt.value = Math.max(0, 1 - t * 1.25) * (1 - wAmt * 0.85);
    moonLight.intensity = THREE.MathUtils.smoothstep(t, 0.55, 1) * 0.55 * (1 - wAmt * 0.6);
    hemi.intensity = 0.52 + dayAmt * 0.53 + wAmt * 0.08;
    hemi.color.setHex(0xcfeaff).lerp(new THREE.Color(0x6678e8), t);
    hemi.groundColor.setHex(0x4a9e57).lerp(new THREE.Color(0x27356e), t);
    amb.intensity = 0.2 + dayAmt * 0.08;
    const lampAmt = THREE.MathUtils.smoothstep(t, 0.45, 0.85);
    lampLights.forEach(l => (l.intensity = lampAmt * 95));
    lampGlows.forEach(sp => ((sp.material as THREE.SpriteMaterial).opacity = lampAmt * 0.8));
    carGlows.forEach(sp => ((sp.material as THREE.SpriteMaterial).opacity = lampAmt * 0.55));
    winLitMat.opacity = lampAmt * 0.95;
    stringLightMat.opacity = 0.25 + lampAmt * 0.75;
    clouds.forEach(sp => ((sp.material as THREE.SpriteMaterial).opacity = 0.85 * (1 - t * 0.82) * (1 - wAmt * 0.4)));
    lampHeadMat.color.setHex(0xfff2b0).multiplyScalar(0.4 + lampAmt * 1.5);
    coneMat.opacity = lampAmt * (w.kind === 'fog' ? 0.26 : 0.16);
    (moon.material as THREE.MeshBasicMaterial).opacity = THREE.MathUtils.smoothstep(t, 0.6, 1) * (1 - wAmt * 0.85);
    (moonGlow.material as THREE.SpriteMaterial).opacity = THREE.MathUtils.smoothstep(t, 0.6, 1) * 0.5 * (1 - wAmt * 0.85);
    starMat.opacity = THREE.MathUtils.smoothstep(t, 0.65, 1) * 0.95 * (1 - wAmt);
    rain.visible = w.kind === 'rain' && wAmt > 0.03;
    rainMat.opacity = 0.5 * wAmt;
    void clockMat;
  }
  world.setNight = (t: number) => { nightT = Math.min(1, Math.max(0, t)); applyEnvironment(); };
  world.setWeather = (kind: WeatherKind, amount = 1) => {
    world.weather = { kind, amount: Math.min(1, Math.max(0, amount)) };
    const wet = kind === 'rain' ? world.weather.amount : kind === 'fog' ? world.weather.amount * 0.35 : 0;
    for (const { mat, base, rough } of wetMats) {
      mat.color.copy(base).multiplyScalar(1 - wet * 0.38);
      mat.roughness = THREE.MathUtils.lerp(rough, 0.3, wet);
    }
    applyEnvironment();
  };
  world.setQuality = (level) => {
    quality = level;
    highFx.visible = level !== 'low';
    clouds.forEach(c => (c.visible = level === 'high'));
    const litCount = level === 'low' ? 4 : level === 'medium' ? 8 : 12;
    lampLights.forEach((l, i) => (l.visible = i < litCount));
    rainGeo.setDrawRange(0, Math.floor(RAIN_N * (level === 'low' ? 0.4 : level === 'medium' ? 0.7 : 1)) * 2);
  };
  world.update = (time, dt) => {
    for (const c of clouds) {
      c.position.x += dt * 1.3;
      if (c.position.x > 260) c.position.x = -260;
    }
    (antennaLight.material as THREE.MeshBasicMaterial).opacity =
      0.25 + 0.75 * Math.max(0, Math.sin(time * 2.4));
    if (fountainWater) fountainWater.rotation.z = time * 0.15;
    if (fountainJet) {
      const s = 1 + Math.sin(time * 5.2) * 0.08;
      fountainJet.scale.set(s, 1 + Math.sin(time * 6.7) * 0.06, s);
    }
    if (rain.visible) {
      const fall = 24 * dt, slant = 3.5 * dt;
      for (let i = 0; i < RAIN_N; i++) {
        const d = rainDrops[i];
        d.y -= fall; d.x += slant;
        if (d.y < 0) { d.y = 40 + rng() * 4; d.x = (rng() * 2 - 1) * 120; d.z = (rng() * 2 - 1) * 120; }
        const o = i * 6;
        rainPos[o] = d.x; rainPos[o + 1] = d.y; rainPos[o + 2] = d.z;
        rainPos[o + 3] = d.x - 0.12; rainPos[o + 4] = d.y + 0.85; rainPos[o + 5] = d.z;
      }
      rainGeo.attributes.position.needsUpdate = true;
    }
    void quality;
  };
  world.setNight(0);

  // ---------- Spawns / hide spots / patrol ----------
  world.hiderSpawns = [
    new THREE.Vector3(-48, 0, -43), new THREE.Vector3(54, 0, -44),
    new THREE.Vector3(-54, 0, 54), new THREE.Vector3(-18, 0, -18),
    new THREE.Vector3(18, 0, 18), new THREE.Vector3(-80, 0, -80),
    new THREE.Vector3(80, 0, 80), new THREE.Vector3(-90, 0, 36),
    new THREE.Vector3(90, 0, -36), new THREE.Vector3(0, 0, -54),
    new THREE.Vector3(-36, 0, 90), new THREE.Vector3(36, 0, -90),
  ];
  // Validate candidates: inside bounds, clear of the range cage, not
  // inside any collider (with actor margin), deduped. Rooftop spots are
  // added from roofAccess (validated by construction).
  const seen: THREE.Vector3[] = [];
  for (const p of hideCand) {
    if (Math.abs(p.x) > BOUNDS - 1.5 || Math.abs(p.z) > BOUNDS - 1.5) continue;
    if (Math.abs(p.x) < 12 && p.z > 46 && p.z < 63) continue; // range cage
    const blocked = world.colliders.some(c => c.h > 0.8 &&
      p.x > c.minX - 0.5 && p.x < c.maxX + 0.5 && p.z > c.minZ - 0.5 && p.z < c.maxZ + 0.5);
    if (blocked) continue;
    if (seen.some(s => s.distanceToSquared(p) < 4.0 * 4.0)) continue;
    seen.push(p);
  }
  // Cap the list (bot scoring raycasts every spot): even stride keeps
  // the spread across the whole city.
  if (seen.length > 150) {
    const stride = seen.length / 150;
    const capped: THREE.Vector3[] = [];
    for (let i = 0; i < 150; i++) capped.push(seen[Math.floor(i * stride)]);
    seen.length = 0; seen.push(...capped);
  }
  world.hideSpots = seen;
  for (const ra of world.roofAccess) world.hideSpots.push(ra.spot.clone());
  world.patrolPoints = [];
  for (const a of AVENUES) for (const b of AVENUES) {
    world.patrolPoints.push(new THREE.Vector3(a, 0, b));
  }
  for (const a of AVENUES) for (const c of [-90, -54, -18, 18, 54, 90]) {
    if (a === 0 && c > 36 && c < 72) continue;
    world.patrolPoints.push(new THREE.Vector3(a, 0, c), new THREE.Vector3(c, 0, a));
  }
  world.patrolPoints.push(
    new THREE.Vector3(-54, 0, -47), new THREE.Vector3(54, 0, -46),
    new THREE.Vector3(-54, 0, 54), new THREE.Vector3(54, 0, 62),
    new THREE.Vector3(-18, 0, -18), new THREE.Vector3(18, 0, 18),
    new THREE.Vector3(-80, 0, -80), new THREE.Vector3(80, 0, 80),
  );
  world.patrolPoints = world.patrolPoints.filter(p =>
    !world.colliders.some(c => c.h > 0.8 && p.x > c.minX - 0.5 && p.x < c.maxX + 0.5 && p.z > c.minZ - 0.5 && p.z < c.maxZ + 0.5));

  // ---------- Build instanced detail ----------
  buildInstanced('dash', new THREE.MeshStandardMaterial({ color: 0xf7d154, roughness: 0.85 }));
  buildInstanced('edge', new THREE.MeshStandardMaterial({ color: 0xf2f4f6, roughness: 0.85 }));
  buildInstanced('cross', new THREE.MeshStandardMaterial({ color: 0xf7f9fb, roughness: 0.85 }));
  buildInstanced('bay', new THREE.MeshStandardMaterial({ color: 0xf2f4f6, roughness: 0.85 }));
  buildInstanced('band', matTrim);
  buildInstanced('sill', matConcrete);
  buildInstanced('winFrame', matTrim);
  buildInstanced('winGlass', new THREE.MeshStandardMaterial({ roughness: 0.18, metalness: 0.35 }));
  buildInstanced('winLit', winLitMat);
  buildInstanced('door', new THREE.MeshStandardMaterial({ roughness: 0.7 }));
  buildInstanced('awning', new THREE.MeshStandardMaterial({ roughness: 0.85 }));
  buildInstanced('slab', matConcrete);
  buildInstanced('curbSlab', matCurb);
  buildInstanced('plinth', matCurb);
  buildInstanced('parapet', matCurb);
  buildInstanced('roofSlab', matRoof);
  buildInstanced('acUnit', std(0xb9c4d4, 0.5));
  buildInstanced('benchWood', matWood);
  buildInstanced('benchLeg', matDarkMetal);
  buildInstanced('planter', matConcrete);
  buildInstanced('planterHedge', std(def.hedge, 1, hedgeTex));
  buildInstanced('marketWood', matWood);
  buildInstanced('marketTop', std(0xb98a5a, 0.8));
  buildInstanced('goods', new THREE.MeshStandardMaterial({ roughness: 0.8 }));
  buildInstanced('post', matDarkMetal);
  buildInstanced('pillar', matStone);
  buildInstanced('pillarCap', matCurb);
  buildInstanced('lampCone', coneMat, highFx, coneGeo);
  {
    const heads = new THREE.InstancedMesh(headGeo, lampHeadMat, lampHeadPos.length);
    const m4 = new THREE.Matrix4();
    lampHeadPos.forEach((p, i) => { m4.makeTranslation(p.x, p.y, p.z); heads.setMatrixAt(i, m4); });
    heads.instanceMatrix.needsUpdate = true;
    group.add(heads);
  }

  void CHAR_H;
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
    let tHit = tmin;
    if (yAt > c.h && dir.y < -1e-8) tHit = (c.h - origin.y) / dir.y;
    else if (yAt < 0 && dir.y > 1e-8) tHit = -origin.y / dir.y;
    if (tHit >= 0 && tHit <= tmax && tHit < best) best = tHit;
  }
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
    best = Math.max(best, THREE.MathUtils.clamp(1 - d / 9, 0, 1));
  }
  return best;
}
