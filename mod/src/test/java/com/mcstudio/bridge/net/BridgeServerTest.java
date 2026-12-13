package com.mcstudio.bridge.net;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertFalse;
import static org.junit.jupiter.api.Assertions.assertInstanceOf;
import static org.junit.jupiter.api.Assertions.assertThrows;
import static org.junit.jupiter.api.Assertions.assertTrue;

import java.io.ByteArrayOutputStream;
import java.net.URI;
import java.net.http.HttpClient;
import java.net.http.WebSocket;
import java.nio.ByteBuffer;
import java.util.List;
import java.util.Map;
import java.util.UUID;
import java.util.concurrent.BlockingQueue;
import java.util.concurrent.CopyOnWriteArrayList;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.CompletableFuture;
import java.util.concurrent.CompletionStage;
import java.util.concurrent.ExecutionException;
import java.util.concurrent.LinkedBlockingQueue;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.atomic.AtomicInteger;

import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;

import com.mcstudio.bridge.pose.BoneTransform;
import com.mcstudio.bridge.protocol.CameraPose;
import com.mcstudio.bridge.protocol.C2SPacket;
import com.mcstudio.bridge.protocol.PacketCodec;
import com.mcstudio.bridge.protocol.Protocol;
import com.mcstudio.bridge.protocol.S2CPacket;
import com.mcstudio.bridge.protocol.Target;
import com.mcstudio.bridge.state.BridgeState;

class BridgeServerTest {
    private BridgeState state;
    private final List<C2SPacket> received = new CopyOnWriteArrayList<>();
    private BridgeServer server;
    private int port;

    @BeforeEach
    void startServer() throws Exception {
        state = new BridgeState();
        server = new BridgeServer("127.0.0.1", 0, state, received::add, "test-version", "test");
        port = server.start().get(5, TimeUnit.SECONDS);
    }

    @AfterEach
    void stopServer() {
        server.stop();
    }

    @Test
    void handshakePingAndRotation() throws Exception {
        TestClient client = TestClient.connect(port, null);

        client.send(new C2SPacket.Hello(Protocol.VERSION, "junit"));
        assertEquals(new S2CPacket.Welcome(Protocol.VERSION, "test-version", "test"), client.next(S2CPacket.Welcome.class));

        client.send(new C2SPacket.Ping(123.5));
        assertEquals(new S2CPacket.Pong(123.5), client.next(S2CPacket.Pong.class));

        C2SPacket.SetBones bones = new C2SPacket.SetBones(7, Target.SELECTED,
                Map.of("head", BoneTransform.rotation(10f, 20f, 30f)));
        C2SPacket.SetModel model = new C2SPacket.SetModel(Target.PLAYER, "bbmodel:dragon");
        client.send(bones);
        client.send(model);
        awaitReceived(2);
        assertEquals(List.of(bones, model), received);

        // STATUS is broadcast at 10 Hz and reflects what the game side reports.
        state.markApplied(7);
        state.setTarget(true, "Studio Actor");
        S2CPacket.Status status;
        do {
            status = client.next(S2CPacket.Status.class);
        } while (status.lastAppliedSeq() != 7);
        assertTrue(status.targetFound());
        assertEquals("Studio Actor", status.targetDesc());
        client.close();
    }

    @Test
    void largeUploadIsAnsweredButLargePosePacketsAreRejected() throws Exception {
        server.stop();
        List<String> uploaded = new CopyOnWriteArrayList<>();
        server = new BridgeServer("127.0.0.1", 0, state, new PoseSink() {
            @Override
            public void accept(C2SPacket packet) {
                received.add(packet);
            }

            @Override
            public S2CPacket.ModelStatus uploadModel(C2SPacket.UploadModel upload) {
                uploaded.add(upload.modelId() + ":" + upload.data().length);
                return new S2CPacket.ModelStatus(upload.modelId(), true, "");
            }
        }, "test-version", "test");
        port = server.start().get(5, TimeUnit.SECONDS);

        TestClient client = TestClient.connect(port, null);
        client.send(new C2SPacket.UploadModel("big", new byte[3 * 1024 * 1024]));
        assertEquals(new S2CPacket.ModelStatus("big", true, ""), client.next(S2CPacket.ModelStatus.class));
        assertEquals(List.of("big:3145728"), uploaded);

        // A pose packet that is valid MessagePack but larger than 64 KiB (extra bone fields) must be refused.
        byte[] padded = new byte[Protocol.MAX_POSE_FRAME_BYTES + 100];
        byte[] head = PacketCodec.encodeC2S(new C2SPacket.Ping(1));
        System.arraycopy(head, 0, padded, 0, head.length);
        client.sendRaw(padded);
        assertEquals(Protocol.ERR_MALFORMED, client.next(S2CPacket.Error.class).code());
        client.close();
    }

