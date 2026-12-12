declare const process: any;
import { MODES, modeById, maxHpForMode, damageForMode, shouldInfect, winnerFor, spinRole, spinSequence, assignSeekers } from '../src/modes';
import { collideCircle, raycastWorld, hasLOS, litAmount } from '../src/world';
import { parseSettings, DEFAULT_SETTINGS, graphicsPreset, cycleControls } from '../src/settings';
import { MAPS, mapById, unlockedMaps, randomMapId } from '../src/maps';
import { GUNS, gunStats, gunRarity, SKINS, EMOTES, tryBuy } from '../src/data';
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
eq('3 playable maps', unlockedMaps().length, 3);
eq('locked map falls back to city', mapById('snow').id, 'city');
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
ok('random map hits all 3', Object.keys(mapCounts).length === 3);
ok('random map roughly uniform', Object.values(mapCounts).every(c => c / 30000 > 0.3 && c / 30000 < 0.37));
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
console.log(`\n${pass} passed, ${fail} failed`);
if(fail) process.exit(1);
