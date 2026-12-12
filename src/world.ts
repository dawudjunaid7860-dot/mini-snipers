// The Mini Snipers city block: Kenney buildings/houses/cars/props, colliders,
// streetlights, and the day -> sunset -> night lighting rig.
import * as THREE from 'three';
import { placeModel } from './assets';
import { mapById } from './maps';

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
  sun: THREE.DirectionalLight;   // for graphics settings (shadow size)
  dispose: () => void;           // remove everything from the scene
}

const BOUNDS = 60;

function addProp(
  world: World, name: string, x: number, z: number, rotY: number,
  targetH: number, opts: { targetW?: number; collide?: boolean; shrink?: number; heightScale?: number; tint?: number; castShadow?: boolean } = {},
): THREE.Group {
  const g = placeModel(name, targetH, opts.targetW || 0);
  // Stretch vertically for taller buildings without widening the footprint.
  if (opts.heightScale) g.scale.y = opts.heightScale;
  if (opts.tint !== undefined) {
    const tintCol = new THREE.Color(opts.tint);
    g.traverse((o: any) => {
      if (o.isMesh && o.material) {
        o.material = o.material.clone();
        if (o.material.color) o.material.color.multiply(tintCol);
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
    const hw = (Math.abs(Math.cos(rotY)) * size.x + Math.abs(Math.sin(rotY)) * size.z) / 2 * shrink;
    const hd = (Math.abs(Math.sin(rotY)) * size.x + Math.abs(Math.cos(rotY)) * size.z) / 2 * shrink;
    world.colliders.push({ minX: x - hw, maxX: x + hw, minZ: z - hd, maxZ: z + hd, h: size.y * (opts.heightScale || 1) });
  }
  return g;
}

export function buildWorld(scene: THREE.Scene, mapId = 'city'): World {
  const def = mapById(mapId);
  const group = new THREE.Group();
  scene.add(group);
  const world: World = {
    group, colliders: [], hideSpots: [], patrolPoints: [],
    seekerSpawn: new THREE.Vector3(0, 0, 54),
    hiderSpawns: [], streetlights: [], setNight: () => {}, bounds: BOUNDS,
    sun: undefined as unknown as THREE.DirectionalLight,
    dispose: () => { scene.remove(group); },
  };

  // ---------- Ground ----------
  const ground = new THREE.Mesh(
    new THREE.PlaneGeometry(BOUNDS * 2 + 60, BOUNDS * 2 + 60),
    new THREE.MeshLambertMaterial({ color: def.ground }),
  );
  ground.rotation.x = -Math.PI / 2;
  ground.receiveShadow = true;
  group.add(ground);

  // Park patches (bright color pops)
  const patchCols = def.patchCols;
  [[-44, -44], [44, -44], [-44, 44], [44, 44]].forEach(([x, z], i) => {
    const p = new THREE.Mesh(
      new THREE.CircleGeometry(15, 24),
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
    for (const [cx, cz, w, d] of [[18, 18, 24, 24], [51, 18, 18, 24], [18, 51, 24, 18], [51, 51, 18, 18]] as const) {
      const slab = new THREE.Mesh(
        new THREE.BoxGeometry(w, 0.07, d),
        new THREE.MeshLambertMaterial({ color: walkCols[walkIdx++ % walkCols.length] }),
      );
      slab.position.set(sx * cx, 0.035, sz * cz);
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
  const crossings = new Set(['0,0', '36,0', '-36,0', '0,36', '0,-36', '36,36', '36,-36', '-36,36', '-36,-36']);
  for (let i = -4; i <= 4; i++) {
    const c = i * TILE;
    if (!crossings.has(`${c},0`)) roadAt(c, 0, Math.PI / 2);
    if (!crossings.has(`0,${c}`)) roadAt(0, c, 0);
    for (const a of [-36, 36]) {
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
  ];
  let si = 0, hi = 0;
  // Deliberate bright pastel palette so the city reads cheerful and cohesive.
  const buildingTints = def.buildingTints;
  blocks.forEach(([x, z, rot, h, kind, hs], bi) => {
    // Map variants: some shop slots become houses (forest/desert towns),
    // and tower height scales per map. Deterministic per block index.
    let k = kind;
    if (k === 'shop' && def.houseRatio > 0 && ((bi * 37) % 10) / 10 < def.houseRatio) k = 'house';
    const name = k === 'sky' ? 'building-skyscraper-a' : k === 'shop' ? shops[si++ % shops.length] : houses[hi++ % houses.length];
    const hh = k === 'house' && kind !== 'house' ? Math.min(h, 7.5) : h;
    addProp(world, name, x, z, rot, hh, { shrink: 0.95, heightScale: hs * def.towerScale, tint: buildingTints[bi % buildingTints.length] });
  });

  // ---------- Cover props ----------
  const cars: [string, number, number, number][] = [
    ['car-sedan', -22, 3.4, Math.PI / 2], ['car-hatchback', 20, -3.4, Math.PI / 2],
    ['car-suv', 3.4, -24, 0], ['car-sedan', -3.4, 26, 0], ['car-hatchback', 48, 3.4, Math.PI / 2],
    ['car-suv', -48, -3.4, Math.PI / 2], ['car-sedan', 39.4, -18, 0], ['car-hatchback', -39.4, 18, 0],
    ['car-suv', 18, 39.4, Math.PI / 2], ['car-sedan', -18, -39.4, Math.PI / 2],
    ['car-hatchback', 52, -39.4, Math.PI / 2], ['car-suv', -52, 39.4, Math.PI / 2],
  ];
  for (const [n, x, z, r] of cars) addProp(world, n, x, z, r, 1.55, { shrink: 0.9 });

  const crates: [number, number][] = [[-9, -9], [9, 9], [-9, 10], [10, -10], [-19, -13], [19, 13], [19, -23], [-19, 23], [44, -12], [-44, 12], [12, 44], [-12, -44], [55, 28], [-55, -28]];
  for (const [x, z] of crates) {
    addProp(world, 'crate-medium', x, z, Math.random() * 0.6, 1.5, { shrink: 0.9, castShadow: false });
    addProp(world, 'crate-small', x + 1.4, z + 0.6, 0.4, 1.0, { shrink: 0.9, castShadow: false });
  }
  const dumpsters: [number, number, number][] = [[-19, -24, 0], [19, 24, Math.PI / 2], [44, 24, 0], [-44, -24, Math.PI / 2], [24, -44, 0], [-24, 44, Math.PI / 2]];
  for (const [x, z, r] of dumpsters) addProp(world, 'dumpster', x, z, r, 1.5, { shrink: 0.92 });

  // Trees everywhere (trunk collider only)
  const treeSpots: [number, number][] = [
    [-19, -8], [19, 8], [-8, 19], [8, -19], [-28, -28], [28, -28], [-28, 28], [28, 28],
    [-44, -8], [44, 8], [-8, 44], [8, -44], [-56, -36], [56, -36], [-56, 36], [56, 36],
    [-36, -56], [36, -56], [-36, 56], [36, 56], [-57, -57], [57, -57], [-57, 57], [57, 57],
    [-13, -27], [13, 27], [-27, 13], [27, -13], [44, -28], [-44, 28],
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
    addProp(world, i % 2 ? 'tree-large' : 'tree-small', x, z, i * 1.3, (i % 2 ? 4.6 : 3.4) * def.treeScale, { collide: false });
    world.colliders.push({ minX: x - 0.35, maxX: x + 0.35, minZ: z - 0.35, maxZ: z + 0.35, h: 3 });
  });

  // Fences + barriers + cones (low cover you can crouch behind)
  const fences: [number, number, number][] = [[-20, -10, 0], [20, 10, 0], [-10, 20, Math.PI / 2], [10, -20, Math.PI / 2], [46, 28, 0.7], [-46, -28, 0.7], [28, -46, 0], [-28, 46, Math.PI / 2]];
  for (const [x, z, r] of fences) addProp(world, 'fence', x, z, r, 1.15, { targetW: 4.4, shrink: 0.95 });
  const barriers: [number, number, number][] = [[-14, 3.6, Math.PI / 2], [14, -3.6, Math.PI / 2], [3.6, 14, 0], [-3.6, -14, 0], [32.6, 18, 0], [-32.6, -18, 0], [18, 32.6, Math.PI / 2], [-18, -32.6, Math.PI / 2]];
  for (const [x, z, r] of barriers) addProp(world, 'construction-barrier', x, z, r, 1.1, { shrink: 0.9 });
  [[-6, 6], [6, -6], [-6, -18], [18, 6], [6, 18], [-18, -6], [42, 42], [-42, -42], [42, -6], [-42, 6]].forEach(([x, z]) =>
    addProp(world, 'construction-cone', x, z, 0, 0.75, { collide: false, castShadow: false }));

  // Traffic lights at the crossroads
  [[7, 7], [-7, -7], [7, -7], [-7, 7], [43, 43], [-43, -43], [43, -43], [-43, 43]].forEach(([x, z], i) =>
    addProp(world, 'traffic-light', x, z, i * Math.PI / 2, 3.4, { collide: false, castShadow: false }));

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

  // Seeker cage at south (fences around spawn, gate opens at night visually via lights)
  addProp(world, 'fence', -3.4, 53.5, Math.PI / 2, 1.15, { targetW: 9, collide: false });
  addProp(world, 'fence', 3.4, 53.5, Math.PI / 2, 1.15, { targetW: 9, collide: false });
  addProp(world, 'fence', 0, 49.2, 0, 1.15, { targetW: 7, collide: false });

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
    [-52, -6.4, 0], [52, 6.4, Math.PI], [6.4, 52, -Math.PI / 2], [-6.4, -52, Math.PI / 2],
    [29.6, -18, Math.PI / 2], [-29.6, 18, -Math.PI / 2], [18, 29.6, Math.PI], [-18, -29.6, 0],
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
  scene.fog = new THREE.Fog(skyDay.clone(), 78, 215);

  const hemi = new THREE.HemisphereLight(0xcfeaff, 0x3fae4e, 1.05);
  group.add(hemi);
  const sun = new THREE.DirectionalLight(0xfff0d0, 2.7);
  sun.position.set(46, 68, 28);
  sun.castShadow = true;
  sun.shadow.mapSize.set(2048, 2048);
  sun.shadow.camera.left = -72; sun.shadow.camera.right = 72;
  sun.shadow.camera.top = 72; sun.shadow.camera.bottom = -72;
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
    );
  }
  hs.push(
    [-22, 5.8], [20, -5.8], [5.8, -24], [-5.8, 26], [48, 5.8], [-48, -5.8],
    [41.8, -18], [-41.8, 18], [18, 41.8], [-18, -41.8],
    [-10.6, -9], [10.6, 9], [45.6, -12], [-45.6, 12],
  );
  world.hideSpots = hs.map(([x, z]) => new THREE.Vector3(x, 0, z));
  world.patrolPoints = [];
  for (const x of [-36, 0, 36]) for (const z of [-36, 0, 36]) {
    world.patrolPoints.push(new THREE.Vector3(x, 0, z));
  }
  world.patrolPoints.push(
    new THREE.Vector3(-52, 0, 0), new THREE.Vector3(52, 0, 0),
    new THREE.Vector3(0, 0, -52), new THREE.Vector3(0, 0, 44),
    new THREE.Vector3(-18, 0, 0), new THREE.Vector3(18, 0, 0),
    new THREE.Vector3(0, 0, -18), new THREE.Vector3(0, 0, 18),
    new THREE.Vector3(-19, 0, -18), new THREE.Vector3(19, 0, 18),
    new THREE.Vector3(19, 0, -18), new THREE.Vector3(-19, 0, 18),
  );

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
