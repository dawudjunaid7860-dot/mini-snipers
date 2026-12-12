// Seeker target range: while hiders hide by day, caged seekers shoot
// moving targets for bonus coins instead of just waiting. Pure scoring
// + target motion helpers (unit-tested); main.ts renders and raycasts.

export const RANGE_TARGETS = 5;
export const RANGE_RADIUS = 0.42; // target disc radius in world units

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
