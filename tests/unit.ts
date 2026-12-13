declare const process: any;
import { MODES, ACTIVE_MODE, PLAYABLE_MODES, forceMode, modeById, maxHpForMode, damageForMode, shouldInfect, winnerFor, spinRole, spinSequence, assignSeekers } from '../src/modes';
import { ABILITIES, rollAbility, assignAbilities, newAbilityState, canUseAbility, useAbility, abilityActive, speedMultiplier, showsMarkers, shouldAiUseAbility } from '../src/abilities';
import { collideCircle, raycastWorld, hasLOS, litAmount, groundHeightAt } from '../src/world';
import { rangePoints, streakBonus, rangeTargetPose, RANGE_RADIUS, rangeDropAmount, rayDiscHit } from '../src/range';
import { aimDirection, pointAlong, scopedCameraPosition, scopedLookTarget } from '../src/aim';
import { scoreHideSpot, scoredHideSpots, pickHideSpot } from '../src/hide';
import { parseSettings, DEFAULT_SETTINGS, graphicsPreset, cycleControls } from '../src/settings';
import { MAPS, mapById, unlockedMaps, randomMapId, ROOM_BOUNDS, ROOM_TIMERS } from '../src/maps';
import { GUNS, gunStats, gunRarity, SKINS, EMOTES, OUTFITS, GEAR, outfitById, gearById, tryBuy } from '../src/data';
import * as THREE from 'three';
let pass=0, fail=0;
const ok=(name:string,cond:boolean)=>{ if(cond){pass++;} else {fail++; console.log('FAIL',name);} };
const eq=(name:string,a:any,b:any)=>ok(name+` (${a}==${b})`,a===b);
// seeded rng
let seed=1234567; const rng=()=>{ seed=(seed*1103515245+12345)%2147483648; return seed/2147483648; };
// modes
eq('3 modes',MODES.length,3);
eq('fallback mode',modeById('nope').id,'nighthunt');
eq('oneshot hp',maxHpForMode('oneshot'),1);
eq('nighthunt hp',maxHpForMode('nighthunt'),100);
eq('infected hp',maxHpForMode('infected'),100);
ok('oneshot any hit kills weakest gun',damageForMode('oneshot',55)>=maxHpForMode('oneshot'));
eq('normal damage',damageForMode('nighthunt',55),55);
ok('infect seeker->hider',shouldInfect('infected','seeker','hider'));
ok('no infect hider->seeker',!shouldInfect('infected','hider','seeker'));
ok('no infect same team',!shouldInfect('infected','seeker','seeker'));
ok('no infect other modes',!shouldInfect('nighthunt','seeker','hider')&&!shouldInfect('oneshot','seeker','hider'));
eq('winner seekers',winnerFor(false,true),'seeker');
eq('winner hiders',winnerFor(true,false),'hider');
eq('winner none',winnerFor(true,true),'');
// role picker distribution ~50/50
let h=0; const N=20000; for(let i=0;i<N;i++) if(spinRole(rng)==='hider') h++;
ok(`spin distribution hider ${(h/N*100).toFixed(1)}%`, h/N>0.47&&h/N<0.53);
for(const final of ['hider','seeker'] as const){
  const seq=spinSequence(final,16);
  eq('seq len',seq.length,16);
  eq('seq lands '+final,seq[seq.length-1],final);
  ok('seq alternates',seq.every((r,i)=>i===0||r!==seq[i-1]));
}
// assignSeekers
const mk=(prefs:string[],bots=0)=>{const s=prefs.map((pref,i)=>({id:'h'+i,isBot:false,pref}));for(let i=0;i<bots;i++)s.push({id:'b'+i,isBot:true,pref:''});return s;};
let sk=assignSeekers(mk(['seeker'],5),2,rng); ok('local seeker honored + 1 bot',sk.has('h0')&&sk.size===2);
sk=assignSeekers(mk(['hider'],5),2,rng); ok('local hider honored, bots seek',!sk.has('h0')&&sk.size===2);
sk=assignSeekers(mk(['hider','hider','hider','hider','hider','hider']),2,rng); eq('full lobby all hider still 2 seekers',sk.size,2);
sk=assignSeekers(mk(['seeker','seeker','seeker','seeker','seeker','seeker']),2,rng); eq('full lobby all seeker capped 2',sk.size,2);
sk=assignSeekers(mk(['seeker','seeker','hider'],3),2,rng); ok('two seeker picks honored',sk.has('h0')&&sk.has('h1')&&sk.size===2);
// map logic with fake world (bounds 60 = giant bedroom)
const world:any={bounds:60,colliders:[{minX:8,maxX:18,minZ:13,maxZ:23,h:33},{minX:-2,maxX:2,minZ:8,maxZ:8.4,h:1.15}],streetlights:[new THREE.Vector3(0,4.45,0)]};
const pos=new THREE.Vector3(100,0,-100); collideCircle(world,pos,0.42);
ok('bounds clamp x',pos.x<=59.58&&pos.z>=-59.58);
const pos2=new THREE.Vector3(13,0,18); collideCircle(world,pos2,0.42);
ok('pushed out of building',pos2.x<=8||pos2.x>=18||pos2.z<=13||pos2.z>=23);
const eye=new THREE.Vector3(13,1.55,30), dir=new THREE.Vector3(0,0,-1);
const d=raycastWorld(world,eye,dir,100); ok('tall building blocks shot d='+d.toFixed(1),Math.abs(d-7)<0.01);
ok('no LOS through tower',!hasLOS(world,eye,new THREE.Vector3(13,1.55,5)));
ok('LOS clear beside tower',hasLOS(world,new THREE.Vector3(30,1.55,30),new THREE.Vector3(30,1.55,5)));
// shot over low fence: eye 1.55 aiming slightly down over fence h1.15 at z8, target beyond
const dFence=raycastWorld(world,new THREE.Vector3(0,1.55,12),new THREE.Vector3(0,-0.02,-1).normalize(),30);
ok('shot over low fence travels far d='+dFence.toFixed(1),dFence>10);
eq('lit under lamp',litAmount(world,new THREE.Vector3(0,0,0)),1);
eq('dark far from lamp',litAmount(world,new THREE.Vector3(40,0,40)),0);

