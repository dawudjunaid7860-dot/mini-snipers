// Seeker target range: while hiders hide by day, caged seekers shoot
// moving targets for bonus coins instead of just waiting. Pure scoring
// + target motion helpers (unit-tested); main.ts renders and raycasts.

export const RANGE_TARGETS = 5;
export const RANGE_RADIUS = 0.42; // target disc radius in world units
export const RANGE_DROP_SECS = 1; // walls sink away over ~1s at hunt start

/** Drop progress 0..1 (smoothstep) for seconds since the drop began. */
export function rangeDropAmount(elapsed: number): number {
  const t = Math.min(1, Math.max(0, elapsed / RANGE_DROP_SECS));
  return t * t * (3 - 2 * t);
}

export interface RayDiscHit {
  dist: number;        // distance along the ray to the disc plane
  centerDist: number;  // distance from disc center in the disc plane
  point: { x: number; y: number; z: number };
}

/**
 * Exact ray vs target disc (disc faces +/-Z). Uses the intersection
 * with the disc plane — not closest approach — so a shot only counts
 * if it truly passes through the visible disc, matching the reticle.
 */
export function rayDiscHit(
  origin: { x: number; y: number; z: number },
  dir: { x: number; y: number; z: number },
  center: { x: number; y: number; z: number },
  radius = RANGE_RADIUS,
): RayDiscHit | null {
  if (Math.abs(dir.z) < 1e-8) return null;
  const dist = (center.z - origin.z) / dir.z;
  if (dist < 0) return null;
  const point = {
    x: origin.x + dir.x * dist,
    y: origin.y + dir.y * dist,
    z: center.z,
  };
  const centerDist = Math.hypot(point.x - center.x, point.y - center.y);
  return centerDist <= radius ? { dist, centerDist, point } : null;
}

/** Coins for a hit, by how close to the center the shot landed. */
export function rangePoints(distFromCenter: number, radius = RANGE_RADIUS): number {
  if (distFromCenter > radius) return 0;
  const f = distFromCenter / radius;
  if (f <= 0.28) return 8;  // bullseye
  if (f <= 0.58) return 5;  // inner ring
  return 3;                 // outer ring
}

/** Streak bonus: every 3 hits in a row without missing pays extra. */
export function streakBonus(streak: number): number {
  return streak > 0 && streak % 3 === 0 ? 5 : 0;
}

export interface RangeTargetPose { x: number; y: number; z: number; }

/**
 * Deterministic target positions from hide-phase elapsed time, so the
 * host and every guest render the identical moving targets with no sync.
 * Targets slide and bob on the range backstop wall (z fixed).
 */
export function rangeTargetPose(index: number, elapsed: number): RangeTargetPose {
  const baseX = -6 + index * 3;
  const speed = 1.15 + index * 0.22;
  const phase = index * 1.7;
  return {
    x: baseX + Math.sin(elapsed * speed + phase) * 0.95,
    y: 1.65 + Math.sin(elapsed * (speed * 1.35) + phase * 2.1) * 0.55,
    z: 49.35,
  };
}