    @Test
    void failingSinkAnswersWithAnErrorAndKeepsTheConnection() throws Exception {
        server.stop();
        AtomicInteger hellos = new AtomicInteger();
        server = new BridgeServer("127.0.0.1", 0, state, new PoseSink() {
            @Override
            public void accept(C2SPacket packet) {
                received.add(packet);
            }

            @Override
            public S2CPacket.ModelStatus uploadModel(C2SPacket.UploadModel upload) {
                throw new IndexOutOfBoundsException("Index 2 out of bounds for length 2");
            }

            @Override
            public void onDashboardHello() {
                hellos.incrementAndGet();
            }
        }, "test-version", "test");
        port = server.start().get(5, TimeUnit.SECONDS);
        state.markApplied(5000);

        TestClient client = TestClient.connect(port, null);
        client.send(new C2SPacket.Hello(Protocol.VERSION, "junit"));
        client.next(S2CPacket.Welcome.class);
        assertEquals(1, hellos.get());
        assertEquals(-1, state.lastAppliedSeq());

        client.send(new C2SPacket.UploadModel("broken", "{}".getBytes()));
        assertEquals(Protocol.ERR_MALFORMED, client.next(S2CPacket.Error.class).code());
        // still open: the next packet is handled normally
        client.send(new C2SPacket.Ping(7));
        assertEquals(new S2CPacket.Pong(7), client.next(S2CPacket.Pong.class));
        assertFalse(client.closed.isDone());
        client.close();
    }

    /** Sink whose uploads block until {@code release} opens; records uploads and model changes in order. */
    private PoseSink blockingUploadSink(CountDownLatch release, List<String> log) {
        return new PoseSink() {
            @Override
            public void accept(C2SPacket packet) {
                if (packet instanceof C2SPacket.SetModel m) {
                    log.add("set:" + m.modelId());
                }
                received.add(packet);
            }

            @Override
            public S2CPacket.ModelStatus uploadModel(C2SPacket.UploadModel upload) {
                try {
                    release.await(10, TimeUnit.SECONDS);
                } catch (InterruptedException e) {
                    Thread.currentThread().interrupt();
                }
                log.add("upload:" + upload.modelId() + "@" + Thread.currentThread().getName());
                return new S2CPacket.ModelStatus(upload.modelId(), true, "");
            }
        };
    }

    @Test
    void uploadIsParsedOffTheIoThreadAndSetModelWaitsForIt() throws Exception {
        server.stop();
        CountDownLatch release = new CountDownLatch(1);
        List<String> log = new CopyOnWriteArrayList<>();
        server = new BridgeServer("127.0.0.1", 0, state, blockingUploadSink(release, log), "test-version", "test");
        port = server.start().get(5, TimeUnit.SECONDS);

        TestClient client = TestClient.connect(port, null);
        client.send(new C2SPacket.UploadModel("dragon", "{}".getBytes()));
        client.send(new C2SPacket.SetModel(Target.SELECTED, "bbmodel:dragon"));
        C2SPacket.SetBones bones = new C2SPacket.SetBones(1, Target.SELECTED, Map.of("head", BoneTransform.rotation(5, 0, 0)));
        client.send(bones);
        // While the upload is still being parsed, the connection keeps answering and streaming poses...
        client.send(new C2SPacket.Ping(42));
        assertEquals(new S2CPacket.Pong(42), client.next(S2CPacket.Pong.class));
        awaitReceived(1);
        assertEquals(List.of(bones), received);
        // ...but the model switch waits behind the upload, so it never points at a model that is not registered yet.
        assertTrue(log.isEmpty());

        release.countDown();
        assertEquals(new S2CPacket.ModelStatus("dragon", true, ""), client.next(S2CPacket.ModelStatus.class));
        awaitReceived(2);
        assertEquals(List.of("upload:dragon@", "set:bbmodel:dragon"),
                log.stream().map(e -> e.replaceAll("@.*", "@")).toList());
        assertTrue(log.get(0).contains("mcsb-model-parser"), log.get(0));

        // With nothing queued, SET_MODEL applies right away again.
        client.send(new C2SPacket.SetModel(Target.PLAYER, "player"));
        awaitReceived(3);
        assertEquals("set:player", log.get(2));
        client.close();
    }

