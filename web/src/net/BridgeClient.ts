import {
  connectNativeBridge,
  disconnectNativeBridge,
  isTauriRuntime,
  onNativeBridgeState,
  sendNativeBridgeFrame,
} from '../platform/tauri';
import {
  decodeS2C,
  encodeCameraStream,
  encodeDespawnActor,
  encodeHello,
  encodePing,
  encodeResetPose,
  encodeSetActorProps,
  encodeSetActorTransform,
  encodeSetBones,
  encodeSetModel,
  encodeSetGizmoState,
  encodeSetReplayConfig,
  encodeSetVirtualCamera,
  encodeSetWorldEnv,
  encodeSpawnActor,
  encodeStartExport,
  encodeToggleShader,
  encodeUpdateTexture,
  encodeUploadModel,
  MAX_BONES_PER_PACKET,
  type ActorSpawned,
  type ActorTransformPayload,
  type ModelStatus,
  type Bone,
  type BridgeError,
  type CameraPose,
  type CameraSnapshot,
  type ReplayFrame,
  type StreamProfile,
  type VideoFrame,
  type Frame,
  type Status,
  type Target,
  type Welcome,
} from '../protocol/packets';

export type ConnectionState = 'connecting' | 'open' | 'reconnecting' | 'closed';

export interface BridgeSnapshot {
  state: ConnectionState;
  welcome: Welcome | null;
  status: Status | null;
  lastError: BridgeError | null;
  /** Result of the latest UPLOAD_MODEL. */
  modelStatus: ModelStatus | null;
  rttMs: number | null;
  /** SET_BONES packets actually sent during the last second. */
  txHz: number;
  lastSentSeq: number;
  /** Frames skipped because the socket still had unsent data (latest-wins on the web side too). */
  droppedFrames: number;
}

const PING_INTERVAL_MS = 1000;
const RECONNECT_MIN_MS = 500;
const RECONNECT_MAX_MS = 5000;
/** If more than this is still queued in the socket, skip the frame instead of adding latency.
 * Sized to comfortably fit a multi-actor 60 Hz burst (bones + transforms + camera) on loopback. */
const MAX_BUFFERED_BYTES = 16384;

/**
 * WebSocket connection to the mod with automatic reconnect (exponential backoff).
 * Exposes an immutable snapshot for React's useSyncExternalStore.
 */
export class BridgeClient {
  private ws: WebSocket | null = null;
  private nativeOpen = false;
  private nativeSession = 0;
  private nativeStateUnlisten: (() => void) | null = null;
  private listeners = new Set<() => void>();
  private snapshot: BridgeSnapshot = {
    state: 'closed',
    welcome: null,
    status: null,
    lastError: null,
    modelStatus: null,
    rttMs: null,
    txHz: 0,
    lastSentSeq: 0,
    droppedFrames: 0,
  };
  private seq = 0;
  private txCount = 0;
  /** Published with txHz once a second: a re-render per dropped frame would add load exactly when the socket is busy. */
  private dropped = 0;
  private reconnectDelay = RECONNECT_MIN_MS;
  private reconnectTimer: ReturnType<typeof setTimeout> | undefined;
  private pingTimer: ReturnType<typeof setInterval> | undefined;
  private rateTimer: ReturnType<typeof setInterval> | undefined;
  private stopped = true;
  private openHandlers = new Set<() => void>();
  // Video frames (24 Hz, tens of kB) and snapshots go to listeners, not into the React snapshot.
  private videoHandlers = new Set<(frame: VideoFrame) => void>();
  private snapshotHandlers = new Set<(snapshot: CameraSnapshot) => void>();
  private actorSpawnedHandlers = new Set<(event: ActorSpawned) => void>();
  private replayFrameHandlers = new Set<(frame: ReplayFrame) => void>();
  private cameraReleasedHandlers = new Set<() => void>();
  /** Wanted stream state & quality profile; re-sent on every (re)connect because subscription is per connection. */
  private streamWanted = false;
  private streamProfile: StreamProfile | undefined = undefined;

  constructor(
    private readonly url: string,
    private readonly channelName = 'main',
  ) {}

  start(): void {
    if (!this.stopped) return;
    this.stopped = false;
    this.rateTimer = setInterval(() => {
      this.update({ txHz: this.txCount, droppedFrames: this.dropped });
      this.txCount = 0;
    }, 1000);
    this.connect('connecting');
  }

