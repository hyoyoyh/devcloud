// .mcstudio project file: a ZIP with project.json (scene, bone timeline, camera track, manual pose) and the original
// .bbmodel files under models/. Spec: docs/phase4-camera.md section 7.
import { BbModelError } from '../bbmodel/parser';
import { loadedFileFromBytes, type LoadedFile } from '../bbmodel/loadFile';
import type { PoseMap } from '../hooks/usePoseLoop';
import { BBMODEL_ID, BONE_NAME, IDENTITY_BONE, MAX_FOV, MIN_FOV, Target, type Bone, type CameraPose } from '../protocol/packets';
import { emptyCameraTrack, normalizePose, type CameraKey, type CameraTrack } from '../timeline/camera';
import { DEFAULT_FPS, DEFAULT_LENGTH, EASE_IN_OUT, MAX_LENGTH, type BezierHandles, type Interp, type Keyframe, type Timeline } from '../timeline/model';
import { readZip, writeZip, ZipError } from './zip';

export const PROJECT_FORMAT = 'mcstudio-project';
export const PROJECT_VERSION = 1;
export const PROJECT_EXT = '.mcstudio';
const PROJECT_JSON = 'project.json';
const modelPath = (id: string) => `models/${id}.bbmodel`;

export class ProjectError extends Error {}

/** Everything a project restores. */
export interface Project {
  name: string;
  /** .bbmodel assets of the scene (original bytes + parsed model). */
  models: LoadedFile[];
  /** Model applied to the target (`bbmodel:<id>`), or null. */
  activeModel: string | null;
  target: Target;
  selectedBone: string;
  timeline: Timeline;
  camera: CameraTrack;
  /** Whether the camera track drives the in-game virtual camera. */
  cameraEnabled: boolean;
  /** Manual pose of bones (also the ones without keys). */
  pose: PoseMap;
}

export async function saveProject(p: Project, savedAt = new Date()): Promise<Uint8Array> {
  const json = {
    format: PROJECT_FORMAT,
    version: PROJECT_VERSION,
    app: 'mcstudio-web',
    savedAt: savedAt.toISOString(),
    name: p.name,
    scene: { target: p.target, activeModel: p.activeModel, selectedBone: p.selectedBone, cameraEnabled: p.cameraEnabled },
    models: p.models.map((m) => ({ id: m.id, fileName: m.fileName, path: modelPath(m.id) })),
    timeline: p.timeline,
    camera: p.camera,
    pose: p.pose,
  };
  return writeZip(
    [
      { name: PROJECT_JSON, data: new TextEncoder().encode(JSON.stringify(json, null, 2)) },
      ...p.models.map((m) => ({ name: modelPath(m.id), data: m.data })),
    ],
    { date: savedAt },
  );
}

