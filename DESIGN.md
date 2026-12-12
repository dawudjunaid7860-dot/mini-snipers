# Mini Snipers — Design

## Core loop
Hide by day, hunt by night. 4 hiders vs 2 seekers in a bright Kenney city.
Hiders get 30 seconds of sunshine to hide while seekers wait in a cage.
Night falls, streetlights and seeker flashlights turn on, and the hunt runs
3 minutes. Hiders have snipers too and can fight back. Hiders alive at
sunrise win; seekers win by eliminating (or infecting) everyone.

Coins are earned win or lose (100 win / 40 loss, +25 per elimination or
infection, +50 survive-till-sunrise), spent in the gun shop on 6 snipers
with better damage, reload, zoom, laser sights and skins. Save data
(coins, owned/equipped gun, wins/games) lives in localStorage.

## Modes (src/modes.ts)
- **Night Hunt** — classic rules, 100 HP, health regen after 6s.
- **One Shot** — everyone has 1 HP; any hit eliminates. No regen.
- **Infected Night** — a seeker's hit converts the hider into a seeker
  (full HP, seeker ring/flashlight, bot AI switches to hunting). Hiders
  shooting seekers still eliminate normally. Last hider at sunrise wins;
  if every hider is converted, seekers win.

Mode rules are pure functions (`maxHpForMode`, `damageForMode`,
`shouldInfect`, `winnerFor`) with unit tests in tests/unit.ts. In
multiplayer the host's mode is authoritative and is sent to guests in the
lobby and start messages; role changes (infection) sync in the 15Hz state
broadcast.

## Home screen + role spinner
Standing rule (Dawud, 2026-12-11): use AI-generated art for UI in this
game. The home screen matches his ChatGPT design image: hero banner
cropped from that exact image (logo, tagline, character, day/night city)
with the real coin counter laid over the pill baked into the art, giant
glossy green PLAY button, GAME MODE glass panel (blue Night Hunt, red
One Shot, purple Infected Night cards; selected card glows), blue CREATE
ROOM + orange JOIN WITH CODE buttons, grey GUN SHOP / HOW TO PLAY /
SETTINGS row. All buttons are real HTML/CSS in the same chunky glossy
style — never a picture of a UI. No emojis anywhere.

