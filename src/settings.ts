// Player settings: pure logic (parse/clamp/presets) + localStorage.
// Every setting here is wired to a real effect in main.ts — no dead sliders.

export type GraphicsLevel = 'low' | 'medium' | 'high';
export type ControlsLayout = 'standard' | 'lefthand' | 'big';

export interface Settings {
  music: number;       // 0..1 generated menu music volume
  sound: number;       // 0..1 SFX volume
  sensitivity: number; // 0.4..2 look-speed multiplier
  graphics: GraphicsLevel;
  vibration: boolean;
  controls: ControlsLayout;
}

export const DEFAULT_SETTINGS: Settings = {
  music: 0.5,
  sound: 0.9,
  sensitivity: 1,
  graphics: 'high',
  vibration: true,
  controls: 'standard',
};

const clamp = (v: any, lo: number, hi: number, fallback: number): number => {
  const n = typeof v === 'number' && Number.isFinite(v) ? v : fallback;
  return Math.min(hi, Math.max(lo, n));
};

/** Parse anything (old save, corrupt JSON, partial object) into valid settings. */
export function parseSettings(raw: any): Settings {
  const s = raw && typeof raw === 'object' ? raw : {};
  return {
    music: clamp(s.music, 0, 1, DEFAULT_SETTINGS.music),
    sound: clamp(s.sound, 0, 1, DEFAULT_SETTINGS.sound),
    sensitivity: clamp(s.sensitivity, 0.4, 2, DEFAULT_SETTINGS.sensitivity),
    graphics: s.graphics === 'low' || s.graphics === 'medium' || s.graphics === 'high'
      ? s.graphics : DEFAULT_SETTINGS.graphics,
    vibration: typeof s.vibration === 'boolean' ? s.vibration : DEFAULT_SETTINGS.vibration,
    controls: s.controls === 'standard' || s.controls === 'lefthand' || s.controls === 'big'
      ? s.controls : DEFAULT_SETTINGS.controls,
  };
}

export interface GraphicsPreset {
  pixelRatioCap: number;
  shadows: boolean;
  shadowMapSize: number;
}

export function graphicsPreset(level: GraphicsLevel): GraphicsPreset {
  switch (level) {
    case 'low': return { pixelRatioCap: 1, shadows: false, shadowMapSize: 512 };
    case 'medium': return { pixelRatioCap: 1.5, shadows: true, shadowMapSize: 1024 };
    case 'high': return { pixelRatioCap: 1.85, shadows: true, shadowMapSize: 2048 };
  }
}

export const CONTROLS_LAYOUTS: { id: ControlsLayout; name: string }[] = [
  { id: 'standard', name: 'Standard' },
  { id: 'lefthand', name: 'Left-handed' },
  { id: 'big', name: 'Big buttons' },
];

/** Cycle a controls layout by +/-1, wrapping around. */
export function cycleControls(cur: ControlsLayout, dir: number): ControlsLayout {
  const i = CONTROLS_LAYOUTS.findIndex(c => c.id === cur);
  const n = CONTROLS_LAYOUTS.length;
  return CONTROLS_LAYOUTS[(((i + dir) % n) + n) % n].id;
}

const KEY = 'mini-snipers-settings-v1';

export function loadSettings(): Settings {
  try {
    const raw = localStorage.getItem(KEY);
    if (raw) return parseSettings(JSON.parse(raw));
  } catch { /* ignore */ }
  return { ...DEFAULT_SETTINGS };
}

export function storeSettings(s: Settings) {
  try { localStorage.setItem(KEY, JSON.stringify(s)); } catch { /* ignore */ }
}
