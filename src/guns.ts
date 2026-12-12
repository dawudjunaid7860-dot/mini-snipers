// Procedural sniper rifles (Dawud, 2026-12-12: "the gun graphics are
// bad find better ones"). The old Kenney blasters looked like toy ray
// guns, so each shop sniper is now built in code: long barrel, muzzle
// brake or suppressor, handguard, receiver, bolt handle, curved magazine,
// pistol grip, stock with cheek rest, and a proper scope (tube, objective
// bell, glowing lens, turrets, mounts). Every gun has its own silhouette
// and colors from GunDef (body/accent/barrel/scopeSize/...). No external
// models to license or download — original code-built geometry, which
// also keeps the deploy as plain source files.
// Convention: barrel points +Z, origin at the receiver center, grip below.
import * as THREE from 'three';
import { GunDef } from './data';

function mat(color: number, roughness = 0.42, metalness = 0.45): THREE.MeshStandardMaterial {
  return new THREE.MeshStandardMaterial({ color, roughness, metalness });
}
function box(w: number, h: number, d: number, m: THREE.Material, x = 0, y = 0, z = 0): THREE.Mesh {
  const mesh = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), m);
  mesh.position.set(x, y, z);
  mesh.castShadow = true;
  return mesh;
}
function cyl(r1: number, r2: number, len: number, m: THREE.Material, x = 0, y = 0, z = 0, seg = 14): THREE.Mesh {
  // Cylinder along Z (barrel direction)
  const mesh = new THREE.Mesh(new THREE.CylinderGeometry(r1, r2, len, seg), m);
  mesh.rotation.x = Math.PI / 2;
  mesh.position.set(x, y, z);
  mesh.castShadow = true;
  return mesh;
}

const RAINBOW = [0xff5964, 0xff9a1f, 0xffd23f, 0x3ddc84, 0x2b9fff, 0xb06bff];

