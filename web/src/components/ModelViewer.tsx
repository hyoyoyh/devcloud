import { useEffect, useRef, useState, type RefObject } from 'react';
import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { TransformControls } from 'three/addons/controls/TransformControls.js';
import {
  convertHumanoidPoseMap,
  isHumanoidFallbackModel,
  PLAYER_MODEL_SCALE,
} from '../bbmodel/humanoidModel';
import { buildSkeleton, disposeMaterials, loadMaterials, PIXEL, type BoneNode, type Skeleton } from '../bbmodel/skeleton';
import type { BbModel } from '../bbmodel/types';
import type { PoseMap } from '../hooks/usePoseLoop';
import { BONE_NAME, IDENTITY_BONE } from '../protocol/packets';
import { solveChain } from '../ik/solveChain';
import { poseEulerFromQuaternion } from '../timeline/boneRotation';
import { CameraOverlay } from './cameraOverlay';
import type { CameraOverlayState } from './cameraOverlay';

interface Props {
  model: BbModel | null;
  /** Camera path, keys and the virtual camera at the playhead; read every animation frame like `pose`. */
  camera?: RefObject<CameraOverlayState>;
  /** Latest pose, read every animation frame so slider moves show up without waiting for React. */
  pose: RefObject<PoseMap>;
  selectedBone: string | null;
  /** Gizmo on the selected bone; off while a generator (playback, sine test) drives the pose. */
  gizmoEnabled: boolean;
  /** TransformControls mode when IK is off. */
  gizmoMode?: 'rotate' | 'translate';
  /**
   * Active IK chain [root-most rotated bone, …, effector]; null when IK is off. The effector's pivot follows a
   * translate gizmo, and the solved rotations are reported through onIkSolve (the rotation gizmo is off then).
   */
  ikChain: string[] | null;
  onIkSolve: (rotations: Record<string, [number, number, number]>) => void;
  /** A bone was clicked in the viewport. */
  onPick: (bone: string) => void;
  /** The gizmo rotated a bone: new pose rotation in degrees. Called on every pointer move of the drag. */
  onRotate: (bone: string, rx: number, ry: number, rz: number) => void;
  /** The gizmo translated a bone: new pose offset in model pixels. */
  onTranslate?: (bone: string, px: number, py: number, pz: number) => void;
  /** Right-click raycasted world coordinate on ground plane (y=0) for "Add a model here". */
  onContextMenuWorldPos?: (clientX: number, clientY: number, worldPos: [number, number, number]) => void;
}

interface Api {
  setModel(model: BbModel | null): void;
  setSelected(bone: string | null): void;
  setGizmoEnabled(on: boolean): void;
  setGizmoMode(mode: 'rotate' | 'translate'): void;
  setIkChain(names: string[] | null): void;
}

/**
 * Three.js viewport. Scene units are blocks, Y up; the model's front (north, -Z) faces the default camera.
 * The pose is applied with the same matrices as the mod's renderer (see bbmodel/skeleton.ts).
 */
