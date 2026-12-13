package com.mcstudio.bridge.client.bbmodel;

import static org.junit.jupiter.api.Assertions.assertArrayEquals;
import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertNull;
import static org.junit.jupiter.api.Assertions.assertThrows;

import org.junit.jupiter.api.Test;

class BbModelParserTest {
    private static final String PNG_1X1 =
            "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==";

    private static final String CUBE = """
            {"uuid":"%s","type":"cube","from":[-4,24,-4],"to":[4,32,4],"origin":[0,24,0],"rotation":[0,45,0],
             "inflate":0.5,
             "faces":{"north":{"uv":[8,8,16,16],"texture":0,"rotation":90},
                      "south":{"uv":[24,8,32,16],"texture":0},
                      "up":{"uv":[8,0,16,8],"texture":null}}}""";

    /** Blockbench 4.x: group properties inline in the outliner. */
    private static final String BB4 = """
            {"meta":{"format_version":"4.10","model_format":"free"},
             "resolution":{"width":64,"height":64},
             "elements":[%s, %s],
             "outliner":[{"name":"body","origin":[0,12,0],"rotation":[0,0,0],"uuid":"g1",
                          "children":["c2",{"name":"head","origin":[0,24,0],"rotation":[5,0,0],"uuid":"g2","children":["c1"]}]}],
             "textures":[{"name":"skin.png","source":"%s"}]}
            """.formatted(CUBE.formatted("c1"), CUBE.formatted("c2"), PNG_1X1);

    /** Blockbench 5: groups listed separately, outliner only references them. */
    private static final String BB5 = """
            {"meta":{"model_format":"modded_entity"},
             "resolution":{"width":16,"height":16},
             "elements":[%s],
             "groups":[{"uuid":"g2","name":"head","origin":[0,24,0],"rotation":[0,0,10]}],
             "outliner":[{"uuid":"g2","children":["c1"]}],
             "textures":[{"source":"%s","uv_width":32,"uv_height":32}]}
            """.formatted(CUBE.formatted("c1"), PNG_1X1);

    @Test
    void parsesBlockbench4Outliner() throws BbModelException {
        BbModel model = BbModelParser.parse(BB4);
        assertEquals("free", model.format());
        BbModel.Group body = model.root().children.get(0);
        assertEquals("body", body.name);
        assertEquals(1, body.cubes.size());
        BbModel.Group head = body.children.get(0);
        assertEquals("head", head.name);
        assertArrayEquals(new float[] {5, 0, 0}, head.rotation);

        BbModel.Cube cube = head.cubes.get(0);
        assertArrayEquals(new float[] {0, 45, 0}, cube.rotation());
        assertEquals(0.5f, cube.inflate());
        BbModel.Face north = cube.faces()[BbModel.FaceDir.NORTH.ordinal()];
        assertEquals(new BbModel.Face(8, 8, 16, 16, 0, 90), north);
        assertNull(cube.faces()[BbModel.FaceDir.UP.ordinal()], "untextured face is skipped");
        assertNull(cube.faces()[BbModel.FaceDir.EAST.ordinal()], "missing face is skipped");

        BbModel.Texture tex = model.textures().get(0);
        assertEquals(64f, tex.uvWidth());
        assertEquals((byte) 0x89, tex.png()[0]); // PNG magic
    }

    @Test
    void parsesBlockbench5Groups() throws BbModelException {
        BbModel model = BbModelParser.parse(BB5);
        BbModel.Group head = model.root().children.get(0);
        assertEquals("head", head.name);
        assertArrayEquals(new float[] {0, 0, 10}, head.rotation);
        assertEquals(1, head.cubes.size());
        assertEquals(32f, model.textures().get(0).uvWidth());
    }

    @Test
    void malformedShapesAreBbModelExceptionsNotCrashes() {
        String cube = "{\"resolution\":{\"width\":16,\"height\":16},\"textures\":[],\"outliner\":[],\"elements\":[%s]}";
        // short uv array (IndexOutOfBoundsException), null vector element (UnsupportedOperationException),
        // object where a texture index belongs (UnsupportedOperationException), short origin vector
        for (String element : new String[] {
                "{\"uuid\":\"a\",\"from\":[0,0,0],\"to\":[1,1,1],\"faces\":{\"north\":{\"uv\":[0,0],\"texture\":0}}}",
                "{\"uuid\":\"a\",\"from\":[null,0,0],\"to\":[1,1,1]}",
                "{\"uuid\":\"a\",\"from\":[0,0,0],\"to\":[1,1,1],\"faces\":{\"north\":{\"uv\":[0,0,1,1],\"texture\":{}}}}",
                "{\"uuid\":\"a\",\"from\":[0,0],\"to\":[1,1,1]}"}) {
            assertThrows(BbModelException.class, () -> BbModelParser.parse(String.format(cube, element)), element);
        }
    }

    @Test
    void rejectsGarbage() {
        assertThrows(BbModelException.class, () -> BbModelParser.parse("not json"));
        assertThrows(BbModelException.class, () -> BbModelParser.parse("[1,2]"));
    }
}
