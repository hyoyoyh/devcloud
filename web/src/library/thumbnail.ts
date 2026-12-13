import * as THREE from 'three';
import type { BbModel } from '../bbmodel/types';
import type { FormNode } from '../studio/types';
import { buildFormObject } from './formBuilder';

const THUMB_SIZE = 192;

interface SharedRenderer {
  renderer: THREE.WebGLRenderer;
  scene: THREE.Scene;
  camera: THREE.PerspectiveCamera;
}

let shared: SharedRenderer | null = null;
const cache = new Map<string, string>();
let queue: Promise<void> = Promise.resolve();

function getShared(): SharedRenderer | null {
  if (shared) return shared;
  try {
    const renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true, preserveDrawingBuffer: true });
    renderer.setSize(THUMB_SIZE, THUMB_SIZE);
    renderer.setPixelRatio(1);
    const scene = new THREE.Scene();
    scene.add(new THREE.AmbientLight(0xffffff, 2.3));
    const key = new THREE.DirectionalLight(0xffffff, 1.5);
    key.position.set(-2.5, 4, -3.5);
    scene.add(key);
    const fill = new THREE.DirectionalLight(0x93c5fd, 0.5);
    fill.position.set(3, 1.5, 2.5);
    scene.add(fill);
    const camera = new THREE.PerspectiveCamera(34, 1, 0.05, 100);
    shared = { renderer, scene, camera };
    return shared;
  } catch {
    return null;
  }
}

/** Deterministic cache key for a FormNode's visual appearance. */
export function thumbnailCacheKey(node: FormNode): string {
  return JSON.stringify([
    node.modelType,
    node.modelId,
    node.textureOverride ? node.textureOverride.slice(0, 64) + node.textureOverride.length : null,
    node.basePose,
    node.children.map((c) => [c.modelType, c.modelId, c.attachBone, c.attachOffset, c.attachRotation, c.attachScale]),
  ]);
}

/**
 * Renders a 3D thumbnail of `node` on the single shared offscreen WebGLRenderer and returns a PNG data URL.
 * Serialized through a micro-queue so concurrent cards never fight over the single offscreen scene.
 */
export function renderFormThumbnail(node: FormNode, customModels: ReadonlyMap<string, BbModel>): Promise<string | null> {
  const key = thumbnailCacheKey(node);
  const hit = cache.get(key);
  if (hit) return Promise.resolve(hit);

  const task = new Promise<string | null>((resolve) => {
    queue = queue.then(
      () =>
        new Promise<void>((done) => {
          const ctx = getShared();
          if (!ctx) {
            resolve(null);
            done();
            return;
          }
          let finished = false;
          let built: ReturnType<typeof buildFormObject> | null = null;
          let timer: ReturnType<typeof setTimeout> | undefined;

          const capture = () => {
            if (finished || !built) return;
            finished = true;
            if (timer) clearTimeout(timer);
            try {
              ctx.scene.add(built.object);
              built.object.updateMatrixWorld(true);
              const box = new THREE.Box3().setFromObject(built.object);
              const center = new THREE.Vector3(0, 1, 0);
              const size = new THREE.Vector3(1, 2, 1);
              if (!box.isEmpty()) {
                box.getCenter(center);
                box.getSize(size);
              }
              const radius = Math.max(0.5, size.length() * 0.55);
              const dist = radius / Math.tan((ctx.camera.fov * Math.PI) / 360);
              ctx.camera.position.set(center.x - dist * 0.62, center.y + dist * 0.34, center.z - dist * 0.92);
              ctx.camera.lookAt(center);
              ctx.renderer.render(ctx.scene, ctx.camera);
              const url = ctx.renderer.domElement.toDataURL('image/png');
              cache.set(key, url);
              resolve(url);
            } catch {
              resolve(null);
            } finally {
              ctx.scene.remove(built.object);
              built.dispose();
              done();
            }
          };

          try {
            // Give SVG/Base64 textures a brief moment to finish Image decode before rendering.
            built = buildFormObject(node, customModels, () => {
              if (!finished) setTimeout(capture, 16);
            });
            timer = setTimeout(capture, 120);
          } catch {
            resolve(null);
            done();
          }
        }),
    );
  });
  return task;
}
