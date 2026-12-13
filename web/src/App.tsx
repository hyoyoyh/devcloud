import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { boneNames } from './bbmodel/parser';
import { loadBbModelFile, loadedFileFromBytes, type LoadedFile } from './bbmodel/loadFile';
import { getTestSkinLoadedFile } from './bbmodel/testSkinModel';
import { BottomGlobalBar } from './components/BottomGlobalBar';
import { MinecraftManagerModal } from './components/MinecraftManagerModal';
import { ProjectLobby } from './components/ProjectLobby';
import { ProjectTabBar } from './components/ProjectTabBar';
import { SettingsModal } from './components/SettingsModal';
import {
  duplicateTimelineClip,
  splitCameraClip,
  splitTimelineClip,
  type KeyframeInterpPreset,
} from './components/timeline/timelineOps';
import type { CameraOverlayState } from './components/cameraOverlay';
import { useMultiActorSyncLoop } from './hooks/useActorPropertyLoop';
import { useBridge } from './hooks/useBridge';
import { useMultiActorPoseLoop, type PoseMap } from './hooks/usePoseLoop';
import { useTimelinePlayer } from './hooks/useTimelinePlayer';
import { sampleActionPreset } from './library/actions';
import { BridgeClient } from './net/BridgeClient';
import {
  checkModInstall,
  clearNativeAutosave,
  DEFAULT_DESKTOP_UI_ZOOM,
  detectFfmpeg,
  getDesktopAppInfo,
  getGlobalShortcutsStatus,
  installModJar,
  isPipOverlayOpen,
  isTauriRuntime,
  listNativeBbModelFiles,
  onGlobalShortcut,
  onNativeFsChange,
  onPipAction,
  pickOpenProjectPath,
  pickSaveProjectPath,
  readNativeAutosaveBytes,
  readNativeAutosaveMeta,
  readNativeBinaryFile,
  readNativeProjectFile,
  setDesktopUiZoom,
  setGlobalShortcutsEnabled,
  setMainAlwaysOnTop,
  setPipAlwaysOnTop as setNativePipAlwaysOnTop,
  takeLaunchFile,
  togglePipOverlay,
  unwatchNativeDirectory,
  watchNativeDirectory,
  writeNativeAutosave,
  writeNativeProjectFile,
  type DesktopAction,
  type DesktopAppInfo,
  type FfmpegInfo,
  type GlobalShortcutsStatus,
  type ModInstallStatus,
  type NativeAutosaveMeta,
} from './platform/tauri';
import { loadProject, PROJECT_EXT, ProjectError, projectNameFromFileName, saveProject } from './project/project';
import {
  BONE_NAME,
  DEFAULT_URL,
  IDENTITY_BONE,
  STREAM_PRESETS,
  Target,
  type ActorInfo,
  type Bone,
  type CameraPose,
  type StreamPresetId,
} from './protocol/packets';
import { ikChain as buildIkChain, maxRotated } from './ik/chain';
import {
  commitProjectEdit,
  createLobbyTab,
  createProjectTab,
  jumpToHistoryIndex,
  loadRecentProjects,
  markProjectSaved,
  promoteLobbyTab,
  recordRecentProject,
  redoProjectTab,
  undoProjectTab,
  updateProjectStateSilent,
} from './studio/projectTabs';
import {
  deleteBbsKey,
  evaluateActorRuntimeProps,
  evaluateActorWorldTransform,
  hasTransformKeyframes,
  moveBbsKey,
  patchActorBbs,
} from './studio/bbsEvaluator';
import {
  applyReplayFrameToActor,
  loadReplayFixedBones,
  replayTickToFrame,
  saveReplayFixedBones,
} from './studio/replay';
import {
  loadShortcutMap,
  matchShortcutEvent,
  saveShortcutMap,
  type ShortcutMap,
} from './studio/shortcuts';
import {
  createActor,
  createCameraClip,
  getActiveActor,
  getActiveCameraClip,
  getActorBbs,
  parseFormModel,
  resolveActorProtocolTarget,
  updateActiveActor,
  updateActiveCameraClip,
} from './studio/state';
import type {
  Actor,
  AspectRatioMask,
  AudioTrackItem,
  BbsTrackChannel,
  CameraClip,
  EditorMode,
  FormNode,
  GraphKeyMeta,
  PanelOverlay,
  ProjectTab,
  RecentProjectMeta,
  SelectedKeyframeRef,
  StudioState,
  TimelineClip,
  TimelineClipType,
  WorldEnvState,
} from './studio/types';
import { toProtocolModelId } from './library/templates';
import {
  deleteCameraKey,
  normalizePose,
  sceneFrame,
  setCameraKey,
} from './timeline/camera';
import {
  anchorToWorldTransform,
  cameraSequenceLength,
  defaultPoseForAnchor,
  defaultTimelineClipParams,
  evaluateCameraSequence,
  sampleClipPreviewPath,
  type ActorId,
  type WorldTransform,
} from './timeline/cameraEvaluator';
import {
  deleteKey,
  emptyTimeline,
  sampleTimeline,
  setFps,
  setKey,
  setLength,
  type Timeline as TimelineData,
} from './timeline/model';
import { ModelLibraryWorkspace } from './workspaces/ModelLibraryWorkspace';
import { StudioEditor } from './workspaces/StudioEditor';
import { TextureStudioWorkspace } from './workspaces/TextureStudioWorkspace';

const BRIDGE_URL = new URLSearchParams(location.search).get('ws') ?? DEFAULT_URL;

function sameCameraPose(a: CameraPose | null | undefined, b: CameraPose | null): boolean {
  if (a === b) return true;
  if (!a || !b) return false;
  return (
    a.x === b.x &&
    a.y === b.y &&
    a.z === b.z &&
    a.yaw === b.yaw &&
    a.pitch === b.pitch &&
    a.roll === b.roll &&
    a.fov === b.fov
  );
}

function makeEmptyProjectTab(tab: ProjectTab, workspace: EditorMode = 'camera'): ProjectTab {
  return {
    ...tab,
    state: {
      ...tab.state,
      workspace,
      actors: [],
      activeActorId: '',
    },
  };
}

