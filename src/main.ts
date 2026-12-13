import './style.css';
import artCoins from './art-coins.png';
import homeArt from './art-home-left.jpg';
import shopStage from './art-shop-stage.jpg';
import shopBanner from './art-shop-banner.jpg';
import lobbyBanner from './art-lobby-banner.jpg';
import * as THREE from 'three';
import { loadAllModels, cloneModel, modelBBox } from './assets';
import { buildWorld, collideCircle, raycastWorld, hasLOS, litAmount, groundHeightAt, World } from './world';
import { buildSniper } from './guns';
import { buildOutfit, buildGear } from './gear';
import { RANGE_TARGETS, RANGE_RADIUS, rangePoints, streakBonus, rangeTargetPose, rangeDropAmount, rayDiscHit } from './range';
import { pickHideSpot, scoredHideSpots } from './hide';
import { aimDirection, scopedCameraPosition, scopedLookTarget } from './aim';
import {
  GUNS, GunDef, loadSave, storeSave, gunById, SaveData,
  gunStats, gunRarity, SKINS, EMOTES, SkinDef, skinById, emoteById, tryBuy,
  OUTFITS, GEAR, outfitById, gearById,
} from './data';
import {
  Settings, DEFAULT_SETTINGS, loadSettings, storeSettings,
  graphicsPreset,
} from './settings';
import { mapById, randomMapId } from './maps';
import { Net, NetMsg } from './net';
import { MODES, GameMode, modeById, maxHpForMode, damageForMode, shouldInfect, winnerFor, spinRole, spinSequence, assignSeekers } from './modes';

// ============================== DOM ==============================
const $ = (id: string) => document.getElementById(id)!;
const isTouch = matchMedia('(pointer: coarse)').matches || 'ontouchstart' in window;

// ============================== Save / audio ==============================
// Full generated sound design (Dawud: "Can you add sounds too").
// Everything is synthesized Web Audio — no audio files. Chain:
// SFX -> compressor -> out, with a generated-impulse reverb send for
// gunshot echo. MUSIC slider drives menu + night loops; SOUND slider
// drives every effect + ambience. Other players' shots are spatial:
// volume by distance, stereo pan by direction.
const save: SaveData = loadSave();
const settings: Settings = loadSettings();
let audioCtx: AudioContext | null = null;
let sfxGain: GainNode | null = null;
let musicGain: GainNode | null = null;
let nightMusicGain: GainNode | null = null;
let reverbSend: GainNode | null = null;
let noiseBuf: AudioBuffer | null = null;
function ensureAudio(): AudioContext | null {
  try {
    if (!audioCtx) {
      audioCtx = new (window.AudioContext || (window as any).webkitAudioContext)();
      const comp = audioCtx.createDynamicsCompressor();
      comp.threshold.value = -16; comp.ratio.value = 8;
      comp.connect(audioCtx.destination);
      sfxGain = audioCtx.createGain();
      sfxGain.gain.value = settings.sound;
      sfxGain.connect(comp);
      musicGain = audioCtx.createGain();
      musicGain.gain.value = settings.music * 0.5;
      musicGain.connect(comp);
      nightMusicGain = audioCtx.createGain();
      nightMusicGain.gain.value = 0;
      nightMusicGain.connect(comp);
      // generated impulse reverb (decaying noise) for shot echo
      const rate = audioCtx.sampleRate;
      const impulse = audioCtx.createBuffer(2, rate * 1.4, rate);
      for (let ch = 0; ch < 2; ch++) {
        const d = impulse.getChannelData(ch);
        for (let i = 0; i < d.length; i++) d[i] = (Math.random() * 2 - 1) * Math.pow(1 - i / d.length, 2.6);
      }
      const verb = audioCtx.createConvolver();
      verb.buffer = impulse;
      const verbOut = audioCtx.createGain();
      verbOut.gain.value = 0.5;
      verb.connect(verbOut).connect(sfxGain);
      reverbSend = audioCtx.createGain();
      reverbSend.gain.value = 1;
      reverbSend.connect(verb);
      noiseBuf = audioCtx.createBuffer(1, rate * 2, rate);
      const nd = noiseBuf.getChannelData(0);
      for (let i = 0; i < nd.length; i++) nd[i] = Math.random() * 2 - 1;
    }
    if (audioCtx.state === 'suspended') void audioCtx.resume();
    return audioCtx;
  } catch { return null; }
}
interface ToneOpts { slide?: number; delay?: number; pan?: number; verb?: number; }
function beep(freq: number, dur: number, type: OscillatorType, vol: number, opts: ToneOpts = {}) {
  if (settings.sound <= 0) return;
  try {
    if (!ensureAudio() || !audioCtx || !sfxGain) return;
    const t = audioCtx.currentTime + (opts.delay || 0);
    const o = audioCtx.createOscillator(), g = audioCtx.createGain();
    o.type = type; o.frequency.setValueAtTime(freq, t);
    if (opts.slide) o.frequency.exponentialRampToValueAtTime(Math.max(30, freq + opts.slide), t + dur);
    g.gain.setValueAtTime(vol, t);
    g.gain.exponentialRampToValueAtTime(0.001, t + dur);
    let out: AudioNode = g;
    if (opts.pan && audioCtx.createStereoPanner) {
      const p = audioCtx.createStereoPanner(); p.pan.value = Math.max(-1, Math.min(1, opts.pan));
      g.connect(p); out = p;
    }
    o.connect(g);
    out.connect(sfxGain);
    if (opts.verb && reverbSend) {
      const send = audioCtx.createGain(); send.gain.value = opts.verb;
      out.connect(send).connect(reverbSend);
    }
    o.start(t); o.stop(t + dur + 0.02);
  } catch { /* no audio */ }
}
interface NoiseOpts { delay?: number; pan?: number; verb?: number; type?: BiquadFilterType; q?: number; sweepTo?: number; }
function noiseBurst(dur: number, vol: number, freq: number, opts: NoiseOpts = {}) {
  if (settings.sound <= 0) return;
  try {
    if (!ensureAudio() || !audioCtx || !sfxGain || !noiseBuf) return;
    const t = audioCtx.currentTime + (opts.delay || 0);
    const src = audioCtx.createBufferSource(); src.buffer = noiseBuf; src.loop = true;
    src.playbackRate.value = 0.9 + Math.random() * 0.2;
    const f = audioCtx.createBiquadFilter();
    f.type = opts.type || 'lowpass'; f.frequency.setValueAtTime(freq, t);
    if (opts.q) f.Q.value = opts.q;
    if (opts.sweepTo) f.frequency.exponentialRampToValueAtTime(Math.max(40, opts.sweepTo), t + dur);
    const g = audioCtx.createGain();
    g.gain.setValueAtTime(vol, t);
    g.gain.exponentialRampToValueAtTime(0.001, t + dur);
    let out: AudioNode = g;
    if (opts.pan && audioCtx.createStereoPanner) {
      const p = audioCtx.createStereoPanner(); p.pan.value = Math.max(-1, Math.min(1, opts.pan));
      g.connect(p); out = p;
    }
    src.connect(f).connect(g);
    out.connect(sfxGain);
    if (opts.verb && reverbSend) {
      const send = audioCtx.createGain(); send.gain.value = opts.verb;
      out.connect(send).connect(reverbSend);
    }
    src.start(t, Math.random() * 1.5); src.stop(t + dur + 0.02);
  } catch { /* no audio */ }
}
const sfx = {
  // Big sniper crack: snap + body thump + long echo tail. Scoped is
  // tighter/brighter, unscoped booms more.
  shoot: (scoped = false) => {
    noiseBurst(0.09, 0.65, scoped ? 5200 : 3600, { type: 'highpass', verb: 0.5 });
    noiseBurst(0.34, 0.6, scoped ? 1100 : 800, { verb: 0.85, sweepTo: 180 });
    beep(scoped ? 170 : 130, 0.26, 'triangle', 0.42, { slide: -95, verb: 0.5 });
  },
  // Someone else's shot: distance volume + stereo direction + echo.
  farShoot: (dist: number, pan: number) => {
    const v = Math.max(0.03, 0.5 * Math.exp(-dist / 34));
    noiseBurst(0.3, v, dist > 42 ? 620 : 1500, { pan, verb: 1.1, sweepTo: 160 });
    beep(120, 0.22, 'triangle', v * 0.7, { slide: -60, pan, verb: 0.8 });
  },
  reload: () => { // bolt-action: lift, pull, push, lock
    noiseBurst(0.05, 0.16, 2600, { type: 'bandpass', q: 2 });
    noiseBurst(0.07, 0.2, 1500, { type: 'bandpass', q: 2, delay: 0.14, sweepTo: 700 });
    noiseBurst(0.06, 0.22, 1900, { type: 'bandpass', q: 2, delay: 0.34, sweepTo: 900 });
    beep(840, 0.05, 'square', 0.1, { delay: 0.46 });
  },
  dryClick: () => { noiseBurst(0.04, 0.14, 3200, { type: 'bandpass', q: 3 }); beep(1500, 0.035, 'square', 0.06); },
  hit: () => { beep(1560, 0.07, 'sine', 0.18); beep(2340, 0.05, 'sine', 0.1, { delay: 0.02 }); },
  kill: () => { beep(880, 0.1, 'square', 0.16); beep(1320, 0.16, 'square', 0.18, { delay: 0.08 }); beep(1760, 0.2, 'sine', 0.12, { delay: 0.16 }); },
  hurt: () => { beep(190, 0.18, 'sawtooth', 0.24, { slide: -80 }); noiseBurst(0.14, 0.2, 500); },
  coin: () => { beep(990, 0.09, 'sine', 0.2); beep(1480, 0.18, 'sine', 0.2, { delay: 0.09 }); },
  buy: () => { // cha-ching
    beep(1320, 0.08, 'square', 0.12); beep(1760, 0.1, 'square', 0.12, { delay: 0.07 });
    beep(2340, 0.22, 'sine', 0.16, { delay: 0.14 });
    noiseBurst(0.16, 0.08, 6000, { type: 'highpass', delay: 0.12 });
  },
  equip: () => { noiseBurst(0.06, 0.14, 2000, { type: 'bandpass', q: 2 }); beep(660, 0.08, 'triangle', 0.16, { delay: 0.05 }); beep(990, 0.1, 'triangle', 0.14, { delay: 0.12 }); },
  error: () => { beep(220, 0.14, 'square', 0.14); beep(185, 0.18, 'square', 0.14, { delay: 0.13 }); },
  click: () => { beep(720, 0.045, 'sine', 0.11); noiseBurst(0.03, 0.05, 3000, { type: 'bandpass', q: 2 }); },
  tick: (pitch = 1) => beep(1050 * pitch, 0.035, 'square', 0.07),
  lock: () => { beep(660, 0.1, 'square', 0.16); beep(990, 0.18, 'square', 0.16, { delay: 0.09 }); },
  reveal: (role: string) => {
    if (role === 'seeker') { beep(196, 0.4, 'sawtooth', 0.2, { verb: 0.6 }); beep(147, 0.55, 'sawtooth', 0.2, { delay: 0.16, verb: 0.7 }); }
    else { beep(523, 0.22, 'triangle', 0.22, { verb: 0.4 }); beep(784, 0.34, 'triangle', 0.22, { delay: 0.14, verb: 0.5 }); }
  },
  scopeIn: () => noiseBurst(0.22, 0.13, 500, { type: 'bandpass', q: 1.6, sweepTo: 3400 }),
  scopeOut: () => noiseBurst(0.2, 0.11, 3200, { type: 'bandpass', q: 1.6, sweepTo: 500 }),
  jump: () => noiseBurst(0.12, 0.07, 700, { sweepTo: 1400 }),
  land: () => { noiseBurst(0.13, 0.2, 420); beep(95, 0.12, 'sine', 0.18, { slide: -35 }); },
  footstep: (vol = 0.07, pan = 0) => noiseBurst(0.07, vol, 900 + Math.random() * 500, { type: 'bandpass', q: 1.1, pan }),
  rangeHit: (points: number, streak: number) => {
    const base = points >= 8 ? 1760 : points >= 5 ? 1320 : 990;
    beep(base, 0.12, 'sine', 0.2);
    beep(base * 1.5, 0.16, 'sine', 0.16, { delay: 0.06 });
    if (streak > 0 && streak % 3 === 0) {
      [1046, 1318, 1568].forEach((f, i) => beep(f, 0.16, 'triangle', 0.18, { delay: 0.12 + i * 0.08 }));
    }
  },
  hideStart: () => { beep(392, 0.2, 'triangle', 0.2); beep(523, 0.26, 'triangle', 0.2, { delay: 0.13 }); beep(659, 0.32, 'triangle', 0.18, { delay: 0.26 }); },
  sunsetWarn: () => { beep(740, 0.16, 'square', 0.13); beep(740, 0.16, 'square', 0.13, { delay: 0.24 }); },
  night: () => { // hunt-start sting + low alarm swell
    beep(392, 0.55, 'sine', 0.24, { verb: 0.8 });
    beep(311, 0.8, 'sine', 0.24, { delay: 0.35, verb: 0.9 });
    beep(98, 1.1, 'sawtooth', 0.14, { delay: 0.1, slide: 40, verb: 0.7 });
    noiseBurst(0.9, 0.06, 600, { type: 'bandpass', q: 2, sweepTo: 1800, verb: 0.8 });
  },
  win: () => [523, 659, 784, 1046, 1318].forEach((f, i) => beep(f, 0.34, 'triangle', 0.24, { delay: i * 0.14, verb: 0.4 })),
  lose: () => [392, 330, 262, 196].forEach((f, i) => beep(f, 0.38, 'triangle', 0.22, { delay: i * 0.19, verb: 0.4 })),
  payout: (n: number) => { for (let i = 0; i < Math.min(14, 4 + n); i++) beep(1180 + i * 70, 0.07, 'sine', 0.11, { delay: i * 0.07 }); },
  infect: () => { beep(300, 0.35, 'sawtooth', 0.2, { slide: 500, verb: 0.5 }); beep(150, 0.32, 'sawtooth', 0.16, { delay: 0.16, slide: -60, verb: 0.5 }); },
};

// ---- Music: menu loop (chord pad + melody + bass + hats) and a tense
// night-hunt pulse that crossfades in as night falls. Generated only.
let musicTimer: any = null;
let musicStep = 0;
const CHORDS = [[262, 330, 392], [220, 262, 330], [175, 220, 262], [196, 247, 294]]; // C Am F G
const BASS = [131, 110, 87, 98];
const MELODY = [523, 587, 659, 784, 659, 587, 523, 440, 523, 659, 587, 523, 440, 392, 440, 523];
function musicNote(freq: number, dur: number, vol: number, type: OscillatorType, dest: GainNode | null) {
  if (!audioCtx || !dest) return;
  const t = audioCtx.currentTime;
  const o = audioCtx.createOscillator(), g = audioCtx.createGain();
  o.type = type; o.frequency.value = freq;
  g.gain.setValueAtTime(0, t);
  g.gain.linearRampToValueAtTime(vol, t + 0.04);
  g.gain.exponentialRampToValueAtTime(0.001, t + dur);
  o.connect(g).connect(dest);
  o.start(t); o.stop(t + dur);
}
function musicHat(vol: number, dest: GainNode | null) {
  if (!audioCtx || !noiseBuf || !dest) return;
  const t = audioCtx.currentTime;
  const src = audioCtx.createBufferSource(); src.buffer = noiseBuf; src.loop = true;
  const f = audioCtx.createBiquadFilter(); f.type = 'highpass'; f.frequency.value = 7000;
  const g = audioCtx.createGain();
  g.gain.setValueAtTime(vol, t);
  g.gain.exponentialRampToValueAtTime(0.001, t + 0.05);
  src.connect(f).connect(g).connect(dest);
  src.start(t, Math.random()); src.stop(t + 0.07);
}
function startMusic() {
  if (musicTimer || !ensureAudio()) return;
  const tick = () => {
    if (settings.music > 0) {
      const bar = Math.floor(musicStep / 4) % CHORDS.length;
      if (musicStep % 4 === 0) {
        for (const f of CHORDS[bar]) musicNote(f, 2.6, 0.05, 'triangle', musicGain);
        musicNote(BASS[bar], 1.8, 0.09, 'sine', musicGain);
      }
      if (musicStep % 2 === 0) musicNote(MELODY[musicStep % MELODY.length], 0.55, 0.07, 'sine', musicGain);
      if (musicStep % 2 === 1) musicHat(0.025, musicGain);
      // night hunt pulse: low minor throb + sparse high pluck
      if (musicStep % 4 === 0) musicNote(73, 1.6, 0.16, 'sine', nightMusicGain);
      if (musicStep % 4 === 2) musicNote(110, 0.9, 0.1, 'triangle', nightMusicGain);
      if (musicStep % 8 === 6) musicNote(587, 0.7, 0.045, 'sine', nightMusicGain);
      if (musicStep % 2 === 0) musicHat(0.012, nightMusicGain);
    }
    musicStep++;
    musicTimer = setTimeout(tick, 460);
  };
  tick();
}

