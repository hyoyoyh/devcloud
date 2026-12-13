package com.mcstudio.bridge.net;

import java.net.InetSocketAddress;
import java.util.concurrent.CompletableFuture;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.RejectedExecutionException;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.atomic.AtomicInteger;

import org.slf4j.Logger;
import org.slf4j.LoggerFactory;

import com.mcstudio.bridge.protocol.C2SPacket;
import com.mcstudio.bridge.protocol.PacketCodec;
import com.mcstudio.bridge.protocol.Protocol;
import com.mcstudio.bridge.protocol.S2CPacket;
import com.mcstudio.bridge.state.BridgeState;

import io.netty.bootstrap.ServerBootstrap;
import io.netty.buffer.ByteBuf;
import io.netty.buffer.Unpooled;
import io.netty.channel.Channel;
import io.netty.channel.ChannelFuture;
import io.netty.channel.ChannelOption;
import io.netty.channel.EventLoopGroup;
import io.netty.channel.WriteBufferWaterMark;
import io.netty.channel.group.ChannelGroup;
import io.netty.channel.group.DefaultChannelGroup;
import io.netty.channel.nio.NioEventLoopGroup;
import io.netty.channel.socket.nio.NioServerSocketChannel;
import io.netty.handler.codec.http.websocketx.BinaryWebSocketFrame;
import io.netty.util.AttributeKey;
import io.netty.util.concurrent.DefaultThreadFactory;
import io.netty.util.concurrent.ScheduledFuture;

/**
 * Localhost-only WebSocket server. All work runs on Netty daemon threads, so neither {@link #start()} nor
 * packet handling ever blocks a game thread. Pose packets go straight to the {@link PoseSink}.
 */
public final class BridgeServer {
    private static final Logger LOGGER = LoggerFactory.getLogger("MC-Studio Bridge");
    private static final long STATUS_INTERVAL_MS = 100; // 10 Hz
    /** Set on connections that sent CAMERA_STREAM(true). */
    static final AttributeKey<Boolean> STREAMING = AttributeKey.valueOf("mcsb-streaming");
    /** Preferred stream profile requested by each subscribed connection. */
    static final AttributeKey<BridgeState.StreamProfile> STREAM_PROFILE = AttributeKey.valueOf("mcsb-stream-profile");
    /**
     * A client that cannot keep up stops receiving video frames once this much is queued, instead of the server
     * buffering frames without bound (latest-wins, like everything else on the video path).
     */
    private static final WriteBufferWaterMark WATER_MARK = new WriteBufferWaterMark(256 * 1024, 1024 * 1024);
    /**
     * Uploads waiting for or in the model parser at once (each up to 16 MiB); more are refused with MODEL_STATUS
     * instead of piling payloads up in memory.
     */
    static final int MAX_PENDING_UPLOADS = 4;

    private final String host;
    private final int port;
    private final BridgeState state;
    private final PoseSink poseSink;
    private final String modVersion;
    private final String side;

    private EventLoopGroup bossGroup;
    private EventLoopGroup workerGroup;
    private ChannelGroup clients;
    private Channel serverChannel;
    /**
     * Parses UPLOAD_MODEL payloads off the Netty I/O threads (a 16 MiB .bbmodel takes long enough to stall PING, STATUS
     * and pose packets of every connection on that event loop). One thread, so uploads finish in arrival order.
     */
    private volatile ExecutorService modelWorker;
    /** Uploads queued or running on {@link #modelWorker}; limited to {@link #MAX_PENDING_UPLOADS}. */
    private final AtomicInteger pendingUploads = new AtomicInteger();
    /** Every task (upload or deferred SET_MODEL) queued or running on {@link #modelWorker}. */
    private final AtomicInteger queuedModelTasks = new AtomicInteger();

    public BridgeServer(String host, int port, BridgeState state, PoseSink poseSink, String modVersion, String side) {
        this.host = host;
        this.port = port;
        this.state = state;
        this.poseSink = poseSink;
        this.modVersion = modVersion;
        this.side = side;
    }