// settings parse/clamp
eq('settings defaults', JSON.stringify(parseSettings(null)), JSON.stringify(DEFAULT_SETTINGS));
eq('settings corrupt', JSON.stringify(parseSettings('junk')), JSON.stringify(DEFAULT_SETTINGS));
const ps = parseSettings({ music: 5, sound: -1, sensitivity: 99, graphics: 'ultra', vibration: 'yes', controls: 'weird' });
eq('music clamped', ps.music, 1);
eq('sound clamped', ps.sound, 0);
eq('sensitivity clamped', ps.sensitivity, 2);
eq('graphics fallback', ps.graphics, 'high');
eq('vibration fallback', ps.vibration, true);
eq('controls fallback', ps.controls, 'standard');
eq('settings kept', parseSettings({ music: 0.25, graphics: 'low', vibration: false, controls: 'big' }).music, 0.25);
eq('gfx low no shadows', graphicsPreset('low').shadows, false);
eq('gfx high shadow size', graphicsPreset('high').shadowMapSize, 2048);
ok('gfx pixel ratio order', graphicsPreset('low').pixelRatioCap < graphicsPreset('medium').pixelRatioCap
  && graphicsPreset('medium').pixelRatioCap < graphicsPreset('high').pixelRatioCap);
eq('controls cycle fwd', cycleControls('standard', 1), 'lefthand');
eq('controls cycle wrap', cycleControls('big', 1), 'standard');
eq('controls cycle back', cycleControls('standard', -1), 'big');
// ONE mode, ONE map (Dawud's order): Night Hunt in the giant bedroom.
eq('active mode', ACTIVE_MODE, 'nighthunt');
eq('one playable mode', PLAYABLE_MODES.length, 1);
eq('playable is nighthunt', PLAYABLE_MODES[0].id, 'nighthunt');
eq('force oneshot -> nighthunt', forceMode('oneshot'), 'nighthunt');
eq('force infected -> nighthunt', forceMode('infected'), 'nighthunt');
eq('force junk -> nighthunt', forceMode('junk'), 'nighthunt');
eq('force null -> nighthunt', forceMode(null), 'nighthunt');
eq('nighthunt hunt time bedroom', modeById('nighthunt').huntTime, 210);
eq('one playable map', unlockedMaps().length, 1);
eq('playable map is room', unlockedMaps()[0].id, 'room');
eq('dormant maps locked', MAPS.filter(m => m.locked).length, MAPS.length - 1);
eq('snow id falls back to room', mapById('snow').id, 'room');
eq('moon id falls back to room', mapById('space').id, 'room');
eq('unknown map falls back', mapById('nope').id, 'room');
eq('old city id falls back to room', mapById('city').id, 'room');
eq('randomMapId always room rng0', randomMapId(() => 0), 'room');
eq('randomMapId always room rng1', randomMapId(() => 0.999999), 'room');
ok('randomMapId always room x1000', Array.from({length:1000},()=>randomMapId(rng)).every(id=>id==='room'));
eq('room bounds 60', ROOM_BOUNDS, 60);
eq('room hide timer 35', ROOM_TIMERS.hideSeconds, 35);
eq('room hunt timer 210', ROOM_TIMERS.huntSeconds, 210);
// ---- seeker mystery abilities ----
eq('6 abilities', ABILITIES.length, 6);
ok('ability durations sane', ABILITIES.every(a=>a.duration>=0&&a.duration<=10&&a.name.endsWith('!')));
eq('roll rng0', rollAbility(()=>0), ABILITIES[0].id);
eq('roll rng~1', rollAbility(()=>0.999999), ABILITIES[5].id);
const abCounts: Record<string,number>={};
for(let i=0;i<30000;i++){const id=rollAbility(rng);abCounts[id]=(abCounts[id]||0)+1;}
ok('roll hits all 6 roughly uniform', Object.keys(abCounts).length===6 && Object.values(abCounts).every(c=>c/30000>0.13&&c/30000<0.2));
const assigned=assignAbilities(['s1','s2'],rng);
ok('assign per seeker', assigned.size===2 && [...assigned.values()].every(id=>ABILITIES.some(a=>a.id===id)));
{
  const st=newAbilityState('seeker','reveal');
  ok('seeker can use in hunt', canUseAbility(st,'hunt'));
  ok('not in hide phase', !canUseAbility(st,'hide'));
  const def=useAbility(st,'hunt',100);
  eq('use returns def', def?.id,'reveal');
  ok('active during duration', abilityActive(st,102));
  ok('inactive after duration', !abilityActive(st,104));
  eq('second use refused (one-use)', useAbility(st,'hunt',101), null);
  const hider=newAbilityState('hider',null);
  ok('hider gets nothing', !canUseAbility(hider,'hunt') && useAbility(hider,'hunt',0)===null);
  const dead=newAbilityState('seeker','speed'); dead.alive=false;
  ok('dead seeker cannot use', !canUseAbility(dead,'hunt'));
  const spd=newAbilityState('seeker','speed'); useAbility(spd,'hunt',0);
  ok('speed burst multiplier', speedMultiplier(spd,4)>1.4 && speedMultiplier(spd,9)===1);
  const th=newAbilityState('seeker','thermal'); useAbility(th,'hunt',0);
  ok('thermal markers only scoped', showsMarkers(th,4,true) && !showsMarkers(th,4,false));
  const rv=newAbilityState('seeker','reveal'); useAbility(rv,'hunt',0);
  ok('reveal markers unscoped', showsMarkers(rv,1,false) && !showsMarkers(rv,4,false));
  const base={used:false,huntElapsed:60,huntLeft:120,sinceContact:30,targetDist:10,delay:12};
  ok('ai reveal when cold trail', shouldAiUseAbility({...base,ability:'reveal'}));
  ok('ai not in opening seconds', !shouldAiUseAbility({...base,ability:'reveal',huntElapsed:5}));
  ok('ai not if used', !shouldAiUseAbility({...base,ability:'reveal',used:true}));
  ok('ai uses before sunrise', shouldAiUseAbility({...base,ability:'decoy',sinceContact:0,huntLeft:30}));
  ok('ai speed on long leg', shouldAiUseAbility({...base,ability:'speed',sinceContact:0,targetDist:40}));
  ok('ai holds speed on short leg', !shouldAiUseAbility({...base,ability:'speed',sinceContact:0,targetDist:8}));
}
// (no weather tests: weather was removed indoors, Dawud's order)
// gun stats + rarity
for (const g of GUNS) {
  const st = gunStats(g);
  ok('stats in range ' + g.id, [st.damage, st.range, st.reload].every(v => v >= 0 && v <= 1));
}
ok('rainbow out-damages scout', gunStats(GUNS[5]).damage > gunStats(GUNS[0]).damage);
ok('rainbow reload bar fuller', gunStats(GUNS[5]).reload > gunStats(GUNS[0]).reload);
ok('rainbow range fuller', gunStats(GUNS[5]).range > gunStats(GUNS[0]).range);
eq('starter rarity', gunRarity(GUNS[0]).name, 'STARTER');
eq('legendary rarity', gunRarity(GUNS[5]).name, 'LEGENDARY');
// skins / emotes / buying
eq('8 skins', SKINS.length, 8);
ok('2 free skins', SKINS.filter(k => k.price === 0).length >= 2);
ok('emotes have clips', EMOTES.every(e => e.clip.length > 0));
eq('buy ok', tryBuy(500, 250, ['classic'], 'forest'), 250);
eq('buy exact coins', tryBuy(250, 250, [], 'forest'), 0);
eq('buy too poor', tryBuy(100, 250, [], 'forest'), null);
eq('buy already owned', tryBuy(9999, 250, ['forest'], 'forest'), null);
// target range scoring
eq('bullseye points', rangePoints(0), 8);
eq('inner ring points', rangePoints(RANGE_RADIUS * 0.5), 5);
eq('outer ring points', rangePoints(RANGE_RADIUS * 0.9), 3);
eq('miss points', rangePoints(RANGE_RADIUS + 0.01), 0);
eq('streak bonus at 3', streakBonus(3), 5);
eq('streak bonus at 6', streakBonus(6), 5);
eq('no streak bonus at 2', streakBonus(2), 0);
eq('no streak bonus at 0', streakBonus(0), 0);
for (let i = 0; i < 5; i++) {
  const pose = rangeTargetPose(i, 7.3);
  ok('target pose in range ' + i, Math.abs(pose.x) <= 7.2 && pose.y > 0.8 && pose.y < 2.6 && pose.z === 49.35);
  const again = rangeTargetPose(i, 7.3);
  ok('target pose deterministic ' + i, pose.x === again.x && pose.y === again.y);
}
ok('targets move over time', rangeTargetPose(0, 1).x !== rangeTargetPose(0, 2.4).x);
// outfits + gear
ok('outfits catalog', OUTFITS.length >= 7 && OUTFITS[0].price === 0);
ok('gear catalog', GEAR.length >= 7 && GEAR[0].price === 0);
eq('outfit fallback', outfitById('nope').id, 'none');
eq('gear fallback', gearById('nope').id, 'none');
ok('outfit kinds unique', new Set(OUTFITS.map(o => o.kind)).size === OUTFITS.length);
ok('gear kinds unique', new Set(GEAR.map(g => g.kind)).size === GEAR.length);
eq('buy outfit', tryBuy(600, 500, ['none'], 'camo'), 100);
eq('buy gear too poor', tryBuy(100, 1200, ['none'], 'crown'), null);
// rooftops: ground height + height-aware collision
const roofWorld: any = {
  bounds: 60,
  colliders: [{ minX: 6.5, maxX: 15.5, minZ: -31.5, maxZ: -24.5, h: 3.62 }],
  platforms: [{ minX: 6.3, maxX: 15.7, minZ: -31.7, maxZ: -24.3, topY: 3.62 }],
  ramps: [{ minX: 9.4, maxX: 12.6, minZ: -24.5, maxZ: -17, axis: 'z', y0: 3.62, y1: 0 }],
  streetlights: [],
};
eq('roof height', groundHeightAt(roofWorld, 11, -28), 3.62);
eq('ground height', groundHeightAt(roofWorld, 0, 0), 0);
const rampMid = groundHeightAt(roofWorld, 11, -20.75);
ok('ramp mid height ' + rampMid.toFixed(2), rampMid > 1.4 && rampMid < 2.2);
ok('ramp top higher than base', groundHeightAt(roofWorld, 11, -24) > groundHeightAt(roofWorld, 11, -17.5));
const onRoof = new THREE.Vector3(11, 3.62, -28);
collideCircle(roofWorld, onRoof, 0.42, 3.62);
ok('roof walker not pushed out', onRoof.x === 11 && onRoof.z === -28);
const onGround = new THREE.Vector3(11, 0, -28);
collideCircle(roofWorld, onGround, 0.42, 0);
ok('ground walker pushed out of garage', onGround.x <= 6.5 || onGround.x >= 15.5 || onGround.z <= -31.5 || onGround.z >= -24.5);
// scope accuracy: camera on the shot line, reticle center = impact.
// Project points along the shot ray through a real PerspectiveCamera at
// scoped FOVs; they must land at NDC (0,0) — the red center dot.
for (const [yaw, pitch] of [[Math.PI, 0], [Math.PI, -0.04], [2.4, 0.18], [-0.7, -0.32], [0.3, 0.55]] as const) {
  const eye = { x: 1.5, y: 1.55, z: 55.5 };
  const dir = aimDirection(yaw, pitch);
  ok('aim dir unit', Math.abs(Math.hypot(dir.x, dir.y, dir.z) - 1) < 1e-9);
  for (const zoom of [2.4, 5]) {
    const cam = new THREE.PerspectiveCamera(68 / zoom, 844 / 390, 0.1, 700);
    const pos = scopedCameraPosition(eye, dir);
    const tgt = scopedLookTarget(eye, dir);
    cam.position.set(pos.x, pos.y, pos.z);
    cam.lookAt(tgt.x, tgt.y, tgt.z);
    cam.updateMatrixWorld();
    for (const dist of [6, 40, 120]) {
      const pt = pointAlong(eye, dir, dist);
      const ndc = new THREE.Vector3(pt.x, pt.y, pt.z).project(cam);
      ok(`scope center exact yaw=${yaw} pitch=${pitch} zoom=${zoom} d=${dist} ndc=(${ndc.x.toExponential(1)},${ndc.y.toExponential(1)})`,
        Math.abs(ndc.x) < 1e-6 && Math.abs(ndc.y) < 1e-6);
    }
  }
}
// exact disc hits: center, edge, miss, angled
{
  const center = { x: 3, y: 1.65, z: 49.35 };
  const eye = { x: 0, y: 1.55, z: 55.5 };
  const toC = { x: center.x - eye.x, y: center.y - eye.y, z: center.z - eye.z };
  const len = Math.hypot(toC.x, toC.y, toC.z);
  const dirC = { x: toC.x / len, y: toC.y / len, z: toC.z / len };
  const bull = rayDiscHit(eye, dirC, center);
  ok('disc bullseye exact', !!bull && bull.centerDist < 1e-9 && Math.abs(bull.dist - len) < 1e-9);
  const aimAt = (x: number, y: number) => {
    const v = { x: x - eye.x, y: y - eye.y, z: center.z - eye.z };
    const l = Math.hypot(v.x, v.y, v.z);
    return rayDiscHit(eye, { x: v.x / l, y: v.y / l, z: v.z / l }, center);
  };
  const edge = aimAt(center.x + RANGE_RADIUS - 0.01, center.y);
  ok('disc edge hit centerDist', !!edge && Math.abs(edge.centerDist - (RANGE_RADIUS - 0.01)) < 1e-9);
  eq('disc miss right of dot', aimAt(center.x + RANGE_RADIUS + 0.05, center.y), null);
  eq('disc miss left of dot', aimAt(center.x - RANGE_RADIUS - 0.05, center.y), null);
  eq('disc no hit backwards', rayDiscHit(eye, { x: 0, y: 0, z: 1 }, center), null);
}
// range drop timing
eq('drop amount start', rangeDropAmount(0), 0);
eq('drop amount mid', rangeDropAmount(0.5), 0.5);
eq('drop amount end', rangeDropAmount(1), 1);
eq('drop amount after', rangeDropAmount(5), 1);
ok('drop amount monotonic', rangeDropAmount(0.25) < rangeDropAmount(0.5) && rangeDropAmount(0.5) < rangeDropAmount(0.75));
// ghost colliders: sinking range walls release movement, still block shots
{
  const gw: any = { bounds: 60, colliders: [{ minX: -8.5, maxX: 8.5, minZ: 48.65, maxZ: 49.15, h: 1.4, ghost: true }], streetlights: [] };
  const gp = new THREE.Vector3(0, 0, 48.9);
  collideCircle(gw, gp, 0.42);
  ok('ghost collider does not block movement', gp.x === 0 && gp.z === 48.9);
  const gd = raycastWorld(gw, new THREE.Vector3(0, 1.0, 55.5), new THREE.Vector3(0, 0, -1), 60);
  ok('ghost collider still blocks shot d=' + gd.toFixed(2), Math.abs(gd - 6.35) < 0.01);
  gw.colliders[0].h = 0;
  const gd2 = raycastWorld(gw, new THREE.Vector3(0, 1.0, 55.5), new THREE.Vector3(0, 0, -1), 60);
  ok('sunk wall no longer blocks shot', gd2 > 20);
}
// ---- AI hider spot scoring ----
{
  // Fake room corner: a dark gap between furniture vs a lit open rug.
  const hw: any = {
    bounds: 60,
    colliders: [
      { minX: 10, maxX: 17, minZ: -24, maxZ: -10, h: 12 },
      { minX: 21, maxX: 28, minZ: -24, maxZ: -10, h: 12 },
      { minX: -30, maxX: -22, minZ: 20, maxZ: 28, h: 12 },
      { minX: 12.4, maxX: 14.2, minZ: -9.2, maxZ: -7.4, h: 1.3 }, // crate by alley mouth
    ],
    streetlights: [new THREE.Vector3(1.1, 4.45, 18), new THREE.Vector3(-18, 4.45, -5.3)],
    seekerSpawn: new THREE.Vector3(0, 0, 55.5),
    hideSpots: [
      new THREE.Vector3(19, 0, -18),    // dark gap behind furniture
      new THREE.Vector3(0, 0, 18),      // lit rug by a lamp
      new THREE.Vector3(3, 0, 15),      // open rug
      new THREE.Vector3(-19, 0, 24),    // beside the dresser, dark
      new THREE.Vector3(19, 0, -30),    // behind the furniture
      new THREE.Vector3(0, 0, 52),      // right by the seeker range
    ],
  };
  const alley = scoreHideSpot(hw, hw.hideSpots[0]);
  const litRoad = scoreHideSpot(hw, hw.hideSpots[1]);
  const openRoad = scoreHideSpot(hw, hw.hideSpots[2]);
  const byRange = scoreHideSpot(hw, hw.hideSpots[5]);
  ok(`dark gap beats lit rug (${alley.total.toFixed(1)} > ${litRoad.total.toFixed(1)})`, alley.total > litRoad.total + 15);
  ok('dark gap beats open rug', alley.total > openRoad.total + 15);
  ok('dark gap has blocked sightlines', alley.blockedDirs >= 6);
  ok('lit rug is lit', litRoad.lit > 0.5 && alley.lit < 0.2);
  ok('spot by seeker range scores low', byRange.total < alley.total - 15);
  const ranked = scoredHideSpots(hw);
  ok('ranking puts dark gap first', ranked[0].spot === hw.hideSpots[0]);
  ok('ranking puts lit/range spots last', ranked[ranked.length - 1].total < ranked[0].total - 20);
  // picks come from the top tier, spread out, and avoid the threat
  let pickSeed = 987654;
  const pickRng = () => { pickSeed = (pickSeed * 1103515245 + 12345) % 2147483648; return pickSeed / 2147483648; };
  const taken: THREE.Vector3[] = [];
  for (let i = 0; i < 4; i++) {
    const pick = pickHideSpot(hw, { rng: pickRng, avoid: taken, from: new THREE.Vector3(14, 0, -14) });
    ok('pick is a strong spot score=' + pick.total.toFixed(1), pick.total > litRoad.total);
    taken.push(pick.spot.clone());
  }
  const fleePick = pickHideSpot(hw, { rng: pickRng, threat: new THREE.Vector3(19, 0, -18), exclude: hw.hideSpots[0] });
  ok('relocate pick is away from threat', fleePick.spot.distanceTo(new THREE.Vector3(19, 0, -18)) >= 20);
  ok('relocate pick excludes current spot', fleePick.spot.distanceTo(hw.hideSpots[0]) > 3);
}