// ---- Ambience: day birds + city air, night crickets + wind, lamp hum.
// Gains crossfade with nightT every frame (cheap: a few nodes total).
let ambDayGain: GainNode | null = null;
let ambNightGain: GainNode | null = null;
let lampHumGain: GainNode | null = null;
let ambStarted = false;
function startAmbience() {
  if (ambStarted || !ensureAudio() || !audioCtx || !sfxGain || !noiseBuf) return;
  ambStarted = true;
  const mkLoop = (freq: number, type: BiquadFilterType, q: number) => {
    const src = audioCtx!.createBufferSource(); src.buffer = noiseBuf; src.loop = true;
    const f = audioCtx!.createBiquadFilter(); f.type = type; f.frequency.value = freq; f.Q.value = q;
    const g = audioCtx!.createGain(); g.gain.value = 0;
    src.connect(f).connect(g).connect(sfxGain!);
    src.start();
    return g;
  };
  ambDayGain = mkLoop(900, 'lowpass', 0.4);       // soft city air
  ambNightGain = mkLoop(420, 'bandpass', 0.7);    // wind
  const hum = audioCtx.createOscillator();
  hum.type = 'sawtooth'; hum.frequency.value = 120;
  const humFilter = audioCtx.createBiquadFilter();
  humFilter.type = 'lowpass'; humFilter.frequency.value = 320;
  lampHumGain = audioCtx.createGain(); lampHumGain.gain.value = 0;
  hum.connect(humFilter).connect(lampHumGain).connect(sfxGain);
  hum.start();
  // birds by day, crickets by night — scheduled chirps, gain-gated
  const chirp = () => {
    if (settings.sound > 0 && audioCtx) {
      const night = (window as any).__msNightT ?? 0;
      if (night < 0.45 && Math.random() < 0.75) {
        const f = 2400 + Math.random() * 1600;
        beep(f, 0.09, 'sine', 0.035 * (1 - night), { slide: 500 });
        if (Math.random() < 0.6) beep(f * 1.12, 0.08, 'sine', 0.03 * (1 - night), { slide: -400, delay: 0.14 });
      } else if (night >= 0.45) {
        for (let i = 0; i < 4; i++) beep(4300, 0.045, 'sine', 0.022 * night, { delay: i * 0.09 });
      }
    }
    setTimeout(chirp, 1400 + Math.random() * 3200);
  };
  chirp();
}
function updateAmbience(nightT: number, lampProximity: number) {
  (window as any).__msNightT = nightT;
  if (!audioCtx) return;
  const t = audioCtx.currentTime;
  ambDayGain?.gain.setTargetAtTime(0.028 * (1 - nightT), t, 0.4);
  ambNightGain?.gain.setTargetAtTime(0.05 * nightT, t, 0.4);
  lampHumGain?.gain.setTargetAtTime(0.02 * nightT * lampProximity, t, 0.25);
  if (nightMusicGain) {
    const hunt = (window as any).__msPhase === 'hunt' ? 1 : 0;
    nightMusicGain.gain.setTargetAtTime(settings.music * 0.55 * nightT * hunt, t, 0.8);
  }
  if (musicGain) {
    const hunt = (window as any).__msPhase === 'hunt' ? 0.35 : 1;
    musicGain.gain.setTargetAtTime(settings.music * 0.5 * hunt, t, 0.8);
  }
}
addEventListener('pointerdown', () => { ensureAudio(); startMusic(); startAmbience(); }, { passive: true });

function vibrate(pattern: number | number[]) {
  if (!settings.vibration) return;
  try { navigator.vibrate?.(pattern); } catch { /* unsupported */ }
}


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
// No map picking (Dawud, 2026-12-12): every round rolls a random map.
// The menu backdrop starts on a random one too.
let currentMap = randomMapId();
function rebuildWorld(mapId: string) {
  const def = mapById(mapId);
  if (world && def.id === currentMap) return;
  if (world) world.dispose();
  currentMap = def.id;
  world = buildWorld(scene, def.id);
  applyGraphics();
  world.setNight(game.nightT);
}
function applyGraphics() {
  const p = graphicsPreset(settings.graphics);
  renderer.setPixelRatio(Math.min(devicePixelRatio, p.pixelRatioCap));
  renderer.shadowMap.enabled = p.shadows;
  if (world?.sun) {
    const sz = p.shadowMapSize;
    if (world.sun.shadow.mapSize.x !== sz) {
      world.sun.shadow.mapSize.set(sz, sz);
      if (world.sun.shadow.map) { world.sun.shadow.map.dispose(); world.sun.shadow.map = null; }
    }
    world.sun.castShadow = p.shadows;
  }
  scene.traverse((o: any) => { if (o.isMesh && o.material) o.material.needsUpdate = true; });
  world?.setQuality(settings.graphics);
}
function applySettings() {
  if (sfxGain) sfxGain.gain.value = settings.sound;
  if (musicGain) musicGain.gain.value = settings.music * 0.5;
  applyGraphics();
  const ui = $('touchUI');
  ui.classList.toggle('lefthand', settings.controls === 'lefthand');
  ui.classList.toggle('big', settings.controls === 'big');
}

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

/** Procedural sniper rifle (src/guns.ts), barrel toward +Z. */
function buildGunGroup(gun: GunDef): THREE.Group {
  return buildSniper(gun);
}

