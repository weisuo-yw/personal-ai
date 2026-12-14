"""
Cozy low-poly modeling pass for the Terrarium apartment.

Runs on top of blender/apartment_master.blend (produced by generate_greybox.py) and
replaces greybox placeholder geometry room by room while preserving every anchor
name the web app relies on (WP_*, PROP_*, SCREEN_*, BOARD_living, CLUTTER_*, ROOF_*,
LIGHT_lamp_*, LAMP_SHADE_*, DECOR_slot_*, ROOM_HIT_*, PLANT_stage_*).

All coordinates in this file are three.js world space (meters, Y-up, +Z toward the
viewer) so they can be compared 1:1 with src/scene/greybox-builder.ts and
blender/layout.json. Helpers convert to Blender space: (x, y, z) -> (x, -z, y).

Usage
  GUI (via MCP / addon socket): exec this file with ROOMS = ["living_room"] predefined.
  Headless:  blender blender/apartment_master.blend --background --python blender/build_apartment.py -- living_room kitchen
Re-running a room is idempotent: objects tagged lp_room=<room> are deleted first.
"""
import math
import random
import sys

import bmesh
import bpy
from mathutils import Euler, Matrix, Vector

# ---------------------------------------------------------------------------
# Palette (sRGB hex) - warm, soft, matches the chibi resident sprites
# ---------------------------------------------------------------------------
PALETTE = {
    "oak": ("#d9bb98", 0.78),
    "oak_light": ("#dcbc98", 0.75),
    "wood_mid": ("#a7774f", 0.7),
    "wood_dark": ("#6e4f35", 0.7),
    "wall": ("#f1e8da", 0.92),
    "sofa": ("#7d98b2", 0.95),
    "sofa_dark": ("#6a849e", 0.95),
    "sofa_cushion": ("#8aa5bd", 0.97),
    "pillow_orange": ("#e8834a", 0.95),
    "pillow_yellow": ("#f3c677", 0.95),
    "knit": ("#efe0c8", 0.98),
    "knit_stripe": ("#d9826b", 0.98),
    "rug": ("#f0e4d0", 1.0),
    "rug_border": ("#c98f6a", 1.0),
    "metal_dark": ("#3f4a5a", 0.45),
    "tv_body": ("#1f2733", 0.4),
    "tv_screen": ("#0e1420", 0.22),
    "lamp_shade": ("#fff3d6", 0.85),
    "terracotta": ("#d98e6a", 0.85),
    "soil": ("#5a4032", 1.0),
    "leaf": ("#5e9e6b", 0.8),
    "leaf_light": ("#7fbf7a", 0.8),
    "art_sky": ("#a9cbe0", 0.9),
    "art_sun": ("#f6c46a", 0.9),
    "art_hill": ("#8fb98a", 0.9),
    "art_hill2": ("#6f9f78", 0.9),
    "snack_red": ("#e0574f", 0.6),
    "mug": ("#f7f3ea", 0.5),
    "can_teal": ("#2bb3b1", 0.35),
    "cloth_pink": ("#f2a7b8", 1.0),
    "cloth_grey": ("#b9c0cc", 1.0),
    "paper": ("#f5f1e6", 1.0),
    # Architecture / rooms
    "wall_outer": ("#f4ede2", 0.92),
    "wardrobe": ("#efe6d8", 0.85),
    "wardrobe_door": ("#f8f2e8", 0.8),
    "cabinet": ("#a9c4a1", 0.7),
    "cabinet_door": ("#b9d2b0", 0.65),
    "counter_top": ("#f6f3ee", 0.35),
    "steel": ("#c3cad3", 0.3),
    "appliance": ("#e9eff3", 0.35),
    "ceramic": ("#fbfbf8", 0.25),
    "black": ("#22262c", 0.5),
    "led": ("#3ee0c8", 0.4),
    "rattan": ("#c9a070", 0.9),
    "cushion_cream": ("#f3e7d3", 1.0),
    "cardboard": ("#c8a676", 0.95),
    "trash": ("#2f3640", 0.6),
    "chair_grey": ("#7b8aa0", 0.8),
    "chair_dark": ("#2f3a4a", 0.7),
    "walnut": ("#8a6446", 0.6),
    "plant_pink": ("#f29bb0", 0.85),
    "sprout": ("#8fd18a", 0.8),
    "door_wood": ("#9b7556", 0.65),
    "mat_teal": ("#6fb3a8", 1.0),
    "towel": ("#f6d6c8", 1.0),
}


def srgb_to_linear(c):
    return c / 12.92 if c <= 0.04045 else ((c + 0.055) / 1.055) ** 2.4


def hex_rgba(h, a=1.0):
    h = h.lstrip("#")
    return tuple(srgb_to_linear(int(h[i : i + 2], 16) / 255.0) for i in (0, 2, 4)) + (a,)


def mat(key, emissive=None, emissive_strength=0.0, vertex_colors=False, metallic=0.0):
    """Get/refresh a palette material (re-applied every run so palette edits propagate)."""
    hex_color, rough = PALETTE[key]
    name = f"LP_{key}" + ("_vc" if vertex_colors else "")
    m = bpy.data.materials.get(name) or bpy.data.materials.new(name)
    m.use_nodes = True
    nt = m.node_tree
    bsdf = nt.nodes.get("Principled BSDF")
    bsdf.inputs["Base Color"].default_value = hex_rgba(hex_color)
    bsdf.inputs["Roughness"].default_value = rough
    bsdf.inputs["Metallic"].default_value = metallic
    if emissive:
        bsdf.inputs["Emission Color"].default_value = hex_rgba(emissive)
        bsdf.inputs["Emission Strength"].default_value = emissive_strength
    if vertex_colors and not any(n.type == "VERTEX_COLOR" for n in nt.nodes):
        vc = nt.nodes.new("ShaderNodeVertexColor")
        vc.layer_name = "Color"
        vc.location = (-400, 200)
        nt.links.new(vc.outputs["Color"], bsdf.inputs["Base Color"])
    return m


# ---------------------------------------------------------------------------
# Scene helpers
# ---------------------------------------------------------------------------
def bl(x, y, z):
    return Vector((x, -z, y))


def get_col(name):
    col = bpy.data.collections.get(name)
    if col is None:
        col = bpy.data.collections.new(name)
        bpy.context.scene.collection.children.link(col)
    return col


CURRENT_ROOM = {"id": None}


def _finish(obj, material, col_name, smooth=True):
    if material is not None:
        obj.data.materials.append(material)
    for poly in obj.data.polygons:
        poly.use_smooth = smooth
    get_col(col_name).objects.link(obj)
    if CURRENT_ROOM["id"]:
        obj["lp_room"] = CURRENT_ROOM["id"]
    return obj


def _new_mesh_obj(name, bm):
    me = bpy.data.meshes.new(name)
    bm.to_mesh(me)
    bm.free()
    return bpy.data.objects.new(name, me)


def _add_bevel(obj, width, segments):
    if width <= 0:
        return
    mod = obj.modifiers.new("LP_Bevel", "BEVEL")
    mod.width = width
    mod.segments = segments
    mod.limit_method = "ANGLE"
    mod.angle_limit = math.radians(35)
    mod.harden_normals = True
    mod.miter_outer = "MITER_ARC"


def box(name, size, center, material, bevel=0.02, seg=2, rot=(0.0, 0.0, 0.0), col="02_Furniture"):
    """size=(w,h,d) and center=(x,y,z) in three.js space; rot is a Blender-space Euler (rad)."""
    w, h, d = size
    bm = bmesh.new()
    uv = bm.loops.layers.uv.new("UVMap")
    bmesh.ops.create_cube(bm, size=1.0, calc_uvs=True)
    bmesh.ops.scale(bm, vec=Vector((w, d, h)), verts=bm.verts)
    obj = _new_mesh_obj(name, bm)
    obj.location = bl(*center)
    obj.rotation_euler = Euler(rot)
    _add_bevel(obj, min(bevel, 0.45 * min(w, h, d)), seg)
    return _finish(obj, material, col)


def cyl(name, r, h, center, material, verts=16, r_top=None, bevel=0.0, rot=(0.0, 0.0, 0.0), col="02_Furniture"):
    bm = bmesh.new()
    bm.loops.layers.uv.new("UVMap")
    bmesh.ops.create_cone(
        bm, cap_ends=True, cap_tris=False, segments=verts, radius1=r,
        radius2=r if r_top is None else r_top, depth=h, calc_uvs=True,
    )
    obj = _new_mesh_obj(name, bm)
    obj.location = bl(*center)
    obj.rotation_euler = Euler(rot)
    _add_bevel(obj, bevel, 2)
    _finish(obj, material, col)
    # Smooth sides, flat caps.
    for poly in obj.data.polygons:
        poly.use_smooth = abs(poly.normal.z) < 0.5
    return obj


