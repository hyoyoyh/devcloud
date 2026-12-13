import type { AudioTrackItem } from '../studio/types';

/**
 * Web Audio API helper for .mp3 / .wav waveform extraction and timeline-synchronized playback.
 * Decoded AudioBuffers are cached in memory by track id so React state stays serializable.
 */
class StudioAudioEngine {
  private ctx: AudioContext | null = null;
  private buffers = new Map<string, AudioBuffer>();
  private activeNodes: AudioBufferSourceNode[] = [];

  private ensureContext(): AudioContext {
    if (!this.ctx) {
      const Ctor = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
      this.ctx = new Ctor();
    }
    if (this.ctx.state === 'suspended') {
      void this.ctx.resume();
    }
    return this.ctx;
  }

  async decodeFile(trackId: string, file: File, bucketCount = 180): Promise<{ durationSec: number; peaks: number[] }> {
    const arrayBuffer = await file.arrayBuffer();
    const ctx = this.ensureContext();
    const audioBuffer = await ctx.decodeAudioData(arrayBuffer.slice(0));
    this.buffers.set(trackId, audioBuffer);
    return {
      durationSec: audioBuffer.duration,
      peaks: extractPeaks(audioBuffer, bucketCount),
    };
  }

  removeBuffer(trackId: string): void {
    this.buffers.delete(trackId);
  }

  stopAll(): void {
    for (const node of this.activeNodes) {
      try {
        node.stop();
        node.disconnect();
      } catch {
        // already stopped
      }
    }
    this.activeNodes = [];
  }

  /** Starts all non-muted audio tracks synchronized with the timeline's current playhead frame. */
  startSynced(tracks: readonly AudioTrackItem[], currentFrame: number, fps: number): void {
    this.stopAll();
    if (tracks.length === 0 || fps <= 0) return;
    const ctx = this.ensureContext();
    const nowSec = currentFrame / fps;

    for (const track of tracks) {
      if (track.muted || track.volume <= 0) continue;
      const buffer = this.buffers.get(track.id);
      if (!buffer) continue;
      const trackStartSec = track.startFrame / fps;
      const trackEndSec = trackStartSec + buffer.duration;
      if (nowSec >= trackEndSec) continue;

      const source = ctx.createBufferSource();
      source.buffer = buffer;
      const gain = ctx.createGain();
      gain.gain.value = Math.max(0, Math.min(2, track.volume));
      source.connect(gain);
      gain.connect(ctx.destination);

      if (nowSec >= trackStartSec) {
        const offset = nowSec - trackStartSec;
        source.start(0, offset);
      } else {
        const delay = trackStartSec - nowSec;
        source.start(ctx.currentTime + delay, 0);
      }
      this.activeNodes.push(source);
    }
  }
}

export function extractPeaks(buffer: AudioBuffer, bucketCount = 180): number[] {
  const ch0 = buffer.getChannelData(0);
  const len = ch0.length;
  if (len === 0) return [];
  const step = Math.max(1, Math.floor(len / bucketCount));
  const peaks: number[] = [];
  for (let i = 0; i < bucketCount; i++) {
    const start = i * step;
    if (start >= len) break;
    const end = Math.min(len, start + step);
    let max = 0;
    for (let j = start; j < end; j++) {
      const v = Math.abs(ch0[j]);
      if (v > max) max = v;
    }
    peaks.push(Math.min(1, max));
  }
  return peaks;
}

export const audioEngine = new StudioAudioEngine();
