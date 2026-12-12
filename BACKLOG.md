# Mini Snipers — Backlog

## Now
- [ ] Phone playtest verdict from Dawud (fun? bot difficulty? FPS?)
  - Accept: he plays a full round in each mode on his phone and reports
    anything broken, too hard/easy, or laggy.
- [ ] Tune bot difficulty per mode if needed (One Shot bots may feel deadly;
  Infected may snowball fast with 2 starting seekers).
  - Accept: solo rounds feel winnable as both roles in all 3 modes.

## Next
- [ ] Host can change mode from the lobby (currently picked on home screen
  before creating the room; guests already see the mode in the lobby).
  - Accept: host taps a mode in lobby, guests' lobby label updates live.
- [ ] Rooftop hiding spots with ramps/stairs on a couple of low buildings.
  - Accept: player and bots can get up and down without getting stuck;
    colliders/LOS still correct. (Skipped this pass: needs height-aware
    movement + bot nav, too risky to bolt on untested.)
- [ ] Performance pass if phone FPS dips: shadow map 1024, merge road
  tiles, cap flashlight spotlights to nearest seekers.
  - Accept: steady 45fps+ on Dawud's phone at night in Infected.
- [ ] Sound: background music toggle + richer shot/reload sounds.
  - Accept: mute button works, no audio before first user tap.

## Later
- [ ] More modes: Freeze Tag Snipers, Sniper vs Runners, Team Snipers.
  - Accept: each mode has pure rule helpers + unit tests like src/modes.ts.
- [ ] Character skins / outfit picker on home screen preview.
  - Accept: preview updates instantly, choice persists in save.
- [ ] Daily reward / win streak bonuses.
  - Accept: coins awarded once per day, shown on home screen.
- [ ] Kill cam / round highlights.
  - Accept: last elimination replayed from shooter view, skippable.
