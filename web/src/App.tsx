import { lazy, Suspense, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { boneNames } from './bbmodel/parser';
import { loadBbModelFile, type LoadedFile } from './bbmodel/loadFile';
import { ConnectionStatus } from './components/ConnectionStatus';
import { ModelLoader } from './components/ModelLoader';
import { ModelPanel } from './components/ModelPanel';
import { Outliner } from './components/Outliner';
import { PoseEditor } from './components/PoseEditor';
import { Timeline, type KeyRef } from './components/Timeline';
import { StatsPanel } from './components/StatsPanel';
import { useBridge } from './hooks/useBridge';
import { useFileDrop } from './hooks/useFileDrop';
import { sinePose, usePoseLoop, type PoseGenerator, type PoseMap } from './hooks/usePoseLoop';
import { useTimelinePlayer } from './hooks/useTimelinePlayer';
import { BridgeClient } from './net/BridgeClient';
import { BONE_NAME, DEFAULT_URL, IDENTITY_BONE, Target, type Bone } from './protocol/packets';
import {
  deleteKey,
  emptyTimeline,
  moveKey,
  sampleTimeline,
  setFps,
  setInterpolation,
  setKey,
  setLength,
  type Timeline as TimelineData,
} from './timeline/model';

// Three.js is ~700 kB: load it only when the viewport is first shown.
const ModelViewer = lazy(() => import('./components/ModelViewer').then((m) => ({ default: m.ModelViewer })));

const sineGenerator: PoseGenerator = (now) => sinePose(now / 1000);

// ?ws=ws://localhost:25581 overrides the bridge address (handy for the standalone dev server).
const BRIDGE_URL = new URLSearchParams(location.search).get('ws') ?? DEFAULT_URL;

export default function App() {
  const client = useMemo(() => new BridgeClient(BRIDGE_URL), []);
  const snapshot = useBridge(client);
  const [pose, setPose] = useState<PoseMap>({});
  const [target, setTarget] = useState<Target>(Target.SELECTED);
  const [sineMode, setSineMode] = useState(false);
  const [bone, setBone] = useState('head');
  const [file, setFile] = useState<LoadedFile | null>(null);
  const [fileError, setFileError] = useState<string | null>(null);
  const connected = snapshot.state === 'open';

  // Read by the viewer every animation frame and by the reconnect handler below.
  const poseRef = useRef(pose);
  poseRef.current = pose;
  const live = useRef({ file, target, playing: false, frame: 0 });
  live.current.file = file;
  live.current.target = target;

  const [timeline, setTimeline] = useState<TimelineData>(emptyTimeline);
  const [autoKey, setAutoKey] = useState(true);
  const [selectedKey, setSelectedKey] = useState<KeyRef | null>(null);

  // Scrubbing / pausing: show (and, through the dirty flag, send) every animated bone at the new frame.
  const sampleAt = useCallback(
    (frame: number) => setPose((p) => ({ ...p, ...sampleTimeline(timeline, frame) })),
    [timeline],
  );
  const player = useTimelinePlayer(timeline, poseRef, sampleAt);
  const generating = sineMode || player.playing;
  const generator = sineMode ? sineGenerator : player.generator;
  usePoseLoop(client, pose, target, generator, setPose);

  // Keys, curves or the length changed while paused: the pose at the playhead may have changed with them.
  const firstTimeline = useRef(true);
  useEffect(() => {
    if (firstTimeline.current) {
      firstTimeline.current = false;
      return;
    }
    if (!live.current.playing) setPose((p) => ({ ...p, ...sampleTimeline(timeline, Math.round(live.current.frame)) }));
  }, [timeline]);
  live.current.playing = player.playing;
  live.current.frame = player.frame;

  /** A bone was edited by hand (slider / gizmo): with auto-key on, it becomes a key at the playhead. */
  const commitBone = useCallback(
    (name: string, value: Bone) => {
      setPose((p) => ({ ...p, [name]: value }));
      if (!autoKey || live.current.playing) return;
      const frame = Math.round(live.current.frame);
      setTimeline((tl) => setKey(tl, name, frame, value));
      setSelectedKey({ bone: name, frame });
    },
    [autoKey],
  );
  const onSliderPose = (next: PoseMap) => {
    if (bone && next[bone]) commitBone(bone, next[bone]);
    else setPose(next);
  };
  const onGizmoRotate = useCallback(
    (name: string, rx: number, ry: number, rz: number) =>
      commitBone(name, { ...(poseRef.current[name] ?? IDENTITY_BONE), rx, ry, rz }),
    [commitBone],
  );

  const addKey = () => {
    if (!bone) return;
    const frame = Math.round(player.frame);
    setTimeline((tl) => setKey(tl, bone, frame, poseRef.current[bone] ?? IDENTITY_BONE));
    setSelectedKey({ bone, frame });
  };
  const removeKey = () => {
    if (!selectedKey) return;
    setTimeline((tl) => deleteKey(tl, selectedKey.bone, selectedKey.frame));
    setSelectedKey(null);
  };

  // Space: play/pause. Delete: remove the selected key. Arrows: step one frame. Not while typing in a field.
  const actions = useRef({ toggle: player.toggle, seek: player.seek, removeKey });
  actions.current = { toggle: player.toggle, seek: player.seek, removeKey };
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const t = e.target as HTMLElement | null;
      if (t && /^(INPUT|SELECT|TEXTAREA|BUTTON)$/.test(t.tagName)) return;
      if (e.code === 'Space') {
        e.preventDefault();
        actions.current.toggle();
      } else if (e.key === 'Delete' || e.key === 'Backspace') {
        actions.current.removeKey();
      } else if (e.key === 'ArrowLeft' || e.key === 'ArrowRight') {
        actions.current.seek(Math.round(live.current.frame) + (e.key === 'ArrowLeft' ? -1 : 1));
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  /** UPLOAD_MODEL, then SET_MODEL: the mod handles both in order on the same connection. */
  const publishModel = useCallback(
    (f: LoadedFile, t: Target) => {
      client.sendUploadModel(f.id, f.data);
      client.sendModel(t, `bbmodel:${f.id}`);
    },
    [client],
  );

  // The mod forgets uploads when the game restarts: the dashboard re-sends its model on every (re)connect.
  useEffect(
    () =>
      client.onOpen(() => {
        const { file: f, target: t } = live.current;
        if (f) publishModel(f, t);
      }),
    [client, publishModel],
  );

  const onFile = useCallback(
    async (f: File) => {
      try {
        const loaded = await loadBbModelFile(f);
        setFileError(null);
        setFile(loaded);
        setSineMode(false);
        setPose({});
        if (loaded.id !== live.current.file?.id) {
          setTimeline(emptyTimeline());
          setSelectedKey(null);
          player.seek(0);
        }
        setBone(boneNames(loaded.model.root).find((n) => BONE_NAME.test(n)) ?? '');
        publishModel(loaded, live.current.target);
        client.sendReset(live.current.target);
      } catch (e) {
        setFileError(e instanceof Error ? e.message : String(e));
      }
    },
    [client, publishModel, player],
  );
  const viewportDrop = useFileDrop(onFile);

  const reset = () => {
    setSineMode(false);
    setPose({});
    client.sendReset(target);
  };

  return (
    <main>
      <header>
        <h1>MC-Studio Bridge</h1>
        <ConnectionStatus url={BRIDGE_URL} snapshot={snapshot} />
      </header>

      <div className="studio">
        <section className="card studio-left">
          <h2>모델 · 본 계층</h2>
          <ModelLoader
            file={file}
            error={fileError}
            uploadStatus={snapshot.modelStatus}
            connected={connected}
            onFile={onFile}
            onApply={() => file && client.sendModel(target, `bbmodel:${file.id}`)}
          />
          {file && (
            <Outliner root={file.model.root} pose={pose} selected={bone} onSelect={setBone} />
          )}
        </section>

        <section
          className={`card studio-viewport${viewportDrop.dragging ? ' dragging' : ''}`}
          {...viewportDrop.handlers}
        >
          <Suspense fallback={<p className="viewer-msg">뷰어 로딩 중…</p>}>
            <ModelViewer
              model={file?.model ?? null}
              pose={poseRef}
              selectedBone={file ? bone : null}
              gizmoEnabled={connected && !generating}
              onPick={setBone}
              onRotate={onGizmoRotate}
            />
          </Suspense>
        </section>

        <div className="studio-right">
          <PoseEditor
            pose={pose}
            bone={bone}
            showChips={!file}
            target={target}
            sineMode={sineMode}
            playing={player.playing}
            disabled={!connected}
            onPose={onSliderPose}
            onBone={setBone}
            onTarget={setTarget}
            onSineMode={(on) => {
              if (on) player.pause();
              setSineMode(on);
            }}
            onReset={reset}
          />
        </div>
      </div>

      <Timeline
        timeline={timeline}
        frame={player.frame}
        playing={player.playing}
        loop={player.loop}
        autoKey={autoKey}
        bone={bone}
        selectedKey={selectedKey}
        onTogglePlay={() => {
          setSineMode(false);
          player.toggle();
        }}
        onLoop={player.setLoop}
        onAutoKey={setAutoKey}
        onSeek={(f) => {
          setSineMode(false);
          player.seek(f);
        }}
        onAddKey={addKey}
        onDeleteKey={removeKey}
        onSelectBone={setBone}
        onSelectKey={setSelectedKey}
        onMoveKey={(k, to) => {
          setTimeline((tl) => moveKey(tl, k.bone, k.frame, to));
          setSelectedKey({ bone: k.bone, frame: to });
        }}
        onInterp={(patch) =>
          selectedKey && setTimeline((tl) => setInterpolation(tl, selectedKey.bone, selectedKey.frame, patch))
        }
        onLength={(n) => setTimeline((tl) => setLength(tl, n))}
        onFps={(n) => setTimeline((tl) => setFps(tl, n))}
      />

      <div className="grid">
        <ModelPanel disabled={!connected} onApply={(id) => client.sendModel(target, id)} />
        <StatsPanel snapshot={snapshot} sending={snapshot.txHz > 0} />
      </div>
    </main>
  );
}
