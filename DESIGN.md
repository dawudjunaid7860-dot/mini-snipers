# Mini Snipers — Design

## Core loop
Hide by day, hunt by night. 4 hiders vs 2 seekers — mini people
(~15 cm toys) in one GIANT kid's bedroom, Tiny-Snipers style (Dawud's
order 2026-12-12, inspo: Roblox "[XMAS] Tiny Snipers"). Hiders get 35
seconds of window daylight to hide while seekers shoot at the toy-block
target range. Night falls, the lamps and TV turn on, and the hunt runs
210 seconds. Hiders have snipers too and can fight back. Hiders alive
at sunrise win; seekers win by eliminating (or infecting) everyone.

Coins are earned win or lose (100 win / 40 loss, +25 per elimination or
infection, +50 survive-till-sunrise), spent in the gun shop on 6 snipers
with better damage, reload, zoom, laser sights and skins. Save data
(coins, owned/equipped gun, wins/games) lives in localStorage.

## Modes (src/modes.ts)
**For now (2026-12-12, Dawud's order): Night Hunt only, one giant
bedroom map.** One Shot / Infected Night and the other maps are parked
dormant, not deleted. Seekers get a random mystery one-use ability per
round. NO weather (removed 2026-12-12 — "no weather if we're doing this
game like this"; indoors it doesn't fit) and NO cat (same order).
Death = kill cam, then spectate. No crouch, no jump.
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

## Landscape UI (2026-12-12, Dawud's order)
The whole game is LANDSCAPE now, rebuilt from his five ChatGPT landscape
designs (Home, Gun Shop, Lobby, Settings, Customize). Every screen fits
one landscape viewport with no scrolling: layouts are fluid grids sized
in vh, verified by headless-Chrome screenshots at 844x390 (phone
landscape) with an overflow audit — no button overlaps another or crosses
a border. Portrait phones get a "ROTATE YOUR PHONE" overlay
(`@media (orientation:portrait) and (pointer:coarse)`); desktop windows
work landscape naturally.

Standing rule (Dawud, 2026-12-11): use AI-generated art for UI in this
game. Art pieces are cropped from his exact design images
(`src/art-home.jpg (full-screen home art with invisible hit buttons over the painted buttons; logo icons in public/icons)`, `src/art-*-banner.jpg`, `src/art-shop-stage.jpg`);
all buttons/panels are real HTML/CSS in the same chunky glossy style —
never a picture of a UI. No emojis anywhere. His fixes are baked in:
there is NO baked coin pill in any art — the real coin counter sits
top-right over empty background on every screen — and the lobby MAP row
shows static "Random" text (no dropdown, no map picker).

- **Home** — left art panel (logo, tagline, character, day/night city),
  right column: record + coin counter, giant glossy PLAY, GAME MODE panel
  (blue Night Hunt, red One Shot, purple Infected Night; selected card
  glows), Create Room + Join With Code (join code row swaps into the room
  buttons' place, never overlaps), bottom row Gun Shop / Customize /
  How To Play / Settings.
- **Spinner + gameplay** — spinner centered landscape (mode + random map
  name, auto-slows, reveals at 6s, no button; logic unchanged). HUD:
  HP/coins top-left, phase/timer top-center, gun/reload top-right,
  killfeed left; touch joystick bottom-left thumb, AIM/FIRE/jump/crouch
  bottom-right thumb (left-hand + big-button layouts mirror/enlarge).
  Camera base FOV widens to 68 on wide screens (62 otherwise), scope zoom
  divides from the same base.

Flow (Dawud's order): pick game mode on the home screen, press PLAY,
then a full-screen random spinner reveals HIDER or SEEKER (ease-out
flips over 6 seconds, tick sounds, pop on landing, 1s beat, round starts
automatically — no tap-to-reveal). Assignment decides the role first so
balance is always 4 hiders / 2 seekers; the spinner only reveals it.
Solo: fair 50/50 spin, bots fill. Multiplayer: host picks the mode,
roles assigned on the host, every client spins at match start. The hide
clock includes spinner time, so nobody loses hiding time.
`spinRole` / `spinSequence` / `assignSeekers` in src/modes.ts stay
unit-tested.

## Giant Bedroom (src/world.ts)
120x120 play area (bounds 60, ceiling 30) inside a kid's bedroom at
mini scale: characters are 1.72 units, furniture is giant. Wood floor
+ purple star rug, star wallpaper, posters, wall clock (hands move),
bunting, giant door, ceiling fan (spins, light dome), glow stars on
the ceiling, hanging mobile over the bed, and a big north window with
a shader sky (day blue / sunset orange / night stars + moon + rooftop
silhouette) — sun streams through it by day, moonlight by night.

Furniture = the map: bed with star blanket + pillows + plush bunny
(blanket-drape ramp up, under-bed cave), nightstand + lamp, bookshelf
with ~90 giant instanced books on 3 shelf platforms (leaning-book
ramps between levels, gaps = hide pockets, toy rocket + globe),
desk + chair (monitor, keyboard with instanced keys, mug, pencil cup,
desk lamp; under-desk cave), wardrobe, dresser (plank ramp, rocket +
globe on top), toy castle (4 towers, battlements, gate, keep, treasure
chest), stuffed bear, TV corner (screen glows/flickers at night),
backpack, giant shoes, laundry basket, storage boxes, and rug props:
letter blocks, open-book fort, giant crayons/pencils, dice, toy train,
toy car, rubber duck, ball. Seeker target range is a toy-block fort
(same coordinates/semantics as before: backstop z=48.9, walls sink
away at hunt start).

Physics: colliders are AABBs with height AND optional base height
(`y0`), so actors walk/shoot under the mattress, shelf boards and desk
top, and stand on them. `groundHeightAt` is feet-Y-aware (stacked
shelf boards share a footprint) with a 4.0 step-up (chair -> desk).
Bots route via ramp waypoints (`botNavigate`, `world.roofAccess`:
bed, shelves 1-3, desk, dresser, castle wall, window sill) and sweep
scored hide spots (src/hide.ts: cover/darkness/distance/escape).

Assets: characters + blasters are Kenney (CC0, kenney.nl). Furniture
is detailed procedural geometry with canvas textures (wood grain, rug
stars, wallpaper, blanket, book pages, castle stone, bear fur) and
rounded edges — external furniture packs (Kenney Furniture Kit etc.)
could not be fetched from the build environment (kenney.nl/GitHub API
403) and no furniture models existed in the embedded packs, so the
room is code-built like the guns (src/guns.ts). The old city/suburban/
roads/cars asset packs (~3 MB) were deleted with the city map.

## Visuals
- ACES filmic tone mapping, sRGB output, exposure 1.18, MSAA antialias,
  pixel ratio capped at 1.85 for phone FPS. No post-processing chain.
- Window sky shader (vivid blue day, orange sunset, starry night with
  moon + rooftop silhouette) seen through the north window; ceiling
  glow stars fade in at night.
- Directional sun through the window with 2048px PCF-soft shadows,
  hemisphere + ambient fill, ceiling-fan dome light, warm lamp point
  lights (nightstand/desk/floor) + TV glow at night, seeker flashlight
  spotlights. A subtle additive light shaft sells the window sun.
- Saturated toy palette: purple rug, colorful blocks/books/blanket,
  bright tracers/muzzle bursts, clean character/gun materials
  (roughness 0.62, sRGB colormaps, anisotropy).
- Constant indoor depth fog 110–300 (no weather fog any more).
- Small props don't cast shadows; main scene isn't rendered behind the
  home screen to save phone GPU.

## Bots
Hider bots sprint to hide spots (under bed, shelf pockets, desk,
castle), freeze while watched, relocate when spotted, and shoot back.
Seeker bots sweep scored hide spots + patrol the room, investigate
gunshots/glints, and spot targets faster in lamp light than in shadow
(litAmount). Scope glint warns the player when an enemy is aiming at
them. Bots work in all modes, including converted infected bots
switching to hunting.

## Multiplayer
PeerJS room codes (5 letters, no accounts), host-authoritative simulation,
15Hz state broadcast, bots fill to 6 players. Guests joining mid-round
wait in the lobby until the next round.

## Performance notes
Estimated a few hundred draw calls (furniture, props, characters;
books/keys/ceiling stars instanced). Biggest phone risks: 5 point
lights at night (3 lamps + TV + ceiling) + seeker flashlight
spotlights, and the 2048 shadow map over the full room. Mitigations
in place: capped pixel ratio, no post chain, small-prop shadows off,
quality tiers cut lamp lights + glow FX, menu renders preview only.
If a phone dips under ~45fps, first levers are shadow map 1024 and
fewer lamp point lights (see BACKLOG).

## Screens (landscape rebuild 2026-12-12, from Dawud's ChatGPT designs)
Banner art is cropped from his design images (src/art-*-banner.jpg)
for Home/Gun Shop/Lobby; Customize and Settings have NO banner strip —
removed at Dawud's order 2026-12-12, just BACK + coin pill over the
content. Panels/buttons are real HTML/CSS in the same chunky
glossy style. No fake buttons: anything not built yet is labeled locked /
coming soon (outfits + gear tabs, 3 shop grid cells). The Gun Shop has
no category tabs: snipers only, by Dawud's order (2026-12-12) — pistol
and shotgun tabs were removed, not deferred. Shop/customize grid cells show real 3D snapshots of each
gun/skin (rendered once, cached as data URLs) — no placeholder art.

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
  (hello + roster), bots get random skins. OUTFITS (7: vest/jacket/camo/
  ninja/hero cape/golden suit) and GEAR (7: cap/helmet/night goggles/
  headset/supply pack/crown) are real since 2026-12-12 — procedural
  geometry in src/gear.ts attached to torso/head rig bones, buyable,
  visible in-game, synced to friends, bots wear random ones. EMOTES: 6
  coin/free victory animations played by winners at round end. Preview
  wears the selected tab item and holds the equipped gun in a two-hand
  pose; emote tab plays the selected animation.
- **Maps** (`src/maps.ts`) — ONE map: the Giant Bedroom
  (`ROOM_MAP`, bounds 60, hide 35s / hunt 210s). No map picking, no
  roll: `mapById` / `randomMapId` / `currentMap` always return the
  room, so old ids in saves/net messages fall back safely. The city /
  forest / desert / snow / beach / moon definitions stay as dormant
  locked data only. (History: 6-map random pool earlier on
  2026-12-12, replaced same day by Dawud's Tiny-Snipers order.)
- **Spinner** — flips with quadratically growing intervals over 6s
  (27 flips, last ~5.2s), reveals at exactly 6s, 1s beat, round starts.
  No tap, no button. Simulation stays gated during the spin.

## Big upgrade (2026-12-12, Dawud's order)
- **Guns** — procedural sniper rifles in src/guns.ts replace the Kenney
  blasters (which looked like toy ray guns): long barrel, muzzle brake
  or suppressor, handguard, bolt handle, curved magazine, stock, proper
  scope with glowing lens + turrets. Each of the 6 guns has its own
  silhouette/colors (GunDef body/accent/barrel/scopeSize). Original
  code-built geometry — no external models or licenses. Characters hold
  the rifle in both hands at chest/shoulder height (`poseArms` direct
  arm-bone pose + layered leg animation), aligned with aim pitch;
  the local gun hides while scoped so the scope view is clean.
- **Seeker target range** — while hiders hide, caged seekers shoot 5
  moving targets on the range backstop for bonus coins (bullseye 8 /
  inner 5 / outer 3, +5 every 3-hit streak; src/range.ts, unit-tested).
  Host-authoritative, deterministic target motion syncs guests for free,
  seeker bots practice too, range coins land on the results screen.
  The solid backstop also blocks seekers seeing the city while waiting.
- **Graphics** — ground speckle texture, drifting clouds, streetlight
  glow sprites, lit windows at night (one InstancedMesh), car
  headlights, blinking tower antenna, glowing tracer cylinders, muzzle
  flash sprite, shell casings, elimination shockwave ring, CSS vignette
  + night tint. Graphics tiers gate the dressing (Low hides it).
- **Sound** — full generated Web Audio design, no audio files: sniper
  crack + generated-impulse reverb echo (scoped vs unscoped), spatial
  distance/pan for other players' shots, bolt-action reload, dry click,
  hit/kill/hurt, scope whoosh, footsteps (local + nearby spatial),
  jump/land, UI tap/buy cha-ching/equip/error, spinner ticks rising in
  pitch + role reveal sting, hide/sunset/night stings, win/lose jingles,
  coin payout counting, target-range dings + streak arpeggio, room
  ambience (ceiling-fan hum, wall-clock tick, muffled house creaks),
  lamp hum near lamps, menu
  music loop (pad + bass + melody + hats) crossfading to a tense night
  pulse during the hunt. MUSIC/SOUND sliders govern all of it.
