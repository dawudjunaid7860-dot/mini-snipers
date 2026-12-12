// The Mini Snipers city block: Kenney buildings/houses/cars/props, colliders,
// streetlights, and the day -> sunset -> night lighting rig.
import * as THREE from 'three';
import { placeModel } from './assets';

export interface Collider {
  minX: number; maxX: number; minZ: number; maxZ: number; h: number;
}

export interface World {
  group: THREE.Group;
  colliders: Collider[];
  hideSpots: THREE.Vector3[];
  patrolPoints: THREE.Vector3[];
  seekerSpawn: THREE.Vector3;
  hiderSpawns: THREE.Vector3[];
  streetlights: THREE.Vector3[]; // lamp positions (for "lit" checks)
  setNight: (t: number) => void; // 0 = day, 1 = night
  bounds: number;                // half-size of play area
}

const BOUNDS = 46;

function addProp(
  world: World, name: string, x: number, z: number, rotY: number,
  targetH: number, opts: { targetW?: number; collide?: boolean; shrink?: number } = {},
): THREE.Group {
  const g = placeModel(name, targetH, opts.targetW || 0);
  g.position.set(x, 0, z);
  g.rotation.y = rotY;
  world.group.add(g);
  const size: THREE.Vector3 = g.userData.size;
  if (opts.collide !== false) {
    const shrink = opts.shrink ?? 0.92;
    const hw = (Math.abs(Math.cos(rotY)) * size.x + Math.abs(Math.sin(rotY)) * size.z) / 2 * shrink;
    const hd = (Math.abs(Math.sin(rotY)) * size.x + Math.abs(Math.cos(rotY)) * size.z) / 2 * shrink;
    world.colliders.push({ minX: x - hw, maxX: x + hw, minZ: z - hd, maxZ: z + hd, h: size.y });
  }
  return g;
}

