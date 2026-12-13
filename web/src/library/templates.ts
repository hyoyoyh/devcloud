// Procedural BbModel templates for Minecraft Player (Steve/Alex) and Vanilla Mobs (Zombie, Skeleton, Creeper, Villager).
// Using the exact BbModel structure lets buildSkeleton(), applyPose(), thumbnails, and turntable previews share one pipeline.
import { FACE_DIRS, type BbCube, type BbFace, type BbGroup, type BbModel, type Vec3 } from '../bbmodel/types';
import { createFormNode } from '../studio/state';
import type { FormNode } from '../studio/types';

function boxFaces(
  u1: number,
  v1: number,
  u2: number,
  v2: number,
  front?: readonly [number, number, number, number],
): (BbFace | null)[] {
  return FACE_DIRS.map((dir) => {
    const [a, b, c, d] = dir === 'north' && front ? front : [u1, v1, u2, v2];
    return { u1: a, v1: b, u2: c, v2: d, texture: 0, rotation: 0 };
  });
}

function cube(
  _name: string,
  from: Vec3,
  to: Vec3,
  origin: Vec3,
  faces: (BbFace | null)[],
  rotation: Vec3 = [0, 0, 0],
): BbCube {
  return { from, to, origin, rotation, inflate: 0, faces };
}

function group(name: string, origin: Vec3, cubes: BbCube[], rotation: Vec3 = [0, 0, 0], children: BbGroup[] = []): BbGroup {
  return { name, origin, rotation, cubes, children };
}

/** Lightweight 64×64 SVG data URL with distinct regions for face (0..16), skin/body (16..32), shirt (32..48), legs (48..64). */
function paletteSvg(c: {
  skin: string;
  hair: string;
  eye: string;
  shirt: string;
  pants: string;
  detail?: string;
}): string {
  const svg =
    `<svg xmlns="http://www.w3.org/2000/svg" width="64" height="64" shape-rendering="crispEdges">` +
    // 0..16 x 0..16: head front (with hair, eyes, mouth)
    `<rect x="0" y="0" width="16" height="16" fill="${c.skin}"/>` +
    `<rect x="0" y="0" width="16" height="4" fill="${c.hair}"/>` +
    `<rect x="3" y="6" width="3" height="2" fill="${c.eye}"/>` +
    `<rect x="10" y="6" width="3" height="2" fill="${c.eye}"/>` +
    `<rect x="5" y="11" width="6" height="2" fill="${c.detail ?? c.hair}"/>` +
    // 16..32 x 0..16: skin / head sides
    `<rect x="16" y="0" width="16" height="16" fill="${c.skin}"/>` +
    // 32..48 x 0..16: torso / shirt
    `<rect x="32" y="0" width="16" height="16" fill="${c.shirt}"/>` +
    // 48..64 x 0..16: pants / legs
    `<rect x="48" y="0" width="16" height="16" fill="${c.pants}"/>` +
    `</svg>`;
  return `data:image/svg+xml;utf8,${encodeURIComponent(svg)}`;
}

const HEAD_UV: [number, number, number, number] = [0, 0, 16, 16];
const SKIN_UV = boxFaces(16, 0, 32, 16);
const HEAD_FACES = boxFaces(16, 0, 32, 16, HEAD_UV);
const SHIRT_UV = boxFaces(32, 0, 48, 16);
const PANTS_UV = boxFaces(48, 0, 64, 16);

function makeHumanoidModel(
  _name: string,
  texSource: string,
  opts: { armWidth?: number; legWidth?: number; armForward?: boolean } = {},
): BbModel {
  const aw = opts.armWidth ?? 4;
  const lw = opts.legWidth ?? 4;
  const armRot: Vec3 = opts.armForward ? [-85, 0, 0] : [0, 0, 0];
  return {
    format: 'free',
    textures: [{ source: texSource, uvWidth: 64, uvHeight: 64 }],
    root: group('', [0, 0, 0], [], [0, 0, 0], [
      group('body', [0, 12, 0], [cube('torso', [-4, 12, -2], [4, 24, 2], [0, 12, 0], SHIRT_UV)], [0, 0, 0], [
        group('head', [0, 24, 0], [cube('head', [-4, 24, -4], [4, 32, 4], [0, 24, 0], HEAD_FACES)]),
        group('right_arm', [-4 - aw / 2, 22, 0], [cube('right_arm', [-4 - aw, 12, -aw / 2], [-4, 24, aw / 2], [-4 - aw / 2, 22, 0], SHIRT_UV)], armRot),
        group('left_arm', [4 + aw / 2, 22, 0], [cube('left_arm', [4, 12, -aw / 2], [4 + aw, 24, aw / 2], [4 + aw / 2, 22, 0], SHIRT_UV)], armRot),
      ]),
      group('right_leg', [-2, 12, 0], [cube('right_leg', [-2 - lw / 2, 0, -lw / 2], [-2 + lw / 2, 12, lw / 2], [-2, 12, 0], PANTS_UV)]),
      group('left_leg', [2, 12, 0], [cube('left_leg', [2 - lw / 2, 0, -lw / 2], [2 + lw / 2, 12, lw / 2], [2, 12, 0], PANTS_UV)]),
    ]),
  };
}

