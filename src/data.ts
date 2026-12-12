// Gun shop definitions + persistent save (coins / owned guns) in localStorage.
export interface GunDef {
  id: string;
  name: string;
  model: string;        // legacy Kenney blaster name (models are procedural now, src/guns.ts)
  price: number;        // coins (0 = starter)
  damage: number;
  reload: number;       // seconds between shots
  zoom: number;         // scope FOV divisor (bigger = more zoom)
  tint: number | null;  // legacy tint, kept for save compat
  tracer: number;       // tracer color
  laser: boolean;
  desc: string;
  // Procedural sniper look (src/guns.ts builds a distinct rifle per gun)
  body: number;         // receiver / stock color
  accent: number;       // handguard / detail color
  barrel: number;       // barrel length in units (silhouette)
  scopeSize: number;    // scope tube scale
  suppressor: boolean;  // fat quiet muzzle can instead of a brake
  bipod: boolean;       // deployed bipod legs under the handguard
  rainbow: boolean;     // rainbow bands along the rifle
}

export const GUNS: GunDef[] = [
  { id: 'scout',   name: 'Scout',           model: 'blaster-a', price: 0,    damage: 55,  reload: 1.6, zoom: 2.4, tint: null,     tracer: 0xffe45e, laser: false, desc: 'Your trusty starter sniper.', body: 0x3d4a3a, accent: 0x6b7f57, barrel: 0.52, scopeSize: 0.9, suppressor: false, bipod: false, rainbow: false },
  { id: 'ranger',  name: 'Ranger',          model: 'blaster-c', price: 300,  damage: 65,  reload: 1.4, zoom: 3.0, tint: 0x7ee08a, tracer: 0x7ee08a, laser: false, desc: 'Hits harder, reloads faster.', body: 0x2e5d3a, accent: 0x8a6b42, barrel: 0.62, scopeSize: 1.0, suppressor: false, bipod: true, rainbow: false },
  { id: 'falcon',  name: 'Falcon',          model: 'blaster-e', price: 700,  damage: 75,  reload: 1.2, zoom: 3.5, tint: 0x6ec6ff, tracer: 0x6ec6ff, laser: false, desc: 'Sky-blue and super accurate zoom.', body: 0x2b6cb8, accent: 0xeaf6ff, barrel: 0.68, scopeSize: 1.1, suppressor: false, bipod: true, rainbow: false },
  { id: 'viper',   name: 'Viper',           model: 'blaster-g', price: 1200, damage: 85,  reload: 1.0, zoom: 4.0, tint: 0xc792ff, tracer: 0xff5964, laser: true,  desc: 'Laser sight shows exactly where you aim!', body: 0x2a2138, accent: 0x9b5de5, barrel: 0.6, scopeSize: 1.15, suppressor: true, bipod: false, rainbow: false },
  { id: 'hawk',    name: 'Golden Hawk',     model: 'blaster-p', price: 2000, damage: 100, reload: 0.9, zoom: 4.5, tint: 0xffd23f, tracer: 0xffd23f, laser: true,  desc: 'One shot, one knockout. Pure gold.', body: 0xd9a41f, accent: 0x3a2c10, barrel: 0.78, scopeSize: 1.25, suppressor: false, bipod: true, rainbow: false },
  { id: 'rainbow', name: 'Rainbow Blaster', model: 'blaster-r', price: 3500, damage: 100, reload: 0.75, zoom: 5.0, tint: 0xff8fd8, tracer: 0xff8fd8, laser: true, desc: 'The fastest, zoomiest, rainbow-iest sniper ever.', body: 0xff5fa2, accent: 0x22d3ee, barrel: 0.72, scopeSize: 1.35, suppressor: true, bipod: true, rainbow: true },
];

/** Stat-bar fills (0..1) for the gun shop, from real gun numbers. */
export function gunStats(g: GunDef): { damage: number; range: number; reload: number } {
  const clamp01 = (v: number) => Math.min(1, Math.max(0, v));
  return {
    damage: clamp01(g.damage / 100),
    range: clamp01((g.zoom - 2) / 3.2),          // zoom 2.4..5.0 -> ~0.13..0.94
    reload: clamp01((1.8 - g.reload) / 1.2),     // faster reload = fuller bar
  };
}

export interface Rarity { name: string; color: string; }
export function gunRarity(g: GunDef): Rarity {
  if (g.price >= 3500) return { name: 'LEGENDARY', color: '#ff8fd8' };
  if (g.price >= 2000) return { name: 'EPIC', color: '#ffd23f' };
  if (g.price >= 1000) return { name: 'RARE', color: '#c792ff' };
  if (g.price >= 500) return { name: 'UNCOMMON', color: '#6ec6ff' };
  if (g.price > 0) return { name: 'COMMON', color: '#7ee08a' };
  return { name: 'STARTER', color: '#9fd0ff' };
}