export function buildWorld(scene: THREE.Scene): World {
  const group = new THREE.Group();
  scene.add(group);
  const world: World = {
    group, colliders: [], hideSpots: [], patrolPoints: [],
    seekerSpawn: new THREE.Vector3(0, 0, 40),
    hiderSpawns: [], streetlights: [], setNight: () => {}, bounds: BOUNDS,
  };

  // ---------- Ground ----------
  const ground = new THREE.Mesh(
    new THREE.PlaneGeometry(BOUNDS * 2 + 60, BOUNDS * 2 + 60),
    new THREE.MeshLambertMaterial({ color: 0x58c94e }),
  );
  ground.rotation.x = -Math.PI / 2;
  ground.receiveShadow = true;
  group.add(ground);

  // Park patches (bright color pops)
  const patchCols = [0x7ee08a, 0xffd93d, 0xff9fd8, 0x6ec6ff];
  [[-30, -30], [30, -30], [-30, 30], [30, 30]].forEach(([x, z], i) => {
    const p = new THREE.Mesh(
      new THREE.CircleGeometry(13, 24),
      new THREE.MeshLambertMaterial({ color: patchCols[i] }),
    );
    p.rotation.x = -Math.PI / 2;
    p.position.set(x, 0.01, z);
    p.receiveShadow = true;
    group.add(p);
  });

  // ---------- Roads (Kenney tiles, 12 units wide) ----------
  const TILE = 12;
  for (let i = -3; i <= 3; i++) {
    if (i !== 0) {
      const rx = placeModel('road-straight', 0, TILE);
      rx.position.set(i * TILE, 0.02, 0);
      rx.rotation.y = Math.PI / 2;
      group.add(rx);
      const rz = placeModel('road-straight', 0, TILE);
      rz.position.set(0, 0.02, i * TILE);
      group.add(rz);
    }
  }
  const cross = placeModel('road-crossroad', 0, TILE);
  cross.position.set(0, 0.02, 0);
  group.add(cross);

  // ---------- Buildings & houses ----------
  const shops = ['building-a', 'building-b', 'building-c', 'building-d', 'building-e', 'building-f', 'building-h'];
  const houses = ['building-type-a', 'building-type-b', 'building-type-c', 'building-type-d', 'building-type-e'];
  // Quadrant blocks: [x, z, rotY, height, kind]
  const blocks: [number, number, number, number, string][] = [
    // NW quadrant — shops
    [-16, -16, 0, 9, 'shop'], [-30, -15, 0.2, 11, 'shop'], [-15, -30, Math.PI / 2, 8, 'shop'], [-31, -31, 0, 13, 'sky'],
    // NE quadrant — houses
    [16, -16, Math.PI, 6, 'house'], [30, -15, Math.PI, 6.5, 'house'], [16, -30, -Math.PI / 2, 6, 'house'], [31, -31, Math.PI, 7, 'house'],
    // SW quadrant — houses + shop
    [-16, 16, 0, 6, 'house'], [-30, 17, 0, 6.5, 'house'], [-16, 31, Math.PI / 2, 6, 'house'], [-32, 32, 0, 10, 'shop'],
    // SE quadrant — shops
    [16, 16, Math.PI, 9, 'shop'], [30, 16, Math.PI, 8, 'shop'], [16, 30, -Math.PI / 2, 11, 'shop'], [32, 32, 0, 14, 'sky'],
    // Mid-block extras
    [-40, -2, Math.PI / 2, 8, 'shop'], [40, 2, -Math.PI / 2, 8, 'shop'],
    [-2, -40, 0, 6, 'house'], [14, -40, 0, 9, 'shop'], [-14, 40, Math.PI, 6, 'house'],
  ];
  let si = 0, hi = 0;
  for (const [x, z, rot, h, kind] of blocks) {
    const name = kind === 'sky' ? 'building-skyscraper-a' : kind === 'shop' ? shops[si++ % shops.length] : houses[hi++ % houses.length];
    addProp(world, name, x, z, rot, h, { shrink: 0.95 });
  }

  // ---------- Cover props ----------
  const cars: [string, number, number, number][] = [
    ['car-sedan', -22, 3.4, Math.PI / 2], ['car-hatchback', 20, -3.4, Math.PI / 2],
    ['car-suv', 3.4, -24, 0], ['car-sedan', -3.4, 26, 0], ['car-hatchback', 34, 3.4, Math.PI / 2],
    ['car-suv', -36, -3.4, Math.PI / 2], ['car-sedan', 24, 22, 0.6], ['car-hatchback', -24, -24, -0.5],
  ];
  for (const [n, x, z, r] of cars) addProp(world, n, x, z, r, 1.55, { shrink: 0.9 });

  const crates: [number, number][] = [[-9, -9], [9, 9], [-9, 10], [10, -10], [-24, 8], [24, -8], [8, 24], [-8, -24], [38, -14], [-38, 14]];
  for (const [x, z] of crates) {
    addProp(world, 'crate-medium', x, z, Math.random() * 0.6, 1.5, { shrink: 0.9 });
    addProp(world, 'crate-small', x + 1.4, z + 0.6, 0.4, 1.0, { shrink: 0.9 });
  }
  const dumpsters: [number, number, number][] = [[-12, -22, 0], [22, 12, Math.PI / 2], [12, -34, 0], [-34, -12, Math.PI / 2]];
  for (const [x, z, r] of dumpsters) addProp(world, 'dumpster', x, z, r, 1.5, { shrink: 0.92 });

  // Trees everywhere (trunk collider only)
  const treeSpots: [number, number][] = [
    [-20, -20], [-38, -24], [-24, -38], [22, -22], [38, -20], [24, -38],
    [-22, 24], [-38, 22], [-24, 38], [22, 24], [38, 24], [26, 38],
    [-10, -38], [38, 8], [-38, -8], [10, 38], [-44, -44], [44, -44], [-44, 44], [44, 44],
    [-14, -8], [14, 8], [-8, 14], [8, -14],
  ];
  treeSpots.forEach(([x, z], i) => {
    addProp(world, i % 2 ? 'tree-large' : 'tree-small', x, z, i * 1.3, i % 2 ? 4.6 : 3.4, { collide: false });
    world.colliders.push({ minX: x - 0.35, maxX: x + 0.35, minZ: z - 0.35, maxZ: z + 0.35, h: 3 });
  });

  // Fences + barriers + cones (low cover you can crouch behind)
  const fences: [number, number, number][] = [[-20, -10, 0], [20, 10, 0], [-10, 20, Math.PI / 2], [10, -20, Math.PI / 2], [28, 28, 0.7], [-28, -28, 0.7]];
  for (const [x, z, r] of fences) addProp(world, 'fence', x, z, r, 1.15, { targetW: 4.4, shrink: 0.95 });
  const barriers: [number, number, number][] = [[-14, 3.6, Math.PI / 2], [14, -3.6, Math.PI / 2], [3.6, 14, 0], [-3.6, -14, 0]];
  for (const [x, z, r] of barriers) addProp(world, 'construction-barrier', x, z, r, 1.1, { shrink: 0.9 });
  [[-6, 6], [6, -6], [-6, -18], [18, 6], [6, 18], [-18, -6]].forEach(([x, z]) =>
    addProp(world, 'construction-cone', x, z, 0, 0.75, { collide: false }));

  // Traffic lights at the crossroads
  [[7, 7], [-7, -7], [7, -7], [-7, 7]].forEach(([x, z], i) =>
    addProp(world, 'traffic-light', x, z, i * Math.PI / 2, 3.4, { collide: false }));

  // Boundary hedge (visual) + invisible walls via bounds clamp
  const hedgeMat = new THREE.MeshLambertMaterial({ color: 0x2e9e4f });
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

  // Seeker cage at south (fences around spawn, gate opens at night visually via lights)
  addProp(world, 'fence', -3.4, 36.4, Math.PI / 2, 1.15, { targetW: 7, collide: false });
  addProp(world, 'fence', 3.4, 36.4, Math.PI / 2, 1.15, { targetW: 7, collide: false });
  addProp(world, 'fence', 0, 32.9, 0, 1.15, { targetW: 7, collide: false });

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
    [-36, -6.4, 0], [36, 6.4, Math.PI], [6.4, 36, -Math.PI / 2], [-6.4, -36, Math.PI / 2],
    [-24, 24, 0.8], [24, -24, -2.3],
  ];
  for (const [x, z, r] of lampSpots) {
    addProp(world, 'light-curved', x, z, r, 4.6, { collide: false });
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
    const pl = new THREE.PointLight(0xffc46b, 0, 17, 1.6);
    pl.position.set(lx, 4.3, lz);
    group.add(pl);
    lampLights.push(pl);
    world.streetlights.push(new THREE.Vector3(lx, 4.45, lz));
  }

  // ---------- Sky, sun, moon, stars ----------
  const skyDay = new THREE.Color(0x6ec6ff);
  const skySunset = new THREE.Color(0xff9a5c);
  const skyNight = new THREE.Color(0x232a6e);
  scene.background = skyDay.clone();
  scene.fog = new THREE.Fog(skyDay.clone(), 70, 190);

  const hemi = new THREE.HemisphereLight(0xbfe3ff, 0x58c94e, 0.95);
  scene.add(hemi);
  const sun = new THREE.DirectionalLight(0xfff3d6, 2.4);
  sun.position.set(40, 60, 25);
  sun.castShadow = true;
  sun.shadow.mapSize.set(2048, 2048);
  sun.shadow.camera.left = -55; sun.shadow.camera.right = 55;
  sun.shadow.camera.top = 55; sun.shadow.camera.bottom = -55;
  sun.shadow.camera.far = 160;
  sun.shadow.bias = -0.0004;
  scene.add(sun);
  scene.add(sun.target);
  const amb = new THREE.AmbientLight(0xffffff, 0.25);
  scene.add(amb);

  const moon = new THREE.Mesh(
    new THREE.SphereGeometry(4, 20, 16),
    new THREE.MeshBasicMaterial({ color: 0xf5f0d0, transparent: true, opacity: 0 }),
  );
  moon.position.set(-70, 62, -110);
  scene.add(moon);

  const starGeo = new THREE.BufferGeometry();
  const starPos: number[] = [];
  for (let i = 0; i < 700; i++) {
    const a = Math.random() * Math.PI * 2, e = Math.random() * Math.PI * 0.45 + 0.08, r = 170;
    starPos.push(Math.cos(a) * Math.cos(e) * r, Math.sin(e) * r, Math.sin(a) * Math.cos(e) * r);
  }
  starGeo.setAttribute('position', new THREE.Float32BufferAttribute(starPos, 3));
  const starMat = new THREE.PointsMaterial({ color: 0xffffff, size: 1.6, sizeAttenuation: false, transparent: true, opacity: 0 });
  scene.add(new THREE.Points(starGeo, starMat));

  const tmpColor = new THREE.Color();
  world.setNight = (t: number) => {
    // t: 0 day -> 0.5 sunset -> 1 night
    if (t < 0.5) tmpColor.copy(skyDay).lerp(skySunset, t * 2);
    else tmpColor.copy(skySunset).lerp(skyNight, (t - 0.5) * 2);
    (scene.background as THREE.Color).copy(tmpColor);
    (scene.fog as THREE.Fog).color.copy(tmpColor);
    const dayAmt = 1 - t;
    sun.intensity = 0.35 + dayAmt * 2.05;
    sun.color.setHex(0xfff3d6).lerp(new THREE.Color(0xff8c42), Math.min(1, t * 1.6));
    sun.position.set(40 - t * 75, 60 - t * 42, 25);
    hemi.intensity = 0.42 + dayAmt * 0.53;
    hemi.color.setHex(0xbfe3ff).lerp(new THREE.Color(0x5a6fd6), t);
    amb.intensity = 0.16 + dayAmt * 0.1;
    const lampAmt = THREE.MathUtils.smoothstep(t, 0.45, 0.85);
    lampLights.forEach(l => (l.intensity = lampAmt * 55));
    lampMeshes.forEach(m => ((m.material as THREE.MeshBasicMaterial).color.setHex(0xfff2b0).multiplyScalar(0.35 + lampAmt * 1.4)));
    coneMeshes.forEach(m => ((m.material as THREE.MeshBasicMaterial).opacity = lampAmt * 0.13));
    (moon.material as THREE.MeshBasicMaterial).opacity = THREE.MathUtils.smoothstep(t, 0.6, 1);
    starMat.opacity = THREE.MathUtils.smoothstep(t, 0.65, 1) * 0.95;
  };
  world.setNight(0);

  // ---------- Spawns / hide spots / patrol ----------
  world.hiderSpawns = [
    new THREE.Vector3(-12, 0, -12), new THREE.Vector3(12, 0, -12),
    new THREE.Vector3(-12, 0, 12), new THREE.Vector3(12, 0, 12),
    new THREE.Vector3(0, 0, -18), new THREE.Vector3(-18, 0, 0),
  ];
  // Hide spots: tucked behind buildings, cars, crates, trees, fences
  const hs: [number, number][] = [
    [-16, -21.5], [-36, -15], [-21, -30], [16, -21], [35.5, -15], [21, -30],
    [-16, 21], [-35.5, 17], [-21, 31], [16, 21.5], [35.5, 16], [21, 30],
    [-22, 5.6], [20, -5.6], [5.6, -24], [-5.6, 26], [34, 5.6], [-36, -5.6],
    [-10.6, -9], [10.6, 9], [-10.6, 10], [11.6, -10], [-25.6, 8], [25.6, -8],
    [-20, -22.2], [22, -24.2], [-24, 26.2], [24, 26.2], [-13.6, -22], [23.6, 12],
    [-44, -20], [44, 20], [-20, 44], [20, -44], [40, -6], [-40, 6],
  ];
  world.hideSpots = hs.map(([x, z]) => new THREE.Vector3(x, 0, z));
  world.patrolPoints = [
    new THREE.Vector3(0, 0, 0), new THREE.Vector3(-24, 0, 0), new THREE.Vector3(24, 0, 0),
    new THREE.Vector3(0, 0, -24), new THREE.Vector3(0, 0, 24), new THREE.Vector3(-24, 0, -24),
    new THREE.Vector3(24, 0, -24), new THREE.Vector3(-24, 0, 24), new THREE.Vector3(24, 0, 24),
    new THREE.Vector3(-38, 0, 0), new THREE.Vector3(38, 0, 0), new THREE.Vector3(0, 0, -38),
    new THREE.Vector3(-12, 0, -12), new THREE.Vector3(12, 0, 12), new THREE.Vector3(12, 0, -12),
    new THREE.Vector3(-12, 0, 12),
  ];

  return world;
}

/** Push a circle (actor) out of all colliders + clamp to bounds. */
export function collideCircle(world: World, pos: THREE.Vector3, radius: number) {
  for (const c of world.colliders) {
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
