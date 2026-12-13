import * as THREE from 'three';
import { describe, expect, it } from 'vitest';
import { boneNames, parseBbModel } from './parser';
import { buildSkeleton } from './skeleton';
import { buildSkinBbModelBytes, buildSkinBbModelObject, minecraftSkinBoxFaces } from './skinBbModel';
import { getTestSkinLoadedFile, TEST_SKIN_DATA_URL, TEST_SKIN_MODEL_ID } from './testSkinModel';

describe('skinBbModel (64x64 Minecraft skin spec)', () => {
  it('computes official 64x64 Minecraft skin face UVs', () => {
    // Head base: origin (0,0), size 8x8x8 -> north/front = [8, 8, 16, 16]
    const head = minecraftSkinBoxFaces(0, 0, 8, 8, 8);
    expect(head.north.uv).toEqual([8, 8, 16, 16]);
    expect(head.east.uv).toEqual([0, 8, 8, 16]);
    expect(head.west.uv).toEqual([16, 8, 24, 16]);
    expect(head.south.uv).toEqual([24, 8, 32, 16]);
    expect(head.up.uv).toEqual([16, 8, 8, 0]);
    expect(head.down.uv).toEqual([24, 0, 16, 8]);

    // Right arm base (classic 4px): origin (40,16), size 4x12x4 -> north/front = [44, 20, 48, 32]
    const rarm = minecraftSkinBoxFaces(40, 16, 4, 12, 4);
    expect(rarm.north.uv).toEqual([44, 20, 48, 32]);
  });

  it('builds a valid classic 4px and slim 3px .bbmodel with 7 bones and 12 cubes (1st + 2nd layers)', () => {
    const loaded = getTestSkinLoadedFile();
    expect(loaded.id).toBe(TEST_SKIN_MODEL_ID);
    expect(loaded.model.textures.length).toBe(1);
    expect(loaded.model.textures[0].uvWidth).toBe(64);
    expect(loaded.model.textures[0].uvHeight).toBe(64);
    expect(loaded.model.textures[0].source).toBe(TEST_SKIN_DATA_URL);

    const names = boneNames(loaded.model.root);
    expect(names).toEqual(['root', 'body', 'head', 'right_arm', 'left_arm', 'right_leg', 'left_leg']);

    // Verify skeleton builds in Three.js with all 7 bones and 12 meshes
    const skel = buildSkeleton(loaded.model, [new THREE.MeshBasicMaterial()]);
    expect(skel.bones.map((b) => b.name)).toEqual(names);
    let meshCount = 0;
    skel.object.traverse((o) => {
      if (o instanceof THREE.Mesh) meshCount++;
    });
    expect(meshCount).toBe(12);
    skel.dispose();

    // Slim 3px variant narrows arm width to 3px
    const slimBytes = buildSkinBbModelBytes(TEST_SKIN_DATA_URL, { name: 'alex_slim', slim: true });
    const slimParsed = parseBbModel(new TextDecoder().decode(slimBytes));
    const bodyGroup = slimParsed.root.children[0].children[0];
    const rarmGroup = bodyGroup.children.find((g) => g.name === 'right_arm')!;
    expect(rarmGroup.cubes[0].to[0] - rarmGroup.cubes[0].from[0]).toBe(3);

    const raw = buildSkinBbModelObject(TEST_SKIN_DATA_URL, { slim: false });
    expect((raw.elements as unknown[]).length).toBe(12);
  });
});
