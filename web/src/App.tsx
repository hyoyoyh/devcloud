import { lazy, Suspense, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { boneNames } from './bbmodel/parser';
import { loadBbModelFile, type LoadedFile } from './bbmodel/loadFile';
import { ConnectionStatus } from './components/ConnectionStatus';
import { ModelLoader } from './components/ModelLoader';
import { ModelPanel } from './components/ModelPanel';
import { Outliner } from './components/Outliner';
import { PoseEditor } from './components/PoseEditor';
import { StatsPanel } from './components/StatsPanel';
import { useBridge } from './hooks/useBridge';
import { useFileDrop } from './hooks/useFileDrop';
import { usePoseLoop, type PoseMap } from './hooks/usePoseLoop';
import { BridgeClient } from './net/BridgeClient';
import { BONE_NAME, DEFAULT_URL, Target } from './protocol/packets';

// Three.js is ~700 kB: load it only when the viewport is first shown.
const ModelViewer = lazy(() => import('./components/ModelViewer').then((m) => ({ default: m.ModelViewer })));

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
  const live = useRef({ file, target });
  live.current = { file, target };

  const onSinePose = useCallback((p: PoseMap) => setPose(p), []);
  usePoseLoop(client, pose, target, sineMode, onSinePose);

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
        setBone(boneNames(loaded.model.root).find((n) => BONE_NAME.test(n)) ?? '');
        publishModel(loaded, live.current.target);
        client.sendReset(live.current.target);
      } catch (e) {
        setFileError(e instanceof Error ? e.message : String(e));
      }
    },
    [client, publishModel],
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
            <ModelViewer model={file?.model ?? null} pose={poseRef} selectedBone={file ? bone : null} />
          </Suspense>
        </section>

        <div className="studio-right">
          <PoseEditor
            pose={pose}
            bone={bone}
            showChips={!file}
            target={target}
            sineMode={sineMode}
            disabled={!connected}
            onPose={setPose}
            onBone={setBone}
            onTarget={setTarget}
            onSineMode={setSineMode}
            onReset={reset}
          />
        </div>
      </div>

      <div className="grid">
        <ModelPanel disabled={!connected} onApply={(id) => client.sendModel(target, id)} />
        <StatsPanel snapshot={snapshot} sending={snapshot.txHz > 0} />
      </div>
    </main>
  );
}
