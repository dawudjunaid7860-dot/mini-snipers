import './style.css';
import artCoins from './art-coins.png';
import artRifle from './art-rifle.png';
import artMoonLamp from './art-moon-lamp.png';
import * as THREE from 'three';
import { loadAllModels, cloneModel, modelBBox } from './assets';
import { buildWorld, collideCircle, raycastWorld, hasLOS, litAmount, World } from './world';
import { GUNS, GunDef, loadSave, storeSave, gunById, SaveData } from './data';
import { Net, NetMsg } from './net';
import { MODES, GameMode, modeById, maxHpForMode, damageForMode, shouldInfect, winnerFor, spinRole, spinSequence, assignSeekers } from './modes';

// ============================== DOM ==============================
const $ = (id: string) => document.getElementById(id)!;
const isTouch = matchMedia('(pointer: coarse)').matches || 'ontouchstart' in window;

// ============================== Save / audio ==============================
const save: SaveData = loadSave();
let audioCtx: AudioContext | null = null;
let muted = false;
function beep(freq: number, dur: number, type: OscillatorType, vol: number, slide = 0) {
  if (muted) return;
  try {
    audioCtx = audioCtx || new (window.AudioContext || (window as any).webkitAudioContext)();
    const t = audioCtx.currentTime;
    const o = audioCtx.createOscillator(), g = audioCtx.createGain();
    o.type = type; o.frequency.setValueAtTime(freq, t);
    if (slide) o.frequency.exponentialRampToValueAtTime(Math.max(30, freq + slide), t + dur);
    g.gain.setValueAtTime(vol, t);
    g.gain.exponentialRampToValueAtTime(0.001, t + dur);
    o.connect(g).connect(audioCtx.destination);
    o.start(t); o.stop(t + dur);
  } catch { /* no audio */ }
}
function noiseBurst(dur: number, vol: number, freq: number) {
  if (muted) return;
  try {
    audioCtx = audioCtx || new (window.AudioContext || (window as any).webkitAudioContext)();
    const n = Math.floor(audioCtx.sampleRate * dur);
    const buf = audioCtx.createBuffer(1, n, audioCtx.sampleRate);
    const d = buf.getChannelData(0);
    for (let i = 0; i < n; i++) d[i] = (Math.random() * 2 - 1) * (1 - i / n);
    const src = audioCtx.createBufferSource(); src.buffer = buf;
    const f = audioCtx.createBiquadFilter(); f.type = 'lowpass'; f.frequency.value = freq;
    const g = audioCtx.createGain(); g.gain.value = vol;
    src.connect(f).connect(g).connect(audioCtx.destination);
    src.start();
  } catch { /* no audio */ }
}
const sfx = {
  shoot: () => { noiseBurst(0.22, 0.5, 900); beep(140, 0.18, 'triangle', 0.35, -90); },
  farShoot: () => { noiseBurst(0.18, 0.16, 600); },
  hit: () => beep(1250, 0.07, 'square', 0.14),
  kill: () => { beep(880, 0.1, 'square', 0.16); setTimeout(() => beep(1320, 0.14, 'square', 0.16), 80); },
  hurt: () => beep(220, 0.15, 'sawtooth', 0.2, -80),
  reload: () => { beep(500, 0.05, 'square', 0.1); setTimeout(() => beep(760, 0.05, 'square', 0.1), 130); },
  coin: () => { beep(990, 0.09, 'sine', 0.2); setTimeout(() => beep(1480, 0.16, 'sine', 0.2), 90); },
  night: () => { beep(392, 0.5, 'sine', 0.22); setTimeout(() => beep(311, 0.7, 'sine', 0.22), 350); },
  win: () => [523, 659, 784, 1046].forEach((f, i) => setTimeout(() => beep(f, 0.28, 'triangle', 0.24), i * 140)),
  lose: () => [392, 330, 262].forEach((f, i) => setTimeout(() => beep(f, 0.32, 'triangle', 0.22), i * 190)),
  click: () => beep(700, 0.05, 'sine', 0.12),
  tick: () => beep(1050, 0.035, 'square', 0.07),
  lock: () => { beep(660, 0.1, 'square', 0.16); setTimeout(() => beep(990, 0.16, 'square', 0.16), 90); },
  infect: () => { beep(300, 0.35, 'sawtooth', 0.2, 500); setTimeout(() => beep(150, 0.3, 'sawtooth', 0.16, -60), 160); },
};

// ============================== Renderer / scene ==============================
const renderer = new THREE.WebGLRenderer({ antialias: true, powerPreference: 'high-performance' });
renderer.setSize(innerWidth, innerHeight);
renderer.setPixelRatio(Math.min(devicePixelRatio, 1.85));
renderer.shadowMap.enabled = true;
renderer.shadowMap.type = THREE.PCFSoftShadowMap;
// Color pipeline: sRGB output + ACES filmic tone mapping so the bright
// palette pops instead of looking washed out (no post-processing chain,
// keeps phone FPS smooth; MSAA antialias handles edges).
renderer.outputColorSpace = THREE.SRGBColorSpace;
renderer.toneMapping = THREE.ACESFilmicToneMapping;
renderer.toneMappingExposure = 1.18;
$('app').appendChild(renderer.domElement);

const scene = new THREE.Scene();
const camera = new THREE.PerspectiveCamera(62, innerWidth / innerHeight, 0.1, 700);
addEventListener('resize', () => {
  camera.aspect = innerWidth / innerHeight;
  camera.updateProjectionMatrix();
  renderer.setSize(innerWidth, innerHeight);
});

let world: World;

// ============================== Actors ==============================
type Role = 'hider' | 'seeker';
interface InputState {
  mx: number; mz: number; yaw: number; pitch: number;
  aim: boolean; fire: boolean; jump: boolean; crouch: boolean; sprint: boolean;
}
const emptyInput = (): InputState => ({ mx: 0, mz: 0, yaw: 0, pitch: 0, aim: false, fire: false, jump: false, crouch: false, sprint: false });

const CHARACTERS = ['character-male-a', 'character-female-a', 'character-male-d', 'character-female-d', 'character-robot', 'character-alien'];
/** Clean, bright materials for characters/guns (clone so tints don't leak). */
function brightenMaterials(root: THREE.Object3D) {
  root.traverse((o: any) => {
    if (o.isMesh && o.material) {
      o.material = o.material.clone();
      if ('roughness' in o.material) o.material.roughness = 0.62;
      if ('metalness' in o.material) o.material.metalness = 0.0;
      if (o.material.map) {
        o.material.map.colorSpace = THREE.SRGBColorSpace;
        o.material.map.anisotropy = 4;
      }
    }
  });
}

/** Kenney blaster + scope, barrel toward +Z, tinted per shop gun. */
function buildGunGroup(gun: GunDef): THREE.Group {
  const holder = new THREE.Group();
  const { group } = cloneModel(gun.model);
  const bb = modelBBox(gun.model);
  const len = bb.max.z - bb.min.z;
  const s = 1.05 / len;
  group.scale.setScalar(s);
  group.rotation.y = Math.PI; // Kenney blasters point -Z; flip barrel to +Z (forward)
  group.position.set(
    (bb.min.x + bb.max.x) / 2 * s,
    -(bb.min.y + bb.max.y) / 2 * s,
    (bb.min.z + bb.max.z) / 2 * s,
  );
  brightenMaterials(group);
  if (gun.tint !== null) {
    group.traverse((o: any) => {
      if (o.isMesh && o.material?.color) o.material.color = new THREE.Color(gun.tint);
    });
  }
  const scope = cloneModel('scope-large-a').group;
  const sbb = modelBBox('scope-large-a');
  const ss = 0.34 / (sbb.max.z - sbb.min.z);
  scope.scale.setScalar(ss);
  scope.position.set(0, 0.17, 0.05);
  brightenMaterials(scope);
  holder.add(group, scope);
  return holder;
}

const BOT_NAMES = ['Bubbles', 'Pickle', 'Noodle', 'Waffle', 'Zippy', 'Mango', 'Turbo', 'Pepper', 'Biscuit', 'Rocket'];

class Actor {
  id: string;
  name: string;
  role: Role = 'hider';
  isBot: boolean;
  isLocal = false;
  gun: GunDef = GUNS[0];
  pos = new THREE.Vector3();
  velY = 0;
  yaw = 0;
  pitch = 0;
  hp = 100;
  alive = true;
  aiming = false;
  crouching = false;
  moving = false;
  sprinting = false;
  input: InputState = emptyInput();
  nextShotAt = 0;
  lastHurtAt = -99;
  elims = 0;
  survivedSecs = 0;
  // visuals
  group = new THREE.Group();
  body: THREE.Group;
  mixer: THREE.AnimationMixer;
  actions = new Map<string, THREE.AnimationAction>();
  curAnim = '';
  gunGroup = new THREE.Group();
  ring: THREE.Mesh;
  glint: THREE.Sprite;
  nameSprite: THREE.Sprite;
  flashlight: THREE.SpotLight;
  // net interpolation targets
  netPos = new THREE.Vector3();
  netYaw = 0;
  // bot brain
  bot = {
    state: 'idle' as string,
    target: new THREE.Vector3(),
    hideSpot: new THREE.Vector3(),
    detect: 0,
    aimUntil: 0,
    seenId: '',
    lastSeenPos: new THREE.Vector3(),
    lastSeenAt: -99,
    repathAt: 0,
    stuckAt: 0,
    lastPos: new THREE.Vector3(),
    peekAt: 0,
    skill: 0.75 + Math.random() * 0.45,
  };

  constructor(id: string, name: string, isBot: boolean, charIdx: number) {
    this.id = id; this.name = name; this.isBot = isBot;
    const { group, animations } = cloneModel(CHARACTERS[charIdx % CHARACTERS.length]);
    const bb = modelBBox(CHARACTERS[charIdx % CHARACTERS.length]);
    const h = bb.max.y - bb.min.y;
    const s = 1.72 / h;
    group.scale.setScalar(s);
    group.position.y = -bb.min.y * s;
    brightenMaterials(group);
    this.body = group;
    this.group.add(group);
    this.mixer = new THREE.AnimationMixer(group);
    for (const clip of animations) this.actions.set(clip.name, this.mixer.clipAction(clip));
    // team ring
    this.ring = new THREE.Mesh(
      new THREE.RingGeometry(0.42, 0.56, 28),
      new THREE.MeshBasicMaterial({ color: 0xffd23f, transparent: true, opacity: 0.9, side: THREE.DoubleSide }),
    );
    this.ring.rotation.x = -Math.PI / 2;
    this.ring.position.y = 0.03;
    this.group.add(this.ring);
    // name tag
    this.nameSprite = makeTextSprite(name);
    this.nameSprite.position.y = 2.15;
    this.group.add(this.nameSprite);
    // scope glint
    this.glint = new THREE.Sprite(new THREE.SpriteMaterial({
      map: glintTexture(), color: 0xfff6b0, transparent: true, opacity: 0, depthTest: false,
    }));
    this.glint.scale.setScalar(0.9);
    this.glint.position.set(0.35, 1.5, 0.5);
    this.group.add(this.glint);
    // seeker flashlight
    this.flashlight = new THREE.SpotLight(0xfff2cc, 0, 34, 0.42, 0.5, 1.2);
    this.flashlight.position.set(0, 1.6, 0);
    this.group.add(this.flashlight);
    this.group.add(this.flashlight.target);
    scene.add(this.group);
  }

