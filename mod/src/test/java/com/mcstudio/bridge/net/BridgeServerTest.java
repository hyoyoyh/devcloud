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
import java.util.concurrent.BlockingQueue;
import java.util.concurrent.CopyOnWriteArrayList;
import java.util.concurrent.CompletableFuture;
import java.util.concurrent.CompletionStage;
import java.util.concurrent.ExecutionException;
import java.util.concurrent.LinkedBlockingQueue;
import java.util.concurrent.TimeUnit;

import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;

import com.mcstudio.bridge.pose.BoneTransform;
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
        assertTrue(OriginGuard.isLocalOrigin("null"));
        assertFalse(OriginGuard.isLocalOrigin("https://localhost.evil.com"));
        assertFalse(OriginGuard.isLocalOrigin("https://example.com"));
    }

    /** Minimal client built on the JDK WebSocket API. */
    static final class TestClient implements WebSocket.Listener {
        final BlockingQueue<S2CPacket> received = new LinkedBlockingQueue<>();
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
                    received.add(PacketCodec.decodeS2C(partial.toByteArray()));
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
