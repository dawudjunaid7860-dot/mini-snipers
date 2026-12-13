// The Mini Snipers giant bedroom (120 x 120 units) for Night Hunt.
// Tiny-Snipers inspo (Dawud's order): the players are mini people
// (~15 cm toys, 1.72 units tall) in a giant kid's bedroom — bed with
// pillows and a blanket ramp, bookshelf with giant books, desk and
// chair, dresser, toy castle, stuffed bear, TV, window with daylight,
// ceiling fan, posters, carpet. High ground = bed / shelves / desk /
// dresser / castle towers / window sill, reached by ramps and book
// steps (no jump, no crouch). Seekers wait at a toy-block target
// range in the south corner; it sinks away when the hunt starts.
// Day = bright window light; night = warm lamps + TV glow.
// No weather indoors, no cat (Dawud's orders).
//
// Assets: external CC0 furniture packs were unreachable from the build
// environment (kenney.nl / GitHub API 403), so every prop is a detailed
// procedural model with canvas textures (wood grain, rug stripes,
// wallpaper stars, blanket pattern, book spines, posters, clock) and
// rounded toy-like edges — no placeholder boxes. Characters/guns keep
// their existing Kenney/procedural assets.
import * as THREE from 'three';
import { RoundedBoxGeometry } from 'three/examples/jsm/geometries/RoundedBoxGeometry.js';
import { mapById, ROOM_BOUNDS } from './maps';

export interface Collider {
  minX: number; maxX: number; minZ: number; maxZ: number; h: number;
  // Optional base height: shelf boards / mattress slabs block shots
  // and movement only between y0 and h, so players can walk and shoot
  // underneath them (under the bed, under a shelf). Default 0 = floor.
  y0?: number;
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
  platforms: Platform[];      // walkable furniture tops / shelves
  ramps: Ramp[];              // walkable slopes (blanket, books, planks)
  roofAccess: RoofAccess[];   // bot waypoints: ramp base -> top -> hide spot
  gravity: number;            // 1 = Earth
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
  update: (time: number, dt: number) => void; // fan, clock, TV, mobile
  setQuality: (level: 'low' | 'medium' | 'high') => void; // graphics tiers
  bounds: number;                // half-size of play area
  sun: THREE.DirectionalLight;   // window daylight (graphics settings)
  dispose: () => void;           // remove everything from the scene
}

const BOUNDS = ROOM_BOUNDS; // 60 -> 120 x 120 unit bedroom
const CEIL = 30;            // ceiling height (mini scale: ~2.6 m room)

