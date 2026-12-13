import type { AspectRatioMask } from '../studio/types';
import { IconTooltip } from './ui/IconTooltip';
import {
  IconAspect,
  IconAutoKey,
  IconCameraControl,
  IconCameraMode,
  IconPause,
  IconPlay,
  IconRecord,
  IconShader,
} from './ui/Icons';

const ASPECT_RATIO_CSS: Record<Exclude<AspectRatioMask, 'none'>, { ratio: string; badge: string }> = {
  '16:9': { ratio: '16 / 9', badge: '1920 x 1080' },
  '9:16': { ratio: '9 / 16', badge: '1080 x 1920' },
  '1:1': { ratio: '1 / 1', badge: '1080 x 1080' },
  '2.35:1': { ratio: '2.35 / 1', badge: '2560 x 1080' },
};

interface Props {
  aspectRatio: AspectRatioMask;
  autoKey: boolean;
  playing: boolean;
  cameraControl: boolean;
  cameraModeSwapped: boolean;
  viewportModeLabel?: string;
  shaderEnabled: boolean;
  yaw?: number;
  pitch?: number;
  onToggleAutoKey: () => void;
  onTogglePlay: () => void;
  onToggleCameraControl: () => void;
  onChangeCameraMode: () => void;
  onOpenExport: () => void;
  onToggleShader: () => void;
  onCycleAspectRatio: () => void;
}

/**
 * Center Viewport Overlays (UI_SPEC.md):
 * - Aspect Ratio Mask (#0F1215 outer mask) + Bottom-Right resolution badge (e.g. 1080 x 1920)
 * - Bottom-Left R/G/B 3D Axis Gizmo
 * - Bottom 32px black gradient fade toolbar with 7 centered icon buttons wrapped in <IconTooltip>
 */
export function ViewportOverlay({
  aspectRatio,
  autoKey,
  playing,
  cameraControl,
  cameraModeSwapped,
  viewportModeLabel,
  shaderEnabled,
  yaw = 0,
  pitch = 0,
  onToggleAutoKey,
  onTogglePlay,
  onToggleCameraControl,
  onChangeCameraMode,
  onOpenExport,
  onToggleShader,
  onCycleAspectRatio,
}: Props) {
  const aspectMeta = aspectRatio === 'none' ? null : ASPECT_RATIO_CSS[aspectRatio];

  // Project unit X/Y/Z axes into 2D gizmo widget using camera yaw/pitch
  const yr = (yaw * Math.PI) / 180;
  const pr = (pitch * Math.PI) / 180;
  const project = (vx: number, vy: number, vz: number): [number, number] => {
    const x1 = vx * Math.cos(yr) - vz * Math.sin(yr);
    const z1 = vx * Math.sin(yr) + vz * Math.cos(yr);
    const y2 = vy * Math.cos(pr) - z1 * Math.sin(pr);
    return [26 + x1 * 17, 26 - y2 * 17];
  };
  const [xx, xy] = project(1, 0, 0);
  const [yx, yy] = project(0, 1, 0);
  const [zx, zy] = project(0, 0, 1);

  return (
    <>
      {/* Aspect ratio letterbox mask (#0F1215) — tight fit with minimal margin (especially 9:16) */}
      {aspectMeta && (
        <div className="bbs-aspect-mask" data-testid="aspect-mask" data-ratio={aspectRatio}>
          <div
            className="bbs-aspect-frame"
            style={{
              aspectRatio: aspectMeta.ratio,
              width: aspectRatio === '9:16' || aspectRatio === '1:1' ? 'auto' : '100%',
              height: aspectRatio === '9:16' || aspectRatio === '1:1' ? '100%' : 'auto',
              maxWidth: '100%',
              maxHeight: '100%',
            }}
          />
        </div>
      )}

      {/* Bottom-right resolution badge */}
      {aspectMeta && (
        <div className="bbs-res-badge tabular" data-testid="aspect-res-badge">
          {aspectMeta.badge}
        </div>
      )}

      {/* Bottom-left R/G/B 3D Axis Gizmo */}
      <div className="bbs-axis-gizmo" aria-hidden="true" data-testid="viewport-axis-gizmo">
        <svg width="50" height="50" viewBox="0 0 52 52">
          <line x1="26" y1="26" x2={xx} y2={xy} stroke="#E05252" strokeWidth="1.5" />
          <line x1="26" y1="26" x2={yx} y2={yy} stroke="#4CAF50" strokeWidth="1.5" />
          <line x1="26" y1="26" x2={zx} y2={zy} stroke="#3B82F6" strokeWidth="1.5" />
          <text x={xx} y={xy} fill="#E05252" fontSize="9" fontFamily="NeoDunggeunmo, monospace" textAnchor="middle" dy="3">
            X
          </text>
          <text x={yx} y={yy} fill="#4CAF50" fontSize="9" fontFamily="NeoDunggeunmo, monospace" textAnchor="middle" dy="3">
            Y
          </text>
          <text x={zx} y={zy} fill="#3B82F6" fontSize="9" fontFamily="NeoDunggeunmo, monospace" textAnchor="middle" dy="3">
            Z
          </text>
        </svg>
      </div>

      {/* Bottom 32px black gradient fade control bar */}
      <div className="bbs-vp-controls" data-testid="viewport-controls">
        <IconTooltip label="Auto key">
          <button
            type="button"
            className={`ui-icon-btn${autoKey ? ' active' : ''}`}
            data-testid="vp-auto-key"
            onClick={onToggleAutoKey}
          >
            <IconAutoKey />
          </button>
        </IconTooltip>

        <IconTooltip label={playing ? 'Pause' : 'Play'} shortcut="Space">
          <button
            type="button"
            className={`ui-icon-btn${playing ? ' active' : ''}`}
            data-testid="vp-play-pause"
            onClick={onTogglePlay}
          >
            {playing ? <IconPause /> : <IconPlay />}
          </button>
        </IconTooltip>

        <IconTooltip label="Camera control">
          <button
            type="button"
            className={`ui-icon-btn${cameraControl ? ' active' : ''}`}
            data-testid="vp-camera-control"
            onClick={onToggleCameraControl}
          >
            <IconCameraControl />
          </button>
        </IconTooltip>

        <IconTooltip label={viewportModeLabel ? `Viewport mode (${viewportModeLabel})` : 'Change camera mode'}>
          <button
            type="button"
            className={`ui-icon-btn${cameraModeSwapped ? ' active' : ''}`}
            data-testid="vp-camera-mode"
            onClick={onChangeCameraMode}
          >
            <IconCameraMode />
          </button>
        </IconTooltip>

        <IconTooltip label="Record video (export)">
          <button
            type="button"
            className="ui-icon-btn"
            data-testid="vp-record-export"
            onClick={onOpenExport}
          >
            <IconRecord />
          </button>
        </IconTooltip>

        <IconTooltip label="Toggle shader">
          <button
            type="button"
            className={`ui-icon-btn${shaderEnabled ? ' active' : ''}`}
            data-testid="vp-toggle-shader"
            onClick={onToggleShader}
          >
            <IconShader />
          </button>
        </IconTooltip>

        <IconTooltip label={`Aspect ratio (${aspectRatio})`}>
          <button
            type="button"
            className={`ui-icon-btn${aspectRatio !== 'none' ? ' active' : ''}`}
            data-testid="vp-aspect-ratio"
            onClick={onCycleAspectRatio}
          >
            <IconAspect />
          </button>
        </IconTooltip>
      </div>
    </>
  );
}
