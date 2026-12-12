// Loads the embedded Kenney GLB models (CC0, kenney.nl).
// Models ship as base64 text (so they can live in the GitHub repo) and are
// decoded to ArrayBuffers here, then parsed with GLTFLoader.
// Each pack is a dynamic import so the bundle splits into parallel chunks.
import * as THREE from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import * as SkeletonUtils from 'three/examples/jsm/utils/SkeletonUtils.js';

export interface ModelLib {
  scene: THREE.Group;
  animations: THREE.AnimationClip[];
}

interface Pack {
  models: Record<string, string>;
  colormap: string;
}

async function loadPacks(): Promise<Pack[]> {
  const [ca, cb, cc, bl, cia, cib, sua, sub, ra, rb, cars] = await Promise.all([
    import('./assets-characters-a'),
    import('./assets-characters-b'),
    import('./assets-characters-c'),
    import('./assets-blasters'),
    import('./assets-city-a'),
    import('./assets-city-b'),
    import('./assets-suburban-a'),
    import('./assets-suburban-b'),
    import('./assets-roads-a'),
    import('./assets-roads-b'),
    import('./assets-cars'),
  ]);
  return [
    { models: { ...ca.models_characters_a, ...cb.models_characters_b, ...cc.models_characters_c }, colormap: ca.colormap_characters },
    { models: bl.models_blasters, colormap: bl.colormap_blasters },
    { models: { ...cia.models_city_a, ...cib.models_city_b }, colormap: cia.colormap_city },
    { models: { ...sua.models_suburban_a, ...sub.models_suburban_b }, colormap: sua.colormap_suburban },
    { models: { ...ra.models_roads_a, ...rb.models_roads_b }, colormap: ra.colormap_roads },
    { models: cars.models_cars, colormap: cars.colormap_cars },
  ];
}

const lib = new Map<string, ModelLib>();

function b64ToBuffer(b64: string): ArrayBuffer {
  const bin = atob(b64);
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
  return bytes.buffer;
}

async function loadOne(pack: Pack, name: string): Promise<void> {
  const manager = new THREE.LoadingManager();
  // Kenney GLBs reference an external Textures/colormap.png — serve the
  // embedded copy instead.
  manager.setURLModifier((url) => (url.includes('colormap') ? pack.colormap : url));
  const loader = new GLTFLoader(manager);
  const gltf = await loader.parseAsync(b64ToBuffer(pack.models[name]), '');
  gltf.scene.traverse((o: any) => {
    if (o.isMesh) {
      o.castShadow = true;
      o.receiveShadow = true;
      if (o.material) {
        o.material = o.material.clone();
        if (o.material.map) o.material.map.colorSpace = THREE.SRGBColorSpace;
      }
    }
  });
  lib.set(name, { scene: gltf.scene as THREE.Group, animations: gltf.animations });
}

export async function loadAllModels(): Promise<void> {
  const packs = await loadPacks();
  const jobs: Promise<void>[] = [];
  for (const pack of packs) {
    for (const name of Object.keys(pack.models)) jobs.push(loadOne(pack, name));
  }
  await Promise.all(jobs);
}

/** Fresh clone of a model (skeleton-safe for characters). */
export function cloneModel(name: string): { group: THREE.Group; animations: THREE.AnimationClip[] } {
  const entry = lib.get(name);
  if (!entry) throw new Error('model not loaded: ' + name);
  const group = SkeletonUtils.clone(entry.scene) as THREE.Group;
  return { group, animations: entry.animations };
}

const bboxCache = new Map<string, THREE.Box3>();
export function modelBBox(name: string): THREE.Box3 {
  let b = bboxCache.get(name);
  if (!b) {
    const entry = lib.get(name)!;
    b = new THREE.Box3().setFromObject(entry.scene);
    bboxCache.set(name, b);
  }
  return b;
}

/**
 * Clone a model scaled so its height equals targetH (or footprint width
 * targetW when given), sitting on y=0, centered on x/z.
 */
export function placeModel(name: string, targetH: number, targetW = 0): THREE.Group {
  const { group } = cloneModel(name);
  const bb = modelBBox(name);
  const size = new THREE.Vector3();
  bb.getSize(size);
  const s = targetW > 0 ? targetW / Math.max(size.x, size.z) : targetH / size.y;
  const inner = new THREE.Group();
  inner.add(group);
  group.position.set(-(bb.min.x + bb.max.x) / 2, -bb.min.y, -(bb.min.z + bb.max.z) / 2);
  const outer = new THREE.Group();
  outer.add(inner);
  inner.scale.setScalar(s);
  outer.userData.size = new THREE.Vector3(size.x * s, size.y * s, size.z * s);
  return outer;
}
