import './style.css';
import artCoins from './art-coins.png';
import homeArt from './art-home.jpg';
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
// One giant bedroom map only (mini people in a kid's room; the game
// never rolls or picks a map any more). No weather indoors.
import { Net, NetMsg } from './net';
import { GameMode, ACTIVE_MODE, PLAYABLE_MODES, forceMode, modeById, maxHpForMode, damageForMode, shouldInfect, winnerFor, spinRole, spinSequence, assignSeekers } from './modes';
import { RoomEnvironment } from 'three/examples/jsm/environments/RoomEnvironment.js';
import { AbilityId, abilityById, isAbilityId, assignAbilities, canUseAbility, useAbility, abilityActive, speedMultiplier, showsMarkers, shouldAiUseAbility, AbilityState } from './abilities';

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
  land: () => { noiseBurst(0.13, 0.2, 420); beep(95, 0.12, 'sine', 0.18, { slide: -35 }); },
  footstep: (vol = 0.07, pan = 0) => { noiseBurst(0.06, vol, 700 + Math.random() * 600, { type: 'bandpass', q: 1.1, pan }); noiseBurst(0.045, vol * 0.55, 260 + Math.random() * 120, { pan, delay: 0.012 }); },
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
  // Mystery ability fired: a rising "power" sweep, then a signature
  // sound per ability so you hear WHICH one you rolled.
  ability: (id: AbilityId) => {
    beep(440, 0.28, 'sawtooth', 0.1, { slide: 660, verb: 0.5 });
    if (id === 'reveal') { [880, 1174, 1568].forEach((f, i) => beep(f, 0.22, 'sine', 0.2, { delay: 0.1 + i * 0.11, verb: 0.8 })); noiseBurst(0.5, 0.08, 2400, { type: 'bandpass', q: 3, sweepTo: 5200, delay: 0.08 }); }
    else if (id === 'speed') { noiseBurst(0.7, 0.16, 500, { type: 'bandpass', q: 1.4, sweepTo: 3800 }); beep(523, 0.3, 'square', 0.12, { slide: 523, delay: 0.12 }); }
    else if (id === 'thermal') { beep(1568, 0.16, 'sine', 0.16, { delay: 0.1 }); beep(2093, 0.3, 'sine', 0.15, { delay: 0.24, verb: 0.6 }); noiseBurst(0.4, 0.06, 4200, { type: 'highpass', delay: 0.1 }); }
    else if (id === 'flood') { noiseBurst(0.18, 0.2, 1800, { type: 'bandpass', q: 2 }); beep(98, 0.5, 'sine', 0.22, { slide: 60, delay: 0.05, verb: 0.4 }); beep(1318, 0.2, 'triangle', 0.14, { delay: 0.16 }); }
    else if (id === 'decoy') { beep(740, 0.14, 'square', 0.13, { slide: -300, delay: 0.1 }); beep(740, 0.14, 'square', 0.1, { slide: -300, delay: 0.3 }); }
    else { [0, 0.35, 0.7].forEach(d => { beep(1046, 0.3, 'sine', 0.17, { delay: 0.1 + d, verb: 0.9 }); }); }
  },
  abilityDenied: () => { beep(262, 0.12, 'square', 0.12); beep(196, 0.16, 'square', 0.12, { delay: 0.1 }); },
  sonarPing: (pan = 0) => beep(1318, 0.22, 'sine', 0.07, { pan, verb: 0.8 }),
  killcam: () => { beep(880, 0.5, 'sine', 0.13, { slide: -520, verb: 0.9 }); noiseBurst(0.6, 0.08, 900, { type: 'bandpass', q: 2, sweepTo: 240 }); },
  spectate: () => { beep(659, 0.1, 'triangle', 0.14); beep(880, 0.14, 'triangle', 0.14, { delay: 0.08 }); },
  rangeMiss: () => { noiseBurst(0.12, 0.1, 700, { sweepTo: 300 }); beep(330, 0.12, 'triangle', 0.08, { slide: -90 }); },
  heartbeat: () => { beep(64, 0.16, 'sine', 0.3); beep(58, 0.14, 'sine', 0.22, { delay: 0.18 }); },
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

