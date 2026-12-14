"""
Shared modeling kit for blender/build_town.py (Terrarium v2.2 town modules).

Coordinate convention: every helper takes Three.js world/local coordinates (meters, +Y up, +Z south toward the
SE camera, +X east) and converts them to Blender space (x, y, z) -> (x, -z, y) internally.

Batch  : accumulates many primitives (box / taper / cylinder / ico / custom mesh) into ONE Blender mesh object with
         several material slots. Keeps node counts, draw calls and Draco size small. `origin` is the node origin
         (pivot) in Three.js coordinates; geometry is always given in Three.js coordinates of the same space.
"""
import math
import random
import zlib

import bmesh
import bpy
from mathutils import Euler, Matrix, Vector

PALETTE = {
    "grass": ("#83ae73", 0.92),
    "grass_light": ("#98bf82", 0.92),
    "soil": ("#6f533e", 0.96),
    "wood_frame": ("#5c402c", 0.78),
    "stone": ("#c9c1b4", 0.88),
    "stone_dark": ("#a69e92", 0.88),
    "stone_light": ("#dcd5c8", 0.86),
    "cobble": ("#b8b0a3", 0.86),
    "cobble_b": ("#c4bcae", 0.86),
    "cobble_c": ("#aaa294", 0.88),
    "grout": ("#8f877a", 0.95),
    "oak": ("#d9bb98", 0.76),
    "oak_dark": ("#c3a07c", 0.78),
    "wood_mid": ("#a7774f", 0.72),
    "wood_dark": ("#6e4f35", 0.72),
    "wood_light": ("#c99b6b", 0.72),
    "brick": ("#bf7154", 0.88),
    "brick_dark": ("#a35b43", 0.9),
    "brick_light": ("#d38a68", 0.88),
    "brick_trim": ("#e9dfd0", 0.85),
    "roof_cafe": ("#5c4338", 0.85),
    "tile_a": ("#8a4a38", 0.82),
    "tile_b": ("#a35a41", 0.82),
    "tile_c": ("#74402f", 0.84),
    "roof_lib": ("#4a5c68", 0.85),
    "slate_a": ("#566a78", 0.8),
    "slate_b": ("#4a5d6a", 0.82),
    "slate_c": ("#657d8d", 0.8),
    "plaster": ("#f2eadc", 0.9),
    "wall_cream": ("#efe6d6", 0.9),
    "awning_red": ("#c95f4c", 0.85),
    "awning_cream": ("#f7efe1", 0.85),
    "awning_green": ("#4f8463", 0.85),
    "metal_dark": ("#3a4452", 0.45),
    "iron": ("#2f3641", 0.5),
    "brass": ("#cfa248", 0.35),
    "copper": ("#b9795a", 0.4),
    "chrome": ("#d8dee5", 0.28),
    "mailbox_red": ("#d64545", 0.55),
    "store_white": ("#edf1f5", 0.75),
    "store_green": ("#2f8a68", 0.65),
    "store_orange": ("#e58845", 0.65),
    "store_dark": ("#3d5a52", 0.7),
    "leaf": ("#5e9e6b", 0.84),
    "leaf_light": ("#7dbf7a", 0.84),
    "leaf_dark": ("#497f58", 0.86),
    "trunk": ("#7a5940", 0.9),
    "leather": ("#b67048", 0.75),
    "cushion": ("#e8c99d", 0.92),
    "chalkboard": ("#233830", 0.82),
    "lamp_shade": ("#fff2d6", 0.75),
    "window_warm": ("#ffe7b0", 0.25),
    "window_day": ("#f3e2b4", 0.4),
    "vinyl": ("#1b2029", 0.35),
    "book_red": ("#c95c54", 0.8),
    "book_blue": ("#5582a8", 0.8),
    "book_yellow": ("#e3b75c", 0.8),
    "book_green": ("#649970", 0.8),
    "book_orange": ("#d9824a", 0.8),
    "book_purple": ("#7d6aa6", 0.8),
    "book_teal": ("#4f9a9a", 0.8),
    "book_cream": ("#e8dcc2", 0.85),
    "espresso": ("#cfd6de", 0.3),
    "tint_neutral": ("#e8e6e1", 0.82),
    "glass": ("#c9e6ee", 0.1),
    "silhouette": ("#4b3b2e", 0.9),
    "flower_pink": ("#ec8fa8", 0.8),
    "flower_yellow": ("#f3d05e", 0.8),
    "flower_white": ("#fbf4e8", 0.8),
    "flower_purple": ("#a98ad6", 0.8),
    "flower_orange": ("#f09a55", 0.8),
    "water": ("#7fc4d8", 0.12),
    "rain": ("#dff1f8", 0.3),
    "cream": ("#f6e6c8", 0.8),
    "choc": ("#5a3a2a", 0.8),
    "strawberry": ("#d8505f", 0.7),
    "matcha": ("#a3c46f", 0.8),
    "green_lamp": ("#2f7a55", 0.45),
    "rug_red": ("#a9524a", 0.95),
    "rug_cream": ("#eadcc0", 0.95),
    "bamboo": ("#8fb06a", 0.8),
    "bamboo_stem": ("#a8c47a", 0.78),
    "paper": ("#f3ead2", 0.9),
    "ink": ("#2b2b2b", 0.8),
    "teal_tile": ("#5a9b92", 0.6),
    # convenience store (venue_store)
    "store_floor_a": ("#eaeeef", 0.5),
    "store_floor_b": ("#cbd5d8", 0.5),
    "cooler_body": ("#dce3e8", 0.5),
    "cola_red": ("#d6453d", 0.5),
    "juice_orange": ("#f0a23a", 0.5),
    "tea_amber": ("#b98a4a", 0.5),
    "water_blue": ("#6fb2d8", 0.45),
    "milk_white": ("#f7f4ec", 0.6),
    "bun_dough": ("#f1dcb4", 0.9),
    "broth": ("#d8b36a", 0.4),
    "vend_blue": ("#3f7fc0", 0.5),
    "vend_red": ("#d2483e", 0.5),
    "mat_dark": ("#363c43", 0.95),
    "tar": ("#4d5258", 0.95),
    "price_tag": ("#f4d34a", 0.6),
    "nori": ("#27332c", 0.85),
}


