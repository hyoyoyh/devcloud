package com.mcstudio.bridge.protocol;

import java.io.IOException;
import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;

import org.msgpack.core.MessageBufferPacker;
import org.msgpack.core.MessagePack;
import org.msgpack.core.MessagePackException;
import org.msgpack.core.MessageUnpacker;
import org.msgpack.value.ValueType;

import com.mcstudio.bridge.pose.ActorTransform;
import com.mcstudio.bridge.pose.BoneTransform;
import com.mcstudio.bridge.pose.ModelIds;

/**
 * MessagePack (de)serialization for {@link C2SPacket} and {@link S2CPacket}.
 * <p>
 * Decoders are lenient on number encoding (any MessagePack int/float format is accepted for numeric fields)
 * and ignore trailing array elements, so newer clients can append fields without breaking older mods.
 */
public final class PacketCodec {
    /** Elements per bone entry in SET_BONES: name + rotation(3) + position(3) + scale(3). */
    private static final int BONE_FIELDS = 10;

    private PacketCodec() {
    }

    // ---------------------------------------------------------------- C2S

    public static C2SPacket decodeC2S(byte[] bytes) throws ProtocolException {
        try (MessageUnpacker u = MessagePack.newDefaultUnpacker(bytes)) {
            int size = u.unpackArrayHeader();
            if (size < 1) {
                throw malformed("empty packet array");
            }
            int type = u.unpackInt();
            return switch (type) {
                case Protocol.C2S_HELLO -> {
                    requireSize(size, 3, "HELLO");
                    yield new C2SPacket.Hello(u.unpackInt(), u.unpackString());
                }
                case Protocol.C2S_PING -> {
                    requireSize(size, 2, "PING");
                    yield new C2SPacket.Ping(readDouble(u));
                }
                case Protocol.C2S_SET_HEAD_ROT -> {
                    requireSize(size, 6, "SET_HEAD_ROT");
                    long seq = readSeq(u);
                    Target target = readTarget(u);
                    yield new C2SPacket.SetHeadRot(seq, target, readFloat(u), readFloat(u), readFloat(u));
                }
                case Protocol.C2S_SET_BONES -> {
                    requireSize(size, 4, "SET_BONES");
                    long seq = readSeq(u);
                    Target target = readTarget(u);
                    yield new C2SPacket.SetBones(seq, target, readBones(u));
                }
                case Protocol.C2S_SET_MODEL -> {
                    requireSize(size, 3, "SET_MODEL");
                    Target target = readTarget(u);
                    String modelId = u.unpackString();
                    if (!ModelIds.isValid(modelId)) {
                        throw malformed("invalid model id: " + modelId);
                    }
                    yield new C2SPacket.SetModel(target, modelId);
                }
                case Protocol.C2S_RESET_POSE -> {
                    requireSize(size, 2, "RESET_POSE");
                    yield new C2SPacket.ResetPose(readTarget(u));
                }
                case Protocol.C2S_UPLOAD_MODEL -> {
                    requireSize(size, 3, "UPLOAD_MODEL");
                    String modelId = u.unpackString();
                    if (!ModelIds.isValidBbmodelId(modelId)) {
                        throw malformed("invalid model id: " + modelId);
                    }
                    int length = u.unpackBinaryHeader();
                    if (length > Protocol.MAX_UPLOAD_BYTES) {
                        throw malformed("model too large: " + length + " bytes");
                    }
                    yield new C2SPacket.UploadModel(modelId, u.readPayload(length));
                }
                case Protocol.C2S_CAMERA_STREAM -> {
                    requireSize(size, 2, "CAMERA_STREAM");
                    boolean enabled = u.unpackBoolean();
                    int width = size >= 3 ? clampEven(u.unpackInt(), Protocol.VIDEO_MIN_WIDTH, Protocol.VIDEO_MAX_WIDTH)
                            : Protocol.VIDEO_WIDTH;
                    int height = size >= 4
                            ? clampEven(u.unpackInt(), Protocol.VIDEO_MIN_HEIGHT, Protocol.VIDEO_MAX_HEIGHT)
                            : Protocol.VIDEO_HEIGHT;
                    int fps = size >= 5 ? clampInt(u.unpackInt(), Protocol.VIDEO_MIN_FPS, Protocol.VIDEO_MAX_FPS)
                            : Protocol.VIDEO_FPS;
                    int quality = size >= 6
                            ? clampInt(u.unpackInt(), Protocol.VIDEO_MIN_QUALITY, Protocol.VIDEO_MAX_QUALITY)
                            : Protocol.VIDEO_DEFAULT_QUALITY_PCT;
                    yield new C2SPacket.CameraStream(enabled, width, height, fps, quality);
                }
                case Protocol.C2S_SET_VIRTUAL_CAMERA -> {
                    requireSize(size, 2, "SET_VIRTUAL_CAMERA");
                    if (!u.unpackBoolean()) {
                        yield new C2SPacket.SetVirtualCamera(null, false); // trailing pose fields, if any, are ignored
                    }
                    requireSize(size, 9, "SET_VIRTUAL_CAMERA");
                    CameraPose pose = readCameraPose(u);
                    boolean overrideActive = size >= 10 && u.unpackBoolean();
                    yield new C2SPacket.SetVirtualCamera(pose, overrideActive);
                }
                case Protocol.C2S_UPDATE_TEXTURE -> {
                    requireSize(size, 3, "UPDATE_TEXTURE");
                    String textureId = u.unpackString();
                    if (textureId.isEmpty() || textureId.length() > 128 || textureId.contains("..")) {
                        throw malformed("invalid texture id: " + textureId);
                    }
                    int length = u.unpackBinaryHeader();
                    if (length > Protocol.MAX_UPLOAD_BYTES) {
                        throw malformed("texture too large: " + length + " bytes");
                    }
                    yield new C2SPacket.UpdateTexture(textureId, u.readPayload(length));
                }
                case Protocol.C2S_SET_WORLD_ENV -> {
                    requireSize(size, 4, "SET_WORLD_ENV");
                    boolean lockTime = u.unpackBoolean();
                    long timeOfDay = u.unpackLong();
                    int weather = u.unpackInt();
                    if (weather < 0 || weather > 2) {
                        throw malformed("invalid weather mode: " + weather);
                    }
                    yield new C2SPacket.SetWorldEnv(lockTime, timeOfDay, weather);
                }
                case Protocol.C2S_TOGGLE_SHADER -> {
                    requireSize(size, 2, "TOGGLE_SHADER");
                    yield new C2SPacket.ToggleShader(u.unpackBoolean());
                }
                case Protocol.C2S_START_EXPORT -> {
                    requireSize(size, 8, "START_EXPORT");
                    int width = u.unpackInt();
                    int height = u.unpackInt();
                    int fps = u.unpackInt();
                    int startFrame = u.unpackInt();
                    int endFrame = u.unpackInt();
                    String outputName = u.unpackString();
                    String format = u.unpackString();
                    if (width < 64 || width > 7680 || height < 64 || height > 4320 || fps < 1 || fps > 240) {
                        throw malformed("invalid export resolution/fps");
                    }
                    yield new C2SPacket.StartExport(width, height, fps, startFrame, endFrame, outputName, format);
                }
                case Protocol.C2S_SPAWN_ACTOR -> {
                    requireSize(size, 2, "SPAWN_ACTOR");
                    String modelId = u.unpackString();
                    if (!ModelIds.isValid(modelId)) {
                        throw malformed("invalid model id: " + modelId);
                    }
                    boolean hasPos = size >= 3 && u.unpackBoolean();
                    double x = 0.0;
                    double y = 0.0;
                    double z = 0.0;
                    float yaw = 0.0f;
                    if (size >= 4) {
                        double rx = readCoordinate(u);
                        if (hasPos) {
                            x = rx;
                        }
                    }
                    if (size >= 5) {
                        double ry = readCoordinate(u);
                        if (hasPos) {
                            y = ry;
                        }
                    }
                    if (size >= 6) {
                        double rz = readCoordinate(u);
                        if (hasPos) {
                            z = rz;
                        }
                    }
                    if (size >= 7) {
                        float ryaw = readFloat(u);
                        if (hasPos) {
                            yaw = ryaw;
                        }
                    }
                    String clientActorId = size >= 8 ? u.unpackString() : "";
                    if (clientActorId.length() > 128) {
                        throw malformed("clientActorId too long: " + clientActorId.length());
                    }
                    boolean hasRay = false;
                    double rdx = 0.0, rdy = 0.0, rdz = 0.0;
                    if (size >= 11) {
                        rdx = readDouble(u);
                        rdy = readDouble(u);
                        rdz = readDouble(u);
                        hasRay = hasPos && (rdx * rdx + rdy * rdy + rdz * rdz > 1e-8);
                    }
                    yield new C2SPacket.SpawnActor(modelId, hasPos, x, y, z, yaw, clientActorId, hasRay, rdx, rdy, rdz);
                }
                case Protocol.C2S_SET_GIZMO_STATE -> {
                    requireSize(size, 2, "SET_GIZMO_STATE");
                    boolean visible = u.unpackBoolean();
                    String selectedBone = size >= 3 ? u.unpackString() : "";
                    String hoveredBone = size >= 4 ? u.unpackString() : "";
                    int mode = size >= 5 ? u.unpackInt() : 0;
                    String activeAxis = size >= 6 ? u.unpackString() : "";
                    boolean showAllBones = size >= 7 && u.unpackBoolean();
                    Target target = size >= 8 ? readTarget(u) : Target.SELECTED;
                    yield new C2SPacket.SetGizmoState(visible, selectedBone, hoveredBone, mode, activeAxis,
                            showAllBones, target);
                }
                case Protocol.C2S_SET_ACTOR_PROPS -> {
                    requireSize(size, 6, "SET_ACTOR_PROPS");
                    Target target = readTarget(u);
                    String textureId = u.unpackString();
                    if (textureId.length() > 128 || textureId.contains("..")) {
                        throw malformed("invalid texture id: " + textureId);
                    }
                    boolean visible = u.unpackBoolean();
                    long colorLong = u.unpackLong();
                    if (colorLong < Integer.MIN_VALUE || colorLong > 0xFFFF_FFFFL) {
                        throw malformed("colorArgb out of 32-bit range: " + colorLong);
                    }
                    int lighting = u.unpackInt();
                    if (lighting < -1 || lighting > 15) {
                        throw malformed("lighting out of range (-1..15): " + lighting);
                    }
                    String actionClip = size >= 7 ? u.unpackString() : "none";
                    if (actionClip.length() > 64) {
                        throw malformed("invalid action clip: " + actionClip);
                    }
                    yield new C2SPacket.SetActorProps(target, textureId, visible, (int) colorLong, lighting,
                            actionClip);
                }
                case Protocol.C2S_DESPAWN_ACTOR -> {
                    requireSize(size, 2, "DESPAWN_ACTOR");
                    yield new C2SPacket.DespawnActor(readTarget(u));
                }
                case Protocol.C2S_SET_ACTOR_TRANSFORM -> {
                    requireSize(size, 11, "SET_ACTOR_TRANSFORM");
                    Target target = readTarget(u);
                    double x = readCoordinate(u);
                    double y = readCoordinate(u);
                    double z = readCoordinate(u);
                    float yaw = readFloat(u);
                    float pitch = readFloat(u);
                    float bodyYaw = readFloat(u);
                    float scaleX = readScale(u);
                    float scaleY = readScale(u);
                    float scaleZ = readScale(u);
                    yield new C2SPacket.SetActorTransform(target, x, y, z, yaw, pitch, bodyYaw, scaleX, scaleY,
                            scaleZ);
                }
                case Protocol.C2S_SET_REPLAY_CONFIG -> {
                    requireSize(size, 2, "SET_REPLAY_CONFIG");
                    int sec = clampInt(u.unpackInt(), 0, 15);
                    yield new C2SPacket.SetReplayConfig(sec);
                }
                default -> throw new ProtocolException(Protocol.ERR_UNKNOWN_PACKET,
                        String.format("unknown C2S packet type 0x%02X", type));
            };
        } catch (IOException | MessagePackException e) {
            throw malformed("invalid MessagePack: " + e.getMessage());
        }
    }

