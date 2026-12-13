import { describe, expect, it } from 'vitest';
import { setBbsKey } from '../studio/bbsEvaluator';
import { createActor, createCameraClip } from '../studio/state';
import type { TimelineClip } from '../studio/types';
import { EASE_IN_OUT } from './model';
import { emptyCameraTrack, setCameraKey } from './camera';
import {
  applyCameraShake,
  computeClipEnvelope,
  evaluateCameraClip,
  evaluateCameraSequence,
  findActiveClipAtFrame,
  lookAtAngles,
  sampleFovTrack,
  sceneToWorld,
  type ActorId,
  type WorldTransform,
} from './cameraEvaluator';
import { worldToScene } from './camera';

describe('cameraEvaluator', () => {
  it('sceneToWorld is the exact inverse of worldToScene', () => {
    const frame = { origin: [10.5, 64, -3.25] as [number, number, number], bodyYaw: 37 };
    const world: [number, number, number] = [14.2, 66.5, 2.1];
    const scene = worldToScene(frame, world);
    const back = sceneToWorld(frame, scene);
    expect(back[0]).toBeCloseTo(world[0], 6);
    expect(back[1]).toBeCloseTo(world[1], 6);
    expect(back[2]).toBeCloseTo(world[2], 6);
  });

  it('lookAtAngles matches Minecraft camera conventions (0=South +Z, 90=West -X, +pitch=down)', () => {
    expect(lookAtAngles([0, 0, 0], [0, 0, 5])).toEqual({ yaw: 0, pitch: 0 });
    expect(lookAtAngles([0, 0, 0], [-5, 0, 0]).yaw).toBeCloseTo(90, 4);
    expect(lookAtAngles([0, 0, 0], [0, -5, 5]).pitch).toBeCloseTo(45, 4);
  });

  it('evaluates idle mode by holding the first keyframe', () => {
    let track = emptyCameraTrack();
    track = setCameraKey(track, 0, { x: 1, y: 2, z: 3, yaw: 10, pitch: 5, roll: 15, fov: 50 }, 120);
    track = setCameraKey(track, 60, { x: 9, y: 9, z: 9, yaw: 90, pitch: 0, roll: 0, fov: 90 }, 120);
    const clip = createCameraClip({ mode: 'idle', transformTrack: track });
    const pose = evaluateCameraClip(clip, 30, 30, { anchor: null, actors: [createActor()] });
    expect(pose).toMatchObject({ x: 1, y: 2, z: 3, yaw: 10, pitch: 5, roll: 15, fov: 50 });
  });

  it('evaluates look_at mode by aiming at the target actor head + localOffset', () => {
    const actor = createActor();
    let track = emptyCameraTrack();
    // Place camera 5 blocks south of actor head (y = 1.5), looking north (-Z => yaw 180)
    track = setCameraKey(track, 0, { x: 0, y: 1.5, z: 5, yaw: 0, pitch: 0, roll: 5, fov: 60 }, 120);
    const clip = createCameraClip({
      mode: 'look_at',
      targetActorId: actor.id,
      targetBone: 'head',
      localOffset: [0, 0, 0],
      transformTrack: track,
    });
    const pose = evaluateCameraClip(clip, 0, 30, { anchor: { x: 0, y: 0, z: 0, bodyYaw: 0 }, actors: [actor] });
    expect(pose.yaw).toBeCloseTo(180, 3);
    expect(pose.pitch).toBeCloseTo(0, 3);
    expect(pose.roll).toBeCloseTo(5, 3);
    expect(pose.fov).toBeCloseTo(60, 3);
  });

  it('evaluates first_person mode from actor head bone world transform + localOffset', () => {
    const actor = createActor();
    const clip = createCameraClip({
      mode: 'first_person',
      targetActorId: actor.id,
      targetBone: 'head',
      localOffset: [0, 0.2, 0],
    });
    const pose = evaluateCameraClip(clip, 0, 30, { anchor: { x: 10, y: 64, z: -5, bodyYaw: 0 }, actors: [actor] });
    // head pivot is y = 1.5 + localOffset 0.2 = 1.7 above anchor (64)
    expect(pose.x).toBeCloseTo(10, 4);
    expect(pose.y).toBeCloseTo(65.7, 4);
    expect(pose.z).toBeCloseTo(-5, 4);
    expect(pose.yaw).toBeCloseTo(0, 3);
    expect(pose.pitch).toBeCloseTo(0, 3);
  });

  it('evaluates orbit mode around the target bone at the configured radius', () => {
    const actor = createActor();
    const clip = createCameraClip({
      mode: 'orbit',
      targetActorId: actor.id,
      targetBone: 'head',
      localOffset: [0, 0, 0],
      orbitRadius: 4,
      orbitSpeed: 90,
      orbitElevation: 0,
      orbitStartYaw: 0,
    });
    // At frame 0 (theta = 0): cam at (0, 1.5, 4) looking north (yaw 180)
    const p0 = evaluateCameraClip(clip, 0, 30, { anchor: { x: 0, y: 0, z: 0, bodyYaw: 0 }, actors: [actor] });
    expect(p0.x).toBeCloseTo(0, 4);
    expect(p0.z).toBeCloseTo(4, 4);
    expect(p0.yaw).toBeCloseTo(180, 3);
    // At frame 30 (1 sec => theta = 90 deg): cam at (4, 1.5, 0) looking west (yaw 90)
    const p1 = evaluateCameraClip(clip, 30, 30, { anchor: { x: 0, y: 0, z: 0, bodyYaw: 0 }, actors: [actor] });
    expect(p1.x).toBeCloseTo(4, 4);
    expect(p1.z).toBeCloseTo(0, 4);
    expect(p1.yaw).toBeCloseTo(90, 3);
  });

  it('applies deterministic procedural camera shake when enabled', () => {
    const base = { x: 0, y: 2, z: 0, yaw: 0, pitch: 0, roll: 0, fov: 70 };
    const shake = { enabled: true, amplitude: 1, frequency: 8, seed: 42 };
    const a = applyCameraShake(base, shake, 0.37);
    const b = applyCameraShake(base, shake, 0.37);
    expect(a).toEqual(b);
    expect(a.x !== base.x || a.yaw !== base.yaw).toBe(true);
    expect(applyCameraShake(base, { ...shake, enabled: false }, 0.37)).toEqual(base);
  });

  it('selects the active cut across multi-cut sequences', () => {
    const c1 = createCameraClip({ id: 'c1', startFrame: 0, duration: 60 });
    const c2 = createCameraClip({ id: 'c2', startFrame: 60, duration: 60 });
    expect(findActiveClipAtFrame([c1, c2], 0)?.id).toBe('c1');
    expect(findActiveClipAtFrame([c1, c2], 59)?.id).toBe('c1');
    expect(findActiveClipAtFrame([c1, c2], 60)?.id).toBe('c2');
    const res = evaluateCameraSequence([c1, c2], 75, 30, { anchor: null, actors: [createActor()] });
    expect(res?.clip.id).toBe('c2');
    expect(res?.localFrame).toBe(15);
  });

  it('evaluates fovTrack (linear and bezier) before compositing effect clips', () => {
    let track = emptyCameraTrack();
    track = setCameraKey(track, 0, { x: 0, y: 2, z: 5, yaw: 180, pitch: 0, roll: 0, fov: 70 }, 120);
    const clip = createCameraClip({
      transformTrack: track,
      fovTrack: [
        { frame: 0, fov: 60, interp: 'linear', bezier: EASE_IN_OUT },
        { frame: 20, fov: 40, interp: 'bezier', bezier: EASE_IN_OUT },
        { frame: 40, fov: 80, interp: 'linear', bezier: EASE_IN_OUT },
      ],
    });
    expect(sampleFovTrack(clip.fovTrack, 10)).toBeCloseTo(50, 4);
    expect(sampleFovTrack(clip.fovTrack, 30)).toBeCloseTo(60, 4);

    const zoomClip: TimelineClip = {
      id: 'fx-zoom',
      type: 'zoom',
      name: 'Zoom',
      layer: 0,
      startFrame: 0,
      duration: 40,
      params: { fovOffset: -10, fadeIn: 0, fadeOut: 0, ease: 'linear', dollyZoom: false },
    };
    // At frame 10: fovTrack gives 50, then Zoom adds -10 -> 40
    const pose = evaluateCameraClip(clip, 10, 30, {
      anchor: null,
      actors: [createActor()],
      timelineClips: [zoomClip],
    });
    expect(pose.fov).toBeCloseTo(40, 4);
  });

  it('computes fade-in / hold / fade-out envelope including overlap scaling', () => {
    expect(computeClipEnvelope(0, 40, 10, 10, 'linear')).toBeCloseTo(0, 6);
    expect(computeClipEnvelope(5, 40, 10, 10, 'linear')).toBeCloseTo(0.5, 6);
    expect(computeClipEnvelope(20, 40, 10, 10, 'linear')).toBeCloseTo(1, 6);
    expect(computeClipEnvelope(35, 40, 10, 10, 'linear')).toBeCloseTo(0.5, 6);
    expect(computeClipEnvelope(40, 40, 10, 10, 'linear')).toBeCloseTo(0, 6);
    // fadeIn + fadeOut > duration -> scaled proportionally (peak at midpoint = 1)
    expect(computeClipEnvelope(10, 20, 20, 20, 'linear')).toBeCloseTo(1, 6);
  });

  it('applies Zoom clip with Dolly Zoom (Vertigo) distance compensation', () => {
    let track = emptyCameraTrack();
    // Facing +Z (yaw = 0, pitch = 0), base FOV = 70
    track = setCameraKey(track, 0, { x: 0, y: 2, z: 0, yaw: 0, pitch: 0, roll: 0, fov: 70 }, 120);
    const clip = createCameraClip({ transformTrack: track });
    const zoomClip: TimelineClip = {
      id: 'fx-dolly',
      type: 'zoom',
      name: 'Vertigo',
      layer: 0,
      startFrame: 0,
      duration: 40,
      params: { fovOffset: -30, fadeIn: 0, fadeOut: 0, ease: 'linear', dollyZoom: true, dollyDistance: 4 },
    };
    const pose = evaluateCameraClip(clip, 20, 30, {
      anchor: null,
      actors: [createActor()],
      timelineClips: [zoomClip],
    });
    // Narrower FOV (70 -> 40) pulls camera backward along -Z to keep subject at 4m same apparent size
    expect(pose.fov).toBeCloseTo(40, 4);
    const expectedD1 = 4 * (Math.tan((70 * Math.PI) / 360) / Math.tan((40 * Math.PI) / 360));
    expect(pose.z).toBeCloseTo(4 - expectedD1, 4);
    expect(pose.z).toBeLessThan(0);
  });

  it('applies Shake clip deterministically with fade envelope', () => {
    let track = emptyCameraTrack();
    track = setCameraKey(track, 0, { x: 0, y: 2, z: 0, yaw: 0, pitch: 0, roll: 0, fov: 70 }, 120);
    const clip = createCameraClip({ transformTrack: track });
    const shakeClip: TimelineClip = {
      id: 'fx-shake',
      type: 'shake',
      name: 'Impact',
      layer: 0,
      startFrame: 10,
      duration: 30,
      params: { amplitude: 1.2, frequency: 10, seed: 7, fadeIn: 5, fadeOut: 5, ease: 'linear' },
    };
    // At frame 10 (localFrame 0, fadeIn = 5 -> envelope 0): no displacement
    const atStart = evaluateCameraClip(clip, 10, 30, {
      anchor: null,
      actors: [createActor()],
      timelineClips: [shakeClip],
    });
    expect(atStart.x).toBeCloseTo(0, 6);
    expect(atStart.roll).toBeCloseTo(0, 6);
    // At frame 25 (mid-clip, envelope 1): deterministic displacement
    const midA = evaluateCameraClip(clip, 25, 30, {
      anchor: null,
      actors: [createActor()],
      timelineClips: [shakeClip],
    });
    const midB = evaluateCameraClip(clip, 25, 30, {
      anchor: null,
      actors: [createActor()],
      timelineClips: [shakeClip],
    });
    expect(midA).toEqual(midB);
    expect(midA.x !== 0 || midA.roll !== 0 || midA.yaw !== 0).toBe(true);
  });

  it('composites Movement (layer 0) before Tracker (layer 1) in ascending layer order', () => {
    const actor = createActor({ id: 'hero' });
    let track = emptyCameraTrack();
    // Base camera at (0, 1.5, 5) facing +Z (yaw 0)
    track = setCameraKey(track, 0, { x: 0, y: 1.5, z: 5, yaw: 0, pitch: 0, roll: 0, fov: 70 }, 120);
    const clip = createCameraClip({ transformTrack: track });

    // Layer 0: World movement shifts camera by (-5, 0, -5) -> arrives at (-5, 1.5, 0)
    const moveClip: TimelineClip = {
      id: 'fx-move',
      type: 'movement',
      name: 'Truck',
      layer: 0,
      startFrame: 0,
      duration: 60,
      params: { offsetX: -5, offsetY: 0, offsetZ: -5, space: 'world', fadeIn: 0, fadeOut: 0, ease: 'linear' },
    };
    // Layer 1: Tracker aims at actor head at (0, 1.5, 0) from the moved position (-5, 1.5, 0) -> East (+X => yaw -90)
    const trackerClip: TimelineClip = {
      id: 'fx-track',
      type: 'tracker',
      name: 'Track Hero',
      layer: 1,
      startFrame: 0,
      duration: 60,
      params: { targetActorId: 'hero', targetBone: 'head', strength: 1, fadeIn: 0, fadeOut: 0, ease: 'linear' },
    };

    // Pass unsorted array [trackerClip, moveClip] to verify layer sorting
    const pose = evaluateCameraClip(clip, 20, 30, {
      anchor: { x: 0, y: 0, z: 0, bodyYaw: 0 },
      actors: [actor],
      timelineClips: [trackerClip, moveClip],
    });
    expect(pose.x).toBeCloseTo(-5, 4);
    expect(pose.z).toBeCloseTo(0, 4);
    expect(pose.yaw).toBeCloseTo(-90, 3);
    expect(pose.pitch).toBeCloseTo(0, 3);
  });

  it('tracks distinct actors independently via Map<ActorId, WorldTransform> in look_at, orbit, first_person, and tracker', () => {
    const actorA = createActor({ id: 'actor-a', name: 'Hero A' });
    const actorB = createActor({ id: 'actor-b', name: 'Hero B' });
    const actorTransforms = new Map<ActorId, WorldTransform>([
      ['actor-a', { x: 0, y: 64, z: 0, yaw: 0, pitch: 0, bodyYaw: 0, scaleX: 1, scaleY: 1, scaleZ: 1 }],
      ['actor-b', { x: 10, y: 64, z: -5, yaw: 90, pitch: 0, bodyYaw: 90, scaleX: 1, scaleY: 2, scaleZ: 1 }],
    ]);

    // 1. Look-At targeting actor-b (head at y = 64 + 1.5 * scaleY(2) = 67) from camera at (10, 67, 0) -> looks North (-Z, yaw 180)
    let track = emptyCameraTrack();
    track = setCameraKey(track, 0, { x: 10, y: 67, z: 0, yaw: 0, pitch: 0, roll: 0, fov: 65 }, 120);
    const lookAtB = createCameraClip({
      mode: 'look_at',
      targetActorId: 'actor-b',
      targetBone: 'head',
      localOffset: [0, 0, 0],
      transformTrack: track,
    });
    const pLook = evaluateCameraClip(lookAtB, 0, 30, {
      actorTransforms,
      anchor: { x: 0, y: 64, z: 0, bodyYaw: 0 }, // intentionally points at actor-a to verify map takes precedence
      actors: [actorA, actorB],
    });
    expect(pLook.yaw).toBeCloseTo(180, 3);
    expect(pLook.pitch).toBeCloseTo(0, 3);

    // 2. Orbit targeting actor-b centers around (10, 67, -5)
    const orbitB = createCameraClip({
      mode: 'orbit',
      targetActorId: 'actor-b',
      targetBone: 'head',
      localOffset: [0, 0, 0],
      orbitRadius: 4,
      orbitSpeed: 0,
      orbitElevation: 0,
      orbitStartYaw: 0,
    });
    const pOrbit = evaluateCameraClip(orbitB, 0, 30, { actorTransforms, actors: [actorA, actorB] });
    expect(pOrbit.x).toBeCloseTo(10, 4);
    expect(pOrbit.y).toBeCloseTo(67, 4);
    expect(pOrbit.z).toBeCloseTo(-1, 4); // -5 + radius 4
    expect(pOrbit.yaw).toBeCloseTo(180, 3);

    // 3. First-Person targeting actor-b uses actor-b's world pos and bodyYaw (90)
    const fpB = createCameraClip({
      mode: 'first_person',
      targetActorId: 'actor-b',
      targetBone: 'head',
      localOffset: [0, 0, 0],
    });
    const pFp = evaluateCameraClip(fpB, 0, 30, { actorTransforms, actors: [actorA, actorB] });
    expect(pFp.x).toBeCloseTo(10, 4);
    expect(pFp.y).toBeCloseTo(67, 4);
    expect(pFp.z).toBeCloseTo(-5, 4);
    expect(pFp.yaw).toBeCloseTo(90, 3);

    // 4. Animated actor propertyTracks override x/z at future frames
    let movingB = setBbsKey(actorB, 'x', 0, 10, 'linear');
    movingB = setBbsKey(movingB, 'x', 20, 20, 'linear');
    movingB = setBbsKey(movingB, 'z', 0, -5, 'linear');
    movingB = setBbsKey(movingB, 'z', 20, -5, 'linear');
    const pOrbitMid = evaluateCameraClip(orbitB, 10, 30, { actorTransforms, actors: [actorA, movingB] });
    expect(pOrbitMid.x).toBeCloseTo(15, 4); // interpolated midpoint between 10 and 20
    expect(pOrbitMid.z).toBeCloseTo(-1, 4);
  });
});