    @Test
    void tooManyPendingUploadsAreRefused() throws Exception {
        server.stop();
        CountDownLatch release = new CountDownLatch(1);
        server = new BridgeServer("127.0.0.1", 0, state, blockingUploadSink(release, new CopyOnWriteArrayList<>()),
                "test-version", "test");
        port = server.start().get(5, TimeUnit.SECONDS);

        TestClient client = TestClient.connect(port, null);
        for (int i = 0; i <= BridgeServer.MAX_PENDING_UPLOADS; i++) {
            client.send(new C2SPacket.UploadModel("m" + i, "{}".getBytes()));
        }
        S2CPacket.ModelStatus refused = client.next(S2CPacket.ModelStatus.class);
        assertEquals("m" + BridgeServer.MAX_PENDING_UPLOADS, refused.modelId());
        assertFalse(refused.ok());

        release.countDown();
        for (int i = 0; i < BridgeServer.MAX_PENDING_UPLOADS; i++) {
            assertEquals(new S2CPacket.ModelStatus("m" + i, true, ""), client.next(S2CPacket.ModelStatus.class));
        }
        client.close();
    }

    @Test
    void videoGoesOnlyToSubscribersAndCameraPoseReachesState() throws Exception {
        TestClient watcher = TestClient.connect(port, null);
        TestClient other = TestClient.connect(port, null);
        watcher.send(new C2SPacket.Hello(Protocol.VERSION, "watcher"));
        other.send(new C2SPacket.Hello(Protocol.VERSION, "other"));
        watcher.next(S2CPacket.Welcome.class);
        other.next(S2CPacket.Welcome.class);

        watcher.send(new C2SPacket.CameraStream(true));
        watcher.send(new C2SPacket.CameraStream(true)); // repeated: still one subscriber
        CameraPose pose = new CameraPose(100.5, 70, -20, 45, 10, 0, 60);
        watcher.send(new C2SPacket.SetVirtualCamera(pose));
        awaitCondition(() -> state.streamSubscribers() == 1 && pose.equals(state.virtualCamera()));
        assertEquals(1, state.streamSubscribers());

        assertEquals(1, server.broadcastVideo(new S2CPacket.VideoFrame(1, 640, 360, Protocol.VIDEO_MODE_WORLD,
                new byte[] {(byte) 0xFF, (byte) 0xD8})));
        S2CPacket.VideoFrame frame = watcher.next(S2CPacket.VideoFrame.class);
        assertEquals(1, frame.frameId());
        assertEquals(2, frame.jpeg().length);

        server.broadcast(new S2CPacket.CameraSnapshot(pose));
        assertEquals(pose, other.next(S2CPacket.CameraSnapshot.class).pose());
        assertEquals(pose, watcher.next(S2CPacket.CameraSnapshot.class).pose());
        // the non-subscriber never saw the video frame
        assertTrue(other.history.stream().noneMatch(p -> p instanceof S2CPacket.VideoFrame));

        watcher.send(new C2SPacket.CameraStream(false));
        awaitCondition(() -> state.streamSubscribers() == 0);
        assertEquals(0, server.broadcastVideo(new S2CPacket.VideoFrame(2, 640, 360, 0, new byte[1])));

        // closing a subscribed connection drops its subscription; the last dashboard leaving turns the camera off
        watcher.send(new C2SPacket.CameraStream(true));
        awaitCondition(() -> state.streamSubscribers() == 1);
        watcher.close();
        other.close();
        awaitCondition(() -> state.streamSubscribers() == 0 && state.virtualCamera() == null);
        assertEquals(0, state.streamSubscribers());
        assertEquals(null, state.virtualCamera());
    }

    @Test
    void statusCarriesTheAnchor() throws Exception {
        TestClient client = TestClient.connect(port, null);
        state.setAnchor(new S2CPacket.Anchor(1.5, 64, 2.5, 180));
        S2CPacket.Status status;
        do {
            status = client.next(S2CPacket.Status.class);
        } while (status.anchor() == null);
        assertEquals(new S2CPacket.Anchor(1.5, 64, 2.5, 180), status.anchor());
        client.close();
    }