    /** Used by tests and dev tools that act as a web client. */
    public static byte[] encodeC2S(C2SPacket packet) {
        try (MessageBufferPacker p = MessagePack.newDefaultBufferPacker()) {
            switch (packet) {
                case C2SPacket.Hello h -> {
                    p.packArrayHeader(3);
                    p.packInt(Protocol.C2S_HELLO);
                    p.packInt(h.protocolVersion());
                    p.packString(h.clientName());
                }
                case C2SPacket.Ping ping -> {
                    p.packArrayHeader(2);
                    p.packInt(Protocol.C2S_PING);
                    p.packDouble(ping.clientTime());
                }
                case C2SPacket.SetHeadRot r -> {
                    p.packArrayHeader(6);
                    p.packInt(Protocol.C2S_SET_HEAD_ROT);
                    p.packLong(r.seq());
                    packTarget(p, r.target());
                    p.packFloat(r.x());
                    p.packFloat(r.y());
                    p.packFloat(r.z());
                }
                case C2SPacket.SetBones b -> {
                    p.packArrayHeader(4);
                    p.packInt(Protocol.C2S_SET_BONES);
                    p.packLong(b.seq());
                    packTarget(p, b.target());
                    p.packArrayHeader(b.bones().size());
                    for (Map.Entry<String, BoneTransform> e : b.bones().entrySet()) {
                        BoneTransform t = e.getValue();
                        p.packArrayHeader(BONE_FIELDS);
                        p.packString(e.getKey());
                        for (float f : new float[] {t.rx(), t.ry(), t.rz(), t.px(), t.py(), t.pz(), t.sx(), t.sy(), t.sz()}) {
                            p.packFloat(f);
                        }
                    }
                }
                case C2SPacket.SetModel m -> {
                    p.packArrayHeader(3);
                    p.packInt(Protocol.C2S_SET_MODEL);
                    packTarget(p, m.target());
                    p.packString(m.modelId());
                }
                case C2SPacket.ResetPose r -> {
                    p.packArrayHeader(2);
                    p.packInt(Protocol.C2S_RESET_POSE);
                    packTarget(p, r.target());
                }
                case C2SPacket.UploadModel m -> {
                    p.packArrayHeader(3);
                    p.packInt(Protocol.C2S_UPLOAD_MODEL);
                    p.packString(m.modelId());
                    p.packBinaryHeader(m.data().length);
                    p.writePayload(m.data());
                }
                case C2SPacket.CameraStream c -> {
                    boolean isDefault = c.width() == Protocol.VIDEO_WIDTH && c.height() == Protocol.VIDEO_HEIGHT
                            && c.fps() == Protocol.VIDEO_FPS && c.quality() == Protocol.VIDEO_DEFAULT_QUALITY_PCT;
                    if (isDefault) {
                        p.packArrayHeader(2);
                        p.packInt(Protocol.C2S_CAMERA_STREAM);
                        p.packBoolean(c.enabled());
                    } else {
                        p.packArrayHeader(6);
                        p.packInt(Protocol.C2S_CAMERA_STREAM);
                        p.packBoolean(c.enabled());
                        p.packInt(c.width());
                        p.packInt(c.height());
                        p.packInt(c.fps());
                        p.packInt(c.quality());
                    }
                }
                case C2SPacket.SetVirtualCamera c -> {
                    if (c.pose() == null) {
                        p.packArrayHeader(2);
                        p.packInt(Protocol.C2S_SET_VIRTUAL_CAMERA);
                        p.packBoolean(false);
                    } else if (c.overrideActive()) {
                        p.packArrayHeader(10);
                        p.packInt(Protocol.C2S_SET_VIRTUAL_CAMERA);
                        p.packBoolean(true);
                        packCameraPose(p, c.pose());
                        p.packBoolean(true);
                    } else {
                        p.packArrayHeader(9);
                        p.packInt(Protocol.C2S_SET_VIRTUAL_CAMERA);
                        p.packBoolean(true);
                        packCameraPose(p, c.pose());
                    }
                }
                case C2SPacket.UpdateTexture t -> {
                    p.packArrayHeader(3);
                    p.packInt(Protocol.C2S_UPDATE_TEXTURE);
                    p.packString(t.textureId());
                    p.packBinaryHeader(t.pngData().length);
                    p.writePayload(t.pngData());
                }
                case C2SPacket.SetWorldEnv env -> {
                    p.packArrayHeader(4);
                    p.packInt(Protocol.C2S_SET_WORLD_ENV);
                    p.packBoolean(env.lockTime());
                    p.packLong(env.timeOfDay());
                    p.packInt(env.weather());
                }
                case C2SPacket.ToggleShader sh -> {
                    p.packArrayHeader(2);
                    p.packInt(Protocol.C2S_TOGGLE_SHADER);
                    p.packBoolean(sh.enabled());
                }
                case C2SPacket.StartExport ex -> {
                    p.packArrayHeader(8);
                    p.packInt(Protocol.C2S_START_EXPORT);
                    p.packInt(ex.width());
                    p.packInt(ex.height());
                    p.packInt(ex.fps());
                    p.packInt(ex.startFrame());
                    p.packInt(ex.endFrame());
                    p.packString(ex.outputName());
                    p.packString(ex.format());
                }
                case C2SPacket.SpawnActor sp -> {
                    boolean hasClientId = sp.clientActorId() != null && !sp.clientActorId().isEmpty();
                    if (sp.hasRay()) {
                        p.packArrayHeader(11);
                        p.packInt(Protocol.C2S_SPAWN_ACTOR);
                        p.packString(sp.modelId());
                        p.packBoolean(true);
                        p.packDouble(sp.x());
                        p.packDouble(sp.y());
                        p.packDouble(sp.z());
                        p.packFloat(sp.yaw());
                        p.packString(sp.clientActorId());
                        p.packDouble(sp.rayDirX());
                        p.packDouble(sp.rayDirY());
                        p.packDouble(sp.rayDirZ());
                    } else if (hasClientId) {
                        p.packArrayHeader(8);
                        p.packInt(Protocol.C2S_SPAWN_ACTOR);
                        p.packString(sp.modelId());
                        p.packBoolean(sp.hasPosition());
                        p.packDouble(sp.x());
                        p.packDouble(sp.y());
                        p.packDouble(sp.z());
                        p.packFloat(sp.yaw());
                        p.packString(sp.clientActorId());
                    } else if (sp.hasPosition()) {
                        p.packArrayHeader(7);
                        p.packInt(Protocol.C2S_SPAWN_ACTOR);
                        p.packString(sp.modelId());
                        p.packBoolean(true);
                        p.packDouble(sp.x());
                        p.packDouble(sp.y());
                        p.packDouble(sp.z());
                        p.packFloat(sp.yaw());
                    } else {
                        p.packArrayHeader(3);
                        p.packInt(Protocol.C2S_SPAWN_ACTOR);
                        p.packString(sp.modelId());
                        p.packBoolean(false);
                    }
                }
                case C2SPacket.SetGizmoState gz -> {
                    boolean customTarget = !Target.SELECTED.equals(gz.target());
                    p.packArrayHeader(customTarget ? 8 : 7);
                    p.packInt(Protocol.C2S_SET_GIZMO_STATE);
                    p.packBoolean(gz.visible());
                    p.packString(gz.selectedBone() != null ? gz.selectedBone() : "");
                    p.packString(gz.hoveredBone() != null ? gz.hoveredBone() : "");
                    p.packInt(gz.mode());
                    p.packString(gz.activeAxis() != null ? gz.activeAxis() : "");
                    p.packBoolean(gz.showAllBones());
                    if (customTarget) {
                        packTarget(p, gz.target());
                    }
                }
                case C2SPacket.SetActorProps ap -> {
                    p.packArrayHeader(7);
                    p.packInt(Protocol.C2S_SET_ACTOR_PROPS);
                    packTarget(p, ap.target());
                    p.packString(ap.textureId() != null ? ap.textureId() : "");
                    p.packBoolean(ap.visible());
                    p.packLong(Integer.toUnsignedLong(ap.colorArgb()));
                    p.packInt(ap.lighting());
                    p.packString(ap.actionClip() != null ? ap.actionClip() : "none");
                }
                case C2SPacket.DespawnActor da -> {
                    p.packArrayHeader(2);
                    p.packInt(Protocol.C2S_DESPAWN_ACTOR);
                    packTarget(p, da.target());
                }
                case C2SPacket.SetActorTransform tf -> {
                    p.packArrayHeader(11);
                    p.packInt(Protocol.C2S_SET_ACTOR_TRANSFORM);
                    packTarget(p, tf.target());
                    p.packDouble(tf.x());
                    p.packDouble(tf.y());
                    p.packDouble(tf.z());
                    p.packFloat(tf.yaw());
                    p.packFloat(tf.pitch());
                    p.packFloat(tf.bodyYaw());
                    p.packFloat(tf.scaleX());
                    p.packFloat(tf.scaleY());
                    p.packFloat(tf.scaleZ());
                }
                case C2SPacket.SetReplayConfig rc -> {
                    p.packArrayHeader(2);
                    p.packInt(Protocol.C2S_SET_REPLAY_CONFIG);
                    p.packInt(clampInt(rc.countdownSeconds(), 0, 15));
                }
            }
            return p.toByteArray();
        } catch (IOException e) {
            throw new IllegalStateException(e);
        }
    }

