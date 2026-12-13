import { useEffect, useRef, useState, type RefObject } from 'react';
import * as THREE from 'three';
import { TransformControls } from 'three/addons/controls/TransformControls.js';
import {
  convertHumanoidPoseMap,
  HUMANOID_BB_MODEL,
  PLAYER_MODEL_SCALE,
} from '../bbmodel/humanoidModel';
import { buildSkeleton, PIXEL, type BoneNode, type Skeleton } from '../bbmodel/skeleton';
import type { BbModel } from '../bbmodel/types';
import type { PoseMap } from '../hooks/usePoseLoop';
import { solveChain } from '../ik/solveChain';
import type { BridgeClient } from '../net/BridgeClient';
import { BONE_NAME, IDENTITY_BONE, type Anchor, type CameraPose, type Target } from '../protocol/packets';
import { poseEulerFromQuaternion } from '../timeline/boneRotation';
import { sceneCameraEuler, worldToScene } from '../timeline/camera';

interface Props {
  client: BridgeClient;
  connected: boolean;
  /** Custom .bbmodel if loaded; falls back to standard Minecraft humanoid rig so `player` models are pickable too. */
  model: BbModel | null;
  /** Latest pose read every frame so live bone manipulation stays at 60fps. */
  pose: RefObject<PoseMap>;
  /** Current in-game Minecraft camera pose driving the background video frame. */
  cameraPose: CameraPose;
  /** Entity anchor (world position + bodyYaw) reported by the mod. */
  anchor: Anchor | null;
  /** Protocol target of the active actor so the in-game PoseStack gizmo draws on the right entity. */
  target?: Target;
  selectedBone: string | null;
  gizmoEnabled: boolean;
  gizmoMode: 'rotate' | 'translate';
  ikOn: boolean;
  ikAvailable: boolean;
  ikChain: string[] | null;
  onGizmoModeChange: (mode: 'rotate' | 'translate') => void;
  onIkToggle: (on: boolean) => void;
  onPick: (bone: string) => void;
  onRotate: (bone: string, rx: number, ry: number, rz: number) => void;
  onTranslate: (bone: string, px: number, py: number, pz: number) => void;
  onResetSelectedBone: (bone: string) => void;
  onIkSolve: (rotations: Record<string, [number, number, number]>) => void;
  onIsolateModel?: () => void;
  /** Notifies InGameCameraViewport when a gizmo drag starts/ends so camera orbit does not fight the gizmo. */
  onGizmoDraggingChange: (dragging: boolean) => void;
}

interface OverlayApi {
  setModel(model: BbModel, isHumanoid: boolean): void;
  setSelected(bone: string | null): void;
  setGizmoEnabled(on: boolean): void;
  setGizmoMode(mode: 'rotate' | 'translate'): void;
  setShowAllBones(show: boolean): void;
  setIkChain(names: string[] | null): void;
}

/**
 * Transparent 3D AR overlay placed 1:1 over the 16:9 in-game Minecraft camera frame.
 * Synchronizes a Three.js PerspectiveCamera with the Minecraft camera pose + entity anchor so the user can
 * hover/click joints directly on the shaded Minecraft character and drag rotation/translation/IK gizmos in place.
 */
