package com.mcstudio.bridge.client.bbmodel;

import java.util.ArrayList;
import java.util.Base64;
import java.util.HashMap;
import java.util.List;
import java.util.Locale;
import java.util.Map;

import com.google.gson.JsonArray;
import com.google.gson.JsonElement;
import com.google.gson.JsonObject;
import com.google.gson.JsonParseException;
import com.google.gson.JsonParser;

/**
 * Parses the subset of the {@code .bbmodel} format needed to render a posed model: cube elements, the outliner
 * group tree (Blockbench 4 inline groups and Blockbench 5 top-level {@code groups}), and data-URI textures.
 * Meshes, locators and animations are ignored.
 */
public final class BbModelParser {
    private static final float[] ZERO = {0, 0, 0};

    private BbModelParser() {
    }

    public static BbModel parse(String json) throws BbModelException {
        try {
            JsonObject root = JsonParser.parseString(json).getAsJsonObject();
            String format = root.has("meta") ? string(root.getAsJsonObject("meta"), "model_format", "free") : "free";

            float resW = 16, resH = 16;
            if (root.has("resolution")) {
                JsonObject res = root.getAsJsonObject("resolution");
                resW = number(res, "width", 16);
                resH = number(res, "height", 16);
            }

            List<BbModel.Texture> textures = new ArrayList<>();
            if (root.has("textures")) {
                for (JsonElement el : root.getAsJsonArray("textures")) {
                    JsonObject tex = el.getAsJsonObject();
                    textures.add(new BbModel.Texture(decodeDataUri(string(tex, "source", "")),
                            number(tex, "uv_width", resW), number(tex, "uv_height", resH)));
                }
            }

            Map<String, BbModel.Cube> cubes = new HashMap<>();
            if (root.has("elements")) {
                for (JsonElement el : root.getAsJsonArray("elements")) {
                    JsonObject e = el.getAsJsonObject();
                    String type = string(e, "type", "cube");
                    if (!"cube".equals(type) || !bool(e, "visibility", true)) {
                        continue;
                    }
                    cubes.put(string(e, "uuid", ""), parseCube(e));
                }
            }

            Map<String, JsonObject> groups = new HashMap<>();
            if (root.has("groups")) {
                for (JsonElement el : root.getAsJsonArray("groups")) {
                    JsonObject g = el.getAsJsonObject();
                    groups.put(string(g, "uuid", ""), g);
                }
            }

            BbModel.Group tree = new BbModel.Group("", ZERO, ZERO);
            if (root.has("outliner")) {
                readOutliner(root.getAsJsonArray("outliner"), tree, cubes, groups);
            } else {
                tree.cubes.addAll(cubes.values());
            }
            return new BbModel(format, List.copyOf(textures), tree);
        } catch (JsonParseException | IllegalStateException | ClassCastException | IllegalArgumentException e) {
            throw new BbModelException("invalid .bbmodel: " + e.getMessage(), e);
        }
    }

    private static void readOutliner(JsonArray entries, BbModel.Group parent, Map<String, BbModel.Cube> cubes,
            Map<String, JsonObject> groups) {
        for (JsonElement entry : entries) {
            if (entry.isJsonPrimitive()) {
                BbModel.Cube cube = cubes.get(entry.getAsString());
                if (cube != null) {
                    parent.cubes.add(cube);
                }
                continue;
            }
            JsonObject node = entry.getAsJsonObject();
            // Blockbench 5 keeps group properties in the top-level "groups" array; 4.x inlines them.
            JsonObject props = node.has("name") ? node : groups.getOrDefault(string(node, "uuid", ""), node);
            if (!bool(props, "visibility", true)) {
                continue;
            }
            BbModel.Group group = new BbModel.Group(string(props, "name", ""), vec(props, "origin"), vec(props, "rotation"));
            parent.children.add(group);
            if (node.has("children")) {
                readOutliner(node.getAsJsonArray("children"), group, cubes, groups);
            }
        }
    }

    private static BbModel.Cube parseCube(JsonObject e) {
        BbModel.Face[] faces = new BbModel.Face[BbModel.FaceDir.values().length];
        if (e.has("faces")) {
            JsonObject f = e.getAsJsonObject("faces");
            for (BbModel.FaceDir dir : BbModel.FaceDir.values()) {
                String key = dir.name().toLowerCase(Locale.ROOT);
                if (!f.has(key)) {
                    continue;
                }
                JsonObject face = f.getAsJsonObject(key);
                JsonElement tex = face.get("texture");
                if (tex == null || tex.isJsonNull() || !face.has("uv")) {
                    continue; // untextured face is not drawn, like in Blockbench
                }
                JsonArray uv = face.getAsJsonArray("uv");
                faces[dir.ordinal()] = new BbModel.Face(uv.get(0).getAsFloat(), uv.get(1).getAsFloat(),
                        uv.get(2).getAsFloat(), uv.get(3).getAsFloat(), tex.getAsInt(), (int) number(face, "rotation", 0));
            }
        }
        return new BbModel.Cube(vec(e, "from"), vec(e, "to"), vec(e, "origin"), vec(e, "rotation"),
                number(e, "inflate", 0), faces);
    }

    static byte[] decodeDataUri(String source) {
        int comma = source.indexOf(',');
        if (!source.startsWith("data:") || comma < 0) {
            return new byte[0];
        }
        return Base64.getDecoder().decode(source.substring(comma + 1));
    }

    private static float[] vec(JsonObject o, String key) {
        if (!o.has(key) || !o.get(key).isJsonArray()) {
            return ZERO;
        }
        JsonArray a = o.getAsJsonArray(key);
        return new float[] {a.get(0).getAsFloat(), a.get(1).getAsFloat(), a.get(2).getAsFloat()};
    }

    private static String string(JsonObject o, String key, String fallback) {
        JsonElement el = o.get(key);
        return el == null || el.isJsonNull() ? fallback : el.getAsString();
    }

    private static float number(JsonObject o, String key, float fallback) {
        JsonElement el = o.get(key);
        return el == null || el.isJsonNull() ? fallback : el.getAsFloat();
    }

    private static boolean bool(JsonObject o, String key, boolean fallback) {
        JsonElement el = o.get(key);
        return el == null || el.isJsonNull() ? fallback : el.getAsBoolean();
    }
}