/** Two-hand sniper hold: right hand on grip, left hand under handguard. */
function poseArms(root: THREE.Object3D, pitch: number) {
  // Arm bones extend sideways (T-pose): yaw swings them forward to the
  // rifle, roll drops them to chest height, pitch tracks the aim.
  root.traverse((o: any) => {
    if (o.name === 'arm-right') { o.rotation.order = 'YXZ'; o.rotation.set(-pitch * 0.8, 1.04, 0.46); }
    else if (o.name === 'arm-left') { o.rotation.order = 'YXZ'; o.rotation.set(-pitch * 0.8, -1.3, -0.3); }
  });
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
  rangeScore = 0;      // target-range bonus coins (seeker, hide phase)
  rangeHits = 0;
  rangeStreak = 0;
  // visuals
  group = new THREE.Group();
  body: THREE.Group;
  mixer: THREE.AnimationMixer;
  actions = new Map<string, THREE.AnimationAction>();
  curAnim = '';
  // Layered animation: legs play walk/idle/crouch while the upper body
  // always holds the sniper with both hands (holding-both clip, masked
  // to torso/arms/head). Full-body clips (emote/die) take over entirely.
  lowerActions = new Map<string, THREE.AnimationAction>();
  upperAction: THREE.AnimationAction | null = null;
  curLower = '';
  torsoBone: THREE.Object3D | null = null;
  torsoBaseRot = new THREE.Euler();
  torsoBasePos = new THREE.Vector3();
  headBone: THREE.Object3D | null = null;
  headBaseRot = new THREE.Euler();
  gunGroup = new THREE.Group();
  ring: THREE.Mesh;
  glint: THREE.Sprite;
  nameSprite: THREE.Sprite;
  flashlight: THREE.SpotLight;
  // net interpolation targets
  netPos = new THREE.Vector3();
  netYaw = 0;
  // Death freeze: captured the first frame the actor is dead so the
  // body lays still where it fell instead of following look/net yaw.
  deathYaw: number | null = null;
  deathPos = new THREE.Vector3();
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
    hideScore: 0,
    nextRelocateAt: 0,
    quietRelocate: false,
    skill: 0.75 + Math.random() * 0.45,
  };

  skin: SkinDef = SKINS[0];
  outfitId = 'none';
  gearId = 'none';
  emoteClip = '';
  constructor(id: string, name: string, isBot: boolean, charIdx: number, skin?: SkinDef, outfitId = 'none', gearId = 'none') {
    this.outfitId = outfitId;
    this.gearId = gearId;
    this.id = id; this.name = name; this.isBot = isBot;
    this.skin = skin || SKINS[charIdx % SKINS.length];
    const { group, animations } = cloneModel(this.skin.model);
    const bb = modelBBox(this.skin.model);
    const h = bb.max.y - bb.min.y;
    const s = 1.72 / h;
    group.scale.setScalar(s);
    group.position.y = -bb.min.y * s;
    brightenMaterials(group);
    if (this.skin.tint !== null) {
      const tintCol = new THREE.Color(this.skin.tint);
      group.traverse((o: any) => {
        if (o.isMesh && o.material?.color) o.material.color.multiply(tintCol);
      });
    }
    this.body = group;
    this.group.add(group);
    this.mixer = new THREE.AnimationMixer(group);
    for (const clip of animations) this.actions.set(clip.name, this.mixer.clipAction(clip));
    const masked = (clipName: string, bones: string[]) => {
      const src = animations.find(c => c.name === clipName);
      if (!src) return null;
      const clip = new THREE.AnimationClip(clipName + '-masked', src.duration,
        src.tracks.filter(t => bones.some(b => t.name.startsWith(b + '.'))));
      return this.mixer.clipAction(clip);
    };
    for (const n of ['idle', 'walk', 'sprint', 'crouch', 'jump', 'fall']) {
      const a = masked(n, ['root', 'leg-left', 'leg-right']);
      if (a) this.lowerActions.set(n, a);
    }
    this.upperAction = null; // arms are posed directly (poseArms) for a true two-hand hold
    group.traverse((o: any) => {
      if (o.name === 'torso') this.torsoBone = o;
      if (o.name === 'head') this.headBone = o;
    });
    if (this.torsoBone) {
      this.torsoBaseRot.copy(this.torsoBone.rotation);
      this.torsoBasePos.copy(this.torsoBone.position);
    }
    if (this.headBone) this.headBaseRot.copy(this.headBone.rotation);
    // outfit + gear ride the rig bones
    const outfit = buildOutfit(outfitById(outfitId));
    if (outfit.children.length && this.torsoBone) this.torsoBone.add(outfit);
    const gear = buildGear(gearById(gearId));
    if (gear.group.children.length) {
      let headBone: THREE.Object3D | null = null;
      group.traverse((o: any) => { if (o.name === 'head') headBone = o; });
      const attachTo = gear.attach === 'head' ? headBone : this.torsoBone;
      if (attachTo) (attachTo as THREE.Object3D).add(gear.group);
    }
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
    this.glint.position.set(0.24, 1.14, 0.55);
    this.group.add(this.glint);
    // seeker flashlight
    this.flashlight = new THREE.SpotLight(0xfff2cc, 0, 34, 0.42, 0.5, 1.2);
    this.flashlight.position.set(0, 1.15, 0);
    this.group.add(this.flashlight);
    this.group.add(this.flashlight.target);
    scene.add(this.group);
  }

  setGun(gun: GunDef) {
    this.gun = gun;
    this.gunGroup.clear();
    this.gunGroup.add(buildGunGroup(gun));
    // Held at chest/shoulder height in both hands, barrel forward —
    // the mini character's shoulders sit near y=0.74, so the old
    // y=1.32 floated the gun in front of the face.
    this.gunGroup.position.set(0.22, 0.95, 0.36);
    this.gunGroup.scale.setScalar(1.22);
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
    if (name === 'die') {
      // Fall once and stay down. The default looping made the body
      // repeatedly fall/get up — the "moving like crazy" death flail.
      next.setLoop(THREE.LoopOnce, 1);
      next.clampWhenFinished = true;
    }
    next.reset().setEffectiveWeight(1).fadeIn(fade).play();
    if (prev && prev !== next) prev.fadeOut(fade);
    this.curAnim = name;
  }

  eyePos(out = new THREE.Vector3()): THREE.Vector3 {
    return out.set(this.pos.x, this.pos.y + (this.crouching ? 1.05 : 1.55), this.pos.z);
  }
  aimDir(out = new THREE.Vector3()): THREE.Vector3 {
    const d = aimDirection(this.yaw, this.pitch);
    return out.set(d.x, d.y, d.z).normalize();
  }
  height(): number { return this.crouching ? 1.15 : 1.72; }

  updateVisual(dt: number, time: number, nightT: number, local: Actor | null) {
    if (this.alive) {
      this.deathYaw = null;
      this.group.position.copy(this.pos);
      this.group.rotation.y = this.yaw;
    } else {
      // Dead: lay still where they fell. Capture spot + facing once;
      // look input / net interpolation must not spin or slide the body.
      if (this.deathYaw === null) {
        this.deathYaw = this.yaw;
        this.deathPos.copy(this.pos);
        this.moving = false; this.sprinting = false;
        this.aiming = false; this.crouching = false;
        this.velY = 0;
      }
      // Settle to the ground if killed mid-jump, then stop completely.
      const gy = groundHeightAt(world, this.deathPos.x, this.deathPos.z);
      if (this.deathPos.y > gy) this.deathPos.y = Math.max(gy, this.deathPos.y - 9 * dt);
      this.group.position.copy(this.deathPos);
      this.group.rotation.y = this.deathYaw;
    }
    this.gunGroup.rotation.x = -this.pitch;
    const scopedLocal = this.isLocal && this.aiming &&
      (game.phase === 'hunt' || game.phase === 'hide');
    this.gunGroup.visible = this.alive && !scopedLocal;
    // hide own body while scoped so it never blocks the lens
    this.body.visible = !scopedLocal;
    const crouchDrop = this.crouching ? 0.3 : 0;
    const aimRaise = this.aiming ? 0.15 : 0;
    this.gunGroup.position.set(0.3, 0.95 + aimRaise - crouchDrop, 0.36);
    // Enemy name tags/rings must not give hiders away through cover:
    // teammates always show; enemies only with line of sight nearby.
    const sameTeam = !!local && local.role === this.role;
    const enemyVisible = !!local && !sameTeam && this.pos.distanceTo(local.pos) < 42
      && hasLOS(world, local.eyePos(new THREE.Vector3()), this.eyePos(new THREE.Vector3()));
    this.ring.visible = this.alive && (this.isLocal || sameTeam || enemyVisible || !local);
    this.nameSprite.visible = this.alive && !this.isLocal && (sameTeam || enemyVisible || !local);
    // animation state: full-body for emote/death, layered otherwise
    const fullBody = (this.emoteClip && this.alive) ? this.emoteClip : (!this.alive ? 'die' : '');
    if (fullBody) {
      this.playAnim(fullBody, 0.15);
      this.upperAction?.fadeOut(0.12);
      const low = this.lowerActions.get(this.curLower);
      if (low) low.fadeOut(0.12);
      this.curLower = '';
    } else {
      if (this.curAnim) {
        this.actions.get(this.curAnim)?.fadeOut(0.15);
        this.curAnim = '';
      }
      const airborne = this.pos.y > groundHeightAt(world, this.pos.x, this.pos.z) + 0.25;
      const lowerName = airborne ? (this.velY > 0.5 ? 'jump' : 'fall')
        : this.crouching ? 'crouch'
        : this.moving ? (this.sprinting ? 'sprint' : 'walk') : 'idle';
      if (lowerName !== this.curLower) {
        const next = this.lowerActions.get(lowerName) || this.lowerActions.get('idle');
        const prev = this.lowerActions.get(this.curLower);
        if (next) { next.reset().setEffectiveWeight(1).fadeIn(0.16).play(); }
        if (prev && prev !== next) prev.fadeOut(0.16);
        this.curLower = lowerName;
      }
      const low = this.lowerActions.get(this.curLower);
      if (low) low.timeScale = this.curLower === 'walk' || this.curLower === 'sprint' ? 1.3 : 1;
      // arms posed after mixer.update below
    }
    this.mixer.update(dt);
    if (!fullBody) {
      poseArms(this.body, this.pitch);
      // Lean the torso with aim pitch so the hold tracks the barrel.
      // ABSOLUTE from the rig base pose: the masked lower-body clips
      // have no torso track to reset it, so the old `+=` accumulated
      // every frame and characters somersaulted/spun on their own.
      if (this.torsoBone) {
        this.torsoBone.rotation.set(
          this.torsoBaseRot.x - this.pitch * 0.35,
          this.torsoBaseRot.y,
          this.torsoBaseRot.z,
        );
        this.torsoBone.position.copy(this.torsoBasePos);
      }
      if (this.headBone) this.headBone.rotation.copy(this.headBaseRot);
    }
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
interface Tracer { mesh: THREE.Mesh; until: number; }
const tracers: Tracer[] = [];
function spawnTracer(from: THREE.Vector3, to: THREE.Vector3, color: number) {
  // Glowing cylinder core (lines render 1px thin and look weak)
  const dir = new THREE.Vector3().subVectors(to, from);
  const len = Math.max(0.1, dir.length());
  const geo = new THREE.CylinderGeometry(0.035, 0.012, len, 7, 1, true);
  const mat = new THREE.MeshBasicMaterial({
    color, transparent: true, opacity: 0.9,
    blending: THREE.AdditiveBlending, depthWrite: false,
  });
  const mesh = new THREE.Mesh(geo, mat);
  mesh.position.copy(from).addScaledVector(dir, 0.5);
  mesh.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), dir.normalize());
  scene.add(mesh);
  tracers.push({ mesh, until: performance.now() / 1000 + 0.16 });
}
// Muzzle flash sprite + ejected shell casings + elimination shockwave
const flashSprite = new THREE.Sprite(new THREE.SpriteMaterial({
  map: glintTexture(), color: 0xffd98a, transparent: true, opacity: 0,
  blending: THREE.AdditiveBlending, depthWrite: false,
}));
flashSprite.scale.setScalar(1.15);
scene.add(flashSprite);
interface Shell { mesh: THREE.Mesh; vel: THREE.Vector3; spin: number; until: number; }
const shells: Shell[] = [];
function spawnShell(at: THREE.Vector3, right: THREE.Vector3) {
  const mesh = new THREE.Mesh(
    new THREE.CylinderGeometry(0.016, 0.016, 0.055, 6),
    new THREE.MeshStandardMaterial({ color: 0xd9a41f, roughness: 0.3, metalness: 0.8 }),
  );
  mesh.position.copy(at);
  scene.add(mesh);
  shells.push({
    mesh,
    vel: right.clone().multiplyScalar(1.1 + Math.random() * 0.5).add(new THREE.Vector3(0, 1.7, 0)),
    spin: 9 + Math.random() * 7,
    until: performance.now() / 1000 + 0.85,
  });
}
interface RingFx { mesh: THREE.Mesh; until: number; }
const ringFx: RingFx[] = [];
function spawnShockwave(at: THREE.Vector3, color: number) {
  const mesh = new THREE.Mesh(
    new THREE.RingGeometry(0.3, 0.52, 36),
    new THREE.MeshBasicMaterial({ color, transparent: true, opacity: 0.9, side: THREE.DoubleSide, depthWrite: false }),
  );
  mesh.rotation.x = -Math.PI / 2;
  mesh.position.set(at.x, Math.max(0.06, at.y - 1.1), at.z);
  scene.add(mesh);
  ringFx.push({ mesh, until: performance.now() / 1000 + 0.6 });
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
    (t.mesh.material as THREE.MeshBasicMaterial).opacity = Math.max(0, left / 0.16) * 0.9;
    if (left <= 0) { scene.remove(t.mesh); t.mesh.geometry.dispose(); tracers.splice(i, 1); }
  }
  (flashSprite.material as THREE.SpriteMaterial).opacity *= Math.pow(0.000001, dt * 2.2);
  for (let i = shells.length - 1; i >= 0; i--) {
    const sh = shells[i];
    sh.vel.y -= 9.5 * dt;
    sh.mesh.position.addScaledVector(sh.vel, dt);
    sh.mesh.rotation.x += sh.spin * dt;
    sh.mesh.rotation.z += sh.spin * 0.7 * dt;
    if (sh.until <= now) { scene.remove(sh.mesh); sh.mesh.geometry.dispose(); shells.splice(i, 1); }
  }
  for (let i = ringFx.length - 1; i >= 0; i--) {
    const r = ringFx[i];
    const f = 1 - Math.max(0, r.until - now) / 0.6;
    r.mesh.scale.setScalar(1 + f * 7);
    (r.mesh.material as THREE.MeshBasicMaterial).opacity = 0.9 * (1 - f);
    if (r.until <= now) { scene.remove(r.mesh); r.mesh.geometry.dispose(); ringFx.splice(i, 1); }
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
const HIDE_TIME = 35; // bigger arena: hiders need longer to reach far spots
const TOTAL_ACTORS = 6;
const SEEKERS = 2;

const game = {
  phase: 'menu' as Phase,
  phaseEndsAt: 0,
  nightT: 0,
  actors: [] as Actor[],
  localId: 'local',
  mode: 'nighthunt' as GameMode,
  winner: '' as '' | Role,
  startedAt: 0,
  lastBroadcast: 0,
  coinLines: [] as [string, number][],
  coinTotal: 0,
};
const net = new Net();
let sunsetWarned = false;
let mode: 'solo' | 'host' | 'guest' = 'solo';
const lobbyHumans = new Map<string, { name: string; pref: string; gun: string; skin: string; outfit: string; gear: string; ready: boolean }>();
let myReady = false;
let guestLobbyPlayers: { id: string; name: string; ready: boolean }[] = [];

function localActor(): Actor | null {
  return game.actors.find(a => a.id === game.localId) || null;
}
function nowS() { return performance.now() / 1000; }

// ============================== Roster / round setup (host) ==============================
function buildRoster() {
  for (const a of game.actors) a.dispose();
  game.actors = [];
  const humans: { id: string; name: string; pref: string; gun: string; skin: string; outfit: string; gear: string }[] = [
    { id: game.localId, name: 'You', pref: mode === 'solo' ? spinRole() : '', gun: save.equipped, skin: save.equippedSkin, outfit: save.equippedOutfit, gear: save.equippedGear },
  ];
  if (mode === 'host') {
    let i = 1;
    for (const [id, h] of lobbyHumans) humans.push({ id, name: h.name || `Friend ${i++}`, pref: '', gun: h.gun, skin: h.skin, outfit: h.outfit, gear: h.gear });
  }
  // decide seeker slots: honor prefs first, then fill
  const slots: { id: string; name: string; isBot: boolean; gun: string; skin: string; outfit: string; gear: string }[] = humans.map(h => ({ id: h.id, name: h.name, isBot: false, gun: h.gun, skin: h.skin, outfit: h.outfit, gear: h.gear }));
  const usedNames = new Set<string>();
  while (slots.length < TOTAL_ACTORS) {
    let name = BOT_NAMES[Math.floor(Math.random() * BOT_NAMES.length)];
    while (usedNames.has(name)) name = BOT_NAMES[Math.floor(Math.random() * BOT_NAMES.length)];
    usedNames.add(name);
    slots.push({ id: 'bot-' + slots.length, name, isBot: true, gun: GUNS[Math.floor(Math.random() * 3)].id, skin: SKINS[Math.floor(Math.random() * SKINS.length)].id, outfit: OUTFITS[Math.floor(Math.random() * OUTFITS.length)].id, gear: GEAR[Math.floor(Math.random() * GEAR.length)].id });
  }
  const seekerIds = assignSeekers(
    slots.map(s => ({ id: s.id, isBot: s.isBot, pref: humans.find(h => h.id === s.id)?.pref || '' })),
    SEEKERS,
  );
  slots.forEach((s, i) => {
    const a = new Actor(s.id, s.name, s.isBot, i, skinById(s.skin), s.outfit, s.gear);
    a.isLocal = s.id === game.localId;
    a.setRole(seekerIds.has(s.id) ? 'seeker' : 'hider');
    a.setGun(gunById(s.gun));
    game.actors.push(a);
  });
}

function startRound() {
  // Random map every round (solo, PLAY AGAIN, and host START all land
  // here). Host broadcasts the pick in the start message below so every
  // guest loads the identical map.
  rebuildWorld(randomMapId());
  resetRangeDrop();
  buildRoster();
  const hiders = game.actors.filter(a => a.role === 'hider');
  const seekers = game.actors.filter(a => a.role === 'seeker');
  hiders.forEach((a, i) => {
    a.pos.copy(world.hiderSpawns[i % world.hiderSpawns.length]);
    a.yaw = Math.random() * Math.PI * 2;
  });
  seekers.forEach((a, i) => {
    a.pos.set(world.seekerSpawn.x + (i - (seekers.length - 1) / 2) * 4.5, 0, world.seekerSpawn.z);
    a.yaw = Math.PI; // face into the city (-Z is yaw PI with our convention: dir=(sin,cos) -> (0,-1))
  });
  for (const a of game.actors) {
    a.hp = maxHpForMode(game.mode); a.alive = true; a.elims = 0; a.survivedSecs = 0;
    a.rangeScore = 0; a.rangeHits = 0; a.rangeStreak = 0; a.emoteClip = '';
    a.input = emptyInput(); a.nextShotAt = 0; a.velY = 0;
    a.bot.state = a.role === 'hider' ? 'toHide' : 'caged';
    a.bot.detect = 0; a.bot.seenId = '';
    a.bot.peekAt = 0; a.bot.nextRelocateAt = 0; a.bot.quietRelocate = false;
    a.netPos.copy(a.pos); a.netYaw = a.yaw;
  }
  // AI hiders pick genuinely concealed spots: scored on cover, darkness,
  // distance from the seeker range and escape routes, top-tier weighted
  // random, spread out from each other (see src/hide.ts).
  const takenSpots: THREE.Vector3[] = [];
  for (const a of game.actors) {
    if (a.isBot && a.role === 'hider') {
      const pick = pickHideSpot(world, { from: a.pos, avoid: takenSpots });
      a.bot.hideSpot.copy(pick.spot);
      a.bot.hideScore = Math.round(pick.total);
      takenSpots.push(pick.spot.clone());
    }
  }
  game.phase = 'hide';
  game.nightT = 0; // round ALWAYS starts in bright daytime
  // Role spinner runs first; the hide clock includes it, so nobody loses
  // hiding time while their role is being revealed.
  game.phaseEndsAt = nowS() + SPIN_SECS + HIDE_TIME;
  game.winner = '';
  sunsetWarned = false;
  game.startedAt = nowS();
  if (mode === 'host') {
    net.broadcast({ t: 'start', roster: rosterMsg(), phaseEndsIn: SPIN_SECS + HIDE_TIME, gameMode: game.mode, map: currentMap });
  }
  const me = localActor();
  hideAllScreens();
  showRoleSpinner(me?.role ?? 'hider', () => {
    showGameUI();
    sfx.hideStart();
    centerMsg(me?.role === 'seeker' ? 'TARGET RANGE: shoot targets for bonus coins.' : 'RUN AND HIDE. 35 seconds.', 4200);
  });
}

function rosterMsg() {
  return game.actors.map(a => ({ id: a.id, name: a.name, role: a.role, gun: a.gun.id, skin: a.skin.id, outfit: a.outfitId, gear: a.gearId, isBot: a.isBot, x: a.pos.x, z: a.pos.z, yaw: a.yaw }));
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

interface LastShot {
  at: number; shooterId: string; kind: 'hunt' | 'range' | 'predicted';
  origin: [number, number, number]; dir: [number, number, number];
  end: [number, number, number]; hit: boolean; centerDist: number | null;
}
let lastShot: LastShot | null = null;
function recordShot(kind: LastShot['kind'], shooter: Actor, origin: THREE.Vector3, dir: THREE.Vector3, end: THREE.Vector3, hit: boolean, centerDist: number | null = null) {
  lastShot = {
    at: nowS(), shooterId: shooter.id, kind,
    origin: [origin.x, origin.y, origin.z], dir: [dir.x, dir.y, dir.z],
    end: [end.x, end.y, end.z], hit, centerDist,
  };
}

function fireShot(shooter: Actor, origin: THREE.Vector3, dir: THREE.Vector3): boolean {
  const now = nowS();
  if (!shooter.alive || now < shooter.nextShotAt) return false;
  if (game.phase !== 'hunt') return false;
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
  recordShot('hunt', shooter, origin, dir, end, victim !== null);
  const muzzle = shooter.eyePos(new THREE.Vector3()).addScaledVector(dir, 0.7);
  muzzle.y -= 0.18;
  applyShotFx(shooter, muzzle, end, victim !== null);
  // bots hear the shot
  for (const a of game.actors) {
    if (a.isBot && a.alive && a.role !== shooter.role && a.pos.distanceTo(shooter.pos) < 62) {
      a.bot.lastSeenPos.copy(shooter.pos);
      a.bot.lastSeenAt = now;
      if (a.role === 'seeker') a.bot.state = 'investigate';
      else if (a.bot.state === 'hidden') a.bot.peekAt = now + 5 + Math.random() * 6;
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
        sfx.infect(); damageFlash(); vibrate([70, 60, 140]);
      }
      if (shooter.isLocal) { showHitmarker(true); sfx.kill(); vibrate(45); }
    } else {
      victim.hp -= damageForMode(game.mode, shooter.gun.damage);
      const killed = victim.hp <= 0;
      if (killed) {
        victim.hp = 0; victim.alive = false;
        shooter.elims++;
        killFeed(`${shooter.name} eliminated ${victim.name}`);
        spawnBurst(victim.eyePos(new THREE.Vector3()), 0xffd23f, 34, 4.6);
        spawnShockwave(victim.pos, 0xffd23f);
      }
      if (shooter.isLocal) { showHitmarker(killed); killed ? sfx.kill() : sfx.hit(); if (killed) vibrate(45); }
      if (victim.isLocal) { sfx.hurt(); damageFlash(); vibrate(90); }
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
  return true;
}

function applyShotFx(shooter: Actor, muzzle: THREE.Vector3, end: THREE.Vector3, hit: boolean) {
  spawnTracer(muzzle, end, shooter.gun.tracer);
  spawnBurst(end, hit ? 0xff5964 : 0xffe9a8, hit ? 18 : 10, 2.6);
  muzzleLight.position.copy(muzzle);
  muzzleLight.intensity = 30;
  flashSprite.position.copy(muzzle);
  (flashSprite.material as THREE.SpriteMaterial).opacity = 0.95;
  flashSprite.material.rotation = Math.random() * Math.PI;
  const dir = shooter.aimDir(new THREE.Vector3());
  spawnShell(muzzle.clone().addScaledVector(dir, -0.55), new THREE.Vector3(-dir.z, 0, dir.x));
  const me = localActor();
  const d = me ? me.pos.distanceTo(shooter.pos) : 0;
  if (shooter.isLocal) {
    sfx.shoot(shooter.aiming);
  } else if (me && d < 95) {
    // spatial: pan by direction relative to where I'm looking
    const to = new THREE.Vector3().subVectors(shooter.pos, me.pos);
    const ang = angleDiff(Math.atan2(to.x, to.z), look.yaw);
    sfx.farShoot(d, Math.sin(ang) * -0.85);
  }
}

// ============================== Seeker target range ==============================
// Moving targets on the cage backstop during the hide phase. Positions
// are deterministic from hide elapsed time (src/range.ts) so host and
// guests render identical targets; hits are host-authoritative.
const rangeGroup = new THREE.Group();
scene.add(rangeGroup);
const rangeMeshes: THREE.Group[] = [];
const rangeCooldownUntil = new Array(RANGE_TARGETS).fill(0);
// Hunt-start drop: walls/targets sink away over ~1s (world.setRangeDrop
// handles the structures + colliders; this group carries the targets).
let rangeDropStartedAt: number | null = null;
let rangeDropAmt = 0;
function resetRangeDrop() {
  rangeDropStartedAt = null;
  rangeDropAmt = 0;
  rangeGroup.position.y = 0;
  rangeGroup.visible = game.phase === 'hide';
  if (world) world.setRangeDrop(0);
}
function beginRangeDrop() {
  if (rangeDropStartedAt !== null) return;
  rangeDropStartedAt = nowS();
  updateRangeDrop();
}
function updateRangeDrop(now = nowS()) {
  if (rangeDropStartedAt === null) {
    rangeDropAmt = 0;
    rangeGroup.position.y = 0;
    if (world && world.rangeDrop !== 0) world.setRangeDrop(0);
    return;
  }
  rangeDropAmt = rangeDropAmount(now - rangeDropStartedAt);
  rangeGroup.position.y = -4.4 * rangeDropAmt;
  if (world) world.setRangeDrop(rangeDropAmt);
}
function buildRangeTargets() {
  if (rangeMeshes.length) return;
  const ringCols = [0xffffff, 0x2b9fff, 0xff5964, 0xffd23f];
  for (let i = 0; i < RANGE_TARGETS; i++) {
    const t = new THREE.Group();
    // wall mount: slider block + arm back to the backstop (no floating disc)
    const mountMat = new THREE.MeshStandardMaterial({ color: 0x8d94a6, roughness: 0.5, metalness: 0.5 });
    const arm = new THREE.Mesh(new THREE.CylinderGeometry(0.05, 0.05, 0.42, 8), mountMat);
    arm.rotation.x = Math.PI / 2;
    arm.position.z = -0.2;
    t.add(arm);
    const slider = new THREE.Mesh(new THREE.BoxGeometry(0.34, 0.34, 0.1), mountMat);
    slider.position.z = -0.42;
    t.add(slider);
    // concentric rings, bullseye in front
    const radii = [RANGE_RADIUS, RANGE_RADIUS * 0.72, RANGE_RADIUS * 0.45, RANGE_RADIUS * 0.2];
    radii.forEach((r, ri) => {
      const disc = new THREE.Mesh(new THREE.CircleGeometry(r, 26),
        new THREE.MeshStandardMaterial({ color: ringCols[ri], roughness: 0.55, side: THREE.DoubleSide }));
      disc.position.z = ri * 0.012;
      t.add(disc);
    });
    const rim = new THREE.Mesh(new THREE.TorusGeometry(RANGE_RADIUS, 0.028, 8, 30),
      new THREE.MeshStandardMaterial({ color: 0x23242c, roughness: 0.5 }));
    t.add(rim);
    rangeGroup.add(t);
    rangeMeshes.push(t);
  }
}
function hideElapsed(): number {
  return THREE.MathUtils.clamp(HIDE_TIME - (game.phaseEndsAt - nowS()), 0, HIDE_TIME);
}
function updateRangeTargets() {
  buildRangeTargets();
  const dropping = rangeDropStartedAt !== null && rangeDropAmt < 1;
  const show = (game.phase === 'hide' || dropping) && game.phase !== 'menu' && game.phase !== 'lobby';
  rangeGroup.visible = show;
  if (!show) return;
  const elapsed = hideElapsed();
  const now = nowS();
  for (let i = 0; i < RANGE_TARGETS; i++) {
    const pose = rangeTargetPose(i, elapsed);
    const mesh = rangeMeshes[i];
    mesh.position.set(pose.x, pose.y, pose.z);
    const cooling = now < rangeCooldownUntil[i];
    const pop = cooling ? 0.25 : 1;
    mesh.scale.setScalar(pop);
    mesh.rotation.z = cooling ? 0.7 : 0;
  }
}
function fireRange(shooter: Actor, origin: THREE.Vector3, dir: THREE.Vector3): boolean {
  const now = nowS();
  if (!shooter.alive || now < shooter.nextShotAt) return false;
  if (game.phase !== 'hide' || shooter.role !== 'seeker') return false;
  shooter.nextShotAt = now + shooter.gun.reload;
  const elapsed = hideElapsed();
  let bestIdx = -1;
  let bestDist = Infinity;
  let bestCenterDist = Infinity;
  for (let i = 0; i < RANGE_TARGETS; i++) {
    if (now < rangeCooldownUntil[i]) continue;
    const pose = rangeTargetPose(i, elapsed);
    const hit = rayDiscHit(origin, dir, pose, RANGE_RADIUS);
    if (hit && hit.dist < bestDist) {
      bestDist = hit.dist; bestIdx = i; bestCenterDist = hit.centerDist;
    }
  }
  const wallDist = raycastWorld(world, origin, dir, 60);
  if (wallDist < bestDist) { bestIdx = -1; bestCenterDist = Infinity; }
  const endDist = bestIdx >= 0 ? bestDist : Math.min(wallDist, 40);
  const end = origin.clone().addScaledVector(dir, endDist);
  recordShot('range', shooter, origin, dir, end, bestIdx >= 0, bestIdx >= 0 ? bestCenterDist : null);
  const muzzle = shooter.eyePos(new THREE.Vector3()).addScaledVector(dir, 0.7);
  muzzle.y -= 0.25;
  applyShotFx(shooter, muzzle, end, bestIdx >= 0);
  if (bestIdx >= 0) {
    const points = rangePoints(bestCenterDist);
    shooter.rangeStreak++;
    const bonus = streakBonus(shooter.rangeStreak);
    shooter.rangeHits++;
    shooter.rangeScore += points + bonus;
    rangeCooldownUntil[bestIdx] = now + 1.15;
    spawnBurst(end, points >= 8 ? 0xffd23f : 0x3ddc84, points >= 8 ? 22 : 13, 3);
    if (shooter.isLocal) {
      showHitmarker(points >= 8);
      sfx.rangeHit(points, shooter.rangeStreak);
      if (bonus > 0) centerMsg(`STREAK BONUS +${bonus}`, 1300);
      updateRangeHud();
    }
    if (mode === 'host') {
      net.broadcast({
        t: 'rangehit', id: shooter.id, idx: bestIdx, points, bonus,
        total: shooter.rangeScore, hits: shooter.rangeHits, streak: shooter.rangeStreak,
      });
    }
  } else {
    shooter.rangeStreak = 0;
    if (mode === 'host' && !shooter.isLocal) net.send(shooter.id, { t: 'rangemiss' });
    if (shooter.isLocal) updateRangeHud();
  }
  return true;
}

/** Where a shot from origin along dir lands (for crosshair/laser/prediction). */
function shotImpact(shooter: Actor, origin: THREE.Vector3, dir: THREE.Vector3): { dist: number; end: THREE.Vector3; hit: boolean; centerDist: number | null } {
  const maxDist = game.phase === 'hide' ? 60 : 220;
  let best = raycastWorld(world, origin, dir, maxDist);
  let hit = false;
  let centerDist: number | null = null;
  if (game.phase === 'hide' && shooter.role === 'seeker') {
    const elapsed = hideElapsed();
    const now = nowS();
    for (let i = 0; i < RANGE_TARGETS; i++) {
      if (now < rangeCooldownUntil[i]) continue;
      const pose = rangeTargetPose(i, elapsed);
      const disc = rayDiscHit(origin, dir, pose, RANGE_RADIUS);
      if (disc && disc.dist < best) { best = disc.dist; hit = true; centerDist = disc.centerDist; }
    }
  } else if (game.phase === 'hunt') {
    for (const a of game.actors) {
      if (a === shooter || !a.alive || a.role === shooter.role) continue;
      const d = rayActorHit(origin, dir, a);
      if (d < best) { best = d; hit = true; }
    }
  }
  const dist = Math.min(Number.isFinite(best) ? best : 160, 160);
  return { dist, end: origin.clone().addScaledVector(dir, dist), hit, centerDist };
}

function updateRangeHud() {
  const me = localActor();
  const el = document.getElementById('rangeHud');
  if (!el || !me) return;
  const show = game.phase === 'hide' && me.role === 'seeker';
  el.classList.toggle('hidden', !show);
  if (show) {
    el.innerHTML = `TARGET RANGE&nbsp; <b>${me.rangeHits} hits</b> · <b>+${me.rangeScore} coins</b>` +
      (me.rangeStreak >= 2 ? ` · streak x${me.rangeStreak}` : '');
  }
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
    if (a.rangeScore > 0) lines.push([`Target range x${a.rangeHits}`, a.rangeScore]);
    if (a.role === 'hider') {
      const surviveBonus = a.alive ? 50 : Math.floor(a.survivedSecs / 30) * 10;
      if (surviveBonus > 0) lines.push([a.alive ? 'Survived till sunrise' : 'Survival time', surviveBonus]);
    }
    const total = lines.reduce((s, [, v]) => s + v, 0);
    awards.set(a.id, { lines, total });
  }
  const mine = awards.get(game.localId);
  if (mine) applyCoins(mine.lines, mine.total, winner);
  // winners celebrate with their equipped emote
  for (const a of game.actors) {
    if (a.alive && a.role === winner && !a.isBot) a.emoteClip = emoteById(save.equippedEmote).clip;
  }
  const meNow = localActor();
  if (meNow && meNow.role === winner) vibrate([60, 50, 60, 50, 140]);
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
    beginRangeDrop(); // walls drop, range disappears, seekers released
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
  if (game.phase === 'hide' && game.phaseEndsAt - now < 6.2 && !sunsetWarned) {
    sunsetWarned = true;
    sfx.sunsetWarn();
    centerMsg('Sunset… seekers release soon.', 2400);
  }
  if (game.phase === 'hide') {
    const left = game.phaseEndsAt - now;
    game.nightT = THREE.MathUtils.clamp(1 - left / 6, 0, 1) * 0.85;
  } else if (game.phase === 'hunt') {
    // Time-based (not per-frame) so low FPS can't delay nightfall:
    // sunset finish 0.85 -> full night over first 4s, sunrise last 6s.
    const left = game.phaseEndsAt - now;
    const elapsed = modeById(game.mode).huntTime - left;
    game.nightT = left < 6 ? left / 6 : Math.min(1, 0.85 + Math.max(0, elapsed) / 4 * 0.15);
  } else if (game.phase === 'end') {
    game.nightT = Math.max(0, game.nightT - dt / 4);
  }

  for (const a of game.actors) {
    if (!a.alive) { a.moving = false; a.sprinting = false; a.aiming = false; continue; }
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
  a.aiming = inp.aim && (game.phase === 'hunt' || game.phase === 'hide');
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
    // Sub-step + collide each step: a sprint frame moves ~0.37m, enough
    // to tunnel through thin fences/barriers in one push-out.
    const steps = Math.max(1, Math.ceil(wish.length() / 0.16));
    const stepVec = wish.clone().divideScalar(steps);
    for (let i = 0; i < steps; i++) {
      a.pos.add(stepVec);
      collideCircle(world, a.pos, 0.42, a.pos.y);
    }
  }
  // jump / gravity (height-aware: rooftops, ramps, Moon Base gravity)
  const groundY = groundHeightAt(world, a.pos.x, a.pos.z);
  const grounded = a.pos.y <= groundY + 0.02;
  if (inp.jump && grounded && !caged) {
    a.velY = world.gravity < 0.8 ? 5.6 : 5.2;
    if (a.isLocal) sfx.jump();
  }
  if (!grounded || a.velY > 0) {
    a.velY -= 14 * world.gravity * dt;
    a.pos.y += a.velY * dt;
    const gy = groundHeightAt(world, a.pos.x, a.pos.z);
    if (a.pos.y <= gy) {
      if (a.isLocal && a.velY < -4.5) sfx.land();
      a.pos.y = gy; a.velY = 0;
    }
  } else if (groundY > a.pos.y) {
    a.pos.y = groundY; // walked up a ramp / step
  }
  collideCircle(world, a.pos, 0.42, a.pos.y);
  if (caged) {
    a.pos.x = THREE.MathUtils.clamp(a.pos.x, -7.6, 7.6);
    a.pos.z = THREE.MathUtils.clamp(a.pos.z, 50.1, 58.7);
  }
  // firing (bots + guest inputs on the host; the local player's own
  // press fires instantly in requestLocalFire, never through here)
  if (inp.fire) {
    inp.fire = false;
    const origin = a.eyePos(new THREE.Vector3());
    const dir = a.aimDir(new THREE.Vector3());
    let fired = false;
    if (game.phase === 'hunt') fired = fireShot(a, origin, dir);
    else if (game.phase === 'hide' && a.role === 'seeker') fired = fireRange(a, origin, dir);
    else if (a.isLocal && game.phase === 'hide') centerMsg('Guns unlock at night. Keep hiding.', 1400);
    if (fired && a.isLocal) setTimeout(() => sfx.reload(), 260);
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
/** Move toward a target, routing via ramp waypoints for rooftops. */
function botNavigate(a: Actor, target: THREE.Vector3, dt: number, sprint = false): number {
  const targetRoof = target.y > 1.5;
  const onRoof = a.pos.y > 1.5;
  if (targetRoof !== onRoof && world.roofAccess.length) {
    // pick the access whose spot is nearest the roof end of the trip
    const roofPoint = targetRoof ? target : a.pos;
    let best = world.roofAccess[0];
    let bestD = Infinity;
    for (const ra of world.roofAccess) {
      const d = ra.spot.distanceTo(roofPoint);
      if (d < bestD) { bestD = d; best = ra; }
    }
    if (targetRoof) {
      // ground -> ramp base -> roof top -> spot
      if (a.pos.y < 0.4 && a.pos.distanceTo(best.base) > 1.3) {
        botMoveToward(a, best.base, dt, sprint);
        return a.pos.distanceTo(target);
      }
      if (a.pos.distanceTo(best.top) > 0.9) {
        botMoveToward(a, best.top, dt, false);
        return a.pos.distanceTo(target);
      }
    } else {
      // roof -> ramp top -> base -> ground target
      if (a.pos.distanceTo(best.top) > 0.9 && a.pos.y > 0.4) {
        botMoveToward(a, best.top, dt, false);
        return a.pos.distanceTo(target);
      }
      if (a.pos.y > 0.4 || a.pos.distanceTo(best.base) > 1.3) {
        botMoveToward(a, best.base, dt, sprint);
        return a.pos.distanceTo(target);
      }
    }
  }
  return botMoveToward(a, target, dt, sprint);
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
  let range = 30 + lit * 40; // dark = hard to spot, lit = easy
  if (target.crouching && !target.moving) range *= 0.7; // frozen in cover
  if (target.aiming) range *= 1.18; // scope glint gives them away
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

/** Send an AI hider to a new scored spot, away from the threat. */
function relocateHider(a: Actor, threat: Actor | null, now: number, quiet: boolean) {
  const avoid = game.actors
    .filter(e => e !== a && e.isBot && e.role === 'hider' && e.alive)
    .map(e => e.bot.hideSpot.clone());
  const pick = pickHideSpot(world, {
    from: a.pos,
    avoid,
    threat: threat?.pos,
    minThreatDist: quiet ? 24 : 32,
    exclude: a.bot.hideSpot,
  });
  a.bot.hideSpot.copy(pick.spot);
  a.bot.hideScore = Math.round(pick.total);
  a.bot.state = 'flee';
  a.bot.quietRelocate = quiet;
  a.bot.peekAt = now + 6 + Math.random() * 7;
  a.bot.nextRelocateAt = now + 22 + Math.random() * 14;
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
      const d = botNavigate(a, b.hideSpot, dt, true);
      a.input.crouch = d < 2.4;
      if (d < 1.2) {
        botStop(a);
        if (b.state !== 'hidden') {
          b.state = 'hidden';
          b.peekAt = now + 7 + Math.random() * 8;
          b.nextRelocateAt = now + 24 + Math.random() * 16;
        }
      }
    } else {
      // Seeker bots use the target range too — aim at a moving target
      // and fire now and then (host scores it like a human).
      botStop(a);
      a.input.crouch = false;
      a.input.aim = true;
      const idx = Math.abs(Math.floor(a.pos.x * 10)) % RANGE_TARGETS;
      const pose = rangeTargetPose(idx, hideElapsed());
      const eye = a.eyePos(new THREE.Vector3());
      const to = new THREE.Vector3(pose.x - eye.x, pose.y - eye.y, pose.z - eye.z);
      const dist = to.length();
      a.input.yaw = turnToward(a.input.yaw, Math.atan2(to.x, to.z), dt * 3.2);
      a.input.pitch += THREE.MathUtils.clamp(Math.asin(to.y / dist) - a.input.pitch, -dt * 3, dt * 3);
      if (now >= a.nextShotAt && now >= b.aimUntil && Math.random() < dt * 0.55) {
        a.input.yaw += (Math.random() - 0.5) * 0.035;
        a.input.pitch += (Math.random() - 0.5) * 0.035;
        a.input.fire = true;
        b.aimUntil = now + 0.7 + Math.random() * 0.9;
      }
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
      if (d > 15) botNavigate(a, target.pos, dt, false);
      else botStop(a);
      a.input.crouch = d > 22;
      botAimAndShoot(a, target, dt, now);
      return;
    }
    a.input.aim = false;
    a.input.crouch = false;
    if (b.state === 'investigate' && now - b.lastSeenAt < 14) {
      const d = botNavigate(a, b.lastSeenPos, dt, true);
      if (d < 2.5) { b.state = 'patrol'; b.repathAt = 0; }
      return;
    }
    // patrol
    if (now >= b.repathAt || a.pos.distanceTo(b.target) < 2) {
      b.target.copy(world.patrolPoints[Math.floor(Math.random() * world.patrolPoints.length)]);
      // bias patrol toward hiding areas sometimes
      if (Math.random() < 0.45) b.target.copy(pickHideSpot(world, { from: a.pos }).spot);
      b.repathAt = now + 9 + Math.random() * 6;
    }
    botNavigate(a, b.target, dt, Math.random() < 0.5);
    return;
  }

  // ---- hider bot ----
  const threat = enemies
    .filter(e => botCanSee(a, e, now) || a.pos.distanceTo(e.pos) < 9)
    .sort((x, y) => a.pos.distanceTo(x.pos) - a.pos.distanceTo(y.pos))[0];
  const recentlyHurt = now - a.lastHurtAt < 2.5;
  const threatDist = threat ? a.pos.distanceTo(threat.pos) : Infinity;
  const threatSeesMe = !!threat && botCanSee(threat, a, now);
  const threatLooking = !!threat && threatDist < 55
    && Math.abs(angleDiff(Math.atan2(a.pos.x - threat.pos.x, a.pos.z - threat.pos.z), threat.yaw)) < 0.38
    && hasLOS(world, threat.eyePos(new THREE.Vector3()), a.eyePos(new THREE.Vector3()));

  if (b.state === 'flee') {
    // Quiet relocate = crouch-walk in shadow; urgent flee = sprint.
    const urgent = !b.quietRelocate || recentlyHurt || threatDist < 10;
    const d = botNavigate(a, b.hideSpot, dt, urgent);
    a.input.aim = false;
    a.input.crouch = !urgent || d < 2.2;
    if (d < 1.4) {
      botStop(a);
      b.state = 'hidden';
      b.quietRelocate = false;
      b.peekAt = Math.max(b.peekAt, now + 6 + Math.random() * 7);
    }
    return;
  }
  // Shot/hurt or a seeker right on top of them: sprint to a far scored spot.
  if (threat && (recentlyHurt || threatDist < 7.5)) {
    relocateHider(a, threat, now, false);
    return;
  }
  // Seeker near or looking their way: freeze crouched, no aiming
  // (aiming = scope glint = spotted). Movement is what gets hiders caught.
  if (threat && (threatDist < 19 || threatLooking)) {
    botStop(a);
    a.input.aim = false;
    a.input.crouch = true;
    // Fight back only when cornered, close, and the peek timer allows —
    // one shot, then slip away to a new spot.
    if (threatDist < 15 && botCanSee(a, threat, now) && now >= b.peekAt && now >= b.aimUntil) {
      botAimAndShoot(a, threat, dt, now);
      if (a.input.fire) {
        b.peekAt = now + 9 + Math.random() * 8;
        relocateHider(a, threat, now, threatDist > 10);
      }
    }
    return;
  }
  // Shot at recently (heard nearby fire) or spot gone stale: relocate
  // quietly while no seeker is watching.
  const heardShots = now - b.lastSeenAt < 1.2 && b.lastSeenPos.distanceTo(a.pos) < 26;
  if ((heardShots && !threatSeesMe) || (now >= b.nextRelocateAt && b.nextRelocateAt > 0 && threatDist > 30)) {
    relocateHider(a, threat, now, true);
    return;
  }
  // Stay hidden: crouched, still, slow watch sweep. No glint.
  botStop(a);
  a.input.aim = false;
  a.input.crouch = true;
  a.input.yaw += Math.sin(now * 0.32 + a.pos.z) * dt * 0.22;
  if (a.pos.distanceTo(b.hideSpot) > 2.5) {
    const d = botNavigate(a, b.hideSpot, dt, false);
    a.input.crouch = d < 2.4;
    if (d < 1.4) b.state = 'hidden';
  }
}

// ============================== Local input ==============================
const keys = new Set<string>();
const look = { yaw: Math.PI, pitch: 0 };
let aiming = false;
let crouchToggle = false;
let jumpQueued = false;
let guestInputAt = 0;
let guestPendingJump = false;
let lastDryClick = 0;
let predictedShotAt = -99;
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
  const sens = (aiming ? 0.0011 : 0.0023) * settings.sensitivity;
  look.yaw -= e.movementX * sens;
  look.pitch = THREE.MathUtils.clamp(look.pitch - e.movementY * sens, -1.25, 1.25);
});
document.addEventListener('mousedown', (e) => {
  if (isTouch) return; // touch uses touchstart; ignore synthesized mouse
  const locked = document.pointerLockElement === canvas;
  if (!locked && e.target !== canvas) return;
  // Fire on press-down, synchronously — never on click/release, never
  // queued for the next frame. (The click that follows still grabs
  // pointer lock via the canvas click handler above.)
  if (e.button === 0) requestLocalFire();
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
        const sens = (aiming ? 0.0028 : 0.005) * settings.sensitivity;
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
  bindBtn('btnFire', () => { requestLocalFire(); }); // touchstart = instant shot
  bindBtn('btnAim', () => {
    aiming = !aiming;
    $('btnAim').classList.toggle('on', aiming);
  });
  bindBtn('btnJump', () => { jumpQueued = true; });
  bindBtn('btnCrouch', () => { crouchToggle = !crouchToggle; });
}

function currentLocalInput(fire = false): InputState {
  let mx = 0, mz = 0;
  if (keys.has('KeyW') || keys.has('ArrowUp')) mz += 1;
  if (keys.has('KeyS') || keys.has('ArrowDown')) mz -= 1;
  if (keys.has('KeyD') || keys.has('ArrowRight')) mx += 1;
  if (keys.has('KeyA') || keys.has('ArrowLeft')) mx -= 1;
  if (joy.active) { mx = joy.x; mz = -joy.y; }
  const sprint = keys.has('ShiftLeft') || keys.has('ShiftRight') || (joy.active && Math.hypot(joy.x, joy.y) > 0.92);
  const inp: InputState = {
    mx, mz, yaw: look.yaw, pitch: look.pitch,
    aim: aiming, fire, jump: jumpQueued,
    crouch: crouchToggle || keys.has('ControlLeft'), sprint,
  };
  jumpQueued = false;
  return inp;
}
function readLocalInput(): InputState {
  return currentLocalInput(false);
}

/**
 * Instant fire: called directly from touchstart (FIRE button) and
 * mousedown (left button). The shot leaves in the same event handler —
 * no frame queue, no release/click wait, no animation gate. Bolt/reload
 * timing between shots is unchanged; holding FIRE does not auto-repeat
 * (one shot per press, bolt-action).
 */
function requestLocalFire(): boolean {
  if (spinnerActive) return false;
  const me = localActor();
  if (!me || !me.alive) return false;
  if (game.phase !== 'hunt' && game.phase !== 'hide') return false;
  // Sync the actor to the exact look state at press time so the shot
  // ray is the crosshair/reticle ray right now, not last frame's.
  me.yaw = look.yaw;
  me.pitch = THREE.MathUtils.clamp(look.pitch, -1.25, 1.25);
  me.crouching = crouchToggle || keys.has('ControlLeft');
  me.aiming = aiming && (game.phase === 'hunt' || game.phase === 'hide');
  if (game.phase === 'hide' && me.role !== 'seeker') {
    centerMsg('Guns unlock at night. Keep hiding.', 1400);
    return false;
  }
  const now = nowS();
  if (now < me.nextShotAt) {
    if (now - lastDryClick > 0.22) { lastDryClick = now; sfx.dryClick(); }
    return false;
  }
  const origin = me.eyePos(new THREE.Vector3());
  const dir = me.aimDir(new THREE.Vector3());
  if (mode === 'guest') {
    // Send the fire input to the host immediately (not on the 20Hz
    // input tick) and predict the local tracer/sound in the same
    // instant; the host still confirms the actual hit.
    const inp = currentLocalInput(true);
    me.input = inp;
    net.send('host', { t: 'input', input: inp });
    guestInputAt = now;
    me.nextShotAt = now + me.gun.reload;
    predictedShotAt = now;
    const impact = shotImpact(me, origin, dir);
    recordShot('predicted', me, origin, dir, impact.end, impact.hit, impact.centerDist);
    const muzzle = origin.clone().addScaledVector(dir, 0.7);
    muzzle.y -= game.phase === 'hide' ? 0.25 : 0.18;
    applyShotFx(me, muzzle, impact.end, impact.hit);
    setTimeout(() => sfx.reload(), 260);
    return true;
  }
  const fired = game.phase === 'hunt' ? fireShot(me, origin, dir) : fireRange(me, origin, dir);
  if (fired) setTimeout(() => sfx.reload(), 260);
  return fired;
}

/** Sniper scope overlay + HUD chrome fade, in sync with the FOV zoom. */
let wasScoped = false;
function setScoped(on: boolean) {
  if (on !== wasScoped) {
    wasScoped = on;
    if (game.phase === 'hunt' || game.phase === 'hide') on ? sfx.scopeIn() : sfx.scopeOut();
  }
  $('scope').classList.toggle('on', on);
  $('hud').classList.toggle('scoped', on);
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
  // Landscape FOV: wider screens get a slightly wider view.
  const baseFov = innerWidth / innerHeight > 1.6 ? 68 : 62;
  const targetFov = aiming && me.alive && (game.phase === 'hunt' || game.phase === 'hide') ? baseFov / me.gun.zoom : baseFov;
  camFov += (targetFov - camFov) * Math.min(1, dt * 12);
  if (Math.abs(camera.fov - camFov) > 0.05) { camera.fov = camFov; camera.updateProjectionMatrix(); }
  const scoped = aiming && me.alive && (game.phase === 'hunt' || game.phase === 'hide');
  setScoped(scoped);
  $('crosshair').style.opacity = scoped ? '0' : '1';

  const head = me.eyePos(new THREE.Vector3());
  const aim = aimDirection(look.yaw, look.pitch);
  const dir = new THREE.Vector3(aim.x, aim.y, aim.z);
  if (scoped) {
    // True scope view: camera ON the shot line (eye -> aim direction),
    // looking straight down it. The reticle's red center dot is screen
    // center, so scoped shots land exactly on the dot at any range.
    // (The old over-the-shoulder offset made the reticle lie by ~0.55m.)
    const pos = scopedCameraPosition(head, dir);
    const target = scopedLookTarget(head, dir);
    camera.position.set(pos.x, pos.y, pos.z);
    camera.lookAt(target.x, target.y, target.z);
  } else if (aiming && me.alive) {
    // Aiming without the scope overlay (end phase): over the
    // shoulder, but converged on the exact impact point so the
    // crosshair still tells the truth.
    const right = new THREE.Vector3(-dir.z, 0, dir.x).normalize();
    camera.position.copy(head).addScaledVector(right, 0.55).addScaledVector(dir, -1.1);
    camera.position.y += 0.12;
    camera.lookAt(shotImpact(me, head, dir).end);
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
    // Converge on the exact impact point: crosshair center = where
    // the shot will land, even from the third-person camera.
    camera.lookAt(shotImpact(me, head, dir).end);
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
  const show = aiming && me.alive && me.gun.laser && (game.phase === 'hunt' || game.phase === 'hide');
  laserLine.visible = show;
  laserDot.visible = show;
  if (!show) return;
  const end = shotImpact(me, head, dir).end;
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
// Home screen hero art: cropped from Dawud's ChatGPT design image.
($('heroArt') as HTMLImageElement).src = homeArt;
($('shopStage') as HTMLImageElement).src = shopStage;
($('shopBanner') as HTMLImageElement).src = shopBanner;
($('lobbyBanner') as HTMLImageElement).src = lobbyBanner;
function updateCoinLabels() {
  const html = `${COIN_SVG}<span>${save.coins}</span>`;
  for (const id of ['menuCoins', 'shopCoins', 'settingsCoins', 'customCoins', 'coinHud']) {
    const el = document.getElementById(id);
    if (el) el.innerHTML = html;
  }
  $('menuRecord').textContent = `${save.wins} wins / ${save.games} games`;
}
const SCREEN_IDS = ['menu', 'shop', 'lobby', 'settings', 'customize', 'how', 'results'];
function hideAllScreens() {
  for (const id of SCREEN_IDS) $(id).classList.add('hidden');
  stopPreviews();
}
function openScreen(id: string) {
  hideAllScreens();
  $(id).classList.remove('hidden');
  updateCoinLabels();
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
  hideAllScreens();
  $('hud').classList.remove('hidden');
  if (isTouch) $('touchUI').classList.remove('hidden');
  aiming = false;
  setScoped(false);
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
  $('roleSpin').classList.add('hidden');
  spinnerActive = false;
  openScreen('menu');
  setScoped(false);
  if (document.pointerLockElement) document.exitPointerLock();
  updateCoinLabels();
}
function showResults(winner: Role) {
  setScoped(false);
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
    setTimeout(() => sfx.payout(Math.floor(game.coinTotal / 25)), 450);
  }, 1400);
}

// ============================== 3D previews (shop / customize) ==============================
// Small dedicated renderer per preview panel: spotlight pedestal, slowly
// rotating Kenney gun or character. Runs only while its screen is open.
class Preview {
  renderer: THREE.WebGLRenderer;
  scene = new THREE.Scene();
  camera: THREE.PerspectiveCamera;
  holder = new THREE.Group();
  mixer: THREE.AnimationMixer | null = null;
  raf = 0;
  running = false;
  spin = true;
  constructor(container: HTMLElement, pedestal = true) {
    this.renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true });
    this.renderer.setPixelRatio(Math.min(devicePixelRatio, 2));
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 1.15;
    container.appendChild(this.renderer.domElement);
    this.camera = new THREE.PerspectiveCamera(38, 1.6, 0.1, 60);
    this.camera.position.set(0, 1.55, 4.6);
    this.camera.lookAt(0, 0.95, 0);
    const hemi = new THREE.HemisphereLight(0xcfeaff, 0x27356e, 1.15);
    this.scene.add(hemi);
    const spot = new THREE.SpotLight(0xffffff, 90, 30, 0.6, 0.55, 1.4);
    spot.position.set(0, 6.5, 2.5);
    this.scene.add(spot);
    this.scene.add(spot.target);
    const rim = new THREE.PointLight(0x4fc3ff, 14, 14, 1.6);
    rim.position.set(-3, 1.6, -2);
    this.scene.add(rim);
    // pedestal with glowing ring (like the design); the shop stage art
    // already has a baked pedestal, so it opts out to avoid doubling.
    if (pedestal) {
    const ped = new THREE.Mesh(
      new THREE.CylinderGeometry(1.15, 1.35, 0.34, 36),
      new THREE.MeshStandardMaterial({ color: 0x8fa5bd, roughness: 0.45, metalness: 0.15 }),
    );
    ped.position.y = -0.17;
    this.scene.add(ped);
    const ring = new THREE.Mesh(
      new THREE.TorusGeometry(1.28, 0.045, 10, 48),
      new THREE.MeshBasicMaterial({ color: 0x22d3ee }),
    );
    ring.rotation.x = Math.PI / 2;
    ring.position.y = -0.3;
    this.scene.add(ring);
    }
    this.scene.add(this.holder);
    const resize = () => {
      const w = container.clientWidth || 320, h = container.clientHeight || 250;
      this.renderer.setSize(w, h);
      this.camera.aspect = w / h;
      this.camera.updateProjectionMatrix();
    };
    resize();
    addEventListener('resize', resize);
  }
  setObject(obj: THREE.Object3D, mixer: THREE.AnimationMixer | null = null) {
    this.holder.clear();
    this.holder.add(obj);
    this.holder.rotation.y = -0.5;
    this.mixer = mixer;
  }
  start() {
    if (this.running) return;
    this.running = true;
    let last = performance.now() / 1000;
    const frame = () => {
      if (!this.running) return;
      this.raf = requestAnimationFrame(frame);
      const now = performance.now() / 1000;
      const dt = Math.min(0.05, now - last);
      last = now;
      if (this.spin) this.holder.rotation.y += dt * 0.9;
      if (this.mixer) this.mixer.update(dt);
      this.renderer.render(this.scene, this.camera);
    };
    frame();
  }
  stop() {
    this.running = false;
    cancelAnimationFrame(this.raf);
  }
}
let shopPreview: Preview | null = null;
let customPreview: Preview | null = null;
function stopPreviews() {
  shopPreview?.stop();
  customPreview?.stop();
}