def srgb_to_linear(c):
    return c / 12.92 if c <= 0.04045 else ((c + 0.055) / 1.055) ** 2.4


def hex_rgba(h, a=1.0):
    h = h.lstrip("#")
    return tuple(srgb_to_linear(int(h[i : i + 2], 16) / 255.0) for i in (0, 2, 4)) + (a,)


def clear_scene():
    bpy.ops.wm.read_factory_settings(use_empty=True)
    bpy.context.scene.unit_settings.system = "METRIC"
    _MAT_BY_LOOK.clear()


# Look -> first material name made with it. Builders ask for many names that render identically (25 lamp shades,
# 9 warm windows, ...); those all resolve to the first one, so a module ships one material per look.
_MAT_BY_LOOK = {}
# Names the runtime finds by name and must keep: MAT_TINT_* (template recolouring, validate-glb), grass (lush-grass.ts
# LUSH_GRASS_COLORS). They never merge into another name and never absorb one.
_MAT_KEEP_PREFIXES = ("MAT_TINT_", "LP_grass")


def _mat_look(hex_color, roughness, metallic, emissive, emissive_strength, alpha):
    glow = (emissive.lower(), round(float(emissive_strength), 4)) if emissive else None
    return (hex_color.lower(), round(float(roughness), 4), round(float(metallic), 4), glow, alpha)


def get_mat(key, name=None, emissive=None, emissive_strength=0.0, metallic=0.0, roughness=None, alpha=None):
    hex_color, default_rough = PALETTE[key]
    mat_name = name or f"LP_{key}"
    look = _mat_look(hex_color, default_rough if roughness is None else roughness, metallic, emissive, emissive_strength, alpha)
    keep = mat_name.startswith(_MAT_KEEP_PREFIXES)
    if not keep:
        same = bpy.data.materials.get(_MAT_BY_LOOK.get(look, ""))
        if same is not None and same.name != mat_name:
            return same
    m = bpy.data.materials.get(mat_name)
    if not keep and bpy.data.materials.get(_MAT_BY_LOOK.get(look, "")) is None:
        _MAT_BY_LOOK[look] = mat_name
    if m is None:
        m = bpy.data.materials.new(mat_name)
        m.use_nodes = True
    bsdf = next(n for n in m.node_tree.nodes if n.type == "BSDF_PRINCIPLED")
    bsdf.inputs["Base Color"].default_value = hex_rgba(hex_color)
    bsdf.inputs["Roughness"].default_value = default_rough if roughness is None else roughness
    bsdf.inputs["Metallic"].default_value = metallic
    if emissive:
        bsdf.inputs["Emission Color"].default_value = hex_rgba(emissive)
        bsdf.inputs["Emission Strength"].default_value = emissive_strength
    if alpha is not None:
        bsdf.inputs["Alpha"].default_value = alpha
        try:
            m.surface_render_method = "BLENDED"
        except (AttributeError, TypeError):
            pass
        try:
            m.blend_method = "BLEND"
        except (AttributeError, TypeError):
            pass
    return m


def metal(key="metal_dark"):
    return get_mat(key, name=f"LP_{key}_metal", metallic=0.55)


# ---------------------------------------------------------------------------
# Coordinate helpers
# ---------------------------------------------------------------------------
def t2b(x, y, z):
    """Three.js (x, y, z) -> Blender (x, -z, y)."""
    return Vector((x, -z, y))


def rot3(rx=0.0, ry=0.0, rz=0.0):
    """Three.js-space rotation: roll (Z) first, then pitch (X), then yaw (Y)."""
    return Matrix.Rotation(ry, 3, "Y") @ Matrix.Rotation(rx, 3, "X") @ Matrix.Rotation(rz, 3, "Z")


def seeded(name):
    return random.Random(zlib.crc32(name.encode("utf-8")))


def link_obj(obj):
    bpy.context.scene.collection.objects.link(obj)
    return obj