def blob(name, radius, center, material, scale=(1.0, 1.0, 1.0), subdiv=1, seed=0, jitter=0.12, col="02_Furniture"):
    """Faceted low-poly blob (foliage, cloth piles). scale is three.js (sx, sy, sz)."""
    rnd = random.Random(seed)
    bm = bmesh.new()
    bm.loops.layers.uv.new("UVMap")
    bmesh.ops.create_icosphere(bm, subdivisions=subdiv, radius=radius, calc_uvs=True)
    for v in bm.verts:
        v.co *= 1.0 + rnd.uniform(-jitter, jitter)
    sx, sy, sz = scale
    bmesh.ops.scale(bm, vec=Vector((sx, sz, sy)), verts=bm.verts)
    obj = _new_mesh_obj(name, bm)
    obj.location = bl(*center)
    return _finish(obj, material, col, smooth=False)


def remove_objects(pred):
    doomed = [o for o in bpy.data.objects if pred(o)]
    for o in doomed:
        bpy.data.objects.remove(o, do_unlink=True)
    return len(doomed)


def clear_room(room):
    return remove_objects(lambda o: o.get("lp_room") == room)


def remove_placeholders(prefixes):
    return remove_objects(lambda o: o.name.startswith(tuple(prefixes)) and o.get("lp_room") is None)


def adopt(anchor_name, new_obj):
    """Swap the geometry of an anchor while keeping its name, custom props, parent and collection."""
    old = bpy.data.objects.get(anchor_name)
    if old is not None:
        for k in old.keys():
            if k not in ("lp_room",):
                new_obj[k] = old[k]
        parent = old.parent
        cols = list(old.users_collection)
        bpy.data.objects.remove(old, do_unlink=True)
        if parent is not None:
            new_obj.parent = parent
            new_obj.matrix_parent_inverse = parent.matrix_basis.inverted()
        if cols:
            for c in list(new_obj.users_collection):
                c.objects.unlink(new_obj)
            for c in cols:
                c.objects.link(new_obj)
    new_obj.name = anchor_name
    new_obj.data.name = anchor_name
    return new_obj


def parent_keep_world(child, parent):
    child.parent = parent
    child.matrix_parent_inverse = parent.matrix_basis.inverted()


def replace_clutter(group_name, builders):
    """Delete a CLUTTER_* group's children and rebuild them (world-space builders)."""
    group = bpy.data.objects.get(group_name)
    if group is None:
        raise RuntimeError(f"missing anchor {group_name}")
    for child in list(group.children):
        bpy.data.objects.remove(child, do_unlink=True)
    for build in builders:
        obj = build()
        for c in list(obj.users_collection):
            c.objects.unlink(obj)
        for c in group.users_collection:
            c.objects.link(obj)
        parent_keep_world(obj, group)


# ---------------------------------------------------------------------------
# Shared furniture pieces
# ---------------------------------------------------------------------------
def potted_plant(prefix, x, z, height=1.0, seed=1):
    s = height
    cyl(f"{prefix}_pot", 0.17 * s, 0.3 * s, (x, 0.15 * s, z), mat("terracotta"), verts=12, r_top=0.2 * s, bevel=0.012)
    cyl(f"{prefix}_soil", 0.18 * s, 0.02, (x, 0.29 * s, z), mat("soil"), verts=12)
    cyl(f"{prefix}_stem", 0.018, 0.4 * s, (x, 0.5 * s, z), mat("wood_dark"), verts=6)
    rnd = random.Random(seed)
    for i in range(4):
        ang = i * math.pi / 2 + rnd.uniform(-0.4, 0.4)
        rr = 0.12 * s
        blob(
            f"{prefix}_leaf_{i}", 0.17 * s,
            (x + math.cos(ang) * rr, (0.72 + rnd.uniform(-0.05, 0.12)) * s, z + math.sin(ang) * rr),
            mat("leaf" if i % 2 else "leaf_light"), scale=(1.0, 0.8, 1.0), seed=seed * 10 + i,
        )
    blob(f"{prefix}_leaf_top", 0.15 * s, (x, 0.92 * s, z), mat("leaf_light"), seed=seed * 10 + 9)


# ---------------------------------------------------------------------------
# Floors (vertex-colored oak planks)
# ---------------------------------------------------------------------------
def plank_floor(name, x0, x1, z0, z1, top_y, thickness, base_key, plank_w=0.2, plank_len=1.2, seed=3, col="01_Architecture"):
    hex_color, _ = PALETTE[base_key]
    base = hex_rgba(hex_color)
    rnd = random.Random(seed)
    bm = bmesh.new()
    bm.loops.layers.uv.new("UVMap")
    color_layer = bm.loops.layers.color.new("Color")
    # Slab body
    body = bmesh.ops.create_cube(bm, size=1.0)["verts"]
    bmesh.ops.scale(bm, vec=Vector((x1 - x0, z1 - z0, thickness)), verts=body)
    bmesh.ops.translate(bm, vec=Vector(((x0 + x1) / 2, -(z0 + z1) / 2, top_y - thickness / 2 - 0.003)), verts=body)
    for f in bm.faces:
        for loop in f.loops:
            loop[color_layer] = tuple(c * 0.78 for c in base[:3]) + (1.0,)
    # Plank tops (running bond along X)
    col_i = 0
    zz = z0
    while zz < z1 - 1e-4:
        z_next = min(zz + plank_w, z1)
        offset = (col_i % 3) * plank_len / 3
        xx = x0
        first = True
        while xx < x1 - 1e-4:
            seg = plank_len - offset if first else plank_len
            first = False
            x_next = min(xx + seg, x1)
            vs = [bm.verts.new((xx, -zz, top_y)), bm.verts.new((x_next, -zz, top_y)),
                  bm.verts.new((x_next, -z_next, top_y)), bm.verts.new((xx, -z_next, top_y))]
            face = bm.faces.new(vs[::-1])
            k = rnd.uniform(0.93, 1.04)
            for loop in face.loops:
                loop[color_layer] = tuple(min(1.0, c * k) for c in base[:3]) + (1.0,)
            xx = x_next
        zz = z_next
        col_i += 1
    obj = _new_mesh_obj(name, bm)
    return _finish(obj, mat(base_key, vertex_colors=True), col, smooth=False)