    // ---------------------------------------------------------------- S2C

    public static byte[] encodeS2C(S2CPacket packet) {
        try (MessageBufferPacker p = MessagePack.newDefaultBufferPacker()) {
            switch (packet) {
                case S2CPacket.Welcome w -> {
                    p.packArrayHeader(4);
                    p.packInt(Protocol.S2C_WELCOME);
                    p.packInt(w.protocolVersion());
                    p.packString(w.modVersion());
                    p.packString(w.side());
                }
                case S2CPacket.Pong pong -> {
                    p.packArrayHeader(2);
                    p.packInt(Protocol.S2C_PONG);
                    p.packDouble(pong.clientTime());
                }
                case S2CPacket.Status s -> {
                    boolean hasActors = s.actors() != null && !s.actors().isEmpty();
                    p.packArrayHeader(hasActors ? 8 : 7);
                    p.packInt(Protocol.S2C_STATUS);
                    p.packLong(s.lastAppliedSeq());
                    p.packInt(s.rxHz());
                    p.packInt(s.applyHz());
                    p.packBoolean(s.targetFound());
                    p.packString(s.targetDesc());
                    S2CPacket.Anchor a = s.anchor();
                    if (a == null) {
                        p.packNil();
                    } else {
                        p.packArrayHeader(4);
                        p.packDouble(a.x());
                        p.packDouble(a.y());
                        p.packDouble(a.z());
                        p.packFloat(a.bodyYaw());
                    }
                    if (hasActors) {
                        p.packArrayHeader(s.actors().size());
                        for (S2CPacket.ActorInfo info : s.actors()) {
                            p.packArrayHeader(9);
                            p.packString(info.uuid());
                            p.packInt(info.actorId());
                            p.packDouble(info.x());
                            p.packDouble(info.y());
                            p.packDouble(info.z());
                            p.packFloat(info.yaw());
                            p.packFloat(info.pitch());
                            p.packFloat(info.bodyYaw());
                            p.packString(info.name());
                        }
                    }
                }
                case S2CPacket.ModelStatus m -> {
                    p.packArrayHeader(4);
                    p.packInt(Protocol.S2C_MODEL_STATUS);
                    p.packString(m.modelId());
                    p.packBoolean(m.ok());
                    p.packString(m.message());
                }
                case S2CPacket.VideoFrame v -> {
                    p.packArrayHeader(6);
                    p.packInt(Protocol.S2C_VIDEO_FRAME);
                    p.packLong(v.frameId());
                    p.packInt(v.width());
                    p.packInt(v.height());
                    p.packInt(v.mode());
                    p.packBinaryHeader(v.jpeg().length);
                    p.writePayload(v.jpeg());
                }
                case S2CPacket.CameraSnapshot c -> {
                    p.packArrayHeader(8);
                    p.packInt(Protocol.S2C_CAMERA_SNAPSHOT);
                    packCameraPose(p, c.pose());
                }
                case S2CPacket.ActorSpawned sp -> {
                    p.packArrayHeader(9);
                    p.packInt(Protocol.S2C_ACTOR_SPAWNED);
                    p.packString(sp.clientActorId());
                    p.packString(sp.uuid());
                    p.packInt(sp.actorId());
                    p.packDouble(sp.x());
                    p.packDouble(sp.y());
                    p.packDouble(sp.z());
                    p.packFloat(sp.bodyYaw());
                    p.packString(sp.name());
                }
                case S2CPacket.ReplayFrame rf -> {
                    p.packArrayHeader(rf.bones().isEmpty() ? 17 : 18);
                    p.packInt(Protocol.S2C_REPLAY_FRAME);
                    p.packInt(rf.tickIndex());
                    packCameraPose(p, rf.camera());
                    p.packDouble(rf.playerX());
                    p.packDouble(rf.playerY());
                    p.packDouble(rf.playerZ());
                    p.packFloat(rf.playerYaw());
                    p.packFloat(rf.playerPitch());
                    p.packFloat(rf.playerBodyYaw());
                    p.packBoolean(rf.sneaking());
                    p.packBoolean(rf.sprinting());
                    if (!rf.bones().isEmpty()) {
                        // [[name, rx, ry, rz, px, py, pz], ...]
                        p.packArrayHeader(rf.bones().size());
                        for (Map.Entry<String, BoneTransform> e : rf.bones().entrySet()) {
                            BoneTransform b = e.getValue();
                            p.packArrayHeader(7);
                            p.packString(e.getKey());
                            p.packFloat(b.rx());
                            p.packFloat(b.ry());
                            p.packFloat(b.rz());
                            p.packFloat(b.px());
                            p.packFloat(b.py());
                            p.packFloat(b.pz());
                        }
                    }
                }
                case S2CPacket.CameraReleased ignored -> {
                    p.packArrayHeader(1);
                    p.packInt(Protocol.S2C_CAMERA_RELEASED);
                }
                case S2CPacket.Error err -> {
                    p.packArrayHeader(3);
                    p.packInt(Protocol.S2C_ERROR);
                    p.packInt(err.code());
                    p.packString(err.message());
                }
            }
            return p.toByteArray();
        } catch (IOException e) {
            throw new IllegalStateException(e);
        }
    }