// Deterministic RNG so every client builds the identical room (net play).
function mulberry32(seed: number) {
  let a = seed >>> 0;
  return () => {
    a |= 0; a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

// ---- canvas textures (detail up close instead of flat color) ----
function canvasTex(w: number, h: number, draw: (g: CanvasRenderingContext2D, w: number, h: number) => void, rx = 1, ry = 1): THREE.CanvasTexture {
  const c = document.createElement('canvas'); c.width = w; c.height = h;
  draw(c.getContext('2d')!, w, h);
  const tex = new THREE.CanvasTexture(c);
  tex.wrapS = tex.wrapT = THREE.RepeatWrapping;
  tex.repeat.set(rx, ry);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 4;
  return tex;
}
function speckle(g: CanvasRenderingContext2D, w: number, h: number, n: number, cols: string[], sw = 2.4, sh = 2.4, rng = Math.random) {
  for (let i = 0; i < n; i++) {
    g.fillStyle = cols[Math.floor(rng() * cols.length)];
    g.fillRect(rng() * w, rng() * h, sw * (0.5 + rng()), sh * (0.5 + rng()));
  }
}

export function buildWorld(scene: THREE.Scene, mapId = 'room'): World {
  const def = mapById(mapId); // always the bedroom now (single map)
  const rng = mulberry32(20261213);
  const group = new THREE.Group();
  scene.add(group);
  const world: World = {
    group, colliders: [], platforms: [], ramps: [], roofAccess: [], gravity: def.gravity,
    hideSpots: [], patrolPoints: [],
    seekerSpawn: new THREE.Vector3(0, 0, 55.5),
    hiderSpawns: [], streetlights: [], setNight: () => {},
    setRangeDrop: () => {}, rangeDrop: 0,
    update: () => {}, setQuality: () => {}, bounds: BOUNDS,
    sun: undefined as unknown as THREE.DirectionalLight,
    dispose: () => { scene.remove(group); },
  };
  const highFx = new THREE.Group(); // glow sprites: hidden on Low
  group.add(highFx);

  const std = (color: number, rough = 0.85, map?: THREE.Texture) => {
    const m = new THREE.MeshStandardMaterial(map ? { color, roughness: rough, metalness: 0, map } : { color, roughness: rough, metalness: 0 });
    m.envMapIntensity = 0.55; // soft reflections, not mirror chrome
    return m;
  };

  // ---------- textures ----------
  const woodTex = canvasTex(512, 512, (g, w, h) => {
    g.fillStyle = '#c9975f'; g.fillRect(0, 0, w, h);
    const plankH = h / 6;
    for (let p = 0; p < 6; p++) {
      const v = 0.9 + rng() * 0.2;
      g.fillStyle = `rgb(${Math.floor(201 * v)},${Math.floor(151 * v)},${Math.floor(95 * v)})`;
      g.fillRect(0, p * plankH, w, plankH);
      // grain streaks
      for (let i = 0; i < 26; i++) {
        g.strokeStyle = `rgba(140,95,55,${0.12 + rng() * 0.2})`;
        g.lineWidth = 1 + rng() * 2;
        g.beginPath();
        const y = p * plankH + rng() * plankH;
        g.moveTo(0, y);
        g.bezierCurveTo(w * 0.3, y + (rng() - 0.5) * 7, w * 0.7, y + (rng() - 0.5) * 7, w, y + (rng() - 0.5) * 5);
        g.stroke();
      }
      g.fillStyle = 'rgba(110,72,40,0.85)';
      g.fillRect(0, p * plankH, w, 3);
      g.fillRect(rng() * w, p * plankH, 3, plankH); // plank end seam
    }
  }, 10, 10);
  const rugTex = canvasTex(512, 512, (g, w, h) => {
    const cols = ['#6a4bc4', '#7c5cd6', '#5a3fb0', '#9b7ede', '#6a4bc4', '#4a34a0'];
    const stripeH = h / cols.length;
    cols.forEach((c, i) => { g.fillStyle = c; g.fillRect(0, i * stripeH, w, stripeH + 1); });
    speckle(g, w, h, 9000, ['rgba(255,255,255,0.10)', 'rgba(30,16,80,0.16)', 'rgba(190,170,255,0.12)'], 2.6, 1.6, rng);
    g.strokeStyle = '#ffd23f'; g.lineWidth = 14; g.strokeRect(10, 10, w - 20, h - 20);
    g.strokeStyle = '#ff8fd8'; g.lineWidth = 6; g.strokeRect(34, 34, w - 68, h - 68);
  });
  const wallTex = canvasTex(512, 512, (g, w, h) => {
    const grad = g.createLinearGradient(0, 0, 0, h);
    grad.addColorStop(0, '#8fd0f7'); grad.addColorStop(1, '#6cb8ee');
    g.fillStyle = grad; g.fillRect(0, 0, w, h);
    // little white stars + dots wallpaper
    for (let i = 0; i < 90; i++) {
      const x = rng() * w, y = rng() * h, r = 3 + rng() * 6;
      g.fillStyle = `rgba(255,255,255,${0.35 + rng() * 0.45})`;
      g.beginPath();
      for (let k = 0; k < 10; k++) {
        const a = (k / 10) * Math.PI * 2 - Math.PI / 2;
        const rr = k % 2 ? r * 0.45 : r;
        const px = x + Math.cos(a) * rr, py = y + Math.sin(a) * rr;
        if (k === 0) g.moveTo(px, py); else g.lineTo(px, py);
      }
      g.closePath(); g.fill();
    }
    speckle(g, w, h, 500, ['rgba(255,255,255,0.25)'], 3, 3, rng);
  }, 6, 2);
  const blanketTex = canvasTex(512, 512, (g, w, h) => {
    g.fillStyle = '#e84855'; g.fillRect(0, 0, w, h);
    const cols = ['#ffd23f', '#ffffff', '#3fa9e0', '#7ee08a'];
    for (let i = 0; i < 46; i++) {
      const x = rng() * w, y = rng() * h, r = 10 + rng() * 17;
      g.fillStyle = cols[Math.floor(rng() * cols.length)];
      g.beginPath();
      for (let k = 0; k < 10; k++) {
        const a = (k / 10) * Math.PI * 2 - Math.PI / 2;
        const rr = k % 2 ? r * 0.45 : r;
        const px = x + Math.cos(a) * rr, py = y + Math.sin(a) * rr;
        if (k === 0) g.moveTo(px, py); else g.lineTo(px, py);
      }
      g.closePath(); g.fill();
    }
    speckle(g, w, h, 2600, ['rgba(120,20,30,0.14)', 'rgba(255,220,220,0.12)'], 2.6, 1.8, rng);
  }, 2, 2);
  const sheetTex = canvasTex(256, 256, (g, w, h) => {
    g.fillStyle = '#f4f7fb'; g.fillRect(0, 0, w, h);
    speckle(g, w, h, 1500, ['#e2eaf4', '#d4e2f0', '#ffffff'], 2.4, 1.6, rng);
    g.fillStyle = 'rgba(63,169,224,0.5)';
    for (let i = 0; i < 26; i++) { g.beginPath(); g.arc(rng() * w, rng() * h, 3.4, 0, Math.PI * 2); g.fill(); }
  }, 3, 3);
  const pageTex = canvasTex(256, 256, (g, w, h) => {
    g.fillStyle = '#fdf6e0'; g.fillRect(0, 0, w, h);
    g.fillStyle = 'rgba(110,95,70,0.42)';
    for (let y = 30; y < h - 22; y += 21) {
      let x = 22;
      while (x < w - 44) { const len = 18 + rng() * 40; g.fillRect(x, y, Math.min(len, w - 22 - x), 3.4); x += len + 11; }
    }
    g.fillStyle = '#e84855'; g.fillRect(14, 0, 3, h);
  });
  const castleTex = canvasTex(256, 256, (g, w, h) => {
    g.fillStyle = '#aab4c8'; g.fillRect(0, 0, w, h);
    const bh = h / 8, bw = w / 3;
    for (let r = 0; r < 8; r++) for (let col = -1; col < 4; col++) {
      const x = col * bw + (r % 2 ? bw / 2 : 0);
      const v = 0.9 + rng() * 0.18;
      g.fillStyle = `rgb(${Math.floor(170 * v)},${Math.floor(180 * v)},${Math.floor(200 * v)})`;
      g.fillRect(x + 3, r * bh + 3, bw - 6, bh - 6);
    }
    speckle(g, w, h, 700, ['rgba(70,80,105,0.2)'], 2.4, 2.4, rng);
  }, 2, 1);
  const furTex = canvasTex(256, 256, (g, w, h) => {
    g.fillStyle = '#b07a4a'; g.fillRect(0, 0, w, h);
    speckle(g, w, h, 8000, ['#c08a55', '#9c6a3e', '#cda06a', '#8a5c34'], 2, 3.4, rng);
  }, 2, 2);

  // ---------- materials ----------
  const matFloor = std(0xffffff, 0.52, woodTex);
  const matWall = std(0xffffff, 0.95, wallTex);
  const matCeil = std(0xf2f6fb, 0.98);
  const matWhite = std(0xf7f9fc, 0.7);
  const matCream = std(0xfdf3dd, 0.8);
  const matWoodLight = std(0xd9a86c, 0.78);
  const matWoodMid = std(0xb9834f, 0.8);
  const matWoodDark = std(0x8a5c34, 0.82);
  const matRed = std(0xe84855, 0.75);
  const matBlue = std(0x2b7de0, 0.7);
  const matTeal = std(0x17b8a6, 0.75);
  const matYellow = std(0xffd23f, 0.65);
  const matGreen = std(0x3ecf5e, 0.7);
  const matPurple = std(0x8a5cf6, 0.75);
  const matPink = std(0xff8fd8, 0.75);
  const matOrange = std(0xff8c42, 0.7);
  const matGrey = std(0x9aa7ba, 0.8);
  const matDark = std(0x2e3444, 0.6);
  const matBlack = std(0x171b26, 0.55);

  // ---------- geometry helpers ----------
  const unitBox = new THREE.BoxGeometry(1, 1, 1);
  interface BoxOpts {
    rotY?: number; rotX?: number; rotZ?: number;
    collide?: boolean; colH?: number; colY0?: number;
    cast?: boolean; parent?: THREE.Group; rounded?: number;
  }
  function addBox(
    x: number, y: number, z: number, w: number, h: number, d: number,
    mat: THREE.Material, opts: BoxOpts = {},
  ): THREE.Mesh {
    const geo = opts.rounded
      ? new RoundedBoxGeometry(w, h, d, 2, Math.min(opts.rounded, Math.min(w, h, d) / 2 - 0.01))
      : unitBox;
    const m = new THREE.Mesh(geo, mat);
    if (!opts.rounded) m.scale.set(w, h, d);
    m.position.set(x, y, z);
    if (opts.rotY) m.rotation.y = opts.rotY;
    if (opts.rotX) m.rotation.x = opts.rotX;
    if (opts.rotZ) m.rotation.z = opts.rotZ;
    m.castShadow = opts.cast ?? Math.max(w, h, d) >= 3;
    m.receiveShadow = true;
    (opts.parent || group).add(m);
    if (opts.collide) {
      const rot = Math.abs(Math.sin(opts.rotY || 0)) > 0.5;
      const hw = (rot ? d : w) / 2, hd = (rot ? w : d) / 2;
      world.colliders.push({
        minX: x - hw, maxX: x + hw, minZ: z - hd, maxZ: z + hd,
        h: opts.colH ?? (y + h / 2), y0: opts.colY0,
      });
    }
    return m;
  }
  function addCyl(
    x: number, y: number, z: number, rTop: number, rBot: number, h: number,
    mat: THREE.Material, opts: BoxOpts & { seg?: number; open?: boolean } = {},
  ): THREE.Mesh {
    const m = new THREE.Mesh(new THREE.CylinderGeometry(rTop, rBot, h, opts.seg || 20, 1, !!opts.open), mat);
    m.position.set(x, y, z);
    if (opts.rotY) m.rotation.y = opts.rotY;
    if (opts.rotX) m.rotation.x = opts.rotX;
    if (opts.rotZ) m.rotation.z = opts.rotZ;
    m.castShadow = opts.cast ?? (h >= 3 || Math.max(rTop, rBot) >= 1.6);
    m.receiveShadow = true;
    (opts.parent || group).add(m);
    if (opts.collide) {
      const r = Math.max(rTop, rBot) * 0.92;
      world.colliders.push({
        minX: x - r, maxX: x + r, minZ: z - r, maxZ: z + r,
        h: opts.colH ?? (y + h / 2), y0: opts.colY0,
      });
    }
    return m;
  }
  function addSphere(
    x: number, y: number, z: number, r: number, mat: THREE.Material,
    opts: BoxOpts & { sx?: number; sy?: number; sz?: number } = {},
  ): THREE.Mesh {
    const m = new THREE.Mesh(new THREE.SphereGeometry(r, 22, 16), mat);
    m.position.set(x, y, z);
    m.scale.set(opts.sx || 1, opts.sy || 1, opts.sz || 1);
    if (opts.rotY) m.rotation.y = opts.rotY;
    if (opts.rotX) m.rotation.x = opts.rotX;
    if (opts.rotZ) m.rotation.z = opts.rotZ;
    m.castShadow = opts.cast ?? r >= 1.4;
    m.receiveShadow = true;
    (opts.parent || group).add(m);
    if (opts.collide) {
      const rr = r * Math.max(opts.sx || 1, opts.sz || 1) * 0.9;
      world.colliders.push({
        minX: x - rr, maxX: x + rr, minZ: z - rr, maxZ: z + rr,
        h: opts.colH ?? (y + r * (opts.sy || 1)), y0: opts.colY0,
      });
    }
    return m;
  }
  const addCol = (minX: number, maxX: number, minZ: number, maxZ: number, h: number, y0?: number) => {
    world.colliders.push({ minX, maxX, minZ, maxZ, h, y0 });
  };
  const addPlat = (minX: number, maxX: number, minZ: number, maxZ: number, topY: number) => {
    world.platforms.push({ minX, maxX, minZ, maxZ, topY });
  };
  const addRamp = (minX: number, maxX: number, minZ: number, maxZ: number, axis: 'x' | 'z', y0: number, y1: number) => {
    world.ramps.push({ minX, maxX, minZ, maxZ, axis, y0, y1 });
  };
  const hideCand: THREE.Vector3[] = [];
  const hideAt = (x: number, y: number, z: number) => hideCand.push(new THREE.Vector3(x, y, z));

  // Instanced collectors (books, blocks, stars, crayons...)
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
    im.castShadow = true;
    im.receiveShadow = true;
    parent.add(im);
    return im;
  }

  const TOY_COLS = [0xe84855, 0xffd23f, 0x3ecf5e, 0x2b7de0, 0xff8c42, 0x8a5cf6, 0xff8fd8, 0x17b8a6];
  const toyMat = (i: number) => std(TOY_COLS[i % TOY_COLS.length], 0.68);

  // ================= ROOM SHELL =================
  // Wood floor + big purple rug (screenshot inspo) + play mat south.
  const floor = new THREE.Mesh(new THREE.PlaneGeometry(BOUNDS * 2 + 4, BOUNDS * 2 + 4), matFloor);
  floor.rotation.x = -Math.PI / 2;
  floor.receiveShadow = true;
  group.add(floor);
  const rug = new THREE.Mesh(new THREE.BoxGeometry(56, 0.14, 52), std(0xffffff, 0.98, rugTex));
  rug.position.set(0, 0.07, 4);
  rug.receiveShadow = true;
  group.add(rug);
  // Walls (inner faces at +/-60) + skirting boards + ceiling.
  const wallH = CEIL;
  addBox(0, wallH / 2, -BOUNDS - 1, BOUNDS * 2 + 4, wallH, 2, matWall, { cast: false });
  addBox(0, wallH / 2, BOUNDS + 1, BOUNDS * 2 + 4, wallH, 2, matWall, { cast: false });
  addBox(-BOUNDS - 1, wallH / 2, 0, 2, wallH, BOUNDS * 2 + 4, matWall, { cast: false });
  addBox(BOUNDS + 1, wallH / 2, 0, 2, wallH, BOUNDS * 2 + 4, matWall, { cast: false });
  const ceil = new THREE.Mesh(new THREE.PlaneGeometry(BOUNDS * 2 + 4, BOUNDS * 2 + 4), matCeil);
  ceil.rotation.x = Math.PI / 2;
  ceil.position.y = CEIL;
  group.add(ceil);
  for (const s of [-1, 1]) {
    addBox(0, 0.8, s * (BOUNDS - 0.25), BOUNDS * 2, 1.6, 0.5, matWhite, { cast: false });
    addBox(s * (BOUNDS - 0.25), 0.8, 0, 0.5, 1.6, BOUNDS * 2, matWhite, { cast: false });
  }
  // Glow-in-the-dark stars on the ceiling (emissive at night).
  const ceilStarMat = new THREE.MeshBasicMaterial({ color: 0xfff6b0, transparent: true, opacity: 0.25 });
  for (let i = 0; i < 70; i++) {
    inst('ceilStar', {
      x: (rng() * 2 - 1) * 54, y: CEIL - 0.06, z: (rng() * 2 - 1) * 54,
      sx: 0.7 + rng() * 0.9, sy: 0.05, sz: 0.7 + rng() * 0.9, ry: rng() * Math.PI,
    });
  }

  // ---------- Window (north wall): frame, sky, curtains, sill ----------
  // Sky plane just outside the wall; shader blends day -> sunset -> night
  // with sun/moon discs and stars, driven by setNight.
  const skyUniforms = { nightT: { value: 0 } };
  const skyPlane = new THREE.Mesh(
    new THREE.PlaneGeometry(46, 22),
    new THREE.ShaderMaterial({
      uniforms: skyUniforms, fog: false,
      vertexShader: 'varying vec2 vUv; void main(){ vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position,1.0); }',
      fragmentShader: `
        uniform float nightT; varying vec2 vUv;
        float hash(vec2 p){ return fract(sin(dot(p, vec2(127.1,311.7))) * 43758.5453); }
        void main(){
          vec3 dayTop = vec3(0.16,0.50,1.0), dayBot = vec3(0.81,0.92,1.0);
          vec3 setTop = vec3(0.35,0.31,0.81), setBot = vec3(1.0,0.60,0.36);
          vec3 nightTop = vec3(0.04,0.07,0.25), nightBot = vec3(0.22,0.25,0.56);
          vec3 top = nightT < 0.5 ? mix(dayTop, setTop, nightT*2.0) : mix(setTop, nightTop, (nightT-0.5)*2.0);
          vec3 bot = nightT < 0.5 ? mix(dayBot, setBot, nightT*2.0) : mix(setBot, nightBot, (nightT-0.5)*2.0);
          vec3 col = mix(bot, top, pow(vUv.y, 0.7));
          // sun disc sliding down + moon rising
          vec2 sunPos = vec2(0.30, mix(0.78, 0.10, nightT));
          float sunD = distance(vUv * vec2(2.1, 1.0), sunPos * vec2(2.1, 1.0));
          col += vec3(1.0, 0.85, 0.45) * (smoothstep(0.16, 0.10, sunD) * 0.9 + smoothstep(0.55, 0.0, sunD) * 0.35) * max(0.0, 1.0 - nightT * 1.3);
          vec2 moonPos = vec2(0.72, mix(0.15, 0.80, nightT));
          float moonD = distance(vUv * vec2(2.1, 1.0), moonPos * vec2(2.1, 1.0));
          float moonAmt = smoothstep(0.55, 0.95, nightT);
          col += vec3(0.96, 0.94, 0.85) * smoothstep(0.11, 0.085, moonD) * moonAmt;
          col -= vec3(0.10, 0.10, 0.12) * smoothstep(0.09, 0.05, distance(vUv * vec2(2.1,1.0), (moonPos + vec2(0.035, 0.02)) * vec2(2.1,1.0))) * moonAmt;
          // soft day clouds drifting in the window sky
          float cloud = 0.0;
          for (int i = 0; i < 5; i++) {
            vec2 cp = vec2(0.12 + 0.19 * float(i), 0.62 + 0.09 * hash(vec2(float(i), 4.0)));
            cloud += smoothstep(0.16, 0.05, distance(vUv * vec2(2.1, 1.0), cp * vec2(2.1, 1.0)));
          }
          col = mix(col, vec3(1.0), clamp(cloud, 0.0, 0.85) * max(0.0, 1.0 - nightT * 1.4));
          // stars
          vec2 cell = floor(vUv * vec2(90.0, 44.0));
          float star = step(0.992, hash(cell)) * moonAmt;
          col += vec3(star) * (0.5 + 0.5 * hash(cell + 7.0));
          // distant rooftops silhouette
          float roof = 0.10 + 0.07 * step(0.5, fract(vUv.x * 5.0)) + 0.05 * hash(vec2(floor(vUv.x * 9.0), 3.0));
          if (vUv.y < roof) col = mix(col, vec3(0.10, 0.13, 0.30), 0.35 + nightT * 0.6);
          gl_FragColor = vec4(col, 1.0);
        }`,
    }),
  );
  skyPlane.position.set(-2, 16.5, -BOUNDS - 2.6);
  group.add(skyPlane);
  // Window hole illusion: frame boxes proud of the wall + glass sheen.
  // (Wall itself stays solid behind; sky plane sits in a recessed frame
  // box so it reads as a real window from inside.)
  const WIN = { x0: -21, x1: 17, y0: 9.5, y1: 24.5 };
  // Frame border (sky plane shows through the middle)
  addBox((WIN.x0 + WIN.x1) / 2, WIN.y1 + 0.55, -BOUNDS + 0.3, WIN.x1 - WIN.x0 + 2.2, 1.1, 0.6, matWhite, { cast: false });
  addBox((WIN.x0 + WIN.x1) / 2, WIN.y0 - 0.55, -BOUNDS + 0.3, WIN.x1 - WIN.x0 + 2.2, 1.1, 0.6, matWhite, { cast: false });
  addBox(WIN.x0 - 0.55, (WIN.y0 + WIN.y1) / 2, -BOUNDS + 0.3, 1.1, WIN.y1 - WIN.y0 + 2.2, 0.6, matWhite, { cast: false });
  addBox(WIN.x1 + 0.55, (WIN.y0 + WIN.y1) / 2, -BOUNDS + 0.3, 1.1, WIN.y1 - WIN.y0 + 2.2, 0.6, matWhite, { cast: false });
  const glass = new THREE.Mesh(
    new THREE.PlaneGeometry(WIN.x1 - WIN.x0, WIN.y1 - WIN.y0),
    new THREE.MeshBasicMaterial({ color: 0xbfe6ff, transparent: true, opacity: 0.10, depthWrite: false }),
  );
  glass.position.set((WIN.x0 + WIN.x1) / 2, (WIN.y0 + WIN.y1) / 2, -BOUNDS + 0.42);
  group.add(glass);
  // Move sky plane in front of wall face, inside the frame.
  skyPlane.position.z = -BOUNDS + 0.12;
  skyPlane.scale.set((WIN.x1 - WIN.x0) / 46, (WIN.y1 - WIN.y0) / 22, 1);
  // Mullions
  for (const fx of [-0.25, 0.25]) {
    addBox((WIN.x0 + WIN.x1) / 2 + fx * (WIN.x1 - WIN.x0), (WIN.y0 + WIN.y1) / 2, -BOUNDS + 0.5, 0.55, WIN.y1 - WIN.y0, 0.3, matWhite, { cast: false });
  }
  addBox((WIN.x0 + WIN.x1) / 2, (WIN.y0 + WIN.y1) / 2, -BOUNDS + 0.5, WIN.x1 - WIN.x0, 0.55, 0.3, matWhite, { cast: false });
  // Sill: walkable ledge (high ground) + plant pot on it.
  addBox((WIN.x0 + WIN.x1) / 2, WIN.y0 - 0.35, -BOUNDS + 1.6, WIN.x1 - WIN.x0 + 2.4, 0.7, 3.4, matWhite, { collide: true, colY0: WIN.y0 - 0.7, colH: WIN.y0 });
  addPlat(WIN.x0 - 1, WIN.x1 + 1, -BOUNDS, -BOUNDS + 3.3, WIN.y0);
  addCyl(13.5, WIN.y0 + 1.1, -BOUNDS + 1.6, 1.5, 1.1, 2.2, matOrange, { collide: true, colY0: WIN.y0 });
  addSphere(13.5, WIN.y0 + 3.1, -BOUNDS + 1.6, 1.7, std(0x2fae4e, 0.95), { sy: 0.85 });
  addSphere(12.6, WIN.y0 + 2.6, -BOUNDS + 1.2, 1.1, std(0x3ecf5e, 0.95));
  addSphere(14.4, WIN.y0 + 2.7, -BOUNDS + 2.0, 1.0, std(0x27a047, 0.95));
  hideAt(-16, WIN.y0, -BOUNDS + 1.7);
  hideAt(8, WIN.y0, -BOUNDS + 1.7);
  // Curtains: wavy-look stacked rounded boxes either side + rod.
  addCyl((WIN.x0 + WIN.x1) / 2, WIN.y1 + 1.6, -BOUNDS + 1.7, 0.28, 0.28, WIN.x1 - WIN.x0 + 9, matWoodDark, { rotZ: Math.PI / 2, cast: false });
  const curtainMat = std(0xff8c42, 0.95);
  for (const side of [-1, 1]) {
    const cx = side < 0 ? WIN.x0 - 2.6 : WIN.x1 + 2.6;
    for (let i = 0; i < 5; i++) {
      addBox(cx + (i - 2) * 0.85, (WIN.y0 + WIN.y1) / 2 + 0.4, -BOUNDS + 1.7 + Math.abs(i - 2) * 0.22,
        1.15, WIN.y1 - WIN.y0 + 2.6, 0.8, curtainMat, { rounded: 0.38, cast: false });
    }
    addSphere(cx + side * 3.4, WIN.y1 + 1.6, -BOUNDS + 1.7, 0.62, matYellow, { cast: false });
  }
  // Book-stack steps up to the sill (west end).
  const stepCols = [0xe84855, 0x2b7de0, 0xffd23f];
  for (let i = 0; i < 3; i++) {
    const topY = 3.2 * (i + 1);
    addBox(-25.5 + i * 0.4, topY / 2, -BOUNDS + 3.4, 6.4 - i * 0.7, topY, 5.6, toyMat(i), { rounded: 0.18, collide: true, colY0: Math.max(0, topY - 1.4), colH: topY });
    addBox(-25.5 + i * 0.4, topY - 0.35, -BOUNDS + 3.4, 6.7 - i * 0.7, 0.7, 5.9, matCream, { rounded: 0.12 });
    addPlat(-28.7 + i * 0.4, -22.3 + i * 0.4, -BOUNDS + 0.6, -BOUNDS + 6.2, topY);
  }
  world.roofAccess.push({
    base: new THREE.Vector3(-25.5, 0, -BOUNDS + 9.5),
    top: new THREE.Vector3(-16, WIN.y0, -BOUNDS + 1.7),
    spot: new THREE.Vector3(-16, WIN.y0, -BOUNDS + 1.7),
  });

  // ---------- Posters, clock, bunting, door ----------
  function poster(x: number, y: number, z: number, ry: number, w: number, h: number, draw: (g: CanvasRenderingContext2D, w: number, h: number) => void) {
    const tex = canvasTex(256, 320, draw);
    const m = new THREE.Mesh(new THREE.PlaneGeometry(w, h), std(0xffffff, 0.9, tex));
    m.position.set(x, y, z);
    m.rotation.y = ry;
    m.rotation.z = (rng() - 0.5) * 0.03;
    group.add(m);
    const back = new THREE.Mesh(unitBox, matWhite);
    back.scale.set(w + 0.35, h + 0.35, 0.14);
    back.position.set(x - Math.sin(ry) * 0.1, y, z - Math.cos(ry) * 0.1);
    back.rotation.y = ry;
    group.add(back);
  }
  // Rocket poster (west wall)
  poster(-BOUNDS + 0.35, 17, -34, Math.PI / 2, 11, 14, (g, w, h) => {
    g.fillStyle = '#14245e'; g.fillRect(0, 0, w, h);
    for (let i = 0; i < 70; i++) { g.fillStyle = 'rgba(255,255,255,0.85)'; g.fillRect(rng() * w, rng() * h, 2.4, 2.4); }
    g.fillStyle = '#ffd23f'; g.beginPath(); g.arc(w * 0.78, h * 0.2, 30, 0, Math.PI * 2); g.fill();
    g.fillStyle = '#f2f4f8';
    g.beginPath(); g.ellipse(w / 2, h * 0.46, 34, 78, 0, 0, Math.PI * 2); g.fill();
    g.fillStyle = '#e84855';
    g.beginPath(); g.ellipse(w / 2, h * 0.30, 34, 34, 0, Math.PI, Math.PI * 2); g.fill();
    g.beginPath(); g.moveTo(w / 2 - 34, h * 0.58); g.lineTo(w / 2 - 72, h * 0.78); g.lineTo(w / 2 - 30, h * 0.72); g.fill();
    g.beginPath(); g.moveTo(w / 2 + 34, h * 0.58); g.lineTo(w / 2 + 72, h * 0.78); g.lineTo(w / 2 + 30, h * 0.72); g.fill();
    g.fillStyle = '#3fa9e0'; g.beginPath(); g.arc(w / 2, h * 0.44, 17, 0, Math.PI * 2); g.fill();
    g.strokeStyle = '#9aa7ba'; g.lineWidth = 6; g.stroke();
    g.fillStyle = '#ff8c42';
    g.beginPath(); g.moveTo(w / 2 - 20, h * 0.70); g.lineTo(w / 2, h * 0.94); g.lineTo(w / 2 + 20, h * 0.70); g.fill();
    g.fillStyle = '#ffffff'; g.font = '900 40px Trebuchet MS, sans-serif'; g.textAlign = 'center';
    g.fillText('TO THE', w / 2, h * 0.90); g.fillText('STARS!', w / 2, h * 0.985);
  });
  // Dinosaur poster (east wall)
  poster(BOUNDS - 0.35, 17.5, 38, -Math.PI / 2, 11, 14, (g, w, h) => {
    g.fillStyle = '#b8ecff'; g.fillRect(0, 0, w, h);
    g.fillStyle = '#ffd23f'; g.beginPath(); g.arc(w * 0.18, h * 0.16, 34, 0, Math.PI * 2); g.fill();
    g.fillStyle = '#3ecf5e'; g.fillRect(0, h * 0.78, w, h * 0.22);
    g.fillStyle = '#27a047';
    g.beginPath(); g.ellipse(w * 0.48, h * 0.58, 74, 52, 0, 0, Math.PI * 2); g.fill(); // body
    g.beginPath(); g.ellipse(w * 0.76, h * 0.40, 34, 27, -0.3, 0, Math.PI * 2); g.fill(); // head
    g.beginPath(); g.moveTo(w * 0.20, h * 0.52); g.lineTo(w * 0.02, h * 0.70); g.lineTo(w * 0.26, h * 0.68); g.fill(); // tail
    g.fillRect(w * 0.34, h * 0.66, 26, h * 0.16); g.fillRect(w * 0.56, h * 0.66, 26, h * 0.16); // legs
    g.fillStyle = '#ffd23f';
    for (let i = 0; i < 5; i++) {
      const x = w * (0.30 + i * 0.11), y = h * (0.40 - Math.sin(i * 0.9) * 0.035);
      g.beginPath(); g.moveTo(x, y); g.lineTo(x + 13, y - 30); g.lineTo(x + 26, y); g.fill();
    }
    g.fillStyle = '#14245e'; g.beginPath(); g.arc(w * 0.80, h * 0.37, 6, 0, Math.PI * 2); g.fill();
    g.fillStyle = '#14245e'; g.font = '900 44px Trebuchet MS, sans-serif'; g.textAlign = 'center';
    g.fillText('DINO', w / 2, h * 0.95);
  });
  // Target poster (south wall, above range fort)
  poster(0, 17, BOUNDS - 0.35, Math.PI, 13, 13, (g, w, h) => {
    g.fillStyle = '#fdf6e0'; g.fillRect(0, 0, w, h);
    const rings: [number, string][] = [[0.46, '#2b7de0'], [0.36, '#ffffff'], [0.26, '#e84855'], [0.16, '#ffffff'], [0.07, '#ffd23f']];
    for (const [r, c] of rings) {
      g.fillStyle = c; g.beginPath(); g.arc(w / 2, h * 0.44, w * r, 0, Math.PI * 2); g.fill();
    }
    g.strokeStyle = '#2e3444'; g.lineWidth = 5;
    g.beginPath(); g.moveTo(w / 2, h * 0.44 - w * 0.5); g.lineTo(w / 2, h * 0.44 + w * 0.5);
    g.moveTo(w / 2 - w * 0.5, h * 0.44); g.lineTo(w / 2 + w * 0.5, h * 0.44); g.stroke();
    g.fillStyle = '#14245e'; g.font = '900 42px Trebuchet MS, sans-serif'; g.textAlign = 'center';
    g.fillText('BULLSEYE!', w / 2, h * 0.94);
  });
  // ABC poster (west wall south)
  poster(-BOUNDS + 0.35, 16, 40, Math.PI / 2, 12, 10, (g, w, h) => {
    g.fillStyle = '#fff8e6'; g.fillRect(0, 0, w, h);
    const letters = 'ABCDEFGHIJKL';
    const cols = ['#e84855', '#ff8c42', '#ffd23f', '#3ecf5e', '#2b7de0', '#8a5cf6'];
    g.font = '900 62px Trebuchet MS, sans-serif'; g.textAlign = 'center';
    for (let i = 0; i < 12; i++) {
      g.fillStyle = cols[i % cols.length];
      g.fillText(letters[i], w * (0.18 + (i % 4) * 0.215), h * (0.30 + Math.floor(i / 4) * 0.30));
    }
  });
  // Wall clock (east wall) with moving hands.
  const clockGroup = new THREE.Group();
  clockGroup.position.set(BOUNDS - 0.7, 20, -38);
  clockGroup.rotation.y = -Math.PI / 2;
  group.add(clockGroup);
  const clockFace = new THREE.Mesh(new THREE.CylinderGeometry(4.4, 4.4, 0.7, 32), matWhite);
  clockFace.rotation.x = Math.PI / 2;
  clockGroup.add(clockFace);
  const clockRim = new THREE.Mesh(new THREE.TorusGeometry(4.4, 0.42, 10, 40), matRed);
  clockGroup.add(clockRim);
  for (let i = 0; i < 12; i++) {
    const a = (i / 12) * Math.PI * 2;
    const tick = new THREE.Mesh(unitBox, matDark);
    tick.scale.set(0.34, i % 3 === 0 ? 1.0 : 0.6, 0.16);
    tick.position.set(Math.sin(a) * 3.55, Math.cos(a) * 3.55, 0.42);
    tick.rotation.z = -a;
    clockGroup.add(tick);
  }
  const hourHand = new THREE.Mesh(unitBox, matDark);
  hourHand.scale.set(0.5, 2.3, 0.18); hourHand.geometry = hourHand.geometry.clone();
  hourHand.position.z = 0.5;
  const hourPivot = new THREE.Group(); hourPivot.add(hourHand);
  hourHand.position.y = 0.95;
  clockGroup.add(hourPivot);
  const minHand = new THREE.Mesh(unitBox, matDark);
  minHand.scale.set(0.36, 3.4, 0.18); minHand.position.set(0, 1.45, 0.58);
  const minPivot = new THREE.Group(); minPivot.add(minHand);
  clockGroup.add(minPivot);
  const secHand = new THREE.Mesh(unitBox, matRed);
  secHand.scale.set(0.16, 3.7, 0.14); secHand.position.set(0, 1.5, 0.66);
  const secPivot = new THREE.Group(); secPivot.add(secHand);
  clockGroup.add(secPivot);
  addSphere(0, 0, 0.7, 0.42, matRed, { parent: clockGroup, cast: false });
  // Bunting flags across the north-east ceiling corner.
  const buntA = new THREE.Vector3(18, 27.5, -BOUNDS + 1), buntB = new THREE.Vector3(BOUNDS - 1, 27.5, -30);
  for (let i = 0; i <= 14; i++) {
    const f = i / 14;
    const p = buntA.clone().lerp(buntB, f);
    p.y -= Math.sin(f * Math.PI) * 3.2;
    if (i < 14) {
      const q = buntA.clone().lerp(buntB, (i + 1) / 14);
      q.y -= Math.sin(((i + 1) / 14) * Math.PI) * 3.2;
      const mid = p.clone().add(q).multiplyScalar(0.5);
      const len = p.distanceTo(q);
      const seg = new THREE.Mesh(new THREE.CylinderGeometry(0.07, 0.07, len, 5), matWhite);
      seg.position.copy(mid);
      seg.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), q.clone().sub(p).normalize());
      group.add(seg);
    }
    if (i > 0 && i < 14) {
      const flag = new THREE.Mesh(new THREE.ConeGeometry(1.5, 2.6, 3), toyMat(i));
      flag.position.set(p.x, p.y - 1.35, p.z);
      flag.rotation.x = Math.PI;
      flag.rotation.y = Math.atan2(buntB.x - buntA.x, buntB.z - buntA.z);
      flag.scale.z = 0.18;
      group.add(flag);
    }
  }
  // Giant door (south wall, east) + knob + welcome mat.
  addBox(40, 11, BOUNDS - 0.45, 13, 22, 0.9, std(0x2b7de0, 0.75), { cast: false });
  addBox(40, 15.5, BOUNDS - 1.0, 9.4, 8.6, 0.35, std(0x3f97f0, 0.75), { cast: false });
  addBox(40, 5.2, BOUNDS - 1.0, 9.4, 7.6, 0.35, std(0x3f97f0, 0.75), { cast: false });
  addBox(40, 22.6, BOUNDS - 0.7, 14.6, 1.4, 1.1, matWhite, { cast: false });
  addSphere(34.9, 10.6, BOUNDS - 1.7, 1.05, matYellow, { cast: false });
  addCyl(34.9, 10.6, BOUNDS - 1.0, 0.42, 0.42, 1.4, matGrey, { rotX: Math.PI / 2, cast: false });
  const mat1 = new THREE.Mesh(new THREE.BoxGeometry(15, 0.16, 7), std(0x17b8a6, 0.98));
  mat1.position.set(40, 0.08, BOUNDS - 5.2);
  mat1.receiveShadow = true;
  group.add(mat1);
  hideAt(31.5, 0, BOUNDS - 3.2);

  // ---------- Ceiling fan + light dome + hanging mobile ----------
  const fanGroup = new THREE.Group();
  fanGroup.position.set(0, CEIL - 2.2, 2);
  group.add(fanGroup);
  addCyl(0, CEIL - 1.0, 2, 0.5, 0.5, 2.4, matGrey, { cast: false });
  const fanRotor = new THREE.Group();
  fanGroup.add(fanRotor);
  addCyl(0, 0, 0, 2.1, 2.4, 1.5, matWhite, { parent: fanRotor });
  for (let i = 0; i < 5; i++) {
    const a = (i / 5) * Math.PI * 2;
    const blade = addBox(Math.sin(a) * 7.6, 0.35, Math.cos(a) * 7.6, 3.6, 0.22, 11.5, matWoodLight,
      { parent: fanRotor, rotY: a, rounded: 0.1 });
    blade.rotation.x = 0.10;
  }
  const fanDomeMat = new THREE.MeshBasicMaterial({ color: 0xfff2cc, transparent: true, opacity: 0.95 });
  const fanDome = new THREE.Mesh(new THREE.SphereGeometry(2.5, 22, 14, 0, Math.PI * 2, Math.PI / 2, Math.PI / 2), fanDomeMat);
  fanDome.position.y = -0.6;
  fanGroup.add(fanDome);
  // Hanging mobile over the bed corner: stars + moon on strings.
  const mobile = new THREE.Group();
  mobile.position.set(-44, CEIL - 0.4, -42);
  group.add(mobile);
  addCyl(0, -2.2, 0, 0.09, 0.09, 4.4, matGrey, { parent: mobile, cast: false });
  const mobileSpin = new THREE.Group();
  mobileSpin.position.y = -4.4;
  mobile.add(mobileSpin);
  for (let i = 0; i < 6; i++) {
    const a = (i / 6) * Math.PI * 2;
    const px = Math.sin(a) * 4.6, pz = Math.cos(a) * 4.6;
    const drop = 2.2 + (i % 3) * 1.1;
    addCyl(px, -drop / 2, pz, 0.05, 0.05, drop, matGrey, { parent: mobileSpin, cast: false });
    if (i === 0) {
      const moonM = new THREE.Mesh(new THREE.TorusGeometry(1.25, 0.5, 10, 22, Math.PI * 1.45), matYellow);
      moonM.position.set(px, -drop - 1.1, pz);
      moonM.rotation.z = 0.7;
      mobileSpin.add(moonM);
    } else {
      const star = new THREE.Mesh(new THREE.OctahedronGeometry(1.05), toyMat(i));
      star.position.set(px, -drop - 1.0, pz);
      star.scale.y = 1.5;
      mobileSpin.add(star);
    }
  }

  // ================= FURNITURE =================
  // ---------- BED (NW): frame, mattress, pillows, blanket ramp ----------
  // Bed footprint x -56..-34, z -58..-28. Mattress top y=5.4 (platform).
  // Under-bed is a real hiding cave: legs + partial skirt, open east/south.
  const BED = { x0: -56, x1: -34, z0: -58, z1: -28, top: 5.4 };
  // Headboard + footboard
  addBox((BED.x0 + BED.x1) / 2, 7.2, BED.z0 + 0.7, BED.x1 - BED.x0 + 1.6, 14.4, 1.4, matWoodMid, { rounded: 0.5, collide: true });
  addBox((BED.x0 + BED.x1) / 2, 4.4, BED.z1 - 0.6, BED.x1 - BED.x0 + 1.6, 8.8, 1.2, matWoodMid, { rounded: 0.5, collide: true });
  for (const [px, pz] of [[BED.x0 + 0.8, BED.z0 + 0.8], [BED.x1 - 0.8, BED.z0 + 0.8], [BED.x0 + 0.8, BED.z1 - 0.8], [BED.x1 - 0.8, BED.z1 - 0.8]] as const) {
    addCyl(px, 2.2, pz, 0.85, 0.95, 4.4, matWoodDark, { collide: true });
    addSphere(px, pz === BED.z0 + 0.8 ? 15.1 : 9.5, pz, 1.15, matWoodDark);
  }
  // Frame rails (west rail solid, east rail only at ends so under-bed opens)
  addBox(BED.x0 + 0.5, 3.4, (BED.z0 + BED.z1) / 2, 1.0, 2.6, BED.z1 - BED.z0, matWoodMid, { collide: true });
  addBox(BED.x1 - 0.5, 3.4, BED.z0 + 4.5, 1.0, 2.6, 9, matWoodMid, { collide: true });
  addBox(BED.x1 - 0.5, 3.4, BED.z1 - 4.5, 1.0, 2.6, 9, matWoodMid, { collide: true });
  // Mattress + sheet + blanket (blanket covers south 2/3, drapes east)
  addBox((BED.x0 + BED.x1) / 2, BED.top - 1.1, (BED.z0 + BED.z1) / 2, BED.x1 - BED.x0, 2.2, BED.z1 - BED.z0,
    std(0xffffff, 0.95, sheetTex), { rounded: 0.7, collide: true, colY0: BED.top - 2.2, colH: BED.top });
  addPlat(BED.x0, BED.x1, BED.z0, BED.z1, BED.top);
  const blanketMat = std(0xffffff, 0.96, blanketTex);
  addBox((BED.x0 + BED.x1) / 2, BED.top + 0.42, -38.5, BED.x1 - BED.x0 + 0.7, 0.85, 21.5, blanketMat, { rounded: 0.4 });
  // Blanket drape ramp down the east side (the way up)
  const drape = addBox(-30.6, 2.75, -43, 8.6, 0.8, 11, blanketMat, { rounded: 0.35 });
  drape.rotation.z = Math.atan2(BED.top + 0.6, 7.6);
  addRamp(-34.2, -26.6, -48.5, -37.5, 'x', BED.top + 0.55, 0);
  // Pillows (cover on the bed) + plush bunny
  addBox(-50, BED.top + 1.5, -53.5, 10.5, 3.0, 7.5, matWhite, { rounded: 1.3, rotY: 0.06, collide: true, colY0: BED.top });
  addBox(-39.5, BED.top + 1.4, -53.8, 9.5, 2.8, 7.0, std(0xffd9e8, 0.95), { rounded: 1.25, rotY: -0.09, collide: true, colY0: BED.top });
  addBox(-44.5, BED.top + 1.1, -47.5, 6.4, 2.2, 5.2, matYellow, { rounded: 1.0, rotY: 0.4, collide: true, colY0: BED.top });
  {
    const bunny = new THREE.Group();
    bunny.position.set(-52.5, BED.top + 0.8, -46);
    bunny.rotation.y = 0.7;
    group.add(bunny);
    const bunMat = std(0xf2e4f4, 0.98);
    addSphere(0, 1.15, 0, 1.5, bunMat, { parent: bunny, sy: 1.1 });
    addSphere(0, 3.15, 0.25, 1.12, bunMat, { parent: bunny });
    for (const s of [-1, 1]) {
      addSphere(s * 0.52, 5.15, 0.1, 0.52, bunMat, { parent: bunny, sy: 2.6, sz: 0.55, rotZ: s * -0.16 });
      addSphere(s * 0.52, 5.0, 0.42, 0.3, matPink, { parent: bunny, sy: 2.2, sz: 0.3, rotZ: s * -0.16 });
      addSphere(s * 0.42, 3.35, 1.28, 0.17, matBlack, { parent: bunny, cast: false });
    }
    addSphere(0, 2.95, 1.32, 0.2, matPink, { parent: bunny, cast: false });
    addCol(-54.2, -50.8, -47.7, -44.3, BED.top + 3.4, BED.top);
  }
  hideAt(-45, BED.top + 0.85, -34);       // on blanket, foot end
  hideAt(-50, BED.top, -48.6);            // behind pillows
  hideAt(-37, BED.top + 0.85, -50);
  hideAt(-45, 0, -43);                    // under the bed
  hideAt(-52, 0, -35);                    // under bed, dark corner
  hideAt(-38, 0, -52);
  world.roofAccess.push({
    base: new THREE.Vector3(-24.5, 0, -43),
    top: new THREE.Vector3(-36, BED.top + 0.6, -43),
    spot: new THREE.Vector3(-45, BED.top + 0.85, -34),
  });

  // ---------- Nightstand + lamp (east of bed head) ----------
  addBox(-29.5, 3.2, -54.5, 7.5, 6.4, 7.5, matTeal, { rounded: 0.35, collide: true });
  addBox(-29.5, 4.6, -50.65, 6.2, 2.4, 0.35, std(0x14a08e, 0.8), { cast: false });
  addSphere(-29.5, 4.6, -50.3, 0.42, matYellow, { cast: false });
  addPlat(-33.2, -25.8, -58.2, -50.8, 6.4);
  // Alarm clock + book on nightstand
  addBox(-31.8, 7.5, -56.5, 3.4, 2.2, 1.4, matRed, { rounded: 0.5, rotY: 0.35, collide: true, colY0: 6.4 });
  addBox(-27.2, 6.85, -52.6, 4.4, 0.9, 3.2, matPurple, { rounded: 0.15, rotY: -0.3, collide: true, colY0: 6.4 });
  hideAt(-29.5, 6.4, -57.5);
  hideAt(-23.5, 0, -52);           // beside the nightstand
  // Lamp builder (base, stem, shade, bulb glow) — returns bulb position.
  const lampBulbs: { pos: THREE.Vector3; light: THREE.PointLight; glow: THREE.Sprite; shadeMat: THREE.MeshStandardMaterial }[] = [];
  const glowTex = (() => {
    const c = document.createElement('canvas'); c.width = c.height = 128;
    const g2 = c.getContext('2d')!;
    const grad = g2.createRadialGradient(64, 64, 2, 64, 64, 62);
    grad.addColorStop(0, 'rgba(255,240,200,1)');
    grad.addColorStop(0.35, 'rgba(255,205,110,0.5)');
    grad.addColorStop(1, 'rgba(255,180,80,0)');
    g2.fillStyle = grad; g2.fillRect(0, 0, 128, 128);
    return new THREE.CanvasTexture(c);
  })();
  function addLamp(x: number, baseY: number, z: number, shadeCol: number, hgt: number, lightDist: number) {
    addCyl(x, baseY + 0.35, z, 1.5, 1.8, 0.7, matDark, { collide: true, colY0: baseY, colH: baseY + 0.7 });
    addCyl(x, baseY + hgt / 2, z, 0.32, 0.32, hgt, matGrey, { cast: false });
    const shadeMat = std(shadeCol, 0.9);
    shadeMat.emissive = new THREE.Color(shadeCol);
    shadeMat.emissiveIntensity = 0;
    const shade = addCyl(x, baseY + hgt + 1.5, z, 1.9, 2.7, 3.4, shadeMat, { open: true, cast: false });
    shade.material = shadeMat;
    (shadeMat as any).side = THREE.DoubleSide;
    const bulbPos = new THREE.Vector3(x, baseY + hgt + 1.2, z);
    const bulb = new THREE.Mesh(new THREE.SphereGeometry(0.85, 14, 10),
      new THREE.MeshBasicMaterial({ color: 0xfff2cc, transparent: true, opacity: 0.35 }));
    bulb.position.copy(bulbPos);
    group.add(bulb);
    const light = new THREE.PointLight(0xffc37a, 0, lightDist, 1.7);
    light.position.copy(bulbPos);
    group.add(light);
    const glow = new THREE.Sprite(new THREE.SpriteMaterial({
      map: glowTex, transparent: true, opacity: 0, depthWrite: false, blending: THREE.AdditiveBlending,
    }));
    glow.position.copy(bulbPos);
    glow.scale.setScalar(13);
    highFx.add(glow);
    lampBulbs.push({ pos: bulbPos, light, glow, shadeMat });
    world.streetlights.push(bulbPos.clone());
    return bulbPos;
  }
  addLamp(-29.5, 6.4, -56.8, 0xffd23f, 4.6, 46); // nightstand lamp

  // ---------- BOOKSHELF (NE, north wall): 3 shelf platforms ----------
  // Unit x 26..56, z -60..-53, top y=21. Shelves y 6.5 / 12.5 / 18.5.
  const SHELF = { x0: 26, x1: 56, z0: -60, z1: -53, top: 21 };
  addBox(SHELF.x0 + 0.6, SHELF.top / 2, (SHELF.z0 + SHELF.z1) / 2, 1.2, SHELF.top, 7.4, matWhite, { collide: true });
  addBox(SHELF.x1 - 0.6, SHELF.top / 2, (SHELF.z0 + SHELF.z1) / 2, 1.2, SHELF.top, 7.4, matWhite, { collide: true });
  addBox((SHELF.x0 + SHELF.x1) / 2, SHELF.top / 2, SHELF.z0 + 0.45, SHELF.x1 - SHELF.x0, SHELF.top, 0.9, std(0xdceefb, 0.9), { collide: true });
  addBox((SHELF.x0 + SHELF.x1) / 2, SHELF.top + 0.55, (SHELF.z0 + SHELF.z1) / 2, SHELF.x1 - SHELF.x0 + 1.4, 1.1, 8.2, matWhite, { rounded: 0.3, collide: true, colY0: SHELF.top });
  const shelfYs = [0.9, 6.5, 12.5, 18.5]; // board tops (bottom shelf near floor)
  for (const sy of shelfYs) {
    addBox((SHELF.x0 + SHELF.x1) / 2, sy - 0.45, (SHELF.z0 + SHELF.z1) / 2, SHELF.x1 - SHELF.x0 - 1.2, 0.9, 7.0, matWhite,
      { collide: true, colY0: sy - 0.9, colH: sy });
    addPlat(SHELF.x0 + 1.2, SHELF.x1 - 1.2, SHELF.z0 + 0.9, SHELF.z1, sy);
  }
  // Giant books on each shelf (instanced, gaps = hide pockets + ramps).
  const bookGaps: Record<number, [number, number][]> = {
    0.9: [[30, 37], [46, 52]],       // floor->shelf1 ramp + hide pocket
    6.5: [[41, 49], [28, 33]],       // shelf1->2 ramp + pocket
    12.5: [[29, 37], [47, 53]],      // shelf2->3 ramp + pocket
    18.5: [[38, 46]],
  };
  for (const sy of shelfYs) {
    let bx = SHELF.x0 + 2.2;
    while (bx < SHELF.x1 - 3.4) {
      const bw = 1.5 + rng() * 1.5;
      const bh = 4.3 + rng() * 1.1;
      const inGap = (bookGaps[sy] || []).some(([a, b]) => bx + bw > a && bx < b);
      if (!inGap) {
        const lean = rng() < 0.12 ? (rng() - 0.5) * 0.16 : 0;
        inst('book', {
          x: bx + bw / 2, y: sy + bh / 2, z: -57.6 + (rng() - 0.5) * 0.7,
          sx: bw, sy: bh, sz: 4.4, ry: lean, rz: lean * 0.6,
          col: TOY_COLS[Math.floor(rng() * TOY_COLS.length)],
        });
        // pages edge
        inst('bookPage', {
          x: bx + bw / 2, y: sy + bh / 2, z: -55.32,
          sx: bw * 0.82, sy: bh * 0.9, sz: 0.24, ry: lean,
        });
        addCol(bx, bx + bw, -59.9, -55.3, sy + bh, sy);
      }
      bx += bw + 0.14 + (rng() < 0.1 ? 1.6 : 0);
    }
  }
  // Toy rocket + globe on top shelf, storage boxes on bottom shelf.
  addCyl(51.5, 18.5 + 2.6, -57.5, 1.15, 1.5, 5.2, matRed, { collide: true, colY0: 18.5 });
  addSphere(51.5, 18.5 + 5.9, -57.5, 1.15, matWhite, { sy: 1.35 });
  for (let i = 0; i < 3; i++) {
    const a = (i / 3) * Math.PI * 2;
    addBox(51.5 + Math.sin(a) * 1.7, 18.5 + 1.1, -57.5 + Math.cos(a) * 1.7, 0.35, 2.4, 1.5, matYellow, { rotY: a });
  }
  addSphere(31, 18.5 + 2.9, -57.3, 2.6, std(0x3fa9e0, 0.6), { collide: true, colY0: 18.5 });
  addSphere(30.2, 18.5 + 3.6, -55.6, 1.15, std(0x3ecf5e, 0.8), { sy: 0.7 });
  addSphere(32.1, 18.5 + 2.2, -55.8, 0.95, std(0x3ecf5e, 0.8), { sy: 0.7 });
  addCyl(31, 18.5 + 0.5, -57.3, 1.7, 2.0, 1.0, matWoodDark, { collide: true, colY0: 18.5 });
  for (const [bx2, col] of [[40, 0x17b8a6], [44.5, 0xff8c42]] as const) {
    addBox(bx2, 0.9 + 2.1, -57.3, 4.2, 4.2, 4.6, std(col, 0.85), { rounded: 0.3, collide: true, colY0: 0.9 });
    addBox(bx2, 0.9 + 4.45, -57.3, 4.5, 0.55, 4.9, matWhite, { rounded: 0.2 });
  }
  // Leaning-book ramps between levels (straight slopes bots can climb).
  function bookRamp(x0: number, x1: number, zTop: number, zBot: number, yTop: number, yBot: number, col: number) {
    const len = Math.hypot(zBot - zTop, yTop - yBot);
    const ramp = addBox((x0 + x1) / 2, (yTop + yBot) / 2 - 0.35, (zTop + zBot) / 2, x1 - x0, 0.7, len + 0.8, std(col, 0.8), { rounded: 0.16 });
    ramp.rotation.x = Math.atan2(yTop - yBot, zBot - zTop);
    addBox((x0 + x1) / 2, (yTop + yBot) / 2 - 0.05, (zTop + zBot) / 2, (x1 - x0) * 0.86, 0.24, len + 0.5, std(0xffffff, 0.95, pageTex), {})
      .rotation.x = Math.atan2(yTop - yBot, zBot - zTop);
    addRamp(x0, x1, Math.min(zTop, zBot), Math.max(zTop, zBot), 'z', yTop, yBot);
  }
  bookRamp(30.5, 36.5, -53.2, -44.5, 6.5, 0, 0xe84855);       // floor -> shelf 1
  bookRamp(42, 48, -58.6, -53.4, 12.5, 6.5, 0x2b7de0);        // shelf 1 -> 2
  bookRamp(30, 36, -58.6, -53.4, 18.5, 12.5, 0xffd23f);       // shelf 2 -> 3
  hideAt(49, 0.9, -56.5);          // bottom shelf pocket
  hideAt(57.5, 0, -48);            // beside the bookshelf
  hideAt(30.5, 6.5, -56.5);        // shelf 1 pocket
  hideAt(51, 6.5, -54.2);         // shelf 1 front edge
  hideAt(50, 12.5, -56.5);         // shelf 2 pocket
  hideAt(42, 18.5, -56.5);         // shelf 3 pocket
  world.roofAccess.push(
    { base: new THREE.Vector3(33.5, 0, -42), top: new THREE.Vector3(33.5, 6.5, -54.5), spot: new THREE.Vector3(30.5, 6.5, -56.5) },
    { base: new THREE.Vector3(33.5, 0, -42), top: new THREE.Vector3(45, 12.5, -57), spot: new THREE.Vector3(50, 12.5, -56.5) },
    { base: new THREE.Vector3(33.5, 0, -42), top: new THREE.Vector3(33, 18.5, -57), spot: new THREE.Vector3(42, 18.5, -56.5) },
  );

  // ---------- DESK + CHAIR (east wall) ----------
  // Desk x 44..58, z -30..-2, top y=8.8. Chair seat y=5 west of desk.
  const DESK = { x0: 44, x1: 58, z0: -30, z1: -2, top: 8.8 };
  addBox((DESK.x0 + DESK.x1) / 2, DESK.top - 0.55, (DESK.z0 + DESK.z1) / 2, DESK.x1 - DESK.x0 + 1.2, 1.1, DESK.z1 - DESK.z0 + 1.2,
    matWoodLight, { rounded: 0.3, collide: true, colY0: DESK.top - 1.1, colH: DESK.top });
  addPlat(DESK.x0 - 0.6, DESK.x1 + 0.6, DESK.z0 - 0.6, DESK.z1 + 0.6, DESK.top);
  // Drawer unit (south) + leg panel (north) — under-desk cave between.
  addBox(51, 3.85, -6.5, 12.5, 7.7, 8, matTeal, { rounded: 0.3, collide: true });
  for (let i = 0; i < 3; i++) {
    addBox(44.65, 2.0 + i * 2.45, -6.5, 0.35, 1.9, 6.6, std(0x14a08e, 0.8), { cast: false });
    addSphere(44.3, 2.0 + i * 2.45, -6.5, 0.4, matYellow, { cast: false });
  }
  addBox(51, 3.85, -28.8, 12.5, 7.7, 1.6, matWoodMid, { collide: true });
  hideAt(52, 0, -18);              // under the desk
  hideAt(55, 0, -24);
  // Monitor (screen glows at night), keyboard, mug, pencil cup, books.
  const monitorMat = new THREE.MeshBasicMaterial({ color: 0x2b4a8f });
  addBox(55.6, DESK.top + 4.6, -16, 1.1, 8.6, 14.5, matBlack, { rounded: 0.3, collide: true, colY0: DESK.top });
  const monitorScreen = new THREE.Mesh(new THREE.PlaneGeometry(13.4, 7.6), monitorMat);
  monitorScreen.position.set(54.95, DESK.top + 4.6, -16);
  monitorScreen.rotation.y = -Math.PI / 2;
  group.add(monitorScreen);
  addBox(55.6, DESK.top + 0.5, -16, 3.6, 1.0, 5.5, matBlack, { collide: true, colY0: DESK.top });
  addBox(49.5, DESK.top + 0.55, -16, 5.2, 1.1, 13, matWhite, { rounded: 0.35, collide: true, colY0: DESK.top });
  for (let r = 0; r < 4; r++) for (let c = 0; c < 9; c++) {
    inst('key', {
      x: 47.9 + r * 1.15, y: DESK.top + 1.25, z: -21.4 + c * 1.35,
      sx: 0.95, sy: 0.32, sz: 1.1, ry: 0,
      col: (r + c) % 7 === 0 ? TOY_COLS[(r + c) % TOY_COLS.length] : 0xe8eef6,
    });
  }
  addCyl(52.5, DESK.top + 1.5, -26.5, 1.35, 1.15, 3.0, matRed, { collide: true, colY0: DESK.top });
  addCyl(52.5, DESK.top + 2.9, -26.5, 1.2, 1.2, 0.25, std(0x6b4226, 0.5), { cast: false });
  addCyl(53.5, DESK.top + 1.7, -5.5, 1.5, 1.3, 3.4, matPurple, { collide: true, colY0: DESK.top });
  for (let i = 0; i < 5; i++) {
    const a = rng() * Math.PI * 2;
    addCyl(53.5 + Math.sin(a) * 0.7, DESK.top + 4.6, -5.5 + Math.cos(a) * 0.7, 0.3, 0.3, 5.6, toyMat(i),
      { rotX: (rng() - 0.5) * 0.35, rotZ: (rng() - 0.5) * 0.35, cast: false });
  }
  addBox(48.5, DESK.top + 0.8, -27.5, 6.5, 1.6, 4.6, matBlue, { rounded: 0.2, rotY: 0.15, collide: true, colY0: DESK.top });
  addBox(48.7, DESK.top + 2.3, -27.4, 5.6, 1.4, 4.0, matGreen, { rounded: 0.2, rotY: -0.1, collide: true, colY0: DESK.top + 1.6 });
  hideAt(45.8, DESK.top, -23);   // on desk behind keyboard
  hideAt(45.8, DESK.top, -8);
  addLamp(56, DESK.top, -27.5, 0x17b8a6, 5.2, 52); // desk lamp
  // Chair: seat platform y=5, backrest west, legs; storage box step.
  addBox(40.5, 4.55, -16, 7.5, 0.9, 8.5, matPurple, { rounded: 0.4, collide: true, colY0: 4.1, colH: 5.0 });
  addPlat(36.8, 44.2, -20.2, -11.8, 5.0);
  addBox(37.2, 8.6, -16, 1.1, 8.2, 8.5, matPurple, { rounded: 0.45, collide: true, colY0: 5.0 });
  for (const [lx, lz] of [[38, -19.5], [43, -19.5], [38, -12.5], [43, -12.5]] as const) {
    addCyl(lx, 2.05, lz, 0.55, 0.65, 4.1, matWoodDark, { collide: true });
  }
  addBox(33.5, 1.6, -16, 5.6, 3.2, 6.4, matOrange, { rounded: 0.3, collide: true });
  addBox(33.5, 3.45, -16, 5.9, 0.5, 6.7, matWhite, { rounded: 0.18 });
  addPlat(30.7, 36.3, -19.2, -12.8, 3.7);
  hideAt(40.5, 5.0, -19);
  hideAt(40.5, 0, -16);            // under the chair
  hideAt(33, 0, -9);
  world.roofAccess.push({
    base: new THREE.Vector3(28, 0, -16),
    top: new THREE.Vector3(47, DESK.top, -16),
    spot: new THREE.Vector3(45.8, DESK.top, -23),
  });

  // ---------- WARDROBE (east wall, south of desk) ----------
  addBox(54, 12, 14, 12, 24, 20, std(0x2b7de0, 0.8), { rounded: 0.4, collide: true });
  addBox(47.85, 12.5, 9.2, 0.4, 21, 8.6, std(0x3f97f0, 0.8), { cast: false });
  addBox(47.85, 12.5, 18.8, 0.4, 21, 8.6, std(0x3f97f0, 0.8), { cast: false });
  addSphere(47.5, 11, 12.6, 0.55, matYellow, { cast: false });
  addSphere(47.5, 11, 15.4, 0.55, matYellow, { cast: false });
  addBox(54, 24.5, 14, 12.8, 1.0, 20.8, matWhite, { rounded: 0.3 });
  hideAt(45.5, 0, 26.5);
  hideAt(45.5, 0, 2.5);

  // ---------- DRESSER (west wall) + plank ramp + rocket/globe ----------
  addBox(-54, 4.75, 14, 12, 9.5, 24, std(0xff8c42, 0.8), { rounded: 0.4, collide: true });
  addPlat(-60, -48, 2, 26, 9.5);
  for (let r = 0; r < 3; r++) for (let c = 0; c < 2; c++) {
    addBox(-47.85, 2.2 + r * 2.9, 8.2 + c * 11.6, 0.4, 2.3, 10.2, std(0xf07f2e, 0.8), { cast: false });
    addSphere(-47.45, 2.2 + r * 2.9, 8.2 + c * 11.6, 0.45, matWhite, { cast: false });
  }
  const plank = addBox(-44, 4.75, 14, 10.5, 0.7, 6.5, matWoodLight, { rounded: 0.2 });
  plank.rotation.z = -Math.atan2(9.5, 8.5);
  addRamp(-48.2, -39.8, 10.8, 17.2, 'x', 9.5, 0);
  for (let i = 0; i < 5; i++) {
    const f = i / 4;
    addBox(-47.4 + f * 7.6, 8.6 - f * 8.6 + 0.55, 14, 0.9, 0.35, 6.5, matRed, { cast: false });
  }
  // Toy rocket + globe + stacked books on dresser top
  addCyl(-55, 12.6, 6, 1.5, 1.9, 6.2, matWhite, { collide: true, colY0: 9.5 });
  addSphere(-55, 16.6, 6, 1.5, matRed, { sy: 1.4 });
  addSphere(-53.9, 13.8, 6, 0.75, matBlue, { cast: false });
  for (let i = 0; i < 3; i++) {
    const a = (i / 3) * Math.PI * 2 + 0.5;
    addBox(-55 + Math.sin(a) * 2.2, 10.9, 6 + Math.cos(a) * 2.2, 0.4, 3.0, 1.9, matRed, { rotY: a });
  }
  addSphere(-54, 13.4, 21, 3.1, std(0x3fa9e0, 0.6), { collide: true, colY0: 9.5 });
  addSphere(-52.8, 14.6, 19.2, 1.5, std(0x3ecf5e, 0.8), { sy: 0.65 });
  addSphere(-55.6, 12.2, 19.4, 1.2, std(0x3ecf5e, 0.8), { sy: 0.65 });
  addCyl(-54, 10.1, 21, 2.0, 2.4, 1.2, matWoodDark, { collide: true, colY0: 9.5 });
  addBox(-51, 10.3, 13.5, 5.4, 1.6, 4.0, matPurple, { rounded: 0.2, rotY: 0.2, collide: true, colY0: 9.5 });
  hideAt(-51, 9.5, 17.5);
  hideAt(-56, 9.5, 12);
  world.roofAccess.push({
    base: new THREE.Vector3(-37, 0, 14),
    top: new THREE.Vector3(-50, 9.5, 14),
    spot: new THREE.Vector3(-51, 9.5, 17.5),
  });

  // ---------- TOY CASTLE (SE) + blocks + toy car + bear ----------
  const castleMat = std(0xffffff, 0.9, castleTex);
  const roofMat = std(0x2b7de0, 0.75);
  function castleTower(x: number, z: number, r: number, h: number) {
    addCyl(x, h / 2, z, r, r * 1.06, h, castleMat, { collide: true, seg: 18 });
    addCyl(x, h + 0.5, z, r + 0.55, r + 0.55, 1.0, castleMat, { collide: true, colY0: h, seg: 18 });
    addPlat(x - r, x + r, z - r, z + r, h + 1.0);
    const cone = new THREE.Mesh(new THREE.ConeGeometry(r + 1.15, r * 1.9, 18), roofMat);
    cone.position.set(x, h + 1.0 + r * 0.95, z);
    cone.castShadow = true;
    group.add(cone);
    addCyl(x, h + 1.0 + r * 1.9 + 1.1, z, 0.14, 0.14, 2.6, matWoodDark, { cast: false });
    const flag = new THREE.Mesh(new THREE.ConeGeometry(1.15, 2.4, 3), matRed);
    flag.position.set(x + 1.05, h + 1.0 + r * 1.9 + 1.9, z);
    flag.rotation.z = -Math.PI / 2;
    flag.scale.z = 0.16;
    group.add(flag);
    // window slits
    addBox(x, h * 0.68, z - r - 0.06, 0.9, 1.9, 0.2, matDark, { cast: false });
    addBox(x, h * 0.42, z + r + 0.06, 0.9, 1.9, 0.2, matDark, { cast: false });
  }
  castleTower(38, 38, 4.6, 11);
  castleTower(54, 38, 4.6, 13);
  castleTower(54, 54, 5.2, 15);
  castleTower(38, 54, 4.2, 9.5);
  // Castle walls with battlements + gate gap on west wall
  function castleWall(x: number, z: number, w: number, d: number, h: number) {
    addBox(x, h / 2, z, w, h, d, castleMat, { collide: true });
    const n = Math.max(2, Math.floor(Math.max(w, d) / 2.6));
    for (let i = 0; i < n; i++) {
      const f = n === 1 ? 0.5 : i / (n - 1);
      const bx = w > d ? x - w / 2 + 1.2 + f * (w - 2.4) : x;
      const bz = w > d ? z : z - d / 2 + 1.2 + f * (d - 2.4);
      addBox(bx, h + 0.75, bz, w > d ? 1.7 : d + 0.5, 1.5, w > d ? d + 0.5 : 1.7, castleMat, {});
    }
    addPlat(x - w / 2, x + w / 2, z - d / 2, z + d / 2, h);
  }
  castleWall(46, 38, 12, 2.2, 7);          // north wall
  castleWall(54, 46, 2.2, 12, 7.5);        // east wall
  castleWall(46, 54, 12, 2.2, 6.5);        // south wall
  castleWall(38, 41.5, 2.2, 5, 7);         // west wall north of gate
  castleWall(38, 50.5, 2.2, 5, 7);         // west wall south of gate (gate z 44..48)
  // Gate arch + portcullis bars (visual, gap stays walkable)
  addBox(38, 8.6, 46, 2.6, 1.6, 6.4, castleMat, { collide: true, colY0: 7.8 });
  for (let i = 0; i < 4; i++) {
    addCyl(38, 8.6, 44.2 + i * 1.2, 0.16, 0.16, 2.6, matDark, { cast: false });
  }
  // Inside: keep block + ramp to north wall walk + treasure chest
  addBox(48, 2.6, 46, 7, 5.2, 7, castleMat, { rounded: 0.3, collide: true });
  addPlat(44.5, 51.5, 42.5, 49.5, 5.2);
  const castleRamp = addBox(42.5, 3.6, 42.5, 6.5, 0.7, 5.5, matWoodMid, { rounded: 0.18 });
  castleRamp.rotation.z = Math.atan2(7, 6);
  addRamp(39.5, 45.5, 40, 45, 'x', 0, 7);
  addBox(48, 5.2 + 1.1, 46, 4.6, 2.2, 3.2, matWoodDark, { rounded: 0.35, collide: true, colY0: 5.2 });
  addBox(48, 5.2 + 2.5, 46, 4.8, 0.8, 3.4, matYellow, { rounded: 0.3 });
  hideAt(48, 0, 51.5);             // inside castle, behind keep
  hideAt(43.5, 0, 50.5);
  hideAt(46, 7, 38);               // north wall walk
  world.roofAccess.push({
    base: new THREE.Vector3(35, 0, 46),
    top: new THREE.Vector3(46, 7, 42.5),
    spot: new THREE.Vector3(46, 7, 38),
  });
  // Giant toy car (procedural, chunky) west of castle
  {
    const car = new THREE.Group();
    car.position.set(24, 0, 44);
    car.rotation.y = 0.5;
    group.add(car);
    addBox(0, 2.3, 0, 6.4, 2.6, 13.5, matRed, { parent: car, rounded: 0.9 });
    addBox(0, 4.6, -0.8, 5.6, 2.6, 6.8, std(0xbfe6ff, 0.25), { parent: car, rounded: 0.9 });
    addBox(0, 5.15, -0.8, 5.9, 0.7, 7.2, matRed, { parent: car, rounded: 0.3 });
    for (const [wx, wz] of [[-3.1, 4.4], [3.1, 4.4], [-3.1, -4.4], [3.1, -4.4]] as const) {
      addCyl(wx, 1.75, wz, 1.75, 1.75, 1.3, matBlack, { parent: car, rotZ: Math.PI / 2 });
      addCyl(wx * 1.04, 1.75, wz, 0.85, 0.85, 1.4, matYellow, { parent: car, rotZ: Math.PI / 2, cast: false });
    }
    addSphere(-2.1, 2.7, 6.85, 0.62, std(0xfff2b0, 0.3), { parent: car, cast: false });
    addSphere(2.1, 2.7, 6.85, 0.62, std(0xfff2b0, 0.3), { parent: car, cast: false });
    addCol(19.5, 28.5, 37.5, 50.5, 5.6);
    addPlat(20.8, 27.2, 39.5, 48.5, 5.5);
    hideAt(17.5, 0, 44);
  }
  // Stuffed bear sitting east-center (giant cover)
  {
    const bear = new THREE.Group();
    bear.position.set(42, 0, 24);
    bear.rotation.y = -0.55;
    group.add(bear);
    const bearMat = std(0xffffff, 0.98, furTex);
    const bellyMat = std(0xe8c9a0, 0.98);
    addSphere(0, 4.6, 0, 4.6, bearMat, { parent: bear, sy: 1.12 });
    addSphere(0, 4.1, 3.1, 3.1, bellyMat, { parent: bear, sy: 1.15, sz: 0.62 });
    addSphere(0, 10.6, 0.4, 3.5, bearMat, { parent: bear });
    for (const s of [-1, 1]) {
      addSphere(s * 2.7, 13.6, 0.2, 1.35, bearMat, { parent: bear });
      addSphere(s * 2.7, 13.6, 1.05, 0.8, bellyMat, { parent: bear, cast: false });
      addSphere(s * 5.3, 6.4, 1.6, 2.0, bearMat, { parent: bear, sy: 1.5, rotZ: s * 0.5 });
      addSphere(s * 3.6, 1.9, 4.6, 2.3, bearMat, { parent: bear, sy: 0.75, sz: 1.35 });
      addSphere(s * 1.35, 11.4, 3.55, 0.42, matBlack, { parent: bear, cast: false });
    }
    addSphere(0, 9.7, 3.5, 1.7, bellyMat, { parent: bear, sy: 0.78, sz: 0.8 });
    addSphere(0, 10.25, 4.85, 0.55, matBlack, { parent: bear, cast: false });
    addCol(37.5, 46.5, 19.5, 28.5, 11);
    hideAt(42, 0, 31.5);
    hideAt(35.5, 0, 24);
  }
  // Floor lamp near bear/desk gap (night light pool)
  addCyl(34, 0.5, 8, 2.2, 2.6, 1.0, matDark, { collide: true });
  addCyl(34, 7.5, 8, 0.4, 0.4, 14, matGrey, { cast: false });
  addLamp(34, 13.2, 8, 0xff8fd8, 1.2, 58);

  // ---------- TV corner (SW) ----------
  addBox(-46, 2.6, 48, 20, 5.2, 6.5, matWoodMid, { rounded: 0.3, collide: true });
  addPlat(-56, -36, 44.8, 51.2, 5.2);
  for (const dx of [-51, -41]) {
    addBox(dx, 2.6, 44.65, 8.6, 3.9, 0.35, matWoodDark, { cast: false });
    addSphere(dx, 2.6, 44.3, 0.42, matYellow, { cast: false });
  }
  const tvMat = new THREE.MeshBasicMaterial({ color: 0x35507a });
  addBox(-46, 11.6, 49.5, 19, 11.5, 1.3, matBlack, { rounded: 0.35, collide: true, colY0: 5.2 });
  const tvScreen = new THREE.Mesh(new THREE.PlaneGeometry(17.6, 10.1), tvMat);
  tvScreen.position.set(-46, 11.6, 48.8);
  tvScreen.rotation.y = Math.PI;
  group.add(tvScreen);
  addBox(-46, 5.7, 49.5, 7, 1.0, 3.4, matBlack, { collide: true, colY0: 5.2 });
  const tvLight = new THREE.PointLight(0x7ab8ff, 0, 44, 1.8);
  tvLight.position.set(-46, 11, 43);
  group.add(tvLight);
  world.streetlights.push(new THREE.Vector3(-46, 11, 46));
  // Game controller on the floor (cover) + console box
  addBox(-40, 1.15, 38, 8.5, 2.3, 5.6, matPurple, { rounded: 1.0, rotY: 0.4, collide: true });
  addCyl(-42.2, 2.7, 37.2, 0.85, 1.0, 1.1, matDark, { cast: false });
  addCyl(-39.6, 2.7, 39.6, 0.85, 1.0, 1.1, matDark, { cast: false });
  for (let i = 0; i < 4; i++) {
    addSphere(-37.6 + (i % 2) * 1.3, 2.55, 37.4 + Math.floor(i / 2) * 1.3, 0.42, toyMat(i), { cast: false });
  }
  addBox(-53, 1.9, 38.5, 6.5, 3.8, 9, matWhite, { rounded: 0.5, rotY: -0.12, collide: true });
  addBox(-53, 3.95, 38.5, 5.6, 0.4, 8.2, matTeal, { rotY: -0.12, cast: false });
  hideAt(-46, 0, 41.5);
  hideAt(-46, 0, 55.5);            // behind the TV stand
  hideAt(-33, 0, 46);

  // ---------- Backpack, shoes, laundry basket (west / south) ----------
  {
    const pack = new THREE.Group();
    pack.position.set(-46, 0, -10);
    pack.rotation.y = 0.9;
    group.add(pack);
    addBox(0, 5.2, 0, 8.5, 10.4, 5.6, matTeal, { parent: pack, rounded: 2.2 });
    addBox(0, 4.0, 3.6, 6.2, 6.4, 2.2, matYellow, { parent: pack, rounded: 1.0 });
    addBox(0, 9.3, 2.2, 7.6, 2.2, 3.4, std(0x14a08e, 0.85), { parent: pack, rounded: 0.9 });
    for (const s of [-1, 1]) {
      const strap = new THREE.Mesh(new THREE.TorusGeometry(2.6, 0.55, 8, 18, Math.PI), matOrange);
      strap.position.set(s * 2.4, 10.6, -1.2);
      strap.castShadow = true;
      pack.add(strap);
    }
    addCol(-50.5, -41.5, -14.5, -5.5, 10.4);
    hideAt(-46, 0, -2.5);
  hideAt(-52.5, 0, -10);           // behind the backpack
    hideAt(-38.5, 0, -10);
  }
  function shoe(x: number, z: number, ry: number, col: number) {
    const s = new THREE.Group();
    s.position.set(x, 0, z);
    s.rotation.y = ry;
    group.add(s);
    addBox(0, 0.85, 0, 4.6, 1.7, 11.5, matWhite, { parent: s, rounded: 0.7 });
    addBox(0, 2.6, -1.2, 4.3, 2.4, 8.6, std(col, 0.8), { parent: s, rounded: 1.0 });
    addSphere(0, 2.5, 3.6, 2.25, std(col, 0.8), { parent: s, sy: 0.85, sz: 1.25 });
    addBox(0, 4.3, -3.4, 3.9, 2.6, 3.4, std(col, 0.8), { parent: s, rounded: 0.9 });
    for (let i = 0; i < 4; i++) {
      addBox(0, 3.95 - i * 0.28, 1.9 - i * 1.35, 3.1, 0.42, 0.85, matWhite, { parent: s, rounded: 0.18, cast: false });
    }
    const rot = Math.abs(Math.sin(ry)) > 0.5;
    world.colliders.push({
      minX: x - (rot ? 5.8 : 2.4), maxX: x + (rot ? 5.8 : 2.4),
      minZ: z - (rot ? 2.4 : 5.8), maxZ: z + (rot ? 2.4 : 5.8), h: 4.2,
    });
  }
  shoe(28, 52, 0.35, 0xe84855);
  shoe(33.5, 50.5, -0.5, 0xe84855);
  hideAt(30.5, 0, 45.5);
  {
    // Laundry basket: open cylinder + clothes mound
    const basket = addCyl(-52, 4.2, 36, 6.4, 5.2, 8.4, std(0xff8fd8, 0.85), { open: true, seg: 22 });
    (basket.material as THREE.MeshStandardMaterial).side = THREE.DoubleSide;
    addCyl(-52, 0.35, 36, 5.3, 5.3, 0.7, std(0xe86fc0, 0.85), {});
    const rim = new THREE.Mesh(new THREE.TorusGeometry(6.4, 0.55, 10, 30), std(0xe86fc0, 0.85));
    rim.position.set(-52, 8.4, 36);
    rim.rotation.x = Math.PI / 2;
    rim.castShadow = true;
    group.add(rim);
    addSphere(-53.5, 8.6, 35, 3.4, matBlue, { sy: 0.62 });
    addSphere(-50.2, 8.9, 37.5, 3.0, matYellow, { sy: 0.6 });
    addSphere(-52, 9.4, 33.8, 2.7, matWhite, { sy: 0.58 });
    addCol(-58.2, -45.8, 29.8, 42.2, 8.6);
    hideAt(-43.5, 0, 36);
  hideAt(-44, 0, 30);
  }
  // Storage boxes stack (west-center steps + cover)
  addBox(-52, 2.6, -22, 11, 5.2, 11, matBlue, { rounded: 0.4, collide: true });
  addBox(-52, 5.5, -22, 11.5, 0.6, 11.5, matWhite, { rounded: 0.2 });
  addBox(-51, 8.2, -21, 8.6, 5.2, 8.6, matGreen, { rounded: 0.4, rotY: 0.16, collide: true, colY0: 5.2 });
  addBox(-51, 11.1, -21, 9.1, 0.6, 9.1, matWhite, { rounded: 0.2, rotY: 0.16 });
  hideAt(-43, 0, -22);

  // ---------- Center rug props: blocks, book fort, crayons, dice ----------
  function toyBlock(x: number, y: number, z: number, s: number, ry: number, col: number, letter?: string) {
    const tex = letter ? canvasTex(128, 128, (g, w, h) => {
      g.fillStyle = '#ffffff'; g.fillRect(0, 0, w, h);
      g.strokeStyle = '#2e3444'; g.lineWidth = 7; g.strokeRect(9, 9, w - 18, h - 18);
      g.fillStyle = '#2e3444'; g.font = '900 74px Trebuchet MS, sans-serif';
      g.textAlign = 'center'; g.textBaseline = 'middle';
      g.fillText(letter, w / 2, h / 2 + 4);
    }) : undefined;
    const m = addBox(x, y + s / 2, z, s, s, s, tex ? std(col, 0.7, tex) : std(col, 0.7),
      { rounded: Math.min(0.35, s * 0.09), rotY: ry, collide: true, colY0: y });
    return m;
  }
  // Block stacks / towers on the rug (cover + mini high ground)
  toyBlock(-16, 0, 14, 4.6, 0.2, 0xe84855, 'A');
  toyBlock(-11.2, 0, 15.5, 4.6, -0.15, 0xffd23f, 'B');
  toyBlock(-13.6, 4.6, 14.7, 4.2, 0.5, 0x2b7de0, 'C');
  addPlat(-15.8, -11.4, 12.5, 16.9, 8.8);
  hideAt(-19.5, 0, 18);
  toyBlock(14, 0, -14, 5.2, -0.3, 0x3ecf5e, 'D');
  toyBlock(19.6, 0, -12.4, 4.4, 0.25, 0xff8c42, 'E');
  toyBlock(16.8, 5.2, -13.2, 3.8, 0.1, 0x8a5cf6, 'F');
  addPlat(14.9, 18.7, -15.1, -11.3, 9.0);
  toyBlock(-4, 0, 26, 4.4, 0.7, 0x17b8a6, 'G');
  toyBlock(8.5, 0, 20, 4.0, -0.4, 0xff8fd8, 'H');
  toyBlock(-22, 0, -6, 4.8, 0.12, 0xffd23f, 'I');
  toyBlock(24, 0, 6, 4.6, 0.55, 0xe84855, 'J');
  hideAt(-22, 0, -11.5);
  hideAt(24, 0, 11.5);
  // Open-book fort (two leaning covers + spine) center-north of rug
  {
    const fort = new THREE.Group();
    fort.position.set(0, 0, -12);
    fort.rotation.y = 0.35;
    group.add(fort);
    const coverMat = std(0x2b7de0, 0.8);
    const left = addBox(-4.4, 4.4, 0, 9.5, 0.8, 13, coverMat, { parent: fort, rounded: 0.25 });
    left.rotation.z = 0.72;
    const right = addBox(4.4, 4.4, 0, 9.5, 0.8, 13, coverMat, { parent: fort, rounded: 0.25 });
    right.rotation.z = -0.72;
    const pageL = addBox(-4.15, 4.75, 0, 8.6, 0.35, 12.2, std(0xffffff, 0.95, pageTex), { parent: fort });
    pageL.rotation.z = 0.72;
    const pageR = addBox(4.15, 4.75, 0, 8.6, 0.35, 12.2, std(0xffffff, 0.95, pageTex), { parent: fort });
    pageR.rotation.z = -0.72;
    addCol(-8.6, -2.2, -19.5, -4.5, 8.6);
    addCol(2.2, 8.6, -19.5, -4.5, 8.6);
    hideAt(0, 0, -12);   // inside the fort
    hideAt(0, 0, -20.5);
  }
  // Giant crayons + pencils lying on the floor (long low cover)
  function crayon(x: number, z: number, ry: number, col: number, pencil = false) {
    const g2 = new THREE.Group();
    g2.position.set(x, 1.05, z);
    g2.rotation.y = ry;
    group.add(g2);
    addCyl(0, 0, 0, 1.05, 1.05, 11, std(col, 0.65), { parent: g2, rotX: Math.PI / 2 });
    if (pencil) {
      addCyl(0, 0, 6.8, 0.12, 1.05, 2.6, matWoodLight, { parent: g2, rotX: Math.PI / 2 });
      addCyl(0, 0, 8.3, 0.02, 0.3, 1.1, matDark, { parent: g2, rotX: Math.PI / 2, cast: false });
      addCyl(0, 0, -5.9, 1.08, 1.08, 0.9, matPink, { parent: g2, rotX: Math.PI / 2 });
    } else {
      addCyl(0, 0, 6.3, 0.25, 1.05, 1.9, std(col, 0.65), { parent: g2, rotX: Math.PI / 2 });
      addCyl(0, 0, 3.4, 1.12, 1.12, 1.5, matWhite, { parent: g2, rotX: Math.PI / 2, cast: false });
      addCyl(0, 0, -3.4, 1.12, 1.12, 1.5, matWhite, { parent: g2, rotX: Math.PI / 2, cast: false });
    }
    const rot = Math.abs(Math.sin(ry)) > 0.5;
    world.colliders.push({
      minX: x - (rot ? 6.4 : 1.15), maxX: x + (rot ? 6.4 : 1.15),
      minZ: z - (rot ? 1.15 : 6.4), maxZ: z + (rot ? 1.15 : 6.4), h: 2.1,
    });
  }
  crayon(-12, 2, 0.25, 0xe84855);
  crayon(11, 12, 1.35, 0x2b7de0);
  crayon(-18, 30, 1.1, 0xffd23f, true);
  crayon(20, 28, 0.15, 0x3ecf5e);
  crayon(-28, -16, 1.5, 0x8a5cf6);
  crayon(30, -22, 0.85, 0xff8c42, true);
  hideAt(-12, 0, 5.2);
  hideAt(14.2, 0, 12);
  // Dice pair
  function die(x: number, z: number, ry: number, pips: number) {
    const tex = canvasTex(128, 128, (g, w, h) => {
      g.fillStyle = '#ffffff'; g.fillRect(0, 0, w, h);
      g.fillStyle = '#2e3444';
      const spots: Record<number, [number, number][]> = {
        1: [[0.5, 0.5]], 2: [[0.28, 0.28], [0.72, 0.72]],
        3: [[0.25, 0.25], [0.5, 0.5], [0.75, 0.75]],
        4: [[0.28, 0.28], [0.72, 0.28], [0.28, 0.72], [0.72, 0.72]],
        5: [[0.25, 0.25], [0.75, 0.25], [0.5, 0.5], [0.25, 0.75], [0.75, 0.75]],
        6: [[0.28, 0.22], [0.72, 0.22], [0.28, 0.5], [0.72, 0.5], [0.28, 0.78], [0.72, 0.78]],
      };
      for (const [fx, fy] of spots[pips]) { g.beginPath(); g.arc(fx * w, fy * h, 13, 0, Math.PI * 2); g.fill(); }
    });
    addBox(x, 2.3, z, 4.6, 4.6, 4.6, std(0xffffff, 0.6, tex), { rounded: 0.65, rotY: ry, collide: true });
    addPlat(x - 2.3, x + 2.3, z - 2.3, z + 2.3, 4.6);
  }
  die(-7.5, 34, 0.4, 5);
  die(-2.2, 36.5, -0.25, 3);
  // Toy train: engine + 2 cars on a curve of track (south-west rug edge)
  {
    const train = new THREE.Group();
    train.position.set(-24, 0, 34);
    train.rotation.y = 0.85;
    group.add(train);
    addBox(0, 1.9, 0, 4.6, 2.2, 9, matGreen, { parent: train, rounded: 0.5 });
    addBox(0, 4.1, -2.6, 4.2, 2.6, 3.6, matRed, { parent: train, rounded: 0.5 });
    addCyl(0, 4.4, 2.9, 0.85, 1.05, 2.6, matDark, { parent: train });
    addSphere(0, 3.4, 4.6, 0.62, std(0xfff2b0, 0.3), { parent: train, cast: false });
    for (const wz of [3.2, 0.6, -3.0]) for (const s of [-1, 1]) {
      addCyl(s * 2.35, 1.15, wz, 1.15, 1.15, 0.7, matBlack, { parent: train, rotZ: Math.PI / 2 });
    }
    addBox(0, 1.8, -9.6, 4.4, 2.0, 7.6, matBlue, { parent: train, rounded: 0.5 });
    addBox(0, 3.6, -9.6, 3.6, 1.8, 6.4, matYellow, { parent: train, rounded: 0.4 });
    addBox(0, 1.8, -18.4, 4.4, 2.0, 7.6, matOrange, { parent: train, rounded: 0.5 });
    addSphere(0, 3.9, -18.4, 2.0, matPurple, { parent: train, sy: 0.8 });
    addCol(-28.5, -19.5, 22, 40, 4.6);
    hideAt(-17, 0, 34);
  }
  // Rubber duck + ball
  {
    const duck = new THREE.Group();
    duck.position.set(14, 0, 38);
    duck.rotation.y = -0.7;
    group.add(duck);
    addSphere(0, 2.2, 0, 3.0, matYellow, { parent: duck, sy: 0.82, sz: 1.2 });
    addSphere(0, 4.9, 2.2, 2.05, matYellow, { parent: duck });
    addSphere(0, 4.55, 4.35, 1.05, matOrange, { parent: duck, sy: 0.55, sz: 1.15 });
    for (const s of [-1, 1]) addSphere(s * 1.05, 5.45, 3.7, 0.34, matBlack, { parent: duck, cast: false });
    addSphere(0, 3.6, -3.3, 1.5, matYellow, { parent: duck, sy: 0.8, rotX: -0.6 });
    addCol(10.8, 17.2, 34.8, 41.2, 5.2);
    hideAt(14, 0, 44.5);
  }
  addSphere(-32, 3.4, 28, 3.4, matRed, { collide: true });
  addSphere(-32, 3.4, 28, 3.44, matWhite, { sy: 0.32, cast: false });


  // ---------- Room detail pass: string lights, LED strips, more toys ----------
  // Wall trim: chair-rail stripe + crown molding so walls read as a
  // real room, not flat planes.
  for (const sd of [-1, 1]) {
    addBox(0, 9.2, sd * (BOUNDS - 0.18), BOUNDS * 2, 0.55, 0.36, matWhite, { cast: false });
    addBox(sd * (BOUNDS - 0.18), 9.2, 0, 0.36, 0.55, BOUNDS * 2, matWhite, { cast: false });
    addBox(0, CEIL - 1.1, sd * (BOUNDS - 0.3), BOUNDS * 2, 1.5, 0.6, matWhite, { cast: false });
    addBox(sd * (BOUNDS - 0.3), CEIL - 1.1, 0, 0.6, 1.5, BOUNDS * 2, matWhite, { cast: false });
  }
  // String lights sagging along the north + west walls: tiny colored
  // bulbs that glow at night (instanced, one draw call).
  const stringMat = new THREE.MeshBasicMaterial({ transparent: true, opacity: 0.35 });
  {
    const runs: [THREE.Vector3, THREE.Vector3][] = [
      [new THREE.Vector3(-56, 25.5, -BOUNDS + 1.2), new THREE.Vector3(56, 25.5, -BOUNDS + 1.2)],
      [new THREE.Vector3(-BOUNDS + 1.2, 25.5, -56), new THREE.Vector3(-BOUNDS + 1.2, 25.5, 40)],
      [new THREE.Vector3(BOUNDS - 1.2, 25.5, -56), new THREE.Vector3(BOUNDS - 1.2, 25.5, 30)],
    ];
    for (const [a, b] of runs) {
      const segs = 9;
      for (let sg = 0; sg < segs; sg++) {
        for (let i = 0; i <= 6; i++) {
          const f = (sg + i / 6) / segs;
          const p = a.clone().lerp(b, f);
          p.y -= Math.sin((i / 6) * Math.PI) * 1.7;
          inst('stringBulb', {
            x: p.x, y: p.y - 0.45, z: p.z, sx: 0.42, sy: 0.55, sz: 0.42, ry: 0,
            col: TOY_COLS[(sg * 7 + i) % TOY_COLS.length],
          });
        }
      }
    }
    buildInstanced('stringBulb', stringMat, highFx, new THREE.SphereGeometry(0.62, 10, 8));
  }
  // LED strips: desk underside, headboard, wardrobe top — emissive
  // bars that wash the wall at night.
  const ledMats: THREE.MeshBasicMaterial[] = [];
  function ledStrip(x: number, y: number, z: number, w: number, d: number, col: number) {
    const m = new THREE.MeshBasicMaterial({ color: col, transparent: true, opacity: 0.25 });
    ledMats.push(m);
    const bar = new THREE.Mesh(unitBox, m);
    bar.scale.set(w, 0.22, d);
    bar.position.set(x, y, z);
    highFx.add(bar);
  }
  ledStrip(44.6, 7.45, -16, 0.3, 25, 0x8a5cf6);       // under desk edge
  ledStrip(-45, 14.65, -57.2, 21, 0.3, 0xff8fd8);     // headboard top
  ledStrip(47.9, 24.2, 14, 0.3, 20, 0x22d3ee);        // wardrobe front top
  ledStrip(-47.9, 9.85, 14, 0.3, 23, 0xffd23f);       // dresser front top

  // Beanbag chair (west-center): squashed sphere + seat dent + seam.
  {
    const bean = new THREE.Group(); bean.position.set(-40, 0, -14); bean.rotation.y = 0.6; group.add(bean);
    addSphere(0, 2.6, 0, 5.2, std(0x8a5cf6, 0.95), { parent: bean, sy: 0.62, sz: 1.08, collide: true, colH: 4.6 });
    addSphere(0, 4.9, 0.4, 3.4, std(0x7a4ce0, 0.95), { parent: bean, sy: 0.42, cast: false });
    const seam = new THREE.Mesh(new THREE.TorusGeometry(4.9, 0.16, 8, 36), std(0x6a3fd0, 0.9));
    seam.rotation.x = Math.PI / 2; seam.position.y = 2.4; seam.scale.y = 1.08; bean.add(seam);
    hideAt(-40, 0, -21.5);
  }
  // Stacking rings toy (NE floor): cone post + rainbow torus rings.
  {
    const g2 = new THREE.Group(); g2.position.set(33, 0, -35); group.add(g2);
    addCyl(0, 0.5, 0, 4.4, 4.8, 1.0, matYellow, { parent: g2, collide: true, colH: 6.4 });
    addCyl(0, 3.6, 0, 0.55, 0.8, 6.4, matWhite, { parent: g2 });
    const ringCols = [0xe84855, 0xff8c42, 0xffd23f, 0x3ecf5e, 0x2b7de0, 0x8a5cf6];
    ringCols.forEach((c, i) => {
      const r = 3.9 - i * 0.48;
      const ring = new THREE.Mesh(new THREE.TorusGeometry(r, 0.78, 12, 30), std(c, 0.6));
      ring.rotation.x = Math.PI / 2;
      ring.position.y = 1.55 + i * 1.18;
      ring.castShadow = true; ring.receiveShadow = true;
      g2.add(ring);
    });
    addSphere(0, 8.6, 0, 1.15, matRed, { parent: g2 });
    hideAt(33, 0, -42);
  }
  // Xylophone (north-center floor): rainbow bars on a frame + mallets.
  {
    const g2 = new THREE.Group(); g2.position.set(-13, 0, -37); g2.rotation.y = -0.35; group.add(g2);
    addBox(0, 0.55, 0, 15, 1.1, 6.4, matWoodMid, { parent: g2, rounded: 0.3, collide: true, colH: 2.0 });
    for (let i = 0; i < 8; i++) {
      addBox(-6.1 + i * 1.75, 1.35, 0, 1.45, 0.5, 5.6 - i * 0.42, toyMat(i), { parent: g2, rounded: 0.16, cast: false });
    }
    for (const s of [-1, 1]) {
      const mallet = addCyl(s * 3.4, 1.9, 4.6, 0.22, 0.22, 6.4, matWoodLight, { parent: g2, rotX: Math.PI / 2.25, rotY: s * 0.4, cast: false });
      void mallet;
      addSphere(s * 4.6, 2.5, 7.4, 0.85, matRed, { parent: g2, cast: false });
    }
    hideAt(-13, 0, -44);
  }
  // Road play mat (SE floor): printed roads for toy cars.
  {
    const roadTex = canvasTex(512, 512, (g, w, h) => {
      g.fillStyle = '#7ec850'; g.fillRect(0, 0, w, h);
      speckle(g, w, h, 2600, ['#6ab840', '#8fd65e'], 3, 3, rng);
      g.fillStyle = '#4a4f5a';
      g.fillRect(0, h * 0.42, w, h * 0.16); g.fillRect(w * 0.42, 0, w * 0.16, h);
      g.strokeStyle = '#ffffff'; g.lineWidth = 6; g.setLineDash([26, 22]);
      g.beginPath(); g.moveTo(0, h * 0.5); g.lineTo(w, h * 0.5); g.stroke();
      g.beginPath(); g.moveTo(w * 0.5, 0); g.lineTo(w * 0.5, h); g.stroke();
      g.setLineDash([]);
      g.fillStyle = '#3fa9e0'; g.beginPath(); g.ellipse(w * 0.18, h * 0.18, 62, 44, 0.4, 0, Math.PI * 2); g.fill();
      g.fillStyle = '#e84855'; g.fillRect(w * 0.74, h * 0.08, 74, 58);
      g.fillStyle = '#ffd23f'; g.beginPath();
      g.moveTo(w * 0.71, h * 0.08); g.lineTo(w * 0.815, h * 0.005); g.lineTo(w * 0.92, h * 0.08); g.fill();
    });
    const mat = new THREE.Mesh(new THREE.BoxGeometry(30, 0.12, 30), std(0xffffff, 0.96, roadTex));
    mat.position.set(24, 0.06, 32);
    mat.rotation.y = 0.06;
    mat.receiveShadow = true;
    group.add(mat);
  }
  // Plush elephant (east-center): body, head, trunk, big ears.
  {
    const el = new THREE.Group(); el.position.set(30, 0, -1); el.rotation.y = -2.2; group.add(el);
    const grey = std(0x9fb4cc, 0.95, furTex);
    addSphere(0, 3.4, 0, 3.9, grey, { parent: el, sy: 0.95, sz: 1.15, collide: true, colH: 6.8 });
    addSphere(0, 5.0, 4.4, 2.9, grey, { parent: el });
    for (const s of [-1, 1]) {
      addSphere(s * 2.9, 5.2, 3.9, 2.1, std(0xffc4d6, 0.95), { parent: el, sx: 0.32, sy: 1.05, sz: 0.9 });
      addSphere(s * 1.15, 5.7, 6.9, 0.34, matBlack, { parent: el, cast: false });
      addCyl(s * 2.2, 1.5, 2.4, 1.15, 1.3, 3.0, grey, { parent: el });
      addCyl(s * 2.2, 1.5, -2.6, 1.15, 1.3, 3.0, grey, { parent: el });
    }
    // trunk: three descending segments curling forward
    addCyl(0, 4.2, 7.2, 0.85, 1.0, 3.4, grey, { parent: el, rotX: 0.5 });
    addCyl(0, 2.2, 8.6, 0.6, 0.8, 3.0, grey, { parent: el, rotX: -0.25 });
    addSphere(0, 0.95, 8.2, 0.62, grey, { parent: el });
    hideAt(30, 0, 6.5);
  }
  // Toy rocket standing on the rug edge (east) + scattered picture books.
  {
    const rk = new THREE.Group(); rk.position.set(35, 0, 19); rk.rotation.y = 0.8; group.add(rk);
    addCyl(0, 5.2, 0, 2.2, 2.5, 10.4, matWhite, { parent: rk, collide: true, colH: 13 });
    addSphere(0, 11.6, 0, 2.2, matRed, { parent: rk, sy: 1.5 });
    addSphere(0, 7.6, 2.35, 0.95, matBlue, { parent: rk, cast: false });
    for (let i = 0; i < 3; i++) {
      const a = (i / 3) * Math.PI * 2;
      addBox(Math.sin(a) * 2.9, 1.9, Math.cos(a) * 2.9, 0.45, 3.8, 2.4, matRed, { parent: rk, rotY: a });
    }
    hideAt(35, 0, 25.5);
  }
  for (const [bx, bz, ry, c] of [[-26, -24, 0.4, 0xe84855], [18, -30, -0.7, 0x3ecf5e], [-34, 24, 1.1, 0x2b7de0], [6, 44, 0.2, 0xffd23f]] as const) {
    addBox(bx, 0.45, bz, 7.5, 0.9, 9.5, std(c, 0.85), { rounded: 0.18, rotY: ry, collide: true, colH: 0.95 });
    addBox(bx, 0.98, bz, 6.9, 0.22, 8.9, std(0xffffff, 0.95, pageTex), { rotY: ry, cast: false });
  }
  // Wall shelves with trophies + toy figures (west + east).
  function wallShelf(x: number, y: number, z: number, ry: number) {
    const g2 = new THREE.Group(); g2.position.set(x, y, z); g2.rotation.y = ry; group.add(g2);
    addBox(0, 0, 1.6, 15, 0.7, 3.6, matWoodLight, { parent: g2, rounded: 0.15 });
    for (const s of [-1, 1]) addBox(s * 6.2, -1.5, 1.0, 0.6, 2.6, 2.2, matWoodDark, { parent: g2, cast: false });
    // trophy cup
    addCyl(-4.6, 2.2, 1.6, 1.5, 0.9, 2.6, std(0xffc93f, 0.32), { parent: g2 });
    addCyl(-4.6, 0.75, 1.6, 0.45, 0.7, 0.9, std(0xe8a81c, 0.35), { parent: g2, cast: false });
    addBox(-4.6, 0.45, 1.6, 2.2, 0.35, 2.2, matWoodDark, { parent: g2, cast: false });
    // mini figures + ball + plant
    addSphere(0.4, 1.7, 1.6, 1.25, matTeal, { parent: g2 });
    addSphere(0.4, 3.3, 1.6, 0.8, matYellow, { parent: g2, cast: false });
    addSphere(3.6, 1.55, 1.6, 1.2, matRed, { parent: g2 });
    addSphere(3.6, 1.55, 1.6, 1.24, matWhite, { parent: g2, sy: 0.34, cast: false });
    addCyl(6.3, 1.1, 1.6, 1.05, 0.8, 1.7, std(0xc96f4a, 0.85), { parent: g2 });
    addSphere(6.3, 2.9, 1.6, 1.35, matGreen, { parent: g2, sy: 1.15 });
  }
  wallShelf(-BOUNDS + 0.4, 13.5, -14, Math.PI / 2);
  wallShelf(BOUNDS - 0.4, 12.5, -48, -Math.PI / 2);
  // Dust motes drifting in the window light shaft (High/Medium fx).
  const dustGeo = new THREE.BufferGeometry();
  {
    const n = 260;
    const pos = new Float32Array(n * 3);
    for (let i = 0; i < n; i++) {
      pos[i * 3] = (rng() * 2 - 1) * 24;
      pos[i * 3 + 1] = 1 + rng() * 17;
      pos[i * 3 + 2] = -56 + rng() * 44;
    }
    dustGeo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  }
  const dustMat = new THREE.PointsMaterial({
    color: 0xfff2c8, size: 0.32, transparent: true, opacity: 0.5,
    blending: THREE.AdditiveBlending, depthWrite: false,
  });
  const dust = new THREE.Points(dustGeo, dustMat);
  highFx.add(dust);

  // ---------- TARGET RANGE: toy-block fort (south-center) ----------
  // Backstop wall plane stays at z=48.9 (range.ts hard-codes target
  // z=49.35, seekers spawn z=55.5 facing -Z). At hunt start the whole
  // fort sinks away: movement colliders ghost at once, shot/LOS
  // blocking tracks the sinking wall height.
  const rangeGroup = new THREE.Group();
  group.add(rangeGroup);
  const rangeColliders: { c: Collider; h: number }[] = [];
  const addRangeCollider = (c: Collider) => { world.colliders.push(c); rangeColliders.push({ c, h: c.h }); };
  // Backstop: stacked giant blocks with letters
  const rangeLetters = 'TARGET!';
  for (let row = 0; row < 2; row++) {
    for (let i = 0; i < 7; i++) {
      const bx = -9 + i * 3;
      const tex = canvasTex(128, 128, (g, w, h) => {
        g.fillStyle = '#ffffff'; g.fillRect(0, 0, w, h);
        g.strokeStyle = '#2e3444'; g.lineWidth = 7; g.strokeRect(9, 9, w - 18, h - 18);
        g.fillStyle = '#2e3444'; g.font = '900 76px Trebuchet MS, sans-serif';
        g.textAlign = 'center'; g.textBaseline = 'middle';
        g.fillText(row === 0 ? rangeLetters[i] : '★', w / 2, h / 2 + 4);
      });
      const blk = new THREE.Mesh(new RoundedBoxGeometry(3, 3, 1.1, 2, 0.22), std(TOY_COLS[(i + row * 3) % TOY_COLS.length], 0.7, tex));
      blk.position.set(bx, 1.5 + row * 3, 48.55);
      blk.castShadow = true; blk.receiveShadow = true;
      rangeGroup.add(blk);
    }
  }
  addRangeCollider({ minX: -10.5, maxX: 10.5, minZ: 48.0, maxZ: 49.1, h: 6.0 });
  const rangeSign = (() => {
    const c = document.createElement('canvas'); c.width = 1024; c.height = 128;
    const g2 = c.getContext('2d')!;
    g2.fillStyle = '#e84855'; g2.fillRect(0, 0, 1024, 128);
    g2.fillStyle = '#ffffff';
    g2.font = '900 74px Trebuchet MS, sans-serif';
    g2.textAlign = 'center'; g2.textBaseline = 'middle';
    g2.fillText('TARGET RANGE', 512, 66);
    const tex = new THREE.CanvasTexture(c);
    tex.colorSpace = THREE.SRGBColorSpace;
    const sign = new THREE.Mesh(new THREE.PlaneGeometry(13, 1.65), new THREE.MeshBasicMaterial({ map: tex }));
    sign.position.set(0, 6.9, 49.15);
    return sign;
  })();
  rangeGroup.add(rangeSign);
  for (const sx of [-1, 1]) {
    // side walls: stacked blocks
    for (let i = 0; i < 4; i++) {
      for (let row = 0; row < 2; row++) {
        const blk = new THREE.Mesh(new RoundedBoxGeometry(1.1, 2.6, 2.9, 2, 0.2),
          std(TOY_COLS[(i + row * 2 + (sx > 0 ? 1 : 0)) % TOY_COLS.length], 0.7));
        blk.position.set(sx * 10.5, 1.3 + row * 2.6, 50.6 + i * 2.95);
        blk.castShadow = true; blk.receiveShadow = true;
        rangeGroup.add(blk);
      }
    }
    addRangeCollider({ minX: sx * 10.5 - 0.55, maxX: sx * 10.5 + 0.55, minZ: 48.9, maxZ: 60.4, h: 5.2 });
  }
  const rangeFloor = new THREE.Mesh(new THREE.BoxGeometry(20.6, 0.14, 11.6), std(0x3fa9e0, 0.95));
  rangeFloor.position.set(0, 0.07, 54.6);
  rangeFloor.receiveShadow = true;
  rangeGroup.add(rangeFloor);
  for (let i = 0; i < 7; i++) {
    const lane = new THREE.Mesh(unitBox, new THREE.MeshBasicMaterial({ color: i % 2 ? 0xffd23f : 0xffffff }));
    lane.scale.set(0.18, 0.03, 10.8);
    lane.position.set(-9 + i * 3, 0.16, 54.6);
    rangeGroup.add(lane);
  }
  world.setRangeDrop = (amountRaw: number) => {
    const amount = Math.min(1, Math.max(0, amountRaw));
    world.rangeDrop = amount;
    const drop = 7.6 * amount;
    rangeGroup.position.y = -drop;
    rangeGroup.visible = amount < 1;
    for (const { c, h } of rangeColliders) {
      c.ghost = amount > 0;
      c.h = Math.max(0, h - drop);
    }
  };

  // ================= LIGHTING =================
  // Day: sun through the north window + ceiling dome + hemisphere fill.
  // Night: dim blue ambient, warm lamps, TV glow, glow stars.
  scene.background = new THREE.Color(0x6cb8ee);
  scene.fog = new THREE.Fog(0x8fc9f2, 110, 300);
  const hemi = new THREE.HemisphereLight(0xd8ecff, 0x9a7a5a, 0.95);
  group.add(hemi);
  const sun = new THREE.DirectionalLight(0xfff0d0, 2.6);
  sun.position.set(-14, 52, -95); // outside the window, angled into the room
  sun.target.position.set(6, 0, 18);
  sun.castShadow = true;
  sun.shadow.mapSize.set(2048, 2048);
  sun.shadow.camera.left = -78; sun.shadow.camera.right = 78;
  sun.shadow.camera.top = 78; sun.shadow.camera.bottom = -78;
  sun.shadow.camera.near = 10; sun.shadow.camera.far = 260;
  sun.shadow.bias = -0.0003;
  sun.shadow.normalBias = 0.06;
  group.add(sun);
  group.add(sun.target);
  world.sun = sun;
  const moonLight = new THREE.DirectionalLight(0x8fb0ff, 0);
  moonLight.position.set(20, 60, -95);
  moonLight.target.position.set(-4, 0, 20);
  group.add(moonLight);
  group.add(moonLight.target);
  const amb = new THREE.AmbientLight(0xffffff, 0.24);
  group.add(amb);
  const bounce = new THREE.PointLight(0xbfe0ff, 260, 95, 1.9);
  bounce.position.set(0, 13, -44); // window daylight bounce into the room
  group.add(bounce);
  const ceilLight = new THREE.PointLight(0xfff4dc, 900, 150, 1.9);
  ceilLight.position.set(0, CEIL - 4.5, 2);
  group.add(ceilLight);
  // Fake window light shaft (day only, additive, subtle).
  const shaftMat = new THREE.MeshBasicMaterial({
    color: 0xfff2b8, transparent: true, opacity: 0.10, depthWrite: false,
    blending: THREE.AdditiveBlending, side: THREE.DoubleSide,
  });
  const shaft = new THREE.Mesh(new THREE.PlaneGeometry(34, 52), shaftMat);
  shaft.position.set(-2, 10.5, -38);
  shaft.rotation.x = 1.12;
  highFx.add(shaft);

  let nightT = 0;
  let quality: 'low' | 'medium' | 'high' = 'high';
  const dayBg = new THREE.Color(0x6cb8ee), setBg = new THREE.Color(0xd98a6a), nightBg = new THREE.Color(0x1c2447);
  const tmpColor = new THREE.Color();
  function applyEnvironment() {
    const t = nightT;
    if (t < 0.5) tmpColor.copy(dayBg).lerp(setBg, t * 2);
    else tmpColor.copy(setBg).lerp(nightBg, (t - 0.5) * 2);
    (scene.background as THREE.Color).copy(tmpColor);
    (scene.fog as THREE.Fog).color.copy(tmpColor);
    skyUniforms.nightT.value = t;
    const dayAmt = 1 - t;
    sun.intensity = Math.max(0, dayAmt * 2.6 - t * 0.4);
    sun.color.setHex(0xfff0d0).lerp(new THREE.Color(0xff8c42), Math.min(1, t * 1.7));
    sun.position.set(-14 - t * 26, 52 - t * 30, -95);
    moonLight.intensity = THREE.MathUtils.smoothstep(t, 0.55, 1) * 0.5;
    hemi.intensity = 0.20 + dayAmt * 0.75;
    hemi.color.setHex(0xd8ecff).lerp(new THREE.Color(0x5a6cc8), t);
    hemi.groundColor.setHex(0x9a7a5a).lerp(new THREE.Color(0x2c2a4a), t);
    amb.intensity = 0.07 + dayAmt * 0.17;
    ceilLight.intensity = 55 + dayAmt * 845;
    bounce.intensity = 12 + dayAmt * 268;
    fanDomeMat.opacity = 0.45 + dayAmt * 0.5;
    shaftMat.opacity = 0.11 * Math.max(0, 1 - t * 1.6);
    const lampAmt = THREE.MathUtils.smoothstep(t, 0.35, 0.8);
    for (const l of lampBulbs) {
      l.light.intensity = lampAmt * 420;
      (l.glow.material as THREE.SpriteMaterial).opacity = lampAmt * 0.75;
      l.shadeMat.emissiveIntensity = lampAmt * 0.85;
    }
    tvLight.intensity = lampAmt * 260;
    monitorMat.color.setHex(0x2b4a8f).lerp(new THREE.Color(0x6fb3ff), lampAmt * 0.8);
    ceilStarMat.opacity = 0.18 + lampAmt * 0.82;
    stringMat.opacity = 0.3 + lampAmt * 0.7;
    for (const m of ledMats) m.opacity = 0.18 + lampAmt * 0.82;
    dustMat.opacity = 0.55 * Math.max(0, 1 - t * 1.5);
  }
  world.setNight = (t: number) => { nightT = Math.min(1, Math.max(0, t)); applyEnvironment(); };
  world.setQuality = (level) => {
    quality = level;
    highFx.visible = level !== 'low';
    const litCount = level === 'low' ? 2 : level === 'medium' ? 3 : lampBulbs.length;
    lampBulbs.forEach((l, i) => (l.light.visible = i < litCount));
    void quality;
  };
  const tvCols = [0x35507a, 0x7a3550, 0x357a5a, 0x6a4bc4, 0x2b7de0];
  world.update = (time, dt) => {
    fanRotor.rotation.y += dt * 2.6;
    dust.rotation.y = Math.sin(time * 0.05) * 0.04;
    dust.position.y = Math.sin(time * 0.22) * 0.55;
    mobileSpin.rotation.y += dt * 0.45;
    // Clock: fast toy time so hands visibly move.
    secPivot.rotation.z = -time * (Math.PI * 2 / 12);
    minPivot.rotation.z = -time * (Math.PI * 2 / 144) - 2.1;
    hourPivot.rotation.z = -time * (Math.PI * 2 / 1728) - 5.2;
    // TV glow flicker + channel colors at night.
    if (nightT > 0.3) {
      const flick = 0.85 + 0.15 * Math.sin(time * 23) * Math.sin(time * 7.3);
      tvLight.intensity = THREE.MathUtils.smoothstep(nightT, 0.35, 0.8) * 260 * flick;
      const ci = Math.floor(time / 6) % tvCols.length;
      tvMat.color.setHex(tvCols[ci]).multiplyScalar(0.55 + 0.45 * nightT);
    } else {
      tvMat.color.setHex(0x35507a);
    }
  };
  world.setNight(0);

  // ================= SPAWNS / HIDE SPOTS / PATROL =================
  world.hiderSpawns = [
    new THREE.Vector3(-20, 0, -34), new THREE.Vector3(20, 0, -36),
    new THREE.Vector3(-24, 0, 22), new THREE.Vector3(26, 0, 18),
    new THREE.Vector3(0, 0, -30), new THREE.Vector3(-38, 0, 6),
    new THREE.Vector3(38, 0, -40), new THREE.Vector3(-14, 0, 42),
    new THREE.Vector3(16, 0, -2), new THREE.Vector3(-34, 0, -30),
    new THREE.Vector3(8, 0, 32), new THREE.Vector3(-8, 0, -24),
  ];
  // Validate candidates: inside bounds, clear of the range fort, not
  // inside any collider at their height, deduped. Platform spots are
  // validated against colliders that rise above their platform.
  const seen: THREE.Vector3[] = [];
  for (const p of hideCand) {
    if (Math.abs(p.x) > BOUNDS - 1.5 || Math.abs(p.z) > BOUNDS - 1.5) continue;
    if (Math.abs(p.x) < 12.5 && p.z > 46.5) continue; // range fort
    const blocked = world.colliders.some(c => !c.ghost && c.h > p.y + 0.8 && (c.y0 ?? 0) < p.y + 1.2 &&
      p.x > c.minX - 0.45 && p.x < c.maxX + 0.45 && p.z > c.minZ - 0.45 && p.z < c.maxZ + 0.45);
    if (blocked) continue;
    if (seen.some(s => Math.abs(s.y - p.y) < 1 && s.distanceToSquared(p) < 3.2 * 3.2)) continue;
    seen.push(p);
  }
  world.hideSpots = seen;
  // Patrol: floor grid every 12 units, filtered clear of colliders,
  // plus furniture-front checkpoints seekers should sweep.
  world.patrolPoints = [];
  for (let x = -48; x <= 48; x += 12) {
    for (let z = -48; z <= 48; z += 12) {
      if (Math.abs(x) < 13 && z > 44) continue;
      world.patrolPoints.push(new THREE.Vector3(x, 0, z));
    }
  }
  world.patrolPoints.push(
    new THREE.Vector3(-24, 0, -43), new THREE.Vector3(-45, 0, -24),
    new THREE.Vector3(41, 0, -46), new THREE.Vector3(41, 0, -16),
    new THREE.Vector3(-41, 0, 14), new THREE.Vector3(35, 0, 46),
    new THREE.Vector3(-46, 0, 41), new THREE.Vector3(0, 0, -12),
  );
  world.patrolPoints = world.patrolPoints.filter(p =>
    !world.colliders.some(c => !c.ghost && c.h > 0.8 && (c.y0 ?? 0) < 1.2 &&
      p.x > c.minX - 0.55 && p.x < c.maxX + 0.55 && p.z > c.minZ - 0.55 && p.z < c.maxZ + 0.55));

  // ================= INSTANCED DETAIL =================
  buildInstanced('book', new THREE.MeshStandardMaterial({ roughness: 0.82 }));
  buildInstanced('bookPage', std(0xffffff, 0.95, pageTex));
  buildInstanced('key', new THREE.MeshStandardMaterial({ roughness: 0.6 }));
  buildInstanced('ceilStar', ceilStarMat, group, new THREE.OctahedronGeometry(0.62));

  return world;
}