    /**
     * Binds asynchronously. A bind failure (e.g. port already in use) is logged and reported through the
     * returned future instead of crashing the game.
     *
     * @return the actually bound port (useful when {@code port} is 0)
     */
    public synchronized CompletableFuture<Integer> start() {
        if (bossGroup != null) {
            throw new IllegalStateException("already started");
        }
        bossGroup = new NioEventLoopGroup(1, new DefaultThreadFactory("mcsb-ws-boss", true));
        workerGroup = new NioEventLoopGroup(2, new DefaultThreadFactory("mcsb-ws-worker", true));
        clients = new DefaultChannelGroup("mcsb-clients", workerGroup.next());
        modelWorker = Executors.newSingleThreadExecutor(new DefaultThreadFactory("mcsb-model-parser", true));

        ServerBootstrap bootstrap = new ServerBootstrap()
                .group(bossGroup, workerGroup)
                .channel(NioServerSocketChannel.class)
                .childOption(ChannelOption.TCP_NODELAY, true)
                .childOption(ChannelOption.WRITE_BUFFER_WATER_MARK, WATER_MARK)
                .childHandler(new BridgeChannelInitializer(this));

        CompletableFuture<Integer> result = new CompletableFuture<>();
        bootstrap.bind(new InetSocketAddress(host, port)).addListener(future -> {
            if (!future.isSuccess()) {
                LOGGER.error("Failed to bind bridge WebSocket server on {}:{}", host, port, future.cause());
                stop();
                result.completeExceptionally(future.cause());
                return;
            }
            synchronized (this) {
                serverChannel = ((ChannelFuture) future).channel();
            }
            int boundPort = ((InetSocketAddress) serverChannel.localAddress()).getPort();
            scheduleTimers();
            LOGGER.info("Bridge WebSocket server listening on ws://{}:{}", host, boundPort);
            result.complete(boundPort);
        });
        return result;
    }

    public synchronized void stop() {
        if (bossGroup == null) {
            return;
        }
        if (serverChannel != null) {
            serverChannel.close();
            serverChannel = null;
        }
        if (clients != null) {
            clients.close();
        }
        bossGroup.shutdownGracefully(0, 1, TimeUnit.SECONDS);
        workerGroup.shutdownGracefully(0, 1, TimeUnit.SECONDS);
        modelWorker.shutdownNow();
        bossGroup = null;
        workerGroup = null;
        modelWorker = null;
        LOGGER.info("Bridge WebSocket server stopped");
    }

    public synchronized boolean isRunning() {
        return serverChannel != null && serverChannel.isActive();
    }

    public int clientCount() {
        ChannelGroup group = clients;
        return group == null ? 0 : group.size();
    }

    /** True if a dashboard other than {@code self} is still connected (the group may not have dropped {@code self} yet). */
    boolean hasOtherClients(Channel self) {
        ChannelGroup group = clients;
        if (group == null) {
            return false;
        }
        for (Channel channel : group) {
            if (channel != self && channel.isActive()) {
                return true;
            }
        }
        return false;
    }

    private void scheduleTimers() {
        ScheduledFuture<?> rates = workerGroup.next()
                .scheduleAtFixedRate(state::rollRates, 1, 1, TimeUnit.SECONDS);
        ScheduledFuture<?> status = workerGroup.next()
                .scheduleAtFixedRate(this::broadcastStatus, STATUS_INTERVAL_MS, STATUS_INTERVAL_MS, TimeUnit.MILLISECONDS);
        serverChannel.closeFuture().addListener(f -> {
            rates.cancel(false);
            status.cancel(false);
        });
    }

    private void broadcastStatus() {
        if (clients.isEmpty()) {
            return;
        }
        S2CPacket.Status status = new S2CPacket.Status(
                Math.max(0, state.lastAppliedSeq()), state.rxHz(), state.applyHz(), state.targetFound(),
                state.targetDesc(), state.anchor(), state.actors());
        broadcast(status);
    }

    /** Sends a packet to every connected dashboard. Thread-safe; callable from game threads. */
    public void broadcast(S2CPacket packet) {
        ChannelGroup group = clients;
        if (group == null || group.isEmpty()) {
            return;
        }
        // ChannelGroup duplicates the buffer per channel, so one encode serves every client.
        group.writeAndFlush(new BinaryWebSocketFrame(Unpooled.wrappedBuffer(PacketCodec.encodeS2C(packet))));
    }

    /**
     * Sends a video frame to the connections that subscribed with CAMERA_STREAM. A connection whose socket buffer is
     * above the high water mark skips this frame. Called on the encoder thread.
     *
     * @return number of connections the frame was written to
     */
    public int broadcastVideo(S2CPacket.VideoFrame frame) {
        ChannelGroup group = clients;
        if (group == null || group.isEmpty()) {
            return 0;
        }
        ByteBuf encoded = Unpooled.wrappedBuffer(PacketCodec.encodeS2C(frame));
        int sent = 0;
        try {
            for (Channel channel : group) {
                if (Boolean.TRUE.equals(channel.attr(STREAMING).get()) && channel.isWritable()) {
                    channel.writeAndFlush(new BinaryWebSocketFrame(encoded.retainedDuplicate()));
                    sent++;
                }
            }
        } finally {
            encoded.release();
        }
        return sent;
    }

