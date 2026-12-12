import { describe, expect, it } from 'vitest';
import fixture from '../../../docs/fixtures/arm_rig.bbmodel?raw';
import { loadedFileFromBytes } from '../bbmodel/loadFile';
import { IDENTITY_BONE, Target } from '../protocol/packets';
import { emptyCameraTrack, setCameraInterp, setCameraKey } from '../timeline/camera';
import { emptyTimeline, setInterpolation, setKey } from '../timeline/model';
import { loadProject, ProjectError, saveProject, type Project } from './project';
import { crc32, readZip, writeZip } from './zip';

const utf8 = new TextEncoder();
const text = (b: Uint8Array | undefined) => new TextDecoder().decode(b);

describe('zip', () => {
  it('computes the standard CRC-32', () => {
    expect(crc32(utf8.encode('123456789'))).toBe(0xcbf43926);
    expect(crc32(new Uint8Array(0))).toBe(0);
  });

  it('round-trips stored and deflated entries with UTF-8 names', async () => {
    const big = utf8.encode('{"a":1}'.repeat(5000));
    for (const deflate of [false, true]) {
      const zip = await writeZip(
        [
          { name: 'project.json', data: big },
          { name: 'models/모델.bbmodel', data: utf8.encode('x') },
          { name: 'empty', data: new Uint8Array(0) },
        ],
        { deflate },
      );
      if (deflate) expect(zip.length).toBeLessThan(big.length / 10);
      const files = await readZip(zip);
      expect([...files.keys()]).toEqual(['project.json', 'models/모델.bbmodel', 'empty']);
      expect(files.get('project.json')).toEqual(big);
      expect(text(files.get('models/모델.bbmodel'))).toBe('x');
    }
  });

  it('rejects non-zips and corrupted data', async () => {
    await expect(readZip(utf8.encode('not a zip at all, definitely not'))).rejects.toThrow(/ZIP/);
    const zip = await writeZip([{ name: 'a.txt', data: utf8.encode('hello hello hello') }], { deflate: false });
    zip[30 + 'a.txt'.length] ^= 0xff; // flip a payload byte
    await expect(readZip(zip)).rejects.toThrow(/CRC/);
  });

  it('never inflates past the declared size', async () => {
    const zip = await writeZip([{ name: 'bomb', data: new Uint8Array(200_000) }], { deflate: true });
    // lie in both headers: claim 10 bytes uncompressed
    const view = new DataView(zip.buffer);
    view.setUint32(22, 10, true);
    const central = zip.length - 22 - (46 + 4);
    view.setUint32(central + 24, 10, true);
    await expect(readZip(zip)).rejects.toThrow();
  });
});

function sampleProject(): Project {
  const model = loadedFileFromBytes('arm_rig', 'arm_rig.bbmodel', utf8.encode(fixture));
  let timeline = setKey(emptyTimeline(), 'arm', 0, { ...IDENTITY_BONE, rx: 10 });
  timeline = setKey(timeline, 'arm', 40, { ...IDENTITY_BONE, rx: -30, py: 2 });
  timeline = setInterpolation(timeline, 'arm', 0, { interp: 'bezier', bezier: [0.34, 1.56, 0.64, 1] });
  let camera = setCameraKey(emptyCameraTrack(), 0, { x: 100.25, y: 70, z: -3, yaw: 170, pitch: 10, roll: 0, fov: 70 }, 120);
  camera = setCameraKey(camera, 60, { x: 104, y: 71.5, z: 2, yaw: -160, pitch: -5, roll: 12, fov: 50 }, 120);
  camera = setCameraInterp(camera, 0, { interp: 'bezier' });
  return {
    name: '테스트 샷',
    models: [model],
    activeModel: 'arm_rig',
    target: Target.PLAYER,
    selectedBone: 'arm',
    timeline,
    camera: { ...camera, smooth: false },
    cameraEnabled: true,
    pose: { arm: { ...IDENTITY_BONE, rx: 5 }, hand: { ...IDENTITY_BONE, sz: 2 } },
  };
}

