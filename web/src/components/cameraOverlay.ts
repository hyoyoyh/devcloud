import * as THREE from 'three';
import type { CameraPose } from '../protocol/packets';
import { cameraPath, sceneCameraEuler, worldToScene, type CameraTrack, type SceneFrame, type Vec3 } from '../timeline/camera';

export interface CameraOverlayClipPath {
  clipId: string;
  active: boolean;
  points: Vec3[];
  cutStart: Vec3 | null;
}

/** What the viewport draws for the camera track; App updates it, the viewer reads it every animation frame. */
export interface CameraOverlayState {
  track: CameraTrack;
  /** Sampled camera at the playhead, or null without keys. */
  pose: CameraPose | null;
  /** World → viewport mapping (selected entity or first key); nothing is drawn without it. */
  frame: SceneFrame | null;
  /** Frame of the selected camera key (highlighted), or null. */
  selectedKey: number | null;
  /** Optional multi-cut paths & cut transition markers for Camera Editor workspace. */
  clipPaths?: readonly CameraOverlayClipPath[];
}

const PATH_COLOR = 0x5ec8ff;
const INACTIVE_PATH_COLOR = 0x4b6478;
const CUT_MARKER_COLOR = 0xf59e0b;
const KEY_COLOR = 0xc3c2b7;
const SELECTED_COLOR = 0xfab219;
/** Distance of the drawn frustum's far rectangle from the lens, in blocks. */
const FRUSTUM_DEPTH = 0.6;
const ASPECT = 16 / 9;

/**
 * Bezier camera path (single track or multi-cut sequence), cut transition markers, one marker per key and a
 * frustum-shaped virtual camera at the playhead. Geometry is rebuilt only when inputs change; the camera moves every frame.
 */
export class CameraOverlay {
  readonly group = new THREE.Group();
  private readonly path = new THREE.Line(
    new THREE.BufferGeometry(),
    new THREE.LineBasicMaterial({ color: PATH_COLOR, transparent: true, opacity: 0.85 }),
  );
  private readonly multiPaths = new THREE.Group();
  private readonly cutMarkers = new THREE.Group();
  private readonly keys = new THREE.Group();
  private readonly keyGeometry = new THREE.OctahedronGeometry(0.06);
  private readonly cutGeometry = new THREE.OctahedronGeometry(0.095);
  private readonly keyMaterial = new THREE.MeshBasicMaterial({ color: KEY_COLOR });
  private readonly selectedMaterial = new THREE.MeshBasicMaterial({ color: SELECTED_COLOR });
  private readonly cutMaterial = new THREE.MeshBasicMaterial({ color: CUT_MARKER_COLOR });
  private readonly activePathMaterial = new THREE.LineBasicMaterial({ color: PATH_COLOR, transparent: true, opacity: 0.95 });
  private readonly inactivePathMaterial = new THREE.LineBasicMaterial({ color: INACTIVE_PATH_COLOR, transparent: true, opacity: 0.55 });
  private readonly lens = new THREE.LineSegments(
    new THREE.BufferGeometry(),
    new THREE.LineBasicMaterial({ color: PATH_COLOR, depthTest: false, transparent: true }),
  );
  private built: {
    track: CameraTrack | null;
    clipPaths: readonly CameraOverlayClipPath[] | undefined;
    frame: string;
    selected: number | null;
  } = { track: null, clipPaths: undefined, frame: '', selected: null };
  private lensFov = -1;

  constructor() {
    this.path.frustumCulled = false;
    this.lens.frustumCulled = false;
    this.lens.renderOrder = 996;
    this.lens.rotation.order = 'YXZ';
    this.group.add(this.path, this.multiPaths, this.cutMarkers, this.keys, this.lens);
    this.group.visible = false;
  }

  update(state: CameraOverlayState): void {
    const frame = state.frame;
    const hasMulti = Boolean(state.clipPaths && state.clipPaths.length > 0);
    if (!frame || (!hasMulti && state.track.keys.length === 0 && !state.pose)) {
      this.group.visible = false;
      return;
    }
    this.group.visible = true;
    const frameKey = `${frame.origin.join(',')}|${frame.bodyYaw}`;
    if (
      this.built.track !== state.track ||
      this.built.clipPaths !== state.clipPaths ||
      this.built.frame !== frameKey ||
      this.built.selected !== state.selectedKey
    ) {
      this.rebuild(state.track, state.clipPaths, frame, state.selectedKey);
      this.built = { track: state.track, clipPaths: state.clipPaths, frame: frameKey, selected: state.selectedKey };
    }
    const pose = state.pose;
    this.lens.visible = pose !== null;
    if (pose) {
      if (Math.abs(pose.fov - this.lensFov) > 0.01) this.buildLens(pose.fov);
      this.lens.position.fromArray(worldToScene(frame, [pose.x, pose.y, pose.z]));
      const [x, y, z] = sceneCameraEuler(frame, pose);
      this.lens.rotation.set(x, y, z, 'YXZ');
    }
  }

