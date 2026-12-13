// Seeker mystery abilities: pure logic (unit-testable, no DOM/Three).
//
// Every seeker (human + AI) is rolled ONE random ability per round and
// is NOT told which. The ABILITY button fires it blind; only then is it
// named (banner + sound). One use per round, hunt phase only. Hiders
// get nothing. The host assigns + validates; guests ask via net msg.

export type AbilityId = 'reveal' | 'speed' | 'thermal' | 'flood' | 'decoy' | 'sonar';

export interface AbilityDef {
  id: AbilityId;
  name: string;        // banner text after use, e.g. "REVEAL PULSE!"
  desc: string;        // short explainer shown after use
  duration: number;    // seconds the effect stays active (0 = instant)
  color: number;       // marker / fx color
}

export const ABILITIES: AbilityDef[] = [
  { id: 'reveal',  name: 'REVEAL PULSE!',    desc: 'Hiders marked through walls!',        duration: 3,  color: 0xff5964 },
  { id: 'speed',   name: 'SPEED BURST!',     desc: 'Run super fast!',                     duration: 8,  color: 0x3ddc84 },
  { id: 'thermal', name: 'THERMAL SCOPE!',   desc: 'Scope to see hiders through walls!',  duration: 8,  color: 0xff9a1f },
  { id: 'flood',   name: 'FLASHLIGHT FLOOD!', desc: 'Mega flashlight!',                   duration: 10, color: 0xfff2cc },
  { id: 'decoy',   name: 'DECOY SHOT!',      desc: 'A fake shot rang out somewhere else!', duration: 0, color: 0xb06bff },
  { id: 'sonar',   name: 'SONAR STEPS!',     desc: 'Moving hiders ping their footsteps!', duration: 8,  color: 0x22d3ee },
];

export function abilityById(id: string): AbilityDef {
  return ABILITIES.find(a => a.id === id) || ABILITIES[0];
}

export function isAbilityId(id: unknown): id is AbilityId {
  return typeof id === 'string' && ABILITIES.some(a => a.id === id);
}

/** Roll one mystery ability. rng returns [0,1). */
export function rollAbility(rng: () => number = Math.random): AbilityId {
  const i = Math.min(ABILITIES.length - 1, Math.max(0, Math.floor(rng() * ABILITIES.length)));
  return ABILITIES[i].id;
}

/** Assign one ability per seeker id (host-side, at round start). */
export function assignAbilities(seekerIds: string[], rng: () => number = Math.random): Map<string, AbilityId> {
  const out = new Map<string, AbilityId>();
  for (const id of seekerIds) out.set(id, rollAbility(rng));
  return out;
}

export interface AbilityState {
  role: string;
  alive: boolean;
  ability: AbilityId | null;
  used: boolean;
  activeUntil: number; // seconds timestamp; 0 = not active
}

export function newAbilityState(role: string, ability: AbilityId | null): AbilityState {
  return { role, alive: true, ability, used: false, activeUntil: 0 };
}

/**
 * Can this actor fire their ability right now? Seekers only, alive,
 * hunt phase, has an ability, not spent. This is the host's one-use
 * validation for guest requests too.
 */
export function canUseAbility(s: AbilityState, phase: string): boolean {
  return s.role === 'seeker' && s.alive && phase === 'hunt' && !!s.ability && !s.used;
}

/**
 * Spend the ability. Returns the def that fired, or null if refused
 * (wrong role/phase, dead, or already used — second use always fails).
 */
export function useAbility(s: AbilityState, phase: string, now: number): AbilityDef | null {
  if (!canUseAbility(s, phase)) return null;
  const def = abilityById(s.ability!);
  s.used = true;
  s.activeUntil = def.duration > 0 ? now + def.duration : 0;
  return def;
}

export function abilityActive(s: AbilityState, now: number): boolean {
  return s.used && s.activeUntil > now;
}

export function abilityTimeLeft(s: AbilityState, now: number): number {
  return Math.max(0, s.activeUntil - now);
}

/** Speed multiplier while SPEED BURST is active. */
export function speedMultiplier(s: AbilityState, now: number): number {
  return s.ability === 'speed' && abilityActive(s, now) ? 1.55 : 1;
}

/** Does this ability show hider markers to its owner right now? */
export function showsMarkers(s: AbilityState, now: number, scoped: boolean): boolean {
  if (!abilityActive(s, now)) return false;
  if (s.ability === 'reveal') return true;
  if (s.ability === 'thermal') return scoped; // only through the scope
  return false;
}

export interface AiAbilityContext {
  ability: AbilityId | null;
  used: boolean;
  huntElapsed: number;    // seconds since seekers released
  huntLeft: number;       // seconds until sunrise
  sinceContact: number;   // seconds since this seeker last saw a hider
  targetDist: number;     // distance to current goal (Infinity = none)
  delay: number;          // this bot's personal earliest-use time into the hunt
}

/**
 * When an AI seeker spends its mystery ability: a sensible moment for
 * whatever it rolled, never in the opening seconds, and always before
 * sunrise wastes it.
 */
export function shouldAiUseAbility(c: AiAbilityContext): boolean {
  if (!c.ability || c.used) return false;
  if (c.huntElapsed < Math.max(8, c.delay)) return false;
  if (c.huntLeft < 40) return true; // use it or lose it
  switch (c.ability) {
    case 'reveal':
    case 'sonar':
    case 'thermal':
      // Information abilities: spend when the trail has gone cold.
      return c.sinceContact > 16;
    case 'speed':
      // Chase / cross-map sweep leg.
      return c.targetDist > 26 || c.sinceContact > 24;
    case 'flood':
      // Light up a dark sweep area once properly into the hunt.
      return c.huntElapsed > 20 && c.sinceContact > 10;
    case 'decoy':
      // Flush hiders once things go quiet.
      return c.sinceContact > 20;
    default:
      return false;
  }
}
