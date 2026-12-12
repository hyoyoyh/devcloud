import { useCallback, useEffect, useRef, useState } from 'react';
import { advanceFrame, sampleTimeline, type Timeline } from '../timeline/model';
import type { PoseGenerator, PoseMap } from './usePoseLoop';

export interface TimelinePlayer {
  playing: boolean;
  loop: boolean;
  /** Playhead for the UI. While playing it is fractional; scrubbing and pausing snap it to whole frames. */
  frame: number;
  play(): void;
  pause(): void;
  toggle(): void;
  setLoop(on: boolean): void;
  /** Moves the playhead (scrubbing). Pauses playback. */
  seek(frame: number): void;
  /** Non-null only while playing: hand it to usePoseLoop so every sent frame is sampled at its own time. */
  generator: PoseGenerator | null;
}

/**
 * Playhead + playback clock. Playback samples the timeline at the real elapsed time (not per-frame increments),
 * so a 30 fps timeline still produces smooth 60 Hz bone updates.
 * @param base bones that are not animated keep their manual pose
 */
export function useTimelinePlayer(timeline: Timeline, base: { current: PoseMap }, onFrame: (frame: number) => void): TimelinePlayer {
  const [playing, setPlaying] = useState(false);
  const [loop, setLoop] = useState(true);
  const [frame, setFrame] = useState(0);
  const frameRef = useRef(0);
  const clock = useRef<number | null>(null);
  const live = useRef({ timeline, loop, onFrame });
  live.current = { timeline, loop, onFrame };

  const moveTo = useCallback((f: number) => {
    frameRef.current = f;
    setFrame(f);
    live.current.onFrame(f);
  }, []);

  const generator = useCallback<PoseGenerator>((now) => {
    const { timeline: tl, loop: looping } = live.current;
    const last = clock.current ?? now;
    clock.current = now;
    const step = advanceFrame(tl, frameRef.current, now - last, looping);
    frameRef.current = step.frame;
    setFrame(step.frame);
    if (step.ended) setPlaying(false);
    return { ...base.current, ...sampleTimeline(tl, step.frame) };
  }, [base]);

  useEffect(() => {
    clock.current = null; // restart the clock on every play so a pause does not count as elapsed time
    if (!playing) {
      // Snap to a whole frame so keys can be added exactly where the playhead shows.
      const snapped = Math.round(frameRef.current);
      if (snapped !== frameRef.current) moveTo(snapped);
    }
  }, [playing, moveTo]);

  const play = () => {
    // Restart from the beginning when the previous run ended at the last frame.
    if (frameRef.current >= live.current.timeline.length) moveTo(0);
    setPlaying(true);
  };
  const pause = () => setPlaying(false);

  return {
    playing,
    loop,
    frame,
    play,
    pause,
    toggle: playing ? pause : play,
    setLoop,
    seek: (f) => {
      if (!Number.isFinite(f)) return;
      setPlaying(false);
      moveTo(Math.max(0, Math.min(live.current.timeline.length, Math.round(f))));
    },
    generator: playing ? generator : null,
  };
}
