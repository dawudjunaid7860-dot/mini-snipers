// Exact aim math shared by the shot ray, scope camera and tests.
//
// The important invariant: the scoped camera sits on the same line as
// the shot (eye -> aim direction), and the reticle's red center dot is
// at screen center. A scoped shot therefore lands exactly where the
// center dot points, at any range and any FOV/zoom.

export interface Vec3Like { x: number; y: number; z: number; }

/** Unit aim direction for the game's yaw/pitch convention. */
export function aimDirection(yaw: number, pitch: number): Vec3Like {
  const cp = Math.cos(pitch);
  return {
    x: Math.sin(yaw) * cp,
    y: Math.sin(pitch),
    z: Math.cos(yaw) * cp,
  };
}

export function pointAlong(origin: Vec3Like, dir: Vec3Like, dist: number): Vec3Like {
  return {
    x: origin.x + dir.x * dist,
    y: origin.y + dir.y * dist,
    z: origin.z + dir.z * dist,
  };
}

/**
 * Scoped camera placement: on the shot line itself (a touch behind the
 * eye along the aim direction), looking straight down that line. Any
 * sideways/up offset here would make the reticle lie, so there is none.
 */
export function scopedCameraPosition(eye: Vec3Like, dir: Vec3Like, back = 0.25): Vec3Like {
  return pointAlong(eye, dir, -back);
}

export function scopedLookTarget(eye: Vec3Like, dir: Vec3Like): Vec3Like {
  return pointAlong(eye, dir, 10);
}
