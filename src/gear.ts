// Procedural outfits + gear for Customize (built 2026-12-12 — the tabs
// were "coming soon" before). Geometry is in Kenney character model
// units and attaches to rig bones: outfits to `torso`, head gear to
// `head`, the backpack to `torso`. Because they ride the bones, they
// follow walk/crouch/emote animation in-game and on the podium preview.
import * as THREE from 'three';
import { OutfitDef, GearDef } from './data';

function mat(color: number, roughness = 0.65, metalness = 0.05): THREE.MeshStandardMaterial {
  return new THREE.MeshStandardMaterial({ color, roughness, metalness });
}
function box(w: number, h: number, d: number, m: THREE.Material, x = 0, y = 0, z = 0): THREE.Mesh {
  const mesh = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), m);
  mesh.position.set(x, y, z);
  mesh.castShadow = true;
  return mesh;
}

export function buildOutfit(def: OutfitDef): THREE.Group {
  const g = new THREE.Group();
  if (def.kind === 'none') return g;
  const main = mat(def.color, def.kind === 'gold' ? 0.3 : 0.65, def.kind === 'gold' ? 0.65 : 0.05);
  const accent = mat(def.accent, 0.55, def.kind === 'gold' ? 0.5 : 0.05);
  const dark = mat(0x23242c, 0.8, 0);
  // Torso shell (torso bone origin is at the hips; chest is ~+0.10)
  g.add(box(0.39, 0.24, 0.27, main, 0, 0.095, -0.005));
  g.add(box(0.405, 0.045, 0.285, dark, 0, -0.005, -0.005));            // belt
  g.add(box(0.07, 0.04, 0.02, accent, 0, -0.005, 0.145));              // buckle
  if (def.kind === 'vest') {
    g.add(box(0.41, 0.15, 0.29, mat(0x2e3a2c, 0.8), 0, 0.11, -0.005)); // plate carrier
    for (const x of [-0.11, 0, 0.11]) g.add(box(0.07, 0.08, 0.03, accent, x, 0.075, 0.15)); // mag pouches
    g.add(box(0.41, 0.035, 0.29, accent, 0, 0.185, -0.005));        // chest stripe
  } else if (def.kind === 'jacket') {
    g.add(box(0.035, 0.22, 0.02, accent, 0, 0.095, 0.14));           // zipper
    g.add(box(0.41, 0.05, 0.28, accent, 0, 0.2, -0.005));            // collar band
    for (const x of [-0.12, 0.12]) g.add(box(0.08, 0.05, 0.025, dark, x, 0.03, 0.14)); // pockets
  } else if (def.kind === 'camo') {
    const patchCols = [0x2e4423, 0x6b8a4a, 0x3d5a2c, 0x8a7a4a];
    patchCols.forEach((c, i) => {
      g.add(box(0.11, 0.07, 0.015, mat(c, 0.85), -0.1 + (i % 2) * 0.19, 0.05 + Math.floor(i / 2) * 0.1, 0.14));
      g.add(box(0.09, 0.06, 0.015, mat(c, 0.85), 0.1 - (i % 2) * 0.19, 0.15 - Math.floor(i / 2) * 0.1, -0.145));
    });
    g.add(box(0.41, 0.04, 0.28, accent, 0, 0.205, -0.005));
  } else if (def.kind === 'ninja') {
    const sash = box(0.42, 0.055, 0.28, accent, 0, 0.1, -0.005);
    sash.rotation.z = 0.5;
    g.add(sash);
    for (const x of [-0.2, 0.2]) g.add(box(0.1, 0.05, 0.2, main, x, 0.2, -0.005)); // shoulder pads
    g.add(box(0.28, 0.06, 0.26, accent, 0, 0.215, -0.005));           // scarf
  } else if (def.kind === 'hero') {
    const cape = box(0.36, 0.46, 0.018, accent, 0, -0.02, -0.17);
    cape.rotation.x = 0.16;
    g.add(cape);
    const emblem = new THREE.Mesh(new THREE.CircleGeometry(0.055, 20), mat(0xffd23f, 0.4, 0.3));
    emblem.position.set(0, 0.13, 0.14);
    g.add(emblem);
    g.add(box(0.41, 0.04, 0.28, accent, 0, 0.205, -0.005));
  } else if (def.kind === 'gold') {
    g.add(box(0.41, 0.05, 0.28, accent, 0, 0.2, -0.005));
    g.add(box(0.04, 0.22, 0.02, accent, 0, 0.095, 0.14));
    for (const x of [-0.2, 0.2]) {
      const pad = new THREE.Mesh(new THREE.SphereGeometry(0.065, 12, 10), main);
      pad.position.set(x, 0.205, -0.005);
      pad.scale.y = 0.65;
      pad.castShadow = true;
      g.add(pad);
    }
  }
  return g;
}

export interface BuiltGear { group: THREE.Group; attach: 'head' | 'torso'; }