# ---------------------------------------------------------------------------
# Rooms
# ---------------------------------------------------------------------------
def build_living_room():
    """Living + dining (blender/floorplan.md): TV console on the corridor side facing south, L-sofa facing
    north with the chaise reaching north on the west side, round 4-seat dining table in the SE corner."""
    remove_placeholders([
        "FURN_rug_living", "FURN_sofa_", "FURN_pillow_", "FURN_table_leg_", "FURN_coffee_table",
        "FURN_tv_", "FURN_living_lamp_pole", "FURN_board_", "FURN_dining_",
    ])

    # Floor slab for the shared living/hall area (other rooms overlay their own floors).
    floor = plank_floor("FLOOR_base_new", -5.6, 5.6, -4.6, 4.6, 0.0, 0.16, "oak")
    adopt("FLOOR_base", floor)

    # Rug under sofa + coffee table
    box("FURN_rug_living_border", (3.0, 0.016, 2.3), (-1.3, 0.008, 2.35), mat("rug_border"), bevel=0.006, seg=1)
    box("FURN_rug_living", (2.76, 0.02, 2.06), (-1.3, 0.01, 2.35), mat("rug"), bevel=0.006, seg=1)

    # --- TV console (low divider toward the corridor) + TV facing south ---
    box("FURN_tv_stand", (1.84, 0.36, 0.44), (-1.4, 0.24, 0.3), mat("wood_mid"), bevel=0.02)
    for i, dx in enumerate((-0.45, 0.45)):
        box(f"FURN_tv_stand_door_{i}", (0.84, 0.26, 0.012), (-1.4 + dx, 0.24, 0.526), mat("oak_light"), bevel=0.006, seg=1)
        box(f"FURN_tv_stand_handle_{i}", (0.12, 0.02, 0.02), (-1.4 + dx, 0.33, 0.536), mat("metal_dark"), bevel=0.006, seg=1)
    for i, lx in enumerate((-2.23, -0.57)):
        for j, lz in enumerate((0.12, 0.48)):
            cyl(f"FURN_tv_stand_leg_{i}{j}", 0.02, 0.06, (lx, 0.03, lz), mat("wood_dark"), verts=6)
    box("FURN_tv_base", (0.42, 0.015, 0.2), (-1.4, 0.428, 0.27), mat("tv_body"), bevel=0.006, seg=1)
    box("FURN_tv_neck", (0.06, 0.16, 0.04), (-1.4, 0.51, 0.25), mat("tv_body"), bevel=0.01, seg=1)
    box("FURN_tv_bezel", (1.42, 0.8, 0.05), (-1.4, 0.95, 0.28), mat("tv_body"), bevel=0.015)
    box("FURN_tv_screen", (1.34, 0.72, 0.006), (-1.4, 0.95, 0.307), mat("tv_screen"), bevel=0.0)

    # --- L-shaped sofa facing north (seat top y=0.47 so WP_living_sofa_* at y=0.46 sit on it) ---
    sofa, sofa_dark, cushion = mat("sofa"), mat("sofa_dark"), mat("sofa_cushion")
    box("FURN_sofa_base", (2.02, 0.22, 0.88), (-1.36, 0.19, 3.29), sofa_dark, bevel=0.04)
    box("FURN_sofa_chaise_base", (0.82, 0.22, 0.97), (-1.96, 0.19, 2.365), sofa_dark, bevel=0.04)
    box("FURN_sofa_back", (2.02, 0.48, 0.18), (-1.36, 0.54, 3.64), sofa, bevel=0.06, seg=3)
    box("FURN_sofa_arm_l", (0.18, 0.5, 1.85), (-2.46, 0.33, 2.805), sofa, bevel=0.07, seg=3)
    box("FURN_sofa_arm_r", (0.18, 0.5, 0.88), (-0.26, 0.33, 3.29), sofa, bevel=0.07, seg=3)
    box("FURN_sofa_cushion_l", (0.98, 0.17, 0.6), (-1.865, 0.385, 3.16), cushion, bevel=0.06, seg=3)
    box("FURN_sofa_cushion_r", (0.98, 0.17, 0.6), (-0.865, 0.385, 3.16), cushion, bevel=0.06, seg=3)
    box("FURN_sofa_cushion_chaise", (0.8, 0.17, 0.96), (-1.96, 0.385, 2.37), cushion, bevel=0.06, seg=3)
    for i, cx in enumerate((-1.865, -0.865)):
        box(f"FURN_sofa_backcushion_{i}", (0.96, 0.4, 0.16), (cx, 0.62, 3.48), cushion,
            bevel=0.07, seg=3, rot=(0.14, 0.0, 0.0))
    for i, (fx, fz) in enumerate([(-2.5, 1.95), (-2.5, 3.66), (-0.22, 3.66), (-0.22, 2.92), (-1.6, 1.95)]):
        cyl(f"FURN_sofa_foot_{i}", 0.032, 0.08, (fx, 0.04, fz), mat("wood_dark"), verts=8, r_top=0.024)
    box("FURN_pillow_1", (0.38, 0.32, 0.12), (-2.15, 0.66, 3.38), mat("pillow_orange"), bevel=0.055, seg=3, rot=(0.35, 0.0, -0.18))
    box("FURN_pillow_2", (0.38, 0.32, 0.12), (-0.55, 0.66, 3.38), mat("pillow_yellow"), bevel=0.055, seg=3, rot=(0.35, 0.0, 0.15))
    # Folded knit throw at the chaise's north end
    box("FURN_sofa_throw", (0.64, 0.07, 0.28), (-1.96, 0.505, 2.04), mat("knit"), bevel=0.03, seg=2)
    box("FURN_sofa_throw_stripe", (0.65, 0.072, 0.05), (-1.96, 0.506, 1.99), mat("knit_stripe"), bevel=0.02, seg=1)

    # --- Coffee table (top surface y=0.375 for PROP_shared_qq_phone) ---
    box("FURN_coffee_table", (1.1, 0.05, 0.62), (-0.9, 0.35, 2.06), mat("oak_light"), bevel=0.02)
    box("FURN_coffee_table_shelf", (0.96, 0.03, 0.5), (-0.9, 0.12, 2.06), mat("wood_mid"), bevel=0.01, seg=1)
    for i, (lx, lz) in enumerate([(-1.4, 1.8), (-0.4, 1.8), (-1.4, 2.32), (-0.4, 2.32)]):
        cyl(f"FURN_table_leg_{i}", 0.022, 0.33, (lx, 0.165, lz), mat("wood_dark"), verts=8, r_top=0.03)

    # --- Floor lamp behind the sofa's west end (LAMP_SHADE_living is an anchor) ---
    cyl("FURN_living_lamp_base", 0.14, 0.03, (-2.85, 0.015, 4.15), mat("metal_dark"), verts=16, bevel=0.008)
    cyl("FURN_living_lamp_pole", 0.016, 1.32, (-2.85, 0.68, 4.15), mat("metal_dark"), verts=8)
    shade = cyl("LAMP_SHADE_living_new", 0.19, 0.26, (-2.85, 1.45, 4.15), mat("lamp_shade", emissive="#ffcf8a", emissive_strength=0.0),
                verts=16, r_top=0.12, col="03_Interactive")
    del shade["lp_room"]  # anchors are swapped, never bulk-deleted
    adopt("LAMP_SHADE_living", shade)

    # --- Rolling whiteboard in the NE corner, facing south (BOARD_living anchor itself untouched) ---
    box("FURN_board_frame", (1.3, 0.72, 0.05), (1.55, 1.3, 0.22), mat("wood_mid"), bevel=0.015)
    box("FURN_board_tray", (0.9, 0.03, 0.08), (1.55, 0.95, 0.27), mat("wood_mid"), bevel=0.008, seg=1)
    for i, lx in enumerate((0.95, 2.15)):
        cyl(f"FURN_board_leg_{i}", 0.02, 1.0, (lx, 0.52, 0.22), mat("metal_dark"), verts=8)
        box(f"FURN_board_foot_{i}", (0.05, 0.04, 0.42), (lx, 0.04, 0.22), mat("metal_dark"), bevel=0.01, seg=1)
        for j, fz in enumerate((0.04, 0.4)):
            cyl(f"FURN_board_caster_{i}{j}", 0.022, 0.03, (lx, 0.022, fz), mat("tv_body"), verts=8, rot=(0, math.pi / 2, 0))
    for i, (px, key) in enumerate(((1.35, "pillow_orange"), (1.45, "can_teal"), (1.55, "snack_red"))):
        cyl(f"DECO_board_marker_{i}", 0.008, 0.11, (px, 0.975, 0.27), mat(key), verts=6, rot=(0, math.pi / 2, 0))

    # --- Dining: round table + 4 chairs (backs face away from the table) + fruit bowl ---
    cyl("FURN_dining_table", 0.45, 0.04, (1.15, 0.74, 3.55), mat("oak_light"), verts=24, bevel=0.012)
    cyl("FURN_dining_table_leg", 0.05, 0.7, (1.15, 0.37, 3.55), mat("wood_dark"), verts=10)
    cyl("FURN_dining_table_base", 0.24, 0.03, (1.15, 0.015, 3.55), mat("wood_dark"), verts=16, bevel=0.008)
    for side, cx, cz, bx, bz, bw, bd in (
        ("n", 1.15, 2.93, 0.0, -0.18, 0.4, 0.04),
        ("s", 1.15, 4.17, 0.0, 0.18, 0.4, 0.04),
        ("w", 0.53, 3.55, -0.18, 0.0, 0.04, 0.4),
        ("e", 1.77, 3.55, 0.18, 0.0, 0.04, 0.4),
    ):
        box(f"FURN_dining_chair_{side}_seat", (0.4, 0.05, 0.4), (cx, 0.44, cz), mat("oak_light"), bevel=0.015)
        box(f"FURN_dining_chair_{side}_back", (bw, 0.42, bd), (cx + bx, 0.68, cz + bz), mat("wood_mid"), bevel=0.012)
        for i, (lx, lz) in enumerate(((-0.16, -0.16), (0.16, -0.16), (-0.16, 0.16), (0.16, 0.16))):
            cyl(f"FURN_dining_chair_{side}_leg_{i}", 0.016, 0.42, (cx + lx, 0.21, cz + lz), mat("wood_dark"), verts=6)
    cyl("DECO_dining_bowl", 0.11, 0.05, (1.15, 0.785, 3.55), mat("mug"), verts=12, r_top=0.14)
    for i, (fx, fz, key) in enumerate(((1.11, 3.52, "pillow_orange"), (1.2, 3.57, "snack_red"), (1.13, 3.61, "pillow_yellow"))):
        blob(f"DECO_dining_fruit_{i}", 0.045, (fx, 0.83, fz), mat(key), seed=40 + i, jitter=0.05)

    # --- Plants: beside the TV console and in the SE corner by the kitchen ---
    potted_plant("DECO_living_plant_tv", -0.2, 0.35, height=0.95, seed=7)
    potted_plant("DECO_living_plant_se", 2.0, 4.3, height=1.1, seed=11)

    # --- Clutter (visibility toggled by cleanliness at runtime) ---
    replace_clutter("CLUTTER_living_room_1", [
        lambda: box("CLT_living_1_snack", (0.17, 0.04, 0.22), (-0.65, 0.395, 2.1), mat("snack_red"), bevel=0.015, rot=(0, 0, 0.4)),
        lambda: cyl("CLT_living_1_mug", 0.04, 0.09, (-0.48, 0.42, 2.18), mat("mug"), verts=10, bevel=0.004),
    ])
    replace_clutter("CLUTTER_living_room_2", [
        lambda: cyl("CLT_living_2_can_a", 0.032, 0.12, (-0.12, 0.032, 1.42), mat("can_teal"), verts=10, rot=(math.pi / 2, 0, 0.7)),
        lambda: cyl("CLT_living_2_can_b", 0.032, 0.12, (0.0, 0.06, 1.52), mat("can_teal"), verts=10),
        lambda: blob("CLT_living_2_paper", 0.05, (-0.2, 0.04, 1.55), mat("paper"), seed=21, jitter=0.3),
    ])
    replace_clutter("CLUTTER_living_room_3", [
        lambda: blob("CLT_living_3_shirt", 0.2, (-1.25, 0.05, 1.3), mat("cloth_pink"), scale=(1.2, 0.3, 0.9), seed=31, jitter=0.18),
        lambda: blob("CLT_living_3_hoodie", 0.16, (-1.12, 0.09, 1.37), mat("cloth_grey"), scale=(1.1, 0.4, 0.9), seed=32, jitter=0.2),
    ])


