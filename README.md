# Mini Snipers

Hide by day. Hunt by night.

A hide-and-seek sniper game for the browser. Hiders get 30 seconds to hide in
the sunshine, then night falls, the streetlights turn on, and the seekers come
out with sniper rifles — but hiders have snipers too and can fight back.
Hiders alive at sunrise win; seekers win by eliminating everyone.

## Features
- **3 game modes** — Night Hunt (classic), One Shot (1 HP, one hit
  eliminates), Infected Night (hiders shot by seekers become seekers).
- **Role roulette** — spin the picker on the home screen; it lands on Hider
  or Seeker for the round. Re-spin or pick manually if you want.
- **Solo vs AI** — smart bots that hide, patrol, spot you faster under
  streetlights, and shoot back. Scope glint warns you when someone is aiming.
- **Play with friends** — create a room, share the 5-letter code, friends join
  from their own phones/computers (PeerJS/WebRTC, no accounts). Bots fill
  empty slots. The host's mode choice applies to the room.
- **Coins & gun shop** — earn coins win or lose, plus elimination and survival
  bonuses. Buy 6 snipers (Scout to Rainbow Blaster) with more damage, faster
  reloads, bigger zoom, laser sights and fun skins. Saved on your device.
  Your character preview on the home screen holds your equipped gun.
- **Touch controls** for phones (joystick + AIM/FIRE) and mouse/keyboard for
  computers (WASD, right-click scope, click to shoot).
- Big, bright Kenney city: tall pastel towers, avenue grid, alleys, and a
  full day to sunset to night cycle with glowing streetlights, seeker
  flashlights, gradient sky and ACES tone mapping.

## Tech
Vite + TypeScript + Three.js + PeerJS. All 3D models are Kenney (CC0,
kenney.nl): Mini Characters, Blaster Kit, City Kit Commercial/Suburban/Roads,
Car Kit — embedded as base64 so the repo is self-contained. Home-screen
backdrop art is AI generated.

## Run locally
```bash
npm install
npm run dev
npm test   # unit tests: mode rules, role picker, map logic
```

See DESIGN.md for the game design and BACKLOG.md for what's next.