const LOCK_SVG = `<svg viewBox="0 0 24 24" class="cellLock" aria-hidden="true"><rect x="5" y="10" width="14" height="10" rx="2.5" fill="currentColor"/><path d="M8 10V7a4 4 0 0 1 8 0v3" fill="none" stroke="currentColor" stroke-width="2.6"/><circle cx="12" cy="15" r="2" fill="rgba(20,30,60,.7)"/></svg>`;


// ============================== Cell snapshots ==============================
// Real 3D snapshots of each skin/gun for the shop + customize grids
// (no placeholder art). Rendered once per item, cached as data URLs.
const shotCache = new Map<string, string>();
let shotRenderer: THREE.WebGLRenderer | null = null;
function snapshot(key: string, build: () => THREE.Object3D, camPos: [number, number, number], lookY: number): string {
  const hit = shotCache.get(key);
  if (hit) return hit;
  try {
    if (!shotRenderer) {
      shotRenderer = new THREE.WebGLRenderer({ antialias: true, alpha: true, preserveDrawingBuffer: true });
      shotRenderer.setSize(240, 240);
      shotRenderer.outputColorSpace = THREE.SRGBColorSpace;
      shotRenderer.toneMapping = THREE.ACESFilmicToneMapping;
      shotRenderer.toneMappingExposure = 1.15;
    }
    const scene = new THREE.Scene();
    scene.add(new THREE.HemisphereLight(0xcfeaff, 0x27356e, 1.3));
    const key1 = new THREE.DirectionalLight(0xffffff, 2.2);
    key1.position.set(2.5, 4, 3.5);
    scene.add(key1);
    const rim = new THREE.PointLight(0x4fc3ff, 10, 14, 1.6);
    rim.position.set(-3, 1.6, -2);
    scene.add(rim);
    scene.add(build());
    const cam = new THREE.PerspectiveCamera(36, 1, 0.1, 60);
    cam.position.set(...camPos);
    cam.lookAt(0, lookY, 0);
    shotRenderer.render(scene, cam);
    const url = shotRenderer.domElement.toDataURL('image/png');
    shotCache.set(key, url);
    return url;
  } catch {
    return '';
  }
}
/** Character with skin + outfit + gear + held gun, holding pose. */
function buildCharacter(skin: SkinDef, outfitId: string, gearId: string, gun: GunDef, clipName = ''): { holder: THREE.Group; mixer: THREE.AnimationMixer } {
  const { group, animations } = cloneModel(skin.model);
  const bb = modelBBox(skin.model);
  const h = bb.max.y - bb.min.y;
  const sc = 1.72 / h;
  group.scale.setScalar(sc);
  group.position.y = -bb.min.y * sc;
  brightenMaterials(group);
  if (skin.tint !== null) {
    const tintCol = new THREE.Color(skin.tint);
    group.traverse((o: any) => { if (o.isMesh && o.material?.color) o.material.color.multiply(tintCol); });
  }
  let torso: THREE.Object3D | null = null;
  let head: THREE.Object3D | null = null;
  group.traverse((o: any) => {
    if (o.name === 'torso') torso = o;
    if (o.name === 'head') head = o;
  });
  const outfit = buildOutfit(outfitById(outfitId));
  if (outfit.children.length && torso) (torso as THREE.Object3D).add(outfit);
  const gear = buildGear(gearById(gearId));
  if (gear.group.children.length) {
    const attachTo = gear.attach === 'head' ? head : torso;
    if (attachTo) (attachTo as THREE.Object3D).add(gear.group);
  }
  const holder = new THREE.Group();
  holder.add(group);
  const gunGroup = buildGunGroup(gun);
  gunGroup.position.set(0.22, 0.95, 0.36);
  gunGroup.scale.setScalar(1.22);
  holder.add(gunGroup);
  if (!clipName) poseArms(group, 0);
  const mixer = new THREE.AnimationMixer(group);
  if (clipName) {
    const clip = animations.find(c => c.name === clipName) || animations.find(c => c.name === 'idle');
    if (clip) mixer.clipAction(clip).play();
  } else {
    // layered: idle legs + holding-both upper body
    const masked = (name: string, bones: string[]) => {
      const src = animations.find(c => c.name === name);
      if (!src) return;
      const clip = new THREE.AnimationClip(name + '-p', src.duration,
        src.tracks.filter(t => bones.some(b => t.name.startsWith(b + '.'))));
      mixer.clipAction(clip).play();
    };
    masked('idle', ['root', 'leg-left', 'leg-right']);
  }
  return { holder, mixer };
}
function charShot(skin: SkinDef, outfitId: string, gearId: string): string {
  return snapshot(`char:${skin.id}:${outfitId}:${gearId}`, () => {
    const { holder, mixer } = buildCharacter(skin, outfitId, gearId, gunById(save.equipped));
    mixer.update(0.4);
    holder.rotation.y = -0.45;
    return holder;
  }, [0, 1.15, 3.4], 0.85);
}
function skinShot(skin: SkinDef): string {
  return charShot(skin, 'none', 'none');
}
function gunShot(gun: GunDef): string {
  return snapshot('gun:' + gun.id, () => {
    const g = buildGunGroup(gun);
    g.scale.setScalar(3.35);
    g.position.y = 0.55;
    g.rotation.y = Math.PI / 2 - 0.3;
    return g;
  }, [0, 0.8, 2.75], 0.55);
}