export function ModelViewer({
  model,
  camera: cameraState,
  pose,
  selectedBone,
  gizmoEnabled,
  gizmoMode = 'rotate',
  ikChain,
  onIkSolve,
  onPick,
  onRotate,
  onTranslate,
  onContextMenuWorldPos,
}: Props) {
  const host = useRef<HTMLDivElement>(null);
  const api = useRef<Api | null>(null);
  const [failure, setFailure] = useState<string | null>(null);
  // Read by the long-lived Three.js listeners below; keeps the scene from being rebuilt when handlers change.
  const callbacks = useRef({ onPick, onRotate, onTranslate, onIkSolve, onContextMenuWorldPos });
  callbacks.current = { onPick, onRotate, onTranslate, onIkSolve, onContextMenuWorldPos };

  useEffect(() => {
    const el = host.current;
    if (!el) return;
    let renderer: THREE.WebGLRenderer;
    try {
      renderer = new THREE.WebGLRenderer({ antialias: true });
    } catch (e) {
      setFailure(`WebGL을 사용할 수 없습니다: ${(e as Error).message}`);
      return;
    }
    renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
    el.appendChild(renderer.domElement);

    const scene = new THREE.Scene();
    scene.background = new THREE.Color(0x0c0e11);
    scene.add(new THREE.AmbientLight(0xffffff, 2.4));
    const sun = new THREE.DirectionalLight(0xffffff, 1.4);
    sun.position.set(-2, 4, -3);
    scene.add(sun);
    scene.add(new THREE.GridHelper(4, 16, 0x3b404a, 0x22262e));
    const axes = new THREE.AxesHelper(0.6); // X red (east), Y green (up), Z blue (south)
    axes.position.set(-2, 0, -2);
    scene.add(axes);

    const camera = new THREE.PerspectiveCamera(40, 1, 0.05, 400);
    camera.position.set(-2.2, 1.9, -3.6);
    const controls = new OrbitControls(camera, renderer.domElement);
    controls.target.set(0, 1, 0);
    controls.enableDamping = true;
    controls.update();

    const cameraOverlay = new CameraOverlay();
    scene.add(cameraOverlay.group);

    const marker = new THREE.AxesHelper(8); // pivot of the selected bone, in model pixels
    (marker.material as THREE.LineBasicMaterial).depthTest = false;
    marker.renderOrder = 999;

    // Rotation gizmo. Dragging it rotates the bone's Three.js object; objectChange converts that back to pose angles.
    const gizmo = new TransformControls(camera, renderer.domElement);
    gizmo.setMode('rotate');
    gizmo.setSpace('local');
    gizmo.setSize(0.9);
    const gizmoHelper = gizmo.getHelper();
    scene.add(gizmoHelper);
    let dragging = false;
    let currentGizmoMode: 'rotate' | 'translate' = 'rotate';
    const dragQuaternion = new THREE.Quaternion(); // pose is applied from React state, which lags a pointer move
    const dragPosition = new THREE.Vector3();
    // IK target: an invisible object that follows the effector's pivot until the user drags it.
    const ikTarget = new THREE.Object3D();
    scene.add(ikTarget);
    const ikGizmo = new TransformControls(camera, renderer.domElement);
    ikGizmo.setMode('translate');
    ikGizmo.setSpace('world');
    ikGizmo.setSize(0.8);
    const ikHelper = ikGizmo.getHelper();
    scene.add(ikHelper);
    // Pole target: a small sphere that hints which way the middle joints (elbow / knee) bend. It stays where the user
    // puts it (world space), with its own translate gizmo and a line to the middle joint.
    const POLE_COLOR = 0xff9f1a;
    const poleMesh = new THREE.Mesh(
      new THREE.SphereGeometry(0.03, 16, 12),
      new THREE.MeshBasicMaterial({ color: POLE_COLOR, depthTest: false }),
    );
    poleMesh.renderOrder = 998;
    poleMesh.visible = false;
    scene.add(poleMesh);
    const poleLine = new THREE.Line(
      new THREE.BufferGeometry().setFromPoints([new THREE.Vector3(), new THREE.Vector3()]),
      new THREE.LineBasicMaterial({ color: POLE_COLOR, depthTest: false, transparent: true, opacity: 0.7 }),
    );
    poleLine.renderOrder = 997;
    poleLine.visible = false;
    poleLine.frustumCulled = false;
    scene.add(poleLine);
    const poleGizmo = new TransformControls(camera, renderer.domElement);
    poleGizmo.setMode('translate');
    poleGizmo.setSpace('world');
    poleGizmo.setSize(0.5);
    const poleHelper = poleGizmo.getHelper();
    scene.add(poleHelper);

    let ikDragging = false;
    let poleDragging = false;
    let chainNodes: BoneNode[] = [];
    const hasPole = () => chainNodes.length >= 3; // a pole needs at least one middle joint
    const middleNode = () => chainNodes[Math.floor(chainNodes.length / 2)];
    const ikQuaternions = new Map<THREE.Object3D, THREE.Quaternion>(); // solved this drag, re-applied after applyPose
    const syncOrbit = () => {
      controls.enabled = !dragging && !ikDragging && !poleDragging;
    };
    gizmo.addEventListener('dragging-changed', (e) => {
      dragging = Boolean((e as unknown as { value: boolean }).value);
      if (dragging && gizmo.object) {
        dragQuaternion.copy(gizmo.object.quaternion);
        dragPosition.copy(gizmo.object.position);
      }
      syncOrbit();
    });
    const solve = () => {
      const result = solveChain(
        chainNodes,
        ikTarget.position,
        (name) => {
          const cur = pose.current?.[name] ?? IDENTITY_BONE;
          return [cur.rx, cur.ry, cur.rz];
        },
        hasPole() ? poleMesh.position : undefined,
      );
      if (!result) return;
      for (const node of chainNodes) if (result.rotations[node.name]) ikQuaternions.set(node.object, node.object.quaternion.clone());
      callbacks.current.onIkSolve(result.rotations);
    };
    ikGizmo.addEventListener('dragging-changed', (e) => {
      ikDragging = Boolean((e as unknown as { value: boolean }).value);
      if (!ikDragging && !poleDragging) ikQuaternions.clear();
      syncOrbit();
    });
    poleGizmo.addEventListener('dragging-changed', (e) => {
      poleDragging = Boolean((e as unknown as { value: boolean }).value);
      if (!ikDragging && !poleDragging) ikQuaternions.clear();
      syncOrbit();
    });
    ikGizmo.addEventListener('objectChange', solve);
    poleGizmo.addEventListener('objectChange', solve); // dragging the pole re-solves with the same target

    /** Default pole: out from the middle joint in the direction it is bent now (or towards the front, -Z, when straight). */
    const placePole = () => {
      const pts = chainNodes.map((n) => n.object.getWorldPosition(new THREE.Vector3()));
      const mid = pts[Math.floor(pts.length / 2)];
      const axis = pts[pts.length - 1].clone().sub(pts[0]).normalize();
      const away = (v: THREE.Vector3) => v.sub(axis.clone().multiplyScalar(v.dot(axis)));
      let dir = away(mid.clone().sub(pts[0]));
      if (dir.length() < 0.01) dir = away(new THREE.Vector3(0, 0, -1));
      if (dir.length() < 0.01) dir = away(new THREE.Vector3(1, 0, 0));
      poleMesh.position.copy(mid).addScaledVector(dir.normalize(), 0.4);
    };

    let skeleton: Skeleton | null = null;
    let isHumanoidModel = false;
    let materials: THREE.Material[] = [];
    let selected: string | null = null;
    let gizmoOn = true;

    const selectedNode = () => skeleton?.bones.find((b) => b.name === selected);
    const attachMarker = () => {
      marker.removeFromParent();
      const node = selectedNode();
      node?.object.add(marker);
      if (node && gizmoOn && chainNodes.length < 2 && BONE_NAME.test(node.name)) gizmo.attach(node.object);
      else gizmo.detach();
    };
    gizmo.addEventListener('objectChange', () => {
      const node = skeleton?.bones.find((b) => b.object === gizmo.object);
      if (!node) return;
      if (currentGizmoMode === 'translate') {
        dragPosition.copy(node.object.position);
        const sx = node.object.position.x - node.restPosition.x;
        const sy = node.object.position.y - node.restPosition.y;
        const sz = node.object.position.z - node.restPosition.z;
        callbacks.current.onTranslate?.(node.name, isHumanoidModel ? -sx : sx, sy, sz);
      } else {
        dragQuaternion.copy(node.object.quaternion);
        const cur = pose.current?.[node.name] ?? IDENTITY_BONE;
        const refEuler: [number, number, number] = isHumanoidModel
          ? [-cur.rx, -cur.ry, cur.rz]
          : [cur.rx, cur.ry, cur.rz];
        const [rx, ry, rz] = poseEulerFromQuaternion(node.restQuaternion, node.object.quaternion, refEuler);
        callbacks.current.onRotate(node.name, isHumanoidModel ? -rx : rx, isHumanoidModel ? -ry : ry, rz);
      }
    });

    // Click (not drag) on a mesh selects its bone. Presses that grab the gizmo or orbit the camera are ignored.
    const raycaster = new THREE.Raycaster();
    let press: { x: number; y: number; onGizmo: boolean } | null = null;
    const onPointerDown = (e: PointerEvent) => {
      press = e.button === 0 ? { x: e.clientX, y: e.clientY, onGizmo: gizmo.dragging || ikGizmo.dragging || poleGizmo.dragging } : null;
    };
    const onPointerUp = (e: PointerEvent) => {
      const p = press;
      press = null;
      if (!p || p.onGizmo || !skeleton || Math.hypot(e.clientX - p.x, e.clientY - p.y) > 4) return;
      const rect = renderer.domElement.getBoundingClientRect();
      raycaster.setFromCamera(
        new THREE.Vector2(((e.clientX - rect.left) / rect.width) * 2 - 1, -((e.clientY - rect.top) / rect.height) * 2 + 1),
        camera,
      );
      const byObject = new Map(skeleton.bones.map((b) => [b.object as THREE.Object3D, b.name]));
      for (const hit of raycaster.intersectObject(skeleton.object, true)) {
        const mat = (hit.object as THREE.Mesh).material;
        const m = Array.isArray(mat) ? mat[hit.face?.materialIndex ?? 0] : mat;
        if (m && !m.visible) continue; // faces whose texture failed to load are not drawn
        for (let o: THREE.Object3D | null = hit.object; o; o = o.parent) {
          const name = byObject.get(o);
          if (name !== undefined) {
            if (BONE_NAME.test(name)) callbacks.current.onPick(name);
            return;
          }
        }
        return; // cube outside every named bone
      }
    };
    renderer.domElement.addEventListener('pointerdown', onPointerDown);
    renderer.domElement.addEventListener('pointerup', onPointerUp);
    const clearModel = () => {
      marker.removeFromParent();
      gizmo.detach();
      ikGizmo.detach();
      poleGizmo.detach();
      poleMesh.visible = poleLine.visible = false;
      chainNodes = [];
      if (skeleton) {
        scene.remove(skeleton.object);
        skeleton.dispose();
        disposeMaterials(materials);
      }
      skeleton = null;
      materials = [];
    };
    api.current = {
      setModel(next) {
        clearModel();
        isHumanoidModel = isHumanoidFallbackModel(next);
        if (!next) return;
        materials = loadMaterials(next);
        skeleton = buildSkeleton(next, materials);
        if (isHumanoidModel) skeleton.object.scale.setScalar(PIXEL * PLAYER_MODEL_SCALE);
        scene.add(skeleton.object);
        attachMarker();
      },
      setSelected(bone) {
        selected = bone;
        attachMarker();
      },
      setGizmoEnabled(on) {
        gizmoOn = on;
        attachMarker();
      },
      setGizmoMode(mode) {
        currentGizmoMode = mode;
        gizmo.setMode(mode);
        gizmo.setSpace('local');
      },
      setIkChain(names) {
        const nodes = (names ?? []).map((n) => skeleton?.bones.find((b) => b.name === n));
        chainNodes = nodes.length >= 2 && nodes.every(Boolean) ? (nodes as BoneNode[]) : [];
        if (chainNodes.length >= 2) {
          skeleton?.object.updateMatrixWorld(true);
          chainNodes[chainNodes.length - 1].object.getWorldPosition(ikTarget.position);
          ikGizmo.attach(ikTarget);
        } else {
          ikGizmo.detach();
        }
        if (hasPole()) {
          placePole();
          poleMesh.visible = poleLine.visible = true;
          poleGizmo.attach(poleMesh);
        } else {
          poleGizmo.detach();
          poleMesh.visible = poleLine.visible = false;
        }
        attachMarker(); // the rotation gizmo and the IK gizmo are mutually exclusive
      },
    };

    // Dev-only hook for the Playwright E2E (stripped from production builds): where the selected pivot is on screen,
    // and which gizmo axis the pointer hovers, so a test can find and drag a ring without knowing its pixels.
    if (import.meta.env.DEV) {
      (window as unknown as { __mcsbViewer?: unknown }).__mcsbViewer = {
        pivotScreen(): { x: number; y: number } | null {
          const node = selectedNode();
          if (!node) return null;
          const v = node.object.getWorldPosition(new THREE.Vector3()).project(camera);
          const r = renderer.domElement.getBoundingClientRect();
          return { x: r.left + ((v.x + 1) / 2) * r.width, y: r.top + ((1 - v.y) / 2) * r.height };
        },
        gizmoAxis: () => gizmo.axis,
        ikAxis: () => ikGizmo.axis,
        ikScreen(): { x: number; y: number } {
          const v = ikTarget.position.clone().project(camera);
          const r = renderer.domElement.getBoundingClientRect();
          return { x: r.left + ((v.x + 1) / 2) * r.width, y: r.top + ((1 - v.y) / 2) * r.height };
        },
        poleAxis: () => poleGizmo.axis,
        poleScreen(): { x: number; y: number } | null {
          if (!hasPole()) return null;
          const v = poleMesh.position.clone().project(camera);
          const r = renderer.domElement.getBoundingClientRect();
          return { x: r.left + ((v.x + 1) / 2) * r.width, y: r.top + ((1 - v.y) / 2) * r.height };
        },
        /** World positions: chain pivots (root … effector), the pole, and the IK target. */
        chainInfo: () => ({
          pivots: chainNodes.map((n) => n.object.getWorldPosition(new THREE.Vector3()).toArray()),
          pole: hasPole() ? poleMesh.position.toArray() : null,
          target: ikTarget.position.toArray(),
        }),
        ikError: () =>
          chainNodes.length >= 2 ? chainNodes.at(-1)!.object.getWorldPosition(new THREE.Vector3()).distanceTo(ikTarget.position) : null,
        tipWorld: () => chainNodes.at(-1)?.object.getWorldPosition(new THREE.Vector3()).toArray(),
        cameraOverlay: () => cameraOverlay.debugInfo(),
      };
    }

    const resize = () => {
      const { clientWidth: w, clientHeight: h } = el;
      if (w === 0 || h === 0) return;
      renderer.setSize(w, h);
      camera.aspect = w / h;
      camera.updateProjectionMatrix();
    };
    const observer = new ResizeObserver(resize);
    observer.observe(el);
    resize();

    let frame = 0;
    const tick = () => {
      frame = requestAnimationFrame(tick);
      if (skeleton) {
        const currentPose = pose.current ?? {};
        skeleton.applyPose(isHumanoidModel ? convertHumanoidPoseMap(currentPose) : currentPose);
      }
      if (dragging && gizmo.object) {
        if (currentGizmoMode === 'translate') gizmo.object.position.copy(dragPosition);
        else gizmo.object.quaternion.copy(dragQuaternion);
      }
      if (ikDragging || poleDragging) for (const [object, q] of ikQuaternions) object.quaternion.copy(q);
      else if (chainNodes.length >= 2) {
        skeleton?.object.updateMatrixWorld(true);
        chainNodes[chainNodes.length - 1].object.getWorldPosition(ikTarget.position); // the target rides on the wrist
      }
      if (cameraState?.current) cameraOverlay.update(cameraState.current);
      if (hasPole()) {
        const positions = poleLine.geometry.getAttribute('position') as THREE.BufferAttribute;
        positions.setXYZ(1, poleMesh.position.x, poleMesh.position.y, poleMesh.position.z);
        const m = middleNode().object.getWorldPosition(new THREE.Vector3());
        positions.setXYZ(0, m.x, m.y, m.z);
        positions.needsUpdate = true;
      }
      controls.update();
      renderer.render(scene, camera);
    };
    frame = requestAnimationFrame(tick);

    const groundPlane = new THREE.Plane(new THREE.Vector3(0, 1, 0), 0);
    const ctxRaycaster = new THREE.Raycaster();
    const onContextMenu = (e: MouseEvent) => {
      if (!callbacks.current.onContextMenuWorldPos) return;
      e.preventDefault();
      e.stopPropagation();
      const rect = renderer.domElement.getBoundingClientRect();
      const ndc = new THREE.Vector2(
        ((e.clientX - rect.left) / Math.max(1, rect.width)) * 2 - 1,
        -((e.clientY - rect.top) / Math.max(1, rect.height)) * 2 + 1,
      );
      ctxRaycaster.setFromCamera(ndc, camera);
      const hit = new THREE.Vector3();
      const ok = ctxRaycaster.ray.intersectPlane(groundPlane, hit);
      const pos: [number, number, number] = ok
        ? [Number(hit.x.toFixed(2)), 0, Number(hit.z.toFixed(2))]
        : [0, 0, 0];
      callbacks.current.onContextMenuWorldPos(e.clientX, e.clientY, pos);
    };
    renderer.domElement.addEventListener('contextmenu', onContextMenu);

    return () => {
      cancelAnimationFrame(frame);
      observer.disconnect();
      clearModel();
      renderer.domElement.removeEventListener('pointerdown', onPointerDown);
      renderer.domElement.removeEventListener('pointerup', onPointerUp);
      renderer.domElement.removeEventListener('contextmenu', onContextMenu);
      scene.remove(gizmoHelper, ikHelper, ikTarget, poleHelper, poleMesh, poleLine, cameraOverlay.group);
      cameraOverlay.dispose();
      poleMesh.geometry.dispose();
      (poleMesh.material as THREE.Material).dispose();
      poleLine.geometry.dispose();
      (poleLine.material as THREE.Material).dispose();
      gizmo.dispose();
      ikGizmo.dispose();
      poleGizmo.dispose();
      controls.dispose();
      renderer.dispose();
      renderer.domElement.remove();
      api.current = null;
      if (import.meta.env.DEV) delete (window as unknown as { __mcsbViewer?: unknown }).__mcsbViewer;
    };
  }, [pose, cameraState]);

  useEffect(() => api.current?.setModel(model), [model]);
  useEffect(() => api.current?.setSelected(selectedBone), [selectedBone, model]);
  const ikKey = ikChain?.join('>') ?? '';
  useEffect(() => api.current?.setGizmoEnabled(gizmoEnabled), [gizmoEnabled, model]);
  useEffect(() => api.current?.setGizmoMode(gizmoMode), [gizmoMode, model]);
  useEffect(() => api.current?.setIkChain(ikKey ? ikKey.split('>') : null), [ikKey, model]);

  return (
    <div className="viewer" ref={host} data-testid="viewer">
      {failure && <p className="viewer-msg">{failure}</p>}
      {!failure && !model && <p className="viewer-msg">.bbmodel / .mcstudio 드롭</p>}
    </div>
  );
}