Flow (Dawud's order): pick game mode on the home screen, press PLAY,
then a full-screen random spinner reveals HIDER or SEEKER (ease-out
flips, tick sounds, pop on landing, tap to reveal early), then the round
starts. Assignment decides the role first so balance is always 4 hiders
/ 2 seekers; the spinner only reveals it and can never promise a role
the assignment overrides. Solo: the player's role is a fair 50/50 spin
and bots fill the rest. Multiplayer: host picks the mode, roles are
assigned uniformly at random on the host, and every client (host and
guests) runs the spinner when the match starts. The hide clock includes
the spinner time, so nobody loses hiding time during the reveal.
`spinRole` / `spinSequence` / `assignSeekers` in src/modes.ts stay
unit-tested.

## City (src/world.ts)
120x120 play area (bounds 60) on an avenue grid: main cross plus avenues
at x/z = ±36, sidewalk slabs per block, paired inner buildings with alleys,
single tall outer towers. Buildings are Kenney City Kit models stretched
vertically (heightScale) to 15–33 units with a bright pastel tint palette,
without widening footprints. 46 hide spots (alleys, behind towers, cars,
crates, trees), road-grid patrol points, 12 streetlights. Colliders are
2D AABBs with height, so shots over fences/crates work and towers block
line of sight. No rooftop play (no climbing) — ground game only.

## Visuals
- ACES filmic tone mapping, sRGB output, exposure 1.18, MSAA antialias,
  pixel ratio capped at 1.85 for phone FPS. No post-processing chain.
- Gradient sky dome shader (vivid blue day, orange/purple sunset, deep
  blue-purple night) with a sun glow tracking the directional sun.
- Directional sun with 2048px PCF-soft shadows, hemisphere + ambient fill,
  warm streetlight point lights with glow cones at night, seeker
  flashlight spotlights, moon and stars.
- Saturated palette: green grass, pastel sidewalks/buildings, colorful
  park patches, bright tracers/muzzle bursts, clean character/gun
  materials (roughness 0.62, sRGB colormaps, anisotropy).
- Fog 78–215 for depth without hiding gameplay across the bigger city.
- Small props don't cast shadows; main scene isn't rendered behind the
  home screen to save phone GPU.

## Bots
Hider bots sprint to hide spots, crouch, peek and shoot back, flee when
hurt. Seeker bots patrol roads/alleys, investigate gunshots, and spot
targets faster under streetlights than in shadow (litAmount). Scope glint
warns the player when an enemy is aiming at them. Bots work in all modes,
including converted infected bots switching to hunting.

## Multiplayer
PeerJS room codes (5 letters, no accounts), host-authoritative simulation,
15Hz state broadcast, bots fill to 6 players. Guests joining mid-round
wait in the lobby until the next round.

## Performance notes
Estimated a few hundred draw calls (roads, props, characters). Biggest
phone risks: 12 streetlight point lights + up to 5 seeker flashlight
spotlights at night in Infected, and the 2048 shadow map over the full
city. Mitigations in place: capped pixel ratio, no post chain, small-prop
shadows off, menu renders preview only. If a phone dips under ~45fps,
first levers are shadow map 1024 and fewer lamp point lights (see
BACKLOG).

## Screens (2026-12-11, from Dawud's ChatGPT designs)
Banner art for each screen is cropped from his design images
(src/art-*-banner.jpg); panels/buttons are real HTML/CSS in the same chunky
glossy style. No fake buttons: anything not built yet is labeled locked /
coming soon (pistol + shotgun tabs, outfits + gear tabs, 2 shop grid
cells).

- **Gun Shop** — 3D preview (own small renderer, spotlight pedestal,
  rotating Kenney blaster), stat bars derived from real gun data
  (`gunStats`), rarity tiers by price (`gunRarity`), buy/equip via coins +
  localStorage.
- **Multiplayer Lobby** — host broadcasts `lobbyState` (mode, players,
  ready flags) on every change; guests send `ready`; host START begins the
  round, spinner reveals roles on every client. 8 slots: humans first, AI
  fill-ins up to 6 actors, then empty. The lobby MAP row is a static
  "Random" label — nobody picks the map.
- **Settings** (`src/settings.ts`, localStorage `mini-snipers-settings-v1`)
  — music = generated Web Audio chord-pad loop through its own gain; sound
  = SFX gain; sensitivity scales mouse + touch look; graphics presets set
  pixel-ratio cap / shadows / shadow-map size; vibration gates
  `navigator.vibrate` on hurt/elimination/win; controls layouts mirror or
  enlarge touch buttons. Live-apply, SAVE persists, RESET restores defaults.
- **Customize** — SKINS: 8 variants (Kenney character models + tints, 2
  free, 250–1500 coins), equipped skin applies in-game, syncs to friends
  (hello + roster), bots get random skins. EMOTES: 6 coin/free victory
  animations played by winners at round end. Preview shows the character
  holding the equipped gun; emote tab plays the selected animation.
- **Maps** (`src/maps.ts`) — Sunny City / Forest Town / Desert Town are
  palette + density variants of the same layout skeleton (building tints,
  ground/patch colors, tree scale/count, house ratio, tower scale, sky
  colors), so hide spots, bot nav, lights and colliders work identically.
  No map picking (Dawud, 2026-12-12): the Map Selection screen and the
  home/lobby map selectors are gone; every round rolls a random map
  (`randomMapId`, unit-tested) in `startRound` — solo PLAY, PLAY AGAIN,
  and host START alike. The host's roll rides in the start message so
  every guest loads the identical map, and the role spinner header shows
  mode + map name so players see what they got. World rebuilds when the
  roll differs from the current map (`rebuildWorld` + `World.dispose`).
  Snow/Beach/Moon defs stay locked; they join the random pool when built.
- **Spinner** — flips with quadratically growing intervals over 6s
  (27 flips, last ~5.2s), reveals at exactly 6s, 1s beat, round starts.
  No tap, no button. Simulation stays gated during the spin.