    @Test
    void multiActorPacketsAndStatusActorsFlowEndToEnd() throws Exception {
        TestClient client = TestClient.connect(port, null);
        client.send(new C2SPacket.Hello(Protocol.VERSION, "multi-actor-test"));
        assertEquals(new S2CPacket.Welcome(Protocol.VERSION, "test-version", "test"), client.next(S2CPacket.Welcome.class));

        UUID actorB = UUID.fromString("123e4567-e89b-12d3-a456-426614174000");
        C2SPacket.SetBones poseA = new C2SPacket.SetBones(1, Target.ofSlot(2),
                Map.of("right_arm", BoneTransform.rotation(-45f, 0f, 0f)));
        C2SPacket.SetBones poseB = new C2SPacket.SetBones(2, Target.ofUuid(actorB),
                Map.of("left_arm", BoneTransform.rotation(45f, 0f, 0f)));
        C2SPacket.SetActorTransform tfA = new C2SPacket.SetActorTransform(
                Target.ofSlot(2), 10.5, 64.0, -3.5, 90f, 0f, 90f, 1.25f, 1.25f, 1.25f);
        C2SPacket.DespawnActor despawnB = new C2SPacket.DespawnActor(Target.ofUuid(actorB));

        client.send(poseA);
        client.send(poseB);
        client.send(tfA);
        client.send(despawnB);

        awaitReceived(3);
        awaitCondition(() -> state.pollDespawnActor() != null);
        assertEquals(List.of(poseA, poseB, tfA), received);

        S2CPacket.ActorSpawned spawned = new S2CPacket.ActorSpawned(
                "actor-2", actorB.toString(), 3, 4.5, 64.0, 2.5, 180f, "Studio Actor");
        server.broadcast(spawned);
        assertEquals(spawned, client.next(S2CPacket.ActorSpawned.class));

        S2CPacket.ActorInfo info = new S2CPacket.ActorInfo(
                actorB.toString(), 3, 4.5, 64.0, 2.5, 180f, 0f, 180f, "Studio Actor");
        state.setActors(List.of(info));
        S2CPacket.Status status;
        do {
            status = client.next(S2CPacket.Status.class);
        } while (status.actors().isEmpty());
        assertEquals(List.of(info), status.actors());
        client.close();
    }

    private static void awaitCondition(java.util.function.BooleanSupplier condition) throws InterruptedException {
        long deadline = System.nanoTime() + TimeUnit.SECONDS.toNanos(3);
        while (!condition.getAsBoolean() && System.nanoTime() < deadline) {
            Thread.sleep(5);
        }
    }

    private void awaitReceived(int count) throws InterruptedException {
        long deadline = System.nanoTime() + TimeUnit.SECONDS.toNanos(2);
        while (received.size() < count && System.nanoTime() < deadline) {
            Thread.sleep(5);
        }
    }

    @Test
    void poseStreamArrivesInOrder() throws Exception {
        TestClient client = TestClient.connect(port, null);
        for (int seq = 1; seq <= 200; seq++) {
            client.send(new C2SPacket.SetHeadRot(seq, Target.SELECTED, seq, 0, 0));
        }
        awaitReceived(200);
        assertEquals(200, received.size());
        assertEquals(200, ((C2SPacket.SetHeadRot) received.get(199)).seq());
        client.close();
    }

    @Test
    void protocolMismatchIsRejected() throws Exception {
        TestClient client = TestClient.connect(port, null);
        client.send(new C2SPacket.Hello(1, "phase1-client"));
        S2CPacket.Error error = client.next(S2CPacket.Error.class);
        assertEquals(Protocol.ERR_PROTOCOL_MISMATCH, error.code());
        assertTrue(client.closed.get(2, TimeUnit.SECONDS));
    }

    @Test
    void localOriginIsAccepted() throws Exception {
        TestClient client = TestClient.connect(port, "http://localhost:5173");
        client.send(new C2SPacket.Hello(Protocol.VERSION, "vite"));
        assertInstanceOf(S2CPacket.Welcome.class, client.next(S2CPacket.Welcome.class));
        client.close();
    }

