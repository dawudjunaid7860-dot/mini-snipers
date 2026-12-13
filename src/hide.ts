// AI hider spot scoring: genuinely concealed spots in the giant
// bedroom, not open rug.
//
// Every candidate spot is scored on cover (sightlines blocked by nearby
// furniture), darkness (away from lamps/TV), distance from the seeker
// range, escape routes, and high-ground bonus (bed/shelf/desk), with
// penalties for standing in the open or inside a collider. Bots pick
// from the top tier with weighted randomness, spread out from each
// other, so spots are strong but not predictable.

import * as THREE from 'three';
import { World, raycastWorld, litAmount, hasLOS } from './world';

export interface HideSpotScore {
  spot: THREE.Vector3;
  total: number;
  cover: number;
  darkness: number;
  distance: number;
  escape: number;
  roof: boolean;
  lit: number;
  blockedDirs: number;
  clearDirs: number;
}

export interface HidePickOptions {
  rng?: () => number;
  /** Spots already taken by other hiders (spread out). */
  avoid?: THREE.Vector3[];
  /** Where the hider starts (reachability during hide time). */
  from?: THREE.Vector3;
  /** Threat to stay away from when relocating. */
  threat?: THREE.Vector3;
  minThreatDist?: number;
  /** Current spot to exclude when relocating. */
  exclude?: THREE.Vector3;
}

const DIRS = 16;

export function scoreHideSpot(
  world: World,
  spot: THREE.Vector3,
  opts: { from?: THREE.Vector3; threat?: THREE.Vector3 } = {},
): HideSpotScore {
  const roof = spot.y > 1.5;
  const lit = litAmount(world, spot);
  const darkness = 34 * (1 - lit) - (lit > 0.4 ? 18 : 0) - (lit > 0.7 ? 14 : 0);

  // Cover + escape from the same ring of sightline probes at STANDING
  // eye height (no crouch in the game): blocked close = cover a standing
  // hider can actually hide behind, clear far = an escape route.
  const eye = new THREE.Vector3(spot.x, spot.y + 1.5, spot.z);
  let blocked = 0;
  let clear = 0;
  let coverPts = 0;
  for (let i = 0; i < DIRS; i++) {
    const a = (i / DIRS) * Math.PI * 2;
    const dir = new THREE.Vector3(Math.sin(a), 0, Math.cos(a));
    const d = raycastWorld(world, eye, dir, 9);
    if (d < 4.5) {
      blocked++;
      coverPts += 1 - d / 9; // closer cover counts more
    }
    if (d > 5.5) clear++;
  }
  let cover = Math.min(38, coverPts * 4.6);
  // Tall cover right beside the spot (crate/car/dumpster/parapet).
  let nearTall = 0;
  let insideCollider = false;
  for (const c of world.colliders) {
    if (c.ghost) continue;
    const nx = Math.max(c.minX, Math.min(spot.x, c.maxX));
    const nz = Math.max(c.minZ, Math.min(spot.z, c.maxZ));
    const d = Math.hypot(spot.x - nx, spot.z - nz);
    // y0-aware: under-bed / under-shelf spots are legit, not "inside".
    if (d < 0.45 && c.h > spot.y + 0.9 && (c.y0 ?? 0) < spot.y + 1.2) insideCollider = true;
    if (d < 2.3 && c.h >= spot.y + 1.45 && (c.y0 ?? 0) < spot.y + 1.45) nearTall++; // tall enough for a standing hider
  }
  cover += Math.min(10, nearTall * 3.5);
  if (roof) cover += 8; // furniture high ground + height advantage

  // Escape routes: a few ways out is best; a dead corner or wide-open
  // plaza both score worse.
  const escape = Math.max(0, 12 * (1 - Math.abs(clear - 4) / 7));

  const spawnDist = spot.distanceTo(world.seekerSpawn);
  let distance = Math.min(1, spawnDist / 75) * 18; // 120-unit room
  if (opts.threat) {
    distance += Math.min(1, spot.distanceTo(opts.threat) / 45) * 15;
    // A spot the threat can SEE right now is a trap, however dark or
    // far: hiders relocating must break line of sight, not just add
    // distance. (Flashlight beam = the seeker's facing cone.)
    const threatEye = new THREE.Vector3(opts.threat.x, opts.threat.y + 1.55, opts.threat.z);
    if (hasLOS(world, threatEye, eye)) distance -= 22;
  }
  if (opts.from) {
    // Must actually reach it during the 35s hide phase (furniture
    // ramp routes take longer than the straight line).
    const travel = spot.distanceTo(opts.from) + (roof ? 10 : 0);
    if (travel > 62) distance -= (travel - 62) * 0.35;
  }

  let total = cover + darkness + distance + escape + (roof ? 6 : 0);
  // Wide-open standing spots get found: few blocked sightlines is bad
  // even in the dark, and a spot lit from a streetlight is worse.
  if (blocked < 3) total -= (3 - blocked) * 7;
  if (blocked >= 5 && blocked <= 11) total += 5; // cover on several sides, not boxed in
  // Standing in the open middle of the rug is a terrible spot.
  if (!roof && Math.abs(spot.x) < 12 && spot.z > -2 && spot.z < 18 && blocked < 5) total -= 16;
  if (insideCollider) total -= 100;

  return {
    spot, total, cover, darkness, distance, escape,
    roof, lit, blockedDirs: blocked, clearDirs: clear,
  };
}

export function scoredHideSpots(
  world: World,
  opts: { from?: THREE.Vector3; threat?: THREE.Vector3 } = {},
): HideSpotScore[] {
  return world.hideSpots
    .map(s => scoreHideSpot(world, s, opts))
    .sort((a, b) => b.total - a.total);
}

/** Pick a top-tier spot with weighted randomness (not always the best). */
export function pickHideSpot(world: World, opts: HidePickOptions = {}): HideSpotScore {
  const rng = opts.rng || Math.random;
  let candidates = scoredHideSpots(world, { from: opts.from, threat: opts.threat });
  if (opts.exclude) {
    const ex = opts.exclude;
    const filtered = candidates.filter(c => c.spot.distanceTo(ex) > 3);
    if (filtered.length) candidates = filtered;
  }
  if (opts.threat) {
    const minD = opts.minThreatDist ?? 30;
    const far = candidates.filter(c => c.spot.distanceTo(opts.threat!) >= minD);
    if (far.length >= 4) candidates = far;
  }
  if (opts.avoid && opts.avoid.length) {
    for (const minSep of [15, 10, 6]) {
      const spread = candidates.filter(c => opts.avoid!.every(a => c.spot.distanceTo(a) >= minSep));
      if (spread.length >= 4) { candidates = spread; break; }
    }
  }
  const best = candidates[0].total;
  let tier = candidates.filter(c => c.total >= best - 9);
  if (tier.length > 14) tier = tier.slice(0, 14);
  if (tier.length < 4) tier = candidates.slice(0, Math.min(4, candidates.length));
  const floor = tier[tier.length - 1].total;
  const weights = tier.map(c => Math.pow(c.total - floor + 4, 2));
  const sum = weights.reduce((a, b) => a + b, 0);
  let roll = rng() * sum;
  for (let i = 0; i < tier.length; i++) {
    roll -= weights[i];
    if (roll <= 0) return { ...tier[i], spot: tier[i].spot.clone() };
  }
  const last = tier[tier.length - 1];
  return { ...last, spot: last.spot.clone() };
}
