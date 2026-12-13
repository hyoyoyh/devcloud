import {
  useCallback,
  useEffect,
  useRef,
  useState,
  type CSSProperties,
  type KeyboardEvent as ReactKeyboardEvent,
  type PointerEvent as ReactPointerEvent,
  type ReactNode,
  type WheelEvent as ReactWheelEvent,
} from 'react';
import {
  isMirrorFallbackMode,
  useVideoFrameCanvas,
  VIDEO_MODE_LABEL,
} from '../hooks/useVideoFrameCanvas';
import type { BridgeClient } from '../net/BridgeClient';
import { type Anchor, type CameraPose, type StreamProfile } from '../protocol/packets';
import { normalizePose, type Vec3 } from '../timeline/camera';
import {
  adjustCameraFov,
  adjustCameraRoll,
  defaultOrbitTarget,
  dollyCamera,
  flyCamera,
  lookCamera,
  orbitCamera,
  panCamera,
} from '../timeline/cameraControl';

export type CameraNavMode = 'orbit' | 'fly';

export interface GuideFlags {
  thirds: boolean;
  crosshair: boolean;
  safe: boolean;
}

interface Props {
  client: BridgeClient;
  connected: boolean;
  streamEnabled: boolean;
  streamProfile?: StreamProfile;
  cameraEnabled: boolean;
  cameraOverride: boolean;
  playing: boolean;
  autoKey: boolean;
  pose: CameraPose;
  hasUnsavedLivePose: boolean;
  anchor: Anchor | null;
  frame: number;
  navMode: CameraNavMode;
  guides: GuideFlags;
  frameAnchorTick?: number;
  compact?: boolean;
  /** True while an overlaid 3D gizmo/IK handle owns the pointer drag. */
  interactionBlocked?: boolean;
  /** Optional pixel-aligned overlay rendered inside the frame box (e.g. transparent 3D AR bone/gizmo canvas). */
  overlaySlot?: ReactNode;
  onLivePoseChange: (pose: CameraPose) => void;
  onCommitPose: (pose: CameraPose) => void;
  onKeyCurrentPose: (pose: CameraPose) => void;
  onResetLivePose: () => void;
  onEnableVirtualCamera: () => void;
  onContextMenuRay?: (
    clientX: number,
    clientY: number,
    ray: { origin: [number, number, number]; dir: [number, number, number] },
  ) => void;
}

type DragAction = 'orbit' | 'pan' | 'look' | null;

const FLY_BASE_SPEED = 6.0; // blocks / sec
const FLY_FAST_MULT = 2.6;
const FLY_SLOW_MULT = 0.3;

/**
 * Full interactive In-Game Camera Viewport:
 * - Displays the Minecraft offscreen FBO stream (16:9 aspect-preserved canvas).
 * - Supports Orbit (around actor/target), Pan, Dolly, Fly (WASD+QE + look), FOV & Roll directly on the canvas.
 * - Renders pixel-aligned composition guides (Rule of Thirds, Crosshair, Action/Title Safe) and telemetry HUD.
 * - Sends poses through the existing 60Hz SET_VIRTUAL_CAMERA (0x16) pipeline without modifying the mod.
 */
