import { useEffect, useRef } from 'react';
import type { BridgeClient } from '../net/BridgeClient';
import { BONE_NAME, IDENTITY_BONE, type Bone, type Target } from '../protocol/packets';

/** Bones edited in the dashboard; only these are sent (SET_BONES is a partial update). */
export type PoseMap = Record<string, Bone>;

export const HUMANOID_BONES = ['head', 'body', 'right_arm', 'left_arm', 'right_leg', 'left_leg'] as const;

const SEND_INTERVAL_MS = 1000 / 60;

/** Automatic test motion: several humanoid bones on unrelated sine frequencies. */
export function sinePose(t: number): PoseMap {
  const swing = Math.sin(t * 2.1);
  return {
    head: { ...IDENTITY_BONE, rx: 20 * Math.sin(t * 1.7), ry: 50 * Math.sin(t * 0.9), rz: 10 * Math.sin(t * 2.3) },
    body: { ...IDENTITY_BONE, ry: 12 * Math.sin(t * 0.6) },
    right_arm: { ...IDENTITY_BONE, rx: -70 + 50 * swing, rz: 15 + 10 * Math.sin(t * 1.3) },
    left_arm: { ...IDENTITY_BONE, rx: -70 - 50 * swing, rz: -15 - 10 * Math.sin(t * 1.3) },
    right_leg: { ...IDENTITY_BONE, rx: 25 * swing },
    left_leg: { ...IDENTITY_BONE, rx: -25 * swing },
  };
}

/** Produces the whole pose for this animation frame (sine test, timeline playback); `nowMs` is the rAF timestamp. */
export type PoseGenerator = (nowMs: number) => PoseMap;

/**
 * Sends the pose on requestAnimationFrame, capped at 60 Hz, only when it changed.
 * While a generator is set the pose is produced every frame (always sent) and reported through onGenerated for display.
 */
export function usePoseLoop(
  client: BridgeClient,
  pose: PoseMap,
  target: Target,
  generator: PoseGenerator | null,
  onGenerated: (p: PoseMap) => void,
): void {
  const latest = useRef({ pose, target, generator, onGenerated });
  const dirty = useRef(true);
  latest.current = { pose, target, generator, onGenerated };

  // Any change from the UI marks the pose dirty; the next frame sends it.
  useEffect(() => {
    dirty.current = true;
  }, [pose, target]);

  // Resend the current pose after (re)connecting: the dashboard is the source of truth.
  useEffect(() => client.onOpen(() => (dirty.current = true)), [client]);

  useEffect(() => {
    let frame = 0;
    let nextDue = 0;
    const tick = (now: number) => {
      frame = requestAnimationFrame(tick);
      // 2 ms tolerance so a 60 Hz display (16.67 ms ± jitter) never skips a frame.
      if (now < nextDue - 2) return;
      const s = latest.current;
      let current = s.pose;
      if (s.generator) {
        current = s.generator(now);
        s.onGenerated(current);
      } else if (!dirty.current) {
        return;
      }
      // Fixed-step schedule keeps the average at 60 Hz on 120/144 Hz displays as well; after an idle gap it restarts
      // from now instead of bursting to catch up. The slot is used up even when the send fails (offline, socket backed
      // up): retrying on every display frame would run the generator and re-render the app at 120-144 Hz.
      nextDue += SEND_INTERVAL_MS;
      if (nextDue < now) nextDue = now + SEND_INTERVAL_MS;
      // The mod rejects a whole packet that contains an invalid bone name.
      const bones = Object.entries(current).filter(([name]) => BONE_NAME.test(name));
      if (bones.length === 0) {
        dirty.current = false;
        return;
      }
      if (client.sendBones(s.target, bones)) dirty.current = false;
    };
    frame = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(frame);
  }, [client]);
}
