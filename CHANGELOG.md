# Changelog

## 2026-12-12 — Home art no longer stretched (widened in-image)
- Dawud: "It looks stretched fix that" — the full-screen fill was
  distorting the 1206x679 art on ~2.16:1 phones. The art itself was
  edited wider (2112x978, 2.16:1): painted frame cropped, left/right
  edges mirror-extended with shadow falloff + blur so the bedroom
  continues into darkness, bottom button bar extended in navy (no
  duplicated button fragments), logo/PLAY/CREATE ROOM/JOIN WITH CODE/
  bottom row untouched and undistorted. Home stage is aspect-locked
  to the art with cover math and capped crop (118vw/112svh), so wide
  phones are full-bleed with zero distortion and squarer screens keep
  every button (leftover strip = same art blurred/darkened behind).
  Hit buttons remapped to new art coordinates; coin pill + record pin
  to the screen. Verified screenshots + hit-tests + all buttons
  inside at 844x390, 932x430, 667x375, 1180x820, zero page errors.

## 2026-12-12 — Home page full screen (no letterbox bars)
- Dawud: "Why isn't it full screen fix this and the buttons overlap
  and go over the borders fix that" — the home stage kept the art's
  1206x679 aspect with blurred fill bars on wider phones. Now the
  stage fills the whole viewport edge-to-edge and the art fills the
  stage (a cover crop would cut the logo and bottom button row on
  ~2.16:1 phones). %-positioned hit buttons scale with the stage, so
  they stay glued to the painted buttons; every painted button keeps
  its in-art margin inside the screen borders. Coin counter and
  record respect safe-area insets. Verified full-bleed + hit-tests +
  all buttons inside at 844x390, 932x430, 667x375, 1180x820.
  Shop/customize/settings/lobby already fill the screen (.screen is
  fixed inset 0); screenshot-checked shop + settings.

## 2026-12-12 — Walk-bounce fix, flashlight tracking, smarter AI, room detail, new home art + logo
- Dawud: "when I walk it looks like I'm jumping nonstop" — root cause
  was the Kenney walk/sprint clips bouncing the root bone. Root motion
  is now flattened in the masked lower-body clips (legs swing, body
  glides), walk-cycle rate is gentler, and the rendered body/camera
  height is smoothed (visualY) so ramps/steps/platform edges glide
  instead of snapping. Headless sample: camera Y flat at 3.65 while
  walking (range 0.013 including settle).
- Dawud: "my character should move with flashlight" — the beam target
  was written in world direction into the rotated character group's
  local space, so it double-rotated and lagged the character. Now the
  gun-mounted spotlight + visible beam cone + lens are character-local
  and track movement, facing and aim pitch (smoothed). Verified beam
  direction dot aim = 1.0000 before/after a 90-degree turn.
- Smarter hiders/seekers: hiders avoid spots the threat can currently
  see (LOS penalty in hide scoring), freeze/slip out of flashlight
  beams; seekers see farther inside their beam cone, share team
  memory (teammate cuts off, cleared spots skipped 40s), investigate
  by clearing nearby hide spots, scan pitch under/on furniture, and
  lead moving targets slightly.
- Room way better: string lights, LED strips, beanbag, stacking
  rings, xylophone, road play mat, plush elephant, toy rocket, wall
  shelves with trophies, scattered picture books, wall trim, dust
  motes in the window shaft, day clouds in the window sky, window
  bounce light, environment reflections, darker night so lamps and
  flashlights pop.
- New home page + logo (Dawud's exact art): full-screen painted home
  (src/art-home.jpg) with invisible real buttons exactly over PLAY /
  CREATE ROOM / JOIN WITH CODE / GUN SHOP / CUSTOMIZE / HOW TO PLAY /
  SETTINGS, real coin counter top-right, record top-left. Stage keeps
  the art's exact 1206x679 aspect at every landscape size (blurred
  fill on wider phones, no stretching). New logo on favicon,
  apple-touch-icon and all manifest icons (delete + re-add the
  home-screen shortcut to see it). Old src/art-home-left.jpg deleted.

