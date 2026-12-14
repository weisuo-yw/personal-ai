"""
Blender 5.x headless/GUI script.

Rebuilds blender/apartment_master.blend from blender/layout.json, which is exported
from the three.js greybox (src/scene/greybox-builder.ts) by:

    npx vite-node scripts/export-layout.ts

Every named node of the greybox is recreated 1:1 (same names, same world positions),
so the GLB exported from this file satisfies the anchor contract indexed by
src/scene/apartment.ts and checked by scripts/validate-glb.mjs.

Meshes are placeholder boxes sized from the greybox world AABB; the modeling pass
replaces FURN_* / FLOOR_* / WALL_* geometry while keeping anchor names untouched.

Usage:
    blender --background --python blender/generate_greybox.py
"""
import json
import os

import bpy

HERE = os.path.dirname(os.path.abspath(__file__))
LAYOUT_PATH = os.path.join(HERE, "layout.json")
OUT_PATH = os.path.join(HERE, "apartment_master.blend")

# three.js (x, y_up, z_front) -> Blender (x, -z, y_up)
def to_blender(v):
    x, y, z = v
    return (x, -z, y)


def size_to_blender(s):
    w, h, d = s
    return (w, d, h)


COLLECTIONS = [
    ("01_Architecture", ("FLOOR_", "WALL_", "TRIM_")),
    ("02_Furniture", ("FURN_", "PLANT_pot_")),
    ("03_Interactive", ("BOARD_", "SCREEN_", "PROP_", "LAMP_SHADE_", "PLANT_stage_", "CLUTTER_", "c_")),
    ("04_Waypoints", ("WP_", "DECOR_slot_")),
    ("05_Lights_Roofs", ("LIGHT_", "ROOF_")),
    ("06_Hitboxes", ("ROOM_HIT_",)),
]


def hex_to_rgba(h, alpha=1.0):
    h = h.lstrip("#")
    srgb = [int(h[i : i + 2], 16) / 255.0 for i in (0, 2, 4)]
    # three.js material colors are sRGB hex; Blender Base Color is linear.
    lin = [c / 12.92 if c <= 0.04045 else ((c + 0.055) / 1.055) ** 2.4 for c in srgb]
    return (*lin, alpha)


_mat_cache = {}


def get_material(m):
    if not m:
        return None
    hidden = not m.get("visible", True)
    alpha = 0.0 if hidden else float(m.get("opacity", 1.0))
    transparent = hidden or m.get("transparent", False)
    key = (m["color"], round(alpha, 3), round(m.get("roughness") or 0.8, 2), m.get("emissive"), transparent)
    if key in _mat_cache:
        return _mat_cache[key]
    name = "HITBOX_invisible" if hidden else f"GB_{m['color'].lstrip('#')}" + ("_a%02d" % int(alpha * 100) if transparent else "")
    mat = bpy.data.materials.new(name=name)
    mat.use_nodes = True
    bsdf = mat.node_tree.nodes.get("Principled BSDF")
    bsdf.inputs["Base Color"].default_value = hex_to_rgba(m["color"])
    bsdf.inputs["Roughness"].default_value = float(m.get("roughness") or 0.8)
    bsdf.inputs["Metallic"].default_value = float(m.get("metalness") or 0.0)
    emissive = m.get("emissive")
    if emissive and emissive != "#000000" and (m.get("emissiveIntensity") or 0) > 0:
        bsdf.inputs["Emission Color"].default_value = hex_to_rgba(emissive)
        bsdf.inputs["Emission Strength"].default_value = float(m["emissiveIntensity"])
    if transparent:
        bsdf.inputs["Alpha"].default_value = alpha
        if hasattr(mat, "surface_render_method"):
            mat.surface_render_method = "BLENDED"
        else:  # pre-4.2 fallback
            mat.blend_method = "BLEND"
    _mat_cache[key] = mat
    return mat