  setGun(gun: GunDef) {
    this.gun = gun;
    this.gunGroup.clear();
    this.gunGroup.add(buildGunGroup(gun));
    this.gunGroup.position.set(0.34, 1.32, 0.42);
    if (!this.gunGroup.parent) this.group.add(this.gunGroup);
  }

  setRole(role: Role) {
    this.role = role;
    (this.ring.material as THREE.MeshBasicMaterial).color.setHex(role === 'seeker' ? 0xff5964 : 0x3ddc84);
  }

  playAnim(name: string, fade = 0.18) {
    if (this.curAnim === name) return;
    const next = this.actions.get(name);
    if (!next) return;
    const prev = this.actions.get(this.curAnim);
    next.reset().setEffectiveWeight(1).fadeIn(fade).play();
    if (prev && prev !== next) prev.fadeOut(fade);
    this.curAnim = name;
  }

  eyePos(out = new THREE.Vector3()): THREE.Vector3 {
    return out.set(this.pos.x, this.pos.y + (this.crouching ? 1.05 : 1.55), this.pos.z);
  }
  aimDir(out = new THREE.Vector3()): THREE.Vector3 {
    return out.set(
      Math.sin(this.yaw) * Math.cos(this.pitch),
      Math.sin(this.pitch),
      Math.cos(this.yaw) * Math.cos(this.pitch),
    ).normalize();
  }
  height(): number { return this.crouching ? 1.15 : 1.72; }

  updateVisual(dt: number, time: number, nightT: number, local: Actor | null) {
    this.group.position.copy(this.pos);
    this.group.rotation.y = this.yaw;
    this.gunGroup.rotation.x = -this.pitch;
    this.gunGroup.visible = this.alive;
    this.ring.visible = this.alive;
    this.nameSprite.visible = this.alive && !this.isLocal;
    // animation state
    if (!this.alive) this.playAnim('die', 0.1);
    else if (this.crouching) this.playAnim(this.aiming ? 'crouch' : 'crouch');
    else if (this.moving) this.playAnim(this.sprinting ? 'sprint' : 'walk');
    else if (this.aiming) this.playAnim('holding-both');
    else this.playAnim('idle');
    const act = this.actions.get(this.curAnim);
    if (act) act.timeScale = this.curAnim === 'walk' || this.curAnim === 'sprint' ? 1.25 : 1;
    this.mixer.update(dt);
    // flashlight for seekers at night
    const fl = this.role === 'seeker' && this.alive ? nightT * 160 : 0;
    this.flashlight.intensity = fl;
    if (fl > 0) {
      const d = this.aimDir(new THREE.Vector3());
      this.flashlight.target.position.copy(d.multiplyScalar(18)).add(new THREE.Vector3(0, 1.4, 0));
    }
    // scope glint: visible to local player when this enemy is aiming
    let glintO = 0;
    if (local && !this.isLocal && this.alive && this.aiming && this.role !== local.role && local.alive) {
      const a = this.eyePos(new THREE.Vector3());
      const b = local.eyePos(new THREE.Vector3());
      if (a.distanceTo(b) < 70 && hasLOS(world, a, b)) {
        glintO = 0.55 + 0.45 * Math.sin(time * 14);
      }
    }
    (this.glint.material as THREE.SpriteMaterial).opacity = glintO;
    this.glint.visible = glintO > 0.02;
  }

  dispose() {
    scene.remove(this.group);
  }
}

let _glintTex: THREE.Texture | null = null;
function glintTexture(): THREE.Texture {
  if (_glintTex) return _glintTex;
  const c = document.createElement('canvas'); c.width = c.height = 128;
  const g = c.getContext('2d')!;
  const grad = g.createRadialGradient(64, 64, 2, 64, 64, 62);
  grad.addColorStop(0, 'rgba(255,255,230,1)');
  grad.addColorStop(0.25, 'rgba(255,240,150,0.85)');
  grad.addColorStop(1, 'rgba(255,240,150,0)');
  g.fillStyle = grad; g.fillRect(0, 0, 128, 128);
  g.strokeStyle = 'rgba(255,255,255,0.95)'; g.lineWidth = 5;
  g.beginPath(); g.moveTo(64, 4); g.lineTo(64, 124); g.moveTo(4, 64); g.lineTo(124, 64); g.stroke();
  _glintTex = new THREE.CanvasTexture(c);
  return _glintTex;
}

function makeTextSprite(text: string): THREE.Sprite {
  const c = document.createElement('canvas'); c.width = 256; c.height = 64;
  const g = c.getContext('2d')!;
  g.font = '900 34px Trebuchet MS, sans-serif';
  g.textAlign = 'center'; g.textBaseline = 'middle';
  g.lineWidth = 7; g.strokeStyle = 'rgba(10,16,50,0.85)';
  g.strokeText(text, 128, 32);
  g.fillStyle = '#ffffff';
  g.fillText(text, 128, 32);
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  const sp = new THREE.Sprite(new THREE.SpriteMaterial({ map: tex, transparent: true, depthTest: false }));
  sp.scale.set(1.7, 0.43, 1);
  return sp;
}

