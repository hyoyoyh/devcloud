import type { PoseMap } from '../hooks/usePoseLoop';
import { IDENTITY_BONE } from '../protocol/packets';
import type { ActionPreset } from '../studio/types';

export const ACTION_PRESETS: { id: ActionPreset; label: string }[] = [
  { id: 'none', label: '없음 (정지)' },
  { id: 'idle', label: 'Idle (호흡)' },
  { id: 'walk', label: 'Walk (걷기)' },
  { id: 'swing', label: 'Swing (휘두르기)' },
];

/** Samples a procedural preview pose for the given action preset at time `tSec`, blended on top of `basePose`. */
export function sampleActionPreset(preset: ActionPreset, tSec: number, basePose: PoseMap): PoseMap {
  if (preset === 'none') return basePose;
  const out: PoseMap = { ...basePose };
  const add = (bone: string, drx: number, dry = 0, drz = 0) => {
    const b = out[bone] ?? IDENTITY_BONE;
    out[bone] = { ...b, rx: b.rx + drx, ry: b.ry + dry, rz: b.rz + drz };
  };

  if (preset === 'idle') {
    const s = Math.sin(tSec * 2.2);
    add('head', s * 2.5, Math.sin(tSec * 1.1) * 4, 0);
    add('right_arm', s * 2, 0, 3 + s * 2);
    add('left_arm', -s * 2, 0, -3 - s * 2);
  } else if (preset === 'walk') {
    const w = Math.sin(tSec * 6.5);
    add('right_arm', -w * 35, 0, 3);
    add('left_arm', w * 35, 0, -3);
    add('right_leg', w * 38, 0, 0);
    add('left_leg', -w * 38, 0, 0);
    add('leg1', w * 30, 0, 0);
    add('leg2', -w * 30, 0, 0);
    add('leg3', -w * 30, 0, 0);
    add('leg4', w * 30, 0, 0);
    add('body', 0, w * 4, 0);
  } else if (preset === 'swing') {
    const phase = (tSec * 2.4) % 1;
    const hit = Math.sin(phase * Math.PI);
    add('right_arm', -110 * hit, -25 * hit, 12 * hit);
    add('body', 8 * hit, -18 * hit, 0);
    add('head', 0, 12 * hit, 0);
  }
  return out;
}