function makeCreeperModel(texSource: string): BbModel {
  return {
    format: 'free',
    textures: [{ source: texSource, uvWidth: 64, uvHeight: 64 }],
    root: group('', [0, 0, 0], [], [0, 0, 0], [
      group('body', [0, 6, 0], [cube('torso', [-4, 6, -2], [4, 18, 2], [0, 6, 0], SHIRT_UV)], [0, 0, 0], [
        group('head', [0, 18, 0], [cube('head', [-4, 18, -4], [4, 26, 4], [0, 18, 0], HEAD_FACES)]),
      ]),
      group('leg1', [-2, 6, 4], [cube('leg1', [-4, 0, 2], [0, 6, 6], [-2, 6, 4], PANTS_UV)]),
      group('leg2', [2, 6, 4], [cube('leg2', [0, 0, 2], [4, 6, 6], [2, 6, 4], PANTS_UV)]),
      group('leg3', [-2, 6, -4], [cube('leg3', [-4, 0, -6], [0, 6, -2], [-2, 6, -4], PANTS_UV)]),
      group('leg4', [2, 6, -4], [cube('leg4', [0, 0, -6], [4, 6, -2], [2, 6, -4], PANTS_UV)]),
    ]),
  };
}

function makeVillagerModel(texSource: string): BbModel {
  return {
    format: 'free',
    textures: [{ source: texSource, uvWidth: 64, uvHeight: 64 }],
    root: group('', [0, 0, 0], [], [0, 0, 0], [
      group('body', [0, 12, 0], [cube('robe', [-4, 6, -3], [4, 24, 3], [0, 12, 0], SHIRT_UV)], [0, 0, 0], [
        group('head', [0, 24, 0], [
          cube('head', [-4, 24, -4], [4, 34, 4], [0, 24, 0], HEAD_FACES),
          cube('nose', [-1, 23, -6], [1, 27, -4], [0, 24, 0], SKIN_UV),
        ]),
        group('arms', [0, 21, -2], [cube('arms', [-8, 17, -4], [8, 21, 0], [0, 21, -2], SHIRT_UV)], [-25, 0, 0]),
      ]),
      group('right_leg', [-2, 12, 0], [cube('right_leg', [-4, 0, -2], [0, 12, 2], [-2, 12, 0], PANTS_UV)]),
      group('left_leg', [2, 12, 0], [cube('left_leg', [0, 0, -2], [4, 12, 2], [2, 12, 0], PANTS_UV)]),
    ]),
  };
}

const STEVE_TEX = paletteSvg({ skin: '#c89b7b', hair: '#4a3222', eye: '#3b4a9a', shirt: '#00a8a8', pants: '#3b4596', detail: '#8a5a3c' });
const ALEX_TEX = paletteSvg({ skin: '#d6ab8c', hair: '#c96b2c', eye: '#3a7a3a', shirt: '#5b8c3e', pants: '#5c4632', detail: '#a66b52' });
const ZOMBIE_TEX = paletteSvg({ skin: '#5d8a4b', hair: '#3e5e32', eye: '#1a1a1a', shirt: '#008c8c', pants: '#3b407d', detail: '#2d4724' });
const SKELETON_TEX = paletteSvg({ skin: '#d8d8d0', hair: '#c5c5bc', eye: '#222222', shirt: '#cfcfc6', pants: '#bdbdb3', detail: '#444444' });
const CREEPER_TEX = paletteSvg({ skin: '#4db346', hair: '#3a9434', eye: '#111111', shirt: '#45a63e', pants: '#388c33', detail: '#111111' });
const VILLAGER_TEX = paletteSvg({ skin: '#bd8b6e', hair: '#8c6248', eye: '#2e6b34', shirt: '#7d4e2d', pants: '#59371e', detail: '#6e4733' });