describe('.mcstudio project', () => {
  it('saves a ZIP with project.json and the original .bbmodel bytes', async () => {
    const files = await readZip(await saveProject(sampleProject(), new Date('2026-12-12T00:00:00Z')));
    expect(text(files.get('models/arm_rig.bbmodel'))).toBe(fixture);
    const json = JSON.parse(text(files.get('project.json')));
    expect(json).toMatchObject({ format: 'mcstudio-project', version: 1, savedAt: '2026-12-12T00:00:00.000Z', name: '테스트 샷' });
    expect(json.models).toEqual([{ id: 'arm_rig', fileName: 'arm_rig.bbmodel', path: 'models/arm_rig.bbmodel' }]);
  });

  it('round-trips the whole scene', async () => {
    const original = sampleProject();
    const loaded = await loadProject(await saveProject(original));
    expect(loaded.models[0].data).toEqual(original.models[0].data);
    expect(loaded.models[0].model.root.children.length).toBe(original.models[0].model.root.children.length);
    const { models: _a, ...rest } = loaded;
    const { models: _b, ...expected } = original;
    expect(rest).toEqual(expected);
  });

  it('reports what is wrong with a bad project', async () => {
    const zipWith = async (json: unknown, extra: { name: string; data: Uint8Array }[] = []) =>
      writeZip([{ name: 'project.json', data: utf8.encode(JSON.stringify(json)) }, ...extra]);
    const base = { format: 'mcstudio-project', version: 1 };

    await expect(loadProject(utf8.encode('{}'))).rejects.toThrow(ProjectError);
    await expect(loadProject(await writeZip([{ name: 'x', data: utf8.encode('1') }]))).rejects.toThrow(/project.json/);
    await expect(loadProject(await zipWith({ format: 'other' }))).rejects.toThrow(/MC-Studio/);
    await expect(loadProject(await zipWith({ ...base, version: 2 }))).rejects.toThrow(/v2/);
    await expect(loadProject(await zipWith({ ...base, models: [{ id: 'gone' }] }))).rejects.toThrow(/models\/gone\.bbmodel/);
    await expect(loadProject(await zipWith({ ...base, models: [{ id: '../x' }] }))).rejects.toThrow(/모델 id/);
    await expect(
      loadProject(await zipWith({ ...base, models: [{ id: 'm' }] }, [{ name: 'models/m.bbmodel', data: utf8.encode('{oops') }])),
    ).rejects.toThrow(/모델 m/);
    await expect(
      loadProject(await zipWith({ ...base, timeline: { tracks: [{ bone: 'a b', keys: [] }] } })),
    ).rejects.toThrow(/본 이름/);
    await expect(
      loadProject(await zipWith({ ...base, camera: { keys: [{ frame: 0, pose: { x: 0, y: 0, z: 0, yaw: 0, pitch: 0, fov: 0 } }] } })),
    ).rejects.toThrow(/fov/);
    await expect(
      loadProject(await zipWith({ ...base, timeline: { tracks: [{ bone: 'a', keys: [{ frame: 0, value: { rx: 'NaN' } }] }] } })),
    ).rejects.toThrow(/rx/);
  });

  it('fills defaults, sorts keys and stretches the length to the last key', async () => {
    const json = {
      format: 'mcstudio-project',
      version: 1,
      timeline: { length: 10, tracks: [{ bone: 'a', keys: [{ frame: 30, value: { rx: 1 } }, { frame: 5, value: {} }] }] },
      camera: { keys: [{ frame: 50, pose: { x: 1, y: 2, z: 3, yaw: 190, pitch: 0, fov: 70 } }] },
    };
    const p = await loadProject(await writeZip([{ name: 'project.json', data: utf8.encode(JSON.stringify(json)) }]));
    expect(p.timeline.fps).toBe(30);
    expect(p.timeline.tracks[0].keys.map((k) => k.frame)).toEqual([5, 30]);
    expect(p.timeline.tracks[0].keys[0].value).toEqual(IDENTITY_BONE);
    expect(p.timeline.length).toBe(50);
    expect(p.camera.keys[0].pose.yaw).toBeCloseTo(-170);
    expect(p.camera.smooth).toBe(true);
    expect(p).toMatchObject({ models: [], activeModel: null, target: Target.SELECTED, cameraEnabled: false, pose: {} });
  });
});
