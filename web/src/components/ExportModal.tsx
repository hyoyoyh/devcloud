import { useEffect, useState } from 'react';
import {
  detectFfmpeg,
  isTauriRuntime,
  muxVideoAudio,
  pickMediaFile,
  revealInExplorer,
  type FfmpegInfo,
} from '../platform/tauri';
import { NumericInput } from './ui/NumericInput';

export interface ExportRequest {
  width: number;
  height: number;
  fps: number;
  startFrame: number;
  endFrame: number;
  codec: 'h264' | 'vp9' | 'prores' | 'png_seq';
  outputPath: string;
}

interface Props {
  open: boolean;
  projectName: string;
  totalLength: number;
  defaultFps: number;
  defaultWidth?: number;
  defaultHeight?: number;
  onStartExport?: (req: ExportRequest) => boolean;
  onClose: () => void;
}

const RES_PRESETS = [
  { label: '1920 x 1080 (16:9 Full HD)', w: 1920, h: 1080 },
  { label: '1080 x 1920 (9:16 Shorts)', w: 1080, h: 1920 },
  { label: '1080 x 1080 (1:1 Square)', w: 1080, h: 1080 },
  { label: '2560 x 1080 (2.35:1 Cinema)', w: 2560, h: 1080 },
  { label: '3840 x 2160 (4K UHD)', w: 3840, h: 2160 },
] as const;