    /** Used by tests and dev tools that act as a web client. */
    public static S2CPacket decodeS2C(byte[] bytes) throws ProtocolException {
        try (MessageUnpacker u = MessagePack.newDefaultUnpacker(bytes)) {
            int size = u.unpackArrayHeader();
            if (size < 1) {
                throw malformed("empty packet array");
            }
            int type = u.unpackInt();
            return switch (type) {
                case Protocol.S2C_WELCOME -> {
                    requireSize(size, 4, "WELCOME");
                    yield new S2CPacket.Welcome(u.unpackInt(), u.unpackString(), u.unpackString());
                }
                case Protocol.S2C_PONG -> {
                    requireSize(size, 2, "PONG");
                    yield new S2CPacket.Pong(readDouble(u));
                }
                case Protocol.S2C_STATUS -> {
                    requireSize(size, 5, "STATUS");
                    long lastSeq = u.unpackLong();
                    int rx = u.unpackInt();
                    int apply = u.unpackInt();
                    boolean found = u.unpackBoolean();
                    String desc = size >= 6 ? u.unpackString() : "";
                    S2CPacket.Anchor anchor = null;
                    if (size >= 7 && !u.tryUnpackNil()) {
                        u.unpackArrayHeader();
                        anchor = new S2CPacket.Anchor(readDouble(u), readDouble(u), readDouble(u), readFloat(u));
                    }
                    List<S2CPacket.ActorInfo> actors = List.of();
                    if (size >= 8 && !u.tryUnpackNil()) {
                        int count = u.unpackArrayHeader();
                        List<S2CPacket.ActorInfo> list = new ArrayList<>(count);
                        for (int i = 0; i < count; i++) {
                            int fields = u.unpackArrayHeader();
                            if (fields < 9) {
                                throw malformed("STATUS actor entry expects 9 elements, got " + fields);
                            }
                            String uuid = u.unpackString();
                            int actorId = u.unpackInt();
                            double x = readDouble(u);
                            double y = readDouble(u);
                            double z = readDouble(u);
                            float yaw = readFloat(u);
                            float pitch = readFloat(u);
                            float bodyYaw = readFloat(u);
                            String name = u.unpackString();
                            for (int extra = 9; extra < fields; extra++) {
                                u.skipValue();
                            }
                            list.add(new S2CPacket.ActorInfo(uuid, actorId, x, y, z, yaw, pitch, bodyYaw, name));
                        }
                        actors = list;
                    }
                    yield new S2CPacket.Status(lastSeq, rx, apply, found, desc, anchor, actors);
                }
                case Protocol.S2C_MODEL_STATUS -> {
                    requireSize(size, 4, "MODEL_STATUS");
                    yield new S2CPacket.ModelStatus(u.unpackString(), u.unpackBoolean(), u.unpackString());
                }
                case Protocol.S2C_VIDEO_FRAME -> {
                    requireSize(size, 6, "VIDEO_FRAME");
                    long frameId = u.unpackLong();
                    int width = u.unpackInt();
                    int height = u.unpackInt();
                    int mode = u.unpackInt();
                    yield new S2CPacket.VideoFrame(frameId, width, height, mode, u.readPayload(u.unpackBinaryHeader()));
                }
                case Protocol.S2C_CAMERA_SNAPSHOT -> {
                    requireSize(size, 8, "CAMERA_SNAPSHOT");
                    yield new S2CPacket.CameraSnapshot(readCameraPose(u));
                }
                case Protocol.S2C_ACTOR_SPAWNED -> {
                    requireSize(size, 9, "ACTOR_SPAWNED");
                    yield new S2CPacket.ActorSpawned(
                            u.unpackString(),
                            u.unpackString(),
                            u.unpackInt(),
                            readDouble(u),
                            readDouble(u),
                            readDouble(u),
                            readFloat(u),
                            u.unpackString());
                }
                case Protocol.S2C_REPLAY_FRAME -> {
                    requireSize(size, 17, "REPLAY_FRAME");
                    int tickIndex = u.unpackInt();
                    CameraPose cam = readCameraPose(u);
                    double px = readDouble(u);
                    double py = readDouble(u);
                    double pz = readDouble(u);
                    float pyaw = readFloat(u);
                    float ppitch = readFloat(u);
                    float pbody = readFloat(u);
                    boolean sneaking = u.unpackBoolean();
                    boolean sprinting = u.unpackBoolean();
                    Map<String, BoneTransform> bones = new LinkedHashMap<>();
                    if (size >= 18 && !u.tryUnpackNil()) {
                        int n = u.unpackArrayHeader();
                        for (int i = 0; i < n; i++) {
                            requireSize(u.unpackArrayHeader(), 7, "REPLAY_FRAME bone");
                            String name = u.unpackString();
                            bones.put(name, new BoneTransform(readFloat(u), readFloat(u), readFloat(u),
                                    readFloat(u), readFloat(u), readFloat(u), 1, 1, 1));
                        }
                    }
                    yield new S2CPacket.ReplayFrame(tickIndex, cam, px, py, pz, pyaw, ppitch, pbody, sneaking,
                            sprinting, bones);
                }
                case Protocol.S2C_CAMERA_RELEASED -> new S2CPacket.CameraReleased();
                case Protocol.S2C_ERROR -> {
                    requireSize(size, 3, "ERROR");
                    yield new S2CPacket.Error(u.unpackInt(), u.unpackString());
                }
                default -> throw new ProtocolException(Protocol.ERR_UNKNOWN_PACKET,
                        String.format("unknown S2C packet type 0x%02X", type));
            };
        } catch (IOException | MessagePackException e) {
            throw malformed("invalid MessagePack: " + e.getMessage());
        }
    }