export async function loadProject(bytes: Uint8Array): Promise<Project> {
  let files: Map<string, Uint8Array>;
  try {
    files = await readZip(bytes);
  } catch (e) {
    throw new ProjectError(e instanceof ZipError ? e.message : `프로젝트를 열 수 없습니다: ${String(e)}`);
  }
  const raw = files.get(PROJECT_JSON);
  if (!raw) throw new ProjectError(`${PROJECT_JSON}이 없습니다 (.mcstudio 파일이 아님)`);
  let json: unknown;
  try {
    json = JSON.parse(new TextDecoder().decode(raw));
  } catch {
    throw new ProjectError(`${PROJECT_JSON}이 올바른 JSON이 아닙니다`);
  }
  const root = obj(json, 'project');
  if (root.format !== PROJECT_FORMAT) throw new ProjectError('MC-Studio 프로젝트 파일이 아닙니다');
  const version = int(root.version, 'version', 1, Number.MAX_SAFE_INTEGER);
  if (version > PROJECT_VERSION) {
    throw new ProjectError(`더 새로운 버전(v${version})으로 저장된 프로젝트입니다. 대시보드를 업데이트하세요 (지원: v${PROJECT_VERSION})`);
  }

  const models = arr(root.models ?? [], 'models').map((m, i) => {
    const entry = obj(m, `models[${i}]`);
    const id = str(entry.id, `models[${i}].id`);
    if (!BBMODEL_ID.test(id)) throw new ProjectError(`잘못된 모델 id: ${id}`);
    const data = files.get(modelPath(id));
    if (!data) throw new ProjectError(`모델 파일이 없습니다: ${modelPath(id)}`);
    try {
      return loadedFileFromBytes(id, typeof entry.fileName === 'string' ? entry.fileName : `${id}.bbmodel`, data as Uint8Array<ArrayBuffer>);
    } catch (e) {
      throw new ProjectError(`모델 ${id}: ${e instanceof BbModelError ? e.message : String(e)}`);
    }
  });

  const scene = obj(root.scene ?? {}, 'scene');
  const activeModel = scene.activeModel == null ? null : str(scene.activeModel, 'scene.activeModel');
  if (activeModel !== null && !models.some((m) => m.id === activeModel)) {
    throw new ProjectError(`scene.activeModel(${activeModel})이 models에 없습니다`);
  }
  const timeline = readTimeline(root.timeline ?? {});
  const camera = readCamera(root.camera ?? {});
  // keys never fall outside the playback range
  timeline.length = Math.max(timeline.length, ...camera.keys.map((k) => k.frame));
  return {
    name: typeof root.name === 'string' ? root.name : 'project',
    models,
    activeModel,
    target: scene.target === Target.PLAYER ? Target.PLAYER : Target.SELECTED,
    selectedBone: typeof scene.selectedBone === 'string' && BONE_NAME.test(scene.selectedBone) ? scene.selectedBone : '',
    timeline,
    camera,
    cameraEnabled: scene.cameraEnabled === true,
    pose: readPose(root.pose ?? {}),
  };
}

/** `My Shot.mcstudio` → `My Shot`. */
export function projectNameFromFileName(fileName: string): string {
  return fileName.replace(/\.mcstudio$/i, '') || 'project';
}

// ---------------------------------------------------------------- validation

type Json = Record<string, unknown>;

function obj(v: unknown, path: string): Json {
  if (typeof v !== 'object' || v === null || Array.isArray(v)) throw new ProjectError(`${path}: 객체가 아닙니다`);
  return v as Json;
}

function arr(v: unknown, path: string): unknown[] {
  if (!Array.isArray(v)) throw new ProjectError(`${path}: 배열이 아닙니다`);
  return v;
}

function str(v: unknown, path: string): string {
  if (typeof v !== 'string') throw new ProjectError(`${path}: 문자열이 아닙니다`);
  return v;
}

function num(v: unknown, path: string): number {
  if (typeof v !== 'number' || !Number.isFinite(v)) throw new ProjectError(`${path}: 유한한 숫자가 아닙니다`);
  return v;
}

function int(v: unknown, path: string, min: number, max: number): number {
  const n = num(v, path);
  if (!Number.isInteger(n) || n < min || n > max) throw new ProjectError(`${path}: ${min}~${max} 범위의 정수가 아닙니다`);
  return n;
}

function readBone(v: unknown, path: string): Bone {
  const o = obj(v, path);
  const out = { ...IDENTITY_BONE };
  for (const k of Object.keys(IDENTITY_BONE) as (keyof Bone)[]) if (o[k] !== undefined) out[k] = num(o[k], `${path}.${k}`);
  return out;
}

function readTiming(o: Json, path: string): { interp: Interp; bezier: BezierHandles } {
  const interp: Interp = o.interp === 'bezier' ? 'bezier' : 'linear';
  if (o.bezier === undefined) return { interp, bezier: EASE_IN_OUT };
  const b = arr(o.bezier, `${path}.bezier`).map((x, i) => num(x, `${path}.bezier[${i}]`));
  if (b.length !== 4 || b[0] < 0 || b[0] > 1 || b[2] < 0 || b[2] > 1) {
    throw new ProjectError(`${path}.bezier: [x1, y1, x2, y2] (x는 0~1)이 아닙니다`);
  }
  return { interp, bezier: [b[0], b[1], b[2], b[3]] };
}

