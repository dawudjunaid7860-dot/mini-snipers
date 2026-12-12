# Changelog

## 2026-12-11 — Home screen matches Dawud's design + role spinner flow
- Home screen rebuilt to match his ChatGPT design image: hero banner cropped from the image itself, real coin counter over the art's pill, giant green PLAY, GAME MODE panel with blue/red/purple mode cards, CREATE ROOM / JOIN WITH CODE, GUN SHOP / HOW TO PLAY / SETTINGS row — all real chunky glossy buttons.
- New flow: pick mode, press PLAY, full-screen spinner reveals HIDER or SEEKER, then the round starts (also for friend rooms; assignment keeps 4v2 balance, spinner only reveals). Home-screen role roulette and 3D preview retired.

## 2026-12-11 — AI art cutouts on the home screen
- AI-generated transparent cutouts (backgrounds removed): sniper rifle hero art under the title and in the gun shop, moon + streetlight by the title, golden coin stack in the coin counter, shop button and results.

## 2026-12-11 — Home screen, modes, bigger city, visual overhaul
- New home screen: AI-generated day-to-night city backdrop, glass panels,
  mode cards, role roulette (spin to land on Hider or Seeker, re-spin or
  pick manually), live 3D character preview holding your equipped gun.
- 3 game modes: Night Hunt, One Shot (1 HP), Infected Night (shot hiders
  become seekers). Host's mode applies to friend rooms.
- All emojis removed from the UI; SVG icons and clean text instead.
- Bigger city (120x120, avenue grid, alleys, 46 hide spots) with much
  taller pastel towers; hunt time up to 3 minutes.
- Visual quality pass: ACES tone mapping + sRGB output, gradient sky dome
  with sun glow, saturated palette, sidewalk slabs, stronger streetlight
  glow, tuned fog and shadows. No post-processing chain (phone FPS first).
- DESIGN.md, BACKLOG.md and unit tests (tests/unit.ts, `npm test`) added.
- Fixed: a full lobby where everyone picks hider now still gets 2 seekers.

## 2026-12-11 — Initial build
- Night Hunt core loop, AI bots, PeerJS room-code multiplayer, coins
  win/lose, 6-gun shop, Kenney city, touch + keyboard controls.
  Live at https://mini-snipers.vercel.app