// ============================== Effects ==============================
interface Tracer { line: THREE.Line; until: number; }
const tracers: Tracer[] = [];
function spawnTracer(from: THREE.Vector3, to: THREE.Vector3, color: number) {
  const geo = new THREE.BufferGeometry().setFromPoints([from, to]);
  const mat = new THREE.LineBasicMaterial({ color, transparent: true, opacity: 0.95, blending: THREE.AdditiveBlending, depthWrite: false });
  const line = new THREE.Line(geo, mat);
  scene.add(line);
  tracers.push({ line, until: performance.now() / 1000 + 0.14 });
}
interface Burst { points: THREE.Points; vel: Float32Array; until: number; }
const bursts: Burst[] = [];
function spawnBurst(at: THREE.Vector3, color: number, n = 16, speed = 3.2) {
  const pos = new Float32Array(n * 3);
  const vel = new Float32Array(n * 3);
  for (let i = 0; i < n; i++) {
    pos.set([at.x, at.y, at.z], i * 3);
    const a = Math.random() * Math.PI * 2, e = (Math.random() - 0.3) * Math.PI;
    const s = speed * (0.4 + Math.random() * 0.9);
    vel.set([Math.cos(a) * Math.cos(e) * s, Math.abs(Math.sin(e)) * s + 1.2, Math.sin(a) * Math.cos(e) * s], i * 3);
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  const points = new THREE.Points(geo, new THREE.PointsMaterial({ color, size: 0.16, transparent: true, opacity: 1, depthWrite: false }));
  scene.add(points);
  bursts.push({ points, vel, until: performance.now() / 1000 + 0.55 });
}
const muzzleLight = new THREE.PointLight(0xffd23f, 0, 12, 1.8);
scene.add(muzzleLight);
function updateEffects(now: number, dt: number) {
  for (let i = tracers.length - 1; i >= 0; i--) {
    const t = tracers[i];
    const left = t.until - now;
    (t.line.material as THREE.LineBasicMaterial).opacity = Math.max(0, left / 0.14) * 0.95;
    if (left <= 0) { scene.remove(t.line); t.line.geometry.dispose(); tracers.splice(i, 1); }
  }
  for (let i = bursts.length - 1; i >= 0; i--) {
    const b = bursts[i];
    const attr = b.points.geometry.getAttribute('position') as THREE.BufferAttribute;
    const arr = attr.array as Float32Array;
    for (let j = 0; j < arr.length; j += 3) {
      arr[j] += b.vel[j] * dt; arr[j + 1] += b.vel[j + 1] * dt; arr[j + 2] += b.vel[j + 2] * dt;
      b.vel[j + 1] -= 7 * dt;
    }
    attr.needsUpdate = true;
    (b.points.material as THREE.PointsMaterial).opacity = Math.max(0, (b.until - now) / 0.55);
    if (b.until <= now) { scene.remove(b.points); b.points.geometry.dispose(); bursts.splice(i, 1); }
  }
  muzzleLight.intensity *= Math.pow(0.0001, dt * 3);
}

// ============================== Game state ==============================
type Phase = 'menu' | 'lobby' | 'hide' | 'hunt' | 'end';
const HIDE_TIME = 30;
const TOTAL_ACTORS = 6;
const SEEKERS = 2;

const game = {
  phase: 'menu' as Phase,
  phaseEndsAt: 0,
  nightT: 0,
  actors: [] as Actor[],
  localId: 'local',
  rolePref: 'hider' as Role,
  mode: 'nighthunt' as GameMode,
  winner: '' as '' | Role,
  startedAt: 0,
  lastBroadcast: 0,
  coinLines: [] as [string, number][],
  coinTotal: 0,
};
const net = new Net();
let mode: 'solo' | 'host' | 'guest' = 'solo';
const lobbyHumans = new Map<string, { name: string; pref: string; gun: string }>();

function localActor(): Actor | null {
  return game.actors.find(a => a.id === game.localId) || null;
}
function nowS() { return performance.now() / 1000; }

// ============================== Roster / round setup (host) ==============================
function buildRoster() {
  for (const a of game.actors) a.dispose();
  game.actors = [];
  const humans: { id: string; name: string; pref: string; gun: string }[] = [
    { id: game.localId, name: 'You', pref: game.rolePref, gun: save.equipped },
  ];
  if (mode === 'host') {
    let i = 1;
    for (const [id, h] of lobbyHumans) humans.push({ id, name: h.name || `Friend ${i++}`, pref: h.pref, gun: h.gun });
  }
  // decide seeker slots: honor prefs first, then fill
  const slots: { id: string; name: string; isBot: boolean; gun: string }[] = humans.map(h => ({ id: h.id, name: h.name, isBot: false, gun: h.gun }));
  const usedNames = new Set<string>();
  while (slots.length < TOTAL_ACTORS) {
    let name = BOT_NAMES[Math.floor(Math.random() * BOT_NAMES.length)];
    while (usedNames.has(name)) name = BOT_NAMES[Math.floor(Math.random() * BOT_NAMES.length)];
    usedNames.add(name);
    slots.push({ id: 'bot-' + slots.length, name, isBot: true, gun: GUNS[Math.floor(Math.random() * 3)].id });
  }
  const seekerIds = assignSeekers(
    slots.map(s => ({ id: s.id, isBot: s.isBot, pref: humans.find(h => h.id === s.id)?.pref || '' })),
    SEEKERS,
  );
  slots.forEach((s, i) => {
    const a = new Actor(s.id, s.name, s.isBot, i);
    a.isLocal = s.id === game.localId;
    a.setRole(seekerIds.has(s.id) ? 'seeker' : 'hider');
    a.setGun(gunById(s.gun));
    game.actors.push(a);
  });
}

function startRound() {
  buildRoster();
  const hiders = game.actors.filter(a => a.role === 'hider');
  const seekers = game.actors.filter(a => a.role === 'seeker');
  hiders.forEach((a, i) => {
    a.pos.copy(world.hiderSpawns[i % world.hiderSpawns.length]);
    a.yaw = Math.random() * Math.PI * 2;
  });
  seekers.forEach((a, i) => {
    a.pos.set(world.seekerSpawn.x + (i - (seekers.length - 1) / 2) * 2.2, 0, world.seekerSpawn.z);
    a.yaw = Math.PI; // face into the city (-Z is yaw PI with our convention: dir=(sin,cos) -> (0,-1))
  });
  for (const a of game.actors) {
    a.hp = maxHpForMode(game.mode); a.alive = true; a.elims = 0; a.survivedSecs = 0;
    a.input = emptyInput(); a.nextShotAt = 0; a.velY = 0;
    a.bot.state = a.role === 'hider' ? 'toHide' : 'caged';
    a.bot.hideSpot.copy(world.hideSpots[Math.floor(Math.random() * world.hideSpots.length)]);
    a.bot.detect = 0; a.bot.seenId = '';
    a.netPos.copy(a.pos); a.netYaw = a.yaw;
  }
  game.phase = 'hide';
  game.phaseEndsAt = nowS() + HIDE_TIME;
  game.winner = '';
  game.startedAt = nowS();
  showGameUI();
  const me = localActor();
  banner(me?.role === 'seeker' ? 'YOU ARE A SEEKER' : 'YOU ARE A HIDER');
  centerMsg(me?.role === 'seeker' ? 'Wait for night, then hunt.' : 'RUN AND HIDE. 30 seconds.', 3600);
  if (mode === 'host') {
    net.broadcast({ t: 'start', roster: rosterMsg(), phaseEndsIn: HIDE_TIME, gameMode: game.mode });
  }
}

function rosterMsg() {
  return game.actors.map(a => ({ id: a.id, name: a.name, role: a.role, gun: a.gun.id, isBot: a.isBot, x: a.pos.x, z: a.pos.z, yaw: a.yaw }));
}

// ============================== Shooting (host authoritative) ==============================
function rayActorHit(origin: THREE.Vector3, dir: THREE.Vector3, a: Actor): number {
  // capsule approx: segment from feet+0.25 to head, radius 0.42
  const p1 = new THREE.Vector3(a.pos.x, a.pos.y + 0.25, a.pos.z);
  const p2 = new THREE.Vector3(a.pos.x, a.pos.y + a.height() - 0.1, a.pos.z);
  const d1 = dir, d2 = new THREE.Vector3().subVectors(p2, p1);
  const r = new THREE.Vector3().subVectors(origin, p1);
  const a1 = d1.dot(d1), e = d2.dot(d2), f = d2.dot(r);
  const c = d1.dot(r), b = d1.dot(d2), denom = a1 * e - b * b;
  let s = denom > 1e-8 ? THREE.MathUtils.clamp((b * f - c * e) / denom, 0, 200) : 0;
  let t = e > 1e-8 ? (b * s + f) / e : 0;
  t = THREE.MathUtils.clamp(t, 0, 1);
  s = Math.max(0, (b * t - c) / a1);
  const c1 = origin.clone().addScaledVector(d1, s);
  const c2 = p1.clone().addScaledVector(d2, t);
  return c1.distanceTo(c2) <= 0.44 ? s : Infinity;
}

function fireShot(shooter: Actor, origin: THREE.Vector3, dir: THREE.Vector3) {
  const now = nowS();
  if (!shooter.alive || now < shooter.nextShotAt) return;
  if (game.phase !== 'hunt') return;
  shooter.nextShotAt = now + shooter.gun.reload;
  const wallDist = raycastWorld(world, origin, dir, 220);
  let bestDist = wallDist;
  let victim: Actor | null = null;
  for (const a of game.actors) {
    if (a === shooter || !a.alive || a.role === shooter.role) continue;
    const d = rayActorHit(origin, dir, a);
    if (d < bestDist) { bestDist = d; victim = a; }
  }
  const end = origin.clone().addScaledVector(dir, Math.min(bestDist, 160));
  const muzzle = shooter.eyePos(new THREE.Vector3()).addScaledVector(dir, 0.7);
  muzzle.y -= 0.18;
  applyShotFx(shooter, muzzle, end, victim !== null);
  // bots hear the shot
  for (const a of game.actors) {
    if (a.isBot && a.alive && a.role !== shooter.role && a.pos.distanceTo(shooter.pos) < 62) {
      a.bot.lastSeenPos.copy(shooter.pos);
      a.bot.lastSeenAt = now;
      if (a.role === 'seeker') a.bot.state = 'investigate';
      else if (a.bot.state === 'hidden') a.bot.peekAt = now + 0.4 + Math.random();
    }
  }
  let infected = false;
  if (victim) {
    victim.lastHurtAt = now;
    infected = shouldInfect(game.mode, shooter.role, victim.role);
    if (infected) {
      // Infected Night: a seeker's hit converts the hider into a seeker.
      victim.setRole('seeker');
      victim.hp = maxHpForMode(game.mode);
      victim.bot.state = victim.isBot ? 'patrol' : victim.bot.state;
      victim.bot.detect = 0; victim.bot.seenId = '';
      shooter.elims++;
      killFeed(`${shooter.name} infected ${victim.name}`);
      spawnBurst(victim.eyePos(new THREE.Vector3()), 0x7CFC00, 30, 4.6);
      spawnBurst(victim.eyePos(new THREE.Vector3()), 0xb06bff, 18, 3.4);
      if (victim.isLocal) {
        banner('YOU GOT INFECTED');
        centerMsg('You are a seeker now. Hunt the hiders.', 3600);
        sfx.infect(); damageFlash();
      }
      if (shooter.isLocal) { showHitmarker(true); sfx.kill(); }
    } else {
      victim.hp -= damageForMode(game.mode, shooter.gun.damage);
      const killed = victim.hp <= 0;
      if (killed) {
        victim.hp = 0; victim.alive = false;
        shooter.elims++;
        killFeed(`${shooter.name} eliminated ${victim.name}`);
        spawnBurst(victim.eyePos(new THREE.Vector3()), 0xffd23f, 26, 4.2);
      }
      if (shooter.isLocal) { showHitmarker(killed); killed ? sfx.kill() : sfx.hit(); }
      if (victim.isLocal) { sfx.hurt(); damageFlash(); }
    }
    if (mode === 'host') {
      net.send(shooter.id, { t: 'hitconfirm', killed: infected || !victim.alive });
      net.send(victim.id, { t: infected ? 'infected' : 'hurt' });
    }
    checkWin();
  }
  if (mode === 'host') {
    net.broadcast({
      t: 'shot', from: shooter.id,
      fx: muzzle.x, fy: muzzle.y, fz: muzzle.z,
      tx: end.x, ty: end.y, tz: end.z,
      color: shooter.gun.tracer, hit: victim !== null,
      victim: victim?.id || null, victimHp: victim?.hp ?? null, killed: victim ? !victim.alive : false,
      infected, victimRole: victim?.role || null,
    });
  }
}

function applyShotFx(shooter: Actor, muzzle: THREE.Vector3, end: THREE.Vector3, hit: boolean) {
  spawnTracer(muzzle, end, shooter.gun.tracer);
  spawnBurst(end, hit ? 0xff5964 : 0xffe9a8, hit ? 18 : 10, 2.6);
  muzzleLight.position.copy(muzzle);
  muzzleLight.intensity = 26;
  const me = localActor();
  const d = me ? me.pos.distanceTo(shooter.pos) : 0;
  if (shooter.isLocal || d < 16) sfx.shoot(); else if (d < 60) sfx.farShoot();
}

function checkWin() {
  if (game.phase !== 'hunt') return;
  const hidersAlive = game.actors.some(a => a.role === 'hider' && a.alive);
  const seekersAlive = game.actors.some(a => a.role === 'seeker' && a.alive);
  const w = winnerFor(hidersAlive, seekersAlive);
  if (w) endRound(w);
}

function endRound(winner: Role) {
  if (game.phase === 'end') return;
  game.phase = 'end';
  game.winner = winner;
  // coin awards per human
  const awards = new Map<string, { lines: [string, number][]; total: number }>();
  for (const a of game.actors) {
    if (a.isBot) continue;
    const lines: [string, number][] = [];
    const won = a.role === winner;
    lines.push([won ? 'Win bonus' : 'Playing bonus', won ? 100 : 40]);
    if (a.elims > 0) lines.push([`${game.mode === 'infected' && a.role === 'seeker' ? 'Infections / eliminations' : 'Eliminations'} x${a.elims}`, a.elims * 25]);
    if (a.role === 'hider') {
      const surviveBonus = a.alive ? 50 : Math.floor(a.survivedSecs / 30) * 10;
      if (surviveBonus > 0) lines.push([a.alive ? 'Survived till sunrise' : 'Survival time', surviveBonus]);
    }
    const total = lines.reduce((s, [, v]) => s + v, 0);
    awards.set(a.id, { lines, total });
  }
  const mine = awards.get(game.localId);
  if (mine) applyCoins(mine.lines, mine.total, winner);
  if (mode === 'host') {
    for (const [id, aw] of awards) {
      if (id !== game.localId) net.send(id, { t: 'end', winner, lines: aw.lines, total: aw.total });
    }
    net.broadcast({ t: 'phase', phase: 'end', winner });
  }
  showResults(winner);
}

function applyCoins(lines: [string, number][], total: number, winner: Role) {
  game.coinLines = lines;
  game.coinTotal = total;
  save.coins += total;
  save.games++;
  const me = localActor();
  if (me && me.role === winner) save.wins++;
  storeSave(save);
  updateCoinLabels();
}

// ============================== Host simulation ==============================
function simulate(dt: number) {
  const now = nowS();
  // phase transitions
  if (game.phase === 'hide' && now >= game.phaseEndsAt) {
    game.phase = 'hunt';
    game.phaseEndsAt = now + modeById(game.mode).huntTime;
    banner('NIGHT FALLS');
    centerMsg(game.mode === 'infected'
      ? 'Seekers released. Do not get infected.'
      : game.mode === 'oneshot'
        ? 'Seekers released. One hit eliminates.'
        : 'Seekers released. Hiders, fight back.', 3600);
    sfx.night();
    for (const a of game.actors) {
      if (a.role === 'seeker' && a.isBot) a.bot.state = 'patrol';
      if (a.role === 'hider' && a.isBot) a.bot.state = 'hidden';
    }
    if (mode === 'host') net.broadcast({ t: 'phase', phase: 'hunt', endsIn: modeById(game.mode).huntTime });
  } else if (game.phase === 'hunt' && now >= game.phaseEndsAt) {
    endRound('hider');
  }
  // night amount: sunset in last 6s of hide, full night, sunrise in last 6s of hunt
  if (game.phase === 'hide') {
    const left = game.phaseEndsAt - now;
    game.nightT = THREE.MathUtils.clamp(1 - left / 6, 0, 1) * 0.85;
  } else if (game.phase === 'hunt') {
    const left = game.phaseEndsAt - now;
    game.nightT = left < 6 ? 0.85 * (left / 6) + 0.15 * (left / 6) : Math.min(1, game.nightT + dt / 3);
    if (left >= 6) game.nightT = Math.min(1, game.nightT + dt / 2.5);
  } else if (game.phase === 'end') {
    game.nightT = Math.max(0, game.nightT - dt / 4);
  }

  for (const a of game.actors) {
    if (!a.alive) { a.moving = false; continue; }
    if (a.role === 'hider' && game.phase === 'hunt') a.survivedSecs += dt;
    // regen
    const maxHp = maxHpForMode(game.mode);
    if (maxHp > 1 && a.hp < maxHp && now - a.lastHurtAt > 6) a.hp = Math.min(maxHp, a.hp + 9 * dt);
    if (a.isBot) botThink(a, dt, now);
    stepActor(a, dt, now);
  }
  // broadcast state
  if (mode === 'host' && now - game.lastBroadcast > 1 / 15) {
    game.lastBroadcast = now;
    net.broadcast({
      t: 'state', phase: game.phase, endsIn: Math.max(0, game.phaseEndsAt - now), nightT: game.nightT,
      actors: game.actors.map(a => ({
        id: a.id, x: +a.pos.x.toFixed(2), y: +a.pos.y.toFixed(2), z: +a.pos.z.toFixed(2),
        yaw: +a.yaw.toFixed(3), pitch: +a.pitch.toFixed(3), hp: Math.round(a.hp),
        alive: a.alive, role: a.role, aim: a.aiming, crouch: a.crouching, move: a.moving, sprint: a.sprinting,
      })),
    });
  }
}

function stepActor(a: Actor, dt: number, now: number) {
  const inp = a.input;
  a.yaw = inp.yaw;
  a.pitch = THREE.MathUtils.clamp(inp.pitch, -1.25, 1.25);
  a.aiming = inp.aim && game.phase === 'hunt';
  a.crouching = inp.crouch;
  const caged = game.phase === 'hide' && a.role === 'seeker';
  let speed = a.crouching ? 2.1 : inp.sprint && !a.aiming ? 7.4 : 4.9;
  if (a.aiming) speed = Math.min(speed, 2.4);
  const fwd = new THREE.Vector3(Math.sin(a.yaw), 0, Math.cos(a.yaw));
  const right = new THREE.Vector3(-fwd.z, 0, fwd.x);
  const wish = new THREE.Vector3()
    .addScaledVector(fwd, inp.mz)
    .addScaledVector(right, inp.mx);
  const mag = Math.min(1, wish.length());
  a.moving = mag > 0.08 && !caged;
  a.sprinting = a.moving && inp.sprint && !a.aiming && !a.crouching;
  if (a.moving) {
    wish.normalize().multiplyScalar(speed * mag * dt);
    a.pos.add(wish);
  }
  // jump / gravity
  if (inp.jump && a.pos.y <= 0.001 && !caged) a.velY = 5.2;
  if (a.pos.y > 0 || a.velY > 0) {
    a.velY -= 14 * dt;
    a.pos.y += a.velY * dt;
    if (a.pos.y < 0) { a.pos.y = 0; a.velY = 0; }
  }
  collideCircle(world, a.pos, 0.42);
  if (caged) {
    a.pos.x = THREE.MathUtils.clamp(a.pos.x, -3, 3);
    a.pos.z = THREE.MathUtils.clamp(a.pos.z, 49.8, 58.6);
  }
  // firing
  if (inp.fire) {
    inp.fire = false;
    if (game.phase === 'hunt') {
      const origin = a.eyePos(new THREE.Vector3());
      fireShot(a, origin, a.aimDir(new THREE.Vector3()));
      if (a.isLocal) setTimeout(() => sfx.reload(), 260);
    } else if (a.isLocal && game.phase === 'hide') {
      centerMsg('Guns unlock at night.', 1400);
    }
  }
}

// ============================== Bot AI ==============================
function botMoveToward(a: Actor, target: THREE.Vector3, dt: number, sprint = false): number {
  const to = new THREE.Vector3().subVectors(target, a.pos); to.y = 0;
  const dist = to.length();
  if (dist < 0.6) { a.input.mx = 0; a.input.mz = 0; a.input.sprint = false; return dist; }
  const desiredYaw = Math.atan2(to.x, to.z);
  // steer: face movement unless aiming at someone
  if (!a.input.aim) a.input.yaw = turnToward(a.input.yaw, desiredYaw, dt * 5);
  // obstacle probe: if blocked ahead, veer
  const fwd = new THREE.Vector3(Math.sin(desiredYaw), 0, Math.cos(desiredYaw));
  const probe = a.pos.clone().addScaledVector(fwd, 1.6); probe.y = 1;
  const blocked = raycastWorld(world, a.eyePos(new THREE.Vector3()), fwd, 1.7) < 1.7;
  const moveYaw = blocked ? desiredYaw + (a.bot.stuckAt > 0 ? 1.15 : -1.15) : desiredYaw;
  // convert world move dir into input axes relative to facing
  const md = new THREE.Vector3(Math.sin(moveYaw), 0, Math.cos(moveYaw));
  const f = new THREE.Vector3(Math.sin(a.input.yaw), 0, Math.cos(a.input.yaw));
  const r = new THREE.Vector3(-f.z, 0, f.x);
  a.input.mz = md.dot(f);
  a.input.mx = md.dot(r);
  a.input.sprint = sprint;
  return dist;
}
function turnToward(cur: number, target: number, maxStep: number): number {
  let d = target - cur;
  while (d > Math.PI) d -= Math.PI * 2;
  while (d < -Math.PI) d += Math.PI * 2;
  return cur + THREE.MathUtils.clamp(d, -maxStep, maxStep);
}
function botStop(a: Actor) { a.input.mx = 0; a.input.mz = 0; a.input.sprint = false; }

function botCanSee(a: Actor, target: Actor, now: number): boolean {
  if (!target.alive) return false;
  const dist = a.pos.distanceTo(target.pos);
  const lit = litAmount(world, target.pos);
  const range = 30 + lit * 40; // dark = hard to spot, lit = easy
  if (dist > range) return false;
  const to = new THREE.Vector3().subVectors(target.pos, a.pos); to.y = 0;
  const ang = Math.abs(angleDiff(Math.atan2(to.x, to.z), a.yaw));
  if (ang > 1.05 && dist > 4) return false; // ~120° vision cone
  return hasLOS(world, a.eyePos(new THREE.Vector3()), target.eyePos(new THREE.Vector3()));
}
function angleDiff(a: number, b: number): number {
  let d = a - b;
  while (d > Math.PI) d -= Math.PI * 2;
  while (d < -Math.PI) d += Math.PI * 2;
  return d;
}

function botAimAndShoot(a: Actor, target: Actor, dt: number, now: number) {
  const eye = a.eyePos(new THREE.Vector3());
  const tp = target.eyePos(new THREE.Vector3());
  tp.y -= 0.25;
  const to = new THREE.Vector3().subVectors(tp, eye);
  const dist = to.length();
  const desiredYaw = Math.atan2(to.x, to.z);
  const desiredPitch = Math.asin(THREE.MathUtils.clamp(to.y / dist, -1, 1));
  const turnRate = 2.6 * a.bot.skill;
  a.input.yaw = turnToward(a.input.yaw, desiredYaw, dt * turnRate);
  a.input.pitch += THREE.MathUtils.clamp(desiredPitch - a.input.pitch, -dt * turnRate, dt * turnRate);
  a.input.aim = true;
  const aligned = Math.abs(angleDiff(desiredYaw, a.input.yaw)) < 0.06 && Math.abs(desiredPitch - a.input.pitch) < 0.06;
  if (aligned && now >= a.bot.aimUntil && now >= a.nextShotAt) {
    // add aim error, worse at long range / vs moving target
    const err = (0.012 + dist * 0.00045) / a.bot.skill * (target.moving ? 1.7 : 1) * (target.crouching ? 1.35 : 1);
    a.input.yaw += (Math.random() - 0.5) * 2 * err;
    a.input.pitch += (Math.random() - 0.5) * 2 * err;
    a.input.fire = true;
    a.bot.aimUntil = now + 0.55 + Math.random() * 0.8;
  }
}

function botThink(a: Actor, dt: number, now: number) {
  const b = a.bot;
  a.input.fire = false;
  a.input.jump = false;
  // stuck detection
  if (now - b.stuckAt > 1.2) {
    if (a.moving && a.pos.distanceTo(b.lastPos) < 0.35) b.stuckAt = now + Math.random() * 0.8;
    b.lastPos.copy(a.pos);
    if (b.stuckAt < now) b.stuckAt = 0;
  }

  if (game.phase === 'hide') {
    a.input.aim = false;
    if (a.role === 'hider') {
      const d = botMoveToward(a, b.hideSpot, dt, true);
      a.input.crouch = d < 1.2;
      if (d < 1.2) { botStop(a); b.state = 'hidden'; }
    } else {
      botStop(a);
      a.input.yaw += Math.sin(now * 0.7 + a.pos.x) * dt * 0.5; // look around from cage
      a.input.crouch = false;
    }
    return;
  }
  if (game.phase !== 'hunt') { botStop(a); a.input.aim = false; return; }

  const enemies = game.actors.filter(e => e.role !== a.role && e.alive);
  if (!enemies.length) { botStop(a); return; }

  if (a.role === 'seeker') {
    // find visible hider
    let seen: Actor | null = null;
    for (const e of enemies) if (botCanSee(a, e, now)) { seen = e; break; }
    if (seen) {
      b.seenId = seen.id;
      b.lastSeenPos.copy(seen.pos);
      b.lastSeenAt = now;
      const lit = litAmount(world, seen.pos);
      b.detect += dt * (0.55 + lit * 1.5) * b.skill;
    } else {
      b.detect = Math.max(0, b.detect - dt * 0.7);
    }
    const target = game.actors.find(e => e.id === b.seenId && e.alive);
    if (target && b.detect > 0.55 && now - b.lastSeenAt < 2.5) {
      const d = a.pos.distanceTo(target.pos);
      if (d > 15) botMoveToward(a, target.pos, dt, false);
      else botStop(a);
      a.input.crouch = d > 22;
      botAimAndShoot(a, target, dt, now);
      return;
    }
    a.input.aim = false;
    a.input.crouch = false;
    if (b.state === 'investigate' && now - b.lastSeenAt < 14) {
      const d = botMoveToward(a, b.lastSeenPos, dt, true);
      if (d < 2.5) { b.state = 'patrol'; b.repathAt = 0; }
      return;
    }
    // patrol
    if (now >= b.repathAt || a.pos.distanceTo(b.target) < 2) {
      b.target.copy(world.patrolPoints[Math.floor(Math.random() * world.patrolPoints.length)]);
      // bias patrol toward hiding areas sometimes
      if (Math.random() < 0.4) b.target.copy(world.hideSpots[Math.floor(Math.random() * world.hideSpots.length)]);
      b.repathAt = now + 9 + Math.random() * 6;
    }
    botMoveToward(a, b.target, dt, Math.random() < 0.5);
    return;
  }

  // ---- hider bot ----
  const threat = enemies
    .filter(e => botCanSee(a, e, now) || a.pos.distanceTo(e.pos) < 9)
    .sort((x, y) => a.pos.distanceTo(x.pos) - a.pos.distanceTo(y.pos))[0];
  const recentlyHurt = now - a.lastHurtAt < 2.5;
  if (b.state === 'flee') {
    const d = botMoveToward(a, b.hideSpot, dt, true);
    a.input.aim = false;
    a.input.crouch = false;
    if (d < 1.4) b.state = 'hidden';
    return;
  }
  if (threat && (recentlyHurt || a.pos.distanceTo(threat.pos) < 8)) {
    // run to a far hide spot
    const far = world.hideSpots.filter(s => s.distanceTo(threat.pos) > 34);
    b.hideSpot.copy(far.length ? far[Math.floor(Math.random() * far.length)] : world.hideSpots[0]);
    b.state = 'flee';
    return;
  }
  if (threat && botCanSee(a, threat, now) && a.pos.distanceTo(threat.pos) < 48) {
    // fight back from cover
    botStop(a);
    a.input.crouch = true;
    if (now >= b.peekAt) botAimAndShoot(a, threat, dt, now);
    else a.input.aim = true;
    return;
  }
  // stay hidden, crouch, watch
  botStop(a);
  a.input.aim = false;
  a.input.crouch = true;
  a.input.yaw += Math.sin(now * 0.45 + a.pos.z) * dt * 0.35;
  if (a.pos.distanceTo(b.hideSpot) > 2.5) {
    const d = botMoveToward(a, b.hideSpot, dt, true);
    a.input.crouch = d < 1.4;
  }
}

// ============================== Local input ==============================
const keys = new Set<string>();
const look = { yaw: Math.PI, pitch: 0 };
let aiming = false;
let crouchToggle = false;
let fireQueued = false;
let jumpQueued = false;
const joy = { x: 0, y: 0, active: false };

addEventListener('keydown', (e) => {
  keys.add(e.code);
  if (e.code === 'Space') { jumpQueued = true; e.preventDefault(); }
  if (e.code === 'KeyC') crouchToggle = !crouchToggle;
});
addEventListener('keyup', (e) => keys.delete(e.code));

const canvas = renderer.domElement;
canvas.addEventListener('click', () => {
  if (!isTouch && (game.phase === 'hide' || game.phase === 'hunt') && document.pointerLockElement !== canvas) {
    canvas.requestPointerLock();
  }
});
document.addEventListener('mousemove', (e) => {
  if (document.pointerLockElement !== canvas) return;
  const sens = aiming ? 0.0011 : 0.0023;
  look.yaw -= e.movementX * sens;
  look.pitch = THREE.MathUtils.clamp(look.pitch - e.movementY * sens, -1.25, 1.25);
});
document.addEventListener('mousedown', (e) => {
  if (document.pointerLockElement !== canvas) return;
  if (e.button === 0) fireQueued = true;
  if (e.button === 2) aiming = true;
});
document.addEventListener('mouseup', (e) => { if (e.button === 2) aiming = false; });
document.addEventListener('contextmenu', (e) => e.preventDefault());

// touch: joystick + look drag + buttons
function setupTouch() {
  if (!isTouch) return;
  const base = $('joyBase'), knob = $('joyKnob');
  let joyId: number | null = null;
  let lookId: number | null = null;
  let lastLX = 0, lastLY = 0;
  const joyCenter = () => {
    const r = base.getBoundingClientRect();
    return { x: r.left + r.width / 2, y: r.top + r.height / 2, rad: r.width / 2 };
  };
  base.addEventListener('touchstart', (e) => { joyId = e.changedTouches[0].identifier; e.preventDefault(); }, { passive: false });
  addEventListener('touchmove', (e) => {
    for (const t of Array.from(e.changedTouches)) {
      if (t.identifier === joyId) {
        const c = joyCenter();
        let dx = (t.clientX - c.x) / c.rad, dy = (t.clientY - c.y) / c.rad;
        const m = Math.hypot(dx, dy);
        if (m > 1) { dx /= m; dy /= m; }
        joy.x = dx; joy.y = dy; joy.active = m > 0.12;
        knob.style.transform = `translate(calc(-50% + ${dx * 38}px), calc(-50% + ${dy * 38}px))`;
      } else if (t.identifier === lookId) {
        const sens = aiming ? 0.0028 : 0.005;
        look.yaw -= (t.clientX - lastLX) * sens;
        look.pitch = THREE.MathUtils.clamp(look.pitch - (t.clientY - lastLY) * sens, -1.25, 1.25);
        lastLX = t.clientX; lastLY = t.clientY;
      }
    }
    if (game.phase === 'hide' || game.phase === 'hunt') e.preventDefault();
  }, { passive: false });
  const endTouch = (e: TouchEvent) => {
    for (const t of Array.from(e.changedTouches)) {
      if (t.identifier === joyId) {
        joyId = null; joy.x = 0; joy.y = 0; joy.active = false;
        knob.style.transform = 'translate(-50%,-50%)';
      }
      if (t.identifier === lookId) lookId = null;
    }
  };
  addEventListener('touchend', endTouch);
  addEventListener('touchcancel', endTouch);
  canvas.addEventListener('touchstart', (e) => {
    const t = e.changedTouches[0];
    lookId = t.identifier; lastLX = t.clientX; lastLY = t.clientY;
  }, { passive: true });
  const bindBtn = (id: string, down: () => void, up?: () => void) => {
    const el = $(id);
    el.addEventListener('touchstart', (e) => { e.preventDefault(); e.stopPropagation(); down(); }, { passive: false });
    if (up) el.addEventListener('touchend', (e) => { e.preventDefault(); up(); }, { passive: false });
  };
  bindBtn('btnFire', () => { fireQueued = true; });
  bindBtn('btnAim', () => {
    aiming = !aiming;
    $('btnAim').classList.toggle('on', aiming);
  });
  bindBtn('btnJump', () => { jumpQueued = true; });
  bindBtn('btnCrouch', () => { crouchToggle = !crouchToggle; });
}

function readLocalInput(): InputState {
  let mx = 0, mz = 0;
  if (keys.has('KeyW') || keys.has('ArrowUp')) mz += 1;
  if (keys.has('KeyS') || keys.has('ArrowDown')) mz -= 1;
  if (keys.has('KeyD') || keys.has('ArrowRight')) mx += 1;
  if (keys.has('KeyA') || keys.has('ArrowLeft')) mx -= 1;
  if (joy.active) { mx = joy.x; mz = -joy.y; }
  const sprint = keys.has('ShiftLeft') || keys.has('ShiftRight') || (joy.active && Math.hypot(joy.x, joy.y) > 0.92);
  const inp: InputState = {
    mx, mz, yaw: look.yaw, pitch: look.pitch,
    aim: aiming, fire: fireQueued, jump: jumpQueued,
    crouch: crouchToggle || keys.has('ControlLeft'), sprint,
  };
  fireQueued = false;
  jumpQueued = false;
  return inp;
}

// ============================== Camera ==============================
let camFov = 62;
function updateCamera(dt: number) {
  const me = localActor();
  if (!me || game.phase === 'menu' || game.phase === 'lobby') {
    // menu orbit over the city
    const t = performance.now() / 1000 * 0.07;
    camera.position.set(Math.sin(t) * 74, 42, Math.cos(t) * 74);
    camera.lookAt(0, 2, 0);
    if (Math.abs(camera.fov - 58) > 0.1) { camera.fov = 58; camera.updateProjectionMatrix(); }
    return;
  }
  const targetFov = aiming && me.alive ? 62 / me.gun.zoom : 62;
  camFov += (targetFov - camFov) * Math.min(1, dt * 12);
  if (Math.abs(camera.fov - camFov) > 0.05) { camera.fov = camFov; camera.updateProjectionMatrix(); }
  $('scope').classList.toggle('hidden', !(aiming && me.alive && game.phase === 'hunt'));
  $('crosshair').style.opacity = aiming ? '0' : '1';

  const head = me.eyePos(new THREE.Vector3());
  const dir = new THREE.Vector3(
    Math.sin(look.yaw) * Math.cos(look.pitch),
    Math.sin(look.pitch),
    Math.cos(look.yaw) * Math.cos(look.pitch),
  );
  if (aiming && me.alive) {
    // over-the-shoulder scope view
    const right = new THREE.Vector3(-dir.z, 0, dir.x).normalize();
    camera.position.copy(head).addScaledVector(right, 0.55).addScaledVector(dir, -1.1);
    camera.position.y += 0.12;
    camera.lookAt(camera.position.clone().add(dir));
  } else {
    const dist = 6.4;
    const back = new THREE.Vector3(Math.sin(look.yaw), 0, Math.cos(look.yaw));
    const desired = head.clone().addScaledVector(back, -dist);
    desired.y = head.y + 2.1 - look.pitch * 2.4;
    // camera collision
    const toCam = new THREE.Vector3().subVectors(desired, head);
    const camDist = toCam.length();
    const hit = raycastWorld(world, head, toCam.clone().normalize(), camDist);
    if (hit < camDist) desired.copy(head).addScaledVector(toCam.normalize(), Math.max(0.6, hit - 0.3));
    camera.position.lerp(desired, Math.min(1, dt * 18));
    camera.lookAt(head.clone().addScaledVector(dir, 9));
  }
  // laser sight
  updateLaser(me, head, dir);
}

const laserGeo = new THREE.BufferGeometry().setFromPoints([new THREE.Vector3(), new THREE.Vector3()]);
const laserLine = new THREE.Line(laserGeo, new THREE.LineBasicMaterial({ color: 0xff3355, transparent: true, opacity: 0.75 }));
laserLine.visible = false;
scene.add(laserLine);
const laserDot = new THREE.Sprite(new THREE.SpriteMaterial({ map: glintTexture(), color: 0xff3355, transparent: true, opacity: 0.9, depthTest: false }));
laserDot.scale.setScalar(0.35);
laserDot.visible = false;
scene.add(laserDot);
function updateLaser(me: Actor, head: THREE.Vector3, dir: THREE.Vector3) {
  const show = aiming && me.alive && me.gun.laser && game.phase === 'hunt';
  laserLine.visible = show;
  laserDot.visible = show;
  if (!show) return;
  const d = Math.min(raycastWorld(world, head, dir, 160), 160);
  const end = head.clone().addScaledVector(dir, d);
  const start = head.clone().addScaledVector(dir, 0.8); start.y -= 0.18;
  laserGeo.setFromPoints([start, end]);
  laserDot.position.copy(end);
}

// ============================== HUD helpers ==============================
let bannerTimer: any = null;
function banner(text: string) {
  const el = $('roleBanner');
  el.textContent = text;
  el.style.opacity = '1';
  clearTimeout(bannerTimer);
  bannerTimer = setTimeout(() => (el.style.opacity = '0'), 2800);
}
let centerTimer: any = null;
function centerMsg(text: string, ms = 2400) {
  const el = $('centerMsg');
  el.textContent = text;
  el.style.opacity = '1';
  clearTimeout(centerTimer);
  centerTimer = setTimeout(() => (el.style.opacity = '0'), ms);
}
function killFeed(text: string) {
  const feed = $('killfeed');
  const div = document.createElement('div');
  div.textContent = text;
  feed.appendChild(div);
  while (feed.children.length > 4) feed.removeChild(feed.firstChild!);
  setTimeout(() => div.remove(), 4200);
}
let hitTimer: any = null;
function showHitmarker(killed: boolean) {
  const el = $('hitmarker');
  el.innerHTML = '&#10005;';
  el.classList.toggle('kill', killed);
  el.style.opacity = '1';
  clearTimeout(hitTimer);
  hitTimer = setTimeout(() => (el.style.opacity = '0'), killed ? 500 : 220);
}
const dmgFlash = document.createElement('div');
dmgFlash.style.cssText = 'position:fixed;inset:0;pointer-events:none;z-index:18;background:radial-gradient(circle,transparent 45%,rgba(255,40,60,.55));opacity:0;transition:opacity .12s';
document.body.appendChild(dmgFlash);
function damageFlash() {
  dmgFlash.style.opacity = '1';
  setTimeout(() => (dmgFlash.style.opacity = '0'), 160);
}
const GUN_SVG = `<svg viewBox="0 0 48 24" aria-hidden="true"><path d="M3 13h25l3-3h9l2 3h3v3h-9l-2 6h-5l1.6-6H18l-2.4 5H10l2-5H3z" fill="currentColor"/><rect x="21" y="6" width="11" height="4" rx="2" fill="currentColor"/><circle cx="40" cy="14.5" r="1.6" fill="currentColor"/></svg>`;
const COIN_SVG = `<img class="coinIcon coinArt" src="${artCoins}" alt="" aria-hidden="true" draggable="false" />`;
// AI menu art cutouts (transparent PNGs) decorating the home screen / shop.
const ART: Record<string, string> = { coins: artCoins, rifle: artRifle, moonLamp: artMoonLamp };
document.querySelectorAll<HTMLImageElement>('img[data-art]').forEach(img => {
  const src = ART[img.dataset.art ?? ''];
  if (src) img.src = src;
});
function updateCoinLabels() {
  $('menuCoins').innerHTML = `${COIN_SVG}<span>${save.coins}</span>`;
  $('shopCoins').innerHTML = `${COIN_SVG}<span>${save.coins}</span>`;
  $('coinHud').innerHTML = `${COIN_SVG}<span>${save.coins}</span>`;
  $('menuRecord').textContent = `${save.wins} wins / ${save.games} games`;
}
function updateHUD() {
  const me = localActor();
  if (!me) return;
  const left = Math.max(0, game.phaseEndsAt - nowS());
  const mm = Math.floor(left / 60), ss = Math.floor(left % 60);
  $('timer').textContent = `${mm}:${ss.toString().padStart(2, '0')}`;
  $('phaseLabel').textContent = game.phase === 'hide' ? 'HIDE' : game.phase === 'hunt' ? 'HUNT' : 'END';
  $('modeLabel').textContent = modeById(game.mode).name;
  const hAlive = game.actors.filter(a => a.role === 'hider' && a.alive).length;
  const sAlive = game.actors.filter(a => a.role === 'seeker' && a.alive).length;
  $('aliveLabel').innerHTML = `<span><span class="aliveDot h"></span>${hAlive}</span><span><span class="aliveDot s"></span>${sAlive}</span>`;
  const maxHp = maxHpForMode(game.mode);
  const hpPct = Math.max(0, (me.hp / maxHp) * 100);
  $('hpBar').style.width = `${hpPct}%`;
  $('hpBar').style.background = hpPct > 45 ? 'linear-gradient(90deg,#3ddc84,#a6f750)' : 'linear-gradient(90deg,#ff5964,#ffb340)';
  $('hpText').textContent = me.alive ? `${Math.ceil(me.hp)} HP` : 'OUT';
  $('gunName').textContent = me.gun.name;
  const reloadLeft = Math.max(0, me.nextShotAt - nowS());
  $('reloadBar').style.width = `${100 - (reloadLeft / me.gun.reload) * 100}%`;
  // glint warning: enemy aiming near me
  let warn = false;
  if (me.alive && game.phase === 'hunt') {
    for (const a of game.actors) {
      if (a.isLocal || !a.alive || a.role === me.role || !a.aiming) continue;
      const toMe = new THREE.Vector3().subVectors(me.pos, a.pos);
      const dist = toMe.length();
      if (dist > 70) continue;
      const ang = Math.abs(angleDiff(Math.atan2(toMe.x, toMe.z), a.yaw));
      if (ang < 0.1 && hasLOS(world, a.eyePos(new THREE.Vector3()), me.eyePos(new THREE.Vector3()))) { warn = true; break; }
    }
  }
  $('glintWarn').style.opacity = warn ? '1' : '0';
}

// ============================== UI flow ==============================
function showGameUI() {
  $('menu').classList.add('hidden');
  $('lobby').classList.add('hidden');
  $('shop').classList.add('hidden');
  $('results').classList.add('hidden');
  $('hud').classList.remove('hidden');
  if (isTouch) $('touchUI').classList.remove('hidden');
  aiming = false;
  $('btnAim').classList.remove('on');
  const me = localActor();
  if (me) { look.yaw = me.yaw; look.pitch = 0; }
  updateCoinLabels();
}
function showMenu() {
  game.phase = 'menu';
  for (const a of game.actors) a.dispose();
  game.actors = [];
  $('hud').classList.add('hidden');
  $('touchUI').classList.add('hidden');
  $('results').classList.add('hidden');
  $('lobby').classList.add('hidden');
  $('shop').classList.add('hidden');
  $('menu').classList.remove('hidden');
  $('scope').classList.add('hidden');
  if (document.pointerLockElement) document.exitPointerLock();
  updateCoinLabels();
  updatePreviewGun();
}
function showResults(winner: Role) {
  const me = localActor();
  const won = me && me.role === winner;
  $('resultTitle').textContent = won ? 'YOU WIN' : 'GOOD GAME';
  const sub = game.mode === 'infected'
    ? (winner === 'hider' ? 'A hider survived the infection till sunrise.' : 'The infection took every hider.')
    : winner === 'hider' ? 'The hiders survived till sunrise.' : 'The seekers found everyone.';
  $('resultLines').innerHTML =
    `<div class="r sub"><span>${modeById(game.mode).name} — ${sub}</span></div>` +
    game.coinLines.map(([label, v]) => `<div class="r"><span>${label}</span><b>+${v}</b></div>`).join('');
  $('resultCoins').innerHTML = `${COIN_SVG}<span>+${game.coinTotal}</span>`;
  setTimeout(() => {
    $('results').classList.remove('hidden');
    $('touchUI').classList.add('hidden');
    if (document.pointerLockElement) document.exitPointerLock();
    won ? sfx.win() : sfx.lose();
    setTimeout(() => sfx.coin(), 450);
  }, 1400);
}

function renderShop() {
  updateCoinLabels();
  const list = $('gunList');
  list.innerHTML = '';
  for (const g of GUNS) {
    const owned = save.owned.includes(g.id);
    const equipped = save.equipped === g.id;
    const row = document.createElement('div');
    row.className = 'gunRow' + (equipped ? ' equipped' : '');
    const swatch = g.tint !== null ? '#' + g.tint.toString(16).padStart(6, '0') : '#dfe9f5';
    row.innerHTML = `
      <div class="gunSwatch" style="background:${swatch}">${GUN_SVG}</div>
      <div class="gunInfo"><b>${g.name}</b>
      <small>${g.damage} damage • ${g.reload}s reload • ${g.zoom}x zoom${g.laser ? ' • laser sight' : ''}<br/>${g.desc}</small></div>`;
    const btn = document.createElement('button');
    btn.className = 'gunBtn' + (equipped ? ' on' : owned ? ' equip' : '');
    btn.innerHTML = equipped ? 'EQUIPPED' : owned ? 'EQUIP' : `${COIN_SVG}<span>${g.price}</span>`;
    btn.disabled = equipped || (!owned && save.coins < g.price);
    btn.onclick = () => {
      if (!owned) {
        if (save.coins < g.price) return;
        save.coins -= g.price;
        save.owned.push(g.id);
        sfx.coin();
      } else sfx.click();
      save.equipped = g.id;
      storeSave(save);
      renderShop();
      updatePreviewGun();
    };
    row.appendChild(btn);
    list.appendChild(row);
  }
}

// ============================== Home screen: mode + role picker ==============================
const MODE_ICONS: Record<GameMode, string> = {
  nighthunt: `<svg viewBox="0 0 24 24" class="modeIcon" aria-hidden="true"><path d="M20 14.5A8.5 8.5 0 1 1 9.5 4a7 7 0 0 0 10.5 10.5z" fill="currentColor"/><path d="M17.5 3.5l.7 1.8 1.8.7-1.8.7-.7 1.8-.7-1.8-1.8-.7 1.8-.7z" fill="currentColor"/></svg>`,
  oneshot: `<svg viewBox="0 0 24 24" class="modeIcon" aria-hidden="true"><circle cx="12" cy="12" r="8" fill="none" stroke="currentColor" stroke-width="2.2"/><path d="M12 1v7M12 16v7M1 12h7M16 12h7" stroke="currentColor" stroke-width="2.2"/><circle cx="12" cy="12" r="2.2" fill="currentColor"/></svg>`,
  infected: `<svg viewBox="0 0 24 24" class="modeIcon" aria-hidden="true"><circle cx="12" cy="12" r="4" fill="currentColor"/><path d="M12 2v4M12 18v4M2 12h4M18 12h4M4.9 4.9l2.8 2.8M16.3 16.3l2.8 2.8M19.1 4.9l-2.8 2.8M7.7 16.3l-2.8 2.8" stroke="currentColor" stroke-width="2.4" stroke-linecap="round"/></svg>`,
};

function renderModePicker() {
  const row = $('modeRow');
  row.innerHTML = '';
  for (const m of MODES) {
    const btn = document.createElement('button');
    btn.className = 'modeCard' + (game.mode === m.id ? ' sel' : '');
    btn.setAttribute('role', 'radio');
    btn.setAttribute('aria-checked', game.mode === m.id ? 'true' : 'false');
    btn.innerHTML = `${MODE_ICONS[m.id]}<b>${m.name}</b><small>${m.tagline}</small>`;
    btn.onclick = () => {
      game.mode = m.id;
      sfx.click();
      renderModePicker();
      if (mode === 'host') net.broadcast({ t: 'lobby', gameMode: game.mode });
    };
    row.appendChild(btn);
  }
  $('modeDesc').textContent = modeById(game.mode).desc;
}

let spinning = false;
let spinTimers: any[] = [];
function setPickedRole(role: Role, pop = false) {
  game.rolePref = role;
  const txt = $('rouletteText');
  txt.textContent = role.toUpperCase();
  txt.className = role + (pop ? ' pop' : '');
  const win = $('rouletteWindow');
  win.classList.toggle('lockedHider', role === 'hider');
  win.classList.toggle('lockedSeeker', role === 'seeker');
  $('roleHint').textContent = role === 'hider'
    ? 'You are a HIDER this round. Hide well, fight back at night. Spin again if you want.'
    : 'You are a SEEKER this round. Wait for night, then hunt. Spin again if you want.';
}
function spinRoulette() {
  if (spinning) return;
  spinning = true;
  const btn = $('btnSpin') as HTMLButtonElement;
  btn.disabled = true;
  btn.textContent = 'SPINNING';
  const final = spinRole();
  const seq = spinSequence(final, 16);
  const txt = $('rouletteText');
  $('rouletteWindow').classList.remove('lockedHider', 'lockedSeeker');
  let delay = 55;
  seq.forEach((role, i) => {
    spinTimers.push(setTimeout(() => {
      txt.textContent = role.toUpperCase();
      txt.className = role;
      sfx.tick();
      if (i === seq.length - 1) {
        spinning = false;
        btn.disabled = false;
        btn.textContent = 'SPIN AGAIN';
        setPickedRole(final, true);
        sfx.lock();
      }
    }, delay));
    delay += 55 + i * i * 2.1; // ease-out: flips slow down as it lands
  });
}
function cancelSpin() {
  spinTimers.forEach(clearTimeout);
  spinTimers = [];
  if (spinning) {
    spinning = false;
    const btn = $('btnSpin') as HTMLButtonElement;
    btn.disabled = false;
    btn.textContent = 'SPIN AGAIN';
    setPickedRole(game.rolePref);
  }
}

// ============================== Home screen: character preview ==============================
let preview: {
  renderer: THREE.WebGLRenderer; scene: THREE.Scene; camera: THREE.PerspectiveCamera;
  group: THREE.Group; mixer: THREE.AnimationMixer; gunHolder: THREE.Group;
} | null = null;

function initPreview() {
  const box = $('previewBox');
  const renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true });
  renderer.setPixelRatio(Math.min(devicePixelRatio, 2));
  renderer.outputColorSpace = THREE.SRGBColorSpace;
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.toneMappingExposure = 1.18;
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = THREE.PCFSoftShadowMap;
  box.appendChild(renderer.domElement);
  const scene = new THREE.Scene();
  const camera = new THREE.PerspectiveCamera(38, 1, 0.1, 60);
  camera.position.set(0.6, 1.65, 4.6);
  camera.lookAt(0, 0.92, 0);
  scene.add(new THREE.HemisphereLight(0xd8ecff, 0x3a4a8f, 1.15));
  const key = new THREE.DirectionalLight(0xfff0d0, 2.6);
  key.position.set(3, 5, 4);
  key.castShadow = true;
  key.shadow.mapSize.set(512, 512);
  scene.add(key);
  const rim = new THREE.DirectionalLight(0x6ec6ff, 1.1);
  rim.position.set(-4, 3, -3);
  scene.add(rim);
  const group = new THREE.Group();
  // Podium
  const podium = new THREE.Mesh(
    new THREE.CylinderGeometry(1.05, 1.22, 0.22, 36),
    new THREE.MeshStandardMaterial({ color: 0x2b3a8f, roughness: 0.45 }),
  );
  podium.position.y = -0.11;
  podium.receiveShadow = true;
  group.add(podium);
  const ring = new THREE.Mesh(
    new THREE.RingGeometry(1.06, 1.2, 40),
    new THREE.MeshBasicMaterial({ color: 0xffd23f, side: THREE.DoubleSide }),
  );
  ring.rotation.x = -Math.PI / 2;
  ring.position.y = 0.005;
  group.add(ring);
  // Kenney Mini Character holding the equipped Kenney blaster
  const { group: body, animations } = cloneModel('character-male-a');
  const bb = modelBBox('character-male-a');
  const sc = 1.72 / (bb.max.y - bb.min.y);
  body.scale.setScalar(sc);
  body.position.y = -bb.min.y * sc;
  brightenMaterials(body);
  group.add(body);
  const mixer = new THREE.AnimationMixer(body);
  const hold = animations.find(c => c.name === 'holding-both') || animations.find(c => c.name === 'idle');
  if (hold) mixer.clipAction(hold).play();
  const gunHolder = new THREE.Group();
  gunHolder.position.set(0.34, 1.32, 0.42);
  group.add(gunHolder);
  scene.add(group);
  preview = { renderer, scene, camera, group, mixer, gunHolder };
  updatePreviewGun();
}