/** Sorted by frame; a later duplicate frame wins. */
function sortedUnique<T extends { frame: number }>(keys: T[]): T[] {
  const byFrame = new Map<number, T>();
  for (const k of keys) byFrame.set(k.frame, k);
  return [...byFrame.values()].sort((a, b) => a.frame - b.frame);
}

function readTimeline(v: unknown): Timeline {
  const o = obj(v, 'timeline');
  const fps = o.fps === undefined ? DEFAULT_FPS : int(o.fps, 'timeline.fps', 1, 120);
  let length = o.length === undefined ? DEFAULT_LENGTH : int(o.length, 'timeline.length', 1, MAX_LENGTH);
  const seen = new Set<string>();
  const tracks = arr(o.tracks ?? [], 'timeline.tracks').flatMap((t, i) => {
    const track = obj(t, `timeline.tracks[${i}]`);
    const bone = str(track.bone, `timeline.tracks[${i}].bone`);
    if (!BONE_NAME.test(bone)) throw new ProjectError(`잘못된 본 이름: ${bone}`);
    if (seen.has(bone)) throw new ProjectError(`같은 본의 트랙이 두 개입니다: ${bone}`);
    seen.add(bone);
    const keys = sortedUnique(
      arr(track.keys, `timeline.tracks[${i}].keys`).map((k, j): Keyframe => {
        const path = `timeline.tracks[${i}].keys[${j}]`;
        const key = obj(k, path);
        return { frame: int(key.frame, `${path}.frame`, 0, MAX_LENGTH), value: readBone(key.value, `${path}.value`), ...readTiming(key, path) };
      }),
    );
    if (keys.length === 0) return []; // a track without keys does not exist in the editor
    length = Math.max(length, keys[keys.length - 1].frame);
    return [{ bone, keys }];
  });
  return { fps, length, tracks };
}

function readCameraPose(v: unknown, path: string): CameraPose {
  const o = obj(v, path);
  const fov = num(o.fov, `${path}.fov`);
  if (fov < MIN_FOV || fov > MAX_FOV) throw new ProjectError(`${path}.fov: ${MIN_FOV}~${MAX_FOV}가 아닙니다`);
  const p = {
    x: num(o.x, `${path}.x`),
    y: num(o.y, `${path}.y`),
    z: num(o.z, `${path}.z`),
    yaw: num(o.yaw, `${path}.yaw`),
    pitch: num(o.pitch, `${path}.pitch`),
    roll: o.roll === undefined ? 0 : num(o.roll, `${path}.roll`),
    fov,
  };
  if ([p.x, p.y, p.z].some((c) => Math.abs(c) > 1e8)) throw new ProjectError(`${path}: 좌표가 범위를 벗어났습니다`);
  return normalizePose(p);
}

function readCamera(v: unknown): CameraTrack {
  const o = obj(v, 'camera');
  const keys = sortedUnique(
    arr(o.keys ?? [], 'camera.keys').map((k, i): CameraKey => {
      const path = `camera.keys[${i}]`;
      const key = obj(k, path);
      return { frame: int(key.frame, `${path}.frame`, 0, MAX_LENGTH), pose: readCameraPose(key.pose, `${path}.pose`), ...readTiming(key, path) };
    }),
  );
  return { ...emptyCameraTrack(), smooth: o.smooth !== false, keys };
}

function readPose(v: unknown): PoseMap {
  const o = obj(v, 'pose');
  const pose: PoseMap = {};
  for (const [name, bone] of Object.entries(o)) {
    if (!BONE_NAME.test(name)) throw new ProjectError(`잘못된 본 이름: ${name}`);
    pose[name] = readBone(bone, `pose.${name}`);
  }
  return pose;
}