// collision: solid props/buildings block, thin fences don't tunnel,
// ramps/roofs still work, ghost range walls release movement
{
  const cw: any = {
    bounds: 84, colliders: [
      { minX: 10, maxX: 20, minZ: -5, maxZ: 5, h: 12 },        // building
      { minX: -0.1, maxX: 0.1, minZ: 10, maxZ: 14, h: 1.18 },  // thin fence
      { minX: 30, maxX: 39, minZ: 30, maxZ: 37, h: 3.62 },     // garage body
      { minX: 29.8, maxX: 30.15, minZ: 30, maxZ: 37, h: 4.12 },// parapet
      { minX: -8.5, maxX: 8.5, minZ: 48.65, maxZ: 49.15, h: 0, ghost: true }, // dropped range
    ],
    platforms: [{ minX: 29.8, maxX: 39.2, minZ: 29.8, maxZ: 37.2, topY: 3.62 }],
    ramps: [{ minX: 32.9, maxX: 36.1, minZ: 37, maxZ: 44.5, axis: 'z', y0: 3.62, y1: 0 }],
    hideSpots: [], streetlights: [], seekerSpawn: new THREE.Vector3(0, 0, 55.5),
  };
  // walk east into the building for 3 simulated seconds: never enters
  const p = new THREE.Vector3(5, 0, 0);
  for (let i = 0; i < 180; i++) { p.x += 4.9 / 60; collideCircle(cw, p, 0.42, 0); }
  ok('building blocks walking through x=' + p.x.toFixed(2), p.x <= 10 - 0.42 + 0.01 && p.x > 9);
  // sprint at thin fence with sub-steps (stepActor logic): no tunneling
  const f = new THREE.Vector3(-2, 0, 12);
  for (let i = 0; i < 120; i++) {
    const move = 7.4 / 60, steps = Math.max(1, Math.ceil(move / 0.16));
    for (let sIdx = 0; sIdx < steps; sIdx++) { f.x += move / steps; collideCircle(cw, f, 0.42, 0); }
  }
  ok('thin fence blocks sprint (no tunnel) x=' + f.x.toFixed(2), f.x <= -0.1 - 0.42 + 0.01 && f.x > -1);
  // ramp climbs to roof height; roof platform stands; parapet blocks at roof level
  ok('ramp base ground 0', groundHeightAt(cw, 34.5, 44.5) < 0.1);
  ok('ramp top ground = roof', Math.abs(groundHeightAt(cw, 34.5, 37.1) - 3.62) < 0.15);
  ok('roof platform height', groundHeightAt(cw, 34.5, 33) === 3.62);
  const rp = new THREE.Vector3(31.5, 3.62, 33);
  for (let i = 0; i < 120; i++) { rp.x -= 4.9 / 60; collideCircle(cw, rp, 0.42, 3.62); }
  ok('parapet blocks on roof x=' + rp.x.toFixed(2), rp.x >= 30.15 + 0.42 - 0.01);
  // ghost (dropped) range wall does not block
  const gp = new THREE.Vector3(0, 0, 47);
  for (let i = 0; i < 120; i++) { gp.z += 4.9 / 60; collideCircle(cw, gp, 0.42, 0); }
  ok('dropped range wall passable z=' + gp.z.toFixed(2), gp.z > 50);
  // expanded bounds clamp
  const bp = new THREE.Vector3(200, 0, -200);
  collideCircle(cw, bp, 0.42, 0);
  ok('bounds clamp at 84', bp.x === 84 - 0.42 && bp.z === -(84 - 0.42));
}