export function buildGear(def: GearDef): BuiltGear {
  const g = new THREE.Group();
  if (def.kind === 'none') return { group: g, attach: 'head' };
  const main = mat(def.color, def.kind === 'crown' ? 0.28 : 0.6, def.kind === 'crown' ? 0.75 : 0.08);
  const accent = mat(def.accent, 0.5, 0.1);
  const dark = mat(0x23242c, 0.8, 0);
  // Head bone origin is at the neck; head center ~+0.16, top ~+0.33,
  // head width ~0.45 (big mini-character head).
  if (def.kind === 'cap') {
    const dome = new THREE.Mesh(new THREE.SphereGeometry(0.245, 18, 12, 0, Math.PI * 2, 0, Math.PI * 0.52), main);
    dome.position.y = 0.175;
    dome.scale.y = 0.82;
    dome.castShadow = true;
    g.add(dome);
    g.add(box(0.3, 0.025, 0.17, accent, 0, 0.235, 0.26));            // brim
    const btn = new THREE.Mesh(new THREE.SphereGeometry(0.035, 10, 8), accent);
    btn.position.y = 0.375;
    g.add(btn);
    return { group: g, attach: 'head' };
  }
  if (def.kind === 'helmet') {
    const dome = new THREE.Mesh(new THREE.SphereGeometry(0.26, 18, 12, 0, Math.PI * 2, 0, Math.PI * 0.62), main);
    dome.position.y = 0.165;
    dome.scale.y = 0.9;
    dome.castShadow = true;
    g.add(dome);
    g.add(box(0.47, 0.045, 0.47, accent, 0, 0.155, 0));              // rim band
    g.add(box(0.06, 0.05, 0.3, accent, 0, 0.36, 0));                 // top ridge
    for (const x of [-0.235, 0.235]) g.add(box(0.03, 0.12, 0.2, main, x, 0.08, 0)); // ear flaps
    return { group: g, attach: 'head' };
  }
  if (def.kind === 'goggles') {
    g.add(box(0.48, 0.07, 0.48, dark, 0, 0.19, 0));                  // strap band
    for (const x of [-0.105, 0.105]) {
      g.add(box(0.16, 0.11, 0.06, main, x, 0.19, 0.22));             // housing
      const lens = new THREE.Mesh(
        new THREE.CircleGeometry(0.048, 16),
        new THREE.MeshStandardMaterial({ color: 0x0d2b18, emissive: def.accent, emissiveIntensity: 0.9, roughness: 0.2 }),
      );
      lens.position.set(x, 0.19, 0.255);
      g.add(lens);
    }
    g.add(box(0.07, 0.04, 0.05, main, 0, 0.19, 0.22));               // bridge
    return { group: g, attach: 'head' };
  }
  if (def.kind === 'headphones') {
    const band = new THREE.Mesh(new THREE.TorusGeometry(0.25, 0.028, 10, 24, Math.PI), main);
    band.position.y = 0.17;
    band.castShadow = true;
    g.add(band);
    for (const x of [-0.25, 0.25]) {
      const cup = new THREE.Mesh(new THREE.CylinderGeometry(0.095, 0.095, 0.06, 16), main);
      cup.rotation.z = Math.PI / 2;
      cup.position.set(x, 0.16, 0);
      cup.castShadow = true;
      g.add(cup);
      const ring = new THREE.Mesh(new THREE.TorusGeometry(0.062, 0.014, 8, 20), accent);
      ring.rotation.y = Math.PI / 2;
      ring.position.set(x + Math.sign(x) * 0.032, 0.16, 0);
      g.add(ring);
    }
    // mic boom
    const mic = box(0.018, 0.018, 0.2, dark, 0.24, 0.07, 0.1);
    mic.rotation.y = 0.35;
    g.add(mic);
    g.add(box(0.045, 0.045, 0.045, accent, 0.2, 0.07, 0.19));
    return { group: g, attach: 'head' };
  }
  if (def.kind === 'backpack') {
    g.add(box(0.26, 0.3, 0.14, main, 0, 0.1, -0.16));
    g.add(box(0.2, 0.16, 0.05, accent, 0, 0.05, -0.245));            // back pocket
    g.add(box(0.27, 0.06, 0.15, accent, 0, 0.26, -0.16));            // top flap
    for (const x of [-0.09, 0.09]) g.add(box(0.045, 0.22, 0.02, accent, x, 0.1, 0.095)); // straps
    const roll = new THREE.Mesh(new THREE.CylinderGeometry(0.05, 0.05, 0.24, 12), mat(0x3ddc84, 0.8));
    roll.rotation.z = Math.PI / 2;
    roll.position.set(0, 0.31, -0.16);
    roll.castShadow = true;
    g.add(roll);
    return { group: g, attach: 'torso' };
  }
  // crown
  const band = new THREE.Mesh(new THREE.CylinderGeometry(0.2, 0.22, 0.11, 10, 1, true), main);
  band.position.y = 0.32;
  band.material = main.clone();
  (band.material as THREE.MeshStandardMaterial).side = THREE.DoubleSide;
  band.castShadow = true;
  g.add(band);
  for (let i = 0; i < 6; i++) {
    const a = (i / 6) * Math.PI * 2;
    const spike = new THREE.Mesh(new THREE.ConeGeometry(0.045, 0.13, 4), main);
    spike.position.set(Math.cos(a) * 0.2, 0.43, Math.sin(a) * 0.2);
    spike.castShadow = true;
    g.add(spike);
    const gem = new THREE.Mesh(
      new THREE.OctahedronGeometry(0.028),
      new THREE.MeshStandardMaterial({ color: def.accent, emissive: 0x661122, roughness: 0.2 }),
    );
    gem.position.set(Math.cos(a) * 0.215, 0.32, Math.sin(a) * 0.215);
    g.add(gem);
  }
  return { group: g, attach: 'head' };
}
