// Game modes + role roulette: pure logic (unit-testable, no DOM/Three deps).

export type GameMode = 'nighthunt' | 'oneshot' | 'infected';
export type Role = 'hider' | 'seeker';

export interface ModeDef {
  id: GameMode;
  name: string;
  tagline: string;
  desc: string;
  huntTime: number; // seconds of night hunt
}

export const MODES: ModeDef[] = [
  {
    id: 'nighthunt',
    name: 'Night Hunt',
    tagline: 'The classic',
    desc: 'Hide by day, hunt by night. Hiders have snipers too — survive till sunrise or take everyone out.',
    huntTime: 210, // giant bedroom sweep (maps ROOM_TIMERS)
  },
  {
    id: 'oneshot',
    name: 'One Shot',
    tagline: 'One bullet ends it',
    desc: 'Everyone has 1 HP. A single hit eliminates. Every shot counts, so make yours first.',
    huntTime: 210,
  },
  {
    id: 'infected',
    name: 'Infected Night',
    tagline: 'The seekers multiply',
    desc: 'A hider shot by a seeker becomes a seeker. The last hider standing at sunrise wins.',
    huntTime: 210,
  },
];

export function modeById(id: string): ModeDef {
  return MODES.find(m => m.id === id) || MODES[0];
}

// Dawud's order: ONE mode. Night Hunt is the only playable mode —
// One Shot / Infected Night defs stay dormant (unpickable) so old
// saves / net messages naming them harmlessly land on Night Hunt.
export const ACTIVE_MODE: GameMode = 'nighthunt';
export const PLAYABLE_MODES: ModeDef[] = MODES.filter(m => m.id === ACTIVE_MODE);

/** Force any requested mode (picker, lobby, net, debug) to Night Hunt. */
export function forceMode(_id?: string | null): GameMode {
  return ACTIVE_MODE;
}

/** Max HP for a round in this mode. */
export function maxHpForMode(mode: GameMode): number {
  return mode === 'oneshot' ? 1 : 100;
}

/** Damage a hit deals. In One Shot any hit eliminates. */
export function damageForMode(mode: GameMode, gunDamage: number): number {
  return mode === 'oneshot' ? 999 : gunDamage;
}

/**
 * In Infected Night, a seeker's hit converts the hider instead of
 * eliminating them. Hiders shooting seekers still eliminate normally.
 */
export function shouldInfect(mode: GameMode, shooterRole: Role, victimRole: Role): boolean {
  return mode === 'infected' && shooterRole === 'seeker' && victimRole === 'hider';
}

/**
 * Winner given who is still alive, or '' if the round continues.
 * Works for all modes: in Infected, converted hiders count as seekers,
 * so "no hiders left" means the infection took everyone.
 */
export function winnerFor(hidersAlive: boolean, seekersAlive: boolean): '' | Role {
  if (!hidersAlive) return 'seeker';
  if (!seekersAlive) return 'hider';
  return '';
}

/** Fair 50/50 role spin. rng returns [0,1). */
export function spinRole(rng: () => number = Math.random): Role {
  return rng() < 0.5 ? 'hider' : 'seeker';
}

/**
 * Roulette flip sequence for the picker animation: alternates roles,
 * starts on the opposite of the result, and always lands on `final`.
 */
export function spinSequence(final: Role, flips = 14): Role[] {
  const other: Role = final === 'hider' ? 'seeker' : 'hider';
  const seq: Role[] = [];
  for (let i = 0; i < flips; i++) {
    // last entry must be final; alternate backwards from there
    seq.push((flips - 1 - i) % 2 === 0 ? final : other);
  }
  return seq;
}

/**
 * Assign seeker slots for a roster. Honors seeker picks first, then fills
 * from bots / no-preference players, and as a last resort converts random
 * hider picks so a round always has exactly `seekerCount` seekers
 * (e.g. a full lobby where everyone picked hider).
 */
export function assignSeekers(
  slots: { id: string; isBot: boolean; pref: string }[],
  seekerCount: number,
  rng: () => number = Math.random,
): Set<string> {
  const seekers = new Set<string>();
  for (const s of slots) {
    if (!s.isBot && s.pref === 'seeker' && seekers.size < seekerCount) seekers.add(s.id);
  }
  const fillFrom = (pool: typeof slots) => {
    const p = [...pool];
    while (seekers.size < seekerCount && p.length) {
      seekers.add(p.splice(Math.floor(rng() * p.length), 1)[0].id);
    }
  };
  fillFrom(slots.filter(s => !seekers.has(s.id) && (s.isBot || s.pref === '')));
  if (seekers.size < seekerCount) fillFrom(slots.filter(s => !seekers.has(s.id)));
  return seekers;
}