def collection_for(name):
    for col_name, prefixes in COLLECTIONS:
        if name.startswith(prefixes):
            return bpy.data.collections[col_name]
    return bpy.data.collections["02_Furniture"]


def make_box_mesh(name, size):
    sx, sy, sz = size
    hx, hy, hz = sx / 2, sy / 2, sz / 2
    verts = [
        (-hx, -hy, -hz), (hx, -hy, -hz), (hx, hy, -hz), (-hx, hy, -hz),
        (-hx, -hy, hz), (hx, -hy, hz), (hx, hy, hz), (-hx, hy, hz),
    ]
    faces = [(0, 3, 2, 1), (4, 5, 6, 7), (0, 1, 5, 4), (1, 2, 6, 5), (2, 3, 7, 6), (3, 0, 4, 7)]
    me = bpy.data.meshes.new(name)
    me.from_pydata(verts, [], faces)
    me.update()
    me.uv_layers.new(name="UVMap")
    # Box-project UVs so canvas-textured anchors (SCREEN_*, BOARD_living) span 0..1 per face.
    uv = me.uv_layers["UVMap"].data
    quad = [(0, 0), (1, 0), (1, 1), (0, 1)]
    for poly in me.polygons:
        for i, li in enumerate(poly.loop_indices):
            uv[li].uv = quad[i % 4]
    return me


def main():
    with open(LAYOUT_PATH, encoding="utf-8") as f:
        layout = json.load(f)

    bpy.ops.wm.read_factory_settings(use_empty=True)
    scene = bpy.context.scene
    scene.unit_settings.system = "METRIC"
    scene.unit_settings.scale_length = 1.0

    for col_name, _ in COLLECTIONS:
        scene.collection.children.link(bpy.data.collections.new(col_name))

    objects = {}
    pending_parents = []

    for node in layout["nodes"]:
        name = node["name"]
        kind = node["kind"]
        col = collection_for(name)

        if kind == "mesh":
            size = size_to_blender(node["size"])
            obj = bpy.data.objects.new(name, make_box_mesh(name, size))
            obj.location = to_blender(node["center"])
            mat = get_material(node.get("material"))
            if mat:
                obj.data.materials.append(mat)
            if name.startswith("ROOM_HIT_"):
                obj.hide_render = False  # must still export
                obj.display_type = "WIRE"
        elif kind == "point_light":
            light = node["light"]
            data = bpy.data.lights.new(name=name, type="POINT")
            data.color = hex_to_rgba(light["color"])[:3]
            data.energy = 25.0  # runtime intensity is driven by environment.ts
            data.shadow_soft_size = 0.08
            obj = bpy.data.objects.new(name, data)
            obj.location = to_blender(node["position"])
            obj["three_distance"] = light["distance"]
            obj["three_decay"] = light["decay"]
        else:  # empty / group
            obj = bpy.data.objects.new(name, None)
            obj.empty_display_type = "PLAIN_AXES" if name.startswith(("WP_", "DECOR_")) else "CUBE"
            obj.empty_display_size = 0.14
            obj.location = to_blender(node["position"])

        for k, v in (node.get("userData") or {}).items():
            if isinstance(v, (str, int, float, bool)):
                obj[k] = v
        if name.startswith("ROOM_HIT_"):
            obj["roomId"] = name[len("ROOM_HIT_"):]

        col.objects.link(obj)
        objects[name] = obj
        if node.get("parent"):
            pending_parents.append((obj, node["parent"]))

    for obj, parent_name in pending_parents:
        parent = objects.get(parent_name)
        if parent:
            # Child location is already world-space; cancel the (root-level) parent's transform.
            obj.parent = parent
            obj.matrix_parent_inverse = parent.matrix_basis.inverted()

    bpy.ops.wm.save_as_mainfile(filepath=OUT_PATH)
    print(f"Generated {len(objects)} nodes -> {OUT_PATH}")


main()
