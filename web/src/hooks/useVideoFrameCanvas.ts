import { useEffect, useState, type RefObject } from 'react';
import type { BridgeClient } from '../net/BridgeClient';
import { VideoMode, type StreamProfile, type VideoFrame } from '../protocol/packets';

export interface VideoStreamStats {
  mode: number;
  fps: number;
  kib: number;
  frames: number;
  width: number;
  height: number;
}

export const VIDEO_MODE_LABEL: Record<number, string> = {
  [VideoMode.WORLD]: '가상 카메라',
  [VideoMode.MIRROR]: '플레이어 시점 (가상 카메라 꺼짐)',
  [VideoMode.MIRROR_SHADER]: '플레이어 시점 미러 · Iris 셰이더 사용 중',
  [VideoMode.MIRROR_FABULOUS]: '플레이어 시점 미러 · Fabulous 그래픽',
  [VideoMode.MIRROR_FALLBACK]: '플레이어 시점 미러 · 가상 렌더 실패 (게임 로그 확인)',
};

export const VIDEO_MODE_SHORT: Record<number, string> = {
  [VideoMode.WORLD]: 'WORLD',
  [VideoMode.MIRROR]: 'MIRROR',
  [VideoMode.MIRROR_SHADER]: 'SHADER MIRROR',
  [VideoMode.MIRROR_FABULOUS]: 'FABULOUS MIRROR',
  [VideoMode.MIRROR_FALLBACK]: 'FALLBACK MIRROR',
};

/** True when the mod forced mirror mode due to shader/graphics/render compatibility. */
export function isMirrorFallbackMode(mode: number | undefined): boolean {
  return (
    mode === VideoMode.MIRROR_SHADER ||
    mode === VideoMode.MIRROR_FABULOUS ||
    mode === VideoMode.MIRROR_FALLBACK
  );
}

/**
 * Shared JPEG video frame decoder for both the compact PIP and the full In-Game Camera Viewport.
 * Uses off-main-thread `createImageBitmap` with latest-wins dropping so slow decoding never builds a backlog.
 */
export function useVideoFrameCanvas(
  client: BridgeClient,
  canvasRef: RefObject<HTMLCanvasElement | null>,
  enabled: boolean,
  manageSubscription = true,
  profile?: StreamProfile,
): VideoStreamStats | null {
  const [stats, setStats] = useState<VideoStreamStats | null>(null);
  const pWidth = profile?.width;
  const pHeight = profile?.height;
  const pFps = profile?.fps;
  const pQuality = profile?.quality;

  useEffect(() => {
    if (!manageSubscription) return;
    const req =
      pWidth != null && pHeight != null && pFps != null && pQuality != null
        ? { width: pWidth, height: pHeight, fps: pFps, quality: pQuality }
        : undefined;
    client.setStreamEnabled(enabled, req);
  }, [client, enabled, manageSubscription, pWidth, pHeight, pFps, pQuality]);

  useEffect(() => {
    if (!manageSubscription) return;
    return () => client.setStreamEnabled(false);
  }, [client, manageSubscription]);

  useEffect(() => {
    if (!enabled) {
      setStats(null);
      return;
    }

    let alive = true;
    let decoding = false;
    let waiting: VideoFrame | null = null;
    let count = 0;
    let bytes = 0;
    let total = 0;
    let mode: number = VideoMode.MIRROR;
    let width = 640;
    let height = 360;

    let cachedCanvas: HTMLCanvasElement | null = null;
    let cachedCtx: CanvasRenderingContext2D | null = null;

    const show = async (frame: VideoFrame) => {
      decoding = true;
      try {
        const bitmap = await createImageBitmap(
          new Blob([frame.jpeg as Uint8Array<ArrayBuffer>], { type: 'image/jpeg' }),
        );
        const c = canvasRef.current;
        if (alive && c) {
          if (c !== cachedCanvas) {
            cachedCanvas = c;
            cachedCtx = c.getContext('2d', { alpha: false, desynchronized: true });
          }
          if (bitmap.width > 0 && bitmap.height > 0 && (c.width !== bitmap.width || c.height !== bitmap.height)) {
            c.width = bitmap.width;
            c.height = bitmap.height;
          }
          cachedCtx?.drawImage(bitmap, 0, 0, c.width, c.height);
        }
        bitmap.close();
      } catch (e) {
        console.warn('[video] bad frame', e);
      } finally {
        decoding = false;
        const next = waiting;
        waiting = null;
        if (next && alive) void show(next);
      }
    };

    const off = client.onVideoFrame((frame) => {
      count++;
      total++;
      bytes += frame.jpeg.length;
      mode = frame.mode;
      if (frame.width > 0) width = frame.width;
      if (frame.height > 0) height = frame.height;
      // Publish first-frame metadata immediately so the HUD doesn't wait 1s.
      if (total === 1) {
        setStats({ mode, fps: 1, kib: frame.jpeg.length / 1024, frames: 1, width, height });
      }
      if (decoding) waiting = frame;
      else void show(frame);
    });

    const timer = setInterval(() => {
      setStats(
        count ? { mode, fps: count, kib: bytes / count / 1024, frames: total, width, height } : null,
      );
      count = 0;
      bytes = 0;
    }, 1000);

    return () => {
      alive = false;
      off();
      clearInterval(timer);
    };
  }, [client, canvasRef, enabled]);

  return stats;
}