# ---------------------------------------------------------------------------
# Extra helpers for the remaining rooms
# ---------------------------------------------------------------------------
def mat_hex(name, hex_color, rough=0.85, metallic=0.0, emissive=None):
    """Material from an arbitrary hex color (resident theme colors etc.)."""
    m = bpy.data.materials.get(f"LPX_{name}") or bpy.data.materials.new(f"LPX_{name}")
    m.use_nodes = True
    bsdf = m.node_tree.nodes.get("Principled BSDF")
    bsdf.inputs["Base Color"].default_value = hex_rgba(hex_color)
    bsdf.inputs["Roughness"].default_value = rough
    bsdf.inputs["Metallic"].default_value = metallic
    if emissive:
        bsdf.inputs["Emission Color"].default_value = hex_rgba(emissive)
        bsdf.inputs["Emission Strength"].default_value = 0.0
    return m


def glass_mat(name="glass", hex_color="#a9cfe0", alpha=0.3):
    m = bpy.data.materials.get(f"LPX_{name}") or bpy.data.materials.new(f"LPX_{name}")
    m.use_nodes = True
    bsdf = m.node_tree.nodes.get("Principled BSDF")
    bsdf.inputs["Base Color"].default_value = hex_rgba(hex_color)
    bsdf.inputs["Roughness"].default_value = 0.08
    bsdf.inputs["Alpha"].default_value = alpha
    if hasattr(m, "surface_render_method"):
        m.surface_render_method = "BLENDED"
    else:
        m.blend_method = "BLEND"
    return m


def floor_vc_mat():
    m = bpy.data.materials.get("LP_floor_vc") or bpy.data.materials.new("LP_floor_vc")
    m.use_nodes = True
    nt = m.node_tree
    bsdf = nt.nodes.get("Principled BSDF")
    bsdf.inputs["Roughness"].default_value = 0.72
    if not any(n.type == "VERTEX_COLOR" for n in nt.nodes):
        vc = nt.nodes.new("ShaderNodeVertexColor")
        vc.layer_name = "Color"
        nt.links.new(vc.outputs["Color"], bsdf.inputs["Base Color"])
    return m


_LAYOUT = {}


def layout():
    """Greybox nodes by name (blender/layout.json, next to the .blend)."""
    if not _LAYOUT:
        import json
        import os
        path = bpy.path.abspath("//layout.json")
        if not os.path.exists(path):
            path = os.path.join(os.path.dirname(bpy.data.filepath), "layout.json")
        with open(path, encoding="utf-8") as f:
            for n in json.load(f)["nodes"]:
                _LAYOUT[n["name"]] = n
    return _LAYOUT


def surface_floor(name, center, size, colors, cell, pattern="planks", axis="x", gap=0.005, seed=1, col="01_Architecture"):
    """Vertex-colored floor: a slab (grout color) plus slightly inset planks/tiles on top.
    center/size are the greybox node's (three.js) AABB; pattern: planks | checker | random."""
    cx, cy, cz = center
    w, h, d = size
    x0, x1, z0, z1 = cx - w / 2, cx + w / 2, cz - d / 2, cz + d / 2
    top = cy + h / 2
    rnd = random.Random(seed)
    cols = [hex_rgba(c) for c in colors]
    bm = bmesh.new()
    bm.loops.layers.uv.new("UVMap")
    cl = bm.loops.layers.color.new("Color")
    body = bmesh.ops.create_cube(bm, size=1.0)["verts"]
    bmesh.ops.scale(bm, vec=Vector((w, d, h)), verts=body)
    bmesh.ops.translate(bm, vec=Vector((cx, -cz, top - h / 2 - 0.003)), verts=body)
    grout = tuple(c * 0.74 for c in cols[0][:3]) + (1.0,)
    for f in bm.faces:
        for lp in f.loops:
            lp[cl] = grout

    def quad(ax0, ax1, az0, az1, color):
        vs = [bm.verts.new((ax0, -az0, top)), bm.verts.new((ax1, -az0, top)),
              bm.verts.new((ax1, -az1, top)), bm.verts.new((ax0, -az1, top))]
        face = bm.faces.new(vs[::-1])
        for lp in face.loops:
            lp[cl] = color

    g = gap / 2
    if pattern == "planks":
        pw, pl = cell
        a0, a1, b0, b1 = (x0, x1, z0, z1) if axis == "x" else (z0, z1, x0, x1)
        row, b = 0, b0
        while b < b1 - 1e-4:
            bn = min(b + pw, b1)
            off = (row % 3) * pl / 3
            a, first = a0, True
            while a < a1 - 1e-4:
                seg = pl - off if (first and off > 0) else pl
                first = False
                an = min(a + seg, a1)
                c = rnd.choice(cols)
                k = rnd.uniform(0.95, 1.04)
                color = tuple(min(1.0, v * k) for v in c[:3]) + (1.0,)
                if axis == "x":
                    quad(a + g, an - g, b + g, bn - g, color)
                else:
                    quad(b + g, bn - g, a + g, an - g, color)
                a = an
            b, row = bn, row + 1
    else:
        tw, td = cell
        i, z = 0, z0
        while z < z1 - 1e-4:
            zn = min(z + td, z1)
            j, x = 0, x0
            while x < x1 - 1e-4:
                xn = min(x + tw, x1)
                c = cols[(i + j) % len(cols)] if pattern == "checker" else rnd.choice(cols)
                quad(x + g, xn - g, z + g, zn - g, c)
                x, j = xn, j + 1
            z, i = zn, i + 1
    obj = _new_mesh_obj(name, bm)
    return _finish(obj, floor_vc_mat(), col, smooth=False)


def floor_from_layout(node_name, colors, cell, pattern="planks", axis="x", seed=1):
    n = layout()[node_name]
    adopt(node_name, surface_floor(node_name + "__new", n["center"], n["size"], colors, cell, pattern, axis, seed=seed))


def anchor_shade(name, r, h, center, r_top):
    """Lamp shade anchor (LAMP_SHADE_*): emissive cone swapped into the anchor object."""
    shade = cyl(name + "__new", r, h, center, mat("lamp_shade", emissive="#ffcf8a", emissive_strength=0.0),
                verts=14, r_top=r_top, col="03_Interactive")
    del shade["lp_room"]
    return adopt(name, shade)


def office_chair(prefix, x, z, seat_key, back_side=1):
    """Swivel chair; back_side=+1 puts the backrest on the +Z side (sitter faces -Z)."""
    cyl(f"{prefix}_base", 0.24, 0.03, (x, 0.05, z), mat("black"), verts=10)
    cyl(f"{prefix}_post", 0.025, 0.34, (x, 0.24, z), mat("steel"), verts=8)
    box(f"{prefix}_seat", (0.46, 0.08, 0.44), (x, 0.44, z), mat(seat_key), bevel=0.035, seg=2)
    box(f"{prefix}_back", (0.44, 0.48, 0.06), (x, 0.74, z + back_side * 0.21), mat(seat_key), bevel=0.03, seg=2,
        rot=(back_side * 0.12, 0.0, 0.0))