export function buildSniper(gun: GunDef): THREE.Group {
  const g = new THREE.Group();
  const body = mat(gun.body, 0.46, 0.35);
  const accent = mat(gun.accent, 0.4, 0.3);
  const darkMetal = mat(0x22242c, 0.34, 0.72);
  const steel = mat(0x8d94a6, 0.28, 0.85);
  const rubber = mat(0x17181d, 0.85, 0.05);
  const goldTrim = gun.id === 'hawk' ? mat(0xffe27a, 0.22, 0.9) : accent;

  // ---- Receiver (the chunky middle the hands hold) ----
  g.add(box(0.095, 0.12, 0.44, body, 0, 0, 0));
  g.add(box(0.105, 0.05, 0.3, accent, 0, 0.075, 0.02));            // top rail base
  for (let i = 0; i < 5; i++) g.add(box(0.11, 0.022, 0.03, darkMetal, 0, 0.108, -0.1 + i * 0.06)); // rail slots
  g.add(box(0.07, 0.07, 0.1, darkMetal, 0, -0.01, 0.24));           // barrel nut
  // bolt handle (right side)
  const bolt = cyl(0.012, 0.012, 0.09, steel, 0.075, 0.01, -0.08, 8);
  bolt.rotation.z = Math.PI / 2.4;
  g.add(bolt);
  const knob = new THREE.Mesh(new THREE.SphereGeometry(0.026, 10, 8), rubber);
  knob.position.set(0.115, -0.015, -0.1);
  knob.castShadow = true;
  g.add(knob);
  // ejection port + accent stripe
  g.add(box(0.1, 0.035, 0.12, darkMetal, 0, 0.025, -0.02));
  g.add(box(0.1, 0.02, 0.4, accent, 0, -0.045, 0));

  // ---- Handguard + barrel + muzzle ----
  const hgLen = 0.34;
  const hgZ = 0.22 + hgLen / 2;
  g.add(box(0.082, 0.09, hgLen, accent, 0, -0.005, hgZ));
  g.add(box(0.09, 0.03, hgLen * 0.9, body, 0, 0.045, hgZ));         // handguard top
  for (let i = 0; i < 4; i++) {                                     // cooling slots
    g.add(box(0.086, 0.028, 0.045, darkMetal, 0, -0.02, 0.3 + i * 0.075));
  }
  const barrelStart = 0.22;
  const barrelEnd = barrelStart + gun.barrel;
  g.add(cyl(0.021, 0.024, gun.barrel, darkMetal, 0, 0.015, barrelStart + gun.barrel / 2));
  g.add(cyl(0.03, 0.03, 0.05, steel, 0, 0.015, barrelEnd - 0.06));  // barrel ring
  if (gun.suppressor) {
    g.add(cyl(0.045, 0.045, 0.24, mat(gun.body, 0.5, 0.4), 0, 0.015, barrelEnd + 0.1, 18));
    g.add(cyl(0.047, 0.047, 0.03, accent, 0, 0.015, barrelEnd + 0.02, 18));
    g.add(cyl(0.047, 0.047, 0.03, accent, 0, 0.015, barrelEnd + 0.19, 18));
    g.userData.muzzleZ = barrelEnd + 0.23;
  } else {
    // muzzle brake with slots
    g.add(cyl(0.034, 0.034, 0.11, steel, 0, 0.015, barrelEnd + 0.04, 14));
    for (let i = 0; i < 3; i++) g.add(box(0.075, 0.02, 0.018, rubber, 0, 0.015, barrelEnd + 0.005 + i * 0.035));
    g.userData.muzzleZ = barrelEnd + 0.1;
  }
  if (gun.rainbow) {
    RAINBOW.forEach((c, i) => {
      g.add(cyl(0.052, 0.052, 0.035, mat(c, 0.35, 0.2), 0, -0.005, 0.27 + i * 0.055, 16));
    });
  }

  // ---- Bipod (deployed legs under the handguard) ----
  if (gun.bipod) {
    for (const side of [-1, 1]) {
      const leg = cyl(0.011, 0.013, 0.3, darkMetal, side * 0.07, -0.17, 0.46, 8);
      leg.rotation.x = Math.PI / 2 - 0.5;
      leg.rotation.z = side * 0.42;
      g.add(leg);
      g.add(box(0.05, 0.018, 0.07, rubber, side * 0.13, -0.3, 0.53));
    }
    g.add(box(0.07, 0.05, 0.07, darkMetal, 0, -0.06, 0.44));
  }

  // ---- Magazine, grip, trigger ----
  const mag1 = box(0.062, 0.17, 0.09, darkMetal, 0, -0.13, 0.1);
  mag1.rotation.x = 0.16;
  g.add(mag1);
  const mag2 = box(0.062, 0.12, 0.085, accent, 0, -0.22, 0.13);
  mag2.rotation.x = 0.34;
  g.add(mag2);
  const grip = box(0.06, 0.17, 0.075, rubber, 0, -0.13, -0.14);
  grip.rotation.x = -0.42;
  g.add(grip);
  g.add(box(0.065, 0.03, 0.09, accent, 0, -0.21, -0.18));          // grip base
  const guard = new THREE.Mesh(new THREE.TorusGeometry(0.045, 0.009, 8, 18, Math.PI), darkMetal);
  guard.position.set(0, -0.075, -0.03);
  guard.rotation.z = Math.PI;
  guard.rotation.y = Math.PI / 2;
  g.add(guard);

  // ---- Stock ----
  const stock = box(0.075, 0.11, 0.34, body, 0, -0.015, -0.38);
  stock.rotation.x = 0.07;
  g.add(stock);
  g.add(box(0.08, 0.055, 0.2, accent, 0, 0.055, -0.4));             // cheek rest
  const butt = box(0.082, 0.19, 0.045, rubber, 0, -0.045, -0.56);
  butt.rotation.x = 0.07;
  g.add(butt);
  g.add(box(0.05, 0.05, 0.16, accent, 0, -0.09, -0.42));           // stock underside
  if (gun.id === 'hawk') {
    const gem = new THREE.Mesh(
      new THREE.OctahedronGeometry(0.035),
      new THREE.MeshStandardMaterial({ color: 0xff3355, roughness: 0.15, metalness: 0.1, emissive: 0x881122 }),
    );
    gem.position.set(0.055, 0, -0.38);
    g.add(gem);
  }

  // ---- Scope: tube, bells, lens, turrets, mounts ----
  const ss = gun.scopeSize;
  const scopeY = 0.155;
  const scope = new THREE.Group();
  scope.position.set(0, scopeY, 0.02);
  scope.add(cyl(0.032 * ss, 0.032 * ss, 0.3 * ss, darkMetal, 0, 0, 0, 18));
  scope.add(cyl(0.05 * ss, 0.036 * ss, 0.09 * ss, darkMetal, 0, 0, 0.17 * ss, 18));   // objective bell
  scope.add(cyl(0.052 * ss, 0.052 * ss, 0.025 * ss, goldTrim, 0, 0, 0.215 * ss, 18)); // objective ring
  const lens = new THREE.Mesh(
    new THREE.CircleGeometry(0.042 * ss, 20),
    new THREE.MeshStandardMaterial({ color: 0x1b4d8f, roughness: 0.08, metalness: 0.4, emissive: 0x1e6fd9, emissiveIntensity: 0.85 }),
  );
  lens.position.z = 0.229 * ss;
  scope.add(lens);
  scope.add(cyl(0.04 * ss, 0.034 * ss, 0.07 * ss, darkMetal, 0, 0, -0.17 * ss, 16));  // ocular
  scope.add(cyl(0.043 * ss, 0.043 * ss, 0.03 * ss, rubber, 0, 0, -0.21 * ss, 16));    // eyecup
  const turret = new THREE.Mesh(new THREE.CylinderGeometry(0.03 * ss, 0.033 * ss, 0.045 * ss, 14), darkMetal);
  turret.position.set(0, 0.045 * ss, 0);
  turret.castShadow = true;
  scope.add(turret);
  const turretCap = new THREE.Mesh(new THREE.CylinderGeometry(0.034 * ss, 0.034 * ss, 0.016 * ss, 14), accent);
  turretCap.position.set(0, 0.072 * ss, 0);
  scope.add(turretCap);
  const sideTurret = new THREE.Mesh(new THREE.CylinderGeometry(0.026 * ss, 0.026 * ss, 0.04 * ss, 12), darkMetal);
  sideTurret.rotation.z = Math.PI / 2;
  sideTurret.position.set(0.045 * ss, 0, 0);
  scope.add(sideTurret);
  for (const mz of [-0.09, 0.1]) scope.add(box(0.045, 0.075, 0.04, darkMetal, 0, -0.055, mz * ss));
  g.add(scope);

  // laser module under the handguard for laser guns
  if (gun.laser) {
    g.add(box(0.045, 0.045, 0.09, darkMetal, 0, -0.075, 0.42));
    const diode = new THREE.Mesh(
      new THREE.CircleGeometry(0.014, 10),
      new THREE.MeshBasicMaterial({ color: 0xff3355 }),
    );
    diode.position.set(0, -0.075, 0.466);
    g.add(diode);
  }
  return g;
}
