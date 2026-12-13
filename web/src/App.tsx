import { lazy, Suspense, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { boneNames } from './bbmodel/parser';
import { loadBbModelFile, type LoadedFile } from './bbmodel/loadFile';
import { CameraPanel } from './components/CameraPanel';
import { CameraPip } from './components/CameraPip';
import type { CameraOverlayState } from './components/cameraOverlay';
import { ProjectBar } from './components/ProjectBar';
import { ConnectionStatus } from './components/ConnectionStatus';
import { IK_CHAIN_MAX, IK_CHAIN_MIN, IkPanel } from './components/IkPanel';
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
import { useVirtualCameraSync } from './hooks/useVirtualCameraSync';
import { loadProject, PROJECT_EXT, projectNameFromFileName, saveProject } from './project/project';
import { BridgeClient } from './net/BridgeClient';
import { BONE_NAME, DEFAULT_URL, IDENTITY_BONE, Target, type Bone, type CameraPose } from './protocol/packets';
import {
  CAMERA_TRACK,
  deleteCameraKey,
  emptyCameraTrack,
  lastCameraFrame,
  moveCameraKey,
  sampleCamera,
  sceneFrame,
  setCameraInterp,
  setCameraKey,
  type CameraTrack,
} from './timeline/camera';
import { ikChain as buildIkChain, maxRotated } from './ik/chain';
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
  const live = useRef({ file, target, playing: false, frame: 0, length: 0, camera: emptyCameraTrack() });
  live.current.file = file;
  live.current.target = target;

  const [timeline, setTimeline] = useState<TimelineData>(emptyTimeline);
  const [camera, setCamera] = useState<CameraTrack>(emptyCameraTrack);
  const [cameraEnabled, setCameraEnabled] = useState(false);
  const [streamOn, setStreamOn] = useState(true);
  const [lastSnapshot, setLastSnapshot] = useState<{ frame: number; pose: CameraPose } | null>(null);
  const [projectName, setProjectName] = useState('mcstudio-project');
  const [projectBusy, setProjectBusy] = useState(false);
  const [projectMessage, setProjectMessage] = useState<{ ok: boolean; text: string } | null>(null);
  live.current.length = timeline.length;
  live.current.camera = camera;
  const [autoKey, setAutoKey] = useState(true);

  // Keys and camera keys live only in memory: warn before a reload / tab close would throw unsaved ones away.
  // "Saved" = the exact timeline and camera objects last written to or read from a .mcstudio file (edits replace them).
  const saved = useRef<{ timeline: TimelineData; camera: CameraTrack }>({ timeline, camera });
  const unsaved =
    (timeline !== saved.current.timeline || camera !== saved.current.camera) &&
    (timeline.tracks.length > 0 || camera.keys.length > 0);
  const unsavedRef = useRef(unsaved);
  unsavedRef.current = unsaved;
  useEffect(() => {
    const onBeforeUnload = (e: BeforeUnloadEvent) => {
      if (!unsavedRef.current) return;
      e.preventDefault();
      e.returnValue = ''; // older Chromium needs returnValue set to show the prompt
    };
    window.addEventListener('beforeunload', onBeforeUnload);
    return () => window.removeEventListener('beforeunload', onBeforeUnload);
  }, []);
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

  // Camera at the playhead: drives the in-game virtual camera (when enabled) and the viewport overlay.
  const cameraPose = useMemo(() => sampleCamera(camera, player.frame), [camera, player.frame]);
  useVirtualCameraSync(client, cameraEnabled && connected ? cameraPose : null);
  const anchor = snapshot.status?.anchor ?? null;
  const overlay = useRef<CameraOverlayState>({ track: camera, pose: null, frame: null, selectedKey: null });
  overlay.current = {
    track: camera,
    pose: cameraPose,
    frame: sceneFrame(anchor, camera),
    selectedKey: selectedKey?.bone === CAMERA_TRACK ? selectedKey.frame : null,
  };
  // Turning the camera on needs keys; deleting the last one turns it off again.
  useEffect(() => {
    if (camera.keys.length === 0) setCameraEnabled(false);
  }, [camera.keys.length]);

  // F9 in game: the in-game view becomes a camera key at the playhead (replacing a key on the same frame).
  useEffect(
    () =>
      client.onCameraSnapshot(({ pose }) => {
        const frame = Math.max(0, Math.min(live.current.length, Math.round(live.current.frame)));
        setCamera((t) => setCameraKey(t, frame, pose, live.current.length));
        setSelectedKey({ bone: CAMERA_TRACK, frame });
        setLastSnapshot({ frame, pose });
      }),
    [client],
  );

  /** Bones were edited by hand (slider / gizmo / IK): with auto-key on, each becomes a key at the playhead. */
  const commitBones = useCallback(
    (entries: ReadonlyArray<readonly [string, Bone]>) => {
      setPose((p) => ({ ...p, ...Object.fromEntries(entries) }));
      if (!autoKey || live.current.playing || entries.length === 0) return;
      const frame = Math.round(live.current.frame);
      setTimeline((tl) => entries.reduce((acc, [name, value]) => setKey(acc, name, frame, value), tl));
      setSelectedKey({ bone: entries[entries.length - 1][0], frame });
    },
    [autoKey],
  );
  const onSliderPose = (next: PoseMap) => {
    if (bone && next[bone]) commitBones([[bone, next[bone]]]);
    else setPose(next);
  };
  const withRotation = (name: string, [rx, ry, rz]: readonly [number, number, number]): [string, Bone] => [
    name,
    { ...(poseRef.current[name] ?? IDENTITY_BONE), rx, ry, rz },
  ];
  const onGizmoRotate = useCallback(
    (name: string, rx: number, ry: number, rz: number) => commitBones([withRotation(name, [rx, ry, rz])]),
    [commitBones],
  );
  const onIkSolve = useCallback(
    (rotations: Record<string, [number, number, number]>) =>
      commitBones(Object.entries(rotations).map(([name, r]) => withRotation(name, r))),
    [commitBones],
  );

  // IK: the selected bone is the effector; `ikRotated` bones above it rotate.
  const [ikOn, setIkOn] = useState(false);
  const [ikRotated, setIkRotated] = useState(IK_CHAIN_MIN);
  const root = file?.model.root;
  const ikNames = useMemo(() => (root && ikOn ? buildIkChain(root, bone, ikRotated) : []), [root, ikOn, bone, ikRotated]);
  const ikActive = ikNames.length >= 2 && connected && !generating;

  const addKey = () => {
    if (!bone) return;
    const frame = Math.round(player.frame);
    setTimeline((tl) => setKey(tl, bone, frame, poseRef.current[bone] ?? IDENTITY_BONE));
    setSelectedKey({ bone, frame });
  };
  const removeKey = () => {
    if (!selectedKey) return;
    if (selectedKey.bone === CAMERA_TRACK) setCamera((t) => deleteCameraKey(t, selectedKey.frame));
    else setTimeline((tl) => deleteKey(tl, selectedKey.bone, selectedKey.frame));
    setSelectedKey(null);
  };

  // Space: play/pause. Delete: remove the selected key. Arrows: step one frame. Not while typing in a field.
  // Same as the transport buttons: playback and seeking take over from the sine test (otherwise `playing` turns on
  // while the sine generator keeps driving the pose, the playhead freezes and the gizmo stays locked).
  const togglePlay = () => {
    setSineMode(false);
    player.toggle();
  };
  const seekTo = (f: number) => {
    setSineMode(false);
    player.seek(f);
  };
  const actions = useRef({ toggle: togglePlay, seek: seekTo, removeKey });
  actions.current = { toggle: togglePlay, seek: seekTo, removeKey };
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

  /** Replaces the whole scene with a .mcstudio project and pushes its model and pose to the game. */
  const openProject = useCallback(
    async (f: File) => {
      setProjectBusy(true);
      try {
        const project = await loadProject(new Uint8Array(await f.arrayBuffer()));
        const model = project.models.find((m) => m.id === project.activeModel) ?? project.models[0] ?? null;
        setSineMode(false);
        player.seek(0);
        setFile(model);
        setFileError(null);
        setTarget(project.target);
        setTimeline(project.timeline);
        setCamera(project.camera);
        saved.current = { timeline: project.timeline, camera: project.camera };
        setCameraEnabled(project.cameraEnabled && project.camera.keys.length > 0);
        setPose(project.pose);
        setSelectedKey(null);
        setLastSnapshot(null);
        setBone(project.selectedBone || (model ? boneNames(model.model.root).find((n) => BONE_NAME.test(n)) ?? '' : 'head'));
        setProjectName(project.name || projectNameFromFileName(f.name));
        client.sendReset(project.target);
        if (model) publishModel(model, project.target);
        setProjectMessage({ ok: true, text: `불러옴: ${f.name}` });
      } catch (e) {
        setProjectMessage({ ok: false, text: `불러오기 실패: ${e instanceof Error ? e.message : String(e)}` });
      } finally {
        setProjectBusy(false);
      }
    },
    [client, publishModel, player],
  );

  const saveCurrentProject = async () => {
    setProjectBusy(true);
    try {
      const name = projectName.trim() || 'mcstudio-project';
      const bytes = await saveProject({
        name,
        models: file ? [file] : [],
        activeModel: file?.id ?? null,
        target,
        selectedBone: BONE_NAME.test(bone) ? bone : '',
        timeline,
        camera,
        cameraEnabled,
        pose,
      });
      saved.current = { timeline, camera };
      const url = URL.createObjectURL(new Blob([bytes as Uint8Array<ArrayBuffer>], { type: 'application/zip' }));
      const a = document.createElement('a');
      a.href = url;
      a.download = `${name.replace(/[\\/:*?"<>|]/g, '_')}${PROJECT_EXT}`;
      a.click();
      setTimeout(() => URL.revokeObjectURL(url), 10_000);
      setProjectMessage({ ok: true, text: `저장함: ${a.download} (${(bytes.length / 1024).toFixed(1)} KiB)` });
    } catch (e) {
      setProjectMessage({ ok: false, text: `저장 실패: ${e instanceof Error ? e.message : String(e)}` });
    } finally {
      setProjectBusy(false);
    }
  };

  const onFile = useCallback(
    async (f: File) => {
      if (f.name.toLowerCase().endsWith(PROJECT_EXT)) {
        await openProject(f);
        return;
      }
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
        if (loaded.id !== live.current.file?.id) setProjectName(loaded.id);
        publishModel(loaded, live.current.target);
        client.sendReset(live.current.target);
      } catch (e) {
        setFileError(e instanceof Error ? e.message : String(e));
      }
    },
    [client, publishModel, player, openProject],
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
        <ProjectBar
          name={projectName}
          busy={projectBusy}
          unsaved={unsaved}
          message={projectMessage}
          onName={setProjectName}
          onSave={() => void saveCurrentProject()}
          onOpen={(f) => void openProject(f)}
        />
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
              camera={overlay}
              pose={poseRef}
              selectedBone={file ? bone : null}
              gizmoEnabled={connected && !generating}
              ikChain={ikActive ? ikNames : null}
              onIkSolve={onIkSolve}
              onPick={setBone}
              onRotate={onGizmoRotate}
            />
          </Suspense>
          <CameraPip client={client} connected={connected} enabled={streamOn} onEnabled={setStreamOn} />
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
          <IkPanel
            enabled={ikOn}
            hasModel={!!file}
            rotated={ikRotated}
            maxRotated={root && bone ? maxRotated(root, bone) : 0}
            chain={ikNames}
            onEnabled={setIkOn}
            onRotated={(n) => setIkRotated(Math.max(IK_CHAIN_MIN, Math.min(IK_CHAIN_MAX, n)))}
          />
          <CameraPanel
            track={camera}
            enabled={cameraEnabled}
            connected={connected}
            pose={cameraPose}
            lastSnapshot={lastSnapshot}
            onEnabled={setCameraEnabled}
            onSmooth={(smooth) => setCamera((t) => ({ ...t, smooth }))}
            onClear={() => {
              setCamera((t) => ({ ...t, keys: [] }));
              if (selectedKey?.bone === CAMERA_TRACK) setSelectedKey(null);
            }}
          />
        </div>
      </div>

      <Timeline
        timeline={timeline}
        camera={camera}
        frame={player.frame}
        playing={player.playing}
        loop={player.loop}
        autoKey={autoKey}
        bone={bone}
        selectedKey={selectedKey}
        onTogglePlay={togglePlay}
        onLoop={player.setLoop}
        onAutoKey={setAutoKey}
        onSeek={seekTo}
        onAddKey={addKey}
        onDeleteKey={removeKey}
        onSelectBone={setBone}
        onSelectKey={setSelectedKey}
        onMoveKey={(k, to) => {
          if (k.bone === CAMERA_TRACK) setCamera((t) => moveCameraKey(t, k.frame, to, timeline.length));
          else setTimeline((tl) => moveKey(tl, k.bone, k.frame, to));
          setSelectedKey({ bone: k.bone, frame: to });
        }}
        onInterp={(patch) => {
          if (!selectedKey) return;
          if (selectedKey.bone === CAMERA_TRACK) setCamera((t) => setCameraInterp(t, selectedKey.frame, patch));
          else setTimeline((tl) => setInterpolation(tl, selectedKey.bone, selectedKey.frame, patch));
        }}
        onLength={(n) =>
          setTimeline((tl) => {
            const next = setLength(tl, n); // never shorter than the last camera key either
            return { ...next, length: Math.max(next.length, lastCameraFrame(live.current.camera)) };
          })
        }
        onFps={(n) => setTimeline((tl) => setFps(tl, n))}
      />

      <div className="grid">
        <ModelPanel disabled={!connected} onApply={(id) => client.sendModel(target, id)} />
        <StatsPanel snapshot={snapshot} sending={snapshot.txHz > 0} />
      </div>
    </main>
  );
}