// ============================== Skins & emotes ==============================
export interface SkinDef {
  id: string;
  name: string;
  model: string;        // Kenney character model
  tint: number | null;  // material tint, null = original colors
  price: number;
}

export const SKINS: SkinDef[] = [
  { id: 'classic',  name: 'Classic',      model: 'character-male-a',   tint: null,     price: 0 },
  { id: 'sunny',    name: 'Sunny',        model: 'character-female-a', tint: null,     price: 0 },
  { id: 'forest',   name: 'Forest',       model: 'character-male-d',   tint: 0x9fe870, price: 250 },
  { id: 'berry',    name: 'Berry',        model: 'character-female-d', tint: 0xff9fd0, price: 250 },
  { id: 'ocean',    name: 'Ocean',        model: 'character-male-a',   tint: 0x7ec8ff, price: 500 },
  { id: 'lava',     name: 'Lava',         model: 'character-female-a', tint: 0xff9a6e, price: 500 },
  { id: 'robo',     name: 'Robo',         model: 'character-robot',    tint: null,     price: 1000 },
  { id: 'alien',    name: 'Alien',        model: 'character-alien',    tint: null,     price: 1500 },
];

export interface EmoteDef {
  id: string;
  name: string;
  clip: string;   // Kenney animation clip name
  price: number;
}

export const EMOTES: EmoteDef[] = [
  { id: 'yes',   name: 'Victory Yes', clip: 'emote-yes',         price: 0 },
  { id: 'no',    name: 'No No No',    clip: 'emote-no',          price: 150 },
  { id: 'wave',  name: 'Wave',        clip: 'interact-right',    price: 150 },
  { id: 'jump',  name: 'Jump Party',  clip: 'jump',              price: 300 },
  { id: 'kick',  name: 'Karate Kick', clip: 'attack-kick-right', price: 450 },
  { id: 'chill', name: 'Sit & Chill', clip: 'sit',               price: 300 },
];

export function skinById(id: string): SkinDef {
  return SKINS.find(s => s.id === id) || SKINS[0];
}
export function emoteById(id: string): EmoteDef {
  return EMOTES.find(e => e.id === id) || EMOTES[0];
}

// ============================== Outfits & gear ==============================
// Built procedurally in src/gear.ts and attached to the character rig
// (outfit = torso, gear = head/back), visible in-game and in Customize.
export type OutfitKind = 'none' | 'vest' | 'jacket' | 'camo' | 'ninja' | 'hero' | 'gold';
export interface OutfitDef {
  id: string;
  name: string;
  kind: OutfitKind;
  price: number;
  color: number;
  accent: number;
}
export const OUTFITS: OutfitDef[] = [
  { id: 'none',   name: 'Classic Look', kind: 'none',   price: 0,    color: 0xffffff, accent: 0xffffff },
  { id: 'vest',   name: 'Sniper Vest',  kind: 'vest',   price: 200,  color: 0x3d4a3a, accent: 0xffd23f },
  { id: 'jacket', name: 'Street Jacket', kind: 'jacket', price: 350, color: 0xe63b3b, accent: 0xffffff },
  { id: 'camo',   name: 'Camo Suit',    kind: 'camo',   price: 500,  color: 0x4a6b35, accent: 0x2e4423 },
  { id: 'ninja',  name: 'Night Ninja',  kind: 'ninja',  price: 700,  color: 0x23233a, accent: 0xff5964 },
  { id: 'hero',   name: 'Hero Cape',    kind: 'hero',   price: 900,  color: 0x2456c8, accent: 0xe63b3b },
  { id: 'gold',   name: 'Golden Suit',  kind: 'gold',   price: 1400, color: 0xd9a41f, accent: 0xfff3b0 },
];

export type GearKind = 'none' | 'cap' | 'helmet' | 'goggles' | 'headphones' | 'backpack' | 'crown';
export interface GearDef {
  id: string;
  name: string;
  kind: GearKind;
  price: number;
  color: number;
  accent: number;
}
export const GEAR: GearDef[] = [
  { id: 'none',       name: 'No Gear',       kind: 'none',       price: 0,    color: 0xffffff, accent: 0xffffff },
  { id: 'cap',        name: 'Sniper Cap',    kind: 'cap',        price: 150,  color: 0xe63b3b, accent: 0xffffff },
  { id: 'helmet',     name: 'Battle Helmet', kind: 'helmet',     price: 300,  color: 0x3d4a3a, accent: 0x232b20 },
  { id: 'goggles',    name: 'Night Goggles', kind: 'goggles',    price: 450,  color: 0x23233a, accent: 0x3ddc84 },
  { id: 'headphones', name: 'Pro Headset',   kind: 'headphones', price: 350,  color: 0x2b6cb8, accent: 0xffd23f },
  { id: 'backpack',   name: 'Supply Pack',   kind: 'backpack',   price: 400,  color: 0x8a5a2b, accent: 0x5d3d1c },
  { id: 'crown',      name: 'Sniper Crown',  kind: 'crown',      price: 1200, color: 0xffd23f, accent: 0xff5964 },
];

