import { describe, expect, it } from 'vitest';
import { parseBobj, serializeBobjAsBbModelBytes } from './bobjParser';
import { loadedFileFromBytes, modelIdFromFileName } from './loadFile';
import { boneNames, parseBbModel } from './parser';

const SAMPLE_BOBJ = `
# BBS sample character .bobj
o steve
v -0.25 1.5 -0.25
vw head 1.0
v 0.25 1.5 -0.25
vw head 1.0
v 0.25 2.0 -0.25
vw head 1.0
v -0.25 2.0 -0.25
vw head 1.0

v -0.25 0.75 -0.125
vw body 0.9
vw head 0.1
v 0.25 0.75 -0.125
vw body 1.0
v 0.25 1.5 -0.125
vw body 1.0

vt 0.125 0.875
vt 0.25 0.875
vt 0.25 0.75
vt 0.125 0.75
vn 0 0 -1

arm_name Armature
arm_bone body None 0 0.75 0 0 1.5 0
arm_bone head body 0 1.5 0 0 2.0 0

f 1/1/1 2/2/1 3/3/1 4/4/1
f 5/1/1 6/2/1 7/3/1
`;

describe('BBS .bobj parser & loader', () => {
  it('parses arm_bone hierarchy, vertex weights, quads, triangles, and flipped UVs', () => {
    const model = parseBobj(SAMPLE_BOBJ);
    expect(model.format).toBe('bobj');
    expect(boneNames(model.root)).toEqual(['body', 'head']);

    const body = model.root.children[0];
    expect(body.name).toBe('body');
    expect(body.origin).toEqual([0, 12, 0]); // 0.75 * 16
    expect(body.rawFaces?.length).toBe(1);

    const head = body.children[0];
    expect(head.name).toBe('head');
    expect(head.origin).toEqual([0, 24, 0]); // 1.5 * 16
    expect(head.rawFaces?.length).toBe(1);
    // vt (0.125, 0.875) -> flipped v = 0.125
    expect(head.rawFaces![0].uv[0]).toBeCloseTo(0.125, 4);
    expect(head.rawFaces![0].uv[1]).toBeCloseTo(0.125, 4);
  });

  it('round-trips through bbmodel JSON serialization and loadedFileFromBytes', () => {
    const model = parseBobj(SAMPLE_BOBJ);
    const bytes = serializeBobjAsBbModelBytes('steve', model);
    const reparsed = parseBbModel(new TextDecoder().decode(bytes));
    expect(boneNames(reparsed.root)).toEqual(['body', 'head']);
    expect(reparsed.root.children[0].rawFaces?.length).toBe(1);
    expect(reparsed.root.children[0].children[0].rawFaces?.length).toBe(1);

    const loaded = loadedFileFromBytes(
      modelIdFromFileName('steve.bobj'),
      'steve.bobj',
      new TextEncoder().encode(SAMPLE_BOBJ) as Uint8Array<ArrayBuffer>,
    );
    expect(loaded.id).toBe('steve');
    expect(boneNames(loaded.model.root)).toEqual(['body', 'head']);
    // loaded.data is JSON ready for UPLOAD_MODEL
    expect(new TextDecoder().decode(loaded.data).startsWith('{')).toBe(true);
  });
});