export function ExportModal({
  open,
  projectName,
  totalLength,
  defaultFps,
  defaultWidth = 1920,
  defaultHeight = 1080,
  onStartExport,
  onClose,
}: Props) {
  const [width, setWidth] = useState(defaultWidth);
  const [height, setHeight] = useState(defaultHeight);
  const [fps, setFps] = useState(defaultFps || 30);
  const [startFrame, setStartFrame] = useState(0);
  const [endFrame, setEndFrame] = useState(totalLength);
  const [codec, setCodec] = useState<'h264' | 'vp9' | 'prores' | 'png_seq'>('h264');
  const [outputPath, setOutputPath] = useState(`mcstudio/exports/${projectName || 'scene'}.mp4`);
  const [status, setStatus] = useState<string | null>(null);
  const [ffmpegInfo, setFfmpegInfo] = useState<FfmpegInfo | null>(null);
  const [muxVideoPath, setMuxVideoPath] = useState('');
  const [muxAudioPath, setMuxAudioPath] = useState('');
  const [muxBusy, setMuxBusy] = useState(false);

  useEffect(() => {
    if (open) {
      setWidth(defaultWidth);
      setHeight(defaultHeight);
      setEndFrame(totalLength);
      const ext = codec === 'vp9' ? 'webm' : codec === 'prores' ? 'mov' : codec === 'png_seq' ? 'png' : 'mp4';
      setOutputPath(`mcstudio/exports/${projectName || 'scene'}.${ext}`);
      setStatus(null);
      if (isTauriRuntime()) {
        void detectFfmpeg().then(setFfmpegInfo).catch(() => setFfmpegInfo({ available: false, path: null, version: null }));
      }
    }
  }, [open, projectName, totalLength, codec, defaultWidth, defaultHeight]);

  if (!open) return null;

  const frameCount = Math.max(1, endFrame - startFrame);
  const durationSec = (frameCount / Math.max(1, fps)).toFixed(2);

  return (
    <div className="bbs-modal-backdrop" data-testid="export-modal" onClick={onClose}>
      <div className="bbs-modal-card" onClick={(e) => e.stopPropagation()}>
        <div className="bbs-modal-head">
          <span>Record Video (Export)</span>
          <button type="button" className="bbs-tab-close" onClick={onClose}>
            x
          </button>
        </div>

        <div className="bbs-modal-body">
          <div className="bbs-field-row">
            <span className="bbs-field-label">Preset</span>
            <select
              className="bbs-select"
              value={`${width}x${height}`}
              onChange={(e) => {
                const [w, h] = e.target.value.split('x').map(Number);
                if (w && h) {
                  setWidth(w);
                  setHeight(h);
                }
              }}
            >
              {RES_PRESETS.map((p) => (
                <option key={p.label} value={`${p.w}x${p.h}`}>
                  {p.label}
                </option>
              ))}
            </select>
          </div>

          <div className="bbs-field-row">
            <span className="bbs-field-label">Resolution</span>
            <NumericInput value={width} min={320} max={7680} step={2} precision={0} prefix="W" onChange={setWidth} />
            <NumericInput value={height} min={240} max={4320} step={2} precision={0} prefix="H" onChange={setHeight} />
          </div>

          <div className="bbs-field-row">
            <span className="bbs-field-label">FPS / Codec</span>
            <select className="bbs-select" value={fps} onChange={(e) => setFps(Number(e.target.value))}>
              {[24, 30, 60, 120].map((v) => (
                <option key={v} value={v}>
                  {v} fps
                </option>
              ))}
            </select>
            <select
              className="bbs-select"
              value={codec}
              onChange={(e) => setCodec(e.target.value as ExportRequest['codec'])}
            >
              <option value="h264">H.264 (.mp4)</option>
              <option value="vp9">VP9 (.webm)</option>
              <option value="prores">ProRes (.mov)</option>
              <option value="png_seq">PNG Sequence</option>
            </select>
          </div>

          <div className="bbs-field-row">
            <span className="bbs-field-label">Frames</span>
            <NumericInput
              value={startFrame}
              min={0}
              max={endFrame}
              step={1}
              precision={0}
              prefix="S"
              onChange={(v) => setStartFrame(Math.max(0, Math.round(v)))}
            />
            <NumericInput
              value={endFrame}
              min={startFrame + 1}
              max={99999}
              step={1}
              precision={0}
              prefix="E"
              onChange={(v) => setEndFrame(Math.max(startFrame + 1, Math.round(v)))}
            />
          </div>

          <div className="bbs-field-row">
            <span className="bbs-field-label">Save Path</span>
            <input
              type="text"
              className="bbs-text-input"
              value={outputPath}
              onChange={(e) => setOutputPath(e.target.value)}
            />
          </div>

          <div className="tabular" style={{ fontSize: 10, color: 'var(--text-meta)', paddingTop: 2 }}>
            {width} x {height} · {fps}fps · {frameCount}f ({durationSec}s) · {codec.toUpperCase()}
          </div>

          {isTauriRuntime() && (
            <div
              style={{
                marginTop: 8,
                paddingTop: 8,
                borderTop: '1px solid var(--border)',
                display: 'flex',
                flexDirection: 'column',
                gap: 6,
              }}
            >
              <div style={{ fontSize: 10, color: 'var(--text-meta)', display: 'flex', justifyContent: 'space-between' }}>
                <span>Desktop FFmpeg 오디오 합치기 (Mux)</span>
                <span style={{ color: ffmpegInfo?.available ? 'var(--good)' : '#f59e0b' }}>
                  {ffmpegInfo?.available ? 'FFmpeg 감지됨' : 'FFmpeg 미감지'}
                </span>
              </div>
              <div style={{ display: 'flex', gap: 4 }}>
                <button
                  type="button"
                  className="ui-btn-secondary"
                  style={{ flex: 1, fontSize: 10, padding: '4px 6px' }}
                  onClick={() =>
                    void pickMediaFile('Video', ['mp4', 'mov', 'webm', 'mkv']).then((p) => {
                      if (p) setMuxVideoPath(p);
                    })
                  }
                >
                  {muxVideoPath ? `영상: ${muxVideoPath.split(/[\\/]/).pop()}` : '영상 파일 선택'}
                </button>
                <button
                  type="button"
                  className="ui-btn-secondary"
                  style={{ flex: 1, fontSize: 10, padding: '4px 6px' }}
                  onClick={() =>
                    void pickMediaFile('Audio', ['wav', 'mp3', 'ogg', 'flac', 'm4a']).then((p) => {
                      if (p) setMuxAudioPath(p);
                    })
                  }
                >
                  {muxAudioPath ? `오디오: ${muxAudioPath.split(/[\\/]/).pop()}` : '오디오 파일 선택'}
                </button>
              </div>
              <div style={{ display: 'flex', gap: 4 }}>
                <button
                  type="button"
                  className="ui-btn-secondary"
                  style={{ flex: 1, fontSize: 10, padding: '4px 6px' }}
                  disabled={muxBusy || !ffmpegInfo?.available || !muxVideoPath || !muxAudioPath}
                  onClick={() => {
                    const outFile = muxVideoPath.replace(/(\.[^.]+)$/, '_muxed$1');
                    setMuxBusy(true);
                    setStatus('FFmpeg로 영상과 오디오를 합치는 중...');
                    void muxVideoAudio(muxVideoPath, muxAudioPath, outFile)
                      .then((res) => {
                        setStatus(`Mux 완료: ${res.outputPath}`);
                        return revealInExplorer(res.outputPath).catch(() => {});
                      })
                      .catch((e) => setStatus(`Mux 실패: ${e instanceof Error ? e.message : String(e)}`))
                      .finally(() => setMuxBusy(false));
                  }}
                >
                  {muxBusy ? '합치는 중...' : '영상 + 오디오 합치기'}
                </button>
                {muxVideoPath && (
                  <button
                    type="button"
                    className="ui-btn-secondary"
                    style={{ fontSize: 10, padding: '4px 8px' }}
                    onClick={() => void revealInExplorer(muxVideoPath).catch(() => {})}
                  >
                    폴더 열기
                  </button>
                )}
              </div>
            </div>
          )}

          {status ? (
            <div style={{ fontSize: 10, color: 'var(--good)' }}>{status}</div>
          ) : null}
        </div>

        <div className="bbs-modal-foot">
          <button type="button" className="ui-btn-secondary" onClick={onClose}>
            Cancel
          </button>
          <button
            type="button"
            className="ui-btn-primary"
            style={{ width: 120 }}
            data-testid="export-confirm-btn"
            onClick={() => {
              const sent = onStartExport?.({
                width,
                height,
                fps,
                startFrame,
                endFrame,
                codec,
                outputPath,
              });
              setStatus(
                sent
                  ? '모드로 Export 요청을 전송했습니다.'
                  : '오프라인 상태입니다. 모드 연결 후 Export가 실행됩니다.',
              );
            }}
          >
            Start Export
          </button>
        </div>
      </div>
    </div>
  );
}