## 2026-12-12 — Giant Bedroom map (Tiny Snipers inspo), weather removed
- Dawud's order: "Make our game more similar to this game on Roblox
  like it's a room but we are mini people" (screenshot: Roblox
  "[XMAS] Tiny Snipers"). The city is replaced by ONE giant kid's
  bedroom: bed + blanket ramp + under-bed cave, bookshelf with giant
  books and leaning-book ramps (3 shelf levels), desk + chair,
  dresser, wardrobe, toy castle, stuffed bear, TV corner, backpack,
  shoes, laundry basket, letter blocks, book fort, crayons, dice,
  toy train/car/duck, purple star rug, posters, moving wall clock,
  spinning ceiling fan, glow ceiling stars, window with day/sunset/
  night sky. Hide 35s, hunt 210s (fair for the 120-unit room).
- "No cat and no weather if we're doing this game like this": no cat;
  weather fully removed (no fog/rain rounds, banner, roll or sync;
  src/weather.ts deleted). Night is lamp + TV glow; ambience is fan
  hum, clock tick and muffled house sounds.
- Physics: colliders gained base height (y0) — walk/shoot under
  mattress, shelf boards, desk; ground height is feet-Y-aware for
  stacked shelves. Bots hide/sweep the furniture (under bed, shelf
  pockets, castle...) and climb ramps to high ground.
- Furniture is detailed procedural geometry + canvas textures
  (external packs unreachable from the build env; see DESIGN.md).
  City/suburban/roads/cars asset packs deleted (~3 MB lighter).
  Target range is now a toy-block fort, same drop semantics.
- Everything else unchanged: Night Hunt only, mystery seeker
  abilities, kill cam, spectate, smart AI, instant fire, accurate
  scope, landscape ChatGPT UI, coins/shop/customize.
- Playtest fixes in the same build: AIM/FIRE/ABILITY buttons stay
  visible + tappable while scoped (touch layer above scope overlay;
  only HUD chrome fades), target-range backstop moved behind the
  target discs so range shots register, window sky actually visible
  (frame border instead of a solid backing box).

## 2026-12-12 — One mode, one bigger city, abilities, weather, kill cam, spectate, graphics
- For now ONE mode (classic Night Hunt) and ONE map (bigger/better city,
  216x216m, landmarks, 8 ramp rooftops, 158 hide spots) at Dawud's
  order. One Shot / Infected Night and the other 5 maps are parked
  dormant in code, not deleted. Hide 45s, hunt 240s.
- Seekers spawn with a random mystery one-use ability (Reveal Pulse,
  Speed Burst, Thermal Scope, Flashlight Flood, Decoy Shot, Sonar
  Steps); not told which until they fire it. AI seekers too; host
  validates one-use in multiplayer. Hiders get nothing.
- Weather rounds: clear/fog/rain rolled per round, announced at hunt
  start, synced; fog/rain shorten view, bot vision and glint range.
- Kill cam on death (slow-mo shot line, killer + gun, tap to skip),
  then spectate living players with side arrows.
- Crouch and jump removed entirely. Bigger AIM/FIRE thumb buttons.
- Landscape-first-load UI fixed (svh sizing, viewport init before
  first paint). Smarter hiders (standing cover, freeze/relocate) and
  seekers (systematic sweep, investigate shots/glints, fair aim).
  Bots steer around walls, walk cycle synced to speed.
- Graphics headline pass: canvas textures, facade overlays with real
  2.15m doors, road paint, gradient sky/sun/moon/stars, lamp glow,
  wet ground in rain, ACES grading + vignette, tiered quality.
  Realistic scale audit vs 1.72m characters. More/better sounds
  incl. per-ability, thunder, rain, heartbeat.