function updatePreviewGun() {
  const gun = gunById(save.equipped);
  $('previewGun').innerHTML = `${gun.name}<small>${gun.damage} damage • ${gun.reload}s reload • ${gun.zoom}x zoom${gun.laser ? ' • laser sight' : ''}</small>`;
  if (!preview) return;
  preview.gunHolder.clear();
  preview.gunHolder.add(buildGunGroup(gun));
}

function renderPreview(dt: number) {
  if (!preview || $('menu').classList.contains('hidden')) return;
  const box = $('previewBox');
  const w = box.clientWidth, h = box.clientHeight;
  if (w > 0 && h > 0) {
    const size = new THREE.Vector2();
    preview.renderer.getSize(size);
    if (Math.abs(size.x - w) > 2 || Math.abs(size.y - h) > 2) {
      preview.renderer.setSize(w, h);
      preview.camera.aspect = w / h;
      preview.camera.updateProjectionMatrix();
    }
  }
  preview.group.rotation.y += dt * 0.75;
  preview.mixer.update(dt);
  preview.renderer.render(preview.scene, preview.camera);
}

function refreshLobby() {
  $('roomCodeLabel').textContent = net.code;
  $('lobbyMode').textContent = `Mode: ${modeById(game.mode).name}`;
  const list = $('playerList');
  list.innerHTML = '';
  const add = (chip: string, chipClass: string, label: string) => {
    const li = document.createElement('li');
    li.innerHTML = `<span class="tagChip ${chipClass}">${chip}</span>`;
    li.appendChild(document.createTextNode(label));
    list.appendChild(li);
  };
  if (mode === 'host') {
    add('HOST', '', 'You');
    let i = 1;
    for (const [, h] of lobbyHumans) add('FRIEND', 'you', h.name || 'Friend ' + i++);
    add('AI', 'bot', `Bots fill the rest (${TOTAL_ACTORS} players total)`);
    $('btnStartGame').classList.remove('hidden');
    $('lobbyWait').classList.add('hidden');
  } else {
    add('HOST', '', 'Your friend');
    add('YOU', 'you', 'You');
    add('AI', 'bot', `Bots fill the rest (${TOTAL_ACTORS} players total)`);
    $('btnStartGame').classList.add('hidden');
    $('lobbyWait').classList.remove('hidden');
  }
}