function makeParticleModel(colorA: string, colorB: string): BbModel {
  const tex = paletteSvg({
    skin: colorA,
    hair: colorB,
    eye: '#ffffff',
    shirt: colorA,
    pants: colorB,
    detail: '#ffffff',
  });
  return {
    format: 'free',
    textures: [{ source: tex, uvWidth: 64, uvHeight: 64 }],
    root: group('', [0, 0, 0], [], [0, 0, 0], [
      group('body', [0, 12, 0], [
        cube('p1', [-3, 10, -3], [3, 16, 3], [0, 13, 0], SHIRT_UV, [20, 35, 10]),
        cube('p2', [-7, 17, -2], [-3, 21, 2], [-5, 19, 0], PANTS_UV, [-15, 25, 15]),
        cube('p3', [4, 15, -5], [7, 18, -2], [5, 16, -3], SKIN_UV, [10, -30, 20]),
        cube('p4', [-2, 4, 4], [2, 8, 8], [0, 6, 6], PANTS_UV, [30, 15, -20]),
      ]),
    ]),
  };
}

export const PARTICLE_TEMPLATES: FormNode[] = [
  createFormNode({ id: 'tpl-pt-flame', name: 'Flame', modelType: 'vanilla_mob', modelId: 'particle:flame' }),
  createFormNode({ id: 'tpl-pt-portal', name: 'Portal', modelType: 'vanilla_mob', modelId: 'particle:portal' }),
  createFormNode({ id: 'tpl-pt-heart', name: 'Heart', modelType: 'vanilla_mob', modelId: 'particle:heart' }),
  createFormNode({ id: 'tpl-pt-soul', name: 'Soul Fire', modelType: 'vanilla_mob', modelId: 'particle:soul_fire' }),
  createFormNode({ id: 'tpl-pt-snow', name: 'Snowflake', modelType: 'vanilla_mob', modelId: 'particle:snowflake' }),
];

export const PLAYER_TEMPLATES: FormNode[] = [
  createFormNode({ id: 'tpl-player-steve', name: 'Steve (기본)', modelType: 'player', modelId: 'player' }),
  createFormNode({ id: 'tpl-player-alex', name: 'Alex (슬림)', modelType: 'player', modelId: 'player:Alex' }),
];

export const VANILLA_MOB_TEMPLATES: FormNode[] = [
  createFormNode({ id: 'tpl-mob-zombie', name: '좀비', modelType: 'vanilla_mob', modelId: 'minecraft:zombie' }),
  createFormNode({ id: 'tpl-mob-skeleton', name: '스켈레톤', modelType: 'vanilla_mob', modelId: 'minecraft:skeleton' }),
  createFormNode({ id: 'tpl-mob-creeper', name: '크리퍼', modelType: 'vanilla_mob', modelId: 'minecraft:creeper' }),
  createFormNode({ id: 'tpl-mob-villager', name: '주민', modelType: 'vanilla_mob', modelId: 'minecraft:villager' }),
];

/** Resolves a procedural BbModel for any player or vanilla_mob FormNode. */
export function templateBbModel(form: FormNode): BbModel {
  if (form.modelType === 'player') {
    const slim = form.id.includes('alex') || form.modelId.toLowerCase() === 'player:alex';
    const baseTex = slim ? ALEX_TEX : STEVE_TEX;
    return makeHumanoidModel(form.name, form.textureOverride ?? baseTex, { armWidth: slim ? 3 : 4 });
  }
  switch (form.modelId) {
    case 'minecraft:zombie':
      return makeHumanoidModel('zombie', form.textureOverride ?? ZOMBIE_TEX, { armForward: true });
    case 'minecraft:skeleton':
      return makeHumanoidModel('skeleton', form.textureOverride ?? SKELETON_TEX, { armWidth: 2, legWidth: 2 });
    case 'minecraft:creeper':
      return makeCreeperModel(form.textureOverride ?? CREEPER_TEX);
    case 'minecraft:villager':
      return makeVillagerModel(form.textureOverride ?? VILLAGER_TEX);
    case 'particle:flame':
      return makeParticleModel('#f97316', '#facc15');
    case 'particle:portal':
      return makeParticleModel('#a855f7', '#6366f1');
    case 'particle:heart':
      return makeParticleModel('#ef4444', '#f472b6');
    case 'particle:soul_fire':
      return makeParticleModel('#22d3ee', '#3b82f6');
    case 'particle:snowflake':
      return makeParticleModel('#e0f2fe', '#93c5fd');
    default:
      return makeHumanoidModel(form.name, form.textureOverride ?? STEVE_TEX);
  }
}

/** Converts a FormNode back into a protocol-compatible model ID string for the Minecraft mod. */
export function toProtocolModelId(form: FormNode): string {
  if (form.modelType === 'bbmodel') return `bbmodel:${form.modelId}`;
  if (form.modelType === 'player') return form.modelId.startsWith('player') ? form.modelId : 'player';
  // The mod currently renders player/bbmodel; vanilla mobs fall back to 'player' until vanilla-mob Mixin support is added.
  return 'player';
}