// ============================== Gun Shop screen ==============================
let shopIdx = Math.max(0, GUNS.findIndex(g => g.id === save.equipped));
function shopToast(msg: string) {
  $('shopToast').textContent = msg;
}
function renderShop() {
  updateCoinLabels();
  const gun = GUNS[shopIdx];
  const owned = save.owned.includes(gun.id);
  const equipped = save.equipped === gun.id;
  $('shopGunName').textContent = gun.name;
  $('shopGunDesc').textContent = gun.desc + (gun.laser ? ' Laser sight included.' : '');
  const rar = gunRarity(gun);
  const pill = $('shopRarity');
  pill.style.borderColor = rar.color;
  pill.style.color = rar.color;
  pill.innerHTML = `<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 2.5l2.9 6 6.6.9-4.8 4.6 1.2 6.5L12 17.4l-5.9 3.1 1.2-6.5L2.5 9.4l6.6-.9z" fill="#ffd23f"/></svg>${rar.name}`;
  const st = gunStats(gun);
  $('statDamage').style.width = `${Math.round(st.damage * 100)}%`;
  $('statRange').style.width = `${Math.round(st.range * 100)}%`;
  $('statReload').style.width = `${Math.round(st.reload * 100)}%`;
  const equipBtn = $('btnEquipGun') as HTMLButtonElement;
  const buyBtn = $('btnBuyGun') as HTMLButtonElement;
  equipBtn.textContent = equipped ? 'EQUIPPED' : 'EQUIP';
  equipBtn.disabled = !owned || equipped;
  if (owned) {
    buyBtn.innerHTML = 'OWNED';
    buyBtn.disabled = true;
  } else {
    buyBtn.innerHTML = `${COIN_SVG}<span>${gun.price}</span>`;
    buyBtn.disabled = save.coins < gun.price;
  }
  // grid: 6 guns + 3 locked coming-soon cells (design grid is 3x3)
  const grid = $('gunGrid');
  grid.innerHTML = '';
  GUNS.forEach((g, i) => {
    const cell = document.createElement('button');
    cell.className = 'itemCell' + (i === shopIdx ? ' sel' : '');
    const isOwned = save.owned.includes(g.id);
    cell.innerHTML =
      (save.equipped === g.id ? '<span class="cellBadge">EQUIPPED</span>' : '') +
      `<img class="cellShot" src="${gunShot(g)}" alt="" draggable="false" />` +
      `<span class="cellName">${g.name}</span>` +
      (isOwned ? '' : `<span class="cellPrice">${COIN_SVG}${g.price}</span>`);
    cell.onclick = () => { shopIdx = i; sfx.click(); renderShop(); };
    grid.appendChild(cell);
  });
  for (let i = 0; i < 3; i++) {
    const cell = document.createElement('button');
    cell.className = 'itemCell';
    cell.innerHTML = `${LOCK_SVG}<span class="cellName">Coming soon</span>`;
    cell.onclick = () => { sfx.click(); shopToast('More snipers are coming soon.'); };
    grid.appendChild(cell);
  }
  // 3D preview of the selected gun on the pedestal
  if (!shopPreview) shopPreview = new Preview($('shopPreview'), false);
  const gunGroup = buildGunGroup(gun);
  gunGroup.scale.setScalar(2.35);
  gunGroup.position.y = 1.02;
  gunGroup.rotation.y = Math.PI / 2; // side profile like the design
  shopPreview.setObject(gunGroup);
  shopPreview.spin = false; // steady side profile on the stage, like the design
  shopPreview.holder.rotation.y = 0;
  shopPreview.start();
}

