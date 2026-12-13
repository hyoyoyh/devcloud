// BBS / Blockbuster `.bobj` (Blender Object) parser -> BbModel + `.bbmodel` JSON serializer.
// Supports McHorse's BOBJ format (`v`, `vt`, `vn`, `f`, `o`/`g`, `arm_bone`, `vw`) as well as plain `.obj`.
// Coordinates in `.bobj` are in blocks (meters, Y up); multiplied by 16 to match Blockbench pixel units.
import { BbModelError } from './parser';
import { TEST_SKIN_DATA_URL } from './testSkinModel';
import type { BbGroup, BbModel, BbRawFace, Vec3 } from './types';

const PIXELS_PER_BLOCK = 16;
const ZERO: Vec3 = [0, 0, 0];

interface ParsedBoneDef {
  name: string;
  parent: string;
  origin: Vec3;
}

interface FaceVertRef {
  vi: number;
  ti: number;
  ni: number;
}

interface ParsedFace {
  verts: FaceVertRef[];
  objectName: string;
}

function resolveObjIndex(raw: string | undefined, count: number): number {
  if (!raw) return -1;
  const n = Number.parseInt(raw, 10);
  if (!Number.isFinite(n) || n === 0) return -1;
  return n > 0 ? n - 1 : count + n;
}

function computeFaceNormal(p0: Vec3, p1: Vec3, p2: Vec3): Vec3 {
  const ax = p1[0] - p0[0];
  const ay = p1[1] - p0[1];
  const az = p1[2] - p0[2];
  const bx = p2[0] - p0[0];
  const by = p2[1] - p0[1];
  const bz = p2[2] - p0[2];
  const nx = ay * bz - az * by;
  const ny = az * bx - ax * bz;
  const nz = ax * by - ay * bx;
  const len = Math.hypot(nx, ny, nz);
  if (len < 1e-6) return [0, 1, 0];
  return [nx / len, ny / len, nz / len];
}

function parseBoneOrigin(parts: string[]): Vec3 {
  // BBS BOBJ `arm_bone` formats:
  // 1) arm_bone <name> <parent> <m00> ... <m33>  (16 floats: 4x4 matrix; translation at [3,7,11] or [12,13,14])
  // 2) arm_bone <name> <parent> <hx> <hy> <hz> [<tx> <ty> <tz> <len> <m00..m33>]
  const nums = parts.slice(3).map(Number).filter((v) => Number.isFinite(v));
  if (nums.length >= 16 && nums.length < 22) {
    // 4x4 matrix: check row-major translation (3,7,11) vs column-major (12,13,14)
    const rowMag = Math.abs(nums[3]) + Math.abs(nums[7]) + Math.abs(nums[11]);
    const colMag = Math.abs(nums[12]) + Math.abs(nums[13]) + Math.abs(nums[14]);
    const [tx, ty, tz] = rowMag >= colMag ? [nums[3], nums[7], nums[11]] : [nums[12], nums[13], nums[14]];
    return [tx * PIXELS_PER_BLOCK, ty * PIXELS_PER_BLOCK, tz * PIXELS_PER_BLOCK];
  }
  if (nums.length >= 3) {
    return [nums[0] * PIXELS_PER_BLOCK, nums[1] * PIXELS_PER_BLOCK, nums[2] * PIXELS_PER_BLOCK];
  }
  return ZERO;
}

/**
 * Parses a BBS `.bobj` text file into a `BbModel` with exact bone hierarchy (`BbGroup`) and
 * per-bone raw faces (`BbRawFace`) ready for Three.js and Minecraft rendering.
 */