export default function App() {
  const client = useMemo(() => new BridgeClient(BRIDGE_URL), []);
  const snapshot = useBridge(client);
  const connected = snapshot.state === 'open';

  // Multi-project tabs & Lobby state (start on Lobby screen on app launch)
  const [tabs, setTabs] = useState<ProjectTab[]>(() => [createLobbyTab('Lobby')]);
  const [activeTabId, setActiveTabId] = useState<string | null>(() => null);
  const [inLobby, setInLobby] = useState(false);
  const [recentProjects, setRecentProjects] = useState<RecentProjectMeta[]>(() => loadRecentProjects());
  const [panelOverlay, setPanelOverlay] = useState<PanelOverlay>('none');
  const [mcManagerOpen, setMcManagerOpen] = useState(false);
  const [streamPreset, setStreamPreset] = useState<StreamPresetId>(() => {
    try {
      const saved = localStorage.getItem('mcstudio.streamPreset.v1') as StreamPresetId | null;
      if (saved && saved in STREAM_PRESETS) return saved;
    } catch {
      // ignore storage errors
    }
    return 'standard';
  });
  const handleStreamPresetChange = useCallback((next: StreamPresetId) => {
    setStreamPreset(next);
    try {
      localStorage.setItem('mcstudio.streamPreset.v1', next);
    } catch {
      // ignore storage errors
    }
  }, []);
  const [replayCountdownSec, setReplayCountdownSec] = useState<number>(() => {
    try {
      const saved = Number(localStorage.getItem('mcstudio.replayCountdownSec.v1'));
      if (Number.isFinite(saved) && saved >= 0 && saved <= 15) return Math.round(saved);
    } catch {
      // ignore
    }
    return 3;
  });
  const handleReplayCountdownChange = useCallback((sec: number) => {
    const clamped = Math.max(0, Math.min(15, Math.round(sec)));
    setReplayCountdownSec(clamped);
    try {
      localStorage.setItem('mcstudio.replayCountdownSec.v1', String(clamped));
    } catch {
      // ignore
    }
  }, []);
  const [replayRecTicks, setReplayRecTicks] = useState<number | null>(null);
  const replayStartFrameRef = useRef(0);
  const replayRecCountRef = useRef(0);
  const replayCountdownRef = useRef(replayCountdownSec);
  replayCountdownRef.current = replayCountdownSec;
  // F7 "Fix": parts whose angles are not recorded (they keep their current keys / pose).
  const [replayFixedBones, setReplayFixedBones] = useState<Set<string>>(() => loadReplayFixedBones());
  const replayFixedRef = useRef(replayFixedBones);
  replayFixedRef.current = replayFixedBones;
  const handleReplayFixedBonesChange = useCallback((next: Set<string>) => {
    setReplayFixedBones(next);
    saveReplayFixedBones(next);
  }, []);
  // Actor that an F7 take is being written into: hidden in game while recording (the player is the performer).
  const [replayActorId, setReplayActorId] = useState<string | null>(null);
  const replayActorRef = useRef<string | null>(null);
  const [libraryLaunch, setLibraryLaunch] = useState<{
    form: FormNode | null;
    openEditor: boolean;
    pickPrompt?: string | null;
  }>({
    form: null,
    openEditor: true,
    pickPrompt: null,
  });
  const pendingSpawnRef = useRef<{ worldPos: [number, number, number]; rayDir?: [number, number, number] } | null>(null);

  const activeTab = useMemo(() => {
    if (tabs.length === 0) return null;
    return tabs.find((t) => t.id === activeTabId) ?? tabs[0];
  }, [tabs, activeTabId]);

  // Keep activeTabId synced with first tab on initial mount
  useEffect(() => {
    if (!activeTabId && tabs[0]) setActiveTabId(tabs[0].id);
  }, [activeTabId, tabs]);

  const fallbackTab = useMemo(() => createProjectTab('Project-1'), []);
  const currentTab = activeTab ?? fallbackTab;
  const studio = currentTab.state;
  const editorMode: EditorMode = studio.workspace === 'model' ? 'model' : 'camera';

  // Gesture epoch: incremented whenever a mouse drag / key confirm finishes so each continuous drag
  // (e.g. 1 -> 2 -> ... -> 10) coalesces into ONE Undo step while the next drag starts a fresh step.
  const gestureEpochRef = useRef(0);
  useEffect(() => {
    const bump = () => {
      gestureEpochRef.current += 1;
    };
    const onKeyEnd = (e: KeyboardEvent) => {
      if (e.key === 'Enter' || e.key === 'Escape') bump();
    };
    const onGlobalContextMenu = (e: MouseEvent) => {
      const el = e.target as HTMLElement | null;
      if (el && (el.tagName === 'INPUT' || el.tagName === 'TEXTAREA' || el.isContentEditable)) {
        return;
      }
      e.preventDefault();
    };
    window.addEventListener('pointerup', bump, true);
    window.addEventListener('pointercancel', bump, true);
    window.addEventListener('keydown', onKeyEnd, true);
    window.addEventListener('contextmenu', onGlobalContextMenu, true);
    return () => {
      window.removeEventListener('pointerup', bump, true);
      window.removeEventListener('pointercancel', bump, true);
      window.removeEventListener('keydown', onKeyEnd, true);
      window.removeEventListener('contextmenu', onGlobalContextMenu, true);
    };
  }, []);

  // Mutate active tab's StudioState with Undo/Redo history & dirty (*) tracking
  const mutateStudio = useCallback(
    (updater: (prev: StudioState) => StudioState, label = '편집', recordHistory = true, coalesceGroup?: string) => {
      const coalesceKey = coalesceGroup ? `${gestureEpochRef.current}:${coalesceGroup}` : undefined;
      setTabs((prevTabs) =>
        prevTabs.map((t) => {
          if (t.id !== (activeTabId ?? prevTabs[0]?.id)) return t;
          const nextState = updater(t.state);
          return recordHistory
            ? commitProjectEdit(t, nextState, label, coalesceKey)
            : updateProjectStateSilent(t, nextState);
        }),
      );
    },
    [activeTabId],
  );

  const activeActor = getActiveActor(studio);
  const activeClip = getActiveCameraClip(studio);
  const pose = activeActor.form.basePose;
  const target = resolveActorProtocolTarget(activeActor);
  const timeline = activeActor.poseTracks;
  const ikOn = activeActor.form.ik.enabled;
  const ikRotated = activeActor.form.ik.chainLength;
  const camera = activeClip.transformTrack;
  const timelineClips = studio.timelineClips ?? [];
  const audioTracks = studio.audioTracks ?? [];
  const worldEnv: WorldEnvState = studio.worldEnv ?? { lockTime: false, timeOfDay: 6000, weather: 'clear' };
  const aspectRatio: AspectRatioMask = studio.aspectRatio ?? 'none';
  const graphMeta = studio.graphMeta ?? {};

  // Ephemeral runtime state (per-actor .bbmodel files so adding/switching models keeps each actor's model)
  const [sineMode, setSineMode] = useState(false);
  const [bone, setBone] = useState('head');
  const [actorFiles, setActorFiles] = useState<Record<string, LoadedFile | null>>({});
  const activeActorIdRef = useRef(activeActor.id);
  activeActorIdRef.current = activeActor.id;
  const file = actorFiles[activeActor.id] ?? null;
  const setFile = useCallback((next: LoadedFile | null, actorId?: string) => {
    const id = actorId ?? activeActorIdRef.current;
    setActorFiles((prev) => ({ ...prev, [id]: next }));
  }, []);
  const [fileError, setFileError] = useState<string | null>(null);
  const [gizmoMode, setGizmoMode] = useState<'rotate' | 'translate'>('rotate');
  const [cameraEnabled, setCameraEnabled] = useState(true);
  const [cameraOverride, setCameraOverride] = useState(true);
  const [liveCameraPose, setLiveCameraPose] = useState<CameraPose | null>(null);
  const [pipEnabled, setPipEnabled] = useState(true);
  const [autoKey, setAutoKey] = useState(true);
  const [projectBusy, setProjectBusy] = useState(false);
  const [projectMessage, setProjectMessage] = useState<{ ok: boolean; text: string } | null>(null);

  const setEditorMode = useCallback(
    (mode: EditorMode) => {
      setInLobby(false);
      setPanelOverlay('none');
      const current = tabs.find((t) => t.id === activeTabId) ?? tabs[0] ?? null;
      if (!current || current.kind === 'lobby') {
        const existingProject = tabs.find((t) => t.kind === 'project');
        if (existingProject) {
          setActiveTabId(existingProject.id);
          setTabs((prev) =>
            prev.map((t) =>
              t.id === existingProject.id
                ? updateProjectStateSilent(t, { ...t.state, workspace: mode })
                : t,
            ),
          );
          return;
        }
        const promoted = current
          ? makeEmptyProjectTab(promoteLobbyTab(current, 'Project-1'), mode)
          : makeEmptyProjectTab(createProjectTab('Project-1'), mode);
        setTabs((prev) =>
          current ? prev.map((t) => (t.id === current.id ? promoted : t)) : [...prev, promoted],
        );
        setActiveTabId(promoted.id);
        setRecentProjects(recordRecentProject(promoted));
        return;
      }
      mutateStudio((s) => ({ ...s, workspace: mode }), '모드 전환', false);
    },
    [tabs, activeTabId, mutateStudio, setFile],
  );

  const setPose = useCallback(
    (next: PoseMap | ((prev: PoseMap) => PoseMap), record = false) =>
      mutateStudio(
        (s) =>
          updateActiveActor(s, (a) => ({
            ...a,
            form: { ...a.form, basePose: typeof next === 'function' ? next(a.form.basePose) : next },
          })),
        '포즈 변경',
        record,
      ),
    [mutateStudio],
  );

  const setTimeline = useCallback(
    (next: TimelineData | ((prev: TimelineData) => TimelineData), label = '타임라인 편집', coalesceGroup?: string) =>
      mutateStudio(
        (s) =>
          updateActiveActor(s, (a) => ({
            ...a,
            poseTracks: typeof next === 'function' ? next(a.poseTracks) : next,
          })),
        label,
        true,
        coalesceGroup,
      ),
    [mutateStudio],
  );

  // Refs for 60Hz loop & WebSocket callbacks
  const poseRef = useRef(pose);
  poseRef.current = pose;
  const live = useRef({
    file,
    target,
    actors: studio.actors,
    actorFiles,
    playing: false,
    frame: 0,
    timelineLength: timeline.length,
    fps: timeline.fps,
    activeClipStart: activeClip.startFrame,
    activeClipDuration: activeClip.duration,
    editorMode: editorMode as EditorMode,
    activeCameraPose: null as CameraPose | null,
    activeCameraOverride: false,
  });
  live.current.file = file;
  live.current.target = target;
  live.current.actors = studio.actors;
  live.current.actorFiles = actorFiles;
  live.current.timelineLength = timeline.length;
  live.current.fps = timeline.fps;
  live.current.activeClipStart = activeClip.startFrame;
  live.current.activeClipDuration = activeClip.duration;
  live.current.editorMode = editorMode;

  const activeActorRef = useRef(activeActor);
  activeActorRef.current = activeActor;

  const applyActionClip = useCallback(
    (sampled: PoseMap, f: number): PoseMap => {
      const runtimeProps = evaluateActorRuntimeProps(activeActorRef.current, f);
      if (runtimeProps.actionClip === 'none') return sampled;
      return sampleActionPreset(runtimeProps.actionClip, f / Math.max(1, timeline.fps), sampled);
    },
    [timeline.fps],
  );

  const sampleAt = useCallback(
    (f: number) => setPose((p) => applyActionClip({ ...p, ...sampleTimeline(timeline, f) }, f), false),
    [timeline, setPose, applyActionClip],
  );
  const player = useTimelinePlayer(timeline, poseRef, sampleAt, applyActionClip);
  const generating = sineMode || player.playing;
  useMultiActorPoseLoop(
    client,
    studio.actors,
    activeActor.id,
    player.frame,
    timeline.fps,
    player.playing,
    sineMode,
    player.stepFrame,
    (p) => setPose(p, false),
  );
  const seedActorTransform = useMultiActorSyncLoop(
    client,
    studio.actors,
    activeActor.id,
    player.frame,
    connected,
    replayActorId,
  );
  const seedActorTransformRef = useRef(seedActorTransform);
  seedActorTransformRef.current = seedActorTransform;

  live.current.playing = player.playing;
  live.current.frame = player.frame;

  const anchor = snapshot.status?.anchor ?? null;
  const liveActors: readonly ActorInfo[] = snapshot.status?.actors ?? [];

  // Build Map<ActorId, WorldTransform> and Map<ActorId, BbModel | null> for multi-actor cameraEvaluator
  const actorTransforms = useMemo(() => {
    const map = new Map<ActorId, WorldTransform>();
    const byUuid = new Map<string, ActorInfo>();
    const bySlot = new Map<number, ActorInfo>();
    for (const info of liveActors) {
      byUuid.set(info.uuid, info);
      bySlot.set(info.actorId, info);
    }
    for (const actor of studio.actors) {
      const liveInfo =
        (actor.entityUuid ? byUuid.get(actor.entityUuid) : undefined) ??
        (typeof actor.actorSlot === 'number' ? bySlot.get(actor.actorSlot) : undefined);
      const bbs = getActorBbs(actor);
      const base: WorldTransform = liveInfo
        ? {
            x: liveInfo.x,
            y: liveInfo.y,
            z: liveInfo.z,
            yaw: liveInfo.yaw,
            pitch: liveInfo.pitch,
            bodyYaw: liveInfo.bodyYaw,
            scaleX: bbs.scale[0],
            scaleY: bbs.scale[1],
            scaleZ: bbs.scale[2],
          }
        : actor.hasWorldTransform || hasTransformKeyframes(actor)
          ? evaluateActorWorldTransform(actor, player.frame)
          : anchor
            ? { ...anchorToWorldTransform(anchor), scaleX: bbs.scale[0], scaleY: bbs.scale[1], scaleZ: bbs.scale[2] }
            : evaluateActorWorldTransform(actor, player.frame);
      if (actor.hasWorldTransform || hasTransformKeyframes(actor)) {
        map.set(actor.id, evaluateActorWorldTransform(actor, player.frame, base));
      } else {
        map.set(actor.id, base);
      }
    }
    return map;
  }, [studio.actors, liveActors, anchor, player.frame]);

  const actorBbModels = useMemo(() => {
    const map = new Map<ActorId, LoadedFile['model'] | null>();
    for (const actor of studio.actors) {
      map.set(actor.id, actorFiles[actor.id]?.model ?? null);
    }
    return map;
  }, [studio.actors, actorFiles]);

  const activeActorTransform = actorTransforms.get(activeActor.id) ?? null;
  const activeAnchor = useMemo(() => {
    if (activeActorTransform && (connected || activeActor.hasWorldTransform || hasTransformKeyframes(activeActor))) {
      return {
        x: activeActorTransform.x,
        y: activeActorTransform.y,
        z: activeActorTransform.z,
        bodyYaw: activeActorTransform.bodyYaw,
      };
    }
    return anchor;
  }, [activeActorTransform, connected, activeActor, anchor]);

  const evalCtx = useMemo(
    () => ({
      actorTransforms,
      bbModels: actorBbModels,
      anchor: activeAnchor,
      actors: studio.actors,
      bbModel: file?.model ?? null,
      timelineClips,
    }),
    [actorTransforms, actorBbModels, activeAnchor, studio.actors, file, timelineClips],
  );
  const evaluatedSeq = useMemo(
    () => evaluateCameraSequence(studio.cameraClips, player.frame, timeline.fps, evalCtx),
    [studio.cameraClips, player.frame, timeline.fps, evalCtx],
  );
  const evaluatedCameraPose = evaluatedSeq?.pose ?? defaultPoseForAnchor(activeAnchor);
  const effectiveCameraPose = liveCameraPose ?? evaluatedCameraPose;

  // Clear unkeyed live viewport offset whenever playback starts or active tab changes
  useEffect(() => {
    if (player.playing) setLiveCameraPose(null);
  }, [player.playing]);
  useEffect(() => {
    setLiveCameraPose(null);
  }, [currentTab.id]);

  const activeCameraPose = cameraEnabled ? effectiveCameraPose : null;
  const activeCameraOverride = cameraEnabled && cameraOverride;
  live.current.activeCameraPose = activeCameraPose;
  live.current.activeCameraOverride = activeCameraOverride;

  const cameraSceneFrame = useMemo(() => {
    const sf = sceneFrame(activeAnchor, camera);
    return sf ?? { origin: [0, 0, 0] as [number, number, number], bodyYaw: 180 };
  }, [activeAnchor, camera]);

  const clipOverlayPaths = useMemo(
    () =>
      studio.cameraClips.map((c) => {
        const points = sampleClipPreviewPath(c, timeline.fps, evalCtx, 28);
        return {
          clipId: c.id,
          active: c.id === activeClip.id,
          points,
          cutStart: points[0] ?? null,
        };
      }),
    [studio.cameraClips, activeClip.id, timeline.fps, evalCtx],
  );

  const cameraOverlayRef = useRef<CameraOverlayState>({
    track: camera,
    pose: null,
    frame: null,
    selectedKey: null,
  });
  cameraOverlayRef.current = {
    track: camera,
    pose: effectiveCameraPose,
    frame: cameraSceneFrame,
    selectedKey: null,
    clipPaths: clipOverlayPaths,
  };

  // Stream SET_VIRTUAL_CAMERA at 60Hz when camera control is enabled
  const lastSentCamera = useRef<{ pose: CameraPose | null; override: boolean } | undefined>(undefined);
  useEffect(() => {
    if (!connected) {
      lastSentCamera.current = undefined;
      return;
    }
    if (
      lastSentCamera.current &&
      lastSentCamera.current.override === activeCameraOverride &&
      sameCameraPose(lastSentCamera.current.pose, activeCameraPose)
    ) {
      return;
    }
    if (client.sendVirtualCamera(activeCameraPose, activeCameraOverride)) {
      lastSentCamera.current = { pose: activeCameraPose, override: activeCameraOverride };
    }
  }, [client, connected, activeCameraPose, activeCameraOverride]);

  // Sync F7 replay countdown config whenever changed while connected
  useEffect(() => {
    if (connected) {
      client.sendReplayConfig(replayCountdownSec);
    }
  }, [client, connected, replayCountdownSec]);

  // A dropped connection ends the take: never leave the actor hidden or the REC badge up.
  useEffect(() => {
    if (connected) return;
    replayActorRef.current = null;
    setReplayActorId(null);
    setReplayRecTicks(null);
  }, [connected]);

  // F7 in-game Replay Recording: per-tick keyframe ingestion (Camera mode -> camera keys, Model mode -> the actor
  // active at the first tick takes the player's position, rotation and limb angles; it stays hidden until F7 stops).
  useEffect(
    () =>
      client.onReplayFrame((rf) => {
        if (rf.tickIndex < 0) {
          const total = replayRecCountRef.current;
          replayActorRef.current = null;
          setReplayActorId(null);
          setReplayRecTicks(null);
          if (total > 0) {
            setProjectMessage({ ok: true, text: `F7 리플레이 녹화 완료 (${total}틱 저장)` });
          }
          return;
        }
        if (rf.tickIndex === 0) {
          replayStartFrameRef.current = Math.round(live.current.frame);
          replayRecCountRef.current = 0;
          replayActorRef.current = live.current.editorMode === 'camera' ? null : activeActorRef.current.id;
          setReplayActorId(replayActorRef.current);
        }
        const targetFrame = replayTickToFrame(replayStartFrameRef.current, rf.tickIndex, live.current.fps);
        replayRecCountRef.current = rf.tickIndex + 1;
        setReplayRecTicks(rf.tickIndex + 1);

        const actorId = replayActorRef.current;
        if (actorId === null) {
          mutateStudio(
            (s) =>
              updateActiveCameraClip(s, (c) => {
                const localFrame = Math.max(0, targetFrame - c.startFrame);
                const nextDuration = Math.max(c.duration, localFrame);
                return {
                  ...c,
                  duration: nextDuration,
                  transformTrack: setCameraKey(
                    c.transformTrack,
                    localFrame,
                    rf.camera,
                    Math.max(nextDuration, live.current.timelineLength),
                  ),
                };
              }),
            'F7 리플레이 카메라 녹화',
            true,
            'f7-replay-record',
          );
        } else {
          const file = live.current.actorFiles[actorId];
          const modelBones = file ? new Set(boneNames(file.model.root)) : null;
          mutateStudio(
            (s) => ({
              ...s,
              actors: s.actors.map((a) =>
                a.id === actorId
                  ? applyReplayFrameToActor(a, targetFrame, rf, {
                      fixed: replayFixedRef.current,
                      modelBones: a.form.modelType === 'bbmodel' ? modelBones : null,
                    })
                  : a,
              ),
            }),
            'F7 리플레이 액터 녹화',
            true,
            'f7-replay-record',
          );
        }
        setLiveCameraPose(null);
        player.seek(targetFrame);
      }),
    [client, mutateStudio, player],
  );

  // In-game key press released camera override -> switch dashboard to free-move mode
  useEffect(
    () =>
      client.onCameraReleased(() => {
        setCameraOverride(false);
        setCameraEnabled(false);
        setProjectMessage({ ok: true, text: '인게임 키 입력으로 카메라 제어 해제 (자유 이동)' });
      }),
    [client],
  );

  // F9 in-game snapshot -> key into active CameraClip
  useEffect(
    () =>
      client.onCameraSnapshot(({ pose: camPose }) => {
        const globalFrame = Math.round(live.current.frame);
        const localFrame = Math.max(
          0,
          Math.min(live.current.activeClipDuration, globalFrame - live.current.activeClipStart),
        );
        mutateStudio(
          (s) =>
            updateActiveCameraClip(s, (c) => ({
              ...c,
              transformTrack: setCameraKey(c.transformTrack, localFrame, camPose, Math.max(c.duration, live.current.timelineLength)),
            })),
          `F9 카메라 스냅샷 (@${localFrame}f)`,
        );
        setLiveCameraPose(null);
      }),
    [client, mutateStudio],
  );

  // S2C_ACTOR_SPAWNED -> bind spawned StudioActorEntity UUID, slot ID, and floor-snapped coords onto the web Actor
  useEffect(
    () =>
      client.onActorSpawned((ev) => {
        mutateStudio(
          (s) => {
            const matchIdx = ev.clientActorId
              ? s.actors.findIndex((a) => a.id === ev.clientActorId)
              : s.actors.findIndex((a) => a.id === s.activeActorId && !a.entityUuid && a.targetEntity !== Target.PLAYER);
            if (matchIdx < 0) return s;
            const targetActor = s.actors[matchIdx];
            const bbs = getActorBbs(targetActor);
            const seededTf = {
              x: ev.x,
              y: ev.y,
              z: ev.z,
              yaw: ev.bodyYaw,
              pitch: bbs.pitch,
              bodyYaw: ev.bodyYaw,
              scaleX: bbs.scale[0],
              scaleY: bbs.scale[1],
              scaleZ: bbs.scale[2],
            };
            seedActorTransformRef.current(targetActor.id, ev.actorId, seededTf);
            const updated: Actor = {
              ...patchActorBbs(targetActor, {
                x: Number(ev.x.toFixed(3)),
                y: Number(ev.y.toFixed(3)),
                z: Number(ev.z.toFixed(3)),
                yaw: Number(ev.bodyYaw.toFixed(2)),
                body_yaw: Number(ev.bodyYaw.toFixed(2)),
              }),
              entityUuid: ev.uuid,
              actorSlot: ev.actorId,
              targetEntity: ev.actorId,
              hasWorldTransform: true,
            };
            const actors = s.actors.map((a, i) => (i === matchIdx ? updated : a));
            return { ...s, actors };
          },
          '액터 스폰 연동',
          false,
        );
      }),
    [client, mutateStudio],
  );

  // Re-upload all actor models & resend camera on WebSocket (re)open
  const publishModel = useCallback(
    (f: LoadedFile, t: Target) => {
      client.sendUploadModel(f.id, f.data);
      client.sendModel(t, `bbmodel:${f.id}`);
    },
    [client],
  );
  useEffect(
    () =>
      client.onOpen(() => {
        const { actors: allActors, actorFiles: filesMap, activeCameraPose: cam, activeCameraOverride: ov } = live.current;
        const uploadedIds = new Set<string>();
        for (const a of allActors) {
          const af = filesMap[a.id];
          const t = resolveActorProtocolTarget(a);
          if (af) {
            if (!uploadedIds.has(af.id)) {
              client.sendUploadModel(af.id, af.data);
              uploadedIds.add(af.id);
            }
            client.sendModel(t, `bbmodel:${af.id}`);
          } else {
            client.sendModel(t, toProtocolModelId(a.form));
          }
        }
        lastSentCamera.current = undefined;
        if (client.sendVirtualCamera(cam, ov)) lastSentCamera.current = { pose: cam, override: ov };
        client.sendReplayConfig(replayCountdownRef.current);
      }),
    [client],
  );

  // Bone editing + Auto-key (coalesced per gesture so dragging 1 -> 10 undoes straight back to 1)
  const commitBones = useCallback(
    (entries: ReadonlyArray<readonly [string, Bone]>) => {
      const group = `bone:${entries.map(([n]) => n).join(',')}`;
      mutateStudio(
        (s) =>
          updateActiveActor(s, (a) => {
            const nextPose = { ...a.form.basePose, ...Object.fromEntries(entries) };
            let nextTracks = a.poseTracks;
            if (autoKey && !live.current.playing && entries.length > 0) {
              const f = Math.round(live.current.frame);
              nextTracks = entries.reduce((acc, [name, value]) => setKey(acc, name, f, value), nextTracks);
            }
            return { ...a, form: { ...a.form, basePose: nextPose }, poseTracks: nextTracks };
          }),
        '본 포즈 편집',
        true,
        group,
      );
    },
    [autoKey, mutateStudio],
  );

  const onSliderPose = (next: PoseMap) => {
    if (bone && next[bone]) commitBones([[bone, next[bone]]]);
    else setPose(next, true);
  };
  const withRotation = (name: string, [rx, ry, rz]: readonly [number, number, number]): [string, Bone] => [
    name,
    { ...(poseRef.current[name] ?? IDENTITY_BONE), rx, ry, rz },
  ];
  const onGizmoRotate = useCallback(
    (name: string, rx: number, ry: number, rz: number) => commitBones([withRotation(name, [rx, ry, rz])]),
    [commitBones],
  );
  const onGizmoTranslate = useCallback(
    (name: string, px: number, py: number, pz: number) =>
      commitBones([[name, { ...(poseRef.current[name] ?? IDENTITY_BONE), px, py, pz }]]),
    [commitBones],
  );
  const onIkSolve = useCallback(
    (rotations: Record<string, [number, number, number]>) =>
      commitBones(Object.entries(rotations).map(([name, r]) => withRotation(name, r))),
    [commitBones],
  );

  const root = file?.model.root;
  const ikNames = useMemo(() => (root && ikOn ? buildIkChain(root, bone, ikRotated) : []), [root, ikOn, bone, ikRotated]);
  const ikActive = ikNames.length >= 2 && connected && !generating;

  // Undo / Redo / History per active tab
  const onUndo = useCallback(() => {
    setTabs((prev) => prev.map((t) => (t.id === currentTab.id ? undoProjectTab(t) : t)));
  }, [currentTab.id]);
  const onRedo = useCallback(() => {
    setTabs((prev) => prev.map((t) => (t.id === currentTab.id ? redoProjectTab(t) : t)));
  }, [currentTab.id]);
  const onJumpHistory = useCallback(
    (pastIndex: number) => {
      setTabs((prev) => prev.map((t) => (t.id === currentTab.id ? jumpToHistoryIndex(t, pastIndex) : t)));
    },
    [currentTab.id],
  );

  // Per-tab native save path (used in Tauri desktop builds for Ctrl+S direct overwrite).
  const nativeSavePathsRef = useRef<Map<string, string>>(new Map());
  const [autosaveRecovery, setAutosaveRecovery] = useState<NativeAutosaveMeta | null>(null);
  const [autosaveStatus, setAutosaveStatus] = useState<'idle' | 'saving' | 'saved'>('idle');
  const [lastSavedAt, setLastSavedAt] = useState<number | null>(null);
  const [desktopInfo, setDesktopInfo] = useState<DesktopAppInfo | null>(null);
  const [shortcutsStatus, setShortcutsStatus] = useState<GlobalShortcutsStatus | null>(null);
  const [pipWindowOpen, setPipWindowOpen] = useState(false);
  const [alwaysOnTop, setAlwaysOnTop] = useState<boolean>(() => {
    try {
      return localStorage.getItem('mcstudio.alwaysOnTop.v1') === 'true';
    } catch {
      return false;
    }
  });
  const [pipAlwaysOnTop, setPipAlwaysOnTop] = useState(true);
  const [shortcuts, setShortcuts] = useState<ShortcutMap>(() => loadShortcutMap());
  const shortcutCapturingRef = useRef(false);
  const handleUpdateShortcuts = useCallback((next: ShortcutMap) => {
    setShortcuts(next);
    saveShortcutMap(next);
  }, []);
  const handleToggleAlwaysOnTop = useCallback((next: boolean) => {
    setAlwaysOnTop(next);
    try {
      localStorage.setItem('mcstudio.alwaysOnTop.v1', String(next));
    } catch {
      // ignore storage errors
    }
    if (isTauriRuntime()) {
      void setMainAlwaysOnTop(next)
        .then(setAlwaysOnTop)
        .catch(() => {});
    }
  }, []);
  const handleTogglePipAlwaysOnTop = useCallback((next: boolean) => {
    setPipAlwaysOnTop(next);
    if (isTauriRuntime()) {
      void setNativePipAlwaysOnTop(next)
        .then(setPipAlwaysOnTop)
        .catch(() => {});
    }
  }, []);
  const [uiZoom, setUiZoom] = useState<number>(() => {
    try {
      const saved = Number(localStorage.getItem('mcstudio.uiZoom.v1'));
      if (Number.isFinite(saved) && saved >= 0.8 && saved <= 2.0) return saved;
    } catch {
      // ignore storage errors
    }
    return DEFAULT_DESKTOP_UI_ZOOM;
  });
  const [ffmpegStatus, setFfmpegStatus] = useState<FfmpegInfo | null>(null);
  const [modStatus, setModStatus] = useState<ModInstallStatus | null>(null);
  const [modInstallMsg, setModInstallMsg] = useState<string | null>(null);
  const activeFileRef = useRef(file);
  activeFileRef.current = file;
  const targetRef = useRef(target);
  targetRef.current = target;

  // Apply and persist desktop UI zoom (WebView2 native zoom preserves Three.js & Canvas pointer math)
  useEffect(() => {
    if (!isTauriRuntime()) return;
    try {
      localStorage.setItem('mcstudio.uiZoom.v1', String(uiZoom));
    } catch {
      // ignore storage errors
    }
    void setDesktopUiZoom(uiZoom).catch(() => {});
  }, [uiZoom]);

  // Ensure main window always-on-top matches persisted preference on startup
  useEffect(() => {
    if (!isTauriRuntime()) return;
    void setMainAlwaysOnTop(alwaysOnTop).catch(() => {});
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Check for recoverable autosave snapshot and desktop runtime info on Tauri startup
  useEffect(() => {
    if (!isTauriRuntime()) return;
    let alive = true;
    void readNativeAutosaveMeta()
      .then((meta) => {
        if (alive && meta) setAutosaveRecovery(meta);
      })
      .catch(() => {});
    void getDesktopAppInfo()
      .then((info) => {
        if (alive) setDesktopInfo(info);
      })
      .catch(() => {});
    void getGlobalShortcutsStatus()
      .then((st) => {
        if (alive) setShortcutsStatus(st);
      })
      .catch(() => {});
    void isPipOverlayOpen()
      .then((open) => {
        if (alive) setPipWindowOpen(open);
      })
      .catch(() => {});
    void detectFfmpeg()
      .then((ff) => {
        if (alive) setFfmpegStatus(ff);
      })
      .catch(() => {});
    void checkModInstall()
      .then((ms) => {
        if (alive) setModStatus(ms);
      })
      .catch(() => {});
    return () => {
      alive = false;
    };
  }, []);

  // Live-watch `.minecraft/mcstudio/models` so external Blockbench saves hot-reload the active scene model
  useEffect(() => {
    if (!isTauriRuntime()) return;
    let disposed = false;
    let unlisten: (() => void) | null = null;

    void (async () => {
      try {
        const info = await getDesktopAppInfo();
        const modelsDir = info.modelsDir;
        if (!modelsDir || disposed) return;
        const started = await watchNativeDirectory('models-scene', modelsDir, ['bbmodel', 'bobj']);
        if (!started || disposed) return;
        unlisten = await onNativeFsChange((ev) => {
          if (disposed || ev.channel !== 'models-scene' || ev.kind === 'remove') return;
          const active = activeFileRef.current;
          if (!active) return;
          void (async () => {
            try {
              const entries = await listNativeBbModelFiles(modelsDir);
              const match = entries.find((e) => e.relPath === ev.relPath && e.id === active.id);
              if (!match || disposed) return;
              const bytes = await readNativeBinaryFile(modelsDir, match.relPath);
              if (disposed) return;
              const reloaded = loadedFileFromBytes(match.id, match.fileName, bytes);
              setFile(reloaded);
              client.sendUploadModel(reloaded.id, reloaded.data);
              client.sendModel(targetRef.current, `bbmodel:${reloaded.id}`);
              setProjectMessage({ ok: true, text: `모델 자동 리로드: ${reloaded.fileName}` });
            } catch {
              // ignore transient partial write while Blockbench flushes
            }
          })();
        });
      } catch {
        // ignore if models dir does not exist
      }
    })();

    return () => {
      disposed = true;
      unlisten?.();
      void unwatchNativeDirectory('models-scene').catch(() => {});
    };
  }, [client]);

  // Debounced 5s autosave for dirty projects in Tauri desktop builds
  useEffect(() => {
    if (!isTauriRuntime() || currentTab.kind !== 'project' || !currentTab.dirty) return;
    const timer = setTimeout(() => {
      void (async () => {
        setAutosaveStatus('saving');
        try {
          const name = currentTab.name.trim() || 'untitled';
          const bytes = await saveProject({
            name,
            models: file ? [file] : [],
            activeModel: file?.id ?? null,
            target,
            selectedBone: bone,
            timeline,
            camera,
            cameraEnabled,
            pose,
          });
          const sourcePath = nativeSavePathsRef.current.get(currentTab.id) ?? null;
          await writeNativeAutosave(name, sourcePath, bytes);
          setAutosaveStatus('saved');
          setLastSavedAt(Date.now());
        } catch {
          setAutosaveStatus('idle');
        }
      })();
    }, 5000);
    return () => clearTimeout(timer);
  }, [currentTab, file, target, bone, timeline, camera, cameraEnabled, pose]);

  // Project Save / Open / Create / Tab management
  const onSaveProject = useCallback(async () => {
    setProjectBusy(true);
    setProjectMessage(null);
    try {
      const name = currentTab.name.trim() || 'untitled';
      const bytes = await saveProject({
        name,
        models: file ? [file] : [],
        activeModel: file?.id ?? null,
        target,
        selectedBone: bone,
        timeline,
        camera,
        cameraEnabled,
        pose,
      });
      const safeFileName = `${name.replace(/[<>:"/\\|?*]+/g, '_')}${PROJECT_EXT}`;
      let savedPath: string | undefined;
      if (isTauriRuntime()) {
        let targetPath = nativeSavePathsRef.current.get(currentTab.id) ?? null;
        if (!targetPath) {
          targetPath = await pickSaveProjectPath(safeFileName);
          if (!targetPath) return;
          nativeSavePathsRef.current.set(currentTab.id, targetPath);
        }
        await writeNativeProjectFile(targetPath, bytes);
        savedPath = targetPath;
        await clearNativeAutosave().catch(() => {});
        setAutosaveRecovery(null);
      } else {
        const blob = new Blob([bytes as Uint8Array<ArrayBuffer>], { type: 'application/zip' });
        const url = URL.createObjectURL(blob);
        const a = document.createElement('a');
        a.href = url;
        a.download = safeFileName;
        a.click();
        URL.revokeObjectURL(url);
      }
      setTabs((prev) => prev.map((t) => (t.id === currentTab.id ? markProjectSaved(t) : t)));
      setRecentProjects(recordRecentProject(currentTab, savedPath));
      setLastSavedAt(Date.now());
      setAutosaveStatus('idle');
      setProjectMessage({ ok: true, text: `저장됨 (${(bytes.length / 1024).toFixed(1)}K)` });
    } catch (e) {
      setProjectMessage({ ok: false, text: e instanceof Error ? e.message : String(e) });
    } finally {
      setProjectBusy(false);
    }
  }, [currentTab, file, target, bone, timeline, camera, cameraEnabled, pose]);

  const openProjectBytes = useCallback(
    async (fileName: string, bytes: Uint8Array, sourcePath?: string) => {
      setProjectBusy(true);
      setProjectMessage(null);
      try {
        const loaded = await loadProject(bytes);
        const activeFile =
          (loaded.activeModel ? loaded.models.find((m) => m.id === loaded.activeModel) : loaded.models[0]) ?? null;
        const nextPose = { ...loaded.pose, ...sampleTimeline(loaded.timeline, 0) };
        const projName = loaded.name || projectNameFromFileName(fileName);
        const newTab = createProjectTab(projName);
        if (sourcePath) nativeSavePathsRef.current.set(newTab.id, sourcePath);
        let nextState = updateActiveActor(newTab.state, (a) => ({
          ...a,
          targetEntity: loaded.target,
          poseTracks: loaded.timeline,
          form: {
            ...a.form,
            modelType: activeFile ? 'bbmodel' : 'player',
            modelId: activeFile ? activeFile.id : 'player',
            name: activeFile ? activeFile.id : a.form.name,
            basePose: nextPose,
          },
        }));
        nextState = updateActiveCameraClip(nextState, (c) => ({
          ...c,
          duration: loaded.timeline.length,
          transformTrack: loaded.camera,
        }));
        const readyTab = { ...newTab, state: nextState };
        setTabs((prev) => {
          if (prev.length === 1 && prev[0].kind === 'lobby') {
            return [readyTab];
          }
          return [...prev, readyTab];
        });
        setActiveTabId(readyTab.id);
        setInLobby(false);
        setPanelOverlay('none');
        setFile(activeFile, nextState.activeActorId);
        setBone(
          loaded.selectedBone ||
            (activeFile ? boneNames(activeFile.model.root).find((n) => BONE_NAME.test(n)) ?? '' : 'head'),
        );
        player.seek(0);
        setCameraEnabled(loaded.cameraEnabled && loaded.camera.keys.length > 0);
        setRecentProjects(recordRecentProject(readyTab, sourcePath));
        for (const m of loaded.models) client.sendUploadModel(m.id, m.data);
        if (loaded.activeModel) client.sendModel(loaded.target, `bbmodel:${loaded.activeModel}`);
        client.sendReset(loaded.target);
        setProjectMessage({ ok: true, text: `불러옴: ${projName}` });
      } catch (e) {
        setProjectMessage({
          ok: false,
          text: e instanceof ProjectError || e instanceof Error ? e.message : String(e),
        });
      } finally {
        setProjectBusy(false);
      }
    },
    [client, player],
  );

  const onOpenProject = useCallback(
    async (f: File) => {
      const bytes = new Uint8Array(await f.arrayBuffer());
      await openProjectBytes(f.name, bytes);
    },
    [openProjectBytes],
  );

  const onOpenNativeProject = useCallback(async () => {
    if (!isTauriRuntime()) return;
    try {
      const picked = await pickOpenProjectPath();
      if (!picked) return;
      const bytes = await readNativeProjectFile(picked.path);
      await openProjectBytes(picked.name, bytes, picked.path);
    } catch (e) {
      setProjectMessage({ ok: false, text: e instanceof Error ? e.message : String(e) });
    }
  }, [openProjectBytes]);

  const onRecoverAutosave = useCallback(async () => {
    if (!isTauriRuntime() || !autosaveRecovery) return;
    try {
      const bytes = await readNativeAutosaveBytes();
      await openProjectBytes(
        `${autosaveRecovery.projectName}${PROJECT_EXT}`,
        bytes,
        autosaveRecovery.sourcePath ?? undefined,
      );
      await clearNativeAutosave().catch(() => {});
      setAutosaveRecovery(null);
    } catch (e) {
      setProjectMessage({ ok: false, text: e instanceof Error ? e.message : String(e) });
    }
  }, [autosaveRecovery, openProjectBytes]);

  const onDismissAutosave = useCallback(() => {
    setAutosaveRecovery(null);
    if (isTauriRuntime()) {
      void clearNativeAutosave().catch(() => {});
    }
  }, []);

  // Consume OS file-association launch argument (`.mcstudio` or `.bbmodel` double-clicked in Explorer/Finder)
  useEffect(() => {
    if (!isTauriRuntime()) return;
    let disposed = false;
    void takeLaunchFile()
      .then(async (picked) => {
        if (!picked || disposed) return;
        const lower = picked.name.toLowerCase();
        const bytes = await readNativeProjectFile(picked.path);
        if (disposed) return;
        if (lower.endsWith(PROJECT_EXT)) {
          await openProjectBytes(picked.name, bytes, picked.path);
        } else if (lower.endsWith('.bbmodel') || lower.endsWith('.bobj')) {
          const stem = picked.name.replace(/\.(bbmodel|bobj)$/i, '').toLowerCase().replace(/[^a-z0-9_.-]+/g, '_') || 'model';
          const loaded = loadedFileFromBytes(stem, picked.name, bytes);
          setFile(loaded);
          setInLobby(false);
          client.sendUploadModel(loaded.id, loaded.data);
          client.sendModel(targetRef.current, `bbmodel:${loaded.id}`);
          setProjectMessage({ ok: true, text: `모델 열림: ${picked.name}` });
        }
      })
      .catch((e) => {
        if (!disposed) setProjectMessage({ ok: false, text: e instanceof Error ? e.message : String(e) });
      });
    return () => {
      disposed = true;
    };
  }, [client, openProjectBytes]);

  const onCreateProject = useCallback(
    (name: string) => {
      if (activeTab && activeTab.kind === 'lobby') {
        const promoted = makeEmptyProjectTab(promoteLobbyTab(activeTab, name), 'camera');
        setTabs((prev) => prev.map((t) => (t.id === activeTab.id ? promoted : t)));
        setActiveTabId(promoted.id);
        setInLobby(false);
        setPanelOverlay('none');
        setRecentProjects(recordRecentProject(promoted));
        return;
      }
      const withCam = makeEmptyProjectTab(createProjectTab(name), 'camera');
      setTabs((prev) => [...prev, withCam]);
      setActiveTabId(withCam.id);
      setInLobby(false);
      setPanelOverlay('none');
      setRecentProjects(recordRecentProject(withCam));
    },
    [activeTab],
  );

  const onAddLobbyTab = useCallback(() => {
    const lobbyTab = createLobbyTab('Lobby');
    setTabs((prev) => [...prev, lobbyTab]);
    setActiveTabId(lobbyTab.id);
    setInLobby(false);
    setPanelOverlay('none');
  }, []);

  const onCloseTab = useCallback(
    (tabId: string) => {
      setTabs((prev) => {
        const next = prev.filter((t) => t.id !== tabId);
        if (next.length === 0) {
          setInLobby(true);
          setActiveTabId(null);
        } else if (activeTabId === tabId) {
          setActiveTabId(next[next.length - 1].id);
        }
        return next;
      });
    },
    [activeTabId],
  );

  // Customizable keyboard shortcuts (Premiere Pro & Blender defaults, editable in Settings)
  const shortcutRef = useRef<{
    shortcuts: ShortcutMap;
    toggle: () => void;
    seek: (f: number) => void;
    setLoop: (on: boolean) => void;
    loop: boolean;
    totalLength: number;
    getKeyframeFrames: () => number[];
    onAddKey: () => void;
    onDeleteKey: () => void;
    toggleAutoKey: () => void;
    setGizmoMode: (m: 'rotate' | 'translate') => void;
    resetPose: () => void;
    setEditorMode: (m: EditorMode) => void;
    onUndo: () => void;
    onRedo: () => void;
    onSaveProject: () => Promise<void> | void;
    onOpenNativeProject: () => Promise<void> | void;
    toggleSettings: () => void;
    toggleAlwaysOnTop: () => void;
  }>({
    shortcuts,
    toggle: player.toggle,
    seek: player.seek,
    setLoop: player.setLoop,
    loop: player.loop,
    totalLength: timeline.length,
    getKeyframeFrames: () => [],
    onAddKey: () => {},
    onDeleteKey: () => {},
    toggleAutoKey: () => {},
    setGizmoMode,
    resetPose: () => {},
    setEditorMode: () => {},
    onUndo,
    onRedo,
    onSaveProject,
    onOpenNativeProject,
    toggleSettings: () => {},
    toggleAlwaysOnTop: () => {},
  });

  useEffect(() => {
    const dispatchTimelineCmd = (cmd: string) => {
      window.dispatchEvent(new CustomEvent('mcstudio:timeline-cmd', { detail: cmd }));
    };
    const onKey = (e: KeyboardEvent) => {
      if (shortcutCapturingRef.current || e.defaultPrevented) return;
      const mod = e.ctrlKey || e.metaKey;
      if (mod && isTauriRuntime() && (e.key === '=' || e.key === '+' || e.key === '-' || e.key === '0')) {
        e.preventDefault();
        if (e.key === '0') setUiZoom(DEFAULT_DESKTOP_UI_ZOOM);
        else if (e.key === '-') setUiZoom((z) => Math.max(0.8, Math.round((z - 0.1) * 100) / 100));
        else setUiZoom((z) => Math.min(2.0, Math.round((z + 0.1) * 100) / 100));
        return;
      }

      const t = e.target as HTMLElement | null;
      const inTextInput = Boolean(
        t && (/^(INPUT|SELECT|TEXTAREA|BUTTON)$/.test(t.tagName) || t.isContentEditable),
      );
      const ref = shortcutRef.current;
      const action = matchShortcutEvent(e, ref.shortcuts, inTextInput);
      if (!action) return;

      const curFrame = Math.round(live.current.frame);
      switch (action) {
        case 'playToggle':
          e.preventDefault();
          ref.toggle();
          break;
        case 'stepPrev':
          e.preventDefault();
          ref.seek(Math.max(0, curFrame - 1));
          break;
        case 'stepNext':
          e.preventDefault();
          ref.seek(Math.min(ref.totalLength, curFrame + 1));
          break;
        case 'jumpPrev':
          e.preventDefault();
          ref.seek(Math.max(0, curFrame - 10));
          break;
        case 'jumpNext':
          e.preventDefault();
          ref.seek(Math.min(ref.totalLength, curFrame + 10));
          break;
        case 'jumpStart':
          e.preventDefault();
          ref.seek(0);
          break;
        case 'jumpEnd':
          e.preventDefault();
          ref.seek(ref.totalLength);
          break;
        case 'prevKeyframe': {
          e.preventDefault();
          const frames = ref.getKeyframeFrames();
          const prev = [...frames].reverse().find((f) => f < live.current.frame - 0.05);
          ref.seek(prev ?? 0);
          break;
        }
        case 'nextKeyframe': {
          e.preventDefault();
          const frames = ref.getKeyframeFrames();
          const next = frames.find((f) => f > live.current.frame + 0.05);
          ref.seek(next ?? ref.totalLength);
          break;
        }
        case 'toggleLoop':
          e.preventDefault();
          ref.setLoop(!ref.loop);
          break;
        case 'addKeyframe':
          e.preventDefault();
          ref.onAddKey();
          break;
        case 'deleteKeyframe':
          e.preventDefault();
          dispatchTimelineCmd('delete-selected');
          ref.onDeleteKey();
          break;
        case 'toggleAutoKey':
          e.preventDefault();
          ref.toggleAutoKey();
          break;
        case 'timelineZoomIn':
          e.preventDefault();
          dispatchTimelineCmd('zoom-in');
          break;
        case 'timelineZoomOut':
          e.preventDefault();
          dispatchTimelineCmd('zoom-out');
          break;
        case 'timelineZoomFit':
          e.preventDefault();
          dispatchTimelineCmd('zoom-fit');
          break;
        case 'toggleSnap':
          e.preventDefault();
          dispatchTimelineCmd('toggle-snap');
          break;
        case 'splitClip':
          e.preventDefault();
          dispatchTimelineCmd('split-clip');
          break;
        case 'duplicateSelected':
          e.preventDefault();
          dispatchTimelineCmd('duplicate-selected');
          break;
        case 'toggleTimelineTab':
          e.preventDefault();
          dispatchTimelineCmd('toggle-tab');
          break;
        case 'toggleGraph':
          e.preventDefault();
          dispatchTimelineCmd('toggle-graph');
          break;
        case 'gizmoTranslate':
          e.preventDefault();
          ref.setGizmoMode('translate');
          break;
        case 'gizmoRotate':
          e.preventDefault();
          ref.setGizmoMode('rotate');
          break;
        case 'resetPose':
          e.preventDefault();
          ref.resetPose();
          break;
        case 'modeCamera':
          e.preventDefault();
          ref.setEditorMode('camera');
          break;
        case 'modeModel':
          e.preventDefault();
          ref.setEditorMode('model');
          break;
        case 'undo':
          e.preventDefault();
          ref.onUndo();
          break;
        case 'redo':
          e.preventDefault();
          ref.onRedo();
          break;
        case 'save':
          e.preventDefault();
          void ref.onSaveProject();
          break;
        case 'open':
          if (isTauriRuntime()) {
            e.preventDefault();
            void ref.onOpenNativeProject();
          }
          break;
        case 'openSettings':
          e.preventDefault();
          ref.toggleSettings();
          break;
        case 'toggleAlwaysOnTop':
          e.preventDefault();
          ref.toggleAlwaysOnTop();
          break;
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  // Desktop global shortcuts (work while Minecraft has OS focus) & Mini PIP overlay actions
  useEffect(() => {
    if (!isTauriRuntime()) return;
    let disposed = false;
    let unlistenShortcut: (() => void) | null = null;
    let unlistenPip: (() => void) | null = null;

    const handleDesktopAction = (action: DesktopAction) => {
      if (action === 'toggle-play') shortcutRef.current.toggle();
      else if (action === 'step-prev') shortcutRef.current.seek(Math.round(live.current.frame) - 1);
      else if (action === 'step-next') shortcutRef.current.seek(Math.round(live.current.frame) + 1);
      else if (action === 'toggle-pip') {
        void isPipOverlayOpen()
          .then((open) => {
            if (!disposed) setPipWindowOpen(open);
          })
          .catch(() => {});
      }
    };

    void onGlobalShortcut(handleDesktopAction)
      .then((off) => {
        if (disposed) off();
        else unlistenShortcut = off;
      })
      .catch(() => {});
    void onPipAction(handleDesktopAction)
      .then((off) => {
        if (disposed) off();
        else unlistenPip = off;
      })
      .catch(() => {});

    return () => {
      disposed = true;
      unlistenShortcut?.();
      unlistenPip?.();
    };
  }, []);

  // File / Model handlers
  const onFile = useCallback(
    async (f: File) => {
      try {
        const loaded = await loadBbModelFile(f);
        setFileError(null);
        setFile(loaded);
        setSineMode(false);
        mutateStudio(
          (s) =>
            updateActiveActor(s, (a) => ({
              ...a,
              poseTracks: emptyTimeline(),
              form: { ...a.form, modelType: 'bbmodel', modelId: loaded.id, name: loaded.id, basePose: {} },
            })),
          `모델 로드: ${loaded.id}`,
        );
        setBone(boneNames(loaded.model.root).find((n) => BONE_NAME.test(n)) ?? '');
        publishModel(loaded, live.current.target);
        client.sendReset(live.current.target);
      } catch (e) {
        setFileError(e instanceof Error ? e.message : String(e));
      }
    },
    [client, publishModel, mutateStudio],
  );

  const onDropFile = useCallback(
    (f: File) => {
      if (f.name.toLowerCase().endsWith(PROJECT_EXT)) void onOpenProject(f);
      else void onFile(f);
    },
    [onFile, onOpenProject],
  );

  const onApplyModelId = useCallback(
    (modelId: string) => {
      const parsed = parseFormModel(modelId);
      mutateStudio(
        (s) =>
          updateActiveActor(s, (a) => ({
            ...a,
            form: { ...a.form, modelType: parsed.modelType, modelId: parsed.modelId, name: parsed.modelId },
          })),
        `모델 적용: ${modelId}`,
      );
      client.sendModel(live.current.target, modelId);
    },
    [client, mutateStudio],
  );

  const onApplyLibraryForm = useCallback(
    (form: FormNode, customFile: LoadedFile | null, asNewActor: boolean) => {
      setSineMode(false);
      setFileError(null);
      const pendingSpawn = pendingSpawnRef.current;
      pendingSpawnRef.current = null;
      const shouldCreateNew = asNewActor || pendingSpawn !== null || live.current.actors.length === 0;
      const targetActorId = shouldCreateNew ? `actor-${Date.now().toString(36)}` : activeActorIdRef.current;
      const protocolModelId = customFile ? `bbmodel:${customFile.id}` : toProtocolModelId(form);
      setFile(customFile, targetActorId);
      if (customFile) {
        setBone(boneNames(customFile.model.root).find((n) => BONE_NAME.test(n)) ?? 'head');
      } else {
        setBone('head');
      }
      mutateStudio((s) => {
        if (shouldCreateNew || s.actors.length === 0) {
          const newActor = createActor({
            id: targetActorId,
            name: form.name,
            position: pendingSpawn && !pendingSpawn.rayDir ? pendingSpawn.worldPos : [0, 0, 0],
            hasWorldTransform: Boolean(pendingSpawn && !pendingSpawn.rayDir),
            targetEntity: Target.SELECTED,
            form,
          });
          return { ...s, workspace: 'model', actors: [...s.actors, newActor], activeActorId: newActor.id };
        }
        return { ...updateActiveActor(s, (a) => ({ ...a, name: form.name, form })), workspace: 'model' };
      }, shouldCreateNew ? `모델 소환: ${form.name}` : `Form 적용: ${form.name}`);
      setLibraryLaunch({ form: null, openEditor: true, pickPrompt: null });
      setPanelOverlay('none');
      if (customFile) client.sendUploadModel(customFile.id, customFile.data);
      if (shouldCreateNew) {
        const spawnPos = pendingSpawn
          ? {
              x: pendingSpawn.worldPos[0],
              y: pendingSpawn.worldPos[1],
              z: pendingSpawn.worldPos[2],
              yaw: activeAnchor?.bodyYaw ?? 0,
            }
          : undefined;
        client.sendSpawnActor(protocolModelId, spawnPos, targetActorId, pendingSpawn?.rayDir);
      } else {
        client.sendModel(live.current.target, protocolModelId);
        client.sendReset(live.current.target);
      }
    },
    [client, mutateStudio, setFile, activeAnchor],
  );

  // Keyframe & Clip CRUD helpers
  const totalLength = useMemo(
    () => cameraSequenceLength(studio.cameraClips, timeline.length),
    [studio.cameraClips, timeline.length],
  );

  const keyedBones = useMemo(
    () => new Set(timeline.tracks.filter((t) => t.keys.length > 0).map((t) => t.bone)),
    [timeline.tracks],
  );

  const commitCameraPoseAtPlayhead = useCallback(
    (camPose: CameraPose, labelPrefix = '인게임 뷰포트 카메라 키') => {
      const globalFrame = Math.round(live.current.frame);
      const localFrame = Math.max(
        0,
        Math.min(live.current.activeClipDuration, globalFrame - live.current.activeClipStart),
      );
      mutateStudio(
        (s) =>
          updateActiveCameraClip(s, (c) => {
            const keyFrame = c.mode === 'idle' ? 0 : localFrame;
            return {
              ...c,
              transformTrack: setCameraKey(
                c.transformTrack,
                keyFrame,
                camPose,
                Math.max(c.duration, live.current.timelineLength),
              ),
            };
          }),
        `${labelPrefix} (@${localFrame}f)`,
      );
      setLiveCameraPose(null);
    },
    [mutateStudio],
  );

  const onAddKey = () => {
    if (editorMode === 'camera') {
      commitCameraPoseAtPlayhead(effectiveCameraPose, '카메라 키 추가');
    } else if (bone) {
      const f = Math.round(player.frame);
      setTimeline((tl) => setKey(tl, bone, f, poseRef.current[bone] ?? IDENTITY_BONE), `본 키 추가 (${bone}@${f}f)`);
    }
  };

  const onDeleteKey = () => {
    if (editorMode === 'camera') {
      const localF = Math.max(0, Math.min(activeClip.duration, Math.round(player.frame - activeClip.startFrame)));
      mutateStudio(
        (s) => updateActiveCameraClip(s, (c) => ({ ...c, transformTrack: deleteCameraKey(c.transformTrack, localF) })),
        '카메라 키 삭제',
      );
    } else if (bone) {
      setTimeline((tl) => deleteKey(tl, bone, Math.round(player.frame)), '본 키 삭제');
    }
  };

  shortcutRef.current = {
    shortcuts,
    toggle: () => {
      setSineMode(false);
      setLiveCameraPose(null);
      player.toggle();
    },
    seek: (f: number) => {
      setSineMode(false);
      setLiveCameraPose(null);
      player.seek(f);
    },
    setLoop: player.setLoop,
    loop: player.loop,
    totalLength,
    getKeyframeFrames: () => {
      if (editorMode === 'camera') {
        return [...activeClip.transformTrack.keys.map((k) => activeClip.startFrame + k.frame)].sort((a, b) => a - b);
      }
      const boneTrack = timeline.tracks.find((tr) => tr.bone === bone);
      const raw = boneTrack && boneTrack.keys.length > 0
        ? boneTrack.keys.map((k) => k.frame)
        : timeline.tracks.flatMap((tr) => tr.keys.map((k) => k.frame));
      return Array.from(new Set(raw)).sort((a, b) => a - b);
    },
    onAddKey,
    onDeleteKey,
    toggleAutoKey: () => setAutoKey((v) => !v),
    setGizmoMode,
    resetPose: () => {
      setSineMode(false);
      mutateStudio(
        (s) => updateActiveActor(s, (a) => ({ ...a, form: { ...a.form, basePose: {} } })),
        '포즈 초기화',
      );
      client.sendReset(live.current.target);
    },
    setEditorMode: (mode: EditorMode) => {
      setInLobby(false);
      setPanelOverlay('none');
      setEditorMode(mode);
    },
    onUndo,
    onRedo,
    onSaveProject,
    onOpenNativeProject,
    toggleSettings: () => setPanelOverlay((prev) => (prev === 'settings' ? 'none' : 'settings')),
    toggleAlwaysOnTop: () => handleToggleAlwaysOnTop(!alwaysOnTop),
  };

  const isOverlayWorkspace = panelOverlay === 'form' || panelOverlay === 'textures';
  const showLobby =
    !isOverlayWorkspace &&
    (inLobby || panelOverlay === 'projects' || tabs.length === 0 || currentTab.kind === 'lobby');

  return (
    <div className="app-shell-bbs">
      {/* Top 24px Browser-Style Multi-Project Tab Bar */}
      <ProjectTabBar
        tabs={tabs}
        activeTabId={activeTab?.id ?? null}
        onSelectTab={(id) => {
          setActiveTabId(id);
          setInLobby(false);
          if (panelOverlay === 'projects') setPanelOverlay('none');
        }}
        onCloseTab={onCloseTab}
        onAddLobbyTab={onAddLobbyTab}
      />

      {/* Main Workspace Host */}
      <div className="workspace-host">
        {showLobby ? (
          <ProjectLobby
            tabs={tabs}
            recentProjects={recentProjects}
            autosaveRecovery={autosaveRecovery}
            onCreateProject={onCreateProject}
            onOpenProjectFile={(f) => void onOpenProject(f)}
            onOpenProjectNative={isTauriRuntime() ? () => void onOpenNativeProject() : undefined}
            onRecoverAutosave={() => void onRecoverAutosave()}
            onDismissAutosave={onDismissAutosave}
            onSelectTab={(id) => {
              setActiveTabId(id);
              setInLobby(false);
              setPanelOverlay('none');
            }}
            onOpenRecent={(meta) => {
              const existing = tabs.find((t) => t.name === meta.name);
              if (existing) {
                setActiveTabId(existing.id);
                setInLobby(false);
                setPanelOverlay('none');
              } else if (isTauriRuntime() && meta.filePath) {
                void readNativeProjectFile(meta.filePath)
                  .then((bytes) => openProjectBytes(`${meta.name}${PROJECT_EXT}`, bytes, meta.filePath))
                  .catch(() => onCreateProject(meta.name));
              } else {
                onCreateProject(meta.name);
              }
            }}
            onOpenMinecraftManager={() => setMcManagerOpen(true)}
          />
        ) : panelOverlay === 'form' ? (
          <ModelLibraryWorkspace
            currentFile={file}
            initialForm={libraryLaunch.form}
            initialEditorOpen={libraryLaunch.openEditor}
            pickPrompt={libraryLaunch.pickPrompt ?? null}
            onCancelPick={() => {
              pendingSpawnRef.current = null;
              setLibraryLaunch({ form: null, openEditor: true, pickPrompt: null });
              setPanelOverlay('none');
            }}
            onApplyToScene={onApplyLibraryForm}
          />
        ) : panelOverlay === 'textures' ? (
          <TextureStudioWorkspace
            connected={connected}
            onSyncTextureToGame={(texturePath, pngBytes, dataUrl) => {
              client.sendUpdateTexture(texturePath, pngBytes);
              mutateStudio(
                (s) =>
                  updateActiveActor(s, (a) => ({
                    ...patchActorBbs(a, { texture: texturePath }),
                    form: { ...a.form, textureOverride: dataUrl },
                  })),
                `텍스처 반영: ${texturePath}`,
              );
            }}
          />
        ) : (
          <StudioEditor
            projectName={currentTab.name}
            editorMode={editorMode}
            streamPreset={streamPreset}
            client={client}
            connected={connected}
            file={file}
            fileError={fileError}
            uploadStatus={snapshot.modelStatus}
            actors={studio.actors}
            activeActor={activeActor}
            liveActors={liveActors}
            activeTarget={target}
            cameraSceneFrame={cameraSceneFrame}
            cameraClips={studio.cameraClips}
            activeClip={activeClip}
            timeline={timeline}
            timelineClips={timelineClips}
            audioTracks={audioTracks}
            worldEnv={worldEnv}
            aspectRatio={aspectRatio}
            graphMeta={graphMeta}
            selectedKey={studio.selectedKey}
            pose={pose}
            poseRef={poseRef}
            selectedBone={bone}
            keyedBones={keyedBones}
            anchor={activeAnchor}
            evaluatedPose={effectiveCameraPose}
            hasUnsavedLiveCameraPose={liveCameraPose !== null}
            cameraOverlayRef={cameraOverlayRef}
            cameraEnabled={cameraEnabled}
            cameraOverride={cameraOverride}
            pipEnabled={pipEnabled}
            autoKey={autoKey}
            sineMode={sineMode}
            generating={generating}
            gizmoMode={gizmoMode}
            ikOn={ikOn}
            ikRotated={ikRotated}
            ikMaxRotated={root && bone ? maxRotated(root, bone) : 0}
            ikNames={ikNames}
            ikActive={ikActive}
            frame={player.frame}
            totalLength={totalLength}
            playing={player.playing}
            loop={player.loop}
            onDropFile={onDropFile}
            onAutoKey={setAutoKey}
            onTogglePlay={() => {
              setSineMode(false);
              setLiveCameraPose(null);
              player.toggle();
            }}
            onLoop={player.setLoop}
            onSeek={(f) => {
              setSineMode(false);
              setLiveCameraPose(null);
              player.seek(f);
            }}
            onLength={(n) => Number.isFinite(n) && setTimeline((tl) => setLength(tl, Math.max(10, n)), '길이 변경')}
            onFps={(n) => setTimeline((tl) => setFps(tl, n), 'FPS 변경')}
            onCameraEnabled={setCameraEnabled}
            onCameraOverride={setCameraOverride}
            onLiveCameraPose={setLiveCameraPose}
            onCommitCameraPose={(camPose) => commitCameraPoseAtPlayhead(camPose, '자동 카메라 키')}
            onKeyCurrentCameraPose={(camPose) => commitCameraPoseAtPlayhead(camPose, '인게임 뷰포트 카메라 키')}
            onResetLiveCameraPose={() => setLiveCameraPose(null)}
            onPipEnabled={setPipEnabled}
            onAspectRatio={(r) => mutateStudio((s) => ({ ...s, aspectRatio: r }), `비율 마스크 ${r}`)}
            onSelectKey={(ref: SelectedKeyframeRef) =>
              mutateStudio((s) => ({ ...s, selectedKey: ref }), '키 선택', false)
            }
            onUpdateWorldEnv={(patch) => {
              const merged = { ...worldEnv, ...patch };
              const weatherCode = merged.weather === 'thunder' ? 2 : merged.weather === 'rain' ? 1 : 0;
              client.sendWorldEnv(merged.lockTime, merged.timeOfDay, weatherCode);
              mutateStudio((s) => ({ ...s, worldEnv: merged }), '월드 환경 변경', true, 'world-env');
            }}
            onSelectClip={(id) => mutateStudio((s) => ({ ...s, activeCameraClipId: id }), '컷 선택', false)}
            onAddClip={() =>
              mutateStudio((s) => {
                const end = s.cameraClips.reduce((m, c) => Math.max(m, c.startFrame + c.duration), 0);
                const nextClip = createCameraClip({
                  id: `cam-clip-${Date.now().toString(36)}`,
                  name: `Cut ${s.cameraClips.length + 1}`,
                  startFrame: end,
                  duration: 60,
                  targetActorId: s.activeActorId,
                });
                return { ...s, cameraClips: [...s.cameraClips, nextClip], activeCameraClipId: nextClip.id };
              }, '카메라 컷 추가')
            }
            onDuplicateClip={(clipId) =>
              mutateStudio((s) => {
                const src = s.cameraClips.find((c) => c.id === clipId);
                if (!src) return s;
                const copy: CameraClip = {
                  ...src,
                  id: `cam-clip-${Date.now().toString(36)}`,
                  name: `${src.name} (복사)`,
                  startFrame: src.startFrame + src.duration,
                  localOffset: [...src.localOffset],
                  shake: { ...src.shake },
                  transformTrack: {
                    ...src.transformTrack,
                    keys: src.transformTrack.keys.map((k) => ({ ...k, pose: { ...k.pose } })),
                  },
                };
                return { ...s, cameraClips: [...s.cameraClips, copy], activeCameraClipId: copy.id };
              }, '카메라 컷 복제')
            }
            onDeleteClip={(clipId) =>
              mutateStudio((s) => {
                if (s.cameraClips.length <= 1) return s;
                const next = s.cameraClips.filter((c) => c.id !== clipId);
                return { ...s, cameraClips: next, activeCameraClipId: next[0].id };
              }, '카메라 컷 삭제')
            }
            onMoveClipOrder={(clipId, dir) =>
              mutateStudio((s) => {
                const idx = s.cameraClips.findIndex((c) => c.id === clipId);
                const ti = idx + dir;
                if (idx < 0 || ti < 0 || ti >= s.cameraClips.length) return s;
                const next = [...s.cameraClips];
                [next[idx], next[ti]] = [next[ti], next[idx]];
                return { ...s, cameraClips: next };
              }, '컷 순서 변경')
            }
            onUpdateClip={(clipId, updater) =>
              mutateStudio(
                (s) => ({ ...s, cameraClips: s.cameraClips.map((c) => (c.id === clipId ? updater(c) : c)) }),
                '카메라 컷 수정',
                true,
                `clip:${clipId}`,
              )
            }
            onAddKey={onAddKey}
            onDeleteKey={onDeleteKey}
            onDeleteCameraKey={(localFrame) =>
              mutateStudio(
                (s) =>
                  updateActiveCameraClip(s, (c) => ({
                    ...c,
                    transformTrack: deleteCameraKey(c.transformTrack, localFrame),
                  })),
                '카메라 키 삭제',
              )
            }
            onMoveCameraKey={(fromLocal, toLocal) =>
              mutateStudio(
                (s) =>
                  updateActiveCameraClip(s, (c) => {
                    const key = c.transformTrack.keys.find((k) => k.frame === fromLocal);
                    if (!key || fromLocal === toLocal) return c;
                    const clamped = Math.max(0, Math.min(c.duration, toLocal));
                    const keys = [
                      ...c.transformTrack.keys.filter((k) => k.frame !== fromLocal && k.frame !== clamped),
                      { ...key, frame: clamped },
                    ].sort((a, b) => a.frame - b.frame);
                    return { ...c, transformTrack: { ...c.transformTrack, keys } };
                  }),
                '카메라 키 이동',
                true,
                'cam-key-move',
              )
            }
            onUpdateCameraKeyValue={(localFrame, field, value) =>
              mutateStudio(
                (s) =>
                  updateActiveCameraClip(s, (c) => ({
                    ...c,
                    transformTrack: {
                      ...c.transformTrack,
                      keys: c.transformTrack.keys.map((k) =>
                        k.frame === localFrame ? { ...k, pose: normalizePose({ ...k.pose, [field]: value }) } : k,
                      ),
                    },
                  })),
                `그래프 편집 (${field})`,
                true,
                `cam-graph:${localFrame}:${field}`,
              )
            }
            onSelectActor={(id) => {
              mutateStudio((s) => ({ ...s, activeActorId: id }), '액터 선택', false);
              const picked = studio.actors.find((a) => a.id === id);
              const pickedFile = actorFiles[id] ?? null;
              const pickedTarget = picked ? resolveActorProtocolTarget(picked) : Target.SELECTED;
              if (pickedFile) {
                setBone(boneNames(pickedFile.model.root).find((n) => BONE_NAME.test(n)) ?? 'head');
                publishModel(pickedFile, pickedTarget);
              } else if (picked) {
                setBone('head');
                client.sendModel(pickedTarget, toProtocolModelId(picked.form));
              }
            }}
            onAddActor={(worldPos, rayDir) => {
              const newId = `actor-${Date.now().toString(36)}`;
              const defaultFile = getTestSkinLoadedFile();
              const hasExplicitPos = Array.isArray(worldPos);
              const isDirectWorldPos = hasExplicitPos && !rayDir;
              setFile(defaultFile, newId);
              setBone('head');
              mutateStudio((s) => {
                const nextActor = createActor({
                  id: newId,
                  name: `Model ${s.actors.length + 1}`,
                  position: isDirectWorldPos ? worldPos : [0, 0, 0],
                  hasWorldTransform: isDirectWorldPos,
                  targetEntity: Target.SELECTED,
                  form: {
                    ...createActor().form,
                    name: defaultFile.id,
                    modelType: 'bbmodel',
                    modelId: defaultFile.id,
                  },
                });
                return { ...s, actors: [...s.actors, nextActor], activeActorId: nextActor.id };
              }, '모델 추가');
              client.sendUploadModel(defaultFile.id, defaultFile.data);
              const spawnPos = hasExplicitPos
                ? { x: worldPos[0], y: worldPos[1], z: worldPos[2], yaw: activeAnchor?.bodyYaw ?? 0 }
                : undefined;
              client.sendSpawnActor(`bbmodel:${defaultFile.id}`, spawnPos, newId, rayDir);
            }}
            onPickModelAtPosition={(worldPos, rayDir) => {
              pendingSpawnRef.current = { worldPos, rayDir };
              setLibraryLaunch({
                form: null,
                openEditor: false,
                pickPrompt: rayDir ? '클릭한 블록 위에 소환할 모델 선택' : '지정한 위치에 소환할 모델 선택',
              });
              setPanelOverlay('form');
            }}
            onDeleteActor={(id) => {
              const victim = studio.actors.find((a) => a.id === id);
              if (victim && victim.targetEntity !== Target.PLAYER) {
                const victimTarget = resolveActorProtocolTarget(victim);
                if (
                  typeof victimTarget === 'string' ||
                  victimTarget >= 2 ||
                  victim.entityUuid != null ||
                  victim.actorSlot != null
                ) {
                  client.sendDespawnActor(victimTarget);
                }
              }
              setActorFiles((prev) => {
                const copy = { ...prev };
                delete copy[id];
                return copy;
              });
              mutateStudio((s) => {
                const next = s.actors.filter((a) => a.id !== id);
                return { ...s, actors: next, activeActorId: next[0]?.id ?? '' };
              }, '모델 삭제');
            }}
            onDespawnActor={(id) => {
              const victim = studio.actors.find((a) => a.id === id);
              if (!victim || victim.targetEntity === Target.PLAYER) return;
              client.sendDespawnActor(resolveActorProtocolTarget(victim));
              mutateStudio(
                (s) => ({
                  ...s,
                  actors: s.actors.map((a) =>
                    a.id === id ? { ...a, entityUuid: null, actorSlot: null, targetEntity: Target.SELECTED } : a,
                  ),
                }),
                '인게임 엔티티 제거',
              );
            }}
            onBindActorEntity={(nextTarget, entityUuid, actorSlot, info) => {
              mutateStudio(
                (s) =>
                  updateActiveActor(s, (a) => {
                    const updated: Actor = {
                      ...a,
                      targetEntity: nextTarget,
                      entityUuid,
                      actorSlot,
                    };
                    if (info) {
                      const bbs = getActorBbs(updated);
                      seedActorTransformRef.current(updated.id, nextTarget, {
                        x: info.x,
                        y: info.y,
                        z: info.z,
                        yaw: info.yaw,
                        pitch: info.pitch,
                        bodyYaw: info.bodyYaw,
                        scaleX: bbs.scale[0],
                        scaleY: bbs.scale[1],
                        scaleZ: bbs.scale[2],
                      });
                      return {
                        ...patchActorBbs(updated, {
                          x: Number(info.x.toFixed(3)),
                          y: Number(info.y.toFixed(3)),
                          z: Number(info.z.toFixed(3)),
                          yaw: Number(info.yaw.toFixed(2)),
                          pitch: Number(info.pitch.toFixed(2)),
                          body_yaw: Number(info.bodyYaw.toFixed(2)),
                        }),
                        hasWorldTransform: true,
                      };
                    }
                    return updated;
                  }),
                '대상 엔티티 바인딩',
              );
              if (file) {
                publishModel(file, nextTarget);
              } else {
                client.sendModel(nextTarget, toProtocolModelId(activeActor.form));
              }
            }}
            onSpawnCurrentActor={() => {
              const modelId = file ? `bbmodel:${file.id}` : toProtocolModelId(activeActor.form);
              if (file) client.sendUploadModel(file.id, file.data);
              client.sendSpawnActor(modelId, undefined, activeActor.id);
            }}
            onDespawnCurrentActor={() => {
              if (activeActor.targetEntity === Target.PLAYER) return;
              client.sendDespawnActor(target);
              mutateStudio(
                (s) =>
                  updateActiveActor(s, (a) => ({
                    ...a,
                    entityUuid: null,
                    actorSlot: null,
                    targetEntity: Target.SELECTED,
                  })),
                '인게임 엔티티 제거',
              );
            }}
            onUpdateActor={(updater: (a: Actor) => Actor, label = '모델 속성 변경') =>
              mutateStudio((s) => updateActiveActor(s, updater), label, true, `actor:${label}`)
            }
            onSelectBone={setBone}
            onPickModelForm={() => {
              pendingSpawnRef.current = null;
              setLibraryLaunch({ form: null, openEditor: false, pickPrompt: null });
              setPanelOverlay('form');
            }}
            onEditModelForm={() => {
              pendingSpawnRef.current = null;
              setLibraryLaunch({ form: activeActor.form, openEditor: true, pickPrompt: null });
              setPanelOverlay('form');
            }}
            onSliderPose={onSliderPose}
            onSineMode={(on) => {
              if (on) player.pause();
              setSineMode(on);
            }}
            onResetPose={() => {
              setSineMode(false);
              setPose({}, true);
              client.sendReset(target);
            }}
            onGizmoMode={setGizmoMode}
            onGizmoRotate={onGizmoRotate}
            onGizmoTranslate={onGizmoTranslate}
            onIkOn={(enabled) =>
              mutateStudio(
                (s) => updateActiveActor(s, (a) => ({ ...a, form: { ...a.form, ik: { ...a.form.ik, enabled } } })),
                'IK 토글',
              )
            }
            onIkRotated={(chainLength) =>
              mutateStudio(
                (s) => updateActiveActor(s, (a) => ({ ...a, form: { ...a.form, ik: { ...a.form.ik, chainLength } } })),
                'IK 체인 길이',
              )
            }
            onIkSolve={onIkSolve}
            onFile={(f) => void onFile(f)}
            onApplyUploaded={() => file && client.sendModel(target, `bbmodel:${file.id}`)}
            onApplyModelId={onApplyModelId}
            onTarget={(t) => mutateStudio((s) => updateActiveActor(s, (a) => ({ ...a, targetEntity: t })), '대상 엔티티')}
            onMoveBoneKey={(bn, fromF, toF) =>
              setTimeline((tl) => {
                const tr = tl.tracks.find((t) => t.bone === bn);
                if (!tr) return tl;
                const key = tr.keys.find((k) => k.frame === fromF);
                if (!key || fromF === toF) return tl;
                const clamped = Math.max(0, Math.min(tl.length, toF));
                const nextKeys = [
                  ...tr.keys.filter((k) => k.frame !== fromF && k.frame !== clamped),
                  { ...key, frame: clamped },
                ].sort((a, b) => a.frame - b.frame);
                return {
                  ...tl,
                  tracks: tl.tracks.map((t) => (t.bone === bn ? { ...t, keys: nextKeys } : t)),
                };
              }, '본 키 이동', `bone-key-move:${bn}`)
            }
            onUpdateBoneKeyValue={(bn, kf, field, value) =>
              setTimeline((tl) => ({
                ...tl,
                tracks: tl.tracks.map((t) =>
                  t.bone === bn
                    ? {
                        ...t,
                        keys: t.keys.map((k) =>
                          k.frame === kf ? { ...k, value: { ...k.value, [field]: value } } : k,
                        ),
                      }
                    : t,
                ),
              }), `그래프 편집 (${bn}.${field})`, `bone-graph:${bn}:${kf}:${field}`)
            }
            onMoveBbsKey={(ch: BbsTrackChannel, fromF: number, toF: number) =>
              mutateStudio((s) => updateActiveActor(s, (a) => moveBbsKey(a, ch, fromF, toF)), `BBS 키 이동 (${ch})`, true, `bbs-key-move:${ch}`)
            }
            onDeleteBbsKey={(ch: BbsTrackChannel, f: number) =>
              mutateStudio((s) => updateActiveActor(s, (a) => deleteBbsKey(a, ch, f)), `BBS 키 삭제 (${ch})`)
            }
            onAddTimelineClip={(type: TimelineClipType, layer: number, startFrame: number) =>
              mutateStudio((s) => {
                const list = s.timelineClips ?? [];
                const clip: TimelineClip = {
                  id: `tclip-${Date.now().toString(36)}`,
                  type,
                  name: `${type.charAt(0).toUpperCase() + type.slice(1)} ${list.length + 1}`,
                  layer,
                  startFrame,
                  duration: 45,
                  params: defaultTimelineClipParams(type),
                };
                return { ...s, timelineClips: [...list, clip] };
              }, `클립 추가 (${type})`)
            }
            onUpdateTimelineClip={(id, patch) =>
              mutateStudio(
                (s) => ({
                  ...s,
                  timelineClips: (s.timelineClips ?? []).map((c) => (c.id === id ? { ...c, ...patch } : c)),
                }),
                '클립 편집',
                true,
                `fx-clip-edit:${id}`,
              )
            }
            onBatchUpdateTimelineClips={(updates) =>
              mutateStudio(
                (s) => {
                  const map = new Map(updates.map((u) => [u.id, u.patch]));
                  return {
                    ...s,
                    timelineClips: (s.timelineClips ?? []).map((c) => {
                      const p = map.get(c.id);
                      return p ? { ...c, ...p } : c;
                    }),
                  };
                },
                `클립 ${updates.length}개 이동`,
                true,
                'fx-clip-batch-move',
              )
            }
            onDeleteTimelineClip={(id) =>
              mutateStudio(
                (s) => ({ ...s, timelineClips: (s.timelineClips ?? []).filter((c) => c.id !== id) }),
                '클립 삭제',
              )
            }
            onDeleteTimelineClips={(ids) => {
              const delSet = new Set(ids);
              mutateStudio(
                (s) => ({ ...s, timelineClips: (s.timelineClips ?? []).filter((c) => !delSet.has(c.id)) }),
                `클립 ${ids.length}개 삭제`,
              );
            }}
            onSplitTimelineClip={(id, splitFrame) =>
              mutateStudio((s) => {
                const list = s.timelineClips ?? [];
                const targetClip = list.find((c) => c.id === id);
                if (!targetClip) return s;
                const pair = splitTimelineClip(targetClip, splitFrame, `tclip-${Date.now().toString(36)}`);
                if (!pair) return s;
                const [left, right] = pair;
                return {
                  ...s,
                  timelineClips: list.flatMap((c) => (c.id === id ? [left, right] : [c])),
                };
              }, `클립 분할 (@${Math.round(splitFrame)}f)`)
            }
            onDuplicateTimelineClips={(ids, offsetFrames = 10, offsetLayer = 0) =>
              mutateStudio((s) => {
                const list = s.timelineClips ?? [];
                const copies: TimelineClip[] = [];
                ids.forEach((id, idx) => {
                  const orig = list.find((c) => c.id === id);
                  if (!orig) return;
                  copies.push(
                    duplicateTimelineClip(
                      orig,
                      `tclip-${Date.now().toString(36)}-${idx}`,
                      offsetFrames,
                      offsetLayer,
                    ),
                  );
                });
                if (copies.length === 0) return s;
                return { ...s, timelineClips: [...list, ...copies] };
              }, `클립 ${ids.length}개 복제`)
            }
            onSplitCameraClip={(clipId, splitFrame) =>
              mutateStudio((s) => {
                const targetClip = s.cameraClips.find((c) => c.id === clipId);
                if (!targetClip) return s;
                const pair = splitCameraClip(targetClip, splitFrame, `clip-${Date.now().toString(36)}`);
                if (!pair) return s;
                const [left, right] = pair;
                return {
                  ...s,
                  cameraClips: s.cameraClips.flatMap((c) => (c.id === clipId ? [left, right] : [c])),
                  activeCameraClipId: right.id,
                };
              }, `카메라 컷 분할 (@${Math.round(splitFrame)}f)`)
            }
            onDeleteKeyRefs={(refs) => {
              if (refs.length === 0) return;
              mutateStudio((s) => {
                let next = s;
                for (const r of refs) {
                  if (r.scope === 'camera') {
                    next = updateActiveCameraClip(next, (c) => ({
                      ...c,
                      transformTrack: deleteCameraKey(c.transformTrack, Math.max(0, r.frame - c.startFrame)),
                    }));
                  } else if (r.scope === 'bone') {
                    next = updateActiveActor(next, (a) => ({
                      ...a,
                      poseTracks: deleteKey(a.poseTracks, r.trackKey, r.frame),
                    }));
                  } else {
                    next = updateActiveActor(next, (a) => deleteBbsKey(a, r.trackKey as BbsTrackChannel, r.frame));
                  }
                }
                return next;
              }, `키프레임 ${refs.length}개 삭제`);
            }}
            onApplyInterpPreset={(refs: SelectedKeyframeRef[], preset: KeyframeInterpPreset) => {
              if (refs.length === 0) return;
              mutateStudio((s) => {
                let next = s;
                for (const r of refs) {
                  if (r.scope === 'camera') {
                    next = updateActiveCameraClip(next, (c) => {
                      const localF = Math.max(0, r.frame - c.startFrame);
                      return {
                        ...c,
                        transformTrack: {
                          ...c.transformTrack,
                          keys: c.transformTrack.keys.map((k) =>
                            Math.abs(k.frame - localF) < 0.05
                              ? { ...k, interp: preset.interp, bezier: preset.bezier }
                              : k,
                          ),
                        },
                      };
                    });
                  } else if (r.scope === 'bone') {
                    next = updateActiveActor(next, (a) => ({
                      ...a,
                      poseTracks: {
                        ...a.poseTracks,
                        tracks: a.poseTracks.tracks.map((tr) =>
                          tr.bone === r.trackKey
                            ? {
                                ...tr,
                                keys: tr.keys.map((k) =>
                                  Math.abs(k.frame - r.frame) < 0.05
                                    ? { ...k, interp: preset.interp, bezier: preset.bezier }
                                    : k,
                                ),
                              }
                            : tr,
                        ),
                      },
                    }));
                  } else {
                    const ch = r.trackKey as BbsTrackChannel;
                    next = updateActiveActor(next, (a) => {
                      const propTracks = a.propertyTracks ?? {};
                      const list = propTracks[ch];
                      if (!list) return a;
                      return {
                        ...a,
                        propertyTracks: {
                          ...propTracks,
                          [ch]: list.map((k) =>
                            Math.abs(k.frame - r.frame) < 0.05 ? { ...k, interp: preset.bbsMode } : k,
                          ),
                        },
                      };
                    });
                  }
                }
                return next;
              }, `보간 프리셋: ${preset.label}`);
            }}
            onAddAudioTrack={(track: AudioTrackItem) =>
              mutateStudio((s) => ({ ...s, audioTracks: [...(s.audioTracks ?? []), track] }), `오디오 추가: ${track.name}`)
            }
            onUpdateAudioTrack={(id, patch) =>
              mutateStudio(
                (s) => ({
                  ...s,
                  audioTracks: (s.audioTracks ?? []).map((a) => (a.id === id ? { ...a, ...patch } : a)),
                }),
                '오디오 편집',
              )
            }
            onDeleteAudioTrack={(id) =>
              mutateStudio(
                (s) => ({ ...s, audioTracks: (s.audioTracks ?? []).filter((a) => a.id !== id) }),
                '오디오 삭제',
              )
            }
            onUpdateGraphMeta={(key: string, meta: GraphKeyMeta) =>
              mutateStudio((s) => ({ ...s, graphMeta: { ...(s.graphMeta ?? {}), [key]: meta } }), '그래프 보간 변경')
            }
          />
        )}

        {/* Minecraft Launcher & Mods / Shaders / Resourcepacks Manager Modal */}
        {mcManagerOpen && (
          <MinecraftManagerModal
            snapshot={snapshot}
            onClose={() => setMcManagerOpen(false)}
          />
        )}

        {/* Settings & Shortcuts Modal */}
        {panelOverlay === 'settings' && (
          <SettingsModal
            bridgeUrl={BRIDGE_URL}
            snapshot={snapshot}
            desktopInfo={desktopInfo}
            uiZoom={uiZoom}
            streamPreset={streamPreset}
            onChangeStreamPreset={handleStreamPresetChange}
            replayCountdownSec={replayCountdownSec}
            onChangeReplayCountdownSec={handleReplayCountdownChange}
            replayFixedBones={replayFixedBones}
            onChangeReplayFixedBones={handleReplayFixedBonesChange}
            pipWindowOpen={pipWindowOpen}
            alwaysOnTop={alwaysOnTop}
            pipAlwaysOnTop={pipAlwaysOnTop}
            shortcutsStatus={shortcutsStatus}
            ffmpegStatus={ffmpegStatus}
            modStatus={modStatus}
            modInstallMsg={modInstallMsg}
            shortcuts={shortcuts}
            onChangeShortcuts={handleUpdateShortcuts}
            onCapturingChange={(capturing) => {
              shortcutCapturingRef.current = capturing;
            }}
            onUiZoom={setUiZoom}
            onTogglePipWindow={() =>
              void togglePipOverlay()
                .then((open) => {
                  setPipWindowOpen(open);
                  if (open) setPipAlwaysOnTop(true);
                })
                .catch((e) => setProjectMessage({ ok: false, text: String(e) }))
            }
            onToggleAlwaysOnTop={handleToggleAlwaysOnTop}
            onTogglePipAlwaysOnTop={handleTogglePipAlwaysOnTop}
            onToggleGlobalShortcuts={(enabled) =>
              void setGlobalShortcutsEnabled(enabled)
                .then(setShortcutsStatus)
                .catch(() => {})
            }
            onInstallModJar={() => {
              setModInstallMsg(null);
              void installModJar(modStatus?.bundledJarPath ?? null, modStatus?.modsDir ?? null)
                .then(async (res) => {
                  if (!res) return;
                  const removedNote =
                    res.removedOld.length > 0 ? ` (구버전 ${res.removedOld.length}개 정리)` : '';
                  setModInstallMsg(`설치 완료: ${res.fileName}${removedNote}`);
                  const updated = await checkModInstall();
                  setModStatus(updated);
                })
                .catch((e) => setModInstallMsg(`설치 실패: ${e instanceof Error ? e.message : String(e)}`));
            }}
            onClose={() => setPanelOverlay('none')}
          />
        )}
      </div>

      {/* Global 32px Left-Aligned Bottom Bar */}
      <BottomGlobalBar
        editorMode={editorMode}
        panelOverlay={panelOverlay}
        inLobby={showLobby}
        canUndo={currentTab.past.length > 0}
        canRedo={currentTab.future.length > 0}
        dirty={currentTab.dirty}
        past={currentTab.past}
        futureCount={currentTab.future.length}
        projectBusy={projectBusy}
        projectMessage={projectMessage}
        snapshot={snapshot}
        shortcuts={shortcuts}
        recentProjects={recentProjects}
        autosaveStatus={autosaveStatus}
        lastSavedAt={lastSavedAt}
        alwaysOnTop={alwaysOnTop}
        mcManagerOpen={mcManagerOpen}
        replayRecTicks={replayRecTicks}
        onToggleAlwaysOnTop={isTauriRuntime() ? () => handleToggleAlwaysOnTop(!alwaysOnTop) : undefined}
        onOpenMinecraftManager={() => setMcManagerOpen((v) => !v)}
        onOpenRecentProject={(meta) => {
          const existing = tabs.find((t) => t.name === meta.name);
          if (existing) {
            setActiveTabId(existing.id);
            setInLobby(false);
            setPanelOverlay('none');
          } else if (isTauriRuntime() && meta.filePath) {
            void readNativeProjectFile(meta.filePath)
              .then((bytes) => openProjectBytes(`${meta.name}${PROJECT_EXT}`, bytes, meta.filePath))
              .catch(() => onCreateProject(meta.name));
          } else {
            onCreateProject(meta.name);
          }
        }}
        onEditorMode={setEditorMode}
        onPanelOverlay={(p) => {
          if (p === 'projects') setInLobby(true);
          else setInLobby(false);
          if (p === 'form') setLibraryLaunch({ form: null, openEditor: true });
          setPanelOverlay(p);
        }}
        onOpenProject={(f) => void onOpenProject(f)}
        onOpenProjectNative={isTauriRuntime() ? () => void onOpenNativeProject() : undefined}
        onUndo={onUndo}
        onRedo={onRedo}
        onJumpHistory={onJumpHistory}
        onSaveProject={() => void onSaveProject()}
      />
    </div>
  );
}