// ============================== Customize screen ==============================
type CustomTab = 'skins' | 'outfits' | 'gear' | 'emotes';
let customTab: CustomTab = 'skins';
let customIdx = Math.max(0, SKINS.findIndex(s => s.id === save.equippedSkin));

function customItems(): { id: string; name: string; price: number }[] {
  if (customTab === 'emotes') return EMOTES;
  if (customTab === 'outfits') return OUTFITS;
  if (customTab === 'gear') return GEAR;
  return SKINS;
}
function customOwned(): string[] {
  if (customTab === 'emotes') return save.ownedEmotes;
  if (customTab === 'outfits') return save.ownedOutfits;
  if (customTab === 'gear') return save.ownedGear;
  return save.ownedSkins;
}
function customEquipped(): string {
  if (customTab === 'emotes') return save.equippedEmote;
  if (customTab === 'outfits') return save.equippedOutfit;
  if (customTab === 'gear') return save.equippedGear;
  return save.equippedSkin;
}
function renderCustomize() {
  updateCoinLabels();
  document.querySelectorAll('#customTabs .customTab').forEach(el => {
    el.classList.toggle('sel', (el as HTMLElement).dataset.tab === customTab);
  });
  const grid = $('customGrid');
  const soon = $('customSoon');
  const equipBtn = $('btnEquipCustom') as HTMLButtonElement;
  grid.classList.remove('hidden');
  soon.classList.add('hidden');
  const items = customItems();
  customIdx = Math.min(customIdx, items.length - 1);
  const sel = items[customIdx];
  const ownedList = customOwned();
  const equippedId = customEquipped();
  $('customName').textContent = sel.name;
  grid.innerHTML = '';
  items.forEach((it, i) => {
    const cell = document.createElement('button');
    cell.className = 'itemCell' + (i === customIdx ? ' sel' : '');
    const isOwned = ownedList.includes(it.id);
    let art = '';
    if (customTab === 'skins') {
      art = `<img class="cellShot" src="${skinShot(SKINS[i])}" alt="" draggable="false" />`;
    } else if (customTab === 'outfits') {
      art = `<img class="cellShot" src="${charShot(skinById(save.equippedSkin), it.id, 'none')}" alt="" draggable="false" />`;
    } else if (customTab === 'gear') {
      art = `<img class="cellShot" src="${charShot(skinById(save.equippedSkin), 'none', it.id)}" alt="" draggable="false" />`;
    } else {
      art = `<svg viewBox="0 0 24 24" class="cellIcon" aria-hidden="true"><circle cx="12" cy="12" r="9" fill="none" stroke="currentColor" stroke-width="2"/><circle cx="9" cy="10" r="1.4" fill="currentColor"/><circle cx="15" cy="10" r="1.4" fill="currentColor"/><path d="M7.5 14.5a5.5 5.5 0 0 0 9 0" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round"/></svg>`;
    }
    cell.innerHTML =
      (equippedId === it.id ? '<span class="cellBadge">EQUIPPED</span>' : '') +
      art +
      `<span class="cellName">${it.name}</span>` +
      (isOwned ? '' : `<span class="cellPrice">${COIN_SVG}${it.price}</span>`);
    cell.onclick = () => { customIdx = i; sfx.click(); renderCustomize(); };
    grid.appendChild(cell);
  });
  // pad to 8 cells like the design
  for (let i = items.length; i < 8; i++) {
    const cell = document.createElement('button');
    cell.className = 'itemCell';
    cell.innerHTML = `${LOCK_SVG}<span class="cellName">Coming soon</span>`;
    cell.onclick = () => sfx.click();
    grid.appendChild(cell);
  }
  const isOwned = ownedList.includes(sel.id);
  equipBtn.disabled = equippedId === sel.id || (!isOwned && save.coins < sel.price);
  $('equipCustomLabel').innerHTML = equippedId === sel.id
    ? 'EQUIPPED'
    : isOwned ? 'EQUIP' : `${sel.price} COINS`;
  renderCustomPreview();
}