export function parseBobj(text: string, defaultTextureSource = TEST_SKIN_DATA_URL): BbModel {
  const vertices: Vec3[] = [];
  const uvs: Array<readonly [number, number]> = [];
  const normals: Vec3[] = [];
  const vertWeights: Array<Map<string, number>> = [];
  const faces: ParsedFace[] = [];
  const boneDefs: ParsedBoneDef[] = [];
  const boneDefMap = new Map<string, ParsedBoneDef>();

  let currentObj = 'body';

  const lines = text.split(/\r?\n/);
  for (const rawLine of lines) {
    const line = rawLine.trim();
    if (!line || line.startsWith('#')) continue;
    const parts = line.split(/\s+/);
    const cmd = parts[0];

    if (cmd === 'o' || cmd === 'g') {
      const name = parts.slice(1).join('_').trim();
      if (name) currentObj = name;
    } else if (cmd === 'v' && parts.length >= 4) {
      const x = Number(parts[1]);
      const y = Number(parts[2]);
      const z = Number(parts[3]);
      if (Number.isFinite(x) && Number.isFinite(y) && Number.isFinite(z)) {
        vertices.push([x * PIXELS_PER_BLOCK, y * PIXELS_PER_BLOCK, z * PIXELS_PER_BLOCK]);
        vertWeights.push(new Map());
      }
    } else if (cmd === 'vt' && parts.length >= 3) {
      const u = Number(parts[1]);
      const v = Number(parts[2]);
      if (Number.isFinite(u) && Number.isFinite(v)) {
        // OBJ/Blender v=0 is bottom; Minecraft/bbmodel v=0 is top.
        uvs.push([u, 1 - v]);
      }
    } else if (cmd === 'vn' && parts.length >= 4) {
      const nx = Number(parts[1]);
      const ny = Number(parts[2]);
      const nz = Number(parts[3]);
      if (Number.isFinite(nx) && Number.isFinite(ny) && Number.isFinite(nz)) {
        normals.push([nx, ny, nz]);
      }
    } else if (cmd === 'vw' && parts.length >= 3) {
      // Vertex weight for the most recently declared `v` vertex
      const lastIdx = vertWeights.length - 1;
      if (lastIdx >= 0) {
        const boneName = parts[1];
        const w = Number(parts[2]);
        if (boneName && Number.isFinite(w) && w > 0) {
          const map = vertWeights[lastIdx];
          map.set(boneName, (map.get(boneName) ?? 0) + w);
        }
      }
    } else if (cmd === 'arm_bone' && parts.length >= 2) {
      const name = parts[1];
      const rawParent = parts[2] ?? '';
      const parent = rawParent === 'None' || rawParent === 'null' || rawParent === '-' ? '' : rawParent;
      const origin = parseBoneOrigin(parts);
      if (name && !boneDefMap.has(name)) {
        const def: ParsedBoneDef = { name, parent, origin };
        boneDefs.push(def);
        boneDefMap.set(name, def);
      }
    } else if (cmd === 'f' && parts.length >= 4) {
      const verts: FaceVertRef[] = [];
      for (let i = 1; i < parts.length; i++) {
        const seg = parts[i].split('/');
        const vi = resolveObjIndex(seg[0], vertices.length);
        const ti = resolveObjIndex(seg[1], uvs.length);
        const ni = resolveObjIndex(seg[2], normals.length);
        if (vi >= 0 && vi < vertices.length) {
          verts.push({ vi, ti, ni });
        }
      }
      if (verts.length >= 3) {
        faces.push({ verts, objectName: currentObj });
      }
    }
  }

  if (vertices.length === 0 || faces.length === 0) {
    throw new BbModelError('invalid .bobj: 지오메트리(v/f)가 비어 있습니다');
  }

  // Build bone groups map
  const groupMap = new Map<string, BbGroup>();
  for (const def of boneDefs) {
    groupMap.set(def.name, {
      name: def.name,
      origin: def.origin,
      rotation: ZERO,
      cubes: [],
      rawFaces: [],
      children: [],
    });
  }

  const root: BbGroup = { name: '', origin: ZERO, rotation: ZERO, cubes: [], rawFaces: [], children: [] };

  // Link arm_bone parent -> child tree
  for (const def of boneDefs) {
    const grp = groupMap.get(def.name)!;
    const parentGrp = def.parent ? groupMap.get(def.parent) : undefined;
    if (parentGrp && parentGrp !== grp) {
      parentGrp.children.push(grp);
    } else {
      root.children.push(grp);
    }
  }

  const getOrCreateObjectGroup = (name: string): BbGroup => {
    const existing = groupMap.get(name);
    if (existing) return existing;
    const created: BbGroup = {
      name,
      origin: ZERO,
      rotation: ZERO,
      cubes: [],
      rawFaces: [],
      children: [],
    };
    groupMap.set(name, created);
    root.children.push(created);
    return created;
  };

  // Assign each face to its primary bone (highest summed vw across face vertices, else objectName)
  const emitQuad = (target: BbGroup, refs: [FaceVertRef, FaceVertRef, FaceVertRef, FaceVertRef]) => {
    const p0 = vertices[refs[0].vi];
    const p1 = vertices[refs[1].vi];
    const p2 = vertices[refs[2].vi];
    const p3 = vertices[refs[3].vi];
    const normal =
      refs[0].ni >= 0 && refs[0].ni < normals.length
        ? normals[refs[0].ni]
        : computeFaceNormal(p0, p1, p2);
    const uvAt = (r: FaceVertRef): readonly [number, number] =>
      r.ti >= 0 && r.ti < uvs.length ? uvs[r.ti] : [0, 0];
    const u0 = uvAt(refs[0]);
    const u1 = uvAt(refs[1]);
    const u2 = uvAt(refs[2]);
    const u3 = uvAt(refs[3]);

    const rawFace: BbRawFace = {
      texture: 0,
      corners: [
        p0[0], p0[1], p0[2],
        p1[0], p1[1], p1[2],
        p2[0], p2[1], p2[2],
        p3[0], p3[1], p3[2],
      ],
      normal,
      uv: [u0[0], u0[1], u1[0], u1[1], u2[0], u2[1], u3[0], u3[1]],
    };
    if (!target.rawFaces) target.rawFaces = [];
    target.rawFaces.push(rawFace);
  };

  for (const face of faces) {
    const score = new Map<string, number>();
    for (const v of face.verts) {
      const wm = vertWeights[v.vi];
      if (!wm) continue;
      for (const [bn, w] of wm) {
        score.set(bn, (score.get(bn) ?? 0) + w);
      }
    }
    let bestBone = '';
    let bestWeight = 0;
    for (const [bn, w] of score) {
      if (w > bestWeight) {
        bestWeight = w;
        bestBone = bn;
      }
    }
    const targetGroup = bestBone ? getOrCreateObjectGroup(bestBone) : getOrCreateObjectGroup(face.objectName);

    if (face.verts.length === 3) {
      // Degenerate 4th corner = 3rd corner so both Three.js and Minecraft Quad VertexConsumer render triangles cleanly
      emitQuad(targetGroup, [face.verts[0], face.verts[1], face.verts[2], face.verts[2]]);
    } else if (face.verts.length === 4) {
      emitQuad(targetGroup, [face.verts[0], face.verts[1], face.verts[2], face.verts[3]]);
    } else {
      // Fan-triangulate N-gon (>4 verts)
      for (let i = 1; i < face.verts.length - 1; i++) {
        emitQuad(targetGroup, [face.verts[0], face.verts[i], face.verts[i + 1], face.verts[i + 1]]);
      }
    }
  }

  // If no arm_bone was present, compute helpful pivot origins from each object's bounding box bottom-center
  if (boneDefs.length === 0) {
    for (const grp of root.children) {
      if (!grp.rawFaces || grp.rawFaces.length === 0) continue;
      let minX = Infinity, maxX = -Infinity, minY = Infinity, minZ = Infinity, maxZ = -Infinity;
      for (const f of grp.rawFaces) {
        for (let k = 0; k < 4; k++) {
          const x = f.corners[k * 3];
          const y = f.corners[k * 3 + 1];
          const z = f.corners[k * 3 + 2];
          if (x < minX) minX = x;
          if (x > maxX) maxX = x;
          if (y < minY) minY = y;
          if (z < minZ) minZ = z;
          if (z > maxZ) maxZ = z;
        }
      }
      if (Number.isFinite(minX)) {
        grp.origin = [(minX + maxX) / 2, minY, (minZ + maxZ) / 2];
      }
    }
  }

  return {
    format: 'bobj',
    textures: [
      {
        source: defaultTextureSource,
        uvWidth: 64,
        uvHeight: 64,
      },
    ],
    root,
  };
}

