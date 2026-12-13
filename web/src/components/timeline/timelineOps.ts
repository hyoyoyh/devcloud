import type { CameraClip, GraphCurveMode, TimelineClip } from '../../studio/types';
import type { BezierHandles, Interp } from '../../timeline/model';

export interface SnapResult {
  frame: number;
  snappedTo: number | null;
}

/**
 * Snap a candidate frame to the nearest target (playhead, clip edges, keyframes, frame 0)
 * within `thresholdFrames`.
 */
export function snapFrame(
  candidate: number,
  targets: readonly number[],
  thresholdFrames: number,
): SnapResult {
  if (thresholdFrames <= 0 || targets.length === 0) {
    return { frame: candidate, snappedTo: null };
  }
  let bestDist = thresholdFrames + 1e-6;
  let bestTarget: number | null = null;
  for (const t of targets) {
    const d = Math.abs(candidate - t);
    if (d <= bestDist) {
      bestDist = d;
      bestTarget = t;
    }
  }
  if (bestTarget !== null) {
    return { frame: bestTarget, snappedTo: bestTarget };
  }
  return { frame: candidate, snappedTo: null };
}

/**
 * Snap a moving clip (using either its start edge or end edge) to the nearest target.
 */
export function snapClipRange(
  candidateStart: number,
  duration: number,
  targets: readonly number[],
  thresholdFrames: number,
): SnapResult {
  if (thresholdFrames <= 0 || targets.length === 0) {
    return { frame: candidateStart, snappedTo: null };
  }
  const startSnap = snapFrame(candidateStart, targets, thresholdFrames);
  const endSnap = snapFrame(candidateStart + duration, targets, thresholdFrames);

  const startDist = startSnap.snappedTo !== null ? Math.abs(candidateStart - startSnap.snappedTo) : Infinity;
  const endDist = endSnap.snappedTo !== null ? Math.abs(candidateStart + duration - endSnap.snappedTo) : Infinity;

  if (startDist === Infinity && endDist === Infinity) {
    return { frame: candidateStart, snappedTo: null };
  }
  if (startDist <= endDist && startSnap.snappedTo !== null) {
    return { frame: startSnap.snappedTo, snappedTo: startSnap.snappedTo };
  }
  if (endSnap.snappedTo !== null) {
    return { frame: Math.max(0, endSnap.snappedTo - duration), snappedTo: endSnap.snappedTo };
  }
  return { frame: candidateStart, snappedTo: null };
}

/**
 * Split an FX TimelineClip at `splitFrame` (Razor Cut).
 * Returns `[left, right]` if `splitFrame` leaves at least `minDuration` frames on both sides, else `null`.
 */
export function splitTimelineClip(
  clip: TimelineClip,
  splitFrame: number,
  newId: string,
  minDuration = 4,
): [TimelineClip, TimelineClip] | null {
  const cut = Math.round(splitFrame);
  const leftDur = cut - clip.startFrame;
  const rightDur = clip.startFrame + clip.duration - cut;
  if (leftDur < minDuration || rightDur < minDuration) return null;
  const left: TimelineClip = { ...clip, duration: leftDur };
  const right: TimelineClip = {
    ...clip,
    id: newId,
    name: `${clip.name} (2)`,
    startFrame: cut,
    duration: rightDur,
    params: { ...clip.params },
  };
  return [left, right];
}

/**
 * Split a CameraClip at global `splitFrame`, partitioning its local keyframes cleanly.
 */
export function splitCameraClip(
  clip: CameraClip,
  splitFrame: number,
  newId: string,
  minDuration = 5,
): [CameraClip, CameraClip] | null {
  const cut = Math.round(splitFrame);
  const leftDur = cut - clip.startFrame;
  const rightDur = clip.startFrame + clip.duration - cut;
  if (leftDur < minDuration || rightDur < minDuration) return null;

  const leftKeys = clip.transformTrack.keys
    .filter((k) => k.frame <= leftDur)
    .map((k) => ({ ...k, pose: { ...k.pose } }));
  const rightKeys = clip.transformTrack.keys
    .filter((k) => k.frame >= leftDur)
    .map((k) => ({ ...k, frame: k.frame - leftDur, pose: { ...k.pose } }));

  const left: CameraClip = {
    ...clip,
    duration: leftDur,
    transformTrack: { ...clip.transformTrack, keys: leftKeys },
  };
  const right: CameraClip = {
    ...clip,
    id: newId,
    name: `${clip.name} (2)`,
    startFrame: cut,
    duration: rightDur,
    transformTrack: { ...clip.transformTrack, keys: rightKeys },
    fovTrack: clip.fovTrack
      .filter((k) => k.frame >= leftDur)
      .map((k) => ({ ...k, frame: k.frame - leftDur })),
    localOffset: [...clip.localOffset],
    shake: { ...clip.shake },
  };
  return [left, right];
}

/**
 * Duplicate an FX TimelineClip with an optional frame/layer offset.
 */
export function duplicateTimelineClip(
  clip: TimelineClip,
  newId: string,
  offsetFrames = 0,
  offsetLayer = 0,
): TimelineClip {
  return {
    ...clip,
    id: newId,
    name: `${clip.name} Copy`,
    startFrame: Math.max(0, clip.startFrame + offsetFrames),
    layer: Math.max(0, clip.layer + offsetLayer),
    params: { ...clip.params },
  };
}

export interface KeyframeInterpPreset {
  id: 'linear' | 'ease_in_out' | 'ease_in' | 'ease_out' | 'overshoot' | 'constant';
  label: string;
  shortLabel: string;
  interp: Interp;
  bezier: BezierHandles;
  bbsMode: GraphCurveMode;
}

export const KEYFRAME_INTERP_PRESETS: readonly KeyframeInterpPreset[] = [
  {
    id: 'linear',
    label: 'Linear (선형)',
    shortLabel: 'Lin',
    interp: 'linear',
    bezier: [0.25, 0.25, 0.75, 0.75],
    bbsMode: 'linear',
  },
  {
    id: 'ease_in_out',
    label: 'Ease In-Out (부드럽게)',
    shortLabel: 'Ease',
    interp: 'bezier',
    bezier: [0.42, 0, 0.58, 1],
    bbsMode: 'ease_in_out',
  },
  {
    id: 'ease_in',
    label: 'Ease In (천천히 시작)',
    shortLabel: 'In',
    interp: 'bezier',
    bezier: [0.42, 0, 1, 1],
    bbsMode: 'ease_in',
  },
  {
    id: 'ease_out',
    label: 'Ease Out (천천히 끝)',
    shortLabel: 'Out',
    interp: 'bezier',
    bezier: [0, 0, 0.58, 1],
    bbsMode: 'ease_out',
  },
  {
    id: 'overshoot',
    label: 'Overshoot (탄성)',
    shortLabel: 'Over',
    interp: 'bezier',
    bezier: [0.34, 1.56, 0.64, 1],
    bbsMode: 'auto_bezier',
  },
  {
    id: 'constant',
    label: 'Step / Constant (고정)',
    shortLabel: 'Step',
    interp: 'bezier',
    bezier: [1, 0, 1, 0],
    bbsMode: 'constant',
  },
];