# ---------------------------------------------------------------------------
# Architecture: walls / caps / trims / glass rebuilt from layout.json, room floors
# ---------------------------------------------------------------------------
def build_architecture():
    for name, n in layout().items():
        if n["kind"] != "mesh":
            continue
        if name.startswith("WALL_balcony_glass"):
            m, bev = glass_mat(), 0.004
        elif name.startswith("WALL_balcony_frame"):
            m, bev = mat("metal_dark"), 0.01
        elif name in ("WALL_north_outer", "WALL_west_outer"):
            m, bev = mat("wall_outer"), 0.01
        elif name.startswith("WALL_"):
            m, bev = mat("wall"), 0.008
        elif name.startswith("TRIM_cap_"):
            m, bev = mat("wood_mid"), 0.008
        elif name.startswith("TRIM_"):
            m, bev = mat("wood_dark"), 0.006
        else:
            continue
        adopt(name, box(name + "__new", tuple(n["size"]), tuple(n["center"]), m, bevel=bev, seg=1, col="01_Architecture"))

    floor_from_layout("FLOOR_hall", ["#ead9c2", "#e3d0b6", "#efe0cb"], (0.18, 1.0), seed=11)
    floor_from_layout("FLOOR_study", ["#d9bf9f", "#cfb391", "#e0c8a9"], (0.16, 0.9), seed=12)
    floor_from_layout("FLOOR_kitchen", ["#f3efe6", "#d9d3c7"], (0.3, 0.3), pattern="checker", seed=13)
    floor_from_layout("FLOOR_bath", ["#dbe8ee", "#e8f1f4", "#cfe0e8"], (0.2, 0.2), pattern="random", seed=14)
    floor_from_layout("FLOOR_balcony", ["#b9ad9c", "#a99d8c", "#c4b8a6"], (0.14, 1.5), axis="z", seed=15)


# ---------------------------------------------------------------------------
# Bedrooms: one builder per resident, themed with their color
# ---------------------------------------------------------------------------
BEDROOMS = {
    "claude_a": dict(x=-4.125, main="#e8834a", accent="#f4c095", wall="#f9e7d8",
                     floor=["#ecd5bd", "#e5cbb0", "#f0dcc6"]),
    "claude_b": dict(x=-1.375, main="#7c6ee6", accent="#c2b8f5", wall="#ece7f8",
                     floor=["#e2d9ee", "#d8cee8", "#e8e0f2"]),
    "gemini_c": dict(x=1.375, main="#4c9aff", accent="#a6d1ff", wall="#e4eff9",
                     floor=["#d8e5f1", "#cddcec", "#e0ebf5"]),
    "deepseek_d": dict(x=4.125, main="#36c2a8", accent="#9ee8da", wall="#e1f4ed",
                       floor=["#d6eae1", "#cbe2d7", "#def0e8"]),
}


def make_bedroom_builder(bid):
    def build():
        t = BEDROOMS[bid]
        bx = t["x"]
        bxm = bx - 0.52
        letter = bid[-1]
        remove_objects(lambda o: o.get("lp_room") is None and o.name.startswith("FURN_") and bid in o.name)
        main = mat_hex(f"{bid}_main", t["main"], 0.95)
        accent = mat_hex(f"{bid}_accent", t["accent"], 0.9)
        floor_from_layout(f"FLOOR_bed_{letter}", t["floor"], (0.16, 1.0), seed=ord(letter))

        # Accent-painted north wall + framed art above the bed
        box(f"DECO_{bid}_accent_wall", (2.55, 2.28, 0.006), (bx, 1.24, -4.457), mat_hex(f"{bid}_wall", t["wall"], 0.95), bevel=0.0)
        box(f"DECO_{bid}_art_frame", (0.62, 0.46, 0.025), (bxm, 1.45, -4.44), mat("wood_dark"), bevel=0.006, seg=1)
        box(f"DECO_{bid}_art_canvas", (0.54, 0.38, 0.006), (bxm, 1.45, -4.425), mat("paper"), bevel=0.0)
        cyl(f"DECO_{bid}_art_circle", 0.1, 0.006, (bxm - 0.1, 1.48, -4.42), main, verts=16, rot=(math.pi / 2, 0, 0))
        box(f"DECO_{bid}_art_bar", (0.16, 0.22, 0.006), (bxm + 0.13, 1.42, -4.419), accent, bevel=0.0)

        # Bed
        box(f"FURN_bed_frame_{bid}", (1.26, 0.22, 1.92), (bxm, 0.15, -3.35), mat("wood_mid"), bevel=0.03)
        for i, (lx, lz) in enumerate(((-0.56, -0.88), (0.56, -0.88), (-0.56, 0.88), (0.56, 0.88))):
            cyl(f"FURN_bed_leg_{bid}_{i}", 0.03, 0.06, (bxm + lx, 0.03, -3.35 + lz), mat("wood_dark"), verts=8)
        box(f"FURN_bed_head_{bid}", (1.32, 0.82, 0.08), (bxm, 0.45, -4.36), mat("wood_mid"), bevel=0.04, seg=3)
        box(f"FURN_bed_head_pad_{bid}", (1.14, 0.46, 0.05), (bxm, 0.62, -4.31), accent, bevel=0.04, seg=3)
        box(f"FURN_bed_mattress_{bid}", (1.18, 0.16, 1.84), (bxm, 0.34, -3.35), mat("mug"), bevel=0.05, seg=3)
        box(f"FURN_bed_duvet_{bid}", (1.24, 0.1, 1.28), (bxm, 0.45, -2.98), main, bevel=0.05, seg=3)
        box(f"FURN_bed_duvet_fold_{bid}", (1.25, 0.06, 0.22), (bxm, 0.5, -3.55), accent, bevel=0.03, seg=2)
        for i, dx in enumerate((-0.27, 0.27)):
            box(f"FURN_bed_pillow_{bid}_{i}", (0.5, 0.13, 0.32), (bxm + dx, 0.48, -4.04), mat("mug"), bevel=0.06, seg=3,
                rot=(-0.2, 0.0, 0.05 if i else -0.05))
        # Slippers by the bed
        for i, sx in enumerate((0.05, 0.17)):
            blob(f"DECO_{bid}_slipper_{i}", 0.06, (bx + sx, 0.025, -2.25), accent, scale=(0.8, 0.35, 1.6), seed=60 + i, jitter=0.05)

        # Nightstand + bedside lamp (LAMP_SHADE_* anchor)
        nx = bx + 0.56
        box(f"FURN_nightstand_{bid}", (0.48, 0.46, 0.44), (nx, 0.25, -4.0), accent, bevel=0.03)
        box(f"FURN_nightstand_drawer_{bid}", (0.4, 0.14, 0.01), (nx, 0.34, -3.776), mat("wardrobe_door"), bevel=0.004, seg=1)
        cyl(f"FURN_nightstand_knob_{bid}", 0.018, 0.02, (nx, 0.34, -3.765), mat("metal_dark"), verts=8, rot=(math.pi / 2, 0, 0))
        cyl(f"FURN_bedlamp_base_{bid}", 0.07, 0.04, (nx, 0.5, -4.0), mat("wood_dark"), verts=12)
        cyl(f"FURN_bedlamp_stem_{bid}", 0.012, 0.1, (nx, 0.57, -4.0), mat("metal_dark"), verts=6)
        anchor_shade(f"LAMP_SHADE_{bid}", 0.12, 0.16, (nx, 0.66, -4.0), r_top=0.08)

        # Wardrobe in the NE corner
        wx = bx + 1.08
        box(f"FURN_wardrobe_{bid}", (0.48, 1.9, 1.1), (wx, 0.97, -3.86), mat("wardrobe"), bevel=0.02)
        for i, dz in enumerate((-0.27, 0.27)):
            box(f"FURN_wardrobe_door_{bid}_{i}", (0.012, 1.74, 0.5), (wx - 0.246, 0.98, -3.86 + dz), mat("wardrobe_door"), bevel=0.004, seg=1)
            box(f"FURN_wardrobe_handle_{bid}_{i}", (0.02, 0.18, 0.025), (wx - 0.258, 1.0, -3.86 + dz * 0.2), accent, bevel=0.006, seg=1)
        box(f"DECO_{bid}_storage_box", (0.38, 0.18, 0.4), (wx, 2.01, -3.95), main, bevel=0.02)

        # Personal desk corner (east wall): desk, chair facing east, themed items
        dxc = bx + 1.1
        box(f"FURN_desk_{bid}", (0.46, 0.04, 0.92), (dxc, 0.74, -2.75), mat("oak_light"), bevel=0.012)
        for side, lz in (("n", -3.17), ("s", -2.33)):
            box(f"FURN_desk_leg_{bid}_{side}", (0.42, 0.72, 0.03), (dxc, 0.36, lz), mat("wood_mid"), bevel=0.008, seg=1)
        box(f"FURN_desk_item_{bid}", (0.22, 0.02, 0.3), (dxc, 0.77, -2.9), main, bevel=0.006, seg=1)
        cyl(f"DECO_{bid}_pencil_cup", 0.035, 0.09, (dxc + 0.08, 0.805, -3.12), accent, verts=10)
        cyl(f"DECO_{bid}_mini_pot", 0.04, 0.06, (dxc - 0.08, 0.79, -3.12), mat("terracotta"), verts=8)
        blob(f"DECO_{bid}_mini_plant", 0.05, (dxc - 0.08, 0.85, -3.12), mat("leaf_light"), seed=70, jitter=0.15)
        cx_ = bx + 0.62
        box(f"FURN_desk_chair_{bid}_seat", (0.4, 0.05, 0.4), (cx_, 0.44, -2.75), accent, bevel=0.02)
        box(f"FURN_desk_chair_{bid}_back", (0.04, 0.42, 0.38), (cx_ - 0.18, 0.68, -2.75), main, bevel=0.015)
        for i, (lx, lz) in enumerate(((-0.16, -0.16), (0.16, -0.16), (-0.16, 0.16), (0.16, 0.16))):
            cyl(f"FURN_desk_chair_{bid}_leg_{i}", 0.016, 0.42, (cx_ + lx, 0.21, -2.75 + lz), mat("wood_dark"), verts=6)

        # Rug between bed, door and desk
        box(f"FURN_bed_rug_{bid}", (1.35, 0.012, 1.1), (bx + 0.075, 0.016, -2.45), accent, bevel=0.006, seg=1)
        box(f"FURN_bed_rug_inner_{bid}", (1.15, 0.014, 0.9), (bx + 0.075, 0.018, -2.45), mat("rug"), bevel=0.006, seg=1)
    return build