    // ---------------------------------------------------------------- model uploads (off the I/O threads)

    /**
     * Parses {@code upload} on the model parser thread and answers {@code channel} with MODEL_STATUS from there.
     * Called on a Netty I/O thread, returns immediately.
     */
    void uploadModel(Channel channel, C2SPacket.UploadModel upload) {
        ExecutorService worker = modelWorker;
        if (worker == null) {
            return; // stopping
        }
        if (pendingUploads.incrementAndGet() > MAX_PENDING_UPLOADS) {
            pendingUploads.decrementAndGet();
            write(channel, new S2CPacket.ModelStatus(upload.modelId(), false,
                    "too many model uploads in progress (max " + MAX_PENDING_UPLOADS + "), try again"));
            return;
        }
        boolean queued = runOnModelWorker(worker, () -> {
            try {
                write(channel, poseSink.uploadModel(upload));
            } catch (RuntimeException e) {
                LOGGER.warn("Failed to handle model upload '{}'", upload.modelId(), e);
                write(channel, new S2CPacket.Error(Protocol.ERR_MALFORMED, "could not handle packet: " + e));
            } finally {
                pendingUploads.decrementAndGet();
            }
        });
        if (!queued) {
            pendingUploads.decrementAndGet();
        }
    }

    /**
     * SET_MODEL right after UPLOAD_MODEL must see the uploaded model (the dashboard sends both without waiting), so
     * while any model task is queued it runs behind them on the parser thread; otherwise it applies right away.
     */
    void setModel(C2SPacket.SetModel model) {
        ExecutorService worker = modelWorker;
        if (worker != null && queuedModelTasks.get() > 0 && runOnModelWorker(worker, () -> {
            try {
                poseSink.accept(model);
            } catch (RuntimeException e) {
                LOGGER.warn("Failed to apply {}", model, e);
            }
        })) {
            return;
        }
        poseSink.accept(model);
    }

    /** @return false if the worker is shut down (the server is stopping) */
    private boolean runOnModelWorker(ExecutorService worker, Runnable task) {
        queuedModelTasks.incrementAndGet();
        try {
            worker.execute(() -> {
                try {
                    task.run();
                } finally {
                    // Decremented only after the task ran, so a later SET_MODEL can never overtake a queued one.
                    queuedModelTasks.decrementAndGet();
                }
            });
            return true;
        } catch (RejectedExecutionException e) {
            queuedModelTasks.decrementAndGet();
            return false;
        }
    }

    /** Thread-safe: Netty hands writes from other threads to the channel's event loop. */
    private static void write(Channel channel, S2CPacket packet) {
        channel.writeAndFlush(new BinaryWebSocketFrame(Unpooled.wrappedBuffer(PacketCodec.encodeS2C(packet))));
    }

    /**
     * Recomputes the active stream profile across all subscribed channels, picking the highest requested
     * resolution/FPS/quality so one capture/encode serves every subscriber cleanly.
     */
    void recomputeStreamProfile() {
        ChannelGroup group = clients;
        if (group == null || group.isEmpty()) {
            state.setStreamProfile(BridgeState.StreamProfile.DEFAULT);
            return;
        }
        BridgeState.StreamProfile merged = null;
        for (Channel channel : group) {
            if (!channel.isActive() || !Boolean.TRUE.equals(channel.attr(STREAMING).get())) {
                continue;
            }
            BridgeState.StreamProfile pref = channel.attr(STREAM_PROFILE).get();
            if (pref == null) {
                pref = BridgeState.StreamProfile.DEFAULT;
            }
            merged = merged == null ? pref : BridgeState.StreamProfile.max(merged, pref);
        }
        state.setStreamProfile(merged != null ? merged : BridgeState.StreamProfile.DEFAULT);
    }

    // ---------------------------------------------------------------- accessors for handlers

    BridgeState state() {
        return state;
    }

    PoseSink poseSink() {
        return poseSink;
    }

    String modVersion() {
        return modVersion;
    }

    String side() {
        return side;
    }

    void registerClient(Channel channel) {
        clients.add(channel);
    }

    static Logger logger() {
        return LOGGER;
    }
}
