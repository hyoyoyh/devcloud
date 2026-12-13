package com.mcstudio.bridge.state;

import java.util.HashMap;
import java.util.List;
import java.util.Map;
import java.util.UUID;
import java.util.concurrent.ConcurrentHashMap;
import java.util.concurrent.ConcurrentLinkedQueue;
import java.util.concurrent.atomic.AtomicInteger;

import com.mcstudio.bridge.pose.ActorTransform;
import com.mcstudio.bridge.protocol.C2SPacket;
import com.mcstudio.bridge.protocol.CameraPose;
import com.mcstudio.bridge.protocol.Protocol;
import com.mcstudio.bridge.protocol.S2CPacket;
import com.mcstudio.bridge.protocol.Target;

/**
 * State shared by the Netty threads and the game threads: statistics (Netty writes rx, the render thread writes apply),
 * the selected entity (client tick writes), and the virtual camera (Netty writes, the render thread reads).
 * Every field is a volatile reference to an immutable value or an atomic counter.
 */
public final class BridgeState {
    private final RateCounter rxRate = new RateCounter();
    private final RateCounter applyRate = new RateCounter();
    private volatile long lastAppliedSeq = -1;
    private volatile boolean targetFound;
    private volatile String targetDesc = "";
    private volatile S2CPacket.Anchor anchor;
    private volatile List<S2CPacket.ActorInfo> actors = List.of();
    /** Immutable snapshot of the dashboard's camera pose and whether the main viewport is overridden. */
    public record CameraControl(CameraPose pose, boolean overrideActive) {
        public static final CameraControl OFF = new CameraControl(null, false);
    }

    /** Immutable snapshot of client-side world time/weather override. */
    public record WorldEnv(boolean lockTime, long timeOfDay, int weather) {
    }

    /** Immutable negotiated stream quality profile across all active subscribers. */
    public record StreamProfile(int width, int height, int fps, int quality) {
        public static final StreamProfile DEFAULT = new StreamProfile(
                Protocol.VIDEO_WIDTH, Protocol.VIDEO_HEIGHT, Protocol.VIDEO_FPS, Protocol.VIDEO_DEFAULT_QUALITY_PCT);

        public float qualityFloat() {
            return quality / 100.0f;
        }

        public static StreamProfile max(StreamProfile a, StreamProfile b) {
            return new StreamProfile(
                    Math.max(a.width, b.width),
                    Math.max(a.height, b.height),
                    Math.max(a.fps, b.fps),
                    Math.max(a.quality, b.quality));
        }
    }

    /** Immutable snapshot of in-game bone outline & transform gizmo overlay state. */
    public record GizmoState(boolean visible, String selectedBone, String hoveredBone, int mode, String activeAxis,
            boolean showAllBones, Target target) {
        public GizmoState {
            target = target == null ? Target.SELECTED : target;
        }

        public GizmoState(boolean visible, String selectedBone, String hoveredBone, int mode, String activeAxis,
                boolean showAllBones) {
            this(visible, selectedBone, hoveredBone, mode, activeAxis, showAllBones, Target.SELECTED);
        }

        public static final GizmoState OFF = new GizmoState(false, "", "", 0, "", false, Target.SELECTED);
    }

    private volatile CameraControl cameraControl = CameraControl.OFF;
    /** Last known non-null virtual camera pose, kept while connected so the 3D camera marker stays visible in free move. */
    private volatile CameraPose lastCameraPose;
    private volatile StreamProfile streamProfile = StreamProfile.DEFAULT;
    private volatile GizmoState gizmoState = GizmoState.OFF;
    private volatile WorldEnv worldEnv;
    private volatile Boolean pendingShaderToggle;
    private volatile int replayCountdownSeconds = 3;
    private final ConcurrentLinkedQueue<C2SPacket.UpdateTexture> pendingTextures = new ConcurrentLinkedQueue<>();
    private final ConcurrentLinkedQueue<C2SPacket.StartExport> pendingExports = new ConcurrentLinkedQueue<>();
    private final ConcurrentLinkedQueue<C2SPacket.SpawnActor> pendingSpawns = new ConcurrentLinkedQueue<>();
    private final ConcurrentLinkedQueue<C2SPacket.DespawnActor> pendingDespawns = new ConcurrentLinkedQueue<>();
    private final ConcurrentHashMap<UUID, ActorTransform> pendingTransforms = new ConcurrentHashMap<>();
    private final AtomicInteger streamSubscribers = new AtomicInteger();

    /** A pose packet arrived from the dashboard. */
    public void recordReceived() {
        rxRate.increment();
    }

    /** Called once per second by the server scheduler. */
    public void rollRates() {
        rxRate.roll();
        applyRate.roll();
    }

    /**
     * Records that {@code seq} reached the screen. Only seqs newer than the last one count toward applyHz, so
     * several posed entities on screen (each holding an older seq) are not counted again every frame.
     * Called from the render thread only.
     */
    public boolean markApplied(long seq) {
        if (lastAppliedSeq >= 0 && !isNewer(seq, lastAppliedSeq)) {
            return false;
        }
        lastAppliedSeq = seq;
        applyRate.increment();
        return true;
    }

    /** A new dashboard session starts its seq at 1 again; the next applied seq is accepted whatever its value. */
    public void resetAppliedSeq() {
        lastAppliedSeq = -1;
    }

    /** uint32 serial-number comparison (RFC 1982), so the wrap from 2^32-1 to 1 still counts as newer. */
    static boolean isNewer(long seq, long than) {
        long diff = (seq - than) & 0xFFFF_FFFFL;
        return diff != 0 && diff < 0x8000_0000L;
    }