// ---- bedroom physics: collider y0 (walk/shoot under furniture) ----
{
  const bw: any = {
    bounds: 60,
    colliders: [
      // shelf board: solid slab y 5.6..6.5 over x 26..56, z -60..-53
      { minX: 26, maxX: 56, minZ: -60, maxZ: -53, h: 6.5, y0: 5.6 },
      // mattress: y 3.2..5.4 over the bed footprint
      { minX: -56, maxX: -34, minZ: -58, maxZ: -28, h: 5.4, y0: 3.2 },
      // books standing on shelf 1: y 6.5..11.3
      { minX: 30, maxX: 40, minZ: -59.9, maxZ: -55.3, h: 11.3, y0: 6.5 },
    ],
    platforms: [
      { minX: 27.2, maxX: 54.8, minZ: -59.1, maxZ: -53, topY: 6.5 },   // shelf 1
      { minX: 27.2, maxX: 54.8, minZ: -59.1, maxZ: -53, topY: 12.5 },  // shelf 2 (same footprint)
      { minX: -56, maxX: -34, minZ: -58, maxZ: -28, topY: 5.4 },       // bed
    ],
    ramps: [], streetlights: [], seekerSpawn: new THREE.Vector3(0, 0, 55.5),
  };
  // walk under the shelf board on the floor: not pushed out
  const under = new THREE.Vector3(41, 0, -56);
  collideCircle(bw, under, 0.42, 0);
  ok('walk under shelf board', under.x === 41 && under.z === -56);
  // walk under the bed: not pushed out
  const underBed = new THREE.Vector3(-45, 0, -43);
  collideCircle(bw, underBed, 0.42, 0);
  ok('walk under bed', underBed.x === -45 && underBed.z === -43);
  // standing ON shelf 1, the books beside you block; the board below does not
  const onShelf = new THREE.Vector3(45, 6.5, -57);
  for (let i = 0; i < 120; i++) { onShelf.x -= 4.9 / 60; collideCircle(bw, onShelf, 0.42, 6.5); }
  ok('books block on shelf x=' + onShelf.x.toFixed(2), onShelf.x >= 40 + 0.42 - 0.01 && onShelf.x < 42);
  // shots pass under the shelf board, but the board stops a high shot
  const lowShot = raycastWorld(bw, new THREE.Vector3(41, 1.5, -46), new THREE.Vector3(0, 0, -1), 30);
  ok('shot under shelf board flies far d=' + lowShot.toFixed(1), lowShot > 13);
  const highShot = raycastWorld(bw, new THREE.Vector3(41, 6.05, -46), new THREE.Vector3(0, 0, -1), 30);
  ok('shelf board blocks high shot d=' + highShot.toFixed(2), Math.abs(highShot - 7) < 0.01);
  const bookShot = raycastWorld(bw, new THREE.Vector3(35, 8, -46), new THREE.Vector3(0, 0, -1), 30);
  ok('books block shot d=' + bookShot.toFixed(2), Math.abs(bookShot - 9.3) < 0.01);
  // stacked platforms: ground depends on where your feet are
  eq('floor under shelf is 0', groundHeightAt(bw, 45, -56, 0), 0);
  eq('shelf1 walker stands on shelf1', groundHeightAt(bw, 45, -56, 6.5), 6.5);
  eq('shelf2 walker stands on shelf2', groundHeightAt(bw, 45, -56, 12.5), 12.5);
  eq('under-bed walker stands on floor', groundHeightAt(bw, -45, -43, 0), 0);
  eq('on-bed walker stands on mattress', groundHeightAt(bw, -45, -43, 5.4), 5.4);
  // hide scoring: under-bed spot is not "inside a collider"
  const hw2: any = { ...bw, hideSpots: [new THREE.Vector3(-45, 0, -43), new THREE.Vector3(0, 0, 10)] };
  const underScore = scoreHideSpot(hw2, hw2.hideSpots[0]);
  ok('under-bed spot not penalized as inside', underScore.total > -50);
  // threat LOS: same spot scores far worse when the seeker can see it
  const openSpot = new THREE.Vector3(0, 0, 10);
  const seenScore = scoreHideSpot(hw2, openSpot, { threat: new THREE.Vector3(0, 0, 30) });
  const unseenScore = scoreHideSpot(hw2, new THREE.Vector3(-45, 0, -43), { threat: new THREE.Vector3(0, 0, 30) });
  ok('threat-visible spot penalized', seenScore.distance < 15);
  ok('concealed spot beats visible spot vs threat', unseenScore.total > seenScore.total);
}

console.log(`\n${pass} passed, ${fail} failed`);
if(fail) process.exit(1);
