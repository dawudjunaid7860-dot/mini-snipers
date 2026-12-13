// Round weather: pure logic (unit-testable). Host rolls per round,
// guests receive it in the start message. Weather changes visibility
// only — scope/shot math is untouched.

export type Weather = 'clear' | 'fog' | 'rain';

export interface WeatherDef {
  id: Weather;
  label: string;      // banner text ('' for clear = say nothing special)
  fogNear: number;    // scene fog near distance
  fogFar: number;     // scene fog far distance (view distance)
  botVision: number;  // multiplier on bot spotting range
  glintDist: number;  // max distance a scope glint reads through it
  flashDist: number;  // seeker flashlight reach multiplier
}

export const WEATHERS: Record<Weather, WeatherDef> = {
  clear: { id: 'clear', label: '',            fogNear: 95, fogFar: 270, botVision: 1,    glintDist: 70, flashDist: 1 },
  fog:   { id: 'fog',   label: 'FOGGY NIGHT', fogNear: 14, fogFar: 78,  botVision: 0.55, glintDist: 34, flashDist: 0.55 },
  rain:  { id: 'rain',  label: 'RAINY NIGHT', fogNear: 42, fogFar: 150, botVision: 0.8,  glintDist: 52, flashDist: 0.8 },
};

/** ~45% clear / 27.5% fog / 27.5% rain. rng returns [0,1). */
export function rollWeather(rng: () => number = Math.random): Weather {
  const r = rng();
  if (r < 0.45) return 'clear';
  if (r < 0.725) return 'fog';
  return 'rain';
}

export function weatherById(id: unknown): WeatherDef {
  return id === 'fog' || id === 'rain' ? WEATHERS[id] : WEATHERS.clear;
}

/** Rain streak count per graphics tier (off on Low). */
export function rainCount(graphics: string): number {
  return graphics === 'high' ? 1400 : graphics === 'medium' ? 700 : 0;
}