## 2026-12-12 — Death pose, hide scope, collisions, bright day start, bigger maps
- Dead characters fall once and lay still where they fell (die clip no
  longer loops; body frozen at death spot/facing, settles to ground).
- Sniper scope works during hide phase for hiders and seekers (was
  hunt-only for hiders); guns still unlock at night for hiders.
- Collision pass: cones/traffic lights/snow mounds/craters solid,
  collider shrink tightened to match visuals, sub-stepped movement so
  sprinting can't tunnel through thin fences/barriers.
- Rounds always start in bright daytime (nightT reset at round start;
  stale night from the previous round/menu no longer carries over),
  sunset in the last 6s of hide, full night for the hunt, sunrise at
  the end; nightfall is time-based so low FPS can't delay it. Moon
  Base day sky brightened.
- Maps bigger: arena 60 -> 84 half-size with an outer ring of blocks,
  avenues at ±60, 20 more buildings, 2 more rooftop garages (6 total),
  more cars/crates/trees/cover, outer hide spots and patrol routes.
  Hide 30s -> 35s, hunt 180s -> 210s for the larger arena.

## 2026-12-12 — Fixes: range drop, scope accuracy, instant fire, spinning, smart hiders, map pass, app icon
- Target range sinks and disappears at hunt start (seekers released instantly, fresh next round, synced in multiplayer); scoped shots land exactly on the red dot (camera was offset right of the shot ray) and fire the instant FIRE/mouse is pressed; fixed characters spinning (torso lean accumulated every frame); AI hiders pick scored dark/covered spots, freeze crouched near seekers, relocate when shot at, and enemy name tags no longer show through walls; map pass grounded floating props (lit windows were off-facade, ramp rails had no posts, target discs floated), fixed person-scale (giant fence/crates/dumpsters, stretched buildings now true proportions with plinths), calmer palettes; Dawud's logo is now the favicon/apple-touch/PWA icon with a standalone landscape manifest.

## 2026-12-12 — Big upgrade: guns, graphics, sounds, rooftops, maps, outfits
- Guns rebuilt as procedural sniper rifles (src/guns.ts): long barrel,
  muzzle brake/suppressor, handguard, bolt, magazine, stock, real scope
  with glowing lens. All 6 shop guns look distinct. Characters now hold
  the rifle in both hands at chest/shoulder height (was floating at face
  height), aligned with aim; local gun hides while scoped.
- Seeker target range: while hiders hide, seekers shoot moving targets
  for bonus coins + streak bonuses instead of just waiting. Bots too.
- Rooftops: 4 garages with ramps — hide and snipe from the roof; bots
  navigate up and down.
- Snow Village, Beach Town and Moon Base are real maps in the random
  pool (6 total). Moon Base has low-gravity floaty jumps.
- Customize Outfits and Gear tabs are real: buyable, equippable, visible
  in-game and synced to friends.
- Graphics: clouds, lamp glow, lit windows, car headlights, ground
  detail, glowing tracers, muzzle flash, shell casings, elimination
  shockwave, vignette + night tint (graphics tiers still respected).
- Sounds: full generated sound design — sniper crack with echo, spatial
  shots, bolt reload, footsteps, scope whoosh, UI/buy sounds, phase
  stings, day birds / night crickets ambience, streetlight hum, menu
  music + tense night-hunt loop. All under the MUSIC/SOUND sliders.

