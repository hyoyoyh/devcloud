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
        } catch (RuntimeException e) {
            // Gson reports bad shapes with many unchecked types: IllegalStateException / ClassCastException (wrong
            // type), IndexOutOfBoundsException (short array such as "uv": [0, 0]), UnsupportedOperationException
            // (null array element), NullPointerException (missing object). Any of them is a bad file, never a crash.
            throw new BbModelException("invalid .bbmodel: " + e, e);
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
            if (props.has("raw_faces") && props.get("raw_faces").isJsonArray()) {
                readRawFaces(props.getAsJsonArray("raw_faces"), group);
            }
            parent.children.add(group);
            if (node.has("children")) {
                readOutliner(node.getAsJsonArray("children"), group, cubes, groups);
            }
        }
    }

    private static void readRawFaces(JsonArray array, BbModel.Group group) {
        for (JsonElement el : array) {
            if (!el.isJsonObject()) {
                continue;
            }
            JsonObject f = el.getAsJsonObject();
            if (!f.has("corners") || !f.has("uv")) {
                continue;
            }
            JsonArray ca = f.getAsJsonArray("corners");
            JsonArray ua = f.getAsJsonArray("uv");
            if (ca.size() < 12 || ua.size() < 8) {
                continue;
            }
            float[] corners = new float[12];
            for (int i = 0; i < 12; i++) {
                corners[i] = ca.get(i).getAsFloat();
            }
            float[] uv = new float[8];
            for (int i = 0; i < 8; i++) {
                uv[i] = ua.get(i).getAsFloat();
            }
            float[] normal = f.has("normal") ? vec(f, "normal") : new float[] {0, 1, 0};
            int tex = f.has("texture") ? f.get("texture").getAsInt() : 0;
            group.rawFaces.add(new BbModel.RawFace(tex, corners, normal, uv));
        }
    }

    private static BbModel.Cube parseCube(JsonObject e) {
        BbModel.Face[] faces = new BbModel.Face[BbModel.FaceDir.values().length];
        float[] from = vec(e, "from");
        float[] to = vec(e, "to");
        float[] uvOffset = new float[] {0, 0};
        if (e.has("uv_offset") && e.get("uv_offset").isJsonArray()) {
            JsonArray a = e.getAsJsonArray("uv_offset");
            uvOffset = new float[] {a.get(0).getAsFloat(), a.get(1).getAsFloat()};
        }
        boolean boxUv = bool(e, "box_uv", false);
        if (e.has("faces")) {
            JsonObject f = e.getAsJsonObject("faces");
            for (BbModel.FaceDir dir : BbModel.FaceDir.values()) {
                String key = dir.name().toLowerCase(Locale.ROOT);
                if (!f.has(key)) {
                    continue;
                }
                JsonObject face = f.getAsJsonObject(key);
                JsonElement tex = face.get("texture");
                if (tex == null || tex.isJsonNull()) {
                    continue; // untextured face is not drawn, like in Blockbench
                }
                float[] uv;
                if (face.has("uv") && face.get("uv").isJsonArray()) {
                    JsonArray a = face.getAsJsonArray("uv");
                    uv = new float[] {a.get(0).getAsFloat(), a.get(1).getAsFloat(), a.get(2).getAsFloat(), a.get(3).getAsFloat()};
                } else if (boxUv) {
                    uv = boxUv(dir, from, to, uvOffset);
                } else {
                    continue;
                }
                faces[dir.ordinal()] = new BbModel.Face(uv[0], uv[1], uv[2], uv[3], tex.getAsInt(),
                        (int) number(face, "rotation", 0));
            }
        }
        return new BbModel.Cube(from, to, vec(e, "origin"), vec(e, "rotation"), number(e, "inflate", 0), faces);
    }

    /**
     * Minecraft/Blockbench box-UV layout for a cube whose faces carry no explicit {@code uv}: with size (w, h, d)
     * at offset (u, v) the top row holds up/down and the second row east, north, west, south.
     */
    static float[] boxUv(BbModel.FaceDir dir, float[] from, float[] to, float[] offset) {
        float w = Math.abs(to[0] - from[0]), h = Math.abs(to[1] - from[1]), d = Math.abs(to[2] - from[2]);
        float u = offset[0], v = offset[1];
        return switch (dir) {
            case EAST -> new float[] {u, v + d, u + d, v + d + h};
            case NORTH -> new float[] {u + d, v + d, u + d + w, v + d + h};
            case WEST -> new float[] {u + d + w, v + d, u + 2 * d + w, v + d + h};
            case SOUTH -> new float[] {u + 2 * d + w, v + d, u + 2 * d + 2 * w, v + d + h};
            case UP -> new float[] {u + d, v, u + d + w, v + d};
            case DOWN -> new float[] {u + d + w, v, u + d + 2 * w, v + d};
        };
    }

    public static BbModel parse(byte[] utf8) throws BbModelException {
        return parse(new String(utf8, java.nio.charset.StandardCharsets.UTF_8));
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