# ---------------------------------------------------------------------------
# Study
# ---------------------------------------------------------------------------
def build_study():
    remove_placeholders(["FURN_desk_tieba", "FURN_desk_host", "FURN_monitor_", "FURN_chair_tieba", "FURN_chair_host",
                         "FURN_bookshelf", "FURN_book_"])
    # Desks along the corridor wall
    box("FURN_desk_tieba_top", (1.04, 0.05, 0.66), (3.82, 0.735, 0.4), mat("oak_light"), bevel=0.015)
    box("FURN_desk_host_top", (1.1, 0.05, 0.7), (4.97, 0.735, 0.4), mat("walnut"), bevel=0.015)
    for name, x, d in (("tieba_l", 3.35, 0.58), ("tieba_r", 4.29, 0.58), ("host_l", 4.47, 0.62), ("host_r", 5.47, 0.62)):
        box(f"FURN_desk_{name}_leg", (0.05, 0.7, d), (x, 0.355, 0.4), mat("metal_dark"), bevel=0.01, seg=1)
    # Monitors (SCREEN_* anchors untouched; they get canvas textures at runtime)
    for prefix, x, w, h, y, z in (("tieba", 3.82, 0.68, 0.42, 1.04, 0.2), ("host", 4.97, 0.84, 0.48, 1.07, 0.18)):
        box(f"FURN_monitor_{prefix}_back", (w, h, 0.04), (x, y, z), mat("tv_body"), bevel=0.015)
        box(f"FURN_monitor_{prefix}_neck", (0.06, 0.2, 0.04), (x, 0.86, z - 0.04), mat("tv_body"), bevel=0.01, seg=1)
        box(f"FURN_monitor_{prefix}_foot", (0.24, 0.015, 0.16), (x, 0.768, z - 0.02), mat("tv_body"), bevel=0.006, seg=1)
    # Host rig: keyboard, mouse, tower with LED strip, headphones stand
    box("FURN_host_keyboard", (0.44, 0.02, 0.14), (4.92, 0.77, 0.56), mat("black"), bevel=0.006, seg=1)
    box("FURN_host_mouse", (0.06, 0.025, 0.1), (5.25, 0.772, 0.56), mat("black"), bevel=0.012)
    box("FURN_host_tower", (0.2, 0.44, 0.42), (5.3, 0.22, 0.42), mat("black"), bevel=0.015)
    box("FURN_host_tower_led", (0.006, 0.36, 0.02), (5.197, 0.24, 0.62), mat("led", emissive="#3ee0c8", emissive_strength=1.5), bevel=0.0)
    cyl("DECO_study_energy_can", 0.03, 0.11, (4.45, 0.815, 0.25), mat("can_teal"), verts=10)
    # Tieba desk: mug + desk lamp
    cyl("DECO_study_mug", 0.04, 0.09, (4.15, 0.805, 0.25), mat("mug"), verts=10)
    cyl("FURN_study_desklamp_base", 0.06, 0.02, (3.45, 0.77, 0.22), mat("metal_dark"), verts=10)
    box("FURN_study_desklamp_arm", (0.02, 0.36, 0.02), (3.45, 0.95, 0.26), mat("metal_dark"), bevel=0.0, rot=(-0.35, 0, 0))
    cyl("FURN_study_desklamp_head", 0.07, 0.08, (3.45, 1.12, 0.33), mat("pillow_yellow"), verts=10, r_top=0.03, rot=(0.6, 0, 0))
    # Chairs (sitters face north toward the screens)
    office_chair("FURN_chair_tieba", 3.82, 0.9, "chair_grey", back_side=1)
    office_chair("FURN_chair_host", 4.97, 0.92, "chair_dark", back_side=1)
    box("FURN_chair_host_stripe", (0.1, 0.46, 0.065), (4.97, 0.74, 1.13), mat("led"), bevel=0.01, rot=(0.12, 0, 0))
    # Low bookshelf against the study/kitchen cut wall, books facing south
    box("FURN_bookshelf", (1.0, 1.0, 0.3), (5.0, 0.5, 1.78), mat("wood_mid"), bevel=0.012)
    for i, sy in enumerate((0.36, 0.68)):
        box(f"FURN_bookshelf_shelf_{i}", (0.94, 0.02, 0.28), (5.0, sy, 1.77), mat("wood_dark"), bevel=0.0)
    rnd = random.Random(5)
    book_keys = ["pillow_orange", "can_teal", "snack_red", "pillow_yellow", "sofa", "plant_pink", "leaf"]
    for shelf, base_y in enumerate((0.05, 0.38, 0.7)):
        x = 4.56
        k = 0
        while x < 5.38:
            bw = rnd.uniform(0.04, 0.07)
            bh = rnd.uniform(0.18, 0.26)
            box(f"FURN_book_{shelf}_{k}", (bw, bh, 0.2), (x + bw / 2, base_y + bh / 2, 1.73), mat(rnd.choice(book_keys)), bevel=0.004, seg=1)
            x += bw + 0.006
            k += 1
            if shelf == 2 and k > 6:
                break
    potted_plant("DECO_study_plant", 5.25, 1.78 + 0.0, height=0.55, seed=23)
    for obj in [o for o in bpy.data.objects if o.name.startswith("DECO_study_plant")]:
        obj.location.z += 1.0  # sit on top of the bookshelf (Blender Z = three.js Y)

    replace_clutter("CLUTTER_study_1", [
        lambda: box("CLT_study_1_papers", (0.22, 0.02, 0.28), (4.15, 0.775, 0.55), mat("paper"), bevel=0.004, seg=1, rot=(0, 0, 0.3)),
        lambda: cyl("CLT_study_1_can", 0.03, 0.11, (4.2, 0.82, 0.42), mat("snack_red"), verts=10),
    ])
    replace_clutter("CLUTTER_study_2", [
        lambda: box("CLT_study_2_box", (0.34, 0.22, 0.26), (3.6, 0.11, 1.7), mat("cardboard"), bevel=0.01, rot=(0, 0, 0.2)),
    ])
    replace_clutter("CLUTTER_study_3", [
        lambda: blob("CLT_study_3_paper_a", 0.05, (2.5, 0.05, 1.75), mat("paper"), seed=81, jitter=0.3),
        lambda: blob("CLT_study_3_paper_b", 0.045, (2.62, 0.045, 1.68), mat("paper"), seed=82, jitter=0.3),
    ])