/**
 * Serializes a parsed BOBJ `BbModel` into `.bbmodel`-compatible JSON bytes (with `raw_faces` on each outliner group)
 * so both Web project save/load and the Java NeoForge mod (`UPLOAD_MODEL`) consume it seamlessly.
 */
export function serializeBobjAsBbModelBytes(name: string, model: BbModel): Uint8Array<ArrayBuffer> {
  let uid = 0;
  const serializeGroup = (g: BbGroup): Record<string, unknown> => ({
    name: g.name,
    uuid: `bobj-g-${++uid}`,
    origin: [...g.origin],
    rotation: [...g.rotation],
    raw_faces: (g.rawFaces ?? []).map((f) => ({
      texture: f.texture,
      corners: f.corners.map((n) => Math.round(n * 1000) / 1000),
      normal: f.normal.map((n) => Math.round(n * 1000) / 1000),
      uv: f.uv.map((n) => Math.round(n * 10000) / 10000),
    })),
    children: g.children.map(serializeGroup),
  });

  const doc = {
    meta: {
      format_version: '4.10',
      model_format: 'bobj',
      box_uv: false,
    },
    name,
    resolution: { width: 64, height: 64 },
    elements: [],
    outliner: model.root.children.map(serializeGroup),
    textures: model.textures.map((t, i) => ({
      id: String(i),
      name: `${name}_${i}.png`,
      uuid: `bobj-t-${i}`,
      width: t.uvWidth,
      height: t.uvHeight,
      uv_width: t.uvWidth,
      uv_height: t.uvHeight,
      source: t.source,
    })),
  };

  return new TextEncoder().encode(JSON.stringify(doc)) as Uint8Array<ArrayBuffer>;
}

/** Heuristic check for `.bobj` / `.obj` text vs JSON `.bbmodel`. */
export function isBobjFileName(fileName: string): boolean {
  return /\.bobj$/i.test(fileName);
}
