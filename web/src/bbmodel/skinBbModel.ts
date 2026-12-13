// Generates a standard Blockbench 4/5 `.bbmodel` matching Minecraft's official 64×64 player skin UV specification,
// including all 6 base limbs + 6 second-layer overlay cubes (hat, jacket, sleeves, pants) and a natural animation
// bone hierarchy (`root` -> `body` -> `head`, `right_arm`, `left_arm`, plus `right_leg`, `left_leg`).
// Follows `docs/bbmodel.md` coordinate & UV rules so Java (BbModelRenderer), Web (Three.js), and Blockbench match 1:1.

export interface SkinBbModelOptions {
  name?: string;
  /** true = Alex slim 3px arms; false (default) = Steve classic 4px arms. */
  slim?: boolean;
}

interface RawFace {
  uv: [number, number, number, number];
  texture: number;
}

interface RawCube {
  name: string;
  uuid: string;
  from: [number, number, number];
  to: [number, number, number];
  origin: [number, number, number];
  rotation: [number, number, number];
  inflate: number;
  box_uv: false;
  faces: {
    north: RawFace;
    east: RawFace;
    south: RawFace;
    west: RawFace;
    up: RawFace;
    down: RawFace;
  };
}

interface RawOutlinerGroup {
  name: string;
  uuid: string;
  origin: [number, number, number];
  rotation: [number, number, number];
  children: Array<string | RawOutlinerGroup>;
}

/**
 * Computes exact per-face UV rectangles in 64×64 Minecraft skin coordinates for a box at texture origin `(u, v)`
 * with pixel dimensions `(w, h, d)`, matching `docs/bbmodel.md` and `web/src/bbmodel/mesh.ts` corner ordering.
 */
export function minecraftSkinBoxFaces(u: number, v: number, w: number, h: number, d: number): RawCube['faces'] {
  return {
    east: { uv: [u, v + d, u + d, v + d + h], texture: 0 },
    north: { uv: [u + d, v + d, u + d + w, v + d + h], texture: 0 },
    west: { uv: [u + d + w, v + d, u + 2 * d + w, v + d + h], texture: 0 },
    south: { uv: [u + 2 * d + w, v + d, u + 2 * d + 2 * w, v + d + h], texture: 0 },
    // `up` corners in mesh.ts start at front-left (x1, y2, z1) -> front-right -> back-right -> back-left
    up: { uv: [u + d + w, v + d, u + d, v], texture: 0 },
    // `down` corners in mesh.ts start at back-left (x1, y1, z2) -> back-right -> front-right -> front-left
    down: { uv: [u + d + 2 * w, v, u + d + w, v + d], texture: 0 },
  };
}

function makeCube(
  id: string,
  name: string,
  from: [number, number, number],
  to: [number, number, number],
  origin: [number, number, number],
  u: number,
  v: number,
  w: number,
  h: number,
  d: number,
  inflate = 0,
): RawCube {
  return {
    name,
    uuid: id,
    from,
    to,
    origin,
    rotation: [0, 0, 0],
    inflate,
    box_uv: false,
    faces: minecraftSkinBoxFaces(u, v, w, h, d),
  };
}

/**
 * Builds a complete Blockbench `.bbmodel` JSON object embedding `skinDataUrl` (`data:image/png;base64,...`).
 */
