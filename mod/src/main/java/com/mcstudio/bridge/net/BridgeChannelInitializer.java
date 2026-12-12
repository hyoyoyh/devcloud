package com.mcstudio.bridge.net;

import com.mcstudio.bridge.protocol.Protocol;

import io.netty.channel.ChannelInitializer;
import io.netty.channel.ChannelPipeline;
import io.netty.channel.socket.SocketChannel;
import io.netty.handler.codec.http.HttpObjectAggregator;
import io.netty.handler.codec.http.HttpServerCodec;
import io.netty.handler.codec.http.websocketx.WebSocketServerProtocolConfig;
import io.netty.handler.codec.http.websocketx.WebSocketServerProtocolHandler;

final class BridgeChannelInitializer extends ChannelInitializer<SocketChannel> {
    /** Only the handshake goes through the aggregator, so it stays small. */
    private static final int MAX_HANDSHAKE_BYTES = 64 * 1024;
    /** UPLOAD_MODEL carries a whole model; {@link BridgeFrameHandler} rejects any other packet above 64 KiB. */
    private static final int MAX_FRAME_BYTES = Protocol.MAX_UPLOAD_BYTES + 1024;

    private final BridgeServer server;

    BridgeChannelInitializer(BridgeServer server) {
        this.server = server;
    }

    @Override
    protected void initChannel(SocketChannel ch) {
        ChannelPipeline p = ch.pipeline();
        p.addLast(new HttpServerCodec());
        p.addLast(new HttpObjectAggregator(MAX_HANDSHAKE_BYTES));
        p.addLast(new OriginGuard());
        p.addLast(new WebSocketServerProtocolHandler(WebSocketServerProtocolConfig.newBuilder()
                .websocketPath("/")
                .checkStartsWith(true)
                .maxFramePayloadLength(MAX_FRAME_BYTES)
                .build()));
        p.addLast(new BridgeFrameHandler(server));
    }
}
