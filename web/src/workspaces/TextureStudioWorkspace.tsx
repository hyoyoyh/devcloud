import { useCallback, useEffect, useMemo, useRef, useState, type PointerEvent as ReactPointerEvent, type WheelEvent } from 'react';
import { IconTooltip } from '../components/IconTooltip';
import { isTauriRuntime, onNativeFsChange, unwatchNativeDirectory, watchNativeDirectory } from '../platform/tauri';
import {
  createDefaultTextureAdapter,
  pickTextureDirectory,
  supportsDirectoryPicker,
  TauriTextureAdapter,
  type TextureEntry,
  type TextureStorageAdapter,
} from '../textures/storageAdapter';

type PaintTool = 'brush' | 'eraser' | 'eyedropper' | 'bucket' | 'pan';

const SWATCH_PALETTE = [
  '#ffffff', '#d4d4d8', '#71717a', '#18181b',
  '#ef4444', '#f97316', '#f59e0b', '#facc15',
  '#84cc16', '#22c55e', '#10b981', '#14b8a6',
  '#06b6d4', '#38bdf8', '#3b82f6', '#6366f1',
  '#8b5cf6', '#a855f7', '#d946ef', '#ec4899',
  '#c89b7b', '#8c6248', '#4a3222', '#5d8a4b',
];

interface Props {
  connected: boolean;
  onSyncTextureToGame: (texturePath: string, pngBytes: Uint8Array, dataUrl: string) => void;
}

function hexToRgba(hex: string, alpha: number): [number, number, number, number] {
  const clean = hex.replace('#', '');
  const r = parseInt(clean.slice(0, 2), 16) || 0;
  const g = parseInt(clean.slice(2, 4), 16) || 0;
  const b = parseInt(clean.slice(4, 6), 16) || 0;
  return [r, g, b, Math.max(0, Math.min(255, Math.round(alpha)))];
}

function rgbaToHex(r: number, g: number, b: number): string {
  return '#' + [r, g, b].map((v) => v.toString(16).padStart(2, '0')).join('');
}

function floodFill(img: ImageData, sx: number, sy: number, fill: [number, number, number, number]): boolean {
  const { width, height, data } = img;
  if (sx < 0 || sy < 0 || sx >= width || sy >= height) return false;
  const startIdx = (sy * width + sx) * 4;
  const tr = data[startIdx];
  const tg = data[startIdx + 1];
  const tb = data[startIdx + 2];
  const ta = data[startIdx + 3];
  if (tr === fill[0] && tg === fill[1] && tb === fill[2] && ta === fill[3]) return false;

  const stack: number[] = [sx, sy];
  const visited = new Uint8Array(width * height);
  while (stack.length > 0) {
    const y = stack.pop()!;
    const x = stack.pop()!;
    const p = y * width + x;
    if (visited[p]) continue;
    const i = p * 4;
    if (data[i] !== tr || data[i + 1] !== tg || data[i + 2] !== tb || data[i + 3] !== ta) continue;
    visited[p] = 1;
    data[i] = fill[0];
    data[i + 1] = fill[1];
    data[i + 2] = fill[2];
    data[i + 3] = fill[3];
    if (x > 0) stack.push(x - 1, y);
    if (x + 1 < width) stack.push(x + 1, y);
    if (y > 0) stack.push(x, y - 1);
    if (y + 1 < height) stack.push(x, y + 1);
  }
  return true;
}

/**
 * Step C Texture Pixel Paint Studio:
 * - Decoupled via TextureStorageAdapter (File System Access API + local fallback, ready for Tauri).
 * - Left: File tree + directory mount / new 64x64 / PNG import.
 * - Center: 1px pixel grid canvas (Zoom, Pan, Brush, Eraser, Eyedropper, Bucket Fill, Undo/Redo).
 * - Right: Color palette + [저장 및 인게임 반영] (saves via adapter + sends UPDATE_TEXTURE packet).
 */
