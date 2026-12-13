package com.mcstudio.bridge.net;

import java.net.URI;
import java.util.Set;

import io.netty.buffer.Unpooled;
import io.netty.channel.ChannelFutureListener;
import io.netty.channel.ChannelHandlerContext;
import io.netty.channel.ChannelInboundHandlerAdapter;
import io.netty.handler.codec.http.DefaultFullHttpResponse;
import io.netty.handler.codec.http.FullHttpRequest;
import io.netty.handler.codec.http.HttpHeaderNames;
import io.netty.handler.codec.http.HttpResponseStatus;

/**
 * Rejects WebSocket handshakes coming from web pages that are not served from this machine.
 * <p>
 * Binding to 127.0.0.1 keeps remote hosts out, but any website open in the user's browser could still
 * connect to localhost; checking {@code Origin} stops that. Non-browser clients send no Origin and are allowed.
 */
final class OriginGuard extends ChannelInboundHandlerAdapter {
    private static final Set<String> LOCAL_HOSTS = Set.of("localhost", "127.0.0.1", "[::1]", "::1", "tauri.localhost");

    @Override
    public void channelRead(ChannelHandlerContext ctx, Object msg) {
        if (msg instanceof FullHttpRequest request) {
            String origin = request.headers().get(HttpHeaderNames.ORIGIN);
            if (origin != null && !isLocalOrigin(origin)) {
                BridgeServer.logger().warn("Rejected bridge connection from origin {}", origin);
                request.release();
                ctx.writeAndFlush(new DefaultFullHttpResponse(request.protocolVersion(),
                                HttpResponseStatus.FORBIDDEN, Unpooled.EMPTY_BUFFER))
                        .addListener(ChannelFutureListener.CLOSE);
                return;
            }
            // Only the handshake request needs checking.
            ctx.pipeline().remove(this);
        }
        ctx.fireChannelRead(msg);
    }

    static boolean isLocalOrigin(String origin) {
        if ("null".equals(origin) || origin.startsWith("file://")) {
            return true; // dashboard opened from disk
        }
        try {
            String host = URI.create(origin).getHost();
            return host != null && LOCAL_HOSTS.contains(host);
        } catch (IllegalArgumentException e) {
            return false;
        }
    }
}
