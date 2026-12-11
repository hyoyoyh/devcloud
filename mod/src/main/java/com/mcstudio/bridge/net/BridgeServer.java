package com.mcstudio.bridge.net;

import java.net.InetSocketAddress;
import java.util.concurrent.CompletableFuture;
import java.util.concurrent.TimeUnit;

import org.slf4j.Logger;
import org.slf4j.LoggerFactory;

import com.mcstudio.bridge.protocol.PacketCodec;
import com.mcstudio.bridge.protocol.S2CPacket;
import com.mcstudio.bridge.state.BridgeState;

import io.netty.bootstrap.ServerBootstrap;
import io.netty.buffer.Unpooled;
import io.netty.channel.Channel;
import io.netty.channel.ChannelFuture;
import io.netty.channel.ChannelOption;
import io.netty.channel.EventLoopGroup;
import io.netty.channel.group.ChannelGroup;
import io.netty.channel.group.DefaultChannelGroup;
import io.netty.channel.nio.NioEventLoopGroup;
import io.netty.channel.socket.nio.NioServerSocketChannel;
import io.netty.handler.codec.http.websocketx.BinaryWebSocketFrame;
import io.netty.util.concurrent.DefaultThreadFactory;
import io.netty.util.concurrent.ScheduledFuture;

/**
 * Localhost-only WebSocket server. All work runs on Netty daemon threads, so neither {@link #start()} nor
 * packet handling ever blocks a game thread. Pose packets go straight to the {@link PoseSink}.
 */
public final class BridgeServer {
    private static final Logger LOGGER = LoggerFactory.getLogger("MC-Studio Bridge");
    private static final long STATUS_INTERVAL_MS = 100; // 10 Hz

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

        ServerBootstrap bootstrap = new ServerBootstrap()
                .group(bossGroup, workerGroup)
                .channel(NioServerSocketChannel.class)
                .childOption(ChannelOption.TCP_NODELAY, true)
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
        bossGroup = null;
        workerGroup = null;
        LOGGER.info("Bridge WebSocket server stopped");
    }

    public synchronized boolean isRunning() {
        return serverChannel != null && serverChannel.isActive();
    }

    public int clientCount() {
        ChannelGroup group = clients;
        return group == null ? 0 : group.size();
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
                state.targetDesc());
        // ChannelGroup duplicates the buffer per channel, so one encode serves every client.
        clients.writeAndFlush(new BinaryWebSocketFrame(Unpooled.wrappedBuffer(PacketCodec.encodeS2C(status))));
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