function wireUI() {
  renderModePicker();
  $('btnSpin').onclick = () => spinRoulette();
  $('pickHider').onclick = () => { cancelSpin(); setPickedRole('hider', true); sfx.click(); };
  $('pickSeeker').onclick = () => { cancelSpin(); setPickedRole('seeker', true); sfx.click(); };
  $('btnSolo').onclick = () => {
    cancelSpin();
    sfx.click();
    mode = 'solo';
    game.localId = 'local';
    startRound();
  };
  $('btnShop').onclick = () => { sfx.click(); renderShop(); $('shop').classList.remove('hidden'); };
  $('btnCloseShop').onclick = () => { sfx.click(); $('shop').classList.add('hidden'); };
  $('btnAgain').onclick = () => {
    sfx.click();
    $('results').classList.add('hidden');
    if (mode === 'guest') {
      net.send('host', { t: 'again' });
      centerMsg('Waiting for host…', 3000);
      $('hud').classList.remove('hidden');
    } else {
      startRound();
    }
  };
  $('btnMenu').onclick = () => {
    sfx.click();
    net.close();
    lobbyHumans.clear();
    mode = 'solo';
    showMenu();
  };
  $('btnHost').onclick = async () => {
    cancelSpin();
    sfx.click();
    $('netStatus').textContent = 'Creating room…';
    try {
      const code = await net.host();
      mode = 'host';
      game.localId = net.myId;
      lobbyHumans.clear();
      $('netStatus').textContent = '';
      game.phase = 'lobby';
      $('menu').classList.add('hidden');
      $('lobby').classList.remove('hidden');
      refreshLobby();
      banner('');
      centerMsg(`Room code: ${code}`, 4000);
    } catch (e: any) {
      $('netStatus').textContent = e.message || 'Could not create room.';
    }
  };
  $('btnJoin').onclick = async () => {
    cancelSpin();
    sfx.click();
    const code = ($('joinCode') as HTMLInputElement).value.trim().toUpperCase();
    if (code.length < 4) { $('netStatus').textContent = 'Type the 5-letter room code first!'; return; }
    $('netStatus').textContent = 'Joining room…';
    try {
      await net.join(code);
      mode = 'guest';
      game.localId = net.myId;
      $('netStatus').textContent = '';
      game.phase = 'lobby';
      $('menu').classList.add('hidden');
      $('lobby').classList.remove('hidden');
      refreshLobby();
      net.send('host', { t: 'hello', pref: game.rolePref, gun: save.equipped });
    } catch (e: any) {
      $('netStatus').textContent = e.message || 'Could not join.';
    }
  };
  $('btnStartGame').onclick = () => { sfx.click(); if (mode === 'host') startRound(); };
  $('btnLeaveLobby').onclick = () => {
    sfx.click();
    net.close();
    lobbyHumans.clear();
    mode = 'solo';
    showMenu();
  };
}