function renderCustomPreview() {
  if (!customPreview) customPreview = new Preview($('customPreview'));
  // Preview wears the selected item for the open tab, equipped for others.
  const skin = customTab === 'skins' ? SKINS[customIdx] : skinById(save.equippedSkin);
  const outfitId = customTab === 'outfits' ? OUTFITS[customIdx].id : save.equippedOutfit;
  const gearId = customTab === 'gear' ? GEAR[customIdx].id : save.equippedGear;
  const clipName = customTab === 'emotes' ? EMOTES[customIdx].clip : '';
  const { holder, mixer } = buildCharacter(skin, outfitId, gearId, gunById(save.equipped), clipName);
  customPreview.setObject(holder, mixer);
  customPreview.start();
}

// ============================== Settings screen ==============================
function renderSettings() {
  updateCoinLabels();
  ($('setMusic') as HTMLInputElement).value = String(Math.round(settings.music * 100));
  ($('setSound') as HTMLInputElement).value = String(Math.round(settings.sound * 100));
  ($('setSens') as HTMLInputElement).value = String(Math.round(settings.sensitivity * 100));
  document.querySelectorAll('.gfxBtn').forEach(el => {
    el.classList.toggle('sel', (el as HTMLElement).dataset.gfx === settings.graphics);
  });
  $('vibOn').classList.toggle('sel', settings.vibration);
  $('vibOff').classList.toggle('sel', !settings.vibration);
  document.querySelectorAll('.ctrlBtn').forEach(el => {
    el.classList.toggle('sel', (el as HTMLElement).dataset.controls === settings.controls);
  });
}
function saveSettingsNow() {
  storeSettings(settings);
  applySettings();
}

// ============================== Home screen: mode picker ==============================
const MODE_ICONS: Record<GameMode, string> = {
  nighthunt: `<svg viewBox="0 0 24 24" class="modeIcon" aria-hidden="true"><path d="M20 14.5A8.5 8.5 0 1 1 9.5 4a7 7 0 0 0 10.5 10.5z" fill="currentColor"/><path d="M17.5 3.5l.7 1.8 1.8.7-1.8.7-.7 1.8-.7-1.8-1.8-.7 1.8-.7z" fill="currentColor"/></svg>`,
  oneshot: `<svg viewBox="0 0 24 24" class="modeIcon" aria-hidden="true"><circle cx="12" cy="12" r="8" fill="none" stroke="currentColor" stroke-width="2.2"/><path d="M12 1v7M12 16v7M1 12h7M16 12h7" stroke="currentColor" stroke-width="2.2"/><circle cx="12" cy="12" r="2.2" fill="currentColor"/></svg>`,
  infected: `<svg viewBox="0 0 24 24" class="modeIcon" aria-hidden="true"><circle cx="12" cy="12" r="2.1" fill="currentColor"/><path d="M12 8.6c-.9-2.5.6-5.6 3.4-6.4.5 2.9-1 5.5-3.4 6.4zM15 13.7c2.6.5 4.5 3.2 4 6-2.8-.8-4.4-3.4-4-6zM9 13.7c.4 2.6-1.2 5.2-4 6-.5-2.8 1.4-5.5 4-6z" fill="currentColor"/><path d="M9.8 4.2A9 9 0 0 1 12 3.9c2.2 0 4.2.8 5.8 2.1M19.6 9.4A9 9 0 0 1 21 12c0 2.3-.9 4.4-2.3 6M4.4 9.4A9 9 0 0 0 3 12c0 2.3.9 4.4 2.3 6" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round"/></svg>`,
};

function renderModePicker() {
  const row = $('modeRow');
  row.innerHTML = '';
  for (const m of MODES) {
    const btn = document.createElement('button');
    btn.className = 'modeCard ' + m.id + (game.mode === m.id ? ' sel' : '');
    btn.setAttribute('role', 'radio');
    btn.setAttribute('aria-checked', game.mode === m.id ? 'true' : 'false');
    btn.innerHTML = `${MODE_ICONS[m.id]}<b>${m.name}</b><small>${m.tagline}</small>`;
    btn.onclick = () => {
      game.mode = m.id;
      sfx.click();
      renderModePicker();
      if (mode === 'host') broadcastLobby();
    };
    row.appendChild(btn);
  }
  $('modeDesc').textContent = modeById(game.mode).desc;
}

// ============================== Role spinner reveal ==============================
// Flow (Dawud's order): pick mode -> PLAY -> spinner flips HIDER/SEEKER,
// gradually slowing down over 6 seconds, reveals the role at the 6-second
// mark, brief beat to read it, then the round starts automatically.
// No tap-to-reveal, no button. Assignment decides the role first (balance
// always 4 hiders / 2 seekers); the spinner only reveals it.
const SPIN_SECS = 7; // 6s of spinning + 1s beat on the revealed role
let spinnerActive = false;
let spinTimers: any[] = [];

function showRoleSpinner(final: Role, onDone: () => void) {
  spinnerActive = true;
  spinTimers.forEach(clearTimeout);
  spinTimers = [];
  const overlay = $('roleSpin');
  const win = $('roleSpinWindow');
  const txt = $('roleSpinText');
  $('roleSpinMode').textContent = modeById(game.mode).name.toUpperCase() + ' • ' + mapById(currentMap).name.toUpperCase();
  $('roleSpinHint').textContent = 'Spinning…';
  win.classList.remove('lockedHider', 'lockedSeeker');
  overlay.classList.remove('hidden');
  overlay.onclick = null;
  // Flip schedule: fast at first, easing out so flips get slower and
  // slower, landing exactly at 6 seconds. Interval grows quadratically.
  const SPIN_MS = 6000;
  const times: number[] = [];
  let t = 0;
  let interval = 55;
  while (t + interval < SPIN_MS - 350) {
    t += interval;
    times.push(t);
    interval *= 1.085;
  }
  // sequence must alternate and land on final
  const seq = spinSequence(final, times.length + 1);
  times.forEach((at, i) => {
    spinTimers.push(setTimeout(() => {
      txt.textContent = seq[i].toUpperCase();
      txt.className = seq[i];
      sfx.tick(0.8 + (at / SPIN_MS) * 0.7);
    }, at));
  });
  // reveal at exactly 6 seconds
  spinTimers.push(setTimeout(() => {
    txt.textContent = final.toUpperCase();
    txt.className = final + ' pop';
    win.classList.toggle('lockedHider', final === 'hider');
    win.classList.toggle('lockedSeeker', final === 'seeker');
    $('roleSpinHint').textContent = final === 'hider' ? 'Hide well. Fight back at night.' : 'Wait for night, then hunt.';
    sfx.reveal(final);
    vibrate(60);
  }, SPIN_MS));
  spinTimers.push(setTimeout(() => {
    overlay.classList.add('hidden');
    spinnerActive = false;
    onDone();
  }, SPIN_SECS * 1000));
}

// ============================== Lobby ==============================
// ============================== Lobby ==============================
function lobbyPlayers(): { id: string; name: string; tag: string; tagClass: string; ready: boolean }[] {
  const out: { id: string; name: string; tag: string; tagClass: string; ready: boolean }[] = [];
  if (mode === 'host') {
    out.push({ id: game.localId, name: 'You', tag: 'HOST', tagClass: '', ready: myReady });
    let i = 1;
    for (const [id, h] of lobbyHumans) {
      out.push({ id, name: h.name || 'Friend ' + i++, tag: 'FRIEND', tagClass: 'you', ready: h.ready });
    }
  } else {
    for (const p of guestLobbyPlayers) {
      const isMe = p.id === game.localId;
      out.push({
        id: p.id,
        name: isMe ? 'You' : p.name,
        tag: isMe ? 'YOU' : 'FRIEND',
        tagClass: isMe ? 'you' : '',
        ready: isMe ? myReady : p.ready,
      });
    }
    if (!out.length) {
      out.push({ id: 'host', name: 'Your friend', tag: 'HOST', tagClass: '', ready: false });
      out.push({ id: game.localId, name: 'You', tag: 'YOU', tagClass: 'you', ready: myReady });
    }
  }
  return out;
}

function refreshLobby() {
  $('roomCodeLabel').textContent = net.code || '-----';
  $('lobbyModeVal').textContent = modeById(game.mode).name;
  const players = lobbyPlayers();
  const slots = $('lobbySlots');
  slots.innerHTML = '';
  for (let i = 0; i < 8; i++) {
    const div = document.createElement('div');
    const p = players[i];
    if (p) {
      div.className = 'slot' + (p.ready ? ' isReady' : '');
      div.innerHTML =
        `<svg viewBox="0 0 24 24" class="slotAvatar" aria-hidden="true"><circle cx="12" cy="8" r="4.2" fill="currentColor"/><path d="M4 21c.9-4.4 4.1-6.7 8-6.7s7.1 2.3 8 6.7z" fill="currentColor"/></svg>` +
        `<span class="slotName"></span>` +
        `<span class="slotTag ${p.tagClass}">${p.tag}</span>` +
        (p.ready ? '<span class="slotReady">READY</span>' : '');
      div.querySelector('.slotName')!.textContent = p.name;
    } else if (i < TOTAL_ACTORS) {
      div.className = 'slot empty';
      div.innerHTML =
        `<svg viewBox="0 0 24 24" class="slotAvatar" aria-hidden="true"><circle cx="12" cy="8" r="4.2" fill="currentColor"/><path d="M4 21c.9-4.4 4.1-6.7 8-6.7s7.1 2.3 8 6.7z" fill="currentColor"/></svg>` +
        `<span class="slotName">AI Bot</span><span class="slotTag bot">AI</span>`;
    } else {
      div.className = 'slot empty';
      div.innerHTML =
        `<svg viewBox="0 0 24 24" class="slotAvatar" aria-hidden="true"><circle cx="12" cy="8" r="4.2" fill="currentColor"/><path d="M4 21c.9-4.4 4.1-6.7 8-6.7s7.1 2.3 8 6.7z" fill="currentColor"/></svg>` +
        `<span class="slotPlus">+</span>`;
    }
    slots.appendChild(div);
  }
  const isHost = mode === 'host';
  $('btnStartGame').classList.toggle('hidden', !isHost);
  $('lobbyWait').classList.toggle('hidden', isHost);
  $('btnReady').classList.toggle('readyOn', myReady);
  $('readyLabel').textContent = myReady ? 'READY!' : 'READY';
}

/** Host -> guests: full lobby state so every screen matches. */
function broadcastLobby() {
  if (mode !== 'host') return;
  net.broadcast({
    t: 'lobbyState',
    gameMode: game.mode,
    players: lobbyPlayers().map(p => ({ id: p.id, name: p.id === game.localId ? 'Host' : p.name, ready: p.ready })),
  });
}

function wireUI() {
  renderModePicker();
  $('btnSolo').onclick = () => {
    sfx.click();
    mode = 'solo';
    game.localId = 'local';
    startRound();
  };
  // ---- screens ----
  $('btnShop').onclick = () => { sfx.click(); shopToast(''); openScreen('shop'); renderShop(); };
  $('btnCloseShop').onclick = () => { sfx.click(); openScreen('menu'); };
  $('shopPrev').onclick = () => { shopIdx = (shopIdx + GUNS.length - 1) % GUNS.length; sfx.click(); renderShop(); };
  $('shopNext').onclick = () => { shopIdx = (shopIdx + 1) % GUNS.length; sfx.click(); renderShop(); };
  $('btnEquipGun').onclick = () => {
    const gun = GUNS[shopIdx];
    if (!save.owned.includes(gun.id)) return;
    save.equipped = gun.id;
    storeSave(save);
    sfx.equip();
    renderShop();
  };
  $('btnBuyGun').onclick = () => {
    const gun = GUNS[shopIdx];
    const left = tryBuy(save.coins, gun.price, save.owned, gun.id);
    if (left === null) { sfx.error(); shopToast('Not enough coins yet — win or lose, every game pays.'); return; }
    save.coins = left;
    save.owned.push(gun.id);
    save.equipped = gun.id;
    storeSave(save);
    sfx.buy();
    vibrate(40);
    shopToast(`${gun.name} unlocked and equipped.`);
    renderShop();
  };
  $('btnCustomize').onclick = () => { sfx.click(); openScreen('customize'); renderCustomize(); };
  $('btnCloseCustom').onclick = () => { sfx.click(); openScreen('menu'); };
  document.querySelectorAll('#customTabs .customTab').forEach(el => {
    (el as HTMLElement).onclick = () => {
      customTab = (el as HTMLElement).dataset.tab as CustomTab;
      customIdx = Math.max(0, customItems().findIndex(it => it.id === customEquipped()));
      sfx.click();
      renderCustomize();
    };
  });
  document.querySelectorAll('.sideSlot').forEach(el => {
    (el as HTMLElement).onclick = () => {
      customTab = (el as HTMLElement).dataset.goto as CustomTab;
      sfx.click();
      renderCustomize();
    };
  });
  $('customPrev').onclick = () => {
    const n = customItems().length;
    customIdx = (customIdx + n - 1) % n;
    sfx.click(); renderCustomize();
  };
  $('customNext').onclick = () => {
    const n = customItems().length;
    customIdx = (customIdx + 1) % n;
    sfx.click(); renderCustomize();
  };
  $('btnEquipCustom').onclick = () => {
    const item = customItems()[customIdx];
    const ownedList = customOwned();
    if (!ownedList.includes(item.id)) {
      const left = tryBuy(save.coins, item.price, ownedList, item.id);
      if (left === null) { sfx.error(); return; }
      save.coins = left;
      ownedList.push(item.id);
      sfx.buy();
      vibrate(40);
    } else sfx.equip();
    if (customTab === 'emotes') save.equippedEmote = item.id;
    else if (customTab === 'outfits') save.equippedOutfit = item.id;
    else if (customTab === 'gear') save.equippedGear = item.id;
    else save.equippedSkin = item.id;
    storeSave(save);
    renderCustomize();
  };

  $('btnHow').onclick = () => { sfx.click(); $('how').classList.remove('hidden'); };
  $('btnCloseHow').onclick = () => { sfx.click(); $('how').classList.add('hidden'); };

  // ---- settings ----
  $('btnSettings').onclick = () => { sfx.click(); openScreen('settings'); renderSettings(); };
  $('btnCloseSettings').onclick = () => { sfx.click(); saveSettingsNow(); openScreen('menu'); };
  $('btnSaveSettings').onclick = () => { saveSettingsNow(); sfx.coin(); openScreen('menu'); };
  $('btnResetSettings').onclick = () => {
    Object.assign(settings, DEFAULT_SETTINGS);
    saveSettingsNow();
    renderSettings();
    sfx.click();
  };
  ($('setMusic') as HTMLInputElement).oninput = (e) => {
    settings.music = Number((e.target as HTMLInputElement).value) / 100;
    ensureAudio(); startMusic();
    applySettings();
  };
  ($('setSound') as HTMLInputElement).oninput = (e) => {
    settings.sound = Number((e.target as HTMLInputElement).value) / 100;
    applySettings();
  };
  ($('setSound') as HTMLInputElement).onchange = () => sfx.click();
  ($('setSens') as HTMLInputElement).oninput = (e) => {
    settings.sensitivity = Number((e.target as HTMLInputElement).value) / 100;
  };
  document.querySelectorAll('.gfxBtn[data-gfx]').forEach(el => {
    (el as HTMLElement).onclick = () => {
      settings.graphics = (el as HTMLElement).dataset.gfx as Settings['graphics'];
      saveSettingsNow();
      renderSettings();
      sfx.click();
    };
  });
  $('vibOn').onclick = () => { settings.vibration = true; saveSettingsNow(); renderSettings(); vibrate(60); sfx.click(); };
  $('vibOff').onclick = () => { settings.vibration = false; saveSettingsNow(); renderSettings(); sfx.click(); };
  document.querySelectorAll('.ctrlBtn').forEach(el => {
    (el as HTMLElement).onclick = () => {
      settings.controls = (el as HTMLElement).dataset.controls as Settings['controls'];
      saveSettingsNow();
      renderSettings();
      sfx.click();
    };
  });

  // ---- results ----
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
    guestLobbyPlayers = [];
    myReady = false;
    mode = 'solo';
    showMenu();
  };

  // ---- lobby ----
  $('btnHost').onclick = async () => {
    sfx.click();
    $('netStatus').textContent = 'Creating room…';
    try {
      const code = await net.host();
      mode = 'host';
      game.localId = net.myId;
      lobbyHumans.clear();
      myReady = false;
      $('netStatus').textContent = '';
      game.phase = 'lobby';
      openScreen('lobby');
      refreshLobby();
      centerMsg(`Room code: ${code}`, 4000);
    } catch (e: any) {
      $('netStatus').textContent = e.message || 'Could not create room.';
    }
  };
  $('btnJoin').onclick = () => {
    sfx.click();
    const row = $('joinRow');
    row.classList.toggle('hidden');
    // join row takes the room buttons' place in the layout (no overlap)
    $('roomRow').classList.toggle('hidden', !row.classList.contains('hidden'));
    if (!$('joinRow').classList.contains('hidden')) ($('joinCode') as HTMLInputElement).focus();
  };
  $('btnJoinGo').onclick = async () => {
    sfx.click();
    const code = ($('joinCode') as HTMLInputElement).value.trim().toUpperCase();
    if (code.length < 4) { $('netStatus').textContent = 'Type the 5-letter room code first!'; return; }
    $('netStatus').textContent = 'Joining room…';
    try {
      await net.join(code);
      mode = 'guest';
      game.localId = net.myId;
      myReady = false;
      guestLobbyPlayers = [];
      $('netStatus').textContent = '';
      game.phase = 'lobby';
      openScreen('lobby');
      refreshLobby();
      net.send('host', { t: 'hello', pref: '', gun: save.equipped, skin: save.equippedSkin, outfit: save.equippedOutfit, gear: save.equippedGear });
    } catch (e: any) {
      $('netStatus').textContent = e.message || 'Could not join.';
    }
  };
  $('btnReady').onclick = () => {
    myReady = !myReady;
    sfx.click();
    if (myReady) vibrate(35);
    refreshLobby();
    if (mode === 'host') broadcastLobby();
    else net.send('host', { t: 'ready', ready: myReady });
  };
  $('lobbyModeBtn').onclick = () => {
    if (mode !== 'host') { centerMsg('The host picks the mode.', 1800); return; }
    const i = MODES.findIndex(m => m.id === game.mode);
    game.mode = MODES[(i + 1) % MODES.length].id;
    sfx.click();
    renderModePicker();
    refreshLobby();
    broadcastLobby();
  };
  $('btnCopyCode').onclick = async () => {
    sfx.click();
    try {
      await navigator.clipboard.writeText(net.code);
      $('lobbyHint').textContent = 'Code copied — send it to your friends.';
    } catch {
      $('lobbyHint').textContent = 'Room code: ' + net.code;
    }
  };
  $('btnStartGame').onclick = () => { sfx.click(); if (mode === 'host') startRound(); };
  $('btnLeaveLobby').onclick = () => {
    sfx.click();
    net.close();
    lobbyHumans.clear();
    guestLobbyPlayers = [];
    myReady = false;
    mode = 'solo';
    showMenu();
  };
}

