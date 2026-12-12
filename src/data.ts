// Gun shop definitions + persistent save (coins / owned guns) in localStorage.
export interface GunDef {
  id: string;
  name: string;
  model: string;        // Kenney blaster model name
  price: number;        // coins (0 = starter)
  damage: number;
  reload: number;       // seconds between shots
  zoom: number;         // scope FOV divisor (bigger = more zoom)
  tint: number | null;  // material tint color, null = original Kenney colors
  tracer: number;       // tracer line color
  laser: boolean;
  desc: string;
}

export const GUNS: GunDef[] = [
  { id: 'scout',   name: 'Scout',           model: 'blaster-a', price: 0,    damage: 55,  reload: 1.6, zoom: 2.4, tint: null,     tracer: 0xffe45e, laser: false, desc: 'Your trusty starter sniper.' },
  { id: 'ranger',  name: 'Ranger',          model: 'blaster-c', price: 300,  damage: 65,  reload: 1.4, zoom: 3.0, tint: 0x7ee08a, tracer: 0x7ee08a, laser: false, desc: 'Hits harder, reloads faster.' },
  { id: 'falcon',  name: 'Falcon',          model: 'blaster-e', price: 700,  damage: 75,  reload: 1.2, zoom: 3.5, tint: 0x6ec6ff, tracer: 0x6ec6ff, laser: false, desc: 'Sky-blue and super accurate zoom.' },
  { id: 'viper',   name: 'Viper',           model: 'blaster-g', price: 1200, damage: 85,  reload: 1.0, zoom: 4.0, tint: 0xc792ff, tracer: 0xff5964, laser: true,  desc: 'Laser sight shows exactly where you aim!' },
  { id: 'hawk',    name: 'Golden Hawk',     model: 'blaster-p', price: 2000, damage: 100, reload: 0.9, zoom: 4.5, tint: 0xffd23f, tracer: 0xffd23f, laser: true,  desc: 'One shot, one knockout. Pure gold.' },
  { id: 'rainbow', name: 'Rainbow Blaster', model: 'blaster-r', price: 3500, damage: 100, reload: 0.75, zoom: 5.0, tint: 0xff8fd8, tracer: 0xff8fd8, laser: true, desc: 'The fastest, zoomiest, rainbow-iest sniper ever.' },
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
  // No saved map: every round rolls a random map (Dawud, 2026-12-12).
  // Old saves may still carry a `map` field; it is ignored on load.
}

const KEY = 'mini-snipers-save-v1';

export function loadSave(): SaveData {
  const fresh: SaveData = {
    coins: 0, owned: ['scout'], equipped: 'scout', wins: 0, games: 0,
    ownedSkins: ['classic', 'sunny'], equippedSkin: 'classic',
    ownedEmotes: ['yes'], equippedEmote: 'yes',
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