  stop(): void {
    this.stopped = true;
    this.nativeSession++;
    clearTimeout(this.reconnectTimer);
    clearInterval(this.rateTimer);
    clearInterval(this.pingTimer);
    this.ws?.close();
    this.ws = null;
    if (this.nativeOpen) {
      this.nativeOpen = false;
      void disconnectNativeBridge(this.channelName).catch(() => {});
    }
    this.nativeStateUnlisten?.();
    this.nativeStateUnlisten = null;
    this.update({ state: 'closed', txHz: 0 });
  }

  subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  };

  getSnapshot = (): BridgeSnapshot => this.snapshot;

  /** Called every time the socket (re)opens, e.g. to resend the current pose. */
  onOpen(handler: () => void): () => void {
    this.openHandlers.add(handler);
    return () => this.openHandlers.delete(handler);
  }

  onVideoFrame(handler: (frame: VideoFrame) => void): () => void {
    this.videoHandlers.add(handler);
    return () => this.videoHandlers.delete(handler);
  }

  /** F9 in game: the in-game camera to key at the playhead. */
  onCameraSnapshot(handler: (snapshot: CameraSnapshot) => void): () => void {
    this.snapshotHandlers.add(handler);
    return () => this.snapshotHandlers.delete(handler);
  }

  /** Immediate notification when a StudioActorEntity is spawned in-game (carries UUID, slot ID, and floor-snapped pos). */
  onActorSpawned(handler: (event: ActorSpawned) => void): () => void {
    this.actorSpawnedHandlers.add(handler);
    return () => this.actorSpawnedHandlers.delete(handler);
  }

  /** F7 in-game replay recording ticks (tickIndex >= 0) and stop signal (tickIndex === -1). */
  onReplayFrame(handler: (frame: ReplayFrame) => void): () => void {
    this.replayFrameHandlers.add(handler);
    return () => this.replayFrameHandlers.delete(handler);
  }

  /** Fired when the user presses a key in Minecraft to release main-camera override and move freely. */
  onCameraReleased(handler: () => void): () => void {
    this.cameraReleasedHandlers.add(handler);
    return () => this.cameraReleasedHandlers.delete(handler);
  }

  /** Configures F7 in-game replay countdown duration in seconds (0..15). */
  sendReplayConfig(countdownSeconds: number): boolean {
    return this.sendCommand(encodeSetReplayConfig(countdownSeconds));
  }

  /** Subscribes this connection to the camera stream with optional resolution/FPS/quality profile. */
  setStreamEnabled(enabled: boolean, profile?: StreamProfile): void {
    this.streamWanted = enabled;
    this.streamProfile = enabled ? profile : undefined;
    this.sendCommand(encodeCameraStream(enabled, this.streamProfile));
  }

  /**
   * Current virtual camera pose (null = off, the stream mirrors the player's view). When `overrideActive` is true,
   * the mod also overrides the in-game main camera (position, yaw/pitch/roll, FOV). Like bones, a frame is skipped
   * rather than queued when the socket is backed up; the caller sends again on the next change.
   */
  sendVirtualCamera(pose: CameraPose | null, overrideActive = false): boolean {
    if (!this.isOpen()) return false;
    if (this.ws && pose && this.ws.bufferedAmount > MAX_BUFFERED_BYTES) return false;
    this.transmit(encodeSetVirtualCamera(pose, overrideActive), Boolean(pose));
    return true;
  }

  /** Streams bone transforms. @returns false if not sent (not connected, or socket backed up). */
  sendBones(target: Target, bones: ReadonlyArray<readonly [string, Bone]>): boolean {
    if (!this.isOpen()) return false;
    if (this.ws && this.ws.bufferedAmount > MAX_BUFFERED_BYTES) {
      this.dropped++;
      return false;
    }
    // The mod rejects packets with more than 64 bones; large rigs are split (each part is a partial update).
    for (let i = 0; i < bones.length || i === 0; i += MAX_BONES_PER_PACKET) {
      this.seq = this.seq >= 0xffffffff ? 1 : this.seq + 1;
      this.transmit(encodeSetBones(this.seq, target, bones.slice(i, i + MAX_BONES_PER_PACKET)), true);
      this.txCount++;
    }
    // lastSentSeq is read by the stats panel; updating it at 60 Hz would re-render needlessly,
    // so it is published together with the 10 Hz STATUS packets instead.
    return true;
  }

  /** One-off commands are never dropped for backpressure. */
  sendModel(target: Target, modelId: string): boolean {
    return this.sendCommand(encodeSetModel(target, modelId));
  }

  sendReset(target: Target): boolean {
    return this.sendCommand(encodeResetPose(target));
  }

  /**
   * Registers a .bbmodel in the mod's ClientModelRegistry (answered by a MODEL_STATUS). Apply it afterwards with
   * sendModel(target, `bbmodel:${modelId}`); the mod handles both in order.
   */
  sendUploadModel(modelId: string, data: Uint8Array): boolean {
    this.update({ modelStatus: null });
    return this.sendCommand(encodeUploadModel(modelId, data));
  }

  /** Uploads an edited PNG texture from the web pixel paint studio (UPDATE_TEXTURE). */
  sendUpdateTexture(textureId: string, pngBytes: Uint8Array): boolean {
    return this.sendCommand(encodeUpdateTexture(textureId, pngBytes));
  }

  /** Forces client-side world time-of-day (0..24000 ticks) and weather (0=clear, 1=rain, 2=thunder). */
  sendWorldEnv(lockTime: boolean, timeOfDay: number, weather: 0 | 1 | 2): boolean {
    return this.sendCommand(encodeSetWorldEnv(lockTime, timeOfDay, weather));
  }

  /** Requests Iris shader toggle on the client (no-op if Iris is not installed). */
  sendToggleShader(enabled: boolean): boolean {
    return this.sendCommand(encodeToggleShader(enabled));
  }

  /** Spawns a new StudioActorEntity in singleplayer (raycast floor-snap when `pos` omitted, explicit coords or custom camera ray when provided). */
  sendSpawnActor(
    modelId: string,
    pos?: { x: number; y: number; z: number; yaw?: number },
    clientActorId?: string,
    rayDir?: readonly [number, number, number],
  ): boolean {
    return this.sendCommand(encodeSpawnActor(modelId, pos, clientActorId, rayDir));
  }

  /** Despawns the targeted StudioActorEntity in singleplayer and clears its pose/mapping state. */
  sendDespawnActor(target: Target): boolean {
    return this.sendCommand(encodeDespawnActor(target));
  }

  /** Synchronizes an actor's world position, rotation, and non-uniform render scale (up to 60 Hz). */
  sendActorTransform(target: Target, transform: ActorTransformPayload): boolean {
    if (!this.isOpen()) return false;
    if (this.ws && this.ws.bufferedAmount > MAX_BUFFERED_BYTES) return false;
    this.transmit(encodeSetActorTransform(target, transform), true);
    return true;
  }

  /** Updates in-game bone wireframe outline & RGB transform gizmo rendered directly on the entity PoseStack. */
  sendGizmoState(
    visible: boolean,
    selectedBone: string,
    hoveredBone: string,
    mode: 'rotate' | 'translate',
    activeAxis: string,
    showAllBones: boolean,
    target?: Target,
  ): boolean {
    return this.sendCommand(
      encodeSetGizmoState(visible, selectedBone, hoveredBone, mode, activeAxis, showAllBones, target),
    );
  }

  /** Sends runtime BBS propertyTrack values (texture, visible, RGBA color, lighting, action_clip) to the mod. */
  sendActorProps(
    target: Target,
    textureId: string,
    visible: boolean,
    colorArgb: number,
    lighting: number,
    actionClip: string,
  ): boolean {
    return this.sendCommand(encodeSetActorProps(target, textureId, visible, colorArgb, lighting, actionClip));
  }

  /** Starts offline frame capture + FFmpeg pipe export on the mod. */
  sendStartExport(
    width: number,
    height: number,
    fps: number,
    startFrame: number,
    endFrame: number,
    outputName: string,
    format: string,
  ): boolean {
    return this.sendCommand(encodeStartExport(width, height, fps, startFrame, endFrame, outputName, format));
  }

  private isOpen(): boolean {
    return this.nativeOpen || this.ws?.readyState === WebSocket.OPEN;
  }

  private transmit(frame: Frame, dropIfFull: boolean): void {
    if (this.nativeOpen) {
      void sendNativeBridgeFrame(this.channelName, frame, dropIfFull)
        .then((sent) => {
          if (!sent && dropIfFull) {
            this.dropped++;
          }
        })
        .catch(() => {});
      return;
    }
    if (this.ws?.readyState === WebSocket.OPEN) {
      this.ws.send(frame);
    }
  }

  private sendCommand(frame: Frame): boolean {
    if (!this.isOpen()) return false;
    this.transmit(frame, false);
    return true;
  }

  get currentSeq(): number {
    return this.seq;
  }

  private connect(state: ConnectionState): void {
    if (isTauriRuntime()) {
      this.connectNative(state);
      return;
    }
    this.update({ state });
    const ws = new WebSocket(this.url);
    ws.binaryType = 'arraybuffer';
    this.ws = ws;

    // Every handler ignores a socket that is no longer this.ws (stopped, or replaced after a reconnect): a late event
    // from an old socket must not touch the current connection's timers or state.
    ws.onopen = () => {
      if (this.ws === ws) this.handleConnected();
    };
    ws.onmessage = (event: MessageEvent<ArrayBuffer | string>) => {
      if (this.ws !== ws || typeof event.data === 'string') return;
      this.handleBinaryPayload(event.data);
    };
    ws.onclose = () => {
      if (this.ws !== ws) return; // superseded or stopped: its timers were already cleared
      clearInterval(this.pingTimer);
      this.ws = null;
      this.handleDisconnected();
    };
  }

  private connectNative(state: ConnectionState): void {
    this.update({ state });
    const session = ++this.nativeSession;
    this.nativeOpen = false;
    this.nativeStateUnlisten?.();
    this.nativeStateUnlisten = null;

    void (async () => {
      try {
        const unlisten = await onNativeBridgeState((ev) => {
          if (session !== this.nativeSession || ev.channel !== this.channelName) return;
          if (ev.state === 'closed') {
            this.nativeOpen = false;
            this.nativeStateUnlisten?.();
            this.nativeStateUnlisten = null;
            this.handleDisconnected();
          }
        });
        if (session !== this.nativeSession) {
          unlisten();
          return;
        }
        this.nativeStateUnlisten = unlisten;
        await connectNativeBridge(this.channelName, this.url, (frame) => {
          if (session === this.nativeSession) this.handleBinaryPayload(frame);
        });
        if (session !== this.nativeSession) {
          void disconnectNativeBridge(this.channelName).catch(() => {});
          return;
        }
        this.nativeOpen = true;
        this.handleConnected();
      } catch {
        if (session !== this.nativeSession) return;
        this.nativeOpen = false;
        this.nativeStateUnlisten?.();
        this.nativeStateUnlisten = null;
        this.handleDisconnected();
      }
    })();
  }

  private handleConnected(): void {
    this.reconnectDelay = RECONNECT_MIN_MS;
    // lastError is kept until WELCOME: a PROTOCOL_MISMATCH would otherwise flash away on every reconnect attempt.
    this.update({ state: 'open' });
    this.transmit(encodeHello(isTauriRuntime() ? 'mcstudio-desktop' : 'mcstudio-web'), false);
    this.sendPing();
    clearInterval(this.pingTimer);
    this.pingTimer = setInterval(() => this.sendPing(), PING_INTERVAL_MS);
    if (this.streamWanted) this.transmit(encodeCameraStream(true, this.streamProfile), false);
    this.openHandlers.forEach((h) => h());
  }

  private handleBinaryPayload(data: ArrayBuffer): void {
    let packet;
    try {
      packet = decodeS2C(data);
    } catch (e) {
      console.warn('[bridge] bad packet', e);
      return;
    }
    switch (packet.type) {
      case 'welcome':
        this.update({ welcome: packet, lastError: null });
        break;
      case 'pong':
        this.update({ rttMs: performance.now() - packet.clientTime });
        break;
      case 'status':
        this.update({ status: packet, lastSentSeq: this.seq });
        break;
      case 'modelStatus':
        this.update({ modelStatus: packet });
        break;
      case 'videoFrame':
        this.videoHandlers.forEach((h) => h(packet));
        break;
      case 'cameraSnapshot':
        this.snapshotHandlers.forEach((h) => h(packet));
        break;
      case 'actorSpawned':
        this.actorSpawnedHandlers.forEach((h) => h(packet));
        break;
      case 'replayFrame':
        this.replayFrameHandlers.forEach((h) => h(packet));
        break;
      case 'cameraReleased':
        this.cameraReleasedHandlers.forEach((h) => h());
        break;
      case 'error':
        console.warn('[bridge] mod reported error', packet);
        this.update({ lastError: packet });
        break;
    }
  }

  private handleDisconnected(): void {
    clearInterval(this.pingTimer);
    this.update({ welcome: null, status: null, rttMs: null });
    if (this.stopped) return;
    this.update({ state: 'reconnecting' });
    clearTimeout(this.reconnectTimer);
    this.reconnectTimer = setTimeout(() => this.connect('reconnecting'), this.reconnectDelay);
    this.reconnectDelay = Math.min(this.reconnectDelay * 2, RECONNECT_MAX_MS);
  }

  private sendPing(): void {
    if (this.isOpen()) this.transmit(encodePing(performance.now()), true);
  }

  private update(patch: Partial<BridgeSnapshot>): void {
    this.snapshot = { ...this.snapshot, ...patch };
    this.listeners.forEach((l) => l());
  }
}