// ============================== Net handlers ==============================
function wireNet() {
  net.onGuestJoin = (id) => {
    lobbyHumans.set(id, { name: '', pref: 'hider', gun: 'scout' });
    refreshLobby();
    sfx.coin();
  };
  net.onGuestLeave = (id) => {
    lobbyHumans.delete(id);
    if (game.phase === 'lobby') refreshLobby();
    else {
      const a = game.actors.find(x => x.id === id);
      if (a && a.alive) { a.alive = false; a.hp = 0; killFeed(`${a.name} left`); checkWin(); }
    }
  };
  net.onHostGone = () => {
    if (mode === 'guest') {
      centerMsg('Host left the game.', 3000);
      net.close();
      mode = 'solo';
      setTimeout(showMenu, 1200);
    }
  };
  net.onMessage = (fromId, msg: NetMsg) => {
    if (mode === 'host') {
      if (msg.t === 'hello') {
        const h = lobbyHumans.get(fromId) || { name: '', pref: 'hider', gun: 'scout' };
        h.pref = msg.pref === 'seeker' ? 'seeker' : 'hider'; h.gun = msg.gun;
        lobbyHumans.set(fromId, h);
        refreshLobby();
        net.send(fromId, { t: 'lobby', gameMode: game.mode });
      } else if (msg.t === 'input') {
        const a = game.actors.find(x => x.id === fromId);
        if (a) {
          const wasFire = a.input.fire;
          a.input = { ...msg.input, fire: wasFire || msg.input.fire };
        }
      } else if (msg.t === 'again') {
        if (game.phase === 'end') startRound();
      }
      return;
    }
    // guest receiving
    if (msg.t === 'lobby') {
      if (msg.gameMode) { game.mode = msg.gameMode; refreshLobby(); }
    } else if (msg.t === 'start') {
      if (msg.gameMode) game.mode = msg.gameMode;
      buildGuestRoster(msg.roster);
      game.phase = 'hide';
      game.phaseEndsAt = nowS() + msg.phaseEndsIn;
      game.winner = '';
      showGameUI();
      const me = localActor();
      banner(me?.role === 'seeker' ? 'YOU ARE A SEEKER' : 'YOU ARE A HIDER');
      centerMsg(me?.role === 'seeker' ? 'Wait for night, then hunt.' : 'RUN AND HIDE. 30 seconds.', 3600);
    } else if (msg.t === 'state') {
      game.phase = msg.phase;
      game.phaseEndsAt = nowS() + msg.endsIn;
      game.nightT = msg.nightT;
      for (const s of msg.actors) {
        const a = game.actors.find(x => x.id === s.id);
        if (!a) continue;
        a.netPos.set(s.x, s.y, s.z);
        a.netYaw = s.yaw;
        a.pitch = s.pitch;
        a.hp = s.hp;
        if (s.role && a.role !== s.role) a.setRole(s.role);
        if (a.alive && !s.alive) spawnBurst(a.eyePos(new THREE.Vector3()), 0xffd23f, 26, 4.2);
        a.alive = s.alive;
        a.aiming = s.aim; a.crouching = s.crouch; a.moving = s.move; a.sprinting = s.sprint;
        if (a.isLocal) a.nextShotAt = Math.max(a.nextShotAt, 0); // reload bar handled locally on fire
      }
    } else if (msg.t === 'phase') {
      if (msg.phase === 'hunt') {
        game.phase = 'hunt';
        game.phaseEndsAt = nowS() + msg.endsIn;
        banner('NIGHT FALLS');
        centerMsg(game.mode === 'infected'
          ? 'Seekers released. Do not get infected.'
          : game.mode === 'oneshot'
            ? 'Seekers released. One hit eliminates.'
            : 'Seekers released. Hiders, fight back.', 3600);
        sfx.night();
      }
    } else if (msg.t === 'shot') {
      const shooter = game.actors.find(x => x.id === msg.from);
      if (shooter) {
        applyShotFx(shooter,
          new THREE.Vector3(msg.fx, msg.fy, msg.fz),
          new THREE.Vector3(msg.tx, msg.ty, msg.tz), msg.hit);
        shooter.nextShotAt = nowS() + shooter.gun.reload;
      }
      if (msg.victim) {
        const v = game.actors.find(x => x.id === msg.victim);
        if (v && msg.infected) {
          if (msg.victimRole) v.setRole(msg.victimRole);
          killFeed(`${shooter?.name || '?'} infected ${v.name}`);
          spawnBurst(v.eyePos(new THREE.Vector3()), 0x7CFC00, 30, 4.6);
        } else if (v && msg.killed) killFeed(`${shooter?.name || '?'} eliminated ${v.name}`);
      }
    } else if (msg.t === 'hitconfirm') {
      showHitmarker(msg.killed);
      msg.killed ? sfx.kill() : sfx.hit();
    } else if (msg.t === 'infected') {
      banner('YOU GOT INFECTED');
      centerMsg('You are a seeker now. Hunt the hiders.', 3600);
      sfx.infect(); damageFlash();
    } else if (msg.t === 'hurt') {
      sfx.hurt(); damageFlash();
    } else if (msg.t === 'end') {
      game.phase = 'end';
      game.winner = msg.winner;
      applyCoins(msg.lines, msg.total, msg.winner);
      showResults(msg.winner);
    }
  };
}