    // ---------------------------------------------------------------- helpers

    private static Map<String, BoneTransform> readBones(MessageUnpacker u) throws IOException, ProtocolException {
        int count = u.unpackArrayHeader();
        if (count > Protocol.MAX_BONES_PER_PACKET) {
            throw malformed("too many bones: " + count);
        }
        Map<String, BoneTransform> bones = new LinkedHashMap<>(count);
        for (int i = 0; i < count; i++) {
            int fields = u.unpackArrayHeader();
            if (fields < BONE_FIELDS) {
                throw malformed("bone entry expects " + BONE_FIELDS + " elements, got " + fields);
            }
            String name = u.unpackString();
            if (!ModelIds.isValidBoneName(name)) {
                throw malformed("invalid bone name: " + name);
            }
            BoneTransform t = new BoneTransform(
                    readFloat(u), readFloat(u), readFloat(u),
                    readFloat(u), readFloat(u), readFloat(u),
                    readFloat(u), readFloat(u), readFloat(u));
            for (int extra = BONE_FIELDS; extra < fields; extra++) {
                u.skipValue();
            }
            bones.put(name, t);
        }
        return bones;
    }

    /** {@code x, y, z} as float64 (world coordinates need the precision), then yaw, pitch, roll, fov as float32. */
    private static void packCameraPose(MessageBufferPacker p, CameraPose c) throws IOException {
        p.packDouble(c.x());
        p.packDouble(c.y());
        p.packDouble(c.z());
        p.packFloat(c.yaw());
        p.packFloat(c.pitch());
        p.packFloat(c.roll());
        p.packFloat(c.fov());
    }