class Batch:
    """Many primitives -> one mesh object (multi-material). Pivot = `origin` (Three.js coords)."""

    def __init__(self, name, origin=(0.0, 0.0, 0.0)):
        self.name = name
        self.origin = tuple(origin)
        self.bm = bmesh.new()
        self.mats = []

    def _mi(self, mat):
        if mat not in self.mats:
            self.mats.append(mat)
        return self.mats.index(mat)

    def _emit(self, src, mat, pos, rot):
        mi = self._mi(mat)
        R = None
        if rot is not None:
            R = rot if isinstance(rot, Matrix) else rot3(*rot)
        vmap = {}
        for v in src.verts:
            p = v.co.copy()
            if R is not None:
                p = R @ p
            vmap[v] = self.bm.verts.new(t2b(p.x + pos[0], p.y + pos[1], p.z + pos[2]))
        for f in src.faces:
            nf = self.bm.faces.new([vmap[v] for v in f.verts])
            nf.material_index = mi
            nf.smooth = False

    # -- primitives (centre-based unless noted) ------------------------------
    def box(self, w, h, d, mat, x, y, z, bevel=0.0, rot=None):
        bm = bmesh.new()
        bmesh.ops.create_cube(bm, size=1.0)
        bmesh.ops.scale(bm, vec=(w, h, d), verts=bm.verts)
        # sub-1cm bevels are invisible at this scale but multiply the triangle count by ~4
        if bevel >= 0.011 and min(w, h, d) > bevel * 2.5:
            bmesh.ops.bevel(bm, geom=bm.edges[:], offset=bevel, segments=1, affect="EDGES", clamp_overlap=True)
        self._emit(bm, mat, (x, y, z), rot)
        bm.free()

    def taper(self, w0, d0, w1, d1, h, mat, x, y, z, rot=None, off=(0.0, 0.0), bottom=True):
        """Tapered box; (x, y, z) is the centre of the BOTTOM face. Top face is w1 x d1, shifted by off=(dx, dz)."""
        bm = bmesh.new()
        b = [(-w0 / 2, 0, -d0 / 2), (w0 / 2, 0, -d0 / 2), (w0 / 2, 0, d0 / 2), (-w0 / 2, 0, d0 / 2)]
        t = [(-w1 / 2 + off[0], h, -d1 / 2 + off[1]), (w1 / 2 + off[0], h, -d1 / 2 + off[1]),
             (w1 / 2 + off[0], h, d1 / 2 + off[1]), (-w1 / 2 + off[0], h, d1 / 2 + off[1])]
        vb = [bm.verts.new(Vector(p)) for p in b]
        vt = [bm.verts.new(Vector(p)) for p in t]
        if bottom:
            bm.faces.new(vb)  # normal -Y handled below via winding
        bm.faces.new(vt[::-1])
        for i in range(4):
            j = (i + 1) % 4
            bm.faces.new((vb[i], vb[j], vt[j], vt[i]))
        bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
        self._emit(bm, mat, (x, y, z), rot)
        bm.free()

    def cyl(self, r_top, r_bot, h, mat, x, y, z, segs=8, axis="y", rot=None, cap=True):
        bm = bmesh.new()
        bmesh.ops.create_cone(bm, cap_ends=cap, cap_tris=False, segments=segs, radius1=r_bot, radius2=r_top, depth=h)
        for v in bm.verts:
            cx, cy, cz = v.co
            if axis == "y":
                v.co = Vector((cx, cz, -cy))
            elif axis == "x":
                v.co = Vector((cz, cx, cy))
        self._emit(bm, mat, (x, y, z), rot)
        bm.free()

    def cyl_between(self, p0, p1, r, mat, segs=6, r1=None):
        d = Vector(p1) - Vector(p0)
        length = d.length
        if length < 1e-6:
            return
        mid = [(a + b) / 2 for a, b in zip(p0, p1)]
        R = Vector((0, 1, 0)).rotation_difference(d.normalized()).to_matrix()
        self.cyl(r if r1 is None else r1, r, length, mat, mid[0], mid[1], mid[2], segs=segs, rot=R)

    def ico(self, r, mat, x, y, z, subdiv=1, scale=(1.0, 1.0, 1.0), jitter=0.0, rng=None, rot=None):
        bm = bmesh.new()
        bmesh.ops.create_icosphere(bm, subdivisions=subdiv, radius=r)
        bmesh.ops.scale(bm, vec=scale, verts=bm.verts)
        if jitter and rng is not None:
            for v in bm.verts:
                v.co += Vector((rng.uniform(-jitter, jitter), rng.uniform(-jitter, jitter), rng.uniform(-jitter, jitter)))
        self._emit(bm, mat, (x, y, z), rot)
        bm.free()

    def mesh(self, verts, faces, mat, x=0.0, y=0.0, z=0.0, rot=None, solid=True):
        """Custom mesh in Three.js-local coordinates. Closed solids get their normals recalculated."""
        bm = bmesh.new()
        vs = [bm.verts.new(Vector(p)) for p in verts]
        for f in faces:
            bm.faces.new([vs[i] for i in f])
        if solid:
            bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
        self._emit(bm, mat, (x, y, z), rot)
        bm.free()

    def quad(self, p0, p1, p2, p3, mat, double=False):
        """Single quad (Three.js world coords), winding as given (CCW seen from the front)."""
        self.mesh([p0, p1, p2, p3], [(0, 1, 2, 3)] + ([(3, 2, 1, 0)] if double else []), mat, solid=False)

    def floor_quad(self, cx, y, cz, w, d, mat):
        """Upward-facing flat tile (2 tris) centred at (cx, y, cz)."""
        self.quad((cx - w / 2, y, cz + d / 2), (cx + w / 2, y, cz + d / 2), (cx + w / 2, y, cz - d / 2), (cx - w / 2, y, cz - d / 2), mat)

    def commit(self, name=None, props=None):
        if len(self.bm.verts) == 0:
            self.bm.free()
            return None
        name = name or self.name
        ob = t2b(*self.origin)
        bmesh.ops.translate(self.bm, vec=-ob, verts=self.bm.verts)
        mesh = bpy.data.meshes.new(name)
        self.bm.to_mesh(mesh)
        self.bm.free()
        obj = bpy.data.objects.new(name, mesh)
        obj.location = ob
        for m in self.mats:
            obj.data.materials.append(m)
        for k, v in (props or {}).items():
            obj[k] = v
        return link_obj(obj)