/** Walkable ground height at x/z: furniture tops and ramps included. */
/** Max step-up when snapping onto furniture (chair -> desk is 3.8). */
export const STEP_UP = 4.0;
export function groundHeightAt(world: World, x: number, z: number, feetY = Infinity): number {
  // Height-aware: stacked shelf boards share one footprint, so only
  // surfaces within step-up reach of the actor's feet count. Standing
  // under the bed gives floor 0; standing on shelf 1 gives shelf 1.
  let y = 0;
  const reach = feetY + STEP_UP;
  for (const p of world.platforms) {
    if (p.topY <= reach && x >= p.minX && x <= p.maxX && z >= p.minZ && z <= p.maxZ) y = Math.max(y, p.topY);
  }
  for (const r of world.ramps) {
    if (x >= r.minX && x <= r.maxX && z >= r.minZ && z <= r.maxZ) {
      const f = r.axis === 'z'
        ? (z - r.minZ) / Math.max(0.001, r.maxZ - r.minZ)
        : (x - r.minX) / Math.max(0.001, r.maxX - r.minX);
      const ry = r.y0 + (r.y1 - r.y0) * f;
      if (ry <= reach) y = Math.max(y, ry);
    }
  }
  return y;
}

/**
 * Push a circle (actor) out of all colliders + clamp to bounds.
 * feetY makes it height-aware: an actor on the bed is not pushed out
 * by the mattress under them, and an actor under a shelf board /
 * mattress (collider y0 above their head) can walk underneath.
 */