export function TextureStudioWorkspace({ connected, onSyncTextureToGame }: Props) {
  const [adapter, setAdapter] = useState<TextureStorageAdapter>(() => createDefaultTextureAdapter());
  const [entries, setEntries] = useState<TextureEntry[]>([]);
  const [activePath, setActivePath] = useState<string>('');
  const [tool, setTool] = useState<PaintTool>('brush');
  const [brushSize, setBrushSize] = useState<number>(1);
  const [color, setColor] = useState<string>('#38bdf8');
  const [alpha, setAlpha] = useState<number>(255);
  const [recentColors, setRecentColors] = useState<string[]>(['#38bdf8', '#ef4444', '#22c55e', '#facc15']);
  const [zoom, setZoom] = useState<number>(8);
  const [pan, setPan] = useState<{ x: number; y: number }>({ x: 0, y: 0 });
  const [showGrid, setShowGrid] = useState<boolean>(true);
  const [texSize, setTexSize] = useState<{ w: number; h: number }>({ w: 64, h: 64 });
  const [status, setStatus] = useState<string | null>(null);
  const [undoCount, setUndoCount] = useState(0);
  const [redoCount, setRedoCount] = useState(0);

  const canvasRef = useRef<HTMLCanvasElement>(null);
  const importRef = useRef<HTMLInputElement>(null);
  const undoStack = useRef<ImageData[]>([]);
  const redoStack = useRef<ImageData[]>([]);
  const painting = useRef(false);
  const panning = useRef<{ ox: number; oy: number; px: number; py: number } | null>(null);
  const activePathRef = useRef(activePath);
  activePathRef.current = activePath;
  const onSyncRef = useRef(onSyncTextureToGame);
  onSyncRef.current = onSyncTextureToGame;
  const lastSelfWriteRef = useRef<{ path: string; at: number } | null>(null);

  const syncHistoryCounts = () => {
    setUndoCount(undoStack.current.length);
    setRedoCount(redoStack.current.length);
  };

  const pushUndoSnapshot = () => {
    const ctx = canvasRef.current?.getContext('2d');
    if (!ctx || !canvasRef.current) return;
    const snap = ctx.getImageData(0, 0, canvasRef.current.width, canvasRef.current.height);
    undoStack.current.push(snap);
    if (undoStack.current.length > 40) undoStack.current.shift();
    redoStack.current = [];
    syncHistoryCounts();
  };

  const undo = () => {
    const ctx = canvasRef.current?.getContext('2d');
    if (!ctx || !canvasRef.current || undoStack.current.length === 0) return;
    const cur = ctx.getImageData(0, 0, canvasRef.current.width, canvasRef.current.height);
    redoStack.current.push(cur);
    const prev = undoStack.current.pop()!;
    ctx.putImageData(prev, 0, 0);
    syncHistoryCounts();
  };

  const redo = () => {
    const ctx = canvasRef.current?.getContext('2d');
    if (!ctx || !canvasRef.current || redoStack.current.length === 0) return;
    const cur = ctx.getImageData(0, 0, canvasRef.current.width, canvasRef.current.height);
    undoStack.current.push(cur);
    const next = redoStack.current.pop()!;
    ctx.putImageData(next, 0, 0);
    syncHistoryCounts();
  };

  const loadTextureIntoCanvas = useCallback(
    async (path: string, currentAdapter: TextureStorageAdapter) => {
      try {
        const bytes = await currentAdapter.readTexture(path);
        const blob = new Blob([bytes as Uint8Array<ArrayBuffer>], { type: 'image/png' });
        const url = URL.createObjectURL(blob);
        const img = new Image();
        img.onload = () => {
          const canvas = canvasRef.current;
          if (canvas) {
            canvas.width = img.width || 64;
            canvas.height = img.height || 64;
            setTexSize({ w: canvas.width, h: canvas.height });
            const ctx = canvas.getContext('2d');
            if (ctx) {
              ctx.imageSmoothingEnabled = false;
              ctx.clearRect(0, 0, canvas.width, canvas.height);
              ctx.drawImage(img, 0, 0);
            }
            undoStack.current = [];
            redoStack.current = [];
            syncHistoryCounts();
          }
          URL.revokeObjectURL(url);
        };
        img.src = url;
        setActivePath(path);
        setStatus(null);
      } catch (e) {
        setStatus(`로드 실패: ${e instanceof Error ? e.message : String(e)}`);
      }
    },
    [],
  );

  // Refresh file list whenever adapter changes
  useEffect(() => {
    let alive = true;
    void adapter.listTextures().then((list) => {
      if (!alive) return;
      setEntries(list);
      if (list.length > 0) {
        void loadTextureIntoCanvas(list[0].path, adapter);
      }
    });
    return () => {
      alive = false;
    };
  }, [adapter, loadTextureIntoCanvas]);

  // Live-watch mounted folder in Tauri desktop mode so external edits (Aseprite/Blockbench) auto-reload and sync
  useEffect(() => {
    if (!isTauriRuntime() || !(adapter instanceof TauriTextureAdapter)) return;
    let disposed = false;
    let unlisten: (() => void) | null = null;
    const watchedRoot = adapter.rootDir;

    void (async () => {
      try {
        const started = await watchNativeDirectory('textures', watchedRoot, ['png']);
        if (!started || disposed) return;
        unlisten = await onNativeFsChange((ev) => {
          if (disposed || ev.channel !== 'textures') return;
          void adapter.listTextures().then((list) => {
            if (!disposed) setEntries(list);
          });
          if (ev.kind === 'remove' || ev.relPath !== activePathRef.current) return;
          const self = lastSelfWriteRef.current;
          if (self && self.path === ev.relPath && Date.now() - self.at < 600) return;

          void (async () => {
            try {
              const bytes = await adapter.readTexture(ev.relPath);
              if (disposed) return;
              await loadTextureIntoCanvas(ev.relPath, adapter);
              const blob = new Blob([bytes as Uint8Array<ArrayBuffer>], { type: 'image/png' });
              const dataUrl = await new Promise<string>((resolve, reject) => {
                const reader = new FileReader();
                reader.onload = () => resolve(typeof reader.result === 'string' ? reader.result : '');
                reader.onerror = () => reject(reader.error);
                reader.readAsDataURL(blob);
              });
              if (!disposed && dataUrl) {
                onSyncRef.current(ev.relPath, bytes, dataUrl);
                setStatus(`외부 변경 자동 반영됨 (${ev.relPath})`);
              }
            } catch {
              // ignore transient partial write from external editor
            }
          })();
        });
      } catch {
        // watcher unavailable
      }
    })();

    return () => {
      disposed = true;
      unlisten?.();
      void unwatchNativeDirectory('textures').catch(() => {});
    };
  }, [adapter, loadTextureIntoCanvas]);

  const groupedEntries = useMemo(() => {
    const map = new Map<string, TextureEntry[]>();
    for (const e of entries) {
      const list = map.get(e.folder) ?? [];
      list.push(e);
      map.set(e.folder, list);
    }
    return Array.from(map.entries());
  }, [entries]);

  const pickColor = (hex: string) => {
    setColor(hex);
    setRecentColors((prev) => [hex, ...prev.filter((c) => c !== hex)].slice(0, 12));
  };

  const pixelCoords = (e: ReactPointerEvent<HTMLCanvasElement>): [number, number] | null => {
    const canvas = canvasRef.current;
    if (!canvas) return null;
    const rect = canvas.getBoundingClientRect();
    const x = Math.floor(((e.clientX - rect.left) / rect.width) * canvas.width);
    const y = Math.floor(((e.clientY - rect.top) / rect.height) * canvas.height);
    if (x < 0 || y < 0 || x >= canvas.width || y >= canvas.height) return null;
    return [x, y];
  };

  const applyDrawAt = (x: number, y: number) => {
    const canvas = canvasRef.current;
    const ctx = canvas?.getContext('2d');
    if (!canvas || !ctx) return;
    const half = Math.floor(brushSize / 2);
    if (tool === 'eraser') {
      ctx.clearRect(x - half, y - half, brushSize, brushSize);
    } else if (tool === 'brush') {
      const [r, g, b, a] = hexToRgba(color, alpha);
      ctx.fillStyle = `rgba(${r},${g},${b},${a / 255})`;
      ctx.fillRect(x - half, y - half, brushSize, brushSize);
    }
  };

  const onCanvasPointerDown = (e: ReactPointerEvent<HTMLCanvasElement>) => {
    if (tool === 'pan' || e.button === 1) {
      panning.current = { ox: e.clientX, oy: e.clientY, px: pan.x, py: pan.y };
      e.currentTarget.setPointerCapture(e.pointerId);
      return;
    }
    const pt = pixelCoords(e);
    if (!pt) return;
    const [x, y] = pt;
    const canvas = canvasRef.current!;
    const ctx = canvas.getContext('2d')!;

    if (tool === 'eyedropper') {
      const d = ctx.getImageData(x, y, 1, 1).data;
      pickColor(rgbaToHex(d[0], d[1], d[2]));
      setAlpha(d[3]);
      setTool('brush');
      return;
    }
    if (tool === 'bucket') {
      pushUndoSnapshot();
      const img = ctx.getImageData(0, 0, canvas.width, canvas.height);
      if (floodFill(img, x, y, hexToRgba(color, alpha))) {
        ctx.putImageData(img, 0, 0);
      }
      return;
    }
    pushUndoSnapshot();
    painting.current = true;
    e.currentTarget.setPointerCapture(e.pointerId);
    applyDrawAt(x, y);
  };

  const onCanvasPointerMove = (e: ReactPointerEvent<HTMLCanvasElement>) => {
    if (panning.current) {
      setPan({
        x: panning.current.px + (e.clientX - panning.current.ox),
        y: panning.current.py + (e.clientY - panning.current.oy),
      });
      return;
    }
    if (!painting.current) return;
    const pt = pixelCoords(e);
    if (pt) applyDrawAt(pt[0], pt[1]);
  };

  const onCanvasPointerUp = () => {
    painting.current = false;
    panning.current = null;
  };

  const onWheel = (e: WheelEvent<HTMLDivElement>) => {
    e.preventDefault();
    setZoom((z) => Math.max(1, Math.min(32, z + (e.deltaY < 0 ? 1 : -1))));
  };

  const createBlankTexture = async () => {
    const name = `custom_${entries.length + 1}.png`;
    const path = `textures/custom/${name}`;
    const c = document.createElement('canvas');
    c.width = 64;
    c.height = 64;
    const blob = await new Promise<Blob | null>((r) => c.toBlob(r, 'image/png'));
    if (!blob) return;
    const bytes = new Uint8Array(await blob.arrayBuffer());
    lastSelfWriteRef.current = { path, at: Date.now() };
    await adapter.saveTexture(path, bytes);
    const list = await adapter.listTextures();
    setEntries(list);
    await loadTextureIntoCanvas(path, adapter);
  };

  const importPngFile = async (f: File) => {
    const path = `textures/imported/${f.name}`;
    const bytes = new Uint8Array(await f.arrayBuffer());
    lastSelfWriteRef.current = { path, at: Date.now() };
    await adapter.saveTexture(path, bytes);
    const list = await adapter.listTextures();
    setEntries(list);
    await loadTextureIntoCanvas(path, adapter);
  };

  const mountDirectory = async () => {
    try {
      const fsAdapter = await pickTextureDirectory();
      if (fsAdapter) setAdapter(fsAdapter);
    } catch (e) {
      setStatus(`폴더 연결 취소/실패: ${e instanceof Error ? e.message : String(e)}`);
    }
  };

  const saveAndSync = async () => {
    const canvas = canvasRef.current;
    if (!canvas || !activePath) return;
    const blob = await new Promise<Blob | null>((r) => canvas.toBlob(r, 'image/png'));
    if (!blob) return;
    const pngBytes = new Uint8Array(await blob.arrayBuffer());
    lastSelfWriteRef.current = { path: activePath, at: Date.now() };
    await adapter.saveTexture(activePath, pngBytes);
    const dataUrl = canvas.toDataURL('image/png');
    onSyncTextureToGame(activePath, pngBytes, dataUrl);
    setStatus(connected ? `저장 및 인게임 반영 완료 (${activePath})` : `로컬 저장 완료 (오프라인)`);
  };

  return (
    <div className="ws-dock ws-textures" data-testid="workspace-textures">
      <input
        ref={importRef}
        type="file"
        accept="image/png"
        hidden
        onChange={(e) => {
          const f = e.target.files?.[0];
          if (f) void importPngFile(f);
          e.target.value = '';
        }}
      />

      {/* Left: File Tree */}
      <aside className="pane pane-left">
        <div className="pane-header">
          <span className="pixel-font">Textures</span>
          <span className="muted mono" style={{ fontSize: 10 }}>{adapter.rootLabel}</span>
        </div>
        <div className="pane-body" style={{ borderBottom: '1px solid var(--border)', display: 'flex', flexDirection: 'column', gap: 4 }}>
          <div className="field-row">
            <button type="button" className="btn btn-xs btn-primary flex-1" data-testid="tex-new-btn" onClick={() => void createBlankTexture()}>
              + 새 64×64
            </button>
            <button type="button" className="btn btn-xs flex-1" onClick={() => importRef.current?.click()}>
              PNG 불러오기
            </button>
          </div>
          {supportsDirectoryPicker() && (
            <button type="button" className="btn btn-xs" data-testid="tex-mount-fs" onClick={() => void mountDirectory()}>
              로컬 폴더 연결
            </button>
          )}
        </div>
        <div className="pane-scroll" data-testid="tex-file-tree">
          {groupedEntries.map(([folder, list]) => (
            <div key={folder} className="tex-tree-group">
              <div className="tex-tree-folder muted mono">📁 {folder}</div>
              {list.map((entry) => (
                <button
                  key={entry.path}
                  type="button"
                  className={`tex-tree-item mono${entry.path === activePath ? ' active' : ''}`}
                  data-testid={`tex-item-${entry.name}`}
                  onClick={() => void loadTextureIntoCanvas(entry.path, adapter)}
                >
                  {entry.name}
                </button>
              ))}
            </div>
          ))}
        </div>
      </aside>

      {/* Center: 1px Pixel Grid Canvas */}
      <section className="tex-canvas-stage">
        <div className="tex-toolbar">
          {(
            [
              ['brush', '브러시 (B)', '✎'],
              ['eraser', '지우개 (E)', '⌫'],
              ['eyedropper', '스포이드 (I)', '⌖'],
              ['bucket', '페인트 통 (G)', '▧'],
              ['pan', '팬 이동 (H)', '✋'],
            ] as ReadonlyArray<[PaintTool, string, string]>
          ).map(([id, label, icon]) => (
            <IconTooltip key={id} label={label}>
              <button
                type="button"
                className={`btn btn-xs${tool === id ? ' btn-primary' : ''}`}
                data-testid={`tex-tool-${id}`}
                onClick={() => setTool(id)}
              >
                {icon}
              </button>
            </IconTooltip>
          ))}

          <span className="topbar-sep" />

          <label className="field-inline">
            <span className="muted">크기</span>
            <select className="input-xs mono" value={brushSize} onChange={(e) => setBrushSize(Number(e.target.value))}>
              {[1, 2, 4].map((s) => (
                <option key={s} value={s}>
                  {s}px
                </option>
              ))}
            </select>
          </label>

          <label className="toggle">
            <input type="checkbox" checked={showGrid} onChange={(e) => setShowGrid(e.target.checked)} />
            1px 그리드
          </label>

          <span className="topbar-sep" />

          <button type="button" className="btn btn-xs" data-testid="tex-undo" disabled={undoCount === 0} onClick={undo}>
            ↶ ({undoCount})
          </button>
          <button type="button" className="btn btn-xs" data-testid="tex-redo" disabled={redoCount === 0} onClick={redo}>
            ↷ ({redoCount})
          </button>

          <span className="spacer" />

          <button type="button" className="btn btn-xs" onClick={() => setZoom((z) => Math.max(1, z - 2))}>
            -
          </button>
          <span className="mono muted" style={{ minWidth: 36, textAlign: 'center' }}>
            {zoom}x
          </span>
          <button type="button" className="btn btn-xs" onClick={() => setZoom((z) => Math.min(32, z + 2))}>
            +
          </button>
          <button type="button" className="btn btn-xs" onClick={() => { setZoom(8); setPan({ x: 0, y: 0 }); }}>
            초기화
          </button>
        </div>

        <div className="tex-viewport" onWheel={onWheel}>
          <div
            className="tex-canvas-frame"
            style={{
              width: texSize.w * zoom,
              height: texSize.h * zoom,
              transform: `translate(${pan.x}px, ${pan.y}px)`,
            }}
          >
            <canvas
              ref={canvasRef}
              width={64}
              height={64}
              className="tex-pixel-canvas"
              data-testid="tex-pixel-canvas"
              onPointerDown={onCanvasPointerDown}
              onPointerMove={onCanvasPointerMove}
              onPointerUp={onCanvasPointerUp}
            />
            {showGrid && zoom >= 4 && (
              <div
                className="tex-pixel-grid"
                style={{ backgroundSize: `${zoom}px ${zoom}px` }}
              />
            )}
          </div>
        </div>
      </section>

      {/* Right: Palette & Save/In-Game Sync */}
      <aside className="pane pane-right">
        <div className="pane-header">
          <span className="pixel-font">팔레트 &amp; 반영</span>
          <span className="muted mono">{texSize.w}×{texSize.h}</span>
        </div>
        <div className="pane-scroll pane-body">
          <div className="prop-group-title">현재 색상</div>
          <div className="field-row" style={{ marginBottom: 6 }}>
            <input
              type="color"
              value={color}
              onChange={(e) => pickColor(e.target.value)}
              style={{ width: 36, height: 26, border: 'none', background: 'none' }}
            />
            <input
              type="text"
              className="input-xs mono flex-1"
              value={color}
              onChange={(e) => /^#[0-9a-fA-F]{6}$/.test(e.target.value) && pickColor(e.target.value)}
            />
          </div>
          <div className="axis">
            <span className="axis-label muted">A</span>
            <input
              type="range"
              min={0}
              max={255}
              value={alpha}
              onChange={(e) => setAlpha(Number(e.target.value))}
            />
            <span className="mono muted">{alpha}</span>
          </div>

          <div className="prop-group-title">팔레트</div>
          <div className="tex-swatch-grid">
            {SWATCH_PALETTE.map((hex) => (
              <button
                key={hex}
                type="button"
                className={`tex-swatch${color.toLowerCase() === hex ? ' active' : ''}`}
                style={{ background: hex }}
                title={hex}
                onClick={() => pickColor(hex)}
              />
            ))}
          </div>

          <div className="prop-group-title">최근 색상</div>
          <div className="tex-swatch-grid">
            {recentColors.map((hex) => (
              <button
                key={hex}
                type="button"
                className="tex-swatch"
                style={{ background: hex }}
                onClick={() => pickColor(hex)}
              />
            ))}
          </div>

          <div className="prop-group-title">인게임 반영</div>
          <button
            type="button"
            className="btn btn-primary pixel-font"
            style={{ width: '100%', justifyContent: 'center' }}
            data-testid="tex-save-sync-btn"
            disabled={!activePath}
            onClick={() => void saveAndSync()}
          >
            저장 및 인게임 반영
          </button>
          {status && (
            <div className="tone-good mono" style={{ fontSize: 10, marginTop: 6 }}>
              {status}
            </div>
          )}
        </div>
      </aside>
    </div>
  );
}
