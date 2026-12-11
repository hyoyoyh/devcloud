import { useEffect, useRef } from 'react';
import type { BridgeClient } from '../net/BridgeClient';
import type { Target } from '../protocol/packets';

export interface Rotation {
  x: number;
  y: number;
  z: number;
}

const SEND_INTERVAL_MS = 1000 / 60;

/** Automatic test motion: three sines at unrelated frequencies so every axis moves smoothly. */
export function sinePose(t: number): Rotation {
  return {
    x: 35 * Math.sin(t * 1.7),
    y: 80 * Math.sin(t * 0.9),
    z: 25 * Math.sin(t * 2.3),
  };
}

/**
 * Sends the pose on requestAnimationFrame, capped at 60 Hz, only when it changed.
 * In sine mode the pose is generated here every frame and reported through onSinePose for display.
 */
export function useRotationLoop(
  client: BridgeClient,
  rotation: Rotation,
  target: Target,
  sineMode: boolean,
  onSinePose: (r: Rotation) => void,
): void {
  const latest = useRef({ rotation, target, sineMode, onSinePose });
  const dirty = useRef(true);
  latest.current = { rotation, target, sineMode, onSinePose };

  // Any change from the UI marks the pose dirty; the next frame sends it.
  useEffect(() => {
    dirty.current = true;
  }, [rotation.x, rotation.y, rotation.z, target]);

  // Resend the current pose after (re)connecting.
  useEffect(() => client.onOpen(() => (dirty.current = true)), [client]);

  useEffect(() => {
    let frame = 0;
    let nextDue = 0;
    const tick = (now: number) => {
      frame = requestAnimationFrame(tick);
      // 2 ms tolerance so a 60 Hz display (16.67 ms ± jitter) never skips a frame.
      if (now < nextDue - 2) return;
      const s = latest.current;
      let pose = s.rotation;
      if (s.sineMode) {
        pose = sinePose(now / 1000);
        s.onSinePose(pose);
      } else if (!dirty.current) {
        return;
      }
      if (client.sendHeadRotation(s.target, pose.x, pose.y, pose.z)) {
        dirty.current = false;
        // Fixed-step schedule keeps the average at 60 Hz on 120/144 Hz displays as well;
        // after an idle gap it restarts from now instead of bursting to catch up.
        nextDue += SEND_INTERVAL_MS;
        if (nextDue < now) nextDue = now + SEND_INTERVAL_MS;
      }
    };
    frame = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(frame);
  }, [client]);
}