# ---------------------------------------------------------------------------
# Single-object helpers (used for contract nodes that must stay byte-for-byte compatible with v1)
# ---------------------------------------------------------------------------
def add_box(name, w, h, d, mat, x, y, z, bevel=0.02, rot_y=0.0, rot_x=0.0, rot_z=0.0):
    """Beveled box object at Three.js position (x, y, z) -- identical to the v1 helper."""
    mesh = bpy.data.meshes.new(name)
    bm = bmesh.new()
    bmesh.ops.create_cube(bm, size=1.0)
    bmesh.ops.scale(bm, vec=(w, d, h), verts=bm.verts)
    if bevel > 0 and min(w, h, d) > bevel * 2.5:
        bmesh.ops.bevel(bm, geom=bm.edges[:], offset=bevel, segments=1, affect="EDGES", clamp_overlap=True)
    bm.to_mesh(mesh)
    bm.free()
    obj = bpy.data.objects.new(name, mesh)
    obj.location = t2b(x, y, z)
    if rot_x or rot_y or rot_z:
        obj.rotation_euler = Euler((rot_x, -rot_z, rot_y), "XYZ")
    if mat:
        obj.data.materials.append(mat)
    return link_obj(obj)


def add_board_plane(name, w, h, mat, x, y, z, rot_y=0.0):
    """Vertical UV-mapped board facing +Z in Three.js space (Blender -Y)."""
    mesh = bpy.data.meshes.new(name)
    bm = bmesh.new()
    v0 = bm.verts.new((-w / 2, 0.0, -h / 2))
    v1 = bm.verts.new((w / 2, 0.0, -h / 2))
    v2 = bm.verts.new((w / 2, 0.0, h / 2))
    v3 = bm.verts.new((-w / 2, 0.0, h / 2))
    f = bm.faces.new((v0, v1, v2, v3))
    uv_layer = bm.loops.layers.uv.new("UVMap")
    for loop, uv in zip(f.loops, [(0.0, 1.0), (1.0, 1.0), (1.0, 0.0), (0.0, 0.0)]):
        loop[uv_layer].uv = uv
    bm.to_mesh(mesh)
    bm.free()
    obj = bpy.data.objects.new(name, mesh)
    obj.location = t2b(x, y, z)
    if rot_y:
        obj.rotation_euler = Euler((0.0, 0.0, rot_y), "XYZ")
    if mat:
        obj.data.materials.append(mat)
    return link_obj(obj)


def add_empty(name, x, y, z, props=None):
    obj = bpy.data.objects.new(name, None)
    obj.empty_display_size = 0.25
    obj.location = t2b(x, y, z)
    for k, v in (props or {}).items():
        obj[k] = v
    return link_obj(obj)


def add_hitbox(name, venue_id, w, h, d, x, y, z):
    obj = add_box(name, w, h, d, None, x, y, z, bevel=0.0)
    obj["venueId"] = venue_id
    return obj


def add_point_light(name, x, y, z, distance, decay=1.6, energy=12.0):
    ldata = bpy.data.lights.new(name, type="POINT")
    ldata.color = (1.0, 0.84, 0.58)
    ldata.energy = energy
    lobj = bpy.data.objects.new(name, ldata)
    lobj.location = t2b(x, y, z)
    lobj["three_distance"] = distance
    lobj["three_decay"] = decay
    return link_obj(lobj)


def add_shade_mesh(name, verts, faces, mat, origin):
    """Emissive LAMP_SHADE_* / WINDOW_GLOW_* style mesh; verts are Three.js offsets from `origin`."""
    b = Batch(name, origin=origin)
    b.mesh(verts, faces, mat, x=origin[0], y=origin[1], z=origin[2])
    return b.commit()


# ---------------------------------------------------------------------------
# Pixel font (5x7) for tiny sign lettering
# ---------------------------------------------------------------------------
FONT = {
    "A": ["01110", "10001", "10001", "11111", "10001", "10001", "10001"],
    "B": ["11110", "10001", "10001", "11110", "10001", "10001", "11110"],
    "C": ["01111", "10000", "10000", "10000", "10000", "10000", "01111"],
    "D": ["11110", "10001", "10001", "10001", "10001", "10001", "11110"],
    "E": ["11111", "10000", "10000", "11110", "10000", "10000", "11111"],
    "F": ["11111", "10000", "10000", "11110", "10000", "10000", "10000"],
    "H": ["10001", "10001", "10001", "11111", "10001", "10001", "10001"],
    "I": ["11111", "00100", "00100", "00100", "00100", "00100", "11111"],
    "K": ["10001", "10010", "10100", "11000", "10100", "10010", "10001"],
    "L": ["10000", "10000", "10000", "10000", "10000", "10000", "11111"],
    "N": ["10001", "11001", "10101", "10011", "10001", "10001", "10001"],
    "O": ["01110", "10001", "10001", "10001", "10001", "10001", "01110"],
    "P": ["11110", "10001", "10001", "11110", "10000", "10000", "10000"],
    "R": ["11110", "10001", "10001", "11110", "10100", "10010", "10001"],
    "S": ["01111", "10000", "10000", "01110", "00001", "00001", "11110"],
    "T": ["11111", "00100", "00100", "00100", "00100", "00100", "00100"],
    "U": ["10001", "10001", "10001", "10001", "10001", "10001", "01110"],
    "W": ["10001", "10001", "10001", "10101", "10101", "11011", "10001"],
    "Y": ["10001", "10001", "01010", "00100", "00100", "00100", "00100"],
    "2": ["01110", "10001", "00001", "00110", "01000", "10000", "11111"],
    "4": ["00010", "00110", "01010", "10010", "11111", "00010", "00010"],
    " ": ["00000"] * 7,
}


