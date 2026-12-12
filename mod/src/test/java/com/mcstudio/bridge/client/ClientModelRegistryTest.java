package com.mcstudio.bridge.client;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertFalse;
import static org.junit.jupiter.api.Assertions.assertNotNull;
import static org.junit.jupiter.api.Assertions.assertNull;
import static org.junit.jupiter.api.Assertions.assertTrue;

import java.util.List;

import org.junit.jupiter.api.Test;

import com.mcstudio.bridge.client.bbmodel.BbModel;
import com.mcstudio.bridge.client.bbmodel.BbModelParser;
import com.mcstudio.bridge.protocol.C2SPacket;
import com.mcstudio.bridge.protocol.S2CPacket;

class ClientModelRegistryTest {
    private static final BbModel EMPTY = new BbModel("free", List.of(), new BbModel.Group("", new float[3], new float[3]));

    @Test
    void replacingAnIdBumpsTheVersionSoTexturesAreReuploaded() {
        ClientModelRegistry registry = new ClientModelRegistry();
        assertTrue(registry.put("a", EMPTY));
        long first = registry.get("a").version();
        assertTrue(registry.put("a", EMPTY));
        assertTrue(registry.get("a").version() > first);
        assertEquals(1, registry.size());
        assertTrue(registry.remove("a"));
        assertNull(registry.get("a"));
    }

    @Test
    void refusesNewIdsOnceFullButStillReplacesExistingOnes() {
        ClientModelRegistry registry = new ClientModelRegistry();
        for (int i = 0; i < ClientModelRegistry.MAX_MODELS; i++) {
            assertTrue(registry.put("m" + i, EMPTY));
        }
        assertFalse(registry.put("overflow", EMPTY));
        assertTrue(registry.put("m0", EMPTY));
    }

    @Test
    void uploadThroughTheSinkRegistersOrReportsTheParseError() {
        ClientModelRegistry models = new ClientModelRegistry();
        ClientPoseSink sink = new ClientPoseSink(new ClientPoseRegistry(), models, new ClientTargets());

        String json = "{\"resolution\":{\"width\":16,\"height\":16},\"elements\":[],\"outliner\":[]}";
        S2CPacket.ModelStatus ok = sink.uploadModel(new C2SPacket.UploadModel("good", json.getBytes()));
        assertEquals(new S2CPacket.ModelStatus("good", true, ""), ok);
        assertNotNull(models.get("good"));

        S2CPacket.ModelStatus bad = sink.uploadModel(new C2SPacket.UploadModel("bad", "not json {".getBytes()));
        assertFalse(bad.ok());
        assertFalse(bad.message().isEmpty());
        assertNull(models.get("bad"));
        assertNotNull(BbModelParser.class);
    }
}