export function InGameCameraViewport({
  client,
  connected,
  streamEnabled,
  streamProfile,
  cameraEnabled,
  cameraOverride,
  playing,
  autoKey,
  pose,
  anchor,
  navMode,
  guides,
  frameAnchorTick = 0,
  compact = false,
  interactionBlocked = false,
  overlaySlot,
  onLivePoseChange,
  onCommitPose,
  onKeyCurrentPose,
  onEnableVirtualCamera,
  onContextMenuRay,
}: Props) {
  const hostRef = useRef<HTMLDivElement>(null);
  const frameBoxRef = useRef<HTMLDivElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const coordsRef = useRef<HTMLDivElement>(null);
  const rightClickStartRef = useRef<{ x: number; y: number } | null>(null);
  const stats = useVideoFrameCanvas(client, canvasRef, streamEnabled, true, streamProfile);

  // Zero-latency direct WebSocket camera streaming (coalesced to 1 send per animation frame)
  // + throttled React state sync so 120Hz-1000Hz mouse moves never trigger full App re-render storms.
  const pendingSendPoseRef = useRef<CameraPose | null>(null);
  const sendRafRef = useRef<number>(0);
  const wheelCommitTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const [draggingAction, setDraggingAction] = useState<DragAction>(null);
  const [focused, setFocused] = useState(false);

  const poseRef = useRef(pose);
  const anchorRef = useRef(anchor);
  anchorRef.current = anchor;
  const orbitTargetRef = useRef<Vec3 | null>(null);
  const dragRef = useRef<{
    pointerId: number;
    action: DragAction;
    lastX: number;
    lastY: number;
    moved: boolean;
  } | null>(null);
  const pressedKeysRef = useRef<Set<string>>(new Set());
  const flyDirtyRef = useRef(false);

  // Only sync incoming React `pose` prop when NOT actively dragging/flying/wheeling,
  // so 10Hz STATUS re-renders NEVER snap `poseRef.current` backwards mid-drag!
  if (!dragRef.current && !flyDirtyRef.current && !wheelCommitTimerRef.current) {
    poseRef.current = pose;
  }

  // When cameraOverride is active, the mod overrides the main in-game camera itself (so even Iris shaders render
  // our controlled camera pose!). Only lock dragging when mirror fallback occurs WITHOUT main-camera override.
  const mirrorFallback = isMirrorFallbackMode(stats?.mode) && !cameraOverride;
  const interactiveLocked = playing || mirrorFallback || interactionBlocked;

  // Keep orbit target initialized when anchor changes (unless actively dragging)
  useEffect(() => {
    if (!dragRef.current) {
      orbitTargetRef.current = defaultOrbitTarget(poseRef.current, anchor);
    }
  }, [anchor]);

  const ensureOrbitTarget = useCallback((): Vec3 => {
    if (!orbitTargetRef.current) {
      orbitTargetRef.current = defaultOrbitTarget(poseRef.current, anchorRef.current);
    }
    return orbitTargetRef.current;
  }, []);

  const ensureVirtualCamera = useCallback(() => {
    if (!cameraEnabled && !mirrorFallback) {
      onEnableVirtualCamera();
    }
  }, [cameraEnabled, mirrorFallback, onEnableVirtualCamera]);

  const formatCoordsText = (p: CameraPose) =>
    `${p.x.toFixed(1)}, ${p.y.toFixed(1)}, ${p.z.toFixed(1)} · Y${p.yaw.toFixed(0)}° P${p.pitch.toFixed(0)}°${
      Math.abs(p.roll) >= 0.5 ? ` R${p.roll.toFixed(0)}°` : ''
    } · F${p.fov.toFixed(0)}`;

  // Clean up any pending RAF / debounce timers on unmount
  useEffect(() => {
    return () => {
      if (sendRafRef.current) cancelAnimationFrame(sendRafRef.current);
      if (wheelCommitTimerRef.current) clearTimeout(wheelCommitTimerRef.current);
    };
  }, []);

  const scheduleDirectSend = useCallback(
    (next: CameraPose) => {
      pendingSendPoseRef.current = next;
      if (!sendRafRef.current) {
        sendRafRef.current = requestAnimationFrame(() => {
          sendRafRef.current = 0;
          const p = pendingSendPoseRef.current;
          pendingSendPoseRef.current = null;
          if (p) {
            client.sendVirtualCamera(p, true);
          }
        });
      }
    },
    [client],
  );

  const applyPose = useCallback(
    (next: CameraPose, commitImmediately = false, interactive = false) => {
      poseRef.current = next;
      ensureVirtualCamera();
      // 1. Update corner coordinates directly in DOM (0 React overhead)
      if (coordsRef.current) {
        coordsRef.current.textContent = formatCoordsText(next);
      }
      // 2. Push straight to Minecraft on next animation frame (bypasses React render pipeline)
      scheduleDirectSend(next);
      // 3. Only trigger full App React state update when interaction finishes (or non-interactive click),
      //    avoiding 10Hz STATUS prop races and full-tree re-renders during drag/fly/wheel.
      if (!interactive) {
        onLivePoseChange(next);
      }
      if (commitImmediately && autoKey && !playing) {
        onCommitPose(next);
      }
    },
    [autoKey, ensureVirtualCamera, onCommitPose, onLivePoseChange, playing, scheduleDirectSend],
  );

  // Frame the anchor (or reset orbit pivot to anchor eye level)
  const handleFrameAnchor = useCallback(() => {
    if (interactiveLocked) return;
    const target = defaultOrbitTarget(poseRef.current, anchorRef.current);
    orbitTargetRef.current = target;
    const cur = poseRef.current;
    const next = orbitCamera(cur, target, 0, 0, 0);
    applyPose(next, false, true);
    if (wheelCommitTimerRef.current) clearTimeout(wheelCommitTimerRef.current);
    wheelCommitTimerRef.current = setTimeout(() => {
      wheelCommitTimerRef.current = null;
      onLivePoseChange(poseRef.current);
      if (autoKey && !playing) {
        onCommitPose(poseRef.current);
      }
    }, 220);
  }, [applyPose, interactiveLocked]);

  // Trigger Frame Anchor when sidebar button increments frameAnchorTick
  const lastFrameTickRef = useRef(frameAnchorTick);
  useEffect(() => {
    if (frameAnchorTick !== lastFrameTickRef.current) {
      lastFrameTickRef.current = frameAnchorTick;
      handleFrameAnchor();
    }
  }, [frameAnchorTick, handleFrameAnchor]);

  // Continuous WASD/QE Fly loop (runs when keys are held while viewport is focused or right-dragging)
  useEffect(() => {
    if (interactiveLocked) {
      pressedKeysRef.current.clear();
      return;
    }
    let rafId = 0;
    let lastTs = performance.now();

    const tick = (ts: number) => {
      const dt = Math.min(0.05, Math.max(0, (ts - lastTs) / 1000));
      lastTs = ts;
      const keys = pressedKeysRef.current;
      if (keys.size > 0 && dt > 0) {
        const forward = (keys.has('KeyW') ? 1 : 0) - (keys.has('KeyS') ? 1 : 0);
        const right = (keys.has('KeyD') ? 1 : 0) - (keys.has('KeyA') ? 1 : 0);
        const up = (keys.has('KeyE') ? 1 : 0) - (keys.has('KeyQ') ? 1 : 0);
        if (forward !== 0 || right !== 0 || up !== 0) {
          const mult = keys.has('ShiftLeft') || keys.has('ShiftRight')
            ? FLY_FAST_MULT
            : keys.has('ControlLeft') || keys.has('ControlRight')
              ? FLY_SLOW_MULT
              : 1;
          const next = flyCamera(poseRef.current, { forward, right, up }, FLY_BASE_SPEED * mult, dt);
          flyDirtyRef.current = true;
          poseRef.current = next;
          // Keep orbit target ahead of camera if user switches back to Orbit
          orbitTargetRef.current = defaultOrbitTarget(next, anchorRef.current);
          ensureVirtualCamera();
          if (coordsRef.current) {
            coordsRef.current.textContent = formatCoordsText(next);
          }
          client.sendVirtualCamera(next, true);
        }
      }
      rafId = requestAnimationFrame(tick);
    };

    rafId = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(rafId);
  }, [ensureVirtualCamera, interactiveLocked, onLivePoseChange]);

  // Pointer interaction handlers on the stage
  const computeWorldRayAtClient = (clientX: number, clientY: number) => {
    const box = frameBoxRef.current ?? hostRef.current;
    if (!box) return null;
    const rect = box.getBoundingClientRect();
    if (rect.width <= 1 || rect.height <= 1) return null;
    const nx = Math.max(0, Math.min(1, (clientX - rect.left) / rect.width));
    const ny = Math.max(0, Math.min(1, (clientY - rect.top) / rect.height));
    const cur = poseRef.current;
    const yr = (cur.yaw * Math.PI) / 180;
    const pr = (cur.pitch * Math.PI) / 180;
    const rr = (cur.roll * Math.PI) / 180;

    // Minecraft camera basis: yaw 0 -> +Z, yaw 90 -> -X, +pitch -> down (-Y)
    const fx = -Math.sin(yr) * Math.cos(pr);
    const fy = -Math.sin(pr);
    const fz = Math.cos(yr) * Math.cos(pr);
    const r0x = -Math.cos(yr);
    const r0y = 0;
    const r0z = -Math.sin(yr);
    // up0 = cross(right0, forward)
    const u0x = r0y * fz - r0z * fy;
    const u0y = r0z * fx - r0x * fz;
    const u0z = r0x * fy - r0y * fx;
    const cosR = Math.cos(rr);
    const sinR = Math.sin(rr);
    const rx = r0x * cosR + u0x * sinR;
    const ry = r0y * cosR + u0y * sinR;
    const rz = r0z * cosR + u0z * sinR;
    const ux = u0x * cosR - r0x * sinR;
    const uy = u0y * cosR - r0y * sinR;
    const uz = u0z * cosR - r0z * sinR;

    const aspect = rect.width / rect.height;
    const tanHalfFov = Math.tan(((cur.fov || 70) * Math.PI) / 360);
    const sx = (nx - 0.5) * 2 * tanHalfFov * aspect;
    const sy = (0.5 - ny) * 2 * tanHalfFov;
    const dx = fx + rx * sx + ux * sy;
    const dy = fy + ry * sx + uy * sy;
    const dz = fz + rz * sx + uz * sy;
    const len = Math.hypot(dx, dy, dz) || 1;
    return {
      origin: [cur.x, cur.y, cur.z] as [number, number, number],
      dir: [dx / len, dy / len, dz / len] as [number, number, number],
    };
  };

  const onPointerDown = (e: ReactPointerEvent<HTMLDivElement>) => {
    if (e.button === 2) {
      rightClickStartRef.current = { x: e.clientX, y: e.clientY };
    }
    if (interactiveLocked) return;
    hostRef.current?.focus();

    let action: DragAction = null;
    if (e.button === 1 || (e.button === 0 && e.shiftKey)) {
      action = 'pan';
    } else if (e.button === 2) {
      action = 'look';
    } else if (e.button === 0) {
      action = navMode === 'fly' ? 'look' : 'orbit';
    }
    if (!action) return;

    e.preventDefault();
    e.currentTarget.setPointerCapture(e.pointerId);
    ensureOrbitTarget();
    dragRef.current = {
      pointerId: e.pointerId,
      action,
      lastX: e.clientX,
      lastY: e.clientY,
      moved: false,
    };
    setDraggingAction(action);
  };

  const onPointerMove = (e: ReactPointerEvent<HTMLDivElement>) => {
    const drag = dragRef.current;
    if (!drag || drag.pointerId !== e.pointerId || interactiveLocked) return;

    const dx = e.clientX - drag.lastX;
    const dy = e.clientY - drag.lastY;
    if (dx === 0 && dy === 0) return;
    drag.lastX = e.clientX;
    drag.lastY = e.clientY;
    drag.moved = true;

    const cur = poseRef.current;
    if (drag.action === 'orbit') {
      const target = ensureOrbitTarget();
      applyPose(orbitCamera(cur, target, dx, dy), false, true);
    } else if (drag.action === 'pan') {
      const target = ensureOrbitTarget();
      const h = e.currentTarget.clientHeight || 360;
      const res = panCamera(cur, target, dx, dy, h);
      orbitTargetRef.current = res.target;
      applyPose(res.pose, false, true);
    } else if (drag.action === 'look') {
      const next = lookCamera(cur, dx, dy);
      orbitTargetRef.current = defaultOrbitTarget(next, anchorRef.current);
      applyPose(next, false, true);
    }
  };

  const finishDrag = (e: ReactPointerEvent<HTMLDivElement>) => {
    if (e.button === 2 && rightClickStartRef.current && onContextMenuRay) {
      const start = rightClickStartRef.current;
      rightClickStartRef.current = null;
      const dist = Math.hypot(e.clientX - start.x, e.clientY - start.y);
      if (dist < 5) {
        const ray = computeWorldRayAtClient(e.clientX, e.clientY);
        if (ray) onContextMenuRay(e.clientX, e.clientY, ray);
      }
    }
    const drag = dragRef.current;
    if (!drag || drag.pointerId !== e.pointerId) return;
    const didMove = drag.moved;
    dragRef.current = null;
    setDraggingAction(null);
    if (e.currentTarget.hasPointerCapture(e.pointerId)) {
      e.currentTarget.releasePointerCapture(e.pointerId);
    }
    if (didMove) {
      client.sendVirtualCamera(poseRef.current, true);
      onLivePoseChange(poseRef.current);
      if (autoKey && !playing) {
        onCommitPose(poseRef.current);
      }
    }
  };

  const onWheel = (e: ReactWheelEvent<HTMLDivElement>) => {
    if (interactiveLocked) return;
    e.preventDefault();
    const cur = poseRef.current;
    let next: CameraPose;
    if (e.altKey && e.shiftKey) {
      // Shift + Alt + Wheel: Roll (Dutch tilt)
      next = adjustCameraRoll(cur, e.deltaY > 0 ? 2 : -2);
    } else if (e.altKey || navMode === 'fly') {
      // Alt + Wheel (or Wheel in Fly mode): FOV lens zoom
      next = adjustCameraFov(cur, e.deltaY > 0 ? 2 : -2);
    } else {
      // Orbit mode Wheel: Dolly closer/farther
      const target = ensureOrbitTarget();
      next = dollyCamera(cur, target, e.deltaY);
    }
    applyPose(next, false, true);
    if (wheelCommitTimerRef.current) clearTimeout(wheelCommitTimerRef.current);
    wheelCommitTimerRef.current = setTimeout(() => {
      wheelCommitTimerRef.current = null;
      onLivePoseChange(poseRef.current);
      if (autoKey && !playing) {
        onCommitPose(poseRef.current);
      }
    }, 220);
  };

  const onKeyDown = (e: ReactKeyboardEvent<HTMLDivElement>) => {
    // Ignore global modifier shortcuts (Ctrl+Z, Ctrl+S, etc.)
    if (e.metaKey || (e.ctrlKey && !['KeyW', 'KeyA', 'KeyS', 'KeyD', 'KeyQ', 'KeyE'].includes(e.code))) return;
    const targetEl = e.target as HTMLElement | null;
    if (targetEl && /^(INPUT|SELECT|TEXTAREA)$/.test(targetEl.tagName)) return;

    if (e.code === 'KeyK') {
      e.preventDefault();
      e.stopPropagation();
      onKeyCurrentPose(poseRef.current);
      return;
    }
    if (e.code === 'KeyF') {
      e.preventDefault();
      e.stopPropagation();
      handleFrameAnchor();
      return;
    }
    if (e.code === 'KeyR' && !interactiveLocked) {
      e.preventDefault();
      e.stopPropagation();
      applyPose(normalizePose({ ...poseRef.current, roll: 0 }), true);
      return;
    }

    if (['KeyW', 'KeyA', 'KeyS', 'KeyD', 'KeyQ', 'KeyE', 'ShiftLeft', 'ShiftRight', 'ControlLeft', 'ControlRight'].includes(e.code)) {
      // Enable WASD fly whenever user is in Fly mode OR holding mouse button OR focused in viewport
      if (navMode === 'fly' || dragRef.current || focused) {
        if (!['ShiftLeft', 'ShiftRight', 'ControlLeft', 'ControlRight'].includes(e.code)) {
          e.preventDefault();
          e.stopPropagation();
        }
        pressedKeysRef.current.add(e.code);
      }
    }
  };

  const onKeyUp = (e: ReactKeyboardEvent<HTMLDivElement>) => {
    pressedKeysRef.current.delete(e.code);
    const moveHeld = ['KeyW', 'KeyA', 'KeyS', 'KeyD', 'KeyQ', 'KeyE'].some((c) => pressedKeysRef.current.has(c));
    if (!moveHeld && flyDirtyRef.current) {
      flyDirtyRef.current = false;
      onLivePoseChange(poseRef.current);
      if (autoKey && !playing) {
        onCommitPose(poseRef.current);
      }
    }
  };

  const onBlur = () => {
    setFocused(false);
    pressedKeysRef.current.clear();
    if (flyDirtyRef.current) {
      flyDirtyRef.current = false;
      if (autoKey && !playing) {
        onCommitPose(poseRef.current);
      }
    }
  };

  const cursorClass = interactiveLocked
    ? 'igvp-cursor-locked'
    : draggingAction === 'pan'
      ? 'igvp-cursor-pan'
      : draggingAction
        ? 'igvp-cursor-grabbing'
        : navMode === 'fly'
          ? 'igvp-cursor-crosshair'
          : 'igvp-cursor-grab';

  return (
    <div
      ref={hostRef}
      tabIndex={0}
      className={`igvp-root${compact ? ' igvp-compact' : ''}${focused ? ' igvp-focused' : ''}`}
      data-testid="ingame-camera-viewport"
      data-nav-mode={navMode}
      data-frames={stats?.frames ?? 0}
      data-mode={stats?.mode ?? ''}
      onFocus={() => setFocused(true)}
      onBlur={onBlur}
      onKeyDown={onKeyDown}
      onKeyUp={onKeyUp}
    >
      {/* Floating Warning Banner for Mirror Fallback or Virtual Camera Disabled (does not steal stage height) */}
      {mirrorFallback && stats && (
        <div className="igvp-banner igvp-banner-warn igvp-banner-floating" data-testid="igvp-mirror-fallback-banner">
          <span>
            {VIDEO_MODE_LABEL[stats.mode] ?? '미러 폴백 모드'} · <kbd>F9</kbd>로 구도 스냅샷
          </span>
        </div>
      )}

      {!mirrorFallback && connected && (!cameraEnabled || !cameraOverride) && (
        <div className="igvp-banner igvp-banner-info igvp-banner-floating" data-testid="igvp-camera-disabled-banner">
          <span>인게임 자유 이동 중 (<kbd>F9</kbd> 스냅샷)</span>
          <button
            type="button"
            className="igvp-banner-btn"
            data-testid="igvp-enable-virtual-cam"
            onClick={onEnableVirtualCamera}
          >
            웹 제어 켜기
          </button>
        </div>
      )}

      {/* Interactive 16:9 Stage */}
      <div
        className={`igvp-stage ${cursorClass}`}
        data-testid="igvp-stage"
        onPointerDown={onPointerDown}
        onPointerMove={onPointerMove}
        onPointerUp={finishDrag}
        onPointerCancel={finishDrag}
        onWheel={onWheel}
        onDoubleClick={handleFrameAnchor}
        onContextMenu={(e) => e.preventDefault()}
      >
        {/* Aspect-locked video + guide wrapper (adapts to 16:9 landscape or 9:16 portrait stream) */}
        <div
          ref={frameBoxRef}
          className="igvp-frame-box"
          style={
            {
              '--vp-ar': streamProfile ? streamProfile.width / Math.max(1, streamProfile.height) : 16 / 9,
            } as CSSProperties
          }
        >
          <canvas
            ref={canvasRef}
            width={streamProfile?.width ?? 640}
            height={streamProfile?.height ?? 360}
            className="igvp-canvas"
            data-testid="igvp-canvas"
          />

          {/* Pixel-aligned SVG Composition Guides */}
          {(guides.thirds || guides.crosshair || guides.safe) && (
            <svg
              className="igvp-guides"
              viewBox="0 0 1600 900"
              preserveAspectRatio="none"
              aria-hidden="true"
              data-testid="igvp-guides"
            >
              {guides.thirds && (
                <g stroke="rgba(255, 255, 255, 0.28)" strokeWidth="1.5">
                  <line x1="533.33" y1="0" x2="533.33" y2="900" />
                  <line x1="1066.67" y1="0" x2="1066.67" y2="900" />
                  <line x1="0" y1="300" x2="1600" y2="300" />
                  <line x1="0" y1="600" x2="1600" y2="600" />
                </g>
              )}
              {guides.safe && (
                <g fill="none" strokeDasharray="10 8">
                  {/* 90% Action Safe */}
                  <rect x="80" y="45" width="1440" height="810" stroke="rgba(56, 189, 248, 0.45)" strokeWidth="1.5" />
                  {/* 80% Title Safe */}
                  <rect x="160" y="90" width="1280" height="720" stroke="rgba(250, 204, 21, 0.4)" strokeWidth="1.5" />
                </g>
              )}
              {guides.crosshair && (
                <g stroke="rgba(255, 255, 255, 0.65)" strokeWidth="2">
                  <line x1="776" y1="450" x2="792" y2="450" />
                  <line x1="808" y1="450" x2="824" y2="450" />
                  <line x1="800" y1="426" x2="800" y2="442" />
                  <line x1="800" y1="458" x2="800" y2="474" />
                  <circle cx="800" cy="450" r="2.5" fill="rgba(56, 189, 248, 0.9)" stroke="none" />
                </g>
              )}
            </svg>
          )}

          {/* Pixel-aligned transparent 3D AR overlay (bones, gizmos, IK handles in Model mode) */}
          {overlaySlot}

          {/* Offline / Waiting Placeholder */}
          {(!connected || !stats) && (
            <div className="igvp-empty-state" data-testid="igvp-empty-state">
              <div className="igvp-empty-title">
                {!connected ? '마인크래프트 브릿지 미연결' : '인게임 영상 수신 대기 중…'}
              </div>
              <div className="igvp-empty-sub">
                {!connected
                  ? 'NeoForge 클라이언트에서 월드를 열면 실시간 인게임 카메라 뷰포트가 표시됩니다.'
                  : '월드 렌더 프레임을 기다리는 중입니다. (가상 카메라 FBO 640×360)'}
              </div>
            </div>
          )}
        </div>
      </div>

      {/* Compact Corner Telemetry (bottom-right, updated directly via ref during drag for 0 lag) */}
      <div ref={coordsRef} className="igvp-hud-bottom tabular" data-testid="igvp-hud-bottom">
        {formatCoordsText(pose)}
      </div>
    </div>
  );
}
