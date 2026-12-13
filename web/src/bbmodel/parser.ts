// .bbmodel (JSON) -> BbModel. Same subset and rules as mod/.../BbModelParser.java:
// cube elements, the outliner group tree (Blockbench 4 inline groups and Blockbench 5 top-level "groups"),
// and data-URI textures. Meshes, locators and animations are ignored.
import { FACE_DIRS, type BbCube, type BbFace, type BbGroup, type BbModel, type BbRawFace, type FaceDir, type Vec3 } from './types';

export class BbModelError extends Error {}

type Json = Record<string, unknown>;

const ZERO: Vec3 = [0, 0, 0];

export function parseBbModel(text: string): BbModel {
  let root: Json;
  try {
    root = JSON.parse(text) as Json;
  } catch (e) {
    throw new BbModelError(`invalid .bbmodel: ${(e as Error).message}`);
  }
  if (typeof root !== 'object' || root === null || Array.isArray(root)) throw new BbModelError('invalid .bbmodel: not an object');

  const meta = (root.meta ?? {}) as Json;
  const format = str(meta, 'model_format', 'free');
  const res = (root.resolution ?? {}) as Json;
  const resW = num(res, 'width', 16);
  const resH = num(res, 'height', 16);

  const textures = arr(root.textures).map((t) => {
    const tex = t as Json;
    return { source: str(tex, 'source', ''), uvWidth: num(tex, 'uv_width', resW), uvHeight: num(tex, 'uv_height', resH) };
  });

  const cubes = new Map<string, BbCube>();
  for (const el of arr(root.elements)) {
    const e = el as Json;
    if (str(e, 'type', 'cube') !== 'cube' || !bool(e, 'visibility', true)) continue;
    cubes.set(str(e, 'uuid', ''), parseCube(e));
  }

  const groups = new Map<string, Json>();
  for (const g of arr(root.groups)) groups.set(str(g as Json, 'uuid', ''), g as Json);

  const tree: BbGroup = { name: '', origin: ZERO, rotation: ZERO, cubes: [], children: [] };
  if (Array.isArray(root.outliner)) readOutliner(root.outliner, tree, cubes, groups);
  else tree.cubes.push(...cubes.values());
  return { format, textures, root: tree };
}

function readOutliner(entries: unknown[], parent: BbGroup, cubes: Map<string, BbCube>, groups: Map<string, Json>): void {
  for (const entry of entries) {
    if (typeof entry === 'string') {
      const cube = cubes.get(entry);
      if (cube) parent.cubes.push(cube);
      continue;
    }
    const node = entry as Json;
    // Blockbench 5 keeps group properties in the top-level "groups" array; 4.x inlines them.
    const props = 'name' in node ? node : (groups.get(str(node, 'uuid', '')) ?? node);
    if (!bool(props, 'visibility', true)) continue;
    const group: BbGroup = {
      name: str(props, 'name', ''),
      origin: vec(props, 'origin'),
      rotation: vec(props, 'rotation'),
      cubes: [],
      rawFaces: parseRawFaces(props.raw_faces),
      children: [],
    };
    parent.children.push(group);
    if (Array.isArray(node.children)) readOutliner(node.children, group, cubes, groups);
  }
}

function parseRawFaces(raw: unknown): BbRawFace[] | undefined {
  if (!Array.isArray(raw) || raw.length === 0) return undefined;
  const out: BbRawFace[] = [];
  for (const item of raw) {
    if (!item || typeof item !== 'object') continue;
    const f = item as Json;
    if (!Array.isArray(f.corners) || f.corners.length < 12 || !Array.isArray(f.uv) || f.uv.length < 8) continue;
    const n = Array.isArray(f.normal) && f.normal.length >= 3
      ? [Number(f.normal[0]), Number(f.normal[1]), Number(f.normal[2])] as Vec3
      : ([0, 1, 0] as Vec3);
    out.push({
      texture: num(f, 'texture', 0),
      corners: f.corners.slice(0, 12).map(Number),
      normal: n,
      uv: f.uv.slice(0, 8).map(Number),
    });
  }
  return out.length > 0 ? out : undefined;
}

function parseCube(e: Json): BbCube {
  const from = vec(e, 'from');
  const to = vec(e, 'to');
  const uvOffset = Array.isArray(e.uv_offset) ? [Number(e.uv_offset[0]), Number(e.uv_offset[1])] : [0, 0];
  const boxUv = bool(e, 'box_uv', false);
  const faces: (BbFace | null)[] = FACE_DIRS.map(() => null);
  const f = (e.faces ?? {}) as Json;
  FACE_DIRS.forEach((dir, i) => {
    const face = f[dir] as Json | undefined;
    if (!face || face.texture === null || face.texture === undefined) return; // untextured: not drawn
    let uv: number[];
    if (Array.isArray(face.uv)) uv = face.uv.slice(0, 4).map(Number);
    else if (boxUv) uv = boxUvFor(dir, from, to, uvOffset);
    else return;
    faces[i] = { u1: uv[0], v1: uv[1], u2: uv[2], v2: uv[3], texture: Number(face.texture), rotation: num(face, 'rotation', 0) };
  });
  return { from, to, origin: vec(e, 'origin'), rotation: vec(e, 'rotation'), inflate: num(e, 'inflate', 0), faces };
}

/** Minecraft/Blockbench box-UV layout; see BbModelParser.boxUv in Java. */
export function boxUvFor(dir: FaceDir, from: Vec3, to: Vec3, offset: number[]): number[] {
  const w = Math.abs(to[0] - from[0]);
  const h = Math.abs(to[1] - from[1]);
  const d = Math.abs(to[2] - from[2]);
  const [u, v] = offset;
  switch (dir) {
    case 'east': return [u, v + d, u + d, v + d + h];
    case 'north': return [u + d, v + d, u + d + w, v + d + h];
    case 'west': return [u + d + w, v + d, u + 2 * d + w, v + d + h];
    case 'south': return [u + 2 * d + w, v + d, u + 2 * d + 2 * w, v + d + h];
    case 'up': return [u + d, v, u + d + w, v + d];
    case 'down': return [u + d + w, v, u + d + 2 * w, v + d];
  }
}

/** Names of all bones, parents before children, without the unnamed root. */
export function boneNames(group: BbGroup): string[] {
  const names: string[] = [];
  const walk = (g: BbGroup) => {
    if (g.name) names.push(g.name);
    g.children.forEach(walk);
  };
  walk(group);
  return names;
}

function arr(v: unknown): unknown[] {
  return Array.isArray(v) ? v : [];
}
function str(o: Json, key: string, fallback: string): string {
  const v = o[key];
  return v === undefined || v === null ? fallback : String(v);
}
function num(o: Json, key: string, fallback: number): number {
  const v = o[key];
  return v === undefined || v === null ? fallback : Number(v);
}
function bool(o: Json, key: string, fallback: boolean): boolean {
  const v = o[key];
  return v === undefined || v === null ? fallback : Boolean(v);
}
function vec(o: Json, key: string): Vec3 {
  const v = o[key];
  return Array.isArray(v) && v.length >= 3 ? [Number(v[0]), Number(v[1]), Number(v[2])] : ZERO;
}