  private clearMultiPaths(): void {
    for (const child of this.multiPaths.children) {
      if (child instanceof THREE.Line) child.geometry.dispose();
    }
    this.multiPaths.clear();
    this.cutMarkers.clear();
  }

  private rebuild(
    track: CameraTrack,
    clipPaths: readonly CameraOverlayClipPath[] | undefined,
    frame: SceneFrame,
    selected: number | null,
  ): void {
    this.clearMultiPaths();
    if (clipPaths && clipPaths.length > 0) {
      this.path.visible = false;
      for (const cp of clipPaths) {
        if (cp.points.length >= 2) {
          const pts = cp.points.map((p) => new THREE.Vector3(...worldToScene(frame, p)));
          const line = new THREE.Line(
            new THREE.BufferGeometry().setFromPoints(pts),
            cp.active ? this.activePathMaterial : this.inactivePathMaterial,
          );
          line.frustumCulled = false;
          this.multiPaths.add(line);
        }
        if (cp.cutStart) {
          const cutMarker = new THREE.Mesh(this.cutGeometry, this.cutMaterial);
          cutMarker.position.fromArray(worldToScene(frame, cp.cutStart));
          cutMarker.userData.clipId = cp.clipId;
          this.cutMarkers.add(cutMarker);
        }
      }
    } else {
      this.path.visible = true;
      const points = cameraPath(track).map((p) => new THREE.Vector3(...worldToScene(frame, p)));
      this.path.geometry.dispose();
      this.path.geometry = new THREE.BufferGeometry().setFromPoints(points);
    }
    this.keys.clear();
    for (const k of track.keys) {
      const marker = new THREE.Mesh(this.keyGeometry, k.frame === selected ? this.selectedMaterial : this.keyMaterial);
      marker.position.fromArray(worldToScene(frame, [k.pose.x, k.pose.y, k.pose.z]));
      marker.userData.frame = k.frame;
      this.keys.add(marker);
    }
  }

  /** Frustum outline (lens → far rectangle) plus a small triangle marking "up". Local −Z is the view direction. */
  private buildLens(fov: number): void {
    const h = Math.tan(((fov / 2) * Math.PI) / 180) * FRUSTUM_DEPTH;
    const w = h * ASPECT;
    const d = -FRUSTUM_DEPTH;
    const c = [
      [-w, h, d],
      [w, h, d],
      [w, -h, d],
      [-w, -h, d],
    ];
    const v: number[] = [];
    const seg = (a: number[], b: number[]) => v.push(...a, ...b);
    for (const corner of c) seg([0, 0, 0], corner);
    for (let i = 0; i < 4; i++) seg(c[i], c[(i + 1) % 4]);
    const up = [0, h * 1.5, d];
    seg([-w * 0.4, h, d], up);
    seg(up, [w * 0.4, h, d]);
    this.lens.geometry.dispose();
    this.lens.geometry = new THREE.BufferGeometry().setAttribute('position', new THREE.Float32BufferAttribute(v, 3));
    this.lensFov = fov;
  }

  /** For the dev-only E2E hook. */
  debugInfo() {
    return {
      visible: this.group.visible,
      pathPoints: this.path.geometry.getAttribute('position')?.count ?? 0,
      clipPathCount: this.multiPaths.children.length,
      cutMarkerCount: this.cutMarkers.children.length,
      keys: this.keys.children.map((k) => k.position.toArray()),
      lens: this.lens.visible ? this.lens.position.toArray() : null,
      lensForward: this.lens.visible
        ? new THREE.Vector3(0, 0, -1).applyEuler(this.lens.rotation).toArray()
        : null,
    };
  }

  dispose(): void {
    this.clearMultiPaths();
    this.path.geometry.dispose();
    (this.path.material as THREE.Material).dispose();
    this.activePathMaterial.dispose();
    this.inactivePathMaterial.dispose();
    this.lens.geometry.dispose();
    (this.lens.material as THREE.Material).dispose();
    this.keyGeometry.dispose();
    this.cutGeometry.dispose();
    this.keyMaterial.dispose();
    this.selectedMaterial.dispose();
    this.cutMaterial.dispose();
  }
}
