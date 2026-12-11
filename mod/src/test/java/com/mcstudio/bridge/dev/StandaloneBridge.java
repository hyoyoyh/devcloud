package com.mcstudio.bridge.dev;

import java.util.concurrent.Executors;
import java.util.concurrent.ScheduledExecutorService;
import java.util.concurrent.TimeUnit;

import com.mcstudio.bridge.net.BridgeServer;
import com.mcstudio.bridge.protocol.C2SPacket;
import com.mcstudio.bridge.protocol.Protocol;
import com.mcstudio.bridge.state.BridgeState;

/**
 * Runs the bridge without Minecraft so the web dashboard can be developed and tested headless.
 * A fake 60 fps "render loop" consumes rotations the same way the client applier does.
 * <p>
 * {@code ./gradlew runStandaloneBridge}
 */
public final class StandaloneBridge {
    public static void main(String[] args) throws Exception {
        int port = args.length > 0 ? Integer.parseInt(args[0]) : Protocol.DEFAULT_PORT;
        BridgeState state = new BridgeState();
        state.setTargetFound(true);
        BridgeServer server = new BridgeServer("127.0.0.1", port, state, "standalone", "standalone");
        server.start().get(5, TimeUnit.SECONDS);
        Runtime.getRuntime().addShutdownHook(new Thread(server::stop));

        ScheduledExecutorService loop = Executors.newSingleThreadScheduledExecutor();
        loop.scheduleAtFixedRate(() -> {
            C2SPacket.SetHeadRot rot = state.latestRotation();
            if (rot != null) {
                state.markApplied(rot.seq());
            }
        }, 0, 1_000_000 / 60, TimeUnit.MICROSECONDS);
        loop.scheduleAtFixedRate(() -> {
            C2SPacket.SetHeadRot rot = state.latestRotation();
            if (server.clientCount() > 0) {
                System.out.printf("clients=%d rx=%dHz apply=%dHz last=%s%n",
                        server.clientCount(), state.rxHz(), state.applyHz(), rot);
            }
        }, 1, 1, TimeUnit.SECONDS);

        System.out.println("Standalone bridge running on ws://127.0.0.1:" + port + " (Ctrl+C to stop)");
        Thread.currentThread().join();
    }
}