def pixel_text(batch, text, mat, x, y, z, px=0.03, depth=0.012, face="+z", spacing=1):
    """Block letters; (x, y, z) = centre of the text line. face '+z' reads along +X, '+x' reads along -Z... (south->north)."""
    cols = sum(5 + spacing for _ in text) - spacing
    x0 = -cols * px / 2
    cursor = 0
    for ch in text:
        glyph = FONT.get(ch.upper(), FONT[" "])
        for row, line in enumerate(glyph):
            for col, bit in enumerate(line):
                if bit != "1":
                    continue
                u = x0 + (cursor + col + 0.5) * px
                vy = y + (3 - row) * px
                h = px * 0.48
                # single-sided decal quads (2 tris per lit pixel instead of 12)
                if face == "+z":
                    batch.quad((x + u - h, vy - h, z), (x + u + h, vy - h, z), (x + u + h, vy + h, z), (x + u - h, vy + h, z), mat)
                elif face == "+x":  # east-facing sign: reads from south (+Z) to north (-Z)
                    batch.quad((x, vy - h, z - u + h), (x, vy - h, z - u - h), (x, vy + h, z - u - h), (x, vy + h, z - u + h), mat)
                else:  # '-x': west-facing sign reads from north (-Z) to south (+Z)
                    batch.quad((x, vy - h, z + u - h), (x, vy - h, z + u + h), (x, vy + h, z + u + h), (x, vy + h, z + u - h), mat)
        cursor += 5 + spacing


# ---------------------------------------------------------------------------
# Composite props
# ---------------------------------------------------------------------------
def lamp_iron(name, x, y, z, height=2.1, distance=6.0, decay=1.6, arm=None, shade_mat=None, energy=12.0):
    """
    Wrought-iron street lamp: fluted post, collars, scroll bracket arm (optional) and a hexagonal lantern.
    arm=(dx, dz) -> lantern hangs 0.36 m away from the post along that direction; arm=None -> lantern on top.
    Emits LAMPPOST_<name> (iron), LAMP_SHADE_<name> (emissive), LIGHT_lamp_<name>.
    """
    iron = metal("iron")
    brass = get_mat("brass", metallic=0.6)
    b = Batch(f"LAMPPOST_{name}")
    b.taper(0.34, 0.34, 0.2, 0.2, 0.2, iron, x, y, z)
    b.cyl(0.1, 0.13, 0.12, iron, x, y + 0.26, z, segs=8)
    b.cyl(0.04, 0.062, height - 0.3, iron, x, y + 0.32 + (height - 0.3) / 2, z, segs=8)
    for fy in (0.5, height * 0.55):
        b.cyl(0.075, 0.075, 0.045, brass, x, y + fy, z, segs=8)
    top_y = y + height
    b.cyl(0.07, 0.075, 0.05, brass, x, top_y - 0.02, z, segs=8)
    if arm is None:
        lx, lz = x, z
        ly = top_y + 0.2
        b.cyl(0.05, 0.05, 0.06, iron, x, top_y + 0.04, z, segs=6)
    else:
        n = math.hypot(*arm) or 1.0
        ux, uz = arm[0] / n, arm[1] / n
        length = 0.36
        pts = []
        for i in range(7):
            t = i / 6
            off = length * t
            rise = 0.1 * math.sin(math.pi * t * 0.9) + 0.07 * t
            pts.append((x + ux * off, top_y - 0.14 + rise, z + uz * off))
        for p0, p1 in zip(pts, pts[1:]):
            b.cyl_between(p0, p1, 0.016, iron, segs=5)
        # scroll brace under the arm
        b.cyl_between((x, top_y - 0.5, z), (x + ux * length * 0.55, top_y - 0.22, z + uz * length * 0.55), 0.011, iron, segs=5)
        b.ico(0.026, brass, pts[-1][0], pts[-1][1] + 0.0, pts[-1][2], subdiv=1)
        lx, lz = pts[-1][0], pts[-1][2]
        ly = pts[-1][1] - 0.43
        b.cyl_between((lx, pts[-1][1], lz), (lx, ly + 0.36, lz), 0.008, iron, segs=4)
        b.ico(0.07, iron, x, top_y + 0.04, z, subdiv=1)
    # lantern frame + cap + base
    b.cyl(0.03, 0.205, 0.14, iron, lx, ly + 0.2, lz, segs=6)  # roof cap
    b.cyl(0.02, 0.03, 0.06, brass, lx, ly + 0.3, lz, segs=6)
    b.ico(0.025, brass, lx, ly + 0.35, lz, subdiv=1)
    b.cyl(0.1, 0.07, 0.05, iron, lx, ly - 0.15, lz, segs=6)
    b.ico(0.03, brass, lx, ly - 0.2, lz, subdiv=1)
    for k in range(6):
        a = math.pi / 6 + k * math.pi / 3
        cx, cz = lx + math.cos(a) * 0.125, lz + math.sin(a) * 0.125
        b.cyl(0.011, 0.011, 0.34, iron, cx, ly + 0.0, cz, segs=4)
    b.commit()
    mat = shade_mat or get_mat("lamp_shade", name=f"MAT_shade_{name}", emissive="#ffd28a", emissive_strength=0.6)
    s = Batch(f"LAMP_SHADE_{name}", origin=(lx, ly, lz))
    s.cyl(0.115, 0.09, 0.3, mat, lx, ly, lz, segs=6)
    s.commit()
    add_point_light(f"LIGHT_lamp_{name}", lx, ly - 0.08, lz, distance, decay, energy)
    return lx, ly, lz