export function outfitById(id: string): OutfitDef {
  return OUTFITS.find(o => o.id === id) || OUTFITS[0];
}
export function gearById(id: string): GearDef {
  return GEAR.find(g => g.id === id) || GEAR[0];
}

/**
 * Try to buy something with coins. Pure helper so shop/customize share
 * the rule and it stays unit-testable. Returns the new coin balance,
 * or null if the purchase can't happen (already owned / can't afford).
 */
export function tryBuy(coins: number, price: number, owned: string[], id: string): number | null {
  if (owned.includes(id)) return null;
  if (coins < price) return null;
  return coins - price;
}

export interface SaveData {
  coins: number;
  owned: string[];
  equipped: string;
  wins: number;
  games: number;
  ownedSkins: string[];
  equippedSkin: string;
  ownedEmotes: string[];
  equippedEmote: string;
  ownedOutfits: string[];
  equippedOutfit: string;
  ownedGear: string[];
  equippedGear: string;
  // No saved map: every round rolls a random map (Dawud, 2026-12-12).
  // Old saves may still carry a `map` field; it is ignored on load.
}

const KEY = 'mini-snipers-save-v1';

export function loadSave(): SaveData {
  const fresh: SaveData = {
    coins: 0, owned: ['scout'], equipped: 'scout', wins: 0, games: 0,
    ownedSkins: ['classic', 'sunny'], equippedSkin: 'classic',
    ownedEmotes: ['yes'], equippedEmote: 'yes',
    ownedOutfits: ['none'], equippedOutfit: 'none',
    ownedGear: ['none'], equippedGear: 'none',
  };
  try {
    const raw = localStorage.getItem(KEY);
    if (raw) {
      const s = JSON.parse(raw);
      const ownedSkins = Array.isArray(s.ownedSkins) && s.ownedSkins.length
        ? s.ownedSkins.filter((id: string) => SKINS.some(k => k.id === id))
        : fresh.ownedSkins;
      const ownedEmotes = Array.isArray(s.ownedEmotes) && s.ownedEmotes.length
        ? s.ownedEmotes.filter((id: string) => EMOTES.some(e => e.id === id))
        : fresh.ownedEmotes;
      const ownedOutfits = Array.isArray(s.ownedOutfits) && s.ownedOutfits.length
        ? s.ownedOutfits.filter((id: string) => OUTFITS.some(o => o.id === id))
        : fresh.ownedOutfits;
      const ownedGear = Array.isArray(s.ownedGear) && s.ownedGear.length
        ? s.ownedGear.filter((id: string) => GEAR.some(g => g.id === id))
        : fresh.ownedGear;
      return {
        coins: Math.max(0, s.coins | 0),
        owned: Array.isArray(s.owned) && s.owned.length ? s.owned : ['scout'],
        equipped: GUNS.some(g => g.id === s.equipped) ? s.equipped : 'scout',
        wins: s.wins | 0,
        games: s.games | 0,
        ownedSkins: ownedSkins.length ? ownedSkins : fresh.ownedSkins,
        equippedSkin: ownedSkins.includes(s.equippedSkin) ? s.equippedSkin : 'classic',
        ownedEmotes: ownedEmotes.length ? ownedEmotes : fresh.ownedEmotes,
        equippedEmote: ownedEmotes.includes(s.equippedEmote) ? s.equippedEmote : 'yes',
        ownedOutfits: ownedOutfits.length ? ownedOutfits : fresh.ownedOutfits,
        equippedOutfit: ownedOutfits.includes(s.equippedOutfit) ? s.equippedOutfit : 'none',
        ownedGear: ownedGear.length ? ownedGear : fresh.ownedGear,
        equippedGear: ownedGear.includes(s.equippedGear) ? s.equippedGear : 'none',
      };
    }
  } catch { /* ignore */ }
  return fresh;
}

export function storeSave(s: SaveData) {
  try { localStorage.setItem(KEY, JSON.stringify(s)); } catch { /* ignore */ }
}

export function gunById(id: string): GunDef {
  return GUNS.find(g => g.id === id) || GUNS[0];
}
