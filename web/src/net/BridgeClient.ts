import {
  decodeS2C,
  encodeCameraStream,
  encodeHello,
  encodePing,
  encodeResetPose,
  encodeSetBones,
  encodeSetModel,
  encodeSetVirtualCamera,
  encodeUploadModel,
  MAX_BONES_PER_PACKET,
  type ModelStatus,
  type Bone,
  type BridgeError,
  type CameraPose,
  type CameraSnapshot,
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
/** If more than this is still queued in the socket, skip the frame instead of adding latency. */
const MAX_BUFFERED_BYTES = 1024;

/**
 * WebSocket connection to the mod with automatic reconnect (exponential backoff).
 * Exposes an immutable snapshot for React's useSyncExternalStore.
 */
export class BridgeClient {
  private ws: WebSocket | null = null;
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
  /** Wanted stream state; re-sent on every (re)connect because the mod's subscription is per connection. */
  private streamWanted = false;

  constructor(private readonly url: string) {}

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
    clearTimeout(this.reconnectTimer);
    clearInterval(this.rateTimer);
    clearInterval(this.pingTimer);
    this.ws?.close();
    this.ws = null;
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

  /** Subscribes this connection to the 24 fps camera stream (kept across reconnects). */
  setStreamEnabled(enabled: boolean): void {
    this.streamWanted = enabled;
    this.sendCommand(encodeCameraStream(enabled));
  }

  /**
   * Current virtual camera pose (null = off, the stream mirrors the player's view). Like bones, a frame is skipped
   * rather than queued when the socket is backed up; the caller sends again on the next change.
   */
  sendVirtualCamera(pose: CameraPose | null): boolean {
    const ws = this.ws;
    if (!ws || ws.readyState !== WebSocket.OPEN) return false;
    if (pose && ws.bufferedAmount > MAX_BUFFERED_BYTES) return false;
    ws.send(encodeSetVirtualCamera(pose));
    return true;
  }

  /** Streams bone transforms. @returns false if not sent (not connected, or socket backed up). */
  sendBones(target: Target, bones: ReadonlyArray<readonly [string, Bone]>): boolean {
    const ws = this.ws;
    if (!ws || ws.readyState !== WebSocket.OPEN) return false;
    if (ws.bufferedAmount > MAX_BUFFERED_BYTES) {
      this.dropped++;
      return false;
    }
    // The mod rejects packets with more than 64 bones; large rigs are split (each part is a partial update).
    for (let i = 0; i < bones.length || i === 0; i += MAX_BONES_PER_PACKET) {
      this.seq = this.seq >= 0xffffffff ? 1 : this.seq + 1;
      ws.send(encodeSetBones(this.seq, target, bones.slice(i, i + MAX_BONES_PER_PACKET)));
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

  private sendCommand(frame: Frame): boolean {
    if (this.ws?.readyState !== WebSocket.OPEN) return false;
    this.ws.send(frame);
    return true;
  }

  get currentSeq(): number {
    return this.seq;
  }

  private connect(state: ConnectionState): void {
    this.update({ state });
    const ws = new WebSocket(this.url);
    ws.binaryType = 'arraybuffer';
    this.ws = ws;

    // Every handler ignores a socket that is no longer this.ws (stopped, or replaced after a reconnect): a late event
    // from an old socket must not touch the current connection's timers or state.
    ws.onopen = () => {
      if (this.ws !== ws) return;
      this.reconnectDelay = RECONNECT_MIN_MS;
      // lastError is kept until WELCOME: a PROTOCOL_MISMATCH would otherwise flash away on every reconnect attempt.
      this.update({ state: 'open' });
      clearInterval(this.pingTimer);
      ws.send(encodeHello('mcstudio-web'));
      this.sendPing();
      this.pingTimer = setInterval(() => this.sendPing(), PING_INTERVAL_MS);
      if (this.streamWanted) ws.send(encodeCameraStream(true));
      this.openHandlers.forEach((h) => h());
    };

    ws.onmessage = (event: MessageEvent<ArrayBuffer | string>) => {
      if (this.ws !== ws || typeof event.data === 'string') return;
      let packet;
      try {
        packet = decodeS2C(event.data);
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
        case 'error':
          console.warn('[bridge] mod reported error', packet);
          this.update({ lastError: packet });
          break;
      }
    };

    ws.onclose = () => {
      if (this.ws !== ws) return; // superseded or stopped: its timers were already cleared
      clearInterval(this.pingTimer);
      this.ws = null;
      this.update({ welcome: null, status: null, rttMs: null });
      if (this.stopped) return;
      this.update({ state: 'reconnecting' });
      this.reconnectTimer = setTimeout(() => this.connect('reconnecting'), this.reconnectDelay);
      this.reconnectDelay = Math.min(this.reconnectDelay * 2, RECONNECT_MAX_MS);
    };
  }

  private sendPing(): void {
    if (this.ws?.readyState === WebSocket.OPEN) this.ws.send(encodePing(performance.now()));
  }

  private update(patch: Partial<BridgeSnapshot>): void {
    this.snapshot = { ...this.snapshot, ...patch };
    this.listeners.forEach((l) => l());
  }
}