function buildGuestRoster(roster: any[]) {
  for (const a of game.actors) a.dispose();
  game.actors = [];
  roster.forEach((r, i) => {
    const a = new Actor(r.id, r.id === game.localId ? 'You' : r.name, r.isBot, i);
    a.isLocal = r.id === game.localId;
    a.setRole(r.role);
    a.setGun(gunById(r.gun));
    a.pos.set(r.x, 0, r.z);
    a.netPos.copy(a.pos);
    a.yaw = r.yaw; a.netYaw = r.yaw;
    a.hp = maxHpForMode(game.mode); a.alive = true;
    game.actors.push(a);
  });
}

// ============================== Main loop ==============================
let lastT = performance.now() / 1000;
let guestInputAt = 0;
let guestPendingFire = false;
let guestPendingJump = false;
function loop() {
  requestAnimationFrame(loop);
  const now = performance.now() / 1000;
  const dt = Math.min(0.05, now - lastT);
  lastT = now;

  const inGame = game.phase === 'hide' || game.phase === 'hunt' || game.phase === 'end';
  if (inGame) {
    const me = localActor();
    if (mode === 'guest') {
      // send input, predict own movement lightly, interpolate everyone
      const inp = readLocalInput();
      // don't lose fire/jump edges between 20Hz sends
      inp.fire = inp.fire || guestPendingFire;
      inp.jump = inp.jump || guestPendingJump;
      guestPendingFire = inp.fire;
      guestPendingJump = inp.jump;
      if (me) {
        me.input = inp;
        me.yaw = inp.yaw; me.pitch = inp.pitch;
        if (inp.fire && game.phase === 'hunt' && now >= me.nextShotAt) {
          me.nextShotAt = now + me.gun.reload;
          setTimeout(() => sfx.reload(), 260);
        }
      }
      if (now - guestInputAt > 1 / 20) {
        guestInputAt = now;
        net.send('host', { t: 'input', input: inp });
        guestPendingFire = false;
        guestPendingJump = false;
      }
      for (const a of game.actors) {
        const k = a.isLocal ? Math.min(1, dt * 10) : Math.min(1, dt * 12);
        a.pos.lerp(a.netPos, k);
        if (!a.isLocal) a.yaw = turnToward(a.yaw, a.netYaw, dt * 10);
      }
      if (game.phase === 'end') game.nightT = Math.max(0, game.nightT - dt / 4);
    } else {
      if (me) me.input = readLocalInput();
      simulate(dt);
    }
    for (const a of game.actors) a.updateVisual(dt, now, game.nightT, me);
    updateHUD();
  } else {
    // menu backdrop: slow day-night shimmer
    game.nightT = 0.12 + 0.1 * Math.sin(now * 0.11);
  }
  world.setNight(game.nightT);
  if (!$('menu').classList.contains('hidden')) {
    // Home screen covers the city: render only the character preview.
    renderPreview(dt);
    return;
  }
  updateCamera(dt);
  updateEffects(now, dt);
  renderer.render(scene, camera);
}

// ============================== Boot ==============================
(async () => {
  try {
    await loadAllModels();
    world = buildWorld(scene);
    wireUI();
    wireNet();
    setupTouch();
    initPreview();
    updateCoinLabels();
    setPickedRole(spinRole());
    $('loading').classList.add('hidden');
    spinRoulette();
    loop();
  } catch (err) {
    console.error(err);
    $('loading').innerHTML = '<p>Something failed to load.<br/>Please refresh the page.</p>';
  }
})();

// Debug/testing hooks (harmless in production)
(window as any).__ms = {
  game, save, startRound, net, spinRoulette, setMode: (m: GameMode) => { game.mode = m; renderModePicker(); },
  setPhaseEndsIn: (s: number) => { game.phaseEndsAt = nowS() + s; },
  actors: () => game.actors.map(a => ({ name: a.name, role: a.role, hp: a.hp, alive: a.alive, x: +a.pos.x.toFixed(1), z: +a.pos.z.toFixed(1), bot: a.isBot, state: a.bot.state })),
};