    private static CameraPose readCameraPose(MessageUnpacker u) throws IOException, ProtocolException {
        double x = readCoordinate(u);
        double y = readCoordinate(u);
        double z = readCoordinate(u);
        float yaw = readFloat(u);
        float pitch = readFloat(u);
        float roll = readFloat(u);
        float fov = readFloat(u);
        if (fov < CameraPose.MIN_FOV || fov > CameraPose.MAX_FOV) {
            throw malformed("fov out of range: " + fov);
        }
        return new CameraPose(x, y, z, yaw, pitch, roll, fov);
    }

    /** World coordinate in blocks; the world border is at 3e7, anything far beyond is a client bug. */
    private static double readCoordinate(MessageUnpacker u) throws IOException, ProtocolException {
        double v = readDouble(u);
        if (!Double.isFinite(v) || Math.abs(v) > 1e8) {
            throw malformed("coordinate out of range: " + v);
        }
        return v;
    }

    private static long readSeq(MessageUnpacker u) throws IOException, ProtocolException {
        long seq = u.unpackLong();
        if (seq < 0 || seq > 0xFFFF_FFFFL) {
            throw malformed("seq out of uint32 range: " + seq);
        }
        return seq;
    }

    private static float readScale(MessageUnpacker u) throws IOException, ProtocolException {
        float v = readFloat(u);
        if (v < ActorTransform.MIN_SCALE || v > ActorTransform.MAX_SCALE) {
            throw malformed("scale out of range (" + ActorTransform.MIN_SCALE + ".." + ActorTransform.MAX_SCALE + "): " + v);
        }
        return v;
    }