export function collideCircle(world: World, pos: THREE.Vector3, radius: number, feetY = 0) {
  for (const c of world.colliders) {
    if (c.ghost) continue; // sinking range walls release movement at once
    if (feetY >= c.h - 0.35) continue;
    if (feetY + 1.6 <= (c.y0 ?? 0)) continue; // fully underneath it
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

/** Ray vs world colliders (boxes span y0..h). Nearest hit or Infinity. */
export function raycastWorld(world: World, origin: THREE.Vector3, dir: THREE.Vector3, maxDist: number): number {
  let best = Infinity;
  for (const c of world.colliders) {
    const y0 = c.y0 ?? 0;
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
    if (Math.abs(dir.y) < 1e-8) { if (origin.y < y0 || origin.y > c.h) continue; }
    else {
      let t1 = (y0 - origin.y) / dir.y, t2 = (c.h - origin.y) / dir.y;
      if (t1 > t2) [t1, t2] = [t2, t1];
      tmin = Math.max(tmin, t1); tmax = Math.min(tmax, t2);
      if (tmin > tmax) continue;
    }
    if (tmin >= 0 && tmin < best) best = tmin;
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

/** How "lit" a position is at night (0 dark .. 1 in a lamp pool). */
export function litAmount(world: World, pos: THREE.Vector3): number {
  let best = 0;
  for (const l of world.streetlights) {
    const d = Math.hypot(pos.x - l.x, pos.z - l.z);
    best = Math.max(best, THREE.MathUtils.clamp(1 - d / 17, 0, 1));
  }
  return best;
}
