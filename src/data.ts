// Gun shop definitions + persistent save (coins / owned guns) in localStorage.
export interface GunDef {
  id: string;
  name: string;
  emoji: string;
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
  { id: 'scout',   name: 'Scout',           emoji: '🔭', model: 'blaster-a', price: 0,    damage: 55,  reload: 1.6, zoom: 2.4, tint: null,     tracer: 0xffe45e, laser: false, desc: 'Your trusty starter sniper.' },
  { id: 'ranger',  name: 'Ranger',          emoji: '🌲', model: 'blaster-c', price: 300,  damage: 65,  reload: 1.4, zoom: 3.0, tint: 0x7ee08a, tracer: 0x7ee08a, laser: false, desc: 'Hits harder, reloads faster.' },
  { id: 'falcon',  name: 'Falcon',          emoji: '🦅', model: 'blaster-e', price: 700,  damage: 75,  reload: 1.2, zoom: 3.5, tint: 0x6ec6ff, tracer: 0x6ec6ff, laser: false, desc: 'Sky-blue and super accurate zoom.' },
  { id: 'viper',   name: 'Viper',           emoji: '🐍', model: 'blaster-g', price: 1200, damage: 85,  reload: 1.0, zoom: 4.0, tint: 0xc792ff, tracer: 0xff5964, laser: true,  desc: 'Laser sight shows exactly where you aim!' },
  { id: 'hawk',    name: 'Golden Hawk',     emoji: '👑', model: 'blaster-p', price: 2000, damage: 100, reload: 0.9, zoom: 4.5, tint: 0xffd23f, tracer: 0xffd23f, laser: true,  desc: 'One shot, one knockout. Pure gold.' },
  { id: 'rainbow', name: 'Rainbow Blaster', emoji: '🌈', model: 'blaster-r', price: 3500, damage: 100, reload: 0.75, zoom: 5.0, tint: 0xff8fd8, tracer: 0xff8fd8, laser: true,  desc: 'The fastest, zoomiest, rainbow-iest sniper ever.' },
];

export interface SaveData {
  coins: number;
  owned: string[];
  equipped: string;
  wins: number;
  games: number;
}

const KEY = 'mini-snipers-save-v1';

export function loadSave(): SaveData {
  try {
    const raw = localStorage.getItem(KEY);
    if (raw) {
      const s = JSON.parse(raw);
      return {
        coins: Math.max(0, s.coins | 0),
        owned: Array.isArray(s.owned) && s.owned.length ? s.owned : ['scout'],
        equipped: GUNS.some(g => g.id === s.equipped) ? s.equipped : 'scout',
        wins: s.wins | 0,
        games: s.games | 0,
      };
    }
  } catch { /* ignore */ }
  return { coins: 0, owned: ['scout'], equipped: 'scout', wins: 0, games: 0 };
}

export function storeSave(s: SaveData) {
  try { localStorage.setItem(KEY, JSON.stringify(s)); } catch { /* ignore */ }
}

export function gunById(id: string): GunDef {
  return GUNS.find(g => g.id === id) || GUNS[0];
}