# ---------------------------------------------------------------------------
# Kitchen
# ---------------------------------------------------------------------------
def build_kitchen():
    remove_placeholders(["FURN_fridge", "FURN_counter", "FURN_sink", "FURN_stove", "FURN_coffee_machine"])
    # Fridge (west end, door faces south)
    box("FURN_fridge", (0.82, 1.82, 0.76), (2.66, 0.91, 2.45), mat("appliance"), bevel=0.05, seg=3)
    box("FURN_fridge_door_top", (0.76, 0.56, 0.012), (2.66, 1.48, 2.836), mat("appliance"), bevel=0.005, seg=1)
    box("FURN_fridge_door_low", (0.76, 1.16, 0.012), (2.66, 0.6, 2.836), mat("appliance"), bevel=0.005, seg=1)
    for i, (y, h) in enumerate(((1.4, 0.36), (0.8, 0.42))):
        box(f"FURN_fridge_handle_{i + 1}", (0.03, h, 0.03), (2.98, y, 2.86), mat("steel"), bevel=0.01, seg=1)
    for i, (mx, my, key) in enumerate(((2.5, 1.55, "pillow_orange"), (2.62, 1.42, "can_teal"), (2.45, 1.0, "paper"))):
        box(f"DECO_fridge_note_{i}", (0.09, 0.09, 0.006), (mx, my, 2.846), mat(key), bevel=0.0, rot=(0, 0.08 * (i - 1), 0))
    # L-counter: sage base cabinets, light stone top
    box("FURN_counter", (2.45, 0.8, 0.58), (4.325, 0.42, 2.36), mat("cabinet"), bevel=0.012)
    box("FURN_counter_top", (2.49, 0.05, 0.64), (4.325, 0.845, 2.37), mat("counter_top"), bevel=0.01)
    for i in range(4):
        x = 3.21 + i * 0.6
        box(f"FURN_counter_door_{i}", (0.56, 0.66, 0.012), (x, 0.43, 2.656), mat("cabinet_door"), bevel=0.004, seg=1)
        box(f"FURN_counter_handle_{i}", (0.14, 0.02, 0.02), (x, 0.7, 2.668), mat("steel"), bevel=0.005, seg=1)
    box("FURN_counter_east", (0.58, 0.8, 1.23), (5.25, 0.42, 3.285), mat("cabinet"), bevel=0.012)
    box("FURN_counter_east_top", (0.64, 0.05, 1.27), (5.25, 0.845, 3.285), mat("counter_top"), bevel=0.01)
    for i, z in enumerate((2.97, 3.57)):
        box(f"FURN_counter_east_door_{i}", (0.012, 0.66, 0.56), (4.956, 0.43, z), mat("cabinet_door"), bevel=0.004, seg=1)
        box(f"FURN_counter_east_handle_{i}", (0.02, 0.02, 0.14), (4.944, 0.7, z), mat("steel"), bevel=0.005, seg=1)
    # Sink + faucet, stove + pot, coffee machine, kettle, cutting board
    box("FURN_sink", (0.5, 0.012, 0.36), (3.6, 0.872, 2.36), mat("steel"), bevel=0.0)
    cyl("FURN_faucet_post", 0.02, 0.22, (3.6, 0.98, 2.15), mat("steel"), verts=8)
    box("FURN_faucet_spout", (0.03, 0.03, 0.16), (3.6, 1.08, 2.22), mat("steel"), bevel=0.008, seg=1)
    box("FURN_stove", (0.48, 0.012, 0.5), (5.25, 0.874, 3.3), mat("black"), bevel=0.0)
    for i, sz in enumerate((3.18, 3.42)):
        cyl(f"FURN_stove_ring_{i}", 0.09, 0.004, (5.25, 0.881, sz), mat("metal_dark"), verts=16)
    cyl("DECO_kitchen_pot", 0.1, 0.12, (5.25, 0.94, 3.18), mat("snack_red"), verts=14)
    box("FURN_coffee_machine", (0.32, 0.38, 0.3), (4.1, 1.06, 2.27), mat("black"), bevel=0.03, seg=2)
    box("FURN_coffee_machine_tray", (0.2, 0.02, 0.1), (4.1, 0.885, 2.43), mat("steel"), bevel=0.005, seg=1)
    cyl("DECO_kitchen_coffee_cup", 0.035, 0.07, (4.1, 0.93, 2.43), mat("mug"), verts=10)
    cyl("DECO_kitchen_kettle", 0.08, 0.18, (4.7, 0.96, 2.32), mat("pillow_yellow"), verts=12, r_top=0.06)
    box("DECO_kitchen_board", (0.34, 0.02, 0.22), (3.15, 0.88, 2.4), mat("oak_light"), bevel=0.008, seg=1, rot=(0, 0, 0.1))
    for i, (jx, key) in enumerate(((5.45, "snack_red"), (5.45, "leaf"), (5.45, "pillow_orange"))):
        cyl(f"DECO_kitchen_jar_{i}", 0.03, 0.09, (jx, 0.915, 3.75 + i * 0.08), mat(key), verts=8)
    cyl("FURN_kitchen_bin", 0.14, 0.36, (5.35, 0.18, 4.28), mat("steel"), verts=12)

    replace_clutter("CLUTTER_kitchen_1", [
        lambda: cyl("CLT_kitchen_1_plates", 0.11, 0.05, (3.25, 0.895, 2.35), mat("mug"), verts=14),
        lambda: cyl("CLT_kitchen_1_bowl", 0.07, 0.05, (3.3, 0.94, 2.33), mat("can_teal"), verts=12, r_top=0.09),
    ])
    replace_clutter("CLUTTER_kitchen_2", [
        lambda: blob("CLT_kitchen_2_trashbag", 0.16, (3.0, 0.15, 4.25), mat("trash"), scale=(1.0, 1.1, 1.0), seed=91, jitter=0.12),
    ])
    replace_clutter("CLUTTER_kitchen_3", [
        lambda: box("CLT_kitchen_3_takeout", (0.2, 0.12, 0.16), (4.6, 0.06, 4.25), mat("paper"), bevel=0.01, rot=(0, 0, 0.5)),
        lambda: box("CLT_kitchen_3_bag", (0.18, 0.24, 0.1), (4.78, 0.12, 4.32), mat("cardboard"), bevel=0.008, rot=(0, 0, -0.3)),
    ])


# ---------------------------------------------------------------------------
# Bathroom (decorative), balcony, corridor + entrance
# ---------------------------------------------------------------------------
def build_bathroom():
    remove_placeholders(["FURN_bath_"])
    box("FURN_bath_shower_tray", (0.88, 0.06, 0.84), (-5.0, 0.03, 1.1), mat("ceramic"), bevel=0.02)
    cyl("FURN_bath_shower_drain", 0.04, 0.004, (-5.0, 0.062, 1.1), mat("steel"), verts=10)
    box("FURN_bath_shower_glass", (0.02, 1.9, 0.84), (-4.55, 1.0, 1.1), glass_mat("shower_glass", "#cfe6ef", 0.25), bevel=0.003, seg=1)
    box("FURN_bath_shower_glass_frame", (0.03, 0.03, 0.84), (-4.55, 1.95, 1.1), mat("steel"), bevel=0.005, seg=1)
    cyl("FURN_bath_shower_pole", 0.015, 1.9, (-5.4, 0.95, 1.1), mat("steel"), verts=8)
    cyl("FURN_bath_shower_head", 0.08, 0.025, (-5.3, 1.88, 1.1), mat("steel"), verts=12)
    box("FURN_bath_vanity", (0.7, 0.76, 0.42), (-4.0, 0.38, 1.34), mat("wood_mid"), bevel=0.015)
    box("FURN_bath_vanity_top", (0.74, 0.04, 0.46), (-4.0, 0.78, 1.33), mat("counter_top"), bevel=0.008)
    cyl("FURN_bath_basin", 0.15, 0.06, (-4.0, 0.83, 1.3), mat("ceramic"), verts=16, r_top=0.17, bevel=0.01)
    cyl("FURN_bath_faucet", 0.015, 0.14, (-4.0, 0.87, 1.47), mat("steel"), verts=8)
    cyl("DECO_bath_cup", 0.03, 0.08, (-3.75, 0.84, 1.42), mat("can_teal"), verts=8)
    box("FURN_bath_toilet", (0.5, 0.34, 0.36), (-3.58, 0.17, 0.55), mat("ceramic"), bevel=0.1, seg=3)
    box("FURN_bath_toilet_seat", (0.46, 0.04, 0.36), (-3.58, 0.36, 0.55), mat("ceramic"), bevel=0.015)
    box("FURN_bath_toilet_tank", (0.18, 0.36, 0.42), (-3.34, 0.58, 0.55), mat("ceramic"), bevel=0.04)
    box("DECO_bath_mat", (0.5, 0.012, 0.34), (-4.25, 0.028, 0.62), mat("mat_teal"), bevel=0.006, seg=1)
    box("DECO_bath_towel", (0.36, 0.42, 0.04), (-4.55, 0.85, 0.66), mat("towel"), bevel=0.012, seg=1)
    cyl("DECO_bath_laundry_basket", 0.14, 0.32, (-5.15, 0.16, 0.38), mat("rattan"), verts=12, r_top=0.16)