def tree(name, x, y, z, s=1.0, tall=1.0):
    """Layered low-poly tree: flared trunk + branches, canopy of 3 tiers (dark -> light). FOLIAGE_<name> pivots at the trunk base."""
    rng = seeded(name)
    m_trunk, m_d, m_m, m_l = get_mat("trunk"), get_mat("leaf_dark"), get_mat("leaf"), get_mat("leaf_light")
    t = Batch(f"TRUNK_{name}")
    t.cyl(0.085 * s, 0.15 * s, 1.15 * s * tall, m_trunk, x, y + 0.575 * s * tall, z, segs=7)
    for i in range(3):
        a = rng.uniform(0, math.tau) + i * 2.1
        t.cyl_between((x + math.cos(a) * 0.2 * s, y - 0.01, z + math.sin(a) * 0.2 * s), (x, y + 0.34 * s, z), 0.045 * s, m_trunk, segs=5, r1=0.02 * s)
    for i in range(3):
        a = rng.uniform(0, math.tau)
        top = y + (1.05 + 0.15 * i) * s * tall
        t.cyl_between((x, top - 0.1 * s, z), (x + math.cos(a) * 0.42 * s, top + 0.38 * s, z + math.sin(a) * 0.42 * s), 0.04 * s, m_trunk, segs=5, r1=0.02 * s)
    t.commit()
    f = Batch(f"FOLIAGE_{name}", origin=(x, y, z))
    base = y + 1.55 * s * tall
    tiers = [
        (m_d, 0.0, 4, 0.62, 0.52),
        (m_m, 0.42, 4, 0.5, 0.36),
        (m_l, 0.84, 3, 0.4, 0.22),
    ]
    for mat, dy, n, r, spread in tiers:
        for i in range(n):
            a = rng.uniform(0, math.tau)
            rr = spread * s * rng.uniform(0.35, 1.0) if dy else spread * s * (0.2 + 0.8 * i / n)
            f.ico(r * s * rng.uniform(0.9, 1.1), mat, x + math.cos(a) * rr, base + dy * s * tall, z + math.sin(a) * rr, subdiv=1, scale=(1.0, 0.85, 1.0), jitter=0.05 * s, rng=rng)
    f.ico(0.36 * s, m_l, x + 0.05 * s, base + 1.2 * s * tall, z - 0.05 * s, subdiv=1, jitter=0.04 * s, rng=rng)
    f.commit()


def bush(name, x, y, z, s=1.0, flowers=None, n=4):
    """Shrub with optional flower dots. Pivot at ground."""
    rng = seeded(name)
    f = Batch(f"FOLIAGE_bush_{name}", origin=(x, y, z))
    mats = [get_mat("leaf_dark"), get_mat("leaf"), get_mat("leaf_light")]
    blobs = []
    for i in range(n):
        a = i * math.tau / n + rng.uniform(-0.3, 0.3)
        rr = 0.3 * s * rng.uniform(0.6, 1.0)
        r = 0.34 * s * rng.uniform(0.8, 1.1)
        bx, bz, by = x + math.cos(a) * rr, z + math.sin(a) * rr, y + r * 0.62
        blobs.append((bx, by, bz, r))
        f.ico(r, mats[i % 2], bx, by, bz, subdiv=1, scale=(1.0, 0.8, 1.0), jitter=0.03 * s, rng=rng)
    top_r = 0.3 * s
    f.ico(top_r, mats[2], x, y + 0.5 * s, z, subdiv=1, scale=(1.0, 0.8, 1.0), jitter=0.03 * s, rng=rng)
    blobs.append((x, y + 0.5 * s, z, top_r))
    if flowers:
        fm = [get_mat(k) for k in flowers]
        for i in range(int(8 * s) + 6):
            bx, by, bz, r = rng.choice(blobs)
            th, ph = rng.uniform(0, math.tau), rng.uniform(0.1, 1.2)
            px = bx + math.cos(th) * math.sin(ph) * r * 1.02
            pz = bz + math.sin(th) * math.sin(ph) * r * 1.02
            py = by + math.cos(ph) * r * 0.82
            f.ico(0.045 * s, rng.choice(fm), px, py, pz, subdiv=0)
    f.commit()