export function InGameArOverlay({
  client,
  connected,
  model,
  pose,
  cameraPose,
  anchor,
  target,
  selectedBone,
  gizmoEnabled,
  gizmoMode,
  ikOn,
  ikAvailable,
  ikChain,
  onGizmoModeChange,
  onIkToggle,
  onPick,
  onRotate,
  onTranslate,
  onResetSelectedBone,
  onIkSolve,
  onIsolateModel,
  onGizmoDraggingChange,
}: Props) {
  const hostRef = useRef<HTMLDivElement>(null);
  const apiRef = useRef<OverlayApi | null>(null);
  const [showAllBones, setShowAllBones] = useState(true);
  const [hoveredBone, setHoveredBone] = useState<string | null>(null);
  const [activeAxis, setActiveAxis] = useState<string>('');

  const cameraPoseRef = useRef(cameraPose);
  cameraPoseRef.current = cameraPose;
  const anchorRef = useRef(anchor);
  anchorRef.current = anchor;
  const callbacksRef = useRef({ onPick, onRotate, onTranslate, onIkSolve, onGizmoDraggingChange });
  callbacksRef.current = { onPick, onRotate, onTranslate, onIkSolve, onGizmoDraggingChange };

  useEffect(() => {
    const el = hostRef.current;
    if (!el) return;

    let renderer: THREE.WebGLRenderer;
    try {
      renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true, premultipliedAlpha: true });
    } catch {
      return;
    }
    renderer.setClearColor(0x000000, 0);
    renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
    renderer.domElement.className = 'igvp-ar-canvas';
    el.appendChild(renderer.domElement);

    const scene = new THREE.Scene();
    const camera = new THREE.PerspectiveCamera(70, 16 / 9, 0.05, 500);
    camera.rotation.order = 'YXZ';

    // Pivot marker for selected bone
    const marker = new THREE.AxesHelper(6);
    (marker.material as THREE.LineBasicMaterial).depthTest = false;
    marker.renderOrder = 999;

    // Rotation / Translation gizmo
    const gizmo = new TransformControls(camera, renderer.domElement);
    gizmo.setMode('rotate');
    gizmo.setSpace('local');
    gizmo.setSize(0.85);
    scene.add(gizmo.getHelper());

    // IK target + Pole gizmos
    const ikTarget = new THREE.Object3D();
    scene.add(ikTarget);
    const ikGizmo = new TransformControls(camera, renderer.domElement);
    ikGizmo.setMode('translate');
    ikGizmo.setSpace('world');
    ikGizmo.setSize(0.8);
    scene.add(ikGizmo.getHelper());

    const POLE_COLOR = 0xff9f1a;
    const poleMesh = new THREE.Mesh(
      new THREE.SphereGeometry(0.035, 16, 12),
      new THREE.MeshBasicMaterial({ color: POLE_COLOR, depthTest: false }),
    );
    poleMesh.renderOrder = 998;
    poleMesh.visible = false;
    scene.add(poleMesh);

    const poleLine = new THREE.Line(
      new THREE.BufferGeometry().setFromPoints([new THREE.Vector3(), new THREE.Vector3()]),
      new THREE.LineBasicMaterial({ color: POLE_COLOR, depthTest: false, transparent: true, opacity: 0.75 }),
    );
    poleLine.renderOrder = 997;
    poleLine.visible = false;
    poleLine.frustumCulled = false;
    scene.add(poleLine);

    const poleGizmo = new TransformControls(camera, renderer.domElement);
    poleGizmo.setMode('translate');
    poleGizmo.setSpace('world');
    poleGizmo.setSize(0.5);
    scene.add(poleGizmo.getHelper());

    // Transparent hit material (completely invisible so MC shaders shine through) + subtle wireframe/joint guides
    const hitMaterial = new THREE.MeshBasicMaterial({
      color: 0x38bdf8,
      transparent: true,
      opacity: 0,
      depthWrite: false,
      side: THREE.DoubleSide,
    });
    const idleLineMat = new THREE.LineBasicMaterial({
      color: 0x38bdf8,
      transparent: true,
      opacity: 0.24,
      depthTest: false,
    });
    const hoverLineMat = new THREE.LineBasicMaterial({
      color: 0x38bdf8,
      transparent: true,
      opacity: 0.85,
      depthTest: false,
    });
    const selectedLineMat = new THREE.LineBasicMaterial({
      color: 0xfacc15,
      transparent: true,
      opacity: 0.95,
      depthTest: false,
    });

    const jointDotGeo = new THREE.SphereGeometry(0.55, 10, 8); // ~3.4cm radius in model pixels
    const jointIdleMat = new THREE.MeshBasicMaterial({
      color: 0x38bdf8,
      transparent: true,
      opacity: 0.65,
      depthTest: false,
    });
    const jointHoverMat = new THREE.MeshBasicMaterial({
      color: 0x7dd3fc,
      transparent: true,
      opacity: 0.95,
      depthTest: false,
    });
    const jointSelectedMat = new THREE.MeshBasicMaterial({
      color: 0xfacc15,
      transparent: true,
      opacity: 1.0,
      depthTest: false,
    });

    let skeleton: Skeleton | null = null;
    let isHumanoid = false;
    let showBones = true;
    const boneOutlines = new Map<string, THREE.LineSegments[]>();
    const boneDots = new Map<string, THREE.Mesh>();
    let boneByObject = new Map<THREE.Object3D, string>();
    let selected: string | null = null;
    let hovered: string | null = null;
    let gizmoOn = true;
    let currentGizmoMode: 'rotate' | 'translate' = 'rotate';

    let dragging = false;
    let ikDragging = false;
    let poleDragging = false;
    const dragQuaternion = new THREE.Quaternion();
    const dragPosition = new THREE.Vector3();
    let chainNodes: BoneNode[] = [];
    const ikQuaternions = new Map<THREE.Object3D, THREE.Quaternion>();

    const hasPole = () => chainNodes.length >= 3;
    const middleNode = () => chainNodes[Math.floor(chainNodes.length / 2)];
    const anyDragging = () => dragging || ikDragging || poleDragging;
    const notifyDrag = () => callbacksRef.current.onGizmoDraggingChange(anyDragging());

    gizmo.addEventListener('dragging-changed', (e) => {
      dragging = Boolean((e as unknown as { value: boolean }).value);
      if (dragging && gizmo.object) {
        dragQuaternion.copy(gizmo.object.quaternion);
        dragPosition.copy(gizmo.object.position);
      }
      notifyDrag();
    });
    ikGizmo.addEventListener('dragging-changed', (e) => {
      ikDragging = Boolean((e as unknown as { value: boolean }).value);
      if (!ikDragging && !poleDragging) ikQuaternions.clear();
      notifyDrag();
    });
    poleGizmo.addEventListener('dragging-changed', (e) => {
      poleDragging = Boolean((e as unknown as { value: boolean }).value);
      if (!ikDragging && !poleDragging) ikQuaternions.clear();
      notifyDrag();
    });

    const solve = () => {
      const result = solveChain(
        chainNodes,
        ikTarget.position,
        (name) => {
          const cur = pose.current?.[name] ?? IDENTITY_BONE;
          return isHumanoid ? [-cur.rx, -cur.ry, cur.rz] : [cur.rx, cur.ry, cur.rz];
        },
        hasPole() ? poleMesh.position : undefined,
      );
      if (!result) return;
      for (const node of chainNodes) {
        if (result.rotations[node.name]) ikQuaternions.set(node.object, node.object.quaternion.clone());
      }
      if (isHumanoid) {
        const mapped: Record<string, [number, number, number]> = {};
        for (const [k, [rx, ry, rz]] of Object.entries(result.rotations)) {
          mapped[k] = [-rx, -ry, rz];
        }
        callbacksRef.current.onIkSolve(mapped);
      } else {
        callbacksRef.current.onIkSolve(result.rotations);
      }
    };
    ikGizmo.addEventListener('objectChange', solve);
    poleGizmo.addEventListener('objectChange', solve);

    gizmo.addEventListener('objectChange', () => {
      const node = skeleton?.bones.find((b) => b.object === gizmo.object);
      if (!node) return;
      if (currentGizmoMode === 'translate') {
        dragPosition.copy(node.object.position);
        const sx = node.object.position.x - node.restPosition.x;
        const sy = node.object.position.y - node.restPosition.y;
        const sz = node.object.position.z - node.restPosition.z;
        callbacksRef.current.onTranslate(node.name, isHumanoid ? -sx : sx, sy, sz);
      } else {
        dragQuaternion.copy(node.object.quaternion);
        const cur = pose.current?.[node.name] ?? IDENTITY_BONE;
        const refEuler: [number, number, number] = isHumanoid
          ? [-cur.rx, -cur.ry, cur.rz]
          : [cur.rx, cur.ry, cur.rz];
        const [rx, ry, rz] = poseEulerFromQuaternion(node.restQuaternion, node.object.quaternion, refEuler);
        callbacksRef.current.onRotate(node.name, isHumanoid ? -rx : rx, isHumanoid ? -ry : ry, rz);
      }
    });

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

    const refreshOutlines = () => {
      for (const [name, lines] of boneOutlines.entries()) {
        const isSelected = name === selected;
        const isHovered = name === hovered;
        for (const line of lines) {
          line.visible = showBones || isSelected || isHovered;
          line.material = isSelected ? selectedLineMat : isHovered ? hoverLineMat : idleLineMat;
        }
      }
      for (const [name, dot] of boneDots.entries()) {
        const isSelected = name === selected;
        const isHovered = name === hovered;
        dot.visible = showBones || isSelected || isHovered;
        dot.material = isSelected ? jointSelectedMat : isHovered ? jointHoverMat : jointIdleMat;
        dot.scale.setScalar(isSelected ? 1.35 : isHovered ? 1.2 : 1.0);
      }
    };

    const selectedNode = () => skeleton?.bones.find((b) => b.name === selected);
    const attachMarker = () => {
      marker.removeFromParent();
      const node = selectedNode();
      node?.object.add(marker);
      if (node && gizmoOn && chainNodes.length < 2 && BONE_NAME.test(node.name)) {
        gizmo.attach(node.object);
      } else {
        gizmo.detach();
      }
      refreshOutlines();
    };

    const clearModel = () => {
      marker.removeFromParent();
      gizmo.detach();
      ikGizmo.detach();
      poleGizmo.detach();
      poleMesh.visible = poleLine.visible = false;
      chainNodes = [];
      for (const lines of boneOutlines.values()) {
        for (const line of lines) {
          line.geometry.dispose();
          line.removeFromParent();
        }
      }
      boneOutlines.clear();
      for (const dot of boneDots.values()) {
        dot.removeFromParent();
      }
      boneDots.clear();
      boneByObject.clear();
      if (skeleton) {
        scene.remove(skeleton.object);
        skeleton.dispose();
        skeleton = null;
      }
    };

    const raycaster = new THREE.Raycaster();
    const pickBoneAt = (clientX: number, clientY: number): string | null => {
      if (!skeleton) return null;
      const rect = renderer.domElement.getBoundingClientRect();
      if (rect.width <= 0 || rect.height <= 0) return null;
      raycaster.setFromCamera(
        new THREE.Vector2(
          ((clientX - rect.left) / rect.width) * 2 - 1,
          -((clientY - rect.top) / rect.height) * 2 + 1,
        ),
        camera,
      );
      for (const hit of raycaster.intersectObject(skeleton.object, true)) {
        if (!(hit.object instanceof THREE.Mesh)) continue;
        for (let o: THREE.Object3D | null = hit.object; o; o = o.parent) {
          const name = boneByObject.get(o);
          if (name !== undefined) {
            return BONE_NAME.test(name) ? name : null;
          }
        }
      }
      return null;
    };

    const isOverGizmo = () =>
      Boolean(
        (gizmo.object && gizmo.axis) ||
          (ikGizmo.object && ikGizmo.axis) ||
          (poleGizmo.object && poleGizmo.axis) ||
          anyDragging(),
      );

    // Pointer routing:
    // - Gizmo handle press -> stopPropagation so TransformControls owns the drag cleanly.
    // - Left-click on a character bone -> select immediately & stopPropagation so camera doesn't jitter.
    // - Empty space / right-drag / middle-drag / Shift+drag / wheel -> bubble naturally to InGameCameraViewport!
    const onPointerDown = (e: PointerEvent) => {
      if (e.button !== 0 || e.shiftKey) return;
      if (isOverGizmo()) {
        e.stopPropagation();
        return;
      }
      const hitBone = pickBoneAt(e.clientX, e.clientY);
      if (hitBone) {
        e.stopPropagation();
        callbacksRef.current.onPick(hitBone);
      }
    };

    const onPointerMove = (e: PointerEvent) => {
      const axisNow = (gizmo.object && gizmo.axis) ? String(gizmo.axis) : '';
      setActiveAxis((prev) => (prev === axisNow ? prev : axisNow));
      if (anyDragging() || isOverGizmo()) {
        renderer.domElement.style.cursor = 'pointer';
        return;
      }
      const hit = pickBoneAt(e.clientX, e.clientY);
      if (hit !== hovered) {
        hovered = hit;
        setHoveredBone(hit);
        refreshOutlines();
      }
      renderer.domElement.style.cursor = hit ? 'pointer' : '';
    };

    const onPointerLeave = () => {
      setActiveAxis('');
      if (hovered !== null) {
        hovered = null;
        setHoveredBone(null);
        refreshOutlines();
      }
      renderer.domElement.style.cursor = '';
    };

    renderer.domElement.addEventListener('pointerdown', onPointerDown);
    renderer.domElement.addEventListener('pointermove', onPointerMove);
    renderer.domElement.addEventListener('pointerleave', onPointerLeave);

    apiRef.current = {
      setModel(next, humanoid) {
        clearModel();
        isHumanoid = humanoid;
        const mats = new Array(Math.max(1, next.textures.length)).fill(hitMaterial);
        skeleton = buildSkeleton(next, mats);
        if (isHumanoid) {
          skeleton.object.scale.setScalar(PIXEL * PLAYER_MODEL_SCALE);
        }
        boneByObject = new Map(skeleton.bones.map((b) => [b.object as THREE.Object3D, b.name]));
        // Create wireframe guides & pivot dots for every bone so joints are immediately visible & clickable
        for (const b of skeleton.bones) {
          const lines: THREE.LineSegments[] = [];
          for (const child of b.object.children) {
            if (child instanceof THREE.Mesh) {
              const edges = new THREE.LineSegments(new THREE.EdgesGeometry(child.geometry), idleLineMat);
              edges.renderOrder = 995;
              child.add(edges);
              lines.push(edges);
            }
          }
          if (lines.length > 0) boneOutlines.set(b.name, lines);
          if (BONE_NAME.test(b.name) && !boneDots.has(b.name)) {
            const dot = new THREE.Mesh(jointDotGeo, jointIdleMat);
            dot.renderOrder = 996;
            b.object.add(dot);
            boneDots.set(b.name, dot);
          }
        }
        scene.add(skeleton.object);
        attachMarker();
      },
      setSelected(b) {
        selected = b;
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
      setShowAllBones(show) {
        showBones = show;
        refreshOutlines();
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
        attachMarker();
      },
    };

    const resize = () => {
      const w = Math.max(1, el.clientWidth);
      const h = Math.max(1, el.clientHeight);
      camera.aspect = w / h;
      camera.updateProjectionMatrix();
      renderer.setSize(w, h, false);
    };
    resize();
    const ro = new ResizeObserver(resize);
    ro.observe(el);

    let rafId = 0;
    const render = () => {
      rafId = requestAnimationFrame(render);

      // 1. Sync Three.js camera 1:1 with the Minecraft in-game camera + entity anchor
      const camPose = cameraPoseRef.current;
      const anc = anchorRef.current;
      const sceneF = anc
        ? { origin: [anc.x, anc.y, anc.z] as [number, number, number], bodyYaw: anc.bodyYaw }
        : { origin: [0, 0, 0] as [number, number, number], bodyYaw: 180 };
      const [cx, cy, cz] = worldToScene(sceneF, [camPose.x, camPose.y, camPose.z]);
      const [rx, ry, rz] = sceneCameraEuler(sceneF, camPose);
      camera.position.set(cx, cy, cz);
      camera.rotation.set(rx, ry, rz, 'YXZ');
      if (Math.abs(camera.fov - camPose.fov) > 1e-3) {
        camera.fov = camPose.fov;
        camera.updateProjectionMatrix();
      }

      // 2. Apply latest bone pose to the AR skeleton
      if (skeleton) {
        const curPose = pose.current ?? {};
        skeleton.applyPose(isHumanoid ? convertHumanoidPoseMap(curPose) : curPose);
        if (dragging && gizmo.object) {
          if (currentGizmoMode === 'translate') gizmo.object.position.copy(dragPosition);
          else gizmo.object.quaternion.copy(dragQuaternion);
        }
        if (ikDragging || poleDragging) {
          for (const [obj, q] of ikQuaternions) obj.quaternion.copy(q);
        }
        if (chainNodes.length >= 2) {
          skeleton.object.updateMatrixWorld(true);
          if (!ikDragging) {
            chainNodes[chainNodes.length - 1].object.getWorldPosition(ikTarget.position);
          }
          if (hasPole()) {
            const mid = middleNode().object.getWorldPosition(new THREE.Vector3());
            const attr = poleLine.geometry.attributes.position as THREE.BufferAttribute;
            attr.setXYZ(0, mid.x, mid.y, mid.z);
            attr.setXYZ(1, poleMesh.position.x, poleMesh.position.y, poleMesh.position.z);
            attr.needsUpdate = true;
          }
        }
      }

      renderer.render(scene, camera);
    };
    rafId = requestAnimationFrame(render);

    return () => {
      cancelAnimationFrame(rafId);
      ro.disconnect();
      renderer.domElement.removeEventListener('pointerdown', onPointerDown);
      renderer.domElement.removeEventListener('pointermove', onPointerMove);
      renderer.domElement.removeEventListener('pointerleave', onPointerLeave);
      clearModel();
      gizmo.dispose();
      ikGizmo.dispose();
      poleGizmo.dispose();
      hitMaterial.dispose();
      idleLineMat.dispose();
      hoverLineMat.dispose();
      selectedLineMat.dispose();
      jointDotGeo.dispose();
      jointIdleMat.dispose();
      jointHoverMat.dispose();
      jointSelectedMat.dispose();
      poleMesh.geometry.dispose();
      (poleMesh.material as THREE.Material).dispose();
      poleLine.geometry.dispose();
      (poleLine.material as THREE.Material).dispose();
      renderer.dispose();
      el.removeChild(renderer.domElement);
      apiRef.current = null;
      callbacksRef.current.onGizmoDraggingChange(false);
    };
  }, [pose]);

  const effectiveModel = model ?? HUMANOID_BB_MODEL;
  const isHumanoidRig = model === null;

  useEffect(() => {
    apiRef.current?.setModel(effectiveModel, isHumanoidRig);
  }, [effectiveModel, isHumanoidRig]);
  useEffect(() => {
    apiRef.current?.setSelected(selectedBone);
  }, [selectedBone]);
  useEffect(() => {
    apiRef.current?.setGizmoEnabled(gizmoEnabled);
  }, [gizmoEnabled]);
  useEffect(() => {
    apiRef.current?.setGizmoMode(gizmoMode);
  }, [gizmoMode]);
  useEffect(() => {
    apiRef.current?.setShowAllBones(showAllBones);
  }, [showAllBones]);
  const ikKey = ikChain?.join('\0') ?? '';
  useEffect(() => {
    apiRef.current?.setIkChain(ikChain);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ikKey, effectiveModel]);

  // Sync bone outline & transform gizmo state directly to Minecraft's PoseStack renderer (0ms visual sync).
  useEffect(() => {
    if (!connected) return;
    client.sendGizmoState(
      gizmoEnabled,
      selectedBone ?? '',
      hoveredBone ?? '',
      gizmoMode,
      activeAxis,
      showAllBones,
      target,
    );
  }, [client, connected, gizmoEnabled, selectedBone, hoveredBone, gizmoMode, activeAxis, showAllBones, target]);

  // Turn off in-game gizmo when leaving Model Editor or switching to isolated 3D view
  useEffect(() => {
    return () => {
      client.sendGizmoState(false, '', '', 'rotate', '', false);
    };
  }, [client]);

  // When connected to Minecraft (and not using web-only IK pole handles), hide the WebGL canvas visually
  // so only Minecraft's own 0ms-synced PoseStack outlines & gizmos are visible, while keeping raycast/drag active.
  const hideWebCanvas = connected && !ikOn;

  return (
    <div
      ref={hostRef}
      className={`igvp-ar-overlay${hideWebCanvas ? ' igvp-ar-native-render' : ''}`}
      data-testid="ingame-ar-overlay"
    >
      {/* Compact Floating AR Pose Toolbar inside the 16:9 frame */}
      <div
        className="igvp-ar-bar"
        data-testid="igvp-ar-bar"
        onPointerDown={(e) => e.stopPropagation()}
        onWheel={(e) => e.stopPropagation()}
      >
        <span
          className={`igvp-ar-status${anchor ? ' synced' : ''}`}
          title={anchor ? '엔티티 앵커와 1:1 정렬됨' : '인게임 엔티티 앵커 대기 중'}
        >
          <span className="igvp-dot" />
          {anchor ? 'AR 정렬' : '앵커 대기'}
        </span>

        <span className="igvp-ar-bone" data-testid="igvp-ar-selected-bone">
          {hoveredBone ? `대상: ${hoveredBone}` : selectedBone ? `선택: ${selectedBone}` : '관절 클릭'}
        </span>

        <div className="igvp-seg" role="group" aria-label="AR 기즈모 모드">
          <button
            type="button"
            className={`igvp-seg-btn${!ikOn && gizmoMode === 'rotate' ? ' active' : ''}`}
            data-testid="igvp-ar-rotate"
            onClick={() => {
              if (ikOn) onIkToggle(false);
              onGizmoModeChange('rotate');
            }}
          >
            회전
          </button>
          <button
            type="button"
            className={`igvp-seg-btn${!ikOn && gizmoMode === 'translate' ? ' active' : ''}`}
            data-testid="igvp-ar-translate"
            onClick={() => {
              if (ikOn) onIkToggle(false);
              onGizmoModeChange('translate');
            }}
          >
            이동
          </button>
          {ikAvailable && (
            <button
              type="button"
              className={`igvp-seg-btn${ikOn ? ' active' : ''}`}
              data-testid="igvp-ar-ik"
              onClick={() => onIkToggle(!ikOn)}
            >
              IK
            </button>
          )}
        </div>

        <button
          type="button"
          className={`igvp-act-btn${showAllBones ? ' active' : ''}`}
          data-testid="igvp-ar-toggle-bones"
          title="모든 관절 와이어프레임/피벗 점 표시 토글"
          onClick={() => setShowAllBones((v) => !v)}
        >
          관절 {showAllBones ? 'ON' : 'OFF'}
        </button>

        {selectedBone && (
          <button
            type="button"
            className="igvp-act-btn"
            data-testid="igvp-ar-reset-bone"
            title="선택한 관절 포즈만 초기화"
            onClick={() => onResetSelectedBone(selectedBone)}
          >
            관절 리셋
          </button>
        )}

        {onIsolateModel && (
          <button
            type="button"
            className="igvp-act-btn"
            data-testid="igvp-ar-isolate"
            title="모델만 격리해서 3D 뷰포트에서 수정"
            onClick={onIsolateModel}
          >
            격리 3D
          </button>
        )}
      </div>
    </div>
  );
}