export function buildSkinBbModelObject(skinDataUrl: string, options: SkinBbModelOptions = {}): Record<string, unknown> {
  const name = options.name?.trim() || 'mc_skin_player';
  const slim = Boolean(options.slim);
  const armW = slim ? 3 : 4;
  const rArmToX = 4 + armW;
  const lArmFromX = -4 - armW;

  const elements: RawCube[] = [
    // Head + Hat overlay
    makeCube('c-head', 'head', [-4, 24, -4], [4, 32, 4], [0, 24, 0], 0, 0, 8, 8, 8, 0),
    makeCube('c-hat', 'hat', [-4, 24, -4], [4, 32, 4], [0, 24, 0], 32, 0, 8, 8, 8, 0.5),

    // Body + Jacket overlay
    makeCube('c-body', 'body', [-4, 12, -2], [4, 24, 2], [0, 24, 0], 16, 16, 8, 12, 4, 0),
    makeCube('c-jacket', 'jacket', [-4, 12, -2], [4, 24, 2], [0, 24, 0], 16, 32, 8, 12, 4, 0.25),

    // Right Arm (+X when facing -Z) + Right Sleeve overlay
    makeCube('c-rarm', 'right_arm', [4, 12, -2], [rArmToX, 24, 2], [5, 22, 0], 40, 16, armW, 12, 4, 0),
    makeCube('c-rsleeve', 'right_sleeve', [4, 12, -2], [rArmToX, 24, 2], [5, 22, 0], 40, 32, armW, 12, 4, 0.25),

    // Left Arm (-X when facing -Z) + Left Sleeve overlay
    makeCube('c-larm', 'left_arm', [lArmFromX, 12, -2], [-4, 24, 2], [-5, 22, 0], 32, 48, armW, 12, 4, 0),
    makeCube('c-lsleeve', 'left_sleeve', [lArmFromX, 12, -2], [-4, 24, 2], [-5, 22, 0], 48, 48, armW, 12, 4, 0.25),

    // Right Leg (+X) + Right Pants overlay
    makeCube('c-rleg', 'right_leg', [-0.1, 0, -2], [3.9, 12, 2], [1.9, 12, 0], 0, 16, 4, 12, 4, 0),
    makeCube('c-rpants', 'right_pants', [-0.1, 0, -2], [3.9, 12, 2], [1.9, 12, 0], 0, 32, 4, 12, 4, 0.25),

    // Left Leg (-X) + Left Pants overlay
    makeCube('c-lleg', 'left_leg', [-3.9, 0, -2], [0.1, 12, 2], [-1.9, 12, 0], 16, 48, 4, 12, 4, 0),
    makeCube('c-lpants', 'left_pants', [-3.9, 0, -2], [0.1, 12, 2], [-1.9, 12, 0], 0, 48, 4, 12, 4, 0.25),
  ];

  const outliner: RawOutlinerGroup[] = [
    {
      name: 'root',
      uuid: 'g-root',
      origin: [0, 0, 0],
      rotation: [0, 0, 0],
      children: [
        {
          name: 'body',
          uuid: 'g-body',
          origin: [0, 12, 0],
          rotation: [0, 0, 0],
          children: [
            'c-body',
            'c-jacket',
            {
              name: 'head',
              uuid: 'g-head',
              origin: [0, 24, 0],
              rotation: [0, 0, 0],
              children: ['c-head', 'c-hat'],
            },
            {
              name: 'right_arm',
              uuid: 'g-rarm',
              origin: [5, 22, 0],
              rotation: [0, 0, 0],
              children: ['c-rarm', 'c-rsleeve'],
            },
            {
              name: 'left_arm',
              uuid: 'g-larm',
              origin: [-5, 22, 0],
              rotation: [0, 0, 0],
              children: ['c-larm', 'c-lsleeve'],
            },
          ],
        },
        {
          name: 'right_leg',
          uuid: 'g-rleg',
          origin: [1.9, 12, 0],
          rotation: [0, 0, 0],
          children: ['c-rleg', 'c-rpants'],
        },
        {
          name: 'left_leg',
          uuid: 'g-lleg',
          origin: [-1.9, 12, 0],
          rotation: [0, 0, 0],
          children: ['c-lleg', 'c-lpants'],
        },
      ],
    },
  ];

  return {
    meta: {
      format_version: '4.10',
      model_format: 'bedrock',
      box_uv: false,
    },
    name,
    model_identifier: name,
    resolution: { width: 64, height: 64 },
    elements,
    outliner,
    textures: [
      {
        id: '0',
        name: `${name}.png`,
        uuid: 't-skin',
        width: 64,
        height: 64,
        uv_width: 64,
        uv_height: 64,
        source: skinDataUrl,
      },
    ],
  };
}

/** Serializes a 64×64 Minecraft skin `.bbmodel` as UTF-8 bytes ready for `loadedFileFromBytes` or disk export. */
export function buildSkinBbModelBytes(skinDataUrl: string, options: SkinBbModelOptions = {}): Uint8Array<ArrayBuffer> {
  const json = JSON.stringify(buildSkinBbModelObject(skinDataUrl, options), null, 2);
  return new TextEncoder().encode(json) as Uint8Array<ArrayBuffer>;
}
