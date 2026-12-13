# Mini Snipers — Backlog

## Now
- [ ] Parked at Dawud's order 2026-12-12 (do not re-enable unasked):
  One Shot + Infected Night modes, old city + 5 other maps / random map
  pool. Code dormant. Current game: Night Hunt, ONE giant bedroom
  (Tiny-Snipers style), seeker mystery abilities, kill cam, spectate,
  no crouch/jump. Weather REMOVED and cat SKIPPED at his order
  ("No cat and no weather if we're doing this game like this") — do
  not re-add either unasked.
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
- [x] Outfits + gear tabs in Customize (done 2026-12-12: procedural
  src/gear.ts attached to rig bones, buyable/equippable, synced).
- [x] Snow Village / Beach Town / Moon Base maps (done 2026-12-12: all
  6 maps in the random pool; Moon Base low gravity 0.42).
- [x] Rooftop hiding spots (done 2026-12-12: 4 ramp garages, height-
  aware movement, bot ramp waypoints, rooftop hide spots).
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