def build_balcony():
    remove_placeholders(["FURN_planter_box", "PLANT_pot_", "FURN_balcony_"])
    # Wooden planter with terracotta pots; PLANT_stage_* anchors become sprout -> bush -> flowering
    box("FURN_planter_box", (1.54, 0.4, 0.55), (-4.45, 0.2, 3.9), mat("wood_mid"), bevel=0.015)
    for i in range(5):
        box(f"FURN_planter_slat_{i}", (1.56, 0.012, 0.57), (-4.45, 0.06 + i * 0.075, 3.9), mat("wood_dark"), bevel=0.0)
    box("FURN_planter_soil", (1.48, 0.01, 0.49), (-4.45, 0.405, 3.9), mat("soil"), bevel=0.0)
    for i, (px, r) in enumerate(((-4.75, 0.11), (-4.35, 0.13), (-3.95, 0.11))):
        cyl(f"PLANT_pot_{i + 1}", r, 0.18, (px, 0.5, 3.9), mat("terracotta"), verts=12, r_top=r + 0.02, bevel=0.01)

    def stage(name, builder, extras):
        obj = builder()
        del obj["lp_room"]
        anchor = adopt(name, obj)
        for build in extras:
            child = build()
            parent_keep_world(child, anchor)
        return anchor

    stage("PLANT_stage_1", lambda: blob("PLANT_stage_1__new", 0.06, (-4.75, 0.66, 3.9), mat("sprout"), scale=(1, 1.4, 1), seed=101, col="03_Interactive"),
          [lambda: blob("DECO_stage1_leaf", 0.05, (-4.71, 0.7, 3.9), mat("sprout"), scale=(1.3, 0.5, 0.8), seed=102)])
    stage("PLANT_stage_2", lambda: blob("PLANT_stage_2__new", 0.16, (-4.35, 0.82, 3.9), mat("leaf"), scale=(1.0, 1.15, 1.0), seed=103, col="03_Interactive"),
          [lambda: blob("DECO_stage2_leaf_a", 0.11, (-4.27, 0.92, 3.86), mat("leaf_light"), seed=104),
           lambda: blob("DECO_stage2_leaf_b", 0.1, (-4.43, 0.9, 3.95), mat("leaf_light"), seed=105)])
    stage("PLANT_stage_3", lambda: blob("PLANT_stage_3__new", 0.12, (-3.95, 0.76, 3.9), mat("leaf"), seed=106, col="03_Interactive"),
          [lambda: blob("DECO_stage3_flower_a", 0.055, (-3.92, 0.88, 3.88), mat("plant_pink"), seed=107),
           lambda: blob("DECO_stage3_flower_b", 0.05, (-4.02, 0.85, 3.94), mat("plant_pink"), seed=108),
           lambda: blob("DECO_stage3_flower_c", 0.045, (-3.88, 0.82, 3.96), mat("pillow_yellow"), seed=109)])

    # Lounge chair (seat top y=0.44 for WP_balcony_chair), back on the west side
    box("FURN_balcony_chair", (0.68, 0.3, 0.68), (-4.5, 0.15, 2.4), mat("rattan"), bevel=0.05, seg=2)
    box("FURN_balcony_chair_cushion", (0.6, 0.1, 0.6), (-4.5, 0.36, 2.4), mat("cushion_cream"), bevel=0.04, seg=3)
    box("FURN_balcony_chair_back", (0.12, 0.42, 0.64), (-4.78, 0.55, 2.4), mat("rattan"), bevel=0.05, seg=2, rot=(0, -0.2, 0))
    box("FURN_balcony_chair_pillow", (0.08, 0.26, 0.36), (-4.68, 0.55, 2.4), mat("pillow_yellow"), bevel=0.035, seg=2, rot=(0, -0.2, 0))
    cyl("FURN_balcony_side_table", 0.19, 0.04, (-5.1, 0.43, 2.4), mat("wood_mid"), verts=16, bevel=0.01)
    cyl("FURN_balcony_side_table_leg", 0.03, 0.41, (-5.1, 0.205, 2.4), mat("metal_dark"), verts=8)
    cyl("DECO_balcony_teacup", 0.035, 0.05, (-5.08, 0.475, 2.42), mat("mug"), verts=10)
    # Railing along the open south edge
    for i in range(9):
        cyl(f"FURN_balcony_rail_post_{i}", 0.012, 0.9, (-5.42 + i * 0.275, 0.45, 4.53), mat("metal_dark"), verts=6)
    box("FURN_balcony_rail_top", (2.24, 0.03, 0.05), (-4.32, 0.91, 4.53), mat("wood_mid"), bevel=0.008, seg=1)
    # Lantern in the corner
    box("DECO_balcony_lantern", (0.14, 0.22, 0.14), (-5.3, 0.11, 4.35), glass_mat("lantern", "#ffd9a0", 0.6), bevel=0.01)


def build_corridor():
    remove_placeholders(["FURN_entry_", "FURN_shoe_cabinet", "FURN_doormat"])
    # Long striped runner down the corridor
    box("DECO_hall_runner", (7.6, 0.012, 0.62), (0.4, 0.026, -0.65), mat("rug"), bevel=0.006, seg=1)
    for i, z in enumerate((-0.92, -0.38)):
        box(f"DECO_hall_runner_stripe_{i}", (7.6, 0.014, 0.05), (0.4, 0.027, z), mat("rug_border"), bevel=0.0)
    # Entrance: front door with panels and handle (faces -X into the corridor)
    box("FURN_entry_door", (0.05, 2.02, 0.98), (5.57, 1.01, -0.65), mat("door_wood"), bevel=0.012)
    for i, y in enumerate((1.45, 0.6)):
        box(f"FURN_entry_door_panel_{i}", (0.012, 0.62 if i == 0 else 0.72, 0.7), (5.54, y, -0.65), mat("wood_mid"), bevel=0.006, seg=1)
    cyl("FURN_entry_door_handle", 0.022, 0.12, (5.52, 1.0, -0.32), mat("steel"), verts=8, rot=(0, math.pi / 2, 0))
    box("FURN_entry_door_number", (0.006, 0.08, 0.14), (5.54, 1.82, -0.65), mat("pillow_yellow"), bevel=0.0)
    # Shoe cabinet (doors face north into the corridor) + key bowl + small plant
    box("FURN_shoe_cabinet", (0.8, 0.88, 0.32), (5.1, 0.46, -0.25), mat("wardrobe"), bevel=0.015)
    for i, x in enumerate((4.91, 5.29)):
        box(f"FURN_shoe_cabinet_door_{i}", (0.37, 0.8, 0.012), (x, 0.46, -0.416), mat("wardrobe_door"), bevel=0.004, seg=1)
        box(f"FURN_shoe_cabinet_handle_{i}", (0.02, 0.12, 0.02), (x + (0.15 if i == 0 else -0.15), 0.6, -0.428), mat("wood_dark"), bevel=0.005, seg=1)
    cyl("DECO_entry_key_bowl", 0.07, 0.03, (4.95, 0.915, -0.25), mat("terracotta"), verts=12, r_top=0.09)
    potted_plant("DECO_entry_plant", 5.32, -0.25, height=0.45, seed=31)
    for obj in [o for o in bpy.data.objects if o.name.startswith("DECO_entry_plant")]:
        obj.location.z += 0.9  # on top of the shoe cabinet
    # Doormat, a pair of shoes, coat rack
    box("FURN_doormat", (0.5, 0.014, 0.8), (5.22, 0.027, -0.65), mat("rattan"), bevel=0.006, seg=1)
    for i, sz in enumerate((-0.85, -0.72)):
        box(f"DECO_entry_shoe_{i}", (0.24, 0.07, 0.09), (5.15, 0.06, sz), mat("snack_red"), bevel=0.03, seg=2)
    cyl("FURN_entry_coat_rack_base", 0.16, 0.03, (5.35, 0.015, -1.08), mat("wood_dark"), verts=12)
    cyl("FURN_entry_coat_rack_pole", 0.02, 1.7, (5.35, 0.86, -1.08), mat("wood_dark"), verts=8)
    blob("DECO_entry_coat", 0.14, (5.35, 1.45, -1.0), mat("sofa"), scale=(0.9, 2.0, 0.6), seed=33, jitter=0.1)
    blob("DECO_entry_scarf", 0.07, (5.33, 1.55, -1.16), mat("pillow_orange"), scale=(0.8, 2.2, 0.6), seed=34, jitter=0.1)


BEDROOM_BUILDERS = {f"bedroom_{bid}": make_bedroom_builder(bid) for bid in BEDROOMS}


BUILDERS = {
    "architecture": build_architecture,
    "living_room": build_living_room,
    **BEDROOM_BUILDERS,
    "study": build_study,
    "kitchen": build_kitchen,
    "bathroom": build_bathroom,
    "balcony": build_balcony,
    "corridor": build_corridor,
}
ALL_ROOMS = list(BUILDERS)


def run(rooms):
    for room in rooms:
        CURRENT_ROOM["id"] = room
        removed = clear_room(room)
        BUILDERS[room]()
        built = sum(1 for o in bpy.data.objects if o.get("lp_room") == room)
        print(f"[build_apartment] {room}: removed {removed}, built {built}")
    CURRENT_ROOM["id"] = None


# ---------------------------------------------------------------------------
# Entry points
# ---------------------------------------------------------------------------
if "ROOMS" in globals():
    run(globals()["ROOMS"])
elif bpy.app.background and "--" in sys.argv:
    run(sys.argv[sys.argv.index("--") + 1 :])
    bpy.ops.wm.save_mainfile()