## 2026-12-12 — Snipers only + real scope
- Gun Shop: PISTOLS and SHOTGUNS tabs removed entirely (Dawud: "the
  whole point is for just snipers"); the gun grid now fills the panel.
- Customize and Settings: top banner image strip removed at Dawud's
  order (BACK + coin pill remain, content reclaims the space).
- Aiming now looks through a real sniper scope: circular lens with a
  solid black surround, mil-dot reticle with hash marks and range
  numbers, glass rim shading, smooth fade/scale in sync with the zoom;
  HUD chrome fades out while scoped.

## 2026-12-12 — Landscape rebuild
- Whole game is landscape now, rebuilt from Dawud's five ChatGPT landscape
  designs: Home (left art panel, PLAY + mode cards + room buttons right,
  Gun Shop / Customize / How To Play / Settings bottom row), Gun Shop
  (spotlight stage art + rotating 3D gun, stat bars, 3x3 grid), Lobby
  (room code + copy, MODE selector, MAP: Random static, 8 slots,
  READY/START), Settings (two columns, OFF/ON vibration, labeled
  Standard / Left-Hand / Big Buttons controls), Customize (podium
  character, tabs, 4x2 grid, wide EQUIP). Spinner, How To Play, results
  and in-game HUD/touch controls are landscape too (joystick bottom-left,
  AIM/FIRE bottom-right; wider camera FOV on wide screens).
- His fixes baked in: no baked coin pill behind the real coin counter
  (counter is ours, top-right over empty art), no overlapping buttons,
  nothing crossing borders — verified with headless-Chrome screenshots of
  every screen at 844x390 plus an overflow audit. Grid cells show real
  3D snapshots of each gun/skin instead of placeholder art.
- Portrait phones show a "ROTATE YOUR PHONE" overlay instead of a broken
  layout. Gameplay, modes, economy, multiplayer, spinner and random-map
  logic unchanged.

## 2026-12-12 — Random map every round
- Map picking removed: Map Selection screen, home MAP button and lobby map
  selector are gone (lobby shows MAP: Random). Every round — solo PLAY,
  PLAY AGAIN, friend rooms — rolls a random map (Sunny City / Forest Town /
  Desert Town); the host's roll syncs to guests in the start message and
  the role spinner shows the mode + map name. CUSTOMIZE is now full-width
  on the home screen.

## 2026-12-11 — Five new screens from Dawud's designs + 6-second spinner
- Role spinner: no tap-to-reveal. It flips HIDER/SEEKER, gradually slowing
  over 6 seconds, reveals the role at the 6-second mark, brief beat, then
  the round starts automatically (solo, play again, and every multiplayer
  client). Hide clock still includes spin time so it stays fair.
- Gun Shop screen: orange banner cropped from his design, rotating 3D gun
  on a spotlight pedestal with arrows, name + rarity pill, DAMAGE / RANGE /
  RELOAD bars from real gun data, EQUIP + buy-with-coins, 8-cell grid
  (6 snipers + 2 locked coming-soon). Pistol/shotgun tabs honestly say
  coming soon — snipers only for now.
- Multiplayer Lobby screen: blue banner with his two characters, room code
  + copy button, MODE and MAP selectors (host taps to change, guests see it
  live), 8 player slots (friends, AI bot fill-ins, empty +), READY button
  that syncs to everyone, START for the host, BACK to leave. Create Room
  and Join With Code both land here.
- Settings screen: MUSIC (generated Web Audio loop), SOUND, SENSITIVITY
  sliders, GRAPHICS Low/Medium/High (pixel ratio + shadows + shadow size),
  VIBRATION toggle (buzzes on hits/eliminations where supported), CONTROLS
  layouts (Standard / Left-Hand / Big Buttons), RESET + SAVE. All persist.
- Customize screen: character on a glowing podium holding your gun, arrows
  + side slots, SKINS tab (8 skins, 2 free, rest coin-locked, applies
  in-game and shows to friends), EMOTES tab (6 victory emotes played on a
  win), OUTFITS/GEAR honestly marked coming soon. CUSTOMIZE button added
  to the home screen.
- Map Selection screen: 6 cards, 3 real playable maps — Sunny City, Forest
  Town (green, more trees, more houses), Desert Town (sand palette, taller
  towers) — plus Snow Village / Beach Town / Moon Base locked coming soon.
  Pick from the home screen MAP button or the lobby; host's map carries to
  guests. Same hide spots/bot nav on every map.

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