def planter(name, x, y, z, length, depth=0.42, height=0.4, wood=True, flowers=("flower_pink", "flower_white", "flower_yellow"), rot_y=0.0):
    """Trough planter with soil, leafy shrubs and flowers. Axis along X (rot_y rotates around its centre)."""
    mat = get_mat("wood_mid") if wood else get_mat("stone")
    rim = get_mat("wood_dark") if wood else get_mat("stone_dark")
    b = Batch(f"FURN_planter_{name}")
    R = rot3(0, rot_y, 0)

    def pt(dx, dy, dz):
        v = R @ Vector((dx, dy, dz))
        return x + v.x, y + dy, z + v.z

    b.box(length, height, depth, mat, *pt(0, height / 2, 0), bevel=0.02, rot=(0, rot_y, 0))
    b.box(length + 0.05, 0.05, depth + 0.05, rim, *pt(0, height + 0.01, 0), bevel=0.012, rot=(0, rot_y, 0))
    b.box(length - 0.08, 0.03, depth - 0.08, get_mat("soil"), *pt(0, height + 0.04, 0), rot=(0, rot_y, 0))
    b.commit()
    n = max(2, int(length / 0.38))
    rng = seeded(name)
    f = Batch(f"FOLIAGE_planter_{name}", origin=(x, y + height, z))
    mats = [get_mat("leaf"), get_mat("leaf_light"), get_mat("leaf_dark")]
    fm = [get_mat(k) for k in flowers]
    for i in range(n):
        dx = -length / 2 + (i + 0.5) * length / n
        px, py, pz = pt(dx, height + 0.1, rng.uniform(-0.05, 0.05))
        f.ico(0.2, rng.choice(mats), px, py + 0.05, pz, subdiv=1, scale=(1.0, 0.85, 1.0), jitter=0.02, rng=rng)
        for _ in range(5):
            ox, oz = rng.uniform(-0.14, 0.14), rng.uniform(-0.1, 0.1)
            fx, fy, fz = pt(dx + ox, height + 0.28 + rng.uniform(0, 0.07), oz)
            f.ico(0.04, rng.choice(fm), fx, fy, fz, subdiv=0)
    f.commit()


def bench_curved(name, x, y, z, seat_mat, leg_mat, rot_y=0.0, width=1.6, back=True, arm=True):
    """Park bench: slatted seat, backrest curved in plan and reclined, iron side frames with scroll armrests. Faces +Z (rot_y turns it)."""
    iron = metal("iron")
    b = Batch(name)
    R = rot3(0, rot_y, 0)

    def pt(dx, dy, dz):
        v = R @ Vector((dx, dy, dz))
        return x + v.x, y + dy, z + v.z

    # seat slats
    for i in range(5):
        b.box(width, 0.04, 0.075, seat_mat, *pt(0, 0.43, -0.16 + i * 0.085), bevel=0.01, rot=(0, rot_y, 0))
    # side frames
    for sx in (-1, 1):
        sxp = sx * (width / 2 - 0.06)
        b.box(0.05, 0.43, 0.06, iron, *pt(sxp, 0.215, 0.18), bevel=0.008, rot=(0, rot_y, 0))
        b.box(0.05, 0.42, 0.06, iron, *pt(sxp, 0.215, -0.24), bevel=0.008, rot=(0, rot_y, 0))
        b.box(0.05, 0.04, 0.5, iron, *pt(sxp, 0.395, -0.03), bevel=0.008, rot=(0, rot_y, 0))
        b.box(0.07, 0.05, 0.1, leg_mat, *pt(sxp, 0.025, 0.18), bevel=0.008, rot=(0, rot_y, 0))
        b.box(0.07, 0.05, 0.1, leg_mat, *pt(sxp, 0.025, -0.24), bevel=0.008, rot=(0, rot_y, 0))
        if arm:
            # scroll armrest: rear post rising from the frame, arm bar forward with a curled end
            b.cyl_between(pt(sxp, 0.43, -0.24), pt(sxp, 0.66, -0.2), 0.018, iron, segs=5)
            b.cyl_between(pt(sxp, 0.66, -0.2), pt(sxp, 0.68, 0.08), 0.02, iron, segs=5)
            b.cyl_between(pt(sxp, 0.68, 0.08), pt(sxp, 0.6, 0.16), 0.018, iron, segs=5)
            b.cyl_between(pt(sxp, 0.6, 0.16), pt(sxp, 0.43, 0.18), 0.015, iron, segs=5)
    b.box(width - 0.1, 0.03, 0.04, iron, *pt(0, 0.12, 0.17), rot=(0, rot_y, 0))
    # curved + reclined backrest (arc in plan)
    if back:
        n = 9
        radius = 3.0
        span = 0.5 * (width - 0.14) / radius
        prev = None
        for i in range(n):
            phi = -span + 2 * span * i / (n - 1)
            px = radius * math.sin(phi)
            pz = -0.27 + radius * (1 - math.cos(phi))
            for lvl, (hy, hh) in enumerate(((0.62, 0.2), (0.82, 0.2))):
                lean = -0.2
                b.box(width / n * 0.94, hh, 0.03, seat_mat, *pt(px, hy, pz + lean * (hy - 0.43)), bevel=0.006, rot=(lean, rot_y - phi, 0))
            if prev is not None:
                for hy in (0.55, 0.92):
                    ax, az = (prev[0] + px) / 2, (prev[1] + pz) / 2
                    b.box(width / n * 1.02, 0.04, 0.035, leg_mat, *pt(ax, hy, az - 0.2 * (hy - 0.43)), rot=(-0.2, rot_y - (phi - span / (n - 1)), 0))
            prev = (px, pz)
        for sx in (-1, 1):
            b.box(0.04, 0.5, 0.04, iron, *pt(sx * (width / 2 - 0.07), 0.68, -0.27 - 0.2 * 0.25), bevel=0.006, rot=(-0.2, rot_y, 0))
    b.commit()


