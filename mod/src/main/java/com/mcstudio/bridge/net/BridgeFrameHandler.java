package com.mcstudio.bridge.net;

import com.mcstudio.bridge.protocol.C2SPacket;
import com.mcstudio.bridge.protocol.PacketCodec;
import com.mcstudio.bridge.protocol.Protocol;
import com.mcstudio.bridge.protocol.ProtocolException;
import com.mcstudio.bridge.protocol.S2CPacket;

import io.netty.buffer.ByteBufUtil;
import io.netty.buffer.Unpooled;
import io.netty.channel.ChannelFuture;
import io.netty.channel.ChannelFutureListener;
import io.netty.channel.ChannelHandlerContext;
import io.netty.channel.SimpleChannelInboundHandler;
import io.netty.handler.codec.http.websocketx.BinaryWebSocketFrame;
import io.netty.handler.codec.http.websocketx.WebSocketFrame;
import io.netty.handler.codec.http.websocketx.WebSocketServerProtocolHandler;

/** Decodes binary frames into packets and answers them. Runs on a Netty worker thread. */
final class BridgeFrameHandler extends SimpleChannelInboundHandler<WebSocketFrame> {
    private final BridgeServer server;

    BridgeFrameHandler(BridgeServer server) {
        this.server = server;
    }

    @Override
    public void userEventTriggered(ChannelHandlerContext ctx, Object evt) throws Exception {
        if (evt instanceof WebSocketServerProtocolHandler.HandshakeComplete) {
            server.registerClient(ctx.channel());
            BridgeServer.logger().info("Dashboard connected from {}", ctx.channel().remoteAddress());
        }
        super.userEventTriggered(ctx, evt);
    }

    @Override
    protected void channelRead0(ChannelHandlerContext ctx, WebSocketFrame frame) {
        if (!(frame instanceof BinaryWebSocketFrame)) {
            send(ctx, new S2CPacket.Error(Protocol.ERR_UNSUPPORTED_FRAME, "only binary frames are supported"));
            return;
        }
        C2SPacket packet;
        try {
            packet = PacketCodec.decodeC2S(ByteBufUtil.getBytes(frame.content()));
        } catch (ProtocolException e) {
            send(ctx, new S2CPacket.Error(e.code(), e.getMessage()));
            return;
        }
        if (frame.content().readableBytes() > Protocol.MAX_POSE_FRAME_BYTES && !(packet instanceof C2SPacket.UploadModel)) {
            send(ctx, new S2CPacket.Error(Protocol.ERR_MALFORMED,
                    "only UPLOAD_MODEL may exceed " + Protocol.MAX_POSE_FRAME_BYTES + " bytes"));
            return;
        }
        try {
            dispatch(ctx, packet);
        } catch (RuntimeException e) {
            // A sink bug or an unexpected payload must not close the connection: the dashboard would reconnect and
            // resend the same packet (e.g. its model upload) forever. Report it and keep the connection.
            BridgeServer.logger().warn("Failed to handle {} from the dashboard", packet.getClass().getSimpleName(), e);
            send(ctx, new S2CPacket.Error(Protocol.ERR_MALFORMED, "could not handle packet: " + e));
        }
    }

    private void dispatch(ChannelHandlerContext ctx, C2SPacket packet) {
        switch (packet) {
            case C2SPacket.UploadModel upload -> send(ctx, server.poseSink().uploadModel(upload));
            case C2SPacket.SetHeadRot rot -> receivePose(rot);
            case C2SPacket.SetBones bones -> receivePose(bones);
            case C2SPacket.SetModel model -> server.poseSink().accept(model);
            case C2SPacket.ResetPose reset -> server.poseSink().accept(reset);
            case C2SPacket.Ping ping -> send(ctx, new S2CPacket.Pong(ping.clientTime()));
            case C2SPacket.CameraStream stream -> setStreaming(ctx, stream.enabled());
            case C2SPacket.SetVirtualCamera camera -> server.state().setVirtualCamera(camera.pose());
            case C2SPacket.Hello hello -> {
                if (hello.protocolVersion() != Protocol.VERSION) {
                    send(ctx, new S2CPacket.Error(Protocol.ERR_PROTOCOL_MISMATCH,
                            "mod speaks protocol " + Protocol.VERSION + ", client sent " + hello.protocolVersion()))
                            .addListener(ChannelFutureListener.CLOSE);
                    return;
                }
                BridgeServer.logger().info("Dashboard says hello: {}", hello.clientName());
                // A (re)loaded dashboard restarts its seq at 1: forget the previous session's seqs, or every new one
                // would look older and applyHz would read 0 until the new seq caught up.
                server.poseSink().onDashboardHello();
                server.state().resetAppliedSeq();
                send(ctx, new S2CPacket.Welcome(Protocol.VERSION, server.modVersion(), server.side()));
            }
        }
    }

    /** Streaming pose updates count toward rxHz; model changes and resets are one-off commands. */
    private void receivePose(C2SPacket packet) {
        server.state().recordReceived();
        server.poseSink().accept(packet);
    }

    /** Keeps BridgeState.streamSubscribers equal to the number of channels with the STREAMING flag. */
    private void setStreaming(ChannelHandlerContext ctx, boolean on) {
        Boolean before = ctx.channel().attr(BridgeServer.STREAMING).getAndSet(on);
        boolean was = Boolean.TRUE.equals(before);
        if (was != on) {
            server.state().addStreamSubscriber(on ? 1 : -1);
        }
    }

    @Override
    public void channelInactive(ChannelHandlerContext ctx) throws Exception {
        BridgeServer.logger().info("Dashboard disconnected from {}", ctx.channel().remoteAddress());
        setStreaming(ctx, false);
        // The dashboard drives the virtual camera; with no dashboard left the stream falls back to the main view.
        if (!server.hasOtherClients(ctx.channel())) {
            server.state().setVirtualCamera(null);
        }
        super.channelInactive(ctx);
    }

    @Override
    public void exceptionCaught(ChannelHandlerContext ctx, Throwable cause) {
        BridgeServer.logger().warn("Bridge connection error, closing {}", ctx.channel().remoteAddress(), cause);
        ctx.close();
    }

    private static ChannelFuture send(ChannelHandlerContext ctx, S2CPacket packet) {
        return ctx.writeAndFlush(new BinaryWebSocketFrame(Unpooled.wrappedBuffer(PacketCodec.encodeS2C(packet))));
    }
}
