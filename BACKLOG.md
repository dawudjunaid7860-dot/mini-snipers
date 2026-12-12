# Mini Snipers — Backlog

## Now
- [ ] Phone playtest verdict from Dawud (fun? bot difficulty? FPS?)
  Landscape rebuild (2026-12-12) needs his phone check: rotate overlay,
  thumb reach on joystick/AIM/FIRE, banner art sizes.
  - Accept: he plays a full round in each mode on his phone and reports
    anything broken, too hard/easy, or laggy.
- [ ] Tune bot difficulty per mode if needed (One Shot bots may feel deadly;
  Infected may snowball fast with 2 starting seekers).
  - Accept: solo rounds feel winnable as both roles in all 3 modes.

## Next
- [x] Host can change mode from the lobby (done 2026-12-11 with the lobby
  screen; syncs to guests live). Map selector removed 2026-12-12 — the
  map is random every round now, host's roll syncs in the start message.
- [x] Pistol + shotgun shop tabs REMOVED 2026-12-12 at Dawud's order:
  "the whole point is for just snipers". Do not re-add categories.
- [ ] Outfits + gear tabs in Customize (honestly locked). Needs Kenney
  accessory models that attach to the character rig.
- [ ] Snow Village / Beach Town / Moon Base maps (defs locked in
  src/maps.ts). Variants of the map palette system; each joins the random
  map pool when built. Moon Base wants low-gravity jump as its twist.
- [ ] Rooftop hiding spots with ramps/stairs on a couple of low buildings.
  - Accept: player and bots can get up and down without getting stuck;
    colliders/LOS still correct. (Skipped this pass: needs height-aware
    movement + bot nav, too risky to bolt on untested.)
- [ ] Performance pass if phone FPS dips: shadow map 1024, merge road
  tiles, cap flashlight spotlights to nearest seekers.
  - Accept: steady 45fps+ on Dawud's phone at night in Infected.
- [x] Sound: background music + volume sliders (done 2026-12-11, generated
  Web Audio loop in Settings). Richer shot/reload sounds still open.

## Later
- [ ] More modes: Freeze Tag Snipers, Sniper vs Runners, Team Snipers.
  - Accept: each mode has pure rule helpers + unit tests like src/modes.ts.
- [x] Character skins picker (done 2026-12-11, Customize screen; outfits
  still open above).
- [ ] Daily reward / win streak bonuses.
  - Accept: coins awarded once per day, shown on home screen.
- [ ] Kill cam / round highlights.
  - Accept: last elimination replayed from shooter view, skippable.