    @Test
    void tauriOriginIsAccepted() throws Exception {
        TestClient client = TestClient.connect(port, "http://tauri.localhost");
        client.send(new C2SPacket.Hello(Protocol.VERSION, "tauri"));
        assertInstanceOf(S2CPacket.Welcome.class, client.next(S2CPacket.Welcome.class));
        client.close();
    }

    @Test
    void foreignOriginIsRejected() {
        ExecutionException e = assertThrows(ExecutionException.class,
                () -> TestClient.connect(port, "https://evil.example.com"));
        assertFalse(e.getCause() == null);
    }

    @Test
    void originCheck() {
        assertTrue(OriginGuard.isLocalOrigin("http://localhost:5173"));
        assertTrue(OriginGuard.isLocalOrigin("http://127.0.0.1:4173"));
        assertTrue(OriginGuard.isLocalOrigin("http://[::1]:5173"));
        assertTrue(OriginGuard.isLocalOrigin("http://tauri.localhost"));
        assertTrue(OriginGuard.isLocalOrigin("https://tauri.localhost"));
        assertTrue(OriginGuard.isLocalOrigin("tauri://localhost"));
        assertTrue(OriginGuard.isLocalOrigin("null"));
        assertFalse(OriginGuard.isLocalOrigin("https://localhost.evil.com"));
        assertFalse(OriginGuard.isLocalOrigin("https://tauri.localhost.evil.com"));
        assertFalse(OriginGuard.isLocalOrigin("https://example.com"));
    }

    /** Minimal client built on the JDK WebSocket API. */
    static final class TestClient implements WebSocket.Listener {
        final BlockingQueue<S2CPacket> received = new LinkedBlockingQueue<>();
        /** Every packet ever received, including the ones next() skipped. */
        final List<S2CPacket> history = new CopyOnWriteArrayList<>();
        final CompletableFuture<Boolean> closed = new CompletableFuture<>();
        private final ByteArrayOutputStream partial = new ByteArrayOutputStream();
        private WebSocket ws;

        static TestClient connect(int port, String origin) throws Exception {
            TestClient client = new TestClient();
            WebSocket.Builder builder = HttpClient.newHttpClient().newWebSocketBuilder();
            if (origin != null) {
                builder.header("Origin", origin);
            }
            client.ws = builder.buildAsync(URI.create("ws://127.0.0.1:" + port + "/"), client).get(5, TimeUnit.SECONDS);
            return client;
        }

        void sendRaw(byte[] bytes) throws Exception {
            ws.sendBinary(ByteBuffer.wrap(bytes), true).get(5, TimeUnit.SECONDS);
        }

        void send(C2SPacket packet) throws Exception {
            ws.sendBinary(ByteBuffer.wrap(PacketCodec.encodeC2S(packet)), true).get(5, TimeUnit.SECONDS);
        }

        /** Returns the next packet of the given type, skipping others (e.g. periodic STATUS). */
        <T extends S2CPacket> T next(Class<T> type) throws Exception {
            long deadline = System.nanoTime() + TimeUnit.SECONDS.toNanos(3);
            while (true) {
                long remaining = deadline - System.nanoTime();
                S2CPacket packet = received.poll(Math.max(0, remaining), TimeUnit.NANOSECONDS);
                if (packet == null) {
                    throw new AssertionError("timed out waiting for " + type.getSimpleName());
                }
                if (type.isInstance(packet)) {
                    return type.cast(packet);
                }
            }
        }

        void close() {
            ws.sendClose(WebSocket.NORMAL_CLOSURE, "bye");
        }

        @Override
        public CompletionStage<?> onBinary(WebSocket webSocket, ByteBuffer data, boolean last) {
            byte[] chunk = new byte[data.remaining()];
            data.get(chunk);
            partial.writeBytes(chunk);
            if (last) {
                try {
                    S2CPacket packet = PacketCodec.decodeS2C(partial.toByteArray());
                    history.add(packet);
                    received.add(packet);
                } catch (Exception e) {
                    throw new AssertionError(e);
                } finally {
                    partial.reset();
                }
            }
            webSocket.request(1);
            return null;
        }

        @Override
        public CompletionStage<?> onClose(WebSocket webSocket, int statusCode, String reason) {
            closed.complete(true);
            return null;
        }

        @Override
        public void onError(WebSocket webSocket, Throwable error) {
            closed.complete(true);
        }
    }
}
