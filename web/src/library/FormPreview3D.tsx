import { useEffect, useRef, useState } from 'react';
import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { TransformControls } from 'three/addons/controls/TransformControls.js';
import type { BbModel } from '../bbmodel/types';
import { BONE_NAME, IDENTITY_BONE } from '../protocol/packets';
import type { ActionPreset, FormNode } from '../studio/types';
import { poseEulerFromQuaternion } from '../timeline/boneRotation';
import { sampleActionPreset } from './actions';
import { buildFormObject, type BuiltForm } from './formBuilder';

interface Props {
  form: FormNode;
  customModels: ReadonlyMap<string, BbModel>;
  action: ActionPreset;
  playingAction: boolean;
  turntable: boolean;
  selectedBone?: string | null;
  gizmoMode?: 'rotate' | 'translate' | 'off';
  onPickBone?: (bone: string) => void;
  onRotateBone?: (bone: string, rx: number, ry: number, rz: number) => void;
  onTranslateBone?: (bone: string, px: number, py: number, pz: number) => void;
}

/**
 * Interactive Three.js 3D viewport for the standalone Model Library Form Editor.
 * Supports OrbitControls, turntable spin, click-to-select bones, and live Rotate/Translate gizmo posing.
 */
export function FormPreview3D({
  form,
  customModels,
  action,
  playingAction,
  turntable,
  selectedBone = null,
  gizmoMode = 'rotate',
  onPickBone,
  onRotateBone,
  onTranslateBone,
}: Props) {
  const host = useRef<HTMLDivElement>(null);
  const [error, setError] = useState<string | null>(null);
  const live = useRef({
    form,
    action,
    playingAction,
    turntable,
    selectedBone,
    gizmoMode,
    onPickBone,
    onRotateBone,
    onTranslateBone,
  });
  live.current = {
    form,
    action,
    playingAction,
    turntable,
    selectedBone,
    gizmoMode,
    onPickBone,
    onRotateBone,
    onTranslateBone,
  };

  const sceneRef = useRef<{
    scene: THREE.Scene;
    camera: THREE.PerspectiveCamera;
    controls: OrbitControls;
    gizmo: TransformControls;
    marker: THREE.AxesHelper;
    syncAttachment: () => void;
  } | null>(null);
  const builtRef = useRef<BuiltForm | null>(null);

  // Initialize renderer, scene, lights, orbit controls, and TransformControls once
  useEffect(() => {
    const el = host.current;
    if (!el) return;
    let renderer: THREE.WebGLRenderer;
    try {
      renderer = new THREE.WebGLRenderer({ antialias: true });
    } catch (e) {
      setError(`WebGL 오류: ${(e as Error).message}`);
      return;
    }
    renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
    el.appendChild(renderer.domElement);

    const scene = new THREE.Scene();
    scene.background = new THREE.Color(0x121417);
    scene.add(new THREE.AmbientLight(0xffffff, 2.3));
    const sun = new THREE.DirectionalLight(0xffffff, 1.5);
    sun.position.set(-2.5, 4, -3.5);
    scene.add(sun);
    scene.add(new THREE.GridHelper(3, 12, 0x3b404a, 0x22262e));

    const camera = new THREE.PerspectiveCamera(38, 1, 0.05, 100);
    camera.position.set(-1.8, 1.6, -2.8);
    const controls = new OrbitControls(camera, renderer.domElement);
    controls.target.set(0, 1, 0);
    controls.enableDamping = true;
    controls.autoRotateSpeed = 2.0;
    controls.update();

    const marker = new THREE.AxesHelper(6);
    (marker.material as THREE.LineBasicMaterial).depthTest = false;
    marker.renderOrder = 999;

    const gizmo = new TransformControls(camera, renderer.domElement);
    gizmo.setMode('rotate');
    gizmo.setSpace('local');
    gizmo.setSize(0.85);
    scene.add(gizmo.getHelper());

    let dragging = false;
    const dragQuat = new THREE.Quaternion();
    const dragPos = new THREE.Vector3();

    gizmo.addEventListener('dragging-changed', (e) => {
      dragging = Boolean((e as unknown as { value: boolean }).value);
      if (dragging && gizmo.object) {
        dragQuat.copy(gizmo.object.quaternion);
        dragPos.copy(gizmo.object.position);
      }
      controls.enabled = !dragging;
    });

    gizmo.addEventListener('objectChange', () => {
      const built = builtRef.current;
      if (!built || !gizmo.object) return;
      const node = built.skeleton.bones.find((b) => b.object === gizmo.object);
      if (!node) return;
      if (live.current.gizmoMode === 'translate') {
        dragPos.copy(node.object.position);
        live.current.onTranslateBone?.(
          node.name,
          node.object.position.x - node.restPosition.x,
          node.object.position.y - node.restPosition.y,
          node.object.position.z - node.restPosition.z,
        );
      } else if (live.current.gizmoMode === 'rotate') {
        dragQuat.copy(node.object.quaternion);
        const cur = live.current.form.basePose[node.name] ?? IDENTITY_BONE;
        const [rx, ry, rz] = poseEulerFromQuaternion(node.restQuaternion, node.object.quaternion, [
          cur.rx,
          cur.ry,
          cur.rz,
        ]);
        live.current.onRotateBone?.(node.name, rx, ry, rz);
      }
    });

    const syncAttachment = () => {
      marker.removeFromParent();
      const built = builtRef.current;
      const sel = live.current.selectedBone;
      const mode = live.current.gizmoMode;
      const node = built && sel ? built.skeleton.bones.find((b) => b.name === sel) : undefined;
      if (node) node.object.add(marker);
      if (node && mode !== 'off' && !live.current.playingAction && BONE_NAME.test(node.name)) {
        gizmo.setMode(mode);
        gizmo.setSpace('local');
        gizmo.attach(node.object);
      } else {
        gizmo.detach();
      }
    };

    // Click on mesh picks its bone
    const raycaster = new THREE.Raycaster();
    let press: { x: number; y: number; onGizmo: boolean } | null = null;
    const onPointerDown = (e: PointerEvent) => {
      press = e.button === 0 ? { x: e.clientX, y: e.clientY, onGizmo: dragging || Boolean(gizmo.axis) } : null;
    };
    const onPointerUp = (e: PointerEvent) => {
      const p = press;
      press = null;
      const built = builtRef.current;
      if (!p || p.onGizmo || !built || Math.hypot(e.clientX - p.x, e.clientY - p.y) > 4) return;
      const rect = renderer.domElement.getBoundingClientRect();
      raycaster.setFromCamera(
        new THREE.Vector2(
          ((e.clientX - rect.left) / rect.width) * 2 - 1,
          -((e.clientY - rect.top) / rect.height) * 2 + 1,
        ),
        camera,
      );
      const byObj = new Map(built.skeleton.bones.map((b) => [b.object as THREE.Object3D, b.name]));
      for (const hit of raycaster.intersectObject(built.object, true)) {
        for (let o: THREE.Object3D | null = hit.object; o; o = o.parent) {
          const name = byObj.get(o);
          if (name && BONE_NAME.test(name)) {
            live.current.onPickBone?.(name);
            return;
          }
        }
      }
    };
    renderer.domElement.addEventListener('pointerdown', onPointerDown);
    renderer.domElement.addEventListener('pointerup', onPointerUp);

    sceneRef.current = { scene, camera, controls, gizmo, marker, syncAttachment };

    const resize = () => {
      const { clientWidth: w, clientHeight: h } = el;
      if (w === 0 || h === 0) return;
      renderer.setSize(w, h);
      camera.aspect = w / h;
      camera.updateProjectionMatrix();
    };
    const obs = new ResizeObserver(resize);
    obs.observe(el);
    resize();

    let raf = 0;
    const t0 = performance.now();
    const tick = (now: number) => {
      raf = requestAnimationFrame(tick);
      const { form: f, action: act, playingAction: play, turntable: spin, gizmoMode: gm } = live.current;
      controls.autoRotate = spin && !dragging;
      if (builtRef.current) {
        const pose = play ? sampleActionPreset(act, (now - t0) / 1000, f.basePose) : f.basePose;
        builtRef.current.applyPose(pose);
        if (dragging && gizmo.object) {
          if (gm === 'translate') gizmo.object.position.copy(dragPos);
          else if (gm === 'rotate') gizmo.object.quaternion.copy(dragQuat);
        }
      }
      controls.update();
      renderer.render(scene, camera);
    };
    raf = requestAnimationFrame(tick);

    return () => {
      cancelAnimationFrame(raf);
      obs.disconnect();
      renderer.domElement.removeEventListener('pointerdown', onPointerDown);
      renderer.domElement.removeEventListener('pointerup', onPointerUp);
      marker.removeFromParent();
      gizmo.detach();
      gizmo.dispose();
      if (builtRef.current) {
        scene.remove(builtRef.current.object);
        builtRef.current.dispose();
        builtRef.current = null;
      }
      controls.dispose();
      renderer.dispose();
      renderer.domElement.remove();
      sceneRef.current = null;
    };
  }, []);

  // Rebuild 3D model whenever structural form properties or children change
  const structKey = JSON.stringify([
    form.modelType,
    form.modelId,
    form.textureOverride,
    form.children.map((c) => [c.id, c.modelType, c.modelId, c.textureOverride, c.attachBone, c.attachOffset, c.attachRotation, c.attachScale]),
  ]);

  useEffect(() => {
    const ctx = sceneRef.current;
    if (!ctx) return;
    ctx.marker.removeFromParent();
    ctx.gizmo.detach();
    if (builtRef.current) {
      ctx.scene.remove(builtRef.current.object);
      builtRef.current.dispose();
      builtRef.current = null;
    }
    const built = buildFormObject(live.current.form, customModels);
    builtRef.current = built;
    ctx.scene.add(built.object);
    ctx.syncAttachment();

    // Frame the model smoothly
    built.object.updateMatrixWorld(true);
    const box = new THREE.Box3().setFromObject(built.object);
    if (!box.isEmpty()) {
      const center = new THREE.Vector3();
      const size = new THREE.Vector3();
      box.getCenter(center);
      box.getSize(size);
      ctx.controls.target.copy(center);
      const radius = Math.max(0.6, size.length() * 0.55);
      const dist = radius / Math.tan((ctx.camera.fov * Math.PI) / 360);
      ctx.camera.position.set(center.x - dist * 0.65, center.y + dist * 0.35, center.z - dist * 0.95);
      ctx.controls.update();
    }
  }, [structKey, customModels]);

  // Re-attach gizmo when selection, gizmo mode, or action playback changes
  useEffect(() => {
    sceneRef.current?.syncAttachment();
  }, [selectedBone, gizmoMode, playingAction]);

  return (
    <div className="form-preview-canvas" ref={host} data-testid="form-preview-3d">
      {error && <p className="viewer-msg">{error}</p>}
    </div>
  );
}