def pillar_box(name, x, y, z, y_ground):
    """Vintage pillar post box. Node origin (pivot) = (x, y, z) (v1 PROP_red_mailbox origin); body stands on y_ground."""
    red, iron, brass, cream = get_mat("mailbox_red"), metal("iron"), get_mat("brass", metallic=0.6), get_mat("cream")
    b = Batch(name, origin=(x, y, z))
    gy = y_ground
    b.taper(0.5, 0.5, 0.42, 0.42, 0.16, iron, x, gy, z)
    b.cyl(0.215, 0.225, 0.08, iron, x, gy + 0.2, z, segs=12)
    b.cyl(0.19, 0.2, 0.62, red, x, gy + 0.55, z, segs=12)
    b.cyl(0.2, 0.2, 0.05, red, x, gy + 0.9, z, segs=12)
    b.cyl(0.19, 0.19, 0.03, iron, x, gy + 0.2 + 0.06, z, segs=12)
    b.cyl(0.0, 0.205, 0.17, red, x, gy + 1.015, z, segs=12)  # domed cap
    b.cyl(0.03, 0.03, 0.05, iron, x, gy + 1.13, z, segs=8)
    b.ico(0.035, brass, x, gy + 1.17, z, subdiv=1)
    # slot + plaque (face +Z / south, toward the camera)
    b.box(0.19, 0.04, 0.03, iron, x, gy + 0.78, z + 0.195, bevel=0.005)
    b.box(0.17, 0.02, 0.012, brass, x, gy + 0.78, z + 0.215)
    b.box(0.11, 0.09, 0.02, cream, x, gy + 0.6, z + 0.19)
    b.box(0.07, 0.01, 0.014, iron, x, gy + 0.62, z + 0.2)
    # collection door outline
    b.box(0.2, 0.28, 0.014, iron, x, gy + 0.42, z + 0.188)
    b.cyl(0.018, 0.018, 0.02, brass, x + 0.06, gy + 0.42, z + 0.2, segs=6, axis="z")
    return b


def flagstones(batch, x0, x1, z0, z1, y_base, height, mats, rng, row=(0.42, 0.64), width=(0.46, 0.9), gap=0.035, chamfer=0.016):
    """Irregular running-bond flagstones: chamfered slabs separated by grout gaps."""
    z = z0
    first = True
    while z < z1 - 0.05:
        rh = rng.uniform(*row)
        if z1 - (z + rh) < row[0] * 0.8:
            rh = z1 - z
        x = x0 - (rng.uniform(0.0, 0.5) if not first else 0.0)
        first = False
        while x < x1 - 0.02:
            tw = rng.uniform(*width)
            if x1 - (x + tw) < width[0] * 0.7:
                tw = x1 - x
            xa, xb = max(x, x0), min(x + tw, x1)
            if xb - xa > 0.15:
                w, d = xb - xa - gap, rh - gap
                h = height + rng.uniform(-0.006, 0.006)
                batch.taper(w, d, w - 2 * chamfer, d - 2 * chamfer, h, rng.choice(mats), (xa + xb) / 2, y_base, z + rh / 2)
            x += tw
        z += rh


def solid_wedge(batch, mat, x, z0, z1, y_ground, y_top0, y_top1, thick):
    """Triangular/trapezoid cheek wall along Z at X=x: top slopes from y_top0 (at z0) to y_top1 (at z1)."""
    h = thick / 2
    v = [
        (x - h, y_ground, z0), (x + h, y_ground, z0), (x + h, y_ground, z1), (x - h, y_ground, z1),
        (x - h, y_top0, z0), (x + h, y_top0, z0), (x + h, y_top1, z1), (x - h, y_top1, z1),
    ]
    f = [(0, 3, 2, 1), (4, 5, 6, 7), (0, 1, 5, 4), (1, 2, 6, 5), (2, 3, 7, 6), (3, 0, 4, 7)]
    batch.mesh(v, f, mat)


def stair_run(name, x, z_start, width, steps, y_top0, rise, tread, y_ground, stone, stone_dark, cheek=True, cheek_h=0.22):
    """Solid stone stair descending toward +Z: riser blocks + overhanging treads + cheek walls with coping."""
    b = Batch(name)
    d = tread + 0.02
    for i in range(steps):
        yt = y_top0 - i * rise
        zc = z_start + i * tread + tread / 2
        b.box(width, yt - y_ground - 0.05, d, stone_dark, x, y_ground + (yt - y_ground - 0.05) / 2 - 0.0, zc, bevel=0.008)
        b.box(width + 0.05, 0.05, d + 0.045, stone, x, yt - 0.025, zc + 0.012, bevel=0.012)
    if cheek:
        z_end = z_start + steps * tread
        for sx in (-1, 1):
            cx = x + sx * (width / 2 + 0.08)
            solid_wedge(b, stone, cx, z_start - 0.02, z_end + 0.02, y_ground, y_top0 + cheek_h, y_top0 - (steps - 1) * rise + cheek_h, 0.16)
            solid_wedge(b, stone_dark, cx, z_start - 0.03, z_end + 0.03, y_top0 + cheek_h, y_top0 + cheek_h + 0.035, y_top0 - (steps - 1) * rise + cheek_h + 0.035, 0.21)
    b.commit()