// ============================== Net handlers ==============================
function wireNet() {
  net.onGuestJoin = (id) => {
    lobbyHumans.set(id, { name: '', pref: 'hider', gun: 'scout', skin: 'classic', outfit: 'none', gear: 'none', ready: false });
    refreshLobby();
    broadcastLobby();
    sfx.coin();
  };
  net.onGuestLeave = (id) => {
    lobbyHumans.delete(id);
    if (game.phase === 'lobby') { refreshLobby(); broadcastLobby(); }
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
        const h = lobbyHumans.get(fromId) || { name: '', pref: 'hider', gun: 'scout', skin: 'classic', outfit: 'none', gear: 'none', ready: false };
        h.pref = msg.pref === 'seeker' ? 'seeker' : 'hider';
        h.gun = msg.gun;
        h.skin = msg.skin || 'classic';
        h.outfit = msg.outfit || 'none';
        h.gear = msg.gear || 'none';
        lobbyHumans.set(fromId, h);
        refreshLobby();
        broadcastLobby();
      } else if (msg.t === 'ready') {
        const h = lobbyHumans.get(fromId);
        if (h) { h.ready = !!msg.ready; refreshLobby(); broadcastLobby(); }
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
    if (msg.t === 'lobbyState') {
      if (msg.gameMode) game.mode = msg.gameMode;
      if (Array.isArray(msg.players)) guestLobbyPlayers = msg.players;
      if (game.phase === 'lobby') refreshLobby();
    } else if (msg.t === 'start') {
      if (msg.gameMode) game.mode = msg.gameMode;
      if (msg.map) rebuildWorld(msg.map);
      resetRangeDrop();
      buildGuestRoster(msg.roster);
      game.phase = 'hide';
      game.nightT = 0; // bright daytime start, same as host
      game.phaseEndsAt = nowS() + msg.phaseEndsIn;
      game.winner = '';
      sunsetWarned = false;
      const me = localActor();
      hideAllScreens();
      showRoleSpinner(me?.role ?? 'hider', () => {
        showGameUI();
        centerMsg(me?.role === 'seeker' ? 'TARGET RANGE: shoot targets for bonus coins.' : 'RUN AND HIDE. 35 seconds.', 4200);
      });
    } else if (msg.t === 'state') {
      if (msg.phase === 'hunt' && game.phase !== 'hunt') beginRangeDrop();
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
        beginRangeDrop(); // walls drop here too, same moment as host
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
        const predicted = shooter.isLocal && nowS() - predictedShotAt < 1.5;
        if (!predicted) {
          applyShotFx(shooter,
            new THREE.Vector3(msg.fx, msg.fy, msg.fz),
            new THREE.Vector3(msg.tx, msg.ty, msg.tz), msg.hit);
          shooter.nextShotAt = nowS() + shooter.gun.reload;
        }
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
      sfx.infect(); damageFlash(); vibrate([70, 60, 140]);
    } else if (msg.t === 'hurt') {
      sfx.hurt(); damageFlash(); vibrate(90);
    } else if (msg.t === 'rangehit') {
      rangeCooldownUntil[msg.idx] = nowS() + 1.15;
      const shooter = game.actors.find(x => x.id === msg.id);
      if (shooter) {
        shooter.rangeScore = msg.total; shooter.rangeHits = msg.hits; shooter.rangeStreak = msg.streak;
        if (shooter.isLocal) {
          showHitmarker(msg.points >= 8);
          sfx.rangeHit(msg.points, msg.streak);
          if (msg.bonus > 0) centerMsg(`STREAK BONUS +${msg.bonus}`, 1300);
          updateRangeHud();
        }
      }
    } else if (msg.t === 'rangemiss') {
      const me = localActor();
      if (me) { me.rangeStreak = 0; updateRangeHud(); }
    } else if (msg.t === 'end') {
      game.phase = 'end';
      game.winner = msg.winner;
      applyCoins(msg.lines, msg.total, msg.winner);
      for (const a of game.actors) {
        if (a.alive && a.role === msg.winner && !a.isBot) a.emoteClip = emoteById(save.equippedEmote).clip;
      }
      const meEnd = localActor();
      if (meEnd && meEnd.role === msg.winner) vibrate([60, 50, 60, 50, 140]);
      showResults(msg.winner);
    }
  };
}

function buildGuestRoster(roster: any[]) {
  for (const a of game.actors) a.dispose();
  game.actors = [];
  roster.forEach((r, i) => {
    const a = new Actor(r.id, r.id === game.localId ? 'You' : r.name, r.isBot, i, skinById(r.skin || 'classic'), r.outfit || 'none', r.gear || 'none');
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
function loop() {
  requestAnimationFrame(loop);
  const now = performance.now() / 1000;
  const dt = Math.min(0.05, now - lastT);
  lastT = now;

  const inGame = game.phase === 'hide' || game.phase === 'hunt' || game.phase === 'end';
  (window as any).__msPhase = game.phase;
  {
    const meA = localActor();
    const lampProx = meA && world ? litAmount(world, meA.pos) : 0;
    updateAmbience(game.nightT, lampProx);
    // footsteps: local stride + nearby actors (spatial, subtle)
    if (inGame && !spinnerActive) {
      for (const a of game.actors) {
        if (!a.alive || !a.moving) continue;
        const grounded = a.pos.y <= groundHeightAt(world, a.pos.x, a.pos.z) + 0.05;
        if (!grounded) continue;
        const stride = a.sprinting ? 3.4 : 2.6;
        (a as any)._stepAcc = ((a as any)._stepAcc || 0) + dt * (a.sprinting ? 7.4 : 4.9);
        if ((a as any)._stepAcc > stride) {
          (a as any)._stepAcc = 0;
          if (a.isLocal) sfx.footstep(a.crouching ? 0.025 : 0.065);
          else if (meA) {
            const d = meA.pos.distanceTo(a.pos);
            if (d < 17) {
              const to = new THREE.Vector3().subVectors(a.pos, meA.pos);
              const ang = angleDiff(Math.atan2(to.x, to.z), look.yaw);
              sfx.footstep(0.07 * Math.exp(-d / 9), Math.sin(ang) * -0.8);
            }
          }
        }
      }
    }
  }
  if (inGame) {
    const me = localActor();
    if (mode === 'guest') {
      // send input, predict own movement lightly, interpolate everyone
      const inp = readLocalInput();
      // Fire is sent instantly on press (requestLocalFire); only the
      // jump edge needs preserving between 20Hz sends.
      inp.jump = inp.jump || guestPendingJump;
      guestPendingJump = inp.jump;
      if (me) {
        me.input = inp;
        me.yaw = inp.yaw; me.pitch = inp.pitch;
      }
      if (now - guestInputAt > 1 / 20) {
        guestInputAt = now;
        net.send('host', { t: 'input', input: inp });
        guestPendingJump = false;
      }
      for (const a of game.actors) {
        const k = a.isLocal ? Math.min(1, dt * 10) : Math.min(1, dt * 12);
        a.pos.lerp(a.netPos, k);
        if (!a.isLocal) a.yaw = turnToward(a.yaw, a.netYaw, dt * 10);
      }
      if (game.phase === 'hide' && game.phaseEndsAt - now < 6.2 && !sunsetWarned) {
        sunsetWarned = true;
        sfx.sunsetWarn();
        centerMsg('Sunset… seekers release soon.', 2400);
      }
      // Drop on the shared schedule, not just when the host's phase
      // message lands, so every client sees the walls fall together.
      if (game.phase === 'hide' && now >= game.phaseEndsAt) beginRangeDrop();
      if (game.phase === 'end') game.nightT = Math.max(0, game.nightT - dt / 4);
    } else if (!spinnerActive) {
      if (me) me.input = readLocalInput();
      simulate(dt);
    }
    for (const a of game.actors) a.updateVisual(dt, now, game.nightT, me);
    updateHUD();
  } else {
    // menu backdrop: slow day-night shimmer
    game.nightT = 0.04 + 0.03 * Math.sin(now * 0.11); // menu backdrop stays bright day
  }
  world.setNight(game.nightT);
  world.update(now, dt);
  updateRangeDrop(now);
  updateRangeTargets();
  updateRangeHud();
  document.body.style.setProperty('--nightTint', String(game.nightT * 0.32));
  if (game.phase === 'menu' || game.phase === 'lobby') return; // menu screens cover the city
  updateCamera(dt);
  updateEffects(now, dt);
  renderer.render(scene, camera);
}

// ============================== Boot ==============================
(async () => {
  try {
    await loadAllModels();
    world = buildWorld(scene, currentMap);
    applySettings();
    wireUI();
    wireNet();
    setupTouch();
    updateCoinLabels();
    $('loading').classList.add('hidden');
    loop();
  } catch (err) {
    console.error(err);
    $('loading').innerHTML = '<p>Something failed to load.<br/>Please refresh the page.</p>';
  }
})();

// Debug/testing hooks (harmless in production)
(window as any).__ms = {
  game, save, settings, startRound, net, showRoleSpinner, rebuildWorld, setMode: (m: GameMode) => { game.mode = m; renderModePicker(); },
  look, localActor, setAiming: (v: boolean) => { aiming = v; }, fire: () => requestLocalFire(),
  lastShot: () => lastShot,
  rangeTarget: (i: number) => rangeTargetPose(i, hideElapsed()),
  modelSize: (name: string) => { const b = modelBBox(name); return [+(b.max.x-b.min.x).toFixed(2), +(b.max.y-b.min.y).toFixed(2), +(b.max.z-b.min.z).toFixed(2)]; },
  rangeState: () => ({
    amount: rangeDropAmt, started: rangeDropStartedAt !== null,
    targetsVisible: rangeGroup.visible, targetsY: rangeGroup.position.y,
    worldAmount: world ? world.rangeDrop : null,
    colliders: world ? world.colliders
      .filter(c => c.minZ >= 48.6 && c.maxZ <= 59.3 && Math.abs(c.minX) <= 8.7 && Math.abs(c.maxX) <= 8.7)
      .map(c => ({ h: +c.h.toFixed(3), ghost: !!c.ghost })) : [],
  }),
  cameraState: () => {
    const d = camera.getWorldDirection(new THREE.Vector3());
    return { pos: [camera.position.x, camera.position.y, camera.position.z], dir: [d.x, d.y, d.z], fov: camera.fov };
  },
  hideSpots: () => scoredHideSpots(world).map(c => ({
    x: +c.spot.x.toFixed(1), y: +c.spot.y.toFixed(1), z: +c.spot.z.toFixed(1),
    total: +c.total.toFixed(1), cover: +c.cover.toFixed(1), darkness: +c.darkness.toFixed(1),
    lit: +c.lit.toFixed(2), roof: c.roof, blockedDirs: c.blockedDirs, clearDirs: c.clearDirs,
  })),
  audioState: () => ({ ctx: audioCtx?.state || 'none', amb: ambStarted, music: !!musicTimer }),
  setPhaseEndsIn: (s: number) => { game.phaseEndsAt = nowS() + s; },
  actors: () => game.actors.map(a => ({
    name: a.name, role: a.role, hp: a.hp, alive: a.alive,
    x: +a.pos.x.toFixed(2), y: +a.pos.y.toFixed(2), z: +a.pos.z.toFixed(2),
    yaw: +a.yaw.toFixed(3), pitch: +a.pitch.toFixed(3),
    moving: a.moving, anim: a.curLower || a.curAnim, bot: a.isBot, state: a.bot.state,
    torsoX: a.torsoBone ? +a.torsoBone.rotation.x.toFixed(4) : null,
    groupYaw: +a.group.rotation.y.toFixed(3),
    crouching: a.crouching, aiming: a.aiming,
    hideSpot: [+a.bot.hideSpot.x.toFixed(1), +a.bot.hideSpot.y.toFixed(1), +a.bot.hideSpot.z.toFixed(1)],
    hideScore: a.bot.hideScore,
  })),
};