// ---- Ambience: giant bedroom — ceiling-fan hum, muffled house noise,
// wall-clock tick, lamp hum. Gains crossfade with nightT every frame.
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
  ambDayGain = mkLoop(520, 'bandpass', 0.5);      // ceiling fan whoosh
  ambNightGain = mkLoop(240, 'lowpass', 0.4);     // muffled house at night
  const hum = audioCtx.createOscillator();
  hum.type = 'sawtooth'; hum.frequency.value = 120;
  const humFilter = audioCtx.createBiquadFilter();
  humFilter.type = 'lowpass'; humFilter.frequency.value = 320;
  lampHumGain = audioCtx.createGain(); lampHumGain.gain.value = 0;
  hum.connect(humFilter).connect(lampHumGain).connect(sfxGain);
  hum.start();
  // wall-clock tick (louder at night when the room is quiet) +
  // occasional muffled house creak / distant door thump
  let tickFlip = false;
  const tick = () => {
    if (settings.sound > 0 && audioCtx) {
      const night = (window as any).__msNightT ?? 0;
      tickFlip = !tickFlip;
      beep(tickFlip ? 2100 : 1750, 0.03, 'square', 0.012 + 0.02 * night);
      if (Math.random() < 0.05) noiseBurst(0.5, 0.05, 300, { type: 'bandpass', q: 2, sweepTo: 180 });
      if (Math.random() < 0.03) beep(72, 0.35, 'sine', 0.06, { slide: -20 });
    }
    setTimeout(tick, 1000);
  };
  tick();
}
function updateAmbience(nightT: number, lampProximity: number) {
  (window as any).__msNightT = nightT;
  if (!audioCtx) return;
  const t = audioCtx.currentTime;
  ambDayGain?.gain.setTargetAtTime(0.035 * (1 - nightT * 0.55), t, 0.4); // fan runs all day+night
  ambNightGain?.gain.setTargetAtTime(0.04 * nightT, t, 0.4);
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
renderer.shadowMap.enabled = true;
renderer.shadowMap.type = THREE.PCFSoftShadowMap;
// Color pipeline: sRGB output + ACES filmic tone mapping so the bright
// palette pops instead of looking washed out (no post-processing chain,
// keeps phone FPS smooth; MSAA antialias handles edges).
renderer.outputColorSpace = THREE.SRGBColorSpace;
renderer.toneMapping = THREE.ACESFilmicToneMapping;
renderer.toneMappingExposure = 1.22;
// Color-grade + vignette overlay: soft darkened corners and a subtle
// warm-to-cool grade that deepens at night / in fog. Pure CSS layer,
// no post-processing cost on the GPU (Low tier stays fast).
const gradeOverlay = document.createElement('div');
gradeOverlay.style.cssText = 'position:fixed;inset:0;pointer-events:none;z-index:6;'
  + 'background:radial-gradient(ellipse at center,transparent 58%,rgba(6,10,34,.38) 100%),'
  + 'linear-gradient(180deg,rgba(255,190,90,.05),transparent 35%,rgba(20,40,120,.10));'
  + 'mix-blend-mode:multiply;opacity:.85';
document.body.appendChild(gradeOverlay);
$('app').appendChild(renderer.domElement);

const scene = new THREE.Scene();
// Soft studio reflections so plastic/wood/furniture read as real
// materials instead of flat color. Intensity follows day/night.
{
  const pmrem = new THREE.PMREMGenerator(renderer);
  scene.environment = pmrem.fromScene(new RoomEnvironment(), 0.04).texture;
  scene.environmentIntensity = 0.4;
}
const camera = new THREE.PerspectiveCamera(62, 1, 0.1, 700);
/**
 * Size everything from the CURRENT viewport — called once at boot
 * (before first render, so a landscape phone at e.g. 844x390 is
 * correct on frame one, not after a resize) and on every resize /
 * orientation change. Also drives the rotate overlay check.
 */
function applyViewport() {
  const w = Math.max(1, innerWidth), h = Math.max(1, innerHeight);
  renderer.setPixelRatio(Math.min(devicePixelRatio || 1, graphicsPreset(settings.graphics).pixelRatioCap));
  renderer.setSize(w, h);
  camera.aspect = w / h;
  camera.updateProjectionMatrix();
  const overlay = document.getElementById('rotateOverlay');
  if (overlay) {
    // Portrait touch device = rotate prompt; landscape (844x390) = play.
    // Inline display only when we must override the CSS media query.
    const portrait = h > w;
    overlay.style.display = portrait && isTouch ? 'flex' : '';
    overlay.classList.toggle('hidden', !(portrait && isTouch));
  }
}
applyViewport();
addEventListener('resize', applyViewport);
addEventListener('orientationchange', () => { applyViewport(); setTimeout(applyViewport, 120); });
window.visualViewport?.addEventListener('resize', applyViewport);

let world: World;
// ONE map: the giant bedroom, every round, menu backdrop included.
// No random pool, no picking — any map id arriving from net/debug
// is ignored and the room loads.
const ROOM_MAP = 'room';
let currentMap = ROOM_MAP;
function rebuildWorld(_mapId?: string) {
  if (world && currentMap === ROOM_MAP) return;
  if (world) world.dispose();
  currentMap = ROOM_MAP;
  world = buildWorld(scene, ROOM_MAP);
  applyGraphics();
  world.setNight(game.nightT);
  scene.environmentIntensity = 0.42 - game.nightT * 0.35;
}
function applyGraphics() {
  const p = graphicsPreset(settings.graphics);
  renderer.shadowMap.type = settings.graphics === 'low' ? THREE.PCFShadowMap : THREE.PCFSoftShadowMap;
  renderer.toneMappingExposure = settings.graphics === 'low' ? 1.14 : 1.22;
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
// No jump, no crouch (Dawud's order): movement is walk / sprint /
// aim-slow only, furniture high ground is reached by ramps. speedScale lets bots
// move quietly (slow walk) without a crouch state.
interface InputState {
  mx: number; mz: number; yaw: number; pitch: number;
  aim: boolean; fire: boolean; sprint: boolean; speedScale: number;
}
const emptyInput = (): InputState => ({ mx: 0, mz: 0, yaw: 0, pitch: 0, aim: false, fire: false, sprint: false, speedScale: 1 });
/** Sanitize any input (guest net messages included): no jump/crouch
 *  fields survive, numbers clamped, so old clients can't sneak them in. */
function cleanInput(raw: any): InputState {
  const n = (v: any, lo: number, hi: number) => Math.min(hi, Math.max(lo, Number.isFinite(v) ? v : 0));
  return {
    mx: n(raw?.mx, -1, 1), mz: n(raw?.mz, -1, 1),
    yaw: Number.isFinite(raw?.yaw) ? raw.yaw : 0,
    pitch: n(raw?.pitch, -1.25, 1.25),
    aim: !!raw?.aim, fire: !!raw?.fire, sprint: !!raw?.sprint,
    speedScale: Math.min(1, Math.max(0.3, Number.isFinite(raw?.speedScale) ? raw.speedScale : 1)),
  };
}

const CHARACTERS = ['character-male-a', 'character-female-a', 'character-male-d', 'character-female-d', 'character-robot', 'character-alien'];
/** Clean, bright materials for characters/guns (clone so tints don't leak). */
function brightenMaterials(root: THREE.Object3D) {
  root.traverse((o: any) => {
    if (o.isMesh && o.material) {
      o.material = o.material.clone();
      if ('roughness' in o.material) o.material.roughness = 0.52;
      if ('envMapIntensity' in o.material) o.material.envMapIntensity = 0.7;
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
  moving = false;
  speedNow = 0; // actual m/s last step — drives walk-cycle rate (no skating)
  sprinting = false;
  input: InputState = emptyInput();
  nextShotAt = 0;
  lastHurtAt = -99;
  elims = 0;
  survivedSecs = 0;
  rangeScore = 0;      // target-range bonus coins (seeker, hide phase)
  rangeHits = 0;
  rangeStreak = 0;
  // mystery ability (seekers only; null for hiders). abilityState is
  // kept in sync for the pure helpers in src/abilities.ts.
  ability: AbilityId | null = null;
  abilityUsed = false;
  abilityUntil = 0;
  abilityDelay = 12; // AI: earliest seconds into hunt it may fire
  sonarPingAt = 0;
  get abilityState(): AbilityState {
    return { role: this.role, alive: this.alive, ability: this.ability, used: this.abilityUsed, activeUntil: this.abilityUntil };
  }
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
  flashCone: THREE.Mesh;
  flashLens: THREE.Sprite;
  flPitch = 0;      // smoothed flashlight pitch (beam glides with aim)
  visualY = 0;      // smoothed render height (no step/ramp hopping)
  visualYInit = false;
  marker: THREE.Sprite;
  visualYaw = 0; // smoothed facing for bots (no snap-turning)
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
    sweep: [] as THREE.Vector3[], // seeker: ordered hide-spot sweep queue
    sweepIdx: 0,
    scanUntil: 0,                  // pausing to look around a checked spot
    reactAt: 0,                    // fair-aim reaction delay gate
    shotsFired: 0,                 // first shot at a target is wilder
    detour: new THREE.Vector3(),   // wall-avoidance waypoint
    detourUntil: 0,
    veerSide: 1,
    spottedAt: -99,                // hider: last time a seeker had eyes on me
    freezeUntil: 0,                // hider: stay frozen while watched
    skill: 0.75 + Math.random() * 0.45,
    checkQueue: [] as THREE.Vector3[], // investigate: nearby spots to clear
    lastVel: new THREE.Vector3(),       // target velocity estimate (lead aim)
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
      // Flatten root motion: the Kenney walk/sprint clips bounce the
      // root bone up/down (and drift it), which read in-game as the
      // character jumping nonstop while walking. Legs keep swinging;
      // the body glides at a constant height, feet planted.
      const tracks = src.tracks
        .filter(t => bones.some(b => t.name.startsWith(b + '.')))
        .map(t => {
          if (t.name !== 'root.position') return t;
          const vals = Float32Array.from(t.values as ArrayLike<number>);
          const x0 = vals[0], y0 = vals[1], z0 = vals[2];
          for (let i = 0; i + 2 < vals.length; i += 3) { vals[i] = x0; vals[i + 1] = y0; vals[i + 2] = z0; }
          return new THREE.VectorKeyframeTrack(t.name, Array.from(t.times as ArrayLike<number>), Array.from(vals));
        });
      const clip = new THREE.AnimationClip(clipName + '-masked', src.duration, tracks);
      return this.mixer.clipAction(clip);
    };
    for (const n of ['idle', 'walk', 'sprint', 'fall']) {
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
    // ability marker: diamond over a hider, shown only to the seeker
    // whose reveal/thermal/sonar is active (through walls).
    this.marker = new THREE.Sprite(new THREE.SpriteMaterial({
      map: glintTexture(), color: 0xff5964, transparent: true, opacity: 0, depthTest: false,
    }));
    this.marker.scale.setScalar(0.85);
    this.marker.position.y = 2.35;
    this.marker.visible = false;
    this.group.add(this.marker);
    // Seeker flashlight, mounted at the gun. Light + target + cone are
    // children of the character group, so the beam moves WITH the
    // character (position, facing, aim pitch) every frame.
    this.flashlight = new THREE.SpotLight(0xfff2cc, 0, 40, 0.44, 0.55, 1.15);
    this.flashlight.position.set(0.3, 1.02, 0.55);
    this.group.add(this.flashlight);
    this.group.add(this.flashlight.target);
    // Visible beam cone (apex at the gun, opening forward +Z local).
    const coneLen = 15;
    const coneGeo = new THREE.ConeGeometry(Math.tan(0.44) * coneLen, coneLen, 24, 1, true);
    coneGeo.rotateX(-Math.PI / 2);      // apex toward -Z, base +Z
    coneGeo.translate(0, 0, coneLen / 2); // apex at origin
    this.flashCone = new THREE.Mesh(coneGeo, new THREE.MeshBasicMaterial({
      color: 0xffe9a8, transparent: true, opacity: 0,
      blending: THREE.AdditiveBlending, depthWrite: false, side: THREE.DoubleSide, fog: false,
    }));
    this.flashCone.position.copy(this.flashlight.position);
    this.flashCone.renderOrder = 5;
    this.group.add(this.flashCone);
    this.flashLens = new THREE.Sprite(new THREE.SpriteMaterial({
      map: glintTexture(), color: 0xfff6c8, transparent: true, opacity: 0, depthWrite: false,
    }));
    this.flashLens.scale.setScalar(0.55);
    this.flashLens.position.copy(this.flashlight.position);
    this.group.add(this.flashLens);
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
    return out.set(this.pos.x, this.pos.y + 1.55, this.pos.z);
  }
  aimDir(out = new THREE.Vector3()): THREE.Vector3 {
    const d = aimDirection(this.yaw, this.pitch);
    return out.set(d.x, d.y, d.z).normalize();
  }
  height(): number { return 1.72; }

  updateVisual(dt: number, time: number, nightT: number, local: Actor | null) {
    // Smooth render height: ramps/steps/platform edges glide instead
    // of snapping the body (and camera) up/down like a hop.
    if (!this.visualYInit || Math.abs(this.pos.y - this.visualY) > 3.5) {
      this.visualY = this.pos.y; this.visualYInit = true;
    } else {
      this.visualY += (this.pos.y - this.visualY) * (1 - Math.exp(-dt * 11));
      if (Math.abs(this.pos.y - this.visualY) < 0.004) this.visualY = this.pos.y;
    }
    if (this.alive) {
      this.deathYaw = null;
      this.group.position.set(this.pos.x, this.visualY, this.pos.z);
      // Smooth turning for bots/remotes; local player is instant.
      if (this.isLocal) this.visualYaw = this.yaw;
      else this.visualYaw = turnToward(this.visualYaw, this.yaw, dt * 7.5);
      this.group.rotation.y = this.visualYaw;
    } else {
      // Dead: lay still where they fell. Capture spot + facing once;
      // look input / net interpolation must not spin or slide the body.
      if (this.deathYaw === null) {
        this.deathYaw = this.yaw;
        this.deathPos.copy(this.pos);
        this.moving = false; this.sprinting = false;
        this.aiming = false;
        this.velY = 0;
      }
      // Settle to the ground if killed mid-jump, then stop completely.
      const gy = groundHeightAt(world, this.deathPos.x, this.deathPos.z, this.deathPos.y);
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
    const aimRaise = this.aiming ? 0.15 : 0;
    this.gunGroup.position.set(0.3, 0.95 + aimRaise, 0.36);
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
      const airborne = this.pos.y > groundHeightAt(world, this.pos.x, this.pos.z, this.pos.y) + 0.3;
      const lowerName = airborne ? 'fall'
        : this.speedNow > 5.6 ? 'sprint'
        : this.speedNow > 0.35 ? 'walk' : 'idle';
      if (lowerName !== this.curLower) {
        const next = this.lowerActions.get(lowerName) || this.lowerActions.get('idle');
        const prev = this.lowerActions.get(this.curLower);
        if (next) { next.reset().setEffectiveWeight(1).fadeIn(0.16).play(); }
        if (prev && prev !== next) prev.fadeOut(0.16);
        this.curLower = lowerName;
      }
      const low = this.lowerActions.get(this.curLower);
      if (low) {
        // Walk cycle synced to actual ground speed: stride rate scales
        // with m/s so feet plant instead of skating at any pace
        // (quiet walk, normal walk, sprint, speed-burst).
        low.timeScale = this.curLower === 'walk' || this.curLower === 'sprint'
          ? THREE.MathUtils.clamp(this.speedNow / 4.4, 0.42, 1.55) : 1;
      }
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
    // Flashlight for seekers at night; FLASHLIGHT FLOOD = mega beam.
    // The target is in CHARACTER-LOCAL space (forward = +Z): the old
    // code wrote the world aim direction into the rotated group's
    // local space, so the beam double-rotated and did not follow the
    // character. Now it tracks movement + facing + aim pitch, with
    // the pitch smoothed so the beam glides instead of snapping.
    const flood = this.ability === 'flood' && abilityActive(this.abilityState, time);
    const fl = this.role === 'seeker' && this.alive ? nightT * (flood ? 560 : 190) : 0;
    this.flashlight.intensity = fl;
    this.flashlight.distance = flood ? 66 : 40;
    this.flashlight.angle = flood ? 0.72 : 0.44;
    this.flPitch += (this.pitch - this.flPitch) * (1 - Math.exp(-dt * 14));
    const beamLen = flood ? 30 : 18;
    this.flashlight.target.position.set(
      0.3,
      1.02 + Math.sin(this.flPitch) * beamLen,
      0.55 + Math.cos(this.flPitch) * beamLen,
    );
    const coneMat = this.flashCone.material as THREE.MeshBasicMaterial;
    const coneOn = this.role === 'seeker' && this.alive && nightT > 0.25;
    this.flashCone.visible = coneOn;
    this.flashLens.visible = coneOn;
    if (coneOn) {
      coneMat.opacity = nightT * (flood ? 0.19 : 0.135);
      const cs = flood ? 1.75 : 1;
      this.flashCone.scale.set(cs, cs, flood ? 1.5 : 1);
      this.flashCone.rotation.x = -this.flPitch;
      (this.flashLens.material as THREE.SpriteMaterial).opacity = nightT * 0.85;
    }
    // ability marker over hiders for the local seeker who fired it
    let markerO = 0;
    if (local && local.role === 'seeker' && local.alive && this.role === 'hider' && this.alive) {
      const st = local.abilityState;
      if (showsMarkers(st, time, local.aiming)) markerO = 0.95;
      else if (st.ability === 'sonar' && abilityActive(st, time) && this.moving) markerO = 0.75;
      if (markerO > 0 && local.ability) {
        (this.marker.material as THREE.SpriteMaterial).color.setHex(abilityById(local.ability).color);
      }
    }
    (this.marker.material as THREE.SpriteMaterial).opacity = markerO;
    this.marker.visible = markerO > 0.02;
    if (this.marker.visible) this.marker.scale.setScalar(0.8 + 0.18 * Math.sin(time * 9));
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
  const geo = new THREE.CylinderGeometry(0.045, 0.014, len, 8, 1, true);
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
flashSprite.scale.setScalar(1.45);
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
  const points = new THREE.Points(geo, new THREE.PointsMaterial({ color, size: 0.2, transparent: true, opacity: 1, depthWrite: false, blending: THREE.AdditiveBlending }));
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
const HIDE_TIME = 35; // giant bedroom (120 units): fair time to reach furniture high ground (maps ROOM_TIMERS)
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
  huntStartedAt: 0,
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

// ============================== Seeker abilities ==============================
// One mystery ability per seeker per round, NOT told which. Firing it
// names it (banner + signature sound). Host assigns + validates the
// one use; guests ask with {t:'ability'} and everyone gets the
// {t:'abilityUsed'} broadcast so effects render everywhere.
function updateAbilityButton() {
  const el = document.getElementById('btnAbility');
  if (!el) return;
  const me = localActor();
  const show = !!me && me.alive && me.role === 'seeker'
    && (game.phase === 'hunt' || game.phase === 'hide') && !spinnerActive && !killCam.active;
  el.classList.toggle('hidden', !show);
  el.classList.toggle('used', !!me && me.abilityUsed);
  (el as HTMLButtonElement).disabled = !!me && me.abilityUsed;
}
/** Local player pressed ABILITY (touch button / Q key / click). */
function requestLocalAbility() {
  const me = localActor();
  if (!me || me.role !== 'seeker' || !me.alive) return;
  if (game.phase === 'hide') { centerMsg('Your mystery ability unlocks at night.', 1800); sfx.abilityDenied(); return; }
  if (game.phase !== 'hunt') return;
  if (me.abilityUsed) { centerMsg('Ability already used.', 1400); sfx.abilityDenied(); return; }
  if (mode === 'guest') {
    net.send('host', { t: 'ability' }); // host validates one-use + reveals which
    return;
  }
  activateAbility(me, nowS());
}
/**
 * Host/solo authoritative activation. Validates via pure logic,
 * applies the effect, names it to its owner, broadcasts to guests.
 */
function activateAbility(a: Actor, now: number): boolean {
  const st = a.abilityState;
  const def = useAbility(st, game.phase, now);
  if (!def) return false;
  a.abilityUsed = true;
  a.abilityUntil = st.activeUntil;
  applyAbilityEffect(a, def.id, now, true);
  if (mode === 'host') {
    net.broadcast({ t: 'abilityUsed', id: a.id, ability: def.id, left: Math.max(0, a.abilityUntil - now) });
  }
  updateAbilityButton();
  return true;
}
/** Render/announce an ability that just fired (owner or remote). */
function applyAbilityEffect(a: Actor, ability: AbilityId, now: number, announce: boolean) {
  const def = abilityById(ability);
  a.ability = ability;
  a.abilityUsed = true;
  if (a.abilityUntil <= now && def.duration > 0) a.abilityUntil = now + def.duration;
  spawnShockwave(a.pos, def.color);
  spawnBurst(a.eyePos(new THREE.Vector3()), def.color, 22, 3.6);
  const me = localActor();
  if (announce && a.isLocal) {
    banner(def.name);
    centerMsg(def.desc, 3200);
    sfx.ability(ability);
    vibrate([40, 40, 90]);
  } else if (announce && me && me.alive) {
    killFeed(`${a.name} used ${def.name.replace('!', '')}`);
    const d = me.pos.distanceTo(a.pos);
    if (d < 60) sfx.ability(ability);
  }
  if (ability === 'decoy' && mode !== 'guest') {
    // Fake shot elsewhere: sound + glint + tracer from a random spot
    // 16-30m away, and enemy bots investigate / flinch toward it.
    const ang = Math.random() * Math.PI * 2;
    const dist = 16 + Math.random() * 14;
    const lim = (world?.bounds || 108) - 6;
    const spot = new THREE.Vector3(
      THREE.MathUtils.clamp(a.pos.x + Math.sin(ang) * dist, -lim, lim), 1.55,
      THREE.MathUtils.clamp(a.pos.z + Math.cos(ang) * dist, -lim, lim));
    const dir = new THREE.Vector3(Math.sin(ang + 2.2), 0.02, Math.cos(ang + 2.2)).normalize();
    const end = spot.clone().addScaledVector(dir, 42);
    spawnTracer(spot, end, def.color);
    spawnBurst(spot, 0xfff6b0, 14, 2.4);
    if (me && !a.isLocal) {
      const to = new THREE.Vector3().subVectors(spot, me.pos);
      sfx.farShoot(to.length(), Math.sin(angleDiff(Math.atan2(to.x, to.z), look.yaw)) * -0.85);
    }
    for (const e of game.actors) {
      if (!e.isBot || !e.alive || e.role === a.role) continue;
      e.bot.lastSeenPos.copy(spot);
      e.bot.lastSeenAt = now;
      if (e.role === 'seeker') e.bot.state = 'investigate';
      else if (e.bot.state === 'hidden') e.bot.peekAt = Math.min(e.bot.peekAt, now + 2.5);
    }
    if (mode === 'host') {
      net.broadcast({ t: 'decoyFx', x: spot.x, y: spot.y, z: spot.z, tx: end.x, ty: end.y, tz: end.z });
    }
  }
  if ((ability === 'reveal' || ability === 'sonar' || ability === 'thermal') && a.isBot) {
    // AI seeker gains the information: head for the nearest hider
    // (sonar only hears moving ones; reveal/thermal see everyone).
    const hiders = game.actors.filter(e => e.role === 'hider' && e.alive
      && (ability !== 'sonar' || e.moving));
    hiders.sort((x, y) => a.pos.distanceTo(x.pos) - a.pos.distanceTo(y.pos));
    if (hiders.length) {
      a.bot.lastSeenPos.copy(hiders[0].pos);
      a.bot.lastSeenAt = now;
      a.bot.state = 'investigate';
      a.bot.detect = Math.max(a.bot.detect, 0.35);
    }
  }
  updateAbilityButton();
}

// ============================== Kill cam + spectate =============================
// On death: ~2.6s reconstruction (camera rides the killer's shot to
// your character, killer + gun named), tap to skip, then spectate
// living players with big side arrows. DOM is JS-created (no HTML edit).
interface KillCamInfo {
  killerId: string; killerName: string; gunName: string;
  origin: THREE.Vector3; end: THREE.Vector3; victimPos: THREE.Vector3;
}
const killCam: { active: boolean; startedAt: number; info: KillCamInfo | null } = {
  active: false, startedAt: 0, info: null,
};
const KILLCAM_SECS = 2.6;
let spectateId = '';
const killCamEl = document.createElement('div');
killCamEl.style.cssText = 'position:fixed;inset:0;z-index:28;display:none;pointer-events:auto;'
  + 'background:linear-gradient(180deg,rgba(10,6,24,.45),transparent 30%,transparent 62%,rgba(10,6,24,.72));'
  + 'color:#fff;text-align:center;font-family:inherit';
killCamEl.innerHTML = '<div style="margin-top:9vh;font-weight:900;letter-spacing:3px;font-size:15px;color:#ff8f9a">KILL CAM</div>'
  + '<div id="kcName" style="font-weight:900;font-size:34px;text-shadow:0 3px 0 rgba(0,0,0,.5)"></div>'
  + '<div id="kcGun" style="font-weight:800;font-size:17px;color:#ffd23f"></div>'
  + '<div style="position:absolute;bottom:7vh;left:0;right:0;font-weight:800;font-size:14px;opacity:.85">Tap to skip</div>';
document.body.appendChild(killCamEl);
killCamEl.addEventListener('pointerdown', (e) => { e.preventDefault(); endKillCam(); });
const spectateEl = document.createElement('div');
spectateEl.style.cssText = 'position:fixed;inset:0;z-index:27;display:none;pointer-events:none;color:#fff;font-family:inherit';
spectateEl.innerHTML =
  '<button id="specPrev" aria-label="Previous player" style="pointer-events:auto;position:absolute;left:max(14px,env(safe-area-inset-left));top:50%;transform:translateY(-50%);width:68px;height:96px;border-radius:20px;border:3px solid rgba(255,255,255,.6);background:rgba(16,24,60,.55);color:#fff;font-size:34px;font-weight:900">&#8249;</button>'
  + '<button id="specNext" aria-label="Next player" style="pointer-events:auto;position:absolute;right:max(14px,env(safe-area-inset-right));top:50%;transform:translateY(-50%);width:68px;height:96px;border-radius:20px;border:3px solid rgba(255,255,255,.6);background:rgba(16,24,60,.55);color:#fff;font-size:34px;font-weight:900">&#8250;</button>'
  + '<div id="specLabel" style="position:absolute;top:calc(10px + env(safe-area-inset-top));left:0;right:0;text-align:center;font-weight:900;font-size:19px;text-shadow:0 2px 0 rgba(0,0,0,.55)"></div>';
document.body.appendChild(spectateEl);
function startKillCam(info: KillCamInfo) {
  if (game.phase === 'end') return;
  killCam.active = true;
  killCam.startedAt = nowS();
  killCam.info = info;
  aiming = false;
  setScoped(false);
  (document.getElementById('kcName')!).textContent = info.killerName + ' got you';
  (document.getElementById('kcGun')!).textContent = info.gunName;
  killCamEl.style.display = 'block';
  spectateEl.style.display = 'none';
  spawnTracer(info.origin, info.end, 0xffd23f);
  sfx.killcam();
  vibrate([90, 60, 90]);
  updateAbilityButton();
}
function endKillCam() {
  if (!killCam.active) return;
  killCam.active = false;
  killCamEl.style.display = 'none';
  beginSpectate();
}
function livingSpectateTargets(): Actor[] {
  return game.actors.filter(a => a.alive && !a.isLocal);
}
function beginSpectate() {
  const targets = livingSpectateTargets();
  if (!targets.length || game.phase === 'end' || game.phase === 'menu') { spectateEl.style.display = 'none'; return; }
  if (!targets.some(a => a.id === spectateId)) spectateId = targets[0].id;
  spectateEl.style.display = 'block';
  updateSpectateLabel();
}
function cycleSpectate(dir: number) {
  const targets = livingSpectateTargets();
  if (!targets.length) return;
  const i = targets.findIndex(a => a.id === spectateId);
  spectateId = targets[(((i + dir) % targets.length) + targets.length) % targets.length].id;
  sfx.spectate();
  updateSpectateLabel();
}
function updateSpectateLabel() {
  const a = game.actors.find(x => x.id === spectateId);
  const el = document.getElementById('specLabel');
  if (el && a) el.textContent = `SPECTATING ${a.name} — ${a.role.toUpperCase()}`;
}
function hideKillCamSpectate() {
  killCam.active = false;
  killCamEl.style.display = 'none';
  spectateEl.style.display = 'none';
  spectateId = '';
}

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
  // ONE mode, ONE map, every entry point (solo PLAY, PLAY AGAIN, host
  // START, guest 'again'). No weather indoors (Dawud's order).
  game.mode = forceMode(game.mode);
  hideKillCamSpectate();
  rebuildWorld(ROOM_MAP);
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
    a.yaw = Math.PI; // face into the room (-Z is yaw PI with our convention: dir=(sin,cos) -> (0,-1))
  });
  for (const a of game.actors) {
    a.hp = maxHpForMode(ACTIVE_MODE); a.alive = true;
    a.elims = 0; a.survivedSecs = 0;
    a.rangeScore = 0; a.rangeHits = 0; a.rangeStreak = 0; a.emoteClip = '';
    a.input = emptyInput(); a.nextShotAt = 0; a.velY = 0; a.speedNow = 0;
    a.ability = null; a.abilityUsed = false; a.abilityUntil = 0;
    a.abilityDelay = 12 + Math.random() * 42;
    a.bot.state = a.role === 'hider' ? 'toHide' : 'caged';
    a.bot.detect = 0; a.bot.seenId = '';
    a.bot.peekAt = 0; a.bot.nextRelocateAt = 0; a.bot.quietRelocate = false;
    a.bot.sweep = []; a.bot.sweepIdx = 0; a.bot.scanUntil = 0;
    a.bot.reactAt = 0; a.bot.shotsFired = 0; a.bot.detourUntil = 0;
    a.bot.spottedAt = -99; a.bot.freezeUntil = 0; a.bot.stuckAt = 0;
    a.visualYaw = a.yaw;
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
  // Mystery abilities: one random roll per seeker (human + AI), not
  // told which. Guests are NOT sent their roll — the host reveals it
  // only when they fire it, so it stays a surprise.
  const rolls = assignAbilities(seekers.map(a => a.id));
  for (const a of seekers) a.ability = rolls.get(a.id) || null;
  seekerMemory.lastKnownAt = -99; seekerMemory.lastKnownBy = '';
  seekerMemory.checked.clear();
  game.phase = 'hide';
  game.huntStartedAt = 0;
  game.nightT = 0; // round ALWAYS starts in bright daytime
  // Role spinner runs first; the hide clock includes it, so nobody loses
  // hiding time while their role is being revealed.
  game.phaseEndsAt = nowS() + SPIN_SECS + HIDE_TIME;
  game.winner = '';
  sunsetWarned = false;
  game.startedAt = nowS();
  if (mode === 'host') {
    net.broadcast({ t: 'start', roster: rosterMsg(), phaseEndsIn: SPIN_SECS + HIDE_TIME, gameMode: ACTIVE_MODE, map: ROOM_MAP });
  }
  const me = localActor();
  hideAllScreens();
  showRoleSpinner(me?.role ?? 'hider', () => {
    showGameUI();
    sfx.hideStart();
    centerMsg(me?.role === 'seeker'
      ? 'TARGET RANGE: shoot targets for bonus coins. Mystery ability unlocks at night.'
      : `RUN AND HIDE. ${HIDE_TIME} seconds.`, 4200);
    updateAbilityButton();
  });
}

function rosterMsg() {
  return game.actors.map(a => ({ id: a.id, name: a.name, role: a.role, gun: a.gun.id, skin: a.skin.id, outfit: a.outfitId, gear: a.gearId, isBot: a.isBot, x: a.pos.x, z: a.pos.z, yaw: a.yaw, abilityUsed: a.abilityUsed }));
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
  // Bots hear the shot: seekers investigate the shooter's position,
  // hiders note the danger (and relocate if it was close).
  for (const a of game.actors) {
    if (a.isBot && a.alive && a.role !== shooter.role && a.pos.distanceTo(shooter.pos) < 68) {
      a.bot.lastSeenPos.copy(shooter.pos);
      a.bot.lastSeenAt = now;
      if (a.role === 'seeker' && a.bot.state !== 'engage') {
        a.bot.state = 'investigate'; a.bot.checkQueue = [];
        seekerMemory.lastKnown.copy(shooter.pos);
        seekerMemory.lastKnownAt = now;
        seekerMemory.lastKnownBy = a.id;
      }
      else if (a.role === 'hider' && a.bot.state === 'hidden') {
        a.bot.peekAt = now + 5 + Math.random() * 6;
        if (a.pos.distanceTo(shooter.pos) < 24) a.bot.nextRelocateAt = Math.min(a.bot.nextRelocateAt || now + 2, now + 2);
      }
    }
  }
  let infected = false;
  if (victim) {
    victim.lastHurtAt = now;
    infected = shouldInfect(ACTIVE_MODE, shooter.role, victim.role);
    if (infected) {
      // Infected Night: a seeker's hit converts the hider into a seeker.
      victim.setRole('seeker');
      victim.hp = maxHpForMode(ACTIVE_MODE);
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
      victim.hp -= damageForMode(ACTIVE_MODE, shooter.gun.damage);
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
    if (!victim.alive && victim.isLocal) {
      startKillCam({
        killerId: shooter.id, killerName: shooter.name, gunName: shooter.gun.name,
        origin: origin.clone(), end: end.clone(), victimPos: victim.pos.clone(),
      });
    }
    if (mode === 'host') {
      net.send(shooter.id, { t: 'hitconfirm', killed: infected || !victim.alive });
      net.send(victim.id, { t: infected ? 'infected' : 'hurt' });
      if (!victim.alive) {
        net.send(victim.id, {
          t: 'killcam', killerId: shooter.id, killerName: shooter.name, gunName: shooter.gun.name,
          ox: origin.x, oy: origin.y, oz: origin.z, tx: end.x, ty: end.y, tz: end.z,
        });
      }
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
    if (a.elims > 0) lines.push([`Eliminations x${a.elims}`, a.elims * 25]);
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
    game.huntStartedAt = now;
    game.phaseEndsAt = now + modeById(ACTIVE_MODE).huntTime;
    beginRangeDrop(); // walls drop, range disappears, seekers released
    banner('NIGHT FALLS');
    centerMsg('Seekers released. Hiders, fight back.'
      + (localActor()?.role === 'seeker' ? ' Tap ABILITY to fire your mystery ability.' : ''), 3600);
    sfx.night();
    buildSeekerSweeps();
    for (const a of game.actors) {
      if (a.role === 'seeker' && a.isBot) a.bot.state = 'sweep';
      if (a.role === 'hider' && a.isBot) a.bot.state = 'hidden';
    }
    updateAbilityButton();
    if (mode === 'host') net.broadcast({ t: 'phase', phase: 'hunt', endsIn: modeById(ACTIVE_MODE).huntTime });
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
    const elapsed = modeById(ACTIVE_MODE).huntTime - left;
    game.nightT = left < 6 ? left / 6 : Math.min(1, 0.85 + Math.max(0, elapsed) / 4 * 0.15);
  } else if (game.phase === 'end') {
    game.nightT = Math.max(0, game.nightT - dt / 4);
  }

  for (const a of game.actors) {
    if (!a.alive) { a.moving = false; a.sprinting = false; a.aiming = false; continue; }
    if (a.role === 'hider' && game.phase === 'hunt') a.survivedSecs += dt;
    // regen
    const maxHp = maxHpForMode(ACTIVE_MODE);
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
        alive: a.alive, role: a.role, aim: a.aiming, move: a.moving, sprint: a.sprinting, speed: +a.speedNow.toFixed(2),
        // ability identity only AFTER it is spent (it is named then anyway)
        ab: a.abilityUsed ? a.ability : null, abLeft: Math.max(0, +(a.abilityUntil - now).toFixed(2)),
      })),
    });
  }
}

function stepActor(a: Actor, dt: number, now: number) {
  const inp = a.input;
  a.yaw = inp.yaw;
  a.pitch = THREE.MathUtils.clamp(inp.pitch, -1.25, 1.25);
  a.aiming = inp.aim && (game.phase === 'hunt' || game.phase === 'hide');
  const caged = game.phase === 'hide' && a.role === 'seeker';
  let speed = (inp.sprint && !a.aiming ? 7.4 : 4.9) * (inp.speedScale || 1);
  speed *= speedMultiplier(a.abilityState, now); // SPEED BURST
  if (a.aiming) speed = Math.min(speed, 2.4);
  const fwd = new THREE.Vector3(Math.sin(a.yaw), 0, Math.cos(a.yaw));
  const right = new THREE.Vector3(-fwd.z, 0, fwd.x);
  const wish = new THREE.Vector3()
    .addScaledVector(fwd, inp.mz)
    .addScaledVector(right, inp.mx);
  const mag = Math.min(1, wish.length());
  a.moving = mag > 0.08 && !caged;
  a.sprinting = a.moving && inp.sprint && !a.aiming;
  const prevX = a.pos.x, prevZ = a.pos.z;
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
  // No jump: gravity only settles falls off furniture edges. Ramps/steps
  // snap up; small drops snap down; big drops fall and land.
  const groundY = groundHeightAt(world, a.pos.x, a.pos.z, a.pos.y);
  if (a.pos.y > groundY + 0.55) {
    a.velY -= 14 * dt;
    a.pos.y += a.velY * dt;
    if (a.pos.y <= groundY) {
      if (a.isLocal && a.velY < -4.5) sfx.land();
      a.pos.y = groundY; a.velY = 0;
    }
  } else {
    a.pos.y = groundY;
    a.velY = 0;
  }
  a.speedNow = dt > 0 ? Math.hypot(a.pos.x - prevX, a.pos.z - prevZ) / dt : 0;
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
// Seekers: systematic sweep of scored hide spots (under bed, shelves,
// desk, castle, behind cover) in a nearest-neighbour tour, split between
// the two seekers so they cover different halves; investigate shots
// and scope glints; fair aim (reaction delay + first-shot wobble).
// Hiders: strong standing spots, freeze while watched, relocate when
// spotted/shot at, quiet dark routes, never cluster, never wander lit
// open ground. Steering probes ahead/sides so bots slide around walls
// instead of grinding them; stuck bots detour and repath.

function botMoveToward(a: Actor, target: THREE.Vector3, dt: number, sprint = false): number {
  const now = nowS();
  const b = a.bot;
  // Active detour (wall avoidance) overrides the goal briefly.
  let goal = target;
  if (now < b.detourUntil && a.pos.distanceTo(b.detour) > 0.8) goal = b.detour;
  const to = new THREE.Vector3().subVectors(goal, a.pos); to.y = 0;
  const dist = Math.hypot(target.x - a.pos.x, target.z - a.pos.z);
  if (to.length() < 0.55) { a.input.mx = 0; a.input.mz = 0; a.input.sprint = false; return dist; }
  const desiredYaw = Math.atan2(to.x, to.z);
  if (!a.input.aim) a.input.yaw = turnToward(a.input.yaw, desiredYaw, dt * 5.5);
  // Steering: probe ahead; if blocked, pick the veer side whose probe
  // is clearer and that still makes progress toward the goal.
  const eye = a.eyePos(new THREE.Vector3());
  const probeClear = (yaw: number, len: number) => {
    const d = new THREE.Vector3(Math.sin(yaw), 0, Math.cos(yaw));
    return raycastWorld(world, eye, d, len);
  };
  let moveYaw = desiredYaw;
  const ahead = probeClear(desiredYaw, 2.1);
  if (ahead < 1.55) {
    let bestScore = -Infinity;
    for (const side of [1, -1]) {
      for (const ang of [0.65, 1.15, 1.65]) {
        const yaw = desiredYaw + side * ang;
        const clear = probeClear(yaw, 2.4);
        const progress = Math.cos(ang); // still heading roughly to goal
        const score = clear * 1.4 + progress * 1.2 + (side === b.veerSide ? 0.25 : 0);
        if (score > bestScore) { bestScore = score; moveYaw = yaw; b.veerSide = side; }
      }
    }
    // Face the way we are actually sliding so the walk cycle matches.
    if (!a.input.aim) a.input.yaw = turnToward(a.input.yaw, moveYaw, dt * 6);
  }
  const md = new THREE.Vector3(Math.sin(moveYaw), 0, Math.cos(moveYaw));
  const f = new THREE.Vector3(Math.sin(a.input.yaw), 0, Math.cos(a.input.yaw));
  const r = new THREE.Vector3(-f.z, 0, f.x);
  a.input.mz = md.dot(f);
  a.input.mx = md.dot(r);
  a.input.sprint = sprint;
  return dist;
}
/** Move toward a target, routing via ramp waypoints for high ground. */
function botNavigate(a: Actor, target: THREE.Vector3, dt: number, sprint = false): number {
  const targetRoof = target.y > 1.5;
  const onRoof = a.pos.y > 1.5;
  if (targetRoof !== onRoof && world.roofAccess.length) {
    const roofPoint = targetRoof ? target : a.pos;
    let best = world.roofAccess[0];
    let bestD = Infinity;
    for (const ra of world.roofAccess) {
      const d = ra.spot.distanceTo(roofPoint);
      if (d < bestD) { bestD = d; best = ra; }
    }
    if (targetRoof) {
      if (a.pos.y < 0.4 && a.pos.distanceTo(best.base) > 1.3) {
        botMoveToward(a, best.base, dt, sprint);
        return a.pos.distanceTo(target);
      }
      if (a.pos.distanceTo(best.top) > 0.9) {
        botMoveToward(a, best.top, dt, false);
        return a.pos.distanceTo(target);
      }
    } else {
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
function botStop(a: Actor) { a.input.mx = 0; a.input.mz = 0; a.input.sprint = false; a.input.speedScale = 1; }

function botCanSee(a: Actor, target: Actor, _now: number): boolean {
  if (!target.alive) return false;
  const dist = a.pos.distanceTo(target.pos);
  const lit = litAmount(world, target.pos);
  // Dark + still + standing in cover = hard to spot; lit / moving /
  // aiming (glint) = easy.
  let range = 26 + lit * 44;
  // Seeker flashlight: a hider inside the beam cone is lit up and
  // spotted much farther; outside the cone the dark still hides them.
  if (a.role === 'seeker' && game.nightT > 0.3) {
    const toT = new THREE.Vector3().subVectors(target.pos, a.pos);
    const beamAng = Math.abs(angleDiff(Math.atan2(toT.x, toT.z), a.yaw));
    const pitchAng = Math.abs(Math.atan2(toT.y, Math.hypot(toT.x, toT.z)) - a.pitch);
    if (beamAng < 0.46 && pitchAng < 0.5 && dist < 46) range = Math.max(range, 46);
  }
  if (!target.moving) range *= 0.72;
  if (target.aiming) range *= 1.25;
  if (target.sprinting) range *= 1.15;
  // THERMAL SCOPE: scoped seeker sees hiders through walls.
  const thermal = a.ability === 'thermal' && abilityActive(a.abilityState, nowS()) && a.aiming;
  if (thermal && a.role === 'seeker') return dist < 85;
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

function dist0(a: THREE.Vector3, b: THREE.Vector3): number { return a.distanceTo(b); }
function botAimAndShoot(a: Actor, target: Actor, dt: number, now: number) {
  const eye = a.eyePos(new THREE.Vector3());
  const tp = target.eyePos(new THREE.Vector3());
  tp.y -= 0.25;
  // Lead a moving target a little (bolt travel is instant, but the
  // aim swing lags): competent, not aimbot — capped lead.
  if (target.moving && dist0(tp, eye) > 12) {
    const lead = Math.min(0.22, dist0(tp, eye) / 220);
    tp.x += Math.sin(target.yaw) * target.speedNow * lead * (target.sprinting ? 1 : 0.6);
    tp.z += Math.cos(target.yaw) * target.speedNow * lead * (target.sprinting ? 1 : 0.6);
  }
  const to = new THREE.Vector3().subVectors(tp, eye);
  const dist = to.length();
  const desiredYaw = Math.atan2(to.x, to.z);
  const desiredPitch = Math.asin(THREE.MathUtils.clamp(to.y / dist, -1, 1));
  const turnRate = 2.4 * a.bot.skill;
  a.input.yaw = turnToward(a.input.yaw, desiredYaw, dt * turnRate);
  a.input.pitch += THREE.MathUtils.clamp(desiredPitch - a.input.pitch, -dt * turnRate, dt * turnRate);
  a.input.aim = true;
  const aligned = Math.abs(angleDiff(desiredYaw, a.input.yaw)) < 0.06 && Math.abs(desiredPitch - a.input.pitch) < 0.06;
  // Fair aim: reaction delay after spotting, a beat between shots, and
  // real miss chance — first shot wilder, moving/dark targets harder.
  if (aligned && now >= a.bot.reactAt && now >= a.bot.aimUntil && now >= a.nextShotAt) {
    const lit = litAmount(world, target.pos);
    let err = (0.016 + dist * 0.00055) / a.bot.skill
      * (target.moving ? 1.8 : 1)
      * (target.sprinting ? 1.35 : 1)
      * (1.25 - lit * 0.45);
    if (a.bot.shotsFired === 0) err *= 1.9; // opening shot often misses
    a.input.yaw += (Math.random() - 0.5) * 2 * err;
    a.input.pitch += (Math.random() - 0.5) * 2 * err;
    a.input.fire = true;
    a.bot.shotsFired++;
    a.bot.aimUntil = now + 0.65 + Math.random() * 0.95;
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
    minThreatDist: quiet ? 26 : 34,
    exclude: a.bot.hideSpot,
  });
  a.bot.hideSpot.copy(pick.spot);
  a.bot.hideScore = Math.round(pick.total);
  a.bot.state = 'flee';
  a.bot.quietRelocate = quiet;
  a.bot.peekAt = now + 6 + Math.random() * 7;
  a.bot.nextRelocateAt = now + 24 + Math.random() * 14;
}

/**
 * Build each AI seeker's sweep: the best hide spots in a sensible
 * nearest-neighbour tour from the seeker spawn, interleaved between
 * seekers so they clear different ground instead of following each
 * other. Rooftops, alleys and shadow spots are all in the scored list.
 */
// Shared seeker team memory: one seeker spotting/hearing a hider
// sends the other to cut them off, and spots one seeker cleared are
// skipped by the other for a while (no double-checking the same bed).
const seekerMemory = {
  lastKnown: new THREE.Vector3(), lastKnownAt: -99, lastKnownBy: '',
  checked: new Map<string, number>(),
};
const spotKey = (v: THREE.Vector3) => `${Math.round(v.x)},${Math.round(v.y)},${Math.round(v.z)}`;
function buildSeekerSweeps() {
  const seekers = game.actors.filter(a => a.isBot && a.role === 'seeker');
  if (!seekers.length) return;
  const scored = scoredHideSpots(world).slice(0, 40).map(c => c.spot.clone());
  // nearest-neighbour tour
  const tour: THREE.Vector3[] = [];
  let cur = world.seekerSpawn.clone();
  const pool = [...scored];
  while (pool.length) {
    let bi = 0, bd = Infinity;
    pool.forEach((p, i) => { const d = p.distanceTo(cur); if (d < bd) { bd = d; bi = i; } });
    cur = pool.splice(bi, 1)[0];
    tour.push(cur.clone());
  }
  seekers.forEach((a, si) => {
    a.bot.sweep = tour.filter((_, i) => i % seekers.length === si);
    // sprinkle patrol points so open ground between spots gets crossed
    a.bot.sweepIdx = 0;
  });
}

function botThink(a: Actor, dt: number, now: number) {
  const b = a.bot;
  a.input.fire = false;
  a.input.speedScale = 1;
  // Stuck detection -> detour waypoint to the side + repath. A bot
  // that is trying to move but not progressing slides around the
  // obstacle instead of grinding the wall forever.
  if (now - b.stuckAt > 1.1) {
    if (a.moving && a.pos.distanceTo(b.lastPos) < 0.4 && now >= b.detourUntil) {
      b.veerSide = -b.veerSide;
      const sideYaw = a.yaw + b.veerSide * (Math.PI / 2);
      const lim = (world?.bounds || 108) - 4;
      b.detour.set(
        THREE.MathUtils.clamp(a.pos.x + Math.sin(sideYaw) * 5, -lim, lim), a.pos.y,
        THREE.MathUtils.clamp(a.pos.z + Math.cos(sideYaw) * 5, -lim, lim));
      b.detourUntil = now + 1.6;
      b.repathAt = 0;
    }
    b.lastPos.copy(a.pos);
    b.stuckAt = now;
  }

  if (game.phase === 'hide') {
    a.input.aim = false;
    if (a.role === 'hider') {
      const d = botNavigate(a, b.hideSpot, dt, true);
      if (d < 1.15) {
        botStop(a);
        // Face outward from cover so they watch the approach.
        if (b.state !== 'hidden') {
          b.state = 'hidden';
          b.peekAt = now + 7 + Math.random() * 8;
          b.nextRelocateAt = now + 26 + Math.random() * 16;
        }
      }
    } else {
      // Seeker bots use the target range too.
      botStop(a);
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
    // Spot a hider (nearest visible), or catch a scope glint.
    let seen: Actor | null = null;
    for (const e of enemies) {
      if (botCanSee(a, e, now) && (!seen || a.pos.distanceTo(e.pos) < a.pos.distanceTo(seen.pos))) seen = e;
    }
    if (!seen) {
      for (const e of enemies) {
        if (!e.aiming || a.pos.distanceTo(e.pos) > 70) continue;
        if (hasLOS(world, a.eyePos(new THREE.Vector3()), e.eyePos(new THREE.Vector3()))) {
          b.lastSeenPos.copy(e.pos);
          b.lastSeenAt = now;
          if (b.state !== 'engage') b.state = 'investigate';
          break;
        }
      }
    }
    if (seen) {
      if (b.seenId !== seen.id || b.detect <= 0.05) {
        b.reactAt = now + (0.4 + Math.random() * 0.35) / b.skill; // reaction time
        b.shotsFired = 0;
      }
      b.seenId = seen.id;
      b.lastSeenPos.copy(seen.pos);
      b.lastSeenAt = now;
      seekerMemory.lastKnown.copy(seen.pos);
      seekerMemory.lastKnownAt = now;
      seekerMemory.lastKnownBy = a.id;
      const lit = litAmount(world, seen.pos);
      b.detect += dt * (0.6 + lit * 1.6 + (seen.moving ? 0.5 : 0)) * b.skill;
    } else {
      b.detect = Math.max(0, b.detect - dt * 0.65);
    }
    const target = game.actors.find(e => e.id === b.seenId && e.alive);
    if (target && b.detect > 0.55 && now - b.lastSeenAt < 2.5) {
      b.state = 'engage';
      const d = a.pos.distanceTo(target.pos);
      if (d > 16) botNavigate(a, target.pos, dt, d > 34);
      else if (d < 7) botMoveToward(a, a.pos.clone().add(new THREE.Vector3(a.pos.x - target.pos.x, 0, a.pos.z - target.pos.z)), dt, false);
      else botStop(a);
      botAimAndShoot(a, target, dt, now);
      return;
    }
    a.input.aim = false;
    // AI mystery ability at a sensible moment (pure decision logic).
    const huntElapsed = game.huntStartedAt ? now - game.huntStartedAt : 0;
    if (shouldAiUseAbility({
      ability: a.ability, used: a.abilityUsed,
      huntElapsed, huntLeft: Math.max(0, game.phaseEndsAt - now),
      sinceContact: now - b.lastSeenAt,
      targetDist: b.sweep.length ? a.pos.distanceTo(b.sweep[b.sweepIdx % b.sweep.length]) : Infinity,
      delay: a.abilityDelay,
    })) {
      activateAbility(a, now);
    }
    // Teammate spotted/heard someone: cut toward that area instead of
    // continuing a stale sweep on the far side of the room.
    if (b.state !== 'investigate' && seekerMemory.lastKnownBy !== a.id
      && now - seekerMemory.lastKnownAt < 9
      && a.pos.distanceTo(seekerMemory.lastKnown) > 18) {
      b.lastSeenPos.copy(seekerMemory.lastKnown);
      b.lastSeenAt = seekerMemory.lastKnownAt;
      b.state = 'investigate';
      b.checkQueue = [];
    }
    if (b.state === 'investigate' && now - b.lastSeenAt < 20) {
      const goal = b.checkQueue.length ? b.checkQueue[0] : b.lastSeenPos;
      const d = botNavigate(a, goal, dt, a.pos.distanceTo(goal) > 26);
      if (d < 2.6) {
        // Arrived: scan (yaw + pitch, checking under/on furniture),
        // then clear the nearest hide spots around the last-known
        // position before resuming the sweep — hiders slip to the
        // next cover, so check the cover, not just the point.
        if (!b.scanUntil) {
          b.scanUntil = now + 1.4;
          if (!b.checkQueue.length) {
            b.checkQueue = scoredHideSpots(world)
              .map(c => c.spot)
              .filter(sp => sp.distanceTo(b.lastSeenPos) < 26 && sp.distanceTo(b.lastSeenPos) > 3)
              .slice(0, 3)
              .map(sp => sp.clone());
          }
        }
        botStop(a);
        a.input.yaw += dt * 1.7 * b.veerSide;
        a.input.pitch = Math.sin(now * 1.6) * 0.32;
        if (now >= b.scanUntil) {
          b.scanUntil = 0;
          if (b.checkQueue.length) {
            seekerMemory.checked.set(spotKey(b.checkQueue[0]), now);
            b.checkQueue.shift();
            b.lastSeenAt = Math.max(b.lastSeenAt, now - 6); // keep investigating
          } else { b.state = 'sweep'; b.lastSeenAt = -99; a.input.pitch = 0; }
        }
      }
      return;
    }
    if (b.state === 'patrol') {
      const d = botNavigate(a, b.target, dt, false);
      if (d < 2.2 || now >= b.repathAt) b.state = 'sweep';
      return;
    }
    // Systematic sweep of hide spots; scan each on arrival.
    if (!b.sweep.length) buildSeekerSweeps();
    if (b.sweep.length) {
      // Skip spots a teammate cleared in the last 40s.
      let guard = 0;
      while (guard++ < b.sweep.length) {
        const cand = b.sweep[b.sweepIdx % b.sweep.length];
        const at = seekerMemory.checked.get(spotKey(cand));
        if (at === undefined || now - at > 40) break;
        b.sweepIdx++;
      }
      const spot = b.sweep[b.sweepIdx % b.sweep.length];
      const d = botNavigate(a, spot, dt, a.pos.distanceTo(spot) > 30);
      if (d < 2.3) {
        if (!b.scanUntil) b.scanUntil = now + 1.25;
        botStop(a);
        a.input.yaw += dt * 1.9 * (b.sweepIdx % 2 ? 1 : -1);
        a.input.pitch = Math.sin(now * 1.3) * 0.34; // look under bed / up shelves
        if (now >= b.scanUntil) {
          seekerMemory.checked.set(spotKey(spot), now);
          b.sweepIdx++;
          b.scanUntil = 0;
          a.input.pitch = 0;
          // Occasionally re-check a patrol point between spots.
          if (b.sweepIdx % 4 === 3 && world.patrolPoints.length) {
            b.target.copy(world.patrolPoints[Math.floor(Math.random() * world.patrolPoints.length)]);
            b.state = 'patrol';
            b.repathAt = now + 8;
          }
        }
      }
      return;
    }
    botNavigate(a, world.patrolPoints[0] || a.pos, dt, false);
    return;
  }

  // ---- hider bot ----
  const threat = enemies
    .filter(e => botCanSee(a, e, now) || a.pos.distanceTo(e.pos) < 11)
    .sort((x, y) => a.pos.distanceTo(x.pos) - a.pos.distanceTo(y.pos))[0];
  const recentlyHurt = now - a.lastHurtAt < 2.5;
  const threatDist = threat ? a.pos.distanceTo(threat.pos) : Infinity;
  const threatSeesMe = !!threat && botCanSee(threat, a, now);
  const threatLooking = !!threat && threatDist < 58
    && Math.abs(angleDiff(Math.atan2(a.pos.x - threat.pos.x, a.pos.z - threat.pos.z), threat.yaw)) < 0.4
    && hasLOS(world, threat.eyePos(new THREE.Vector3()), a.eyePos(new THREE.Vector3()));
  if (threatSeesMe) { b.spottedAt = now; b.freezeUntil = now + 1.6; }
  // In a seeker's flashlight beam: if it's centered on me I'm lit —
  // slip away when it sweeps off; if it's just clipping me, freeze.
  let inBeam = false;
  if (threat && threat.role === 'seeker' && game.nightT > 0.3 && threatDist < 44) {
    const beamAng = Math.abs(angleDiff(Math.atan2(a.pos.x - threat.pos.x, a.pos.z - threat.pos.z), threat.yaw));
    inBeam = beamAng < 0.44 && hasLOS(world, threat.eyePos(new THREE.Vector3()), a.eyePos(new THREE.Vector3()));
    if (inBeam) { b.spottedAt = now; b.freezeUntil = Math.max(b.freezeUntil, now + 0.9); }
  }

  if (b.state === 'flee') {
    // Quiet relocate = slow walk, preferring shadow: if the direct
    // line crosses bright light and nobody is watching, slow down
    // and hug the dark side. Urgent flee = sprint for cover.
    const urgent = !b.quietRelocate || recentlyHurt || threatDist < 11;
    if (!urgent && threatLooking) {
      botStop(a); // caught mid-move in their view: freeze, don't run
      a.input.aim = false;
      return;
    }
    const d = botNavigate(a, b.hideSpot, dt, urgent);
    a.input.aim = false;
    if (!urgent) {
      const lit = litAmount(world, a.pos);
      a.input.speedScale = lit > 0.55 ? 0.85 : 0.55; // hurry through light, creep in shadow
    }
    if (d < 1.3) {
      botStop(a);
      b.state = 'hidden';
      b.quietRelocate = false;
      b.peekAt = Math.max(b.peekAt, now + 6 + Math.random() * 7);
    }
    return;
  }
  // Hurt, or a seeker right on top of them: sprint to a far spot.
  if (threat && (recentlyHurt || threatDist < 8)) {
    relocateHider(a, threat, now, false);
    return;
  }
  // Watched: freeze standing still behind cover, no aiming (glint =
  // spotted). Movement is what gets hiders caught.
  if (threat && (threatLooking || threatDist < 17 || now < b.freezeUntil)) {
    botStop(a);
    a.input.aim = false;
    // Face the threat so a cornered fight-back is instant.
    if (threatDist < 30) {
      a.input.yaw = turnToward(a.input.yaw, Math.atan2(threat.pos.x - a.pos.x, threat.pos.z - a.pos.z), dt * 2.2);
    }
    // Fight back only when cornered, close, and the peek timer allows:
    // one shot, then slip away while they react.
    if (threatDist < 15 && botCanSee(a, threat, now) && now >= b.peekAt && now >= b.aimUntil) {
      if (b.shotsFired === 0) b.reactAt = Math.min(b.reactAt || now + 0.3, now + 0.3);
      botAimAndShoot(a, threat, dt, now);
      if (a.input.fire) {
        b.peekAt = now + 9 + Math.random() * 8;
        b.shotsFired = 0;
        relocateHider(a, threat, now, threatDist > 10);
      }
    }
    return;
  }
  // Spotted earlier but the seeker looked away, shots landed nearby,
  // or the spot went stale: relocate quietly while unwatched.
  const heardShots = now - b.lastSeenAt < 1.4 && b.lastSeenPos.distanceTo(a.pos) < 27;
  const wasSpotted = now - b.spottedAt < 7 && now - b.spottedAt > 1.8;
  if ((heardShots && !threatSeesMe) || wasSpotted || (inBeam && !threatLooking)
    || (now >= b.nextRelocateAt && b.nextRelocateAt > 0 && threatDist > 32)) {
    relocateHider(a, threat, now, true);
    b.spottedAt = -99;
    return;
  }
  // Stay hidden: standing still, slow watch sweep. No glint, no wander.
  botStop(a);
  a.input.aim = false;
  a.input.yaw += Math.sin(now * 0.3 + a.pos.z) * dt * 0.2;
  a.input.pitch *= 0.95;
  if (a.pos.distanceTo(b.hideSpot) > 2.6 && threatDist > 24) {
    botNavigate(a, b.hideSpot, dt, false);
    a.input.speedScale = 0.6;
  }
}

// ============================== Local input ==============================
const keys = new Set<string>();
const look = { yaw: Math.PI, pitch: 0 };
let aiming = false;
let guestInputAt = 0;
let lastDryClick = 0;
let predictedShotAt = -99;
const joy = { x: 0, y: 0, active: false };

addEventListener('keydown', (e) => {
  keys.add(e.code);
  // Space / C do nothing: no jump, no crouch in Mini Snipers.
  if (e.code === 'Space') e.preventDefault(); // just stop page scroll
  if (e.code === 'KeyQ') requestLocalAbility();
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
  // Spectate arrows work for touch + mouse.
  document.getElementById('specPrev')?.addEventListener('click', () => cycleSpectate(-1));
  document.getElementById('specNext')?.addEventListener('click', () => cycleSpectate(1));
  if (!isTouch) {
    document.getElementById('btnAbility')?.addEventListener('click', () => requestLocalAbility());
    return;
  }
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
  // ABILITY button (seekers only; visibility in updateAbilityButton).
  // No jump/crouch buttons exist any more.
  const abilityBtn = document.getElementById('btnAbility');
  if (abilityBtn) {
    abilityBtn.addEventListener('touchstart', (e) => { e.preventDefault(); e.stopPropagation(); requestLocalAbility(); }, { passive: false });
    abilityBtn.addEventListener('click', (e) => { e.preventDefault(); requestLocalAbility(); });
  }
}

function currentLocalInput(fire = false): InputState {
  let mx = 0, mz = 0;
  if (keys.has('KeyW') || keys.has('ArrowUp')) mz += 1;
  if (keys.has('KeyS') || keys.has('ArrowDown')) mz -= 1;
  if (keys.has('KeyD') || keys.has('ArrowRight')) mx += 1;
  if (keys.has('KeyA') || keys.has('ArrowLeft')) mx -= 1;
  if (joy.active) { mx = joy.x; mz = -joy.y; }
  const sprint = keys.has('ShiftLeft') || keys.has('ShiftRight') || (joy.active && Math.hypot(joy.x, joy.y) > 0.92);
  return { mx, mz, yaw: look.yaw, pitch: look.pitch, aim: aiming, fire, sprint, speedScale: 1 };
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
    // menu orbit over the room
    const t = performance.now() / 1000 * 0.07;
    camera.position.set(Math.sin(t) * 74, 42, Math.cos(t) * 74);
    camera.lookAt(0, 2, 0);
    if (Math.abs(camera.fov - 58) > 0.1) { camera.fov = 58; camera.updateProjectionMatrix(); }
    return;
  }
  // Kill cam: ride the killer's shot in slow motion to your character.
  if (killCam.active && killCam.info) {
    const t = Math.min(1, (nowS() - killCam.startedAt) / KILLCAM_SECS);
    if (t >= 1) endKillCam();
    else {
      const info = killCam.info;
      const ease = t * t * (3 - 2 * t);
      const shotPos = info.origin.clone().lerp(info.end, ease * 0.92);
      const side = new THREE.Vector3(-(info.end.z - info.origin.z), 0, info.end.x - info.origin.x).normalize();
      camera.position.copy(shotPos).addScaledVector(side, 1.6 * (1 - ease * 0.5));
      camera.position.y += 0.7;
      camera.lookAt(info.victimPos.x, info.victimPos.y + 1.1, info.victimPos.z);
      if (Math.abs(camera.fov - 46) > 0.1) { camera.fov = 46; camera.updateProjectionMatrix(); }
      return;
    }
  }
  // Spectate: follow a living player from behind their shoulder.
  if (!me.alive && (game.phase === 'hunt' || game.phase === 'hide')) {
    if (spectateEl.style.display !== 'block') beginSpectate();
    let target = game.actors.find(a => a.id === spectateId && a.alive);
    if (!target) { beginSpectate(); target = game.actors.find(a => a.id === spectateId && a.alive); }
    if (target) {
      const head = target.eyePos(new THREE.Vector3());
      const back = new THREE.Vector3(Math.sin(target.yaw), 0, Math.cos(target.yaw));
      const desired = head.clone().addScaledVector(back, -5.2);
      desired.y = head.y + 1.9 - target.pitch * 2;
      const toCam = new THREE.Vector3().subVectors(desired, head);
      const camDist = toCam.length();
      const hit = raycastWorld(world, head, toCam.clone().normalize(), camDist);
      if (hit < camDist) desired.copy(head).addScaledVector(toCam.normalize(), Math.max(0.6, hit - 0.3));
      camera.position.lerp(desired, 1 - Math.exp(-dt * 13));
      const aim = aimDirection(target.yaw, target.pitch);
      camera.lookAt(head.x + aim.x * 24, head.y + aim.y * 24, head.z + aim.z * 24);
      if (Math.abs(camera.fov - 62) > 0.1) { camera.fov = 62; camera.updateProjectionMatrix(); }
      setScoped(false);
      return;
    }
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
  head.y = me.visualY + 1.55; // glide with the smoothed body, no hop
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
    camera.position.lerp(desired, 1 - Math.exp(-dt * 16));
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
($('homeBg') as HTMLImageElement).src = homeArt;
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
  $('modeLabel').textContent = 'Night Hunt';
  updateAbilityButton();
  const hAlive = game.actors.filter(a => a.role === 'hider' && a.alive).length;
  const sAlive = game.actors.filter(a => a.role === 'seeker' && a.alive).length;
  $('aliveLabel').innerHTML = `<span><span class="aliveDot h"></span>${hAlive}</span><span><span class="aliveDot s"></span>${sAlive}</span>`;
  const maxHp = maxHpForMode(ACTIVE_MODE);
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
  updateAbilityButton();
}
function showMenu() {
  hideKillCamSpectate();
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
  hideKillCamSpectate();
  setScoped(false);
  const me = localActor();
  const won = me && me.role === winner;
  $('resultTitle').textContent = won ? 'YOU WIN' : 'GOOD GAME';
  const sub = winner === 'hider' ? 'The hiders survived till sunrise.' : 'The seekers found everyone.';
  $('resultLines').innerHTML =
    `<div class="r sub"><span>Night Hunt — ${sub}</span></div>` +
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
  // ONE mode: Night Hunt. The home screen shows only this card;
  // One Shot / Infected are dormant and unpickable.
  game.mode = forceMode(game.mode);
  const row = document.getElementById('modeRow');
  if (row) {
    row.innerHTML = '';
    for (const m of PLAYABLE_MODES) {
      const btn = document.createElement('button');
      btn.className = 'modeCard ' + m.id + ' sel';
      btn.setAttribute('role', 'radio');
      btn.setAttribute('aria-checked', 'true');
      btn.innerHTML = `${MODE_ICONS[m.id]}<b>${m.name}</b><small>Hide by day. Hunt by night.</small>`;
      btn.onclick = () => { game.mode = ACTIVE_MODE; sfx.click(); };
      row.appendChild(btn);
    }
  }
  const desc = document.getElementById('modeDesc');
  if (desc) desc.textContent = 'Hide by day. Hunt by night.';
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
  $('roleSpinMode').textContent = 'NIGHT HUNT'; // mode only — one bedroom map, no map roll to announce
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
  const lmv = document.getElementById('lobbyModeVal'); if (lmv) lmv.textContent = 'Night Hunt';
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
    gameMode: ACTIVE_MODE,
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
  // Lobby mode is static Night Hunt — no cycling.
  const lobbyModeBtn = document.getElementById('lobbyModeBtn');
  if (lobbyModeBtn) lobbyModeBtn.onclick = () => { game.mode = ACTIVE_MODE; sfx.click(); };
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
          a.input = cleanInput(msg.input);
          a.input.fire = wasFire || a.input.fire;
        }
      } else if (msg.t === 'ability') {
        const a = game.actors.find(x => x.id === fromId);
        if (a) activateAbility(a, nowS());
      } else if (msg.t === 'again') {
        if (game.phase === 'end') startRound();
      }
      return;
    }
    // guest receiving
    if (msg.t === 'lobbyState') {
      game.mode = forceMode(msg.gameMode);
      if (Array.isArray(msg.players)) guestLobbyPlayers = msg.players;
      if (game.phase === 'lobby') refreshLobby();
    } else if (msg.t === 'start') {
      game.mode = forceMode(msg.gameMode);
      hideKillCamSpectate();
      rebuildWorld(ROOM_MAP);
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
        centerMsg(me?.role === 'seeker'
          ? 'TARGET RANGE: shoot targets for bonus coins. Mystery ability unlocks at night.'
          : `RUN AND HIDE. ${HIDE_TIME} seconds.`, 4200);
        updateAbilityButton();
      });
    } else if (msg.t === 'state') {
      if (msg.phase === 'hunt' && game.phase !== 'hunt') { beginRangeDrop(); game.huntStartedAt = nowS(); }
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
        a.aiming = s.aim; a.moving = s.move; a.sprinting = s.sprint;
        a.speedNow = Number.isFinite(s.speed) ? s.speed : a.speedNow;
        if (s.ab && isAbilityId(s.ab)) {
          a.ability = s.ab; a.abilityUsed = true;
          a.abilityUntil = nowS() + (Number.isFinite(s.abLeft) ? s.abLeft : 0);
        }
        if (a.isLocal) a.nextShotAt = Math.max(a.nextShotAt, 0); // reload bar handled locally on fire
      }
    } else if (msg.t === 'phase') {
      if (msg.phase === 'hunt') {
        game.phase = 'hunt';
        game.phaseEndsAt = nowS() + msg.endsIn;
        beginRangeDrop(); // walls drop here too, same moment as host
        game.huntStartedAt = nowS();
        banner('NIGHT FALLS');
        centerMsg('Seekers released. Hiders, fight back.'
          + (localActor()?.role === 'seeker' ? ' Tap ABILITY to fire your mystery ability.' : ''), 3600);
        sfx.night();
        updateAbilityButton();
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
    } else if (msg.t === 'abilityUsed') {
      const a = game.actors.find(x => x.id === msg.id);
      if (a && isAbilityId(msg.ability)) {
        a.abilityUntil = nowS() + (Number.isFinite(msg.left) ? msg.left : 0);
        applyAbilityEffect(a, msg.ability, nowS(), true);
      }
    } else if (msg.t === 'decoyFx') {
      spawnTracer(new THREE.Vector3(msg.x, msg.y, msg.z), new THREE.Vector3(msg.tx, msg.ty, msg.tz), 0xb06bff);
      spawnBurst(new THREE.Vector3(msg.x, msg.y, msg.z), 0xfff6b0, 14, 2.4);
      const me = localActor();
      if (me) {
        const spot = new THREE.Vector3(msg.x, msg.y, msg.z);
        const to = new THREE.Vector3().subVectors(spot, me.pos);
        sfx.farShoot(to.length(), Math.sin(angleDiff(Math.atan2(to.x, to.z), look.yaw)) * -0.85);
      }
    } else if (msg.t === 'killcam') {
      const me = localActor();
      startKillCam({
        killerId: msg.killerId, killerName: msg.killerName || 'Someone', gunName: msg.gunName || '',
        origin: new THREE.Vector3(msg.ox, msg.oy, msg.oz),
        end: new THREE.Vector3(msg.tx, msg.ty, msg.tz),
        victimPos: me ? me.pos.clone() : new THREE.Vector3(msg.tx, 0, msg.tz),
      });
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
    a.hp = maxHpForMode(ACTIVE_MODE); a.alive = true;
    a.abilityUsed = !!r.abilityUsed; a.ability = null; a.abilityUntil = 0;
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
        const grounded = a.pos.y <= groundHeightAt(world, a.pos.x, a.pos.z, a.pos.y) + 0.05;
        if (!grounded) continue;
        const stride = a.sprinting ? 3.4 : 2.6;
        (a as any)._stepAcc = ((a as any)._stepAcc || 0) + dt * Math.max(1, a.speedNow);
        if ((a as any)._stepAcc > stride) {
          (a as any)._stepAcc = 0;
          if (a.isLocal) sfx.footstep(a.sprinting ? 0.08 : 0.055);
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
      // Fire + ability are sent instantly on press; movement at 20Hz.
      if (me) {
        me.input = inp;
        me.yaw = inp.yaw; me.pitch = inp.pitch;
      }
      if (now - guestInputAt > 1 / 20) {
        guestInputAt = now;
        net.send('host', { t: 'input', input: inp });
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
    // SONAR STEPS: rings + pings at moving hiders for its owner.
    if (me && me.alive && me.role === 'seeker' && me.ability === 'sonar'
      && abilityActive(me.abilityState, now) && now >= me.sonarPingAt) {
      me.sonarPingAt = now + 0.85;
      for (const h of game.actors) {
        if (h.role !== 'hider' || !h.alive || !h.moving) continue;
        spawnShockwave(h.pos, 0x22d3ee);
        const to = new THREE.Vector3().subVectors(h.pos, me.pos);
        sfx.sonarPing(Math.sin(angleDiff(Math.atan2(to.x, to.z), look.yaw)) * -0.8);
      }
    }
    // Low-HP heartbeat.
    if (me && me.alive && me.hp <= 30 && game.phase === 'hunt' && now - ((me as any)._heartAt || 0) > 1.1) {
      (me as any)._heartAt = now;
      sfx.heartbeat();
    }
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
  if (game.phase === 'menu' || game.phase === 'lobby') return; // menu screens cover the room
  updateCamera(dt);
  updateEffects(now, dt);
  renderer.render(scene, camera);
}

// ============================== Boot ==============================
(async () => {
  try {
    applyViewport(); // correct 844x390 landscape sizing before first frame
    await loadAllModels();
    world = buildWorld(scene, ROOM_MAP);
    currentMap = ROOM_MAP;
    applySettings();
    applyViewport();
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
  game, save, settings, startRound, net, showRoleSpinner, rebuildWorld, setMode: (_m: GameMode) => { game.mode = forceMode(_m); renderModePicker(); return game.mode; },
  ability: () => { const me = localActor(); return me ? { role: me.role, used: me.abilityUsed, active: abilityActive(me.abilityState, nowS()) } : null; },
  useAbility: () => requestLocalAbility(),
  killCam: () => ({ active: killCam.active, spectateId }),
  cycleSpectate,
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
  renderInfo: () => {
    let meshes = 0; scene.traverse((o: any) => { if (o.isMesh) meshes++; });
    return { calls: renderer.info.render.calls, triangles: renderer.info.render.triangles, meshes };
  },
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
    crouching: false, jumping: false, aiming: a.aiming, speed: +a.speedNow.toFixed(2),
    abilityUsed: a.abilityUsed, ability: a.abilityUsed ? a.ability : null,
    hideSpot: [+a.bot.hideSpot.x.toFixed(1), +a.bot.hideSpot.y.toFixed(1), +a.bot.hideSpot.z.toFixed(1)],
    hideScore: a.bot.hideScore,
    visualY: +a.visualY.toFixed(3),
    flash: (() => { const v = new THREE.Vector3(); a.flashlight.target.getWorldPosition(v);
      const p = new THREE.Vector3(); a.flashlight.getWorldPosition(p);
      return { on: a.flashlight.intensity > 0, cone: a.flashCone.visible,
        from: [+p.x.toFixed(1), +p.y.toFixed(1), +p.z.toFixed(1)],
        to: [+v.x.toFixed(1), +v.y.toFixed(1), +v.z.toFixed(1)] }; })(),
  })),
};
