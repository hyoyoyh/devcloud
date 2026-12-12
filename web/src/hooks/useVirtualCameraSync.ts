import { useEffect, useRef } from 'react';
import type { BridgeClient } from '../net/BridgeClient';
import type { CameraPose } from '../protocol/packets';

const SEND_INTERVAL_MS = 1000 / 60;

const same = (a: CameraPose | null, b: CameraPose | null) =>
  a === b ||
  (!!a && !!b && a.x === b.x && a.y === b.y && a.z === b.z && a.yaw === b.yaw && a.pitch === b.pitch && a.roll === b.roll && a.fov === b.fov);

/**
 * Sends the virtual camera (SET_VIRTUAL_CAMERA) on requestAnimationFrame, at most 60 Hz and only when it changed.
 * `pose` null turns the in-game virtual camera off (the stream mirrors the player's view). Re-sent after reconnects.
 */
export function useVirtualCameraSync(client: BridgeClient, pose: CameraPose | null): void {
  const latest = useRef(pose);
  latest.current = pose;
  const sent = useRef<CameraPose | null | undefined>(undefined); // undefined = nothing sent on this connection

  useEffect(() => client.onOpen(() => (sent.current = undefined)), [client]);

  useEffect(() => {
    let frame = 0;
    let nextDue = 0;
    const tick = (now: number) => {
      frame = requestAnimationFrame(tick);
      if (now < nextDue - 2) return;
      const pose = latest.current;
      if (sent.current !== undefined && same(sent.current, pose)) return;
      if (client.sendVirtualCamera(pose)) {
        sent.current = pose;
        nextDue += SEND_INTERVAL_MS;
        if (nextDue < now) nextDue = now + SEND_INTERVAL_MS;
      }
    };
    frame = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(frame);
  }, [client]);
}
