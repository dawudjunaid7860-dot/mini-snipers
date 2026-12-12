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

## Role roulette
Home-screen picker: SPIN flips HIDER/SEEKER with an ease-out slowdown and
lands on a fair 50/50 result (`spinRole` / `spinSequence`, unit-tested for
distribution and landing). Re-spin any time, or pick manually. The picked
role is sent as the player's preference; `assignSeekers` honors seeker
picks first, fills from bots, and as a last resort converts random picks
so a round always has exactly 2 seekers (even a full lobby of hiders).

## Home screen
AI-generated day-to-night city backdrop, glass panels, mode cards, role
roulette, and a live 3D preview: Kenney Mini Character on a podium holding
the currently equipped Kenney blaster (updates when you equip in the shop),
slowly rotating. No emojis anywhere in the UI — inline SVG icons, CSS
shapes and clean text only.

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
  home screen (preview only) to save phone GPU.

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
