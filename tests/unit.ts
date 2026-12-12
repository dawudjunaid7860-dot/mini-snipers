declare const process: any;
import { MODES, modeById, maxHpForMode, damageForMode, shouldInfect, winnerFor, spinRole, spinSequence, assignSeekers } from '../src/modes';
import { collideCircle, raycastWorld, hasLOS, litAmount, groundHeightAt } from '../src/world';
import { rangePoints, streakBonus, rangeTargetPose, RANGE_RADIUS } from '../src/range';
import { parseSettings, DEFAULT_SETTINGS, graphicsPreset, cycleControls } from '../src/settings';
import { MAPS, mapById, unlockedMaps, randomMapId } from '../src/maps';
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
// map logic with fake world (bounds 60 = bigger city)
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
// maps
eq('6 map cards', MAPS.length, 6);
eq('6 playable maps', unlockedMaps().length, 6);
eq('snow map built', mapById('snow').id, 'snow');
eq('beach map built', mapById('beach').id, 'beach');
eq('moon map built', mapById('space').id, 'space');
ok('moon low gravity', mapById('space').gravity < 0.6);
ok('earth maps normal gravity', MAPS.filter(m => m.id !== 'space').every(m => m.gravity === 1));
eq('unknown map falls back', mapById('nope').id, 'city');
eq('forest map', mapById('forest').id, 'forest');
ok('playable maps have palettes', unlockedMaps().every(m => m.buildingTints.length >= 4 && m.patchCols.length === 4));
// random map every round: only unlocked maps, roughly uniform
eq('random map rng 0', randomMapId(() => 0), unlockedMaps()[0].id);
eq('random map rng ~1', randomMapId(() => 0.999999), unlockedMaps()[unlockedMaps().length - 1].id);
eq('random map rng 1 clamped', randomMapId(() => 1), unlockedMaps()[unlockedMaps().length - 1].id);
const mapCounts: Record<string, number> = {};
for (let i = 0; i < 30000; i++) { const id = randomMapId(rng); mapCounts[id] = (mapCounts[id] || 0) + 1; }
ok('random map never locked', Object.keys(mapCounts).every(id => unlockedMaps().some(m => m.id === id)));
ok('random map hits all 6', Object.keys(mapCounts).length === 6);
ok('random map roughly uniform', Object.values(mapCounts).every(c => c / 30000 > 0.13 && c / 30000 < 0.2));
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
console.log(`\n${pass} passed, ${fail} failed`);
if(fail) process.exit(1);
