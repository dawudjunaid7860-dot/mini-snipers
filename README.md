# 🎯 Mini Snipers

Hide by day ☀️ • Hunt by night 🌙

A hide-and-seek sniper game for the browser. Hiders get 30 seconds to hide in
the sunshine, then night falls, the streetlights turn on, and the seekers come
out with sniper rifles — but hiders have snipers too and can fight back.
Hiders alive at sunrise win; seekers win by eliminating everyone.

## Features
- **Solo vs AI** — smart bots that hide, patrol, spot you faster under
  streetlights, and shoot back. Scope glint warns you when someone is aiming.
- **Play with friends** — create a room, share the 5-letter code, friends join
  from their own phones/computers (PeerJS/WebRTC, no accounts). Bots fill
  empty slots.
- **Coins & gun shop** — earn coins win or lose, plus elimination and survival
  bonuses. Buy 6 snipers (Scout → Rainbow Blaster) with more damage, faster
  reloads, bigger zoom, laser sights and fun skins. Saved on your device.
- **Touch controls** for phones (joystick + AIM/FIRE) and mouse/keyboard for
  computers (WASD, right-click scope, click to shoot).
- Bright, colorful Kenney city with a full day → sunset → night cycle,
  glowing streetlights and seeker flashlights.

## Tech
Vite + TypeScript + Three.js + PeerJS. All 3D models are Kenney (CC0,
kenney.nl): Mini Characters, Blaster Kit, City Kit Commercial/Suburban/Roads,
Car Kit — embedded as base64 so the repo is self-contained.

## Run locally
```bash
npm install
npm run dev
```