    public void setTarget(boolean found, String description) {
        this.targetFound = found;
        this.targetDesc = description;
    }

    /** World position and body yaw of the selected entity; null when it is not loaded. */
    public void setAnchor(S2CPacket.Anchor anchor) {
        this.anchor = anchor;
    }

    public S2CPacket.Anchor anchor() {
        return anchor;
    }

    /** Live world transforms of all loaded tracked studio actors (10Hz STATUS payload). */
    public void setActors(List<S2CPacket.ActorInfo> actors) {
        this.actors = actors == null ? List.of() : List.copyOf(actors);
    }

    public List<S2CPacket.ActorInfo> actors() {
        return actors;
    }

    /** Pose sampled by the dashboard; null = virtual camera off (the stream mirrors the main view). */
    public void setVirtualCamera(CameraPose pose) {
        setVirtualCamera(pose, false);
    }

    /** Pose sampled by the dashboard, plus whether the main in-game camera is overridden. */
    public void setVirtualCamera(CameraPose pose, boolean overrideActive) {
        if (pose != null) {
            this.lastCameraPose = pose;
        }
        this.cameraControl = pose == null ? CameraControl.OFF : new CameraControl(pose, overrideActive);
    }

    /** Releases main-camera override immediately (e.g. user pressed a key in Minecraft) while keeping lastCameraPose for the 3D marker. */
    public void releaseCameraOverride() {
        CameraControl cur = this.cameraControl;
        if (cur.pose() != null) {
            this.lastCameraPose = cur.pose();
        }
        this.cameraControl = CameraControl.OFF;
    }

    public CameraPose lastCameraPose() {
        CameraPose active = this.cameraControl.pose();
        return active != null ? active : this.lastCameraPose;
    }

    public void clearLastCameraPose() {
        this.lastCameraPose = null;
    }

    public CameraControl cameraControl() {
        return cameraControl;
    }

    public CameraPose virtualCamera() {
        return cameraControl.pose();
    }

    public boolean isCameraOverrideActive() {
        CameraControl c = cameraControl;
        return c.overrideActive() && c.pose() != null;
    }

    public void setWorldEnv(WorldEnv env) {
        this.worldEnv = env;
    }

    public WorldEnv worldEnv() {
        return worldEnv;
    }

    public void requestShaderToggle(boolean enabled) {
        this.pendingShaderToggle = enabled;
    }

    public int replayCountdownSeconds() {
        return replayCountdownSeconds;
    }

    public void setReplayCountdownSeconds(int seconds) {
        this.replayCountdownSeconds = Math.max(0, Math.min(15, seconds));
    }

    /** Returns and clears any pending shader toggle request (polled on the client thread). */
    public Boolean pollShaderToggle() {
        Boolean v = pendingShaderToggle;
        if (v != null) {
            pendingShaderToggle = null;
        }
        return v;
    }

    public void enqueueTextureUpdate(C2SPacket.UpdateTexture update) {
        pendingTextures.add(update);
    }

    public C2SPacket.UpdateTexture pollTextureUpdate() {
        return pendingTextures.poll();
    }

    public void enqueueExport(C2SPacket.StartExport export) {
        pendingExports.add(export);
    }

    public C2SPacket.StartExport pollExport() {
        return pendingExports.poll();
    }

    public void enqueueSpawnActor(C2SPacket.SpawnActor spawn) {
        pendingSpawns.add(spawn);
    }

    public C2SPacket.SpawnActor pollSpawnActor() {
        return pendingSpawns.poll();
    }

    public void enqueueDespawnActor(C2SPacket.DespawnActor despawn) {
        pendingDespawns.add(despawn);
    }

    public C2SPacket.DespawnActor pollDespawnActor() {
        return pendingDespawns.poll();
    }

    /** Latest-wins world transform update for an actor (written by Netty, drained by client tick). */
    public void putPendingTransform(UUID uuid, ActorTransform transform) {
        if (uuid != null && transform != null) {
            pendingTransforms.put(uuid, transform);
        }
    }

    /** Atomically drains all pending actor world transforms for the current tick. */
    public Map<UUID, ActorTransform> drainPendingTransforms() {
        if (pendingTransforms.isEmpty()) {
            return Map.of();
        }
        Map<UUID, ActorTransform> drained = new HashMap<>();
        for (UUID key : pendingTransforms.keySet()) {
            ActorTransform tf = pendingTransforms.remove(key);
            if (tf != null) {
                drained.put(key, tf);
            }
        }
        return drained;
    }

    /** Connections that asked for VIDEO_FRAME packets; the game captures nothing while this is 0. */
    public void addStreamSubscriber(int delta) {
        streamSubscribers.addAndGet(delta);
    }

    public int streamSubscribers() {
        return streamSubscribers.get();
    }

    public StreamProfile streamProfile() {
        return streamProfile;
    }

    public void setStreamProfile(StreamProfile profile) {
        this.streamProfile = profile != null ? profile : StreamProfile.DEFAULT;
    }

    public GizmoState gizmoState() {
        return gizmoState;
    }

    public void setGizmoState(GizmoState state) {
        this.gizmoState = state != null ? state : GizmoState.OFF;
    }

    public long lastAppliedSeq() {
        return lastAppliedSeq;
    }

    public int rxHz() {
        return rxRate.perSecond();
    }

    public int applyHz() {
        return applyRate.perSecond();
    }

    public boolean targetFound() {
        return targetFound;
    }

    public String targetDesc() {
        return targetDesc;
    }
}