    private static void packTarget(MessageBufferPacker p, Target target) throws IOException {
        switch (target) {
            case Target.Special s -> p.packInt(s.id());
            case Target.Slot slot -> p.packInt(slot.id());
            case Target.EntityUuid u -> p.packString(u.uuid().toString());
        }
    }

    private static Target readTarget(MessageUnpacker u) throws IOException, ProtocolException {
        ValueType type = u.getNextFormat().getValueType();
        return switch (type) {
            case INTEGER -> {
                long raw = u.unpackLong();
                if (raw < 0 || raw > Integer.MAX_VALUE) {
                    throw malformed("target id out of range: " + raw);
                }
                Target target = Target.byId((int) raw);
                if (target == null) {
                    throw malformed("unknown target: " + raw);
                }
                yield target;
            }
            case STRING -> {
                String raw = u.unpackString();
                Target target = Target.parseUuid(raw);
                if (target == null) {
                    throw malformed("invalid UUID target: " + raw);
                }
                yield target;
            }
            default -> throw malformed("expected integer or UUID string target, got " + type);
        };
    }

    private static double readDouble(MessageUnpacker u) throws IOException, ProtocolException {
        ValueType type = u.getNextFormat().getValueType();
        return switch (type) {
            case FLOAT -> u.unpackDouble();
            case INTEGER -> u.unpackLong();
            default -> throw malformed("expected number, got " + type);
        };
    }

    private static float readFloat(MessageUnpacker u) throws IOException, ProtocolException {
        double v = readDouble(u);
        if (!Double.isFinite(v)) {
            throw malformed("value is not finite: " + v);
        }
        return (float) v;
    }

    private static void requireSize(int size, int expected, String name) throws ProtocolException {
        if (size < expected) {
            throw malformed(name + " expects " + expected + " elements, got " + size);
        }
    }

    private static int clampInt(int v, int min, int max) {
        return Math.max(min, Math.min(max, v));
    }

    private static int clampEven(int v, int min, int max) {
        int clamped = clampInt(v, min, max);
        return (clamped & ~1) < min ? min : (clamped & ~1);
    }

    private static ProtocolException malformed(String message) {
        return new ProtocolException(Protocol.ERR_MALFORMED, message);
    }
}
