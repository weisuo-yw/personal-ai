"""
Stylized low-poly Blender 5.x modeling & Draco GLB export pipeline for the 6 Terrarium v2.2 town modules (v3 detail pass):
  1. town_base.glb        (hillside plinth, stone stairs & retaining walls, flagstone paths, front yard, signpost)
  1b. venue_store.glb     (P4: 24h convenience store, SW corner; built by blender/town_store.py, origin (-7.8, -2.0, 22.4))
  2. venue_cafe.glb       (Corner Cafe: brick/wood shell, tiled hip roof, espresso bar, jukebox, booths, rain window, NPC_barista_01)
  3. venue_library.glb    (Community Library & Newsstand: slate hip roof + skylight, bookshelves, reading table, BOARD_library, newsstand)
  4. tpl_outdoor_park.glb (Dynamic template: park with fountain, pergola, swing; MAT_TINT_primary / accent / trim)
  5. tpl_cozy_shop.glb    (Dynamic template: cozy shop cutaway with counter, display shelves; MAT_TINT_*)
  6. tpl_quiet_corner.glb (Dynamic template: overlook terrace with tea seating, bamboo screen, writing desk; MAT_TINT_*)

Contract (docs/blender-town-handoff.md): anchors, WP_*, HIT_VENUE_*, WALL_FRONT_*_s/_e, ROOF_*, NPC_barista_01 and
BOARD_library keep their v1 names and world coordinates. `node scripts/check-town-contract.mjs` guards that.

Usage (headless):
  "C:/Program Files/Blender Foundation/Blender 5.3/blender.exe" --background --python blender/build_town.py
  ... --python blender/build_town.py -- --only cafe,library --no-preview
"""
import json
import math
import os
import sys

import bmesh
import bpy
from mathutils import Euler, Vector

SCRIPT_DIR = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, SCRIPT_DIR)

from town_kit import (  # noqa: E402
    Batch,
    add_board_plane,
    add_box,
    add_empty,
    add_hitbox,
    add_point_light,
    add_shade_mesh,
    bench_curved,
    bush,
    clear_scene,
    flagstones,
    get_mat,
    hex_rgba,
    lamp_iron,
    link_obj,
    metal,
    pillar_box,
    pixel_text,
    planter,
    rot3,
    seeded,
    stair_run,
    t2b,
    tree,
)

from town_store import build_venue_store  # noqa: E402
from town_parcel import build_venue_parcel  # noqa: E402
from town_flea import build_venue_flea  # noqa: E402
from town_workshop import build_venue_workshop  # noqa: E402
from town_nightmarket import build_venue_nightmarket  # noqa: E402
from town_arcade import build_venue_arcade  # noqa: E402
from town_pocket import build_venue_pocket  # noqa: E402
from town_popup import build_venue_popup  # noqa: E402

ROOT_DIR = os.path.normpath(os.path.join(SCRIPT_DIR, ".."))
BLEND_DIR = os.path.join(ROOT_DIR, "blender")
OUT_DIR = os.path.join(ROOT_DIR, "public", "assets", "models")
PREVIEW_DIR = os.path.join(BLEND_DIR, "previews")
os.makedirs(OUT_DIR, exist_ok=True)
os.makedirs(PREVIEW_DIR, exist_ok=True)


# v4 ring layout: positions come from src/scene/town/town-spec.ts through `npm run export:town-layout` (blender/town_layout.json):
# WP_TOWN_* / ANCHOR_* nodes, module origins, reserved slots and the paved ring lanes. Run the export before building the base.
def load_layout():
    path = os.path.join(BLEND_DIR, "town_layout.json")
    if not os.path.exists(path):
        raise SystemExit(f"{path} is missing: run `npm run export:town-layout` first (positions live in src/scene/town/town-spec.ts)")
    spec = os.path.join(ROOT_DIR, "src", "scene", "town", "town-spec.ts")
    if os.path.exists(spec) and os.path.getmtime(spec) > os.path.getmtime(path) + 1:
        print(f"WARNING: {spec} is newer than {path}; run `npm run export:town-layout` or this build uses stale positions")
    with open(path, encoding="utf-8") as f:
        return json.load(f)


LAYOUT = load_layout()
LAYOUT_NODES = {n["name"]: n for n in LAYOUT["nodes"]}
# cutaway box of town_base and the slot each dynamic template stands on: both come from town-spec.ts via the layout export
BOX_X0, BOX_X1 = LAYOUT["base"]["x"]
BOX_Z0, BOX_Z1 = LAYOUT["base"]["z"]


def export_module(name):
    blend_path = os.path.join(BLEND_DIR, f"{name}.blend")
    glb_path = os.path.join(OUT_DIR, f"{name}.glb")
    bpy.ops.wm.save_as_mainfile(filepath=blend_path)
    for obj in bpy.data.objects:
        obj.hide_set(False)
        obj.select_set(True)
    bpy.ops.export_scene.gltf(
        filepath=glb_path,
        export_format="GLB",
        use_selection=True,
        export_yup=True,
        export_apply=True,
        export_lights=True,
        export_extras=True,
        export_cameras=False,
        export_draco_mesh_compression_enable=True,
        export_draco_mesh_compression_level=6,
        export_image_format="WEBP",
    )
    size_kb = os.path.getsize(glb_path) / 1024
    per = sorted(
        ((sum(len(p.vertices) - 2 for p in o.data.polygons), o.name) for o in bpy.data.objects if o.type == "MESH"),
        reverse=True,
    )
    tris = sum(t for t, _ in per)
    print(f"EXPORTED {glb_path} ({size_kb:.1f} KB, {tris} tris, {len(bpy.data.objects)} objects)")
    print("  heaviest: " + ", ".join(f"{n}={t}" for t, n in per[:7]))


# ---------------------------------------------------------------------------
# 1. town_base.glb
# ---------------------------------------------------------------------------
def road_slabs(name, x0, x1, z0, z1, top_y, grout_top, mats):
    """Flagstone road: grout bed + chamfered slabs. ROAD_cobble_* keeps the v1 name (wet-road roughness hook)."""
    rng = seeded(name)
    g = Batch(f"GROUT_{name}")
    g.box(x1 - x0, 0.06, z1 - z0, get_mat("grout"), (x0 + x1) / 2, grout_top - 0.03, (z0 + z1) / 2)
    g.commit()
    s = Batch(f"ROAD_cobble_{name}")
    flagstones(s, x0, x1, z0, z1, top_y - 0.04, 0.04, mats, rng)
    s.commit()


def add_slot_marker(sid, slot, m_pad, m_post, m_board):
    """Pad + sign of one reserved slot (nodes SLOT_<id>_pad / SLOT_<id>_sign*; not part of the protected v1 contract)."""
    ox, oy, oz = slot["origin"]
    w, d = slot["footprint"]
    add_box(f"SLOT_{sid}_pad", w, 0.06, d, m_pad, ox, oy + 0.03, oz, bevel=0.015)
    fx, fz = {"S": (0, 1), "N": (0, -1), "E": (1, 0), "W": (-1, 0)}[slot["facing"]]
    sx = ox + fx * (w / 2 - 0.45)
    sz = oz + fz * (d / 2 - 0.45)
    add_box(f"SLOT_{sid}_sign_post", 0.1, 0.9, 0.1, m_post, sx, oy + 0.45, sz, bevel=0.01)
    bw, bd = (0.9, 0.06) if fz else (0.06, 0.9)
    add_box(f"SLOT_{sid}_sign", bw, 0.45, bd, m_board, sx, oy + 1.05, sz, bevel=0.01)


def build_town_base():
    clear_scene()
    m_grass = get_mat("grass")
    m_grass_l = get_mat("grass_light")
    m_soil = get_mat("soil")
    m_frame = get_mat("wood_frame")
    m_stone = get_mat("stone")
    m_stone_d = get_mat("stone_dark")
    m_stone_l = get_mat("stone_light")
    m_oak = get_mat("oak")
    m_wood_d = get_mat("wood_dark")
    m_metal = get_mat("metal_dark", metallic=0.45)
    cobbles = [get_mat("cobble", name="MAT_cobble"), get_mat("cobble_b", name="MAT_cobble_b"), get_mat("cobble_c", name="MAT_cobble_c")]

    # --- v1 terrain & rim (unchanged) --------------------------------------------------------------------------
    # Plinth is split so its top face never sits coplanar with the corner-terrace grass (z-fight -> brown patches in v1):
    # main block top = -2.0 (hidden under the terraces), south block top = -2.2 (= bottom of TERRAIN_terrace_corner).
    # v4: the box grew from X[-12.5,12.5] x Z[-8.2,25.5] to X[-15,16.5] x Z[-18.6,25.5] so the apartment plateau has
    # room for the west / north / east wings (cafe, library, back-yard slots); every terrace spans the full width.
    bw, bcx = BOX_X1 - BOX_X0, (BOX_X0 + BOX_X1) / 2  # 31.5, 0.75
    bl, bcz = BOX_Z1 - BOX_Z0, (BOX_Z0 + BOX_Z1) / 2  # 44.1, 3.45
    add_box("TERRAIN_plinth", bw, 1.4, 19.2 - BOX_Z0, m_soil, bcx, -2.7, (19.2 + BOX_Z0) / 2, bevel=0.04)
    add_box("TERRAIN_plinth_s", bw, 1.2, 6.3, m_soil, bcx, -2.8, 22.35, bevel=0.04)
    add_box("TERRAIN_rim_s", bw + 0.4, 0.36, 0.24, m_frame, bcx, -3.22, BOX_Z1 + 0.05, bevel=0.03)
    add_box("TERRAIN_rim_n", bw + 0.4, 0.36, 0.24, m_frame, bcx, -3.22, BOX_Z0 - 0.05, bevel=0.03)
    add_box("TERRAIN_rim_w", 0.24, 0.36, bl + 0.2, m_frame, BOX_X0 - 0.08, -3.22, bcz, bevel=0.03)
    add_box("TERRAIN_rim_e", 0.24, 0.36, bl + 0.2, m_frame, BOX_X1 + 0.08, -3.22, bcz, bevel=0.03)
    # Top face sits 2 cm BELOW y=0: apartment.glb's FLOOR_base (and the venue floors) top out at exactly y=0, and a
    # coplanar grass top z-fought through the living-room floor (green stripes) once the camera zoomed out.
    add_box("TERRAIN_plateau_high", bw, 1.96, 4.6 - BOX_Z0, m_grass, bcx, -1.02, (4.6 + BOX_Z0) / 2, bevel=0.03)
    add_box("TERRAIN_terrace_yard", bw, 1.2, 6.6, m_grass_l, bcx, -1.4, 7.9, bevel=0.03)
    add_box("TERRAIN_terrace_street", bw, 0.4, 8.0, m_grass, bcx, -1.8, 15.2, bevel=0.03)
    add_box("TERRAIN_terrace_corner", bw, 0.2, 6.3, m_grass_l, bcx, -2.1, 22.35, bevel=0.03)

    # Soil strata stripes on the cross-section faces (south + east edge) so the plinth reads as a cut of earth
    strata = Batch("TERRAIN_strata")
    for i, (yy, hh, mk) in enumerate([(-2.15, 0.1, "wood_frame"), (-2.55, 0.14, "wood_dark"), (-2.95, 0.1, "wood_frame")]):
        strata.box(bw - 0.1, hh, 0.02, get_mat(mk), bcx, yy, BOX_Z1 + 0.01)
        strata.box(0.02, hh, bl - 0.1, get_mat(mk), BOX_X1 + 0.01, yy, bcz)
    rng_s = seeded("strata")
    for i in range(33):
        sx = BOX_X0 + 0.5 + i * 0.95 + rng_s.uniform(-0.2, 0.2)
        strata.box(rng_s.uniform(0.18, 0.42), 0.13, 0.03, m_stone_d, sx, -2.2 - rng_s.uniform(0, 0.8), 25.52, bevel=0.02)
    strata.commit()

    # --- retaining walls with course lines + coping --------------------------------------------------------------
    # Plateau -> yard retaining wall, three pieces: the south-west stair (x -6.8) and the east garden stair (x 7.2) cut through it
    plateau_wall = ((BOX_X0, -7.7), (-5.9, 7.5), (8.3, BOX_X1))
    for wi, (wx0, wx1) in enumerate(plateau_wall):
        add_box(f"WALL_retaining_south_{wi}", wx1 - wx0, 0.84, 0.36, m_stone, (wx0 + wx1) / 2, -0.42, 4.78, bevel=0.03)
        add_box(f"WALL_retaining_cap_{wi}", wx1 - wx0 + 0.2, 0.08, 0.44, m_stone_d, (wx0 + wx1) / 2, 0.04, 4.78, bevel=0.02)
    add_box("RAIL_terrace_bar", 11.4, 0.05, 0.05, m_metal, 0, 0.72, 4.78, bevel=0.01)
    rails = Batch("RAIL_terrace_posts")
    for i in range(10):
        px = -5.5 + i * (11.0 / 9)
        rails.box(0.04, 0.72, 0.04, m_metal, px, 0.36, 4.78, bevel=0.008)
        rails.ico(0.035, m_metal, px, 0.74, 4.78, subdiv=0)
    rails.box(11.4, 0.04, 0.04, m_metal, 0, 0.4, 4.78)
    rails.commit()
    yard_wall = ((BOX_X0, -1.9), (1.9, BOX_X1))  # yard -> street drop, left and right of the central stair
    for wi, (wx0, wx1) in enumerate(yard_wall):
        # top 2 cm under the yard terrace plane (-0.8): the wall top is coplanar with the grass otherwise (hidden by the coping cap
        # except at its ends)
        add_box(f"WALL_retaining_yard_{'we'[wi]}", wx1 - wx0, 0.82, 0.36, m_stone, (wx0 + wx1) / 2, -1.23, 11.2, bevel=0.03)

    courses = Batch("DECO_wall_courses")
    rng_c = seeded("courses")

    def wall_courses(x0, x1, z_face, y_bot, y_top, rows):
        step = (y_top - y_bot) / rows
        for r in range(1, rows):
            courses.box(x1 - x0, 0.014, 0.012, m_stone_d, (x0 + x1) / 2, y_bot + r * step, z_face)
        for r in range(rows):
            x = x0 + rng_c.uniform(0.2, 0.9)
            while x < x1 - 0.1:
                courses.box(0.014, step * 0.9, 0.012, m_stone_d, x, y_bot + (r + 0.5) * step, z_face)
                x += rng_c.uniform(0.6, 1.1)

    for wx0, wx1 in ((BOX_X0, -7.7), (-5.9, 7.4), (8.3, BOX_X1)):
        wall_courses(wx0, wx1, 4.968, -0.8, 0.0, 3)
    for wx0, wx1 in yard_wall:
        wall_courses(wx0, wx1, 11.388, -1.6, -0.8, 3)
    # Coping caps on the yard->street retaining walls and low walls flanking the south corner stair
    for wx0, wx1 in yard_wall:
        courses.box(wx1 - wx0 - 0.2, 0.06, 0.44, m_stone_d, (wx0 + wx1) / 2, -0.77, 11.2, bevel=0.015)
    # A street slot deeper than the street terrace (s2: 8 m, its south edge at z 19.8) runs past the low wall at z 19.26:
    # the wall is cut under the slot and a stone bump-out carries the terrace out to the slot edge, so the empty pad does
    # not hang over the 0.4 m drop and the wall coping does not poke through a template floor standing on the slot.
    # The bump-out is inset 4 cm from the footprint so it stays inside the template plinth/floor (no coplanar side faces).
    low_wall_z0, low_wall_z1 = 19.14, 19.38
    bumpouts = []
    for slot in LAYOUT["slots"].values():
        sx, sy, sz = slot["origin"]
        sw, sd = slot["footprint"]
        if abs(sy - (-1.6)) < 1e-6 and sz - sd / 2 < low_wall_z0 and sz + sd / 2 > low_wall_z1:
            bumpouts.append((sx - sw / 2, sx + sw / 2, sz + sd / 2))

    def cut_wall(wx0, wx1):
        """(x0, x1, inset0, inset1) pieces of a low-wall run left after removing the bump-out spans (2 cm gap at a cut)."""
        pieces = [(wx0, wx1, 0.1, 0.1)]
        for bx0, bx1, _ in bumpouts:
            nxt = []
            for a, b, ia, ib in pieces:
                if bx1 <= a or bx0 >= b:
                    nxt.append((a, b, ia, ib))
                    continue
                if bx0 > a:
                    nxt.append((a, bx0, ia, 0.02))
                if bx1 < b:
                    nxt.append((bx1, b, 0.02, ib))
            pieces = nxt
        return [(a + ia, b - ib) for a, b, ia, ib in pieces if b - ib - (a + ia) > 0.3]

    for wx0, wx1 in yard_wall:
        for px0, px1 in cut_wall(wx0, wx1):
            xc = (px0 + px1) / 2
            courses.box(px1 - px0, 0.44, 0.24, m_stone, xc, -1.78, 19.26, bevel=0.02)
            courses.box(px1 - px0, 0.05, 0.3, m_stone_d, xc, -1.55, 19.26, bevel=0.012)
            wall_courses(px0, px1, 19.392, -2.0, -1.58, 1)
    for bi, (bx0, bx1, bz1) in enumerate(bumpouts):
        x0, x1, z0, z1 = bx0 + 0.04, bx1 - 0.04, 19.18, bz1 - 0.04
        add_box(f"WALL_slot_bumpout_{bi}", x1 - x0, 0.415, z1 - z0, m_stone, (x0 + x1) / 2, -1.8125, (z0 + z1) / 2, bevel=0.02)
        wall_courses(x0 + 0.05, x1 - 0.05, z1 + 0.012, -2.0, -1.62, 1)
    courses.commit()

    # --- east entry porch (door sweep clear X=5.6..8.4) + stone stair --------------------------------------------
    road_slabs("porch", 5.6, 8.4, -1.7, 1.7, 0.02, 0.004, cobbles)
    road_slabs("east_walk", 6.35, 8.05, 1.5, 4.7, 0.02, 0.004, cobbles)
    stair_run("STAIR_apt_yard", 7.2, 4.58, 1.7, 5, 0.0, 0.16, 0.32, -0.8, m_stone_l, m_stone)

    # --- v4 ring road around the apartment (back lane, east leg, west lane) + south-west stair down to the front yard ----
    for lane_id, (lx0, lx1, lz0, lz1) in LAYOUT["lanes"].items():
        road_slabs(f"ring_{lane_id}", lx0, lx1, lz0, lz1, 0.02, 0.004, cobbles)
    stair_run("STAIR_sw_yard", -6.8, 4.58, 1.6, 5, 0.0, 0.16, 0.32, -0.8, m_stone_l, m_stone)

    # --- reserved slots: a stone pad + a small sign; the controller hides them while a module stands on the slot ---------
    for sid, slot in LAYOUT["slots"].items():
        add_slot_marker(sid, slot, m_stone_l, m_wood_d, m_oak)

    # --- front yard: flagstone plaza, curved bench, pillar box, trees, planters -----------------------------------
    road_slabs("yard", -5.3, 6.1, 6.5, 11.1, -0.765, -0.788, cobbles)
    # stepping stones from the east stair foot to the plaza
    steps = Batch("ROAD_cobble_stepping")
    for i, (sx, sz, sr) in enumerate([(7.2, 6.55, 0.3), (6.95, 7.2, 0.27), (6.55, 7.75, 0.3), (6.15, 8.3, 0.26)]):
        steps.taper(sr * 2, sr * 1.7, sr * 1.8, sr * 1.5, 0.05, cobbles[i % 3], sx, -0.82, sz, rot=(0, 0.4 * i, 0))
    steps.commit()
    bench_curved("FURN_yard_bench", -2.4, -0.765, 8.1, m_oak, m_wood_d)
    pb = pillar_box("PROP_red_mailbox", 4.8, 0.25, 8.1, y_ground=-0.8)
    pb.commit(props={"propKey": "red_mailbox"})
    tree("yard_tree_w", -5.5, -0.8, 10.3, 1.2)
    tree("yard_tree_e", 15.4, -0.8, 8.2, 1.05)
    tree("back_tree_nw", -10.6, 0.0, -6.4, 1.25)
    tree("back_tree_ne", 10.5, 0.0, -11.5, 1.1)
    planter("yard_w", -4.3, -0.8, 5.28, 2.6)
    planter("yard_c", 0.9, -0.8, 5.28, 2.0, wood=False, flowers=("flower_yellow", "flower_orange", "flower_white"))
    planter("yard_e", 4.1, -0.8, 5.28, 1.6)
    bush("yard_a", -12.2, -0.8, 5.9, 1.15, flowers=("flower_pink", "flower_white"))
    bush("yard_b", -7.4, -0.8, 10.9, 1.0)
    bush("yard_c", 10.7, -0.8, 6.0, 1.1, flowers=("flower_yellow", "flower_white"))
    bush("yard_d", 15.4, -0.8, 6.4, 1.0, flowers=("flower_purple", "flower_pink"))
    bush("yard_e", -5.9, -0.8, 9.9, 0.8)
    bush("back_a", -12.8, 0.0, -4.8, 1.1, flowers=("flower_pink",))
    bush("back_b", -9.8, 0.0, -7.8, 1.0)
    bush("back_c", 13.5, 0.0, -11.0, 1.0, flowers=("flower_white", "flower_yellow"))
    bush("back_d", 14.8, 0.0, -1.2, 1.0)
    bush("street_a", -11.4, -1.6, 12.3, 1.0, flowers=("flower_orange",))
    bush("street_b", 12.7, -1.6, 12.1, 1.0, flowers=("flower_pink",))  # x 11.4 -> 12.7: clear of slot s2 (x 3.6..11.6)
    bush("street_c", -11.5, -1.6, 18.2, 0.9)
    bush("street_d", 12.7, -1.6, 18.0, 0.95, flowers=("flower_purple",))  # x 11.5 -> 12.7: clear of slot s2

    # --- central stone stair, avenue, corner stair ------------------------------------------------------------------
    stair_run("STAIR_alley_mid", 0, 11.19, 3.8, 5, -0.8, 0.16, 0.32, -1.6, m_stone_l, m_stone)
    road_slabs("alley", -3.2, 3.2, 12.7, 19.5, -1.565, -1.588, cobbles)
    stair_run("STAIR_alley_south", 0, 19.17, 3.8, 3, -1.6, 0.1333, 0.36, -2.0, m_stone_l, m_stone)
    road_slabs("corner", -5.0, 6.4, 20.3, 24.5, -1.965, -1.988, cobbles)

    # --- SW corner: the 24h convenience store now lives in its own cutaway module (venue_store.glb, origin (-7.8, -2.0, 22.4)).
    #     town_base keeps only the terrace it stands on, WP_TOWN_store_front and the plaza lamps/paths. --------------------

    # --- SE foreground corner: wooden signpost clearing (lowest landmark) -------------------------------------------
    build_signpost()

    # --- Street lamps (wrought iron, bracket arm + hexagonal lantern; clear of mailbox & building corners) ---------------
    lamp_iron("street_yard_w", -4.4, -0.8, 10.6, height=2.45, arm=(-1, 0.25))
    lamp_iron("street_yard_e", 4.4, -0.8, 10.6, height=2.45, arm=(1, 0.25))
    # alley lamps reach toward the street axis so the lanterns clear the cafe blade sign / library newsstand
    lamp_iron("street_alley_w", -2.5, -1.6, 18.6, height=2.45, arm=(1, 0.25))
    lamp_iron("street_alley_e", 2.5, -1.6, 18.6, height=2.45, arm=(-1, 0.25))

    # --- Anchors + Hitboxes + Waypoints (v1 contract, unchanged) -----------------------------------------------------
    add_empty("ANCHOR_apartment", 0, 0, 0)
    add_empty("ANCHOR_cafe", *LAYOUT_NODES["ANCHOR_cafe"]["position"])
    add_empty("ANCHOR_library", *LAYOUT_NODES["ANCHOR_library"]["position"])
    add_hitbox("HIT_VENUE_apartment", "apartment", 11.4, 3.0, 9.4, 0, 1.4, 0)
    add_hitbox("HIT_VENUE_front_yard", "front_yard", 12.0, 1.8, 5.2, 0, 0.1, 8.8)
    # HIT_VENUE_convenience_store moved to venue_store.glb (same world bounds, see scripts/check-town-contract.mjs `relocated`)
    add_hitbox("HIT_VENUE_signpost", "signpost", 4.6, 1.8, 4.2, 5.2, -1.1, 22.4)
    # every WP_TOWN_* of town-spec.ts (the template doors WP_TOWN_tpl_* come from the tpl_*.glb modules instead)
    wps = {
        name: tuple(node["position"])
        for name, node in LAYOUT_NODES.items()
        if name.startswith("WP_TOWN_") and not name.startswith("WP_TOWN_tpl_")
    }
    for k, (x, y, z) in wps.items():
        add_empty(k, x, y, z)
    export_module("town_base")


def arrow_board(b, mat, x, y, z, length, height, thick, yaw, point=1):
    """Pentagon arrow board in the XY plane (extruded along Z), pointing +X (point=1) or -X (point=-1)."""
    L, H, T = length, height, thick / 2
    tip = 0.2
    pts = [(-L / 2, -H / 2), (L / 2 - tip, -H / 2), (L / 2, 0), (L / 2 - tip, H / 2), (-L / 2, H / 2)]
    if point < 0:
        pts = [(-px, py) for px, py in pts][::-1]
    v = [(px, py, -T) for px, py in pts] + [(px, py, T) for px, py in pts]
    n = len(pts)
    f = [tuple(range(n - 1, -1, -1)), tuple(range(n, 2 * n))]
    for i in range(n):
        j = (i + 1) % n
        f.append((i, j, n + j, n + i))
    b.mesh(v, f, mat, x, y, z, rot=(0, yaw, 0))


def build_signpost():
    wood_d, wood_m, oak = get_mat("wood_dark"), get_mat("wood_mid"), get_mat("oak")
    iron, stone, stone_d = metal("iron"), get_mat("stone"), get_mat("stone_dark")
    sp = Batch("PROP_signpost", origin=(5.2, -1.12, 22.4))
    gy = -2.0
    sp.taper(0.46, 0.46, 0.3, 0.3, 0.16, stone, 5.2, gy, 22.4)
    sp.cyl(0.07, 0.095, 1.62, wood_d, 5.2, gy + 0.16 + 0.81, 22.4, segs=8)
    sp.cyl(0.0, 0.11, 0.1, wood_d, 5.2, gy + 1.82, 22.4, segs=8)
    for by in (-0.58, -0.9, -1.2):
        sp.cyl(0.105, 0.105, 0.035, iron, 5.2, by, 22.4, segs=8)
    boards = [(-0.58, 1.1, 0.22, 1, oak), (-0.9, 0.95, -0.28, -1, wood_m), (-1.2, 0.9, 0.1, 1, oak)]
    for by, ln, yaw, pt, mat in boards:
        ox = math.cos(yaw) * ln * 0.38 * pt
        oz = -math.sin(yaw) * ln * 0.38 * pt
        arrow_board(sp, mat, 5.2 + ox, by, 22.4 + oz + 0.1, ln, 0.22, 0.05, yaw, pt)
        for k in range(3):
            tx = 5.2 + ox + math.cos(yaw) * (-0.25 + k * 0.2) * pt * 0.9
            tz = 22.4 + oz + 0.1 - math.sin(yaw) * (-0.25 + k * 0.2) * pt * 0.9 + 0.03
            sp.box(0.14, 0.04, 0.012, wood_d, tx, by, tz, rot=(0, yaw, 0))
    sp.commit(props={"propKey": "signpost"})
    # clearing: stone ring bed, flowers, stepping stones, ground lantern
    ring = Batch("DECO_signpost_ring")
    for i in range(12):
        a = i * math.tau / 12
        ring.box(0.28, 0.2, 0.16, stone_d if i % 2 else stone, 5.2 + math.cos(a) * 0.75, -1.9, 22.4 + math.sin(a) * 0.75, bevel=0.02, rot=(0, -a + math.pi / 2, 0))
    ring.cyl(0.7, 0.7, 0.06, get_mat("soil"), 5.2, -1.95, 22.4, segs=16)
    rng = seeded("sign_flowers")
    fm = [get_mat(k) for k in ("flower_pink", "flower_yellow", "flower_white", "flower_purple")]
    for i in range(14):
        a, r = rng.uniform(0, math.tau), rng.uniform(0.18, 0.62)
        ring.cyl(0.012, 0.012, 0.16, get_mat("leaf"), 5.2 + math.cos(a) * r, -1.87, 22.4 + math.sin(a) * r, segs=4)
        ring.ico(0.05, rng.choice(fm), 5.2 + math.cos(a) * r, -1.78, 22.4 + math.sin(a) * r, subdiv=0)
    ring.box(0.5, 0.3, 0.4, get_mat("wood_light"), 6.55, -1.85, 22.9, bevel=0.012, rot=(0, 0.4, 0))
    ring.box(0.12, 0.2, 0.12, iron, 6.4, -1.75, 22.55, bevel=0.01)
    ring.cyl(0.07, 0.07, 0.14, get_mat("lamp_shade", name="MAT_signpost_lantern", emissive="#ffd28a", emissive_strength=0.4), 6.4, -1.63, 22.55, segs=6)
    ring.commit()


# ---------------------------------------------------------------------------
# Shared building helpers (cafe + library + templates)
# ---------------------------------------------------------------------------
def tiled_hip(prefix, ye, a, b, ta, tb, yt, base_mat, tile_mats, tile_w=0.3, courses=9, ridge_mat=None, ridge_mode="line", cx=0.0, cz=0.0):
    """
    Hip roof sitting on top of the (unchanged) v1 ROOF slabs: solid hull + courses of individual tiles on every slope.
    Footprint half extents (a, b) at eave height ye, top rectangle half extents (ta, tb) at height yt.
    Emits ROOF_<prefix>_hip (hull), ROOF_<prefix>_tiles (tiles), ROOF_<prefix>_ridge (caps) so the whole roof fades with the shell.
    """
    rng = seeded(prefix)
    hull = Batch(f"ROOF_{prefix}_hip")
    v = [
        (cx - a, ye - 0.03, cz - b), (cx + a, ye - 0.03, cz - b), (cx + a, ye - 0.03, cz + b), (cx - a, ye - 0.03, cz + b),
        (cx - a, ye, cz - b), (cx + a, ye, cz - b), (cx + a, ye, cz + b), (cx - a, ye, cz + b),
        (cx - ta, yt, cz - tb), (cx + ta, yt, cz - tb), (cx + ta, yt, cz + tb), (cx - ta, yt, cz + tb),
    ]
    f = [(0, 1, 2, 3), (4, 5, 9, 8), (5, 6, 10, 9), (6, 7, 11, 10), (7, 4, 8, 11), (8, 9, 10, 11), (0, 1, 5, 4), (1, 2, 6, 5), (2, 3, 7, 6), (3, 0, 4, 7)]
    hull.mesh(v, f, base_mat)
    hull.commit()

    tiles = Batch(f"ROOF_{prefix}_tiles")
    thick = 0.035
    dy = yt - ye
    # south / north slopes
    run_z = b - tb
    alpha = math.atan2(dy, run_z)
    len_z = math.hypot(run_z, dy)
    # east / west slopes
    run_x = a - ta
    beta = math.atan2(dy, run_x)
    len_x = math.hypot(run_x, dy)
    for j in range(courses):
        t = (j + 0.5) / courses
        lift = j * 0.0035
        # N/S slopes. Only the camera-facing (+Z / +X) slopes get individual tiles; the hidden back slopes get one strip per course.
        xc = a - t * (a - ta)
        zc = b - t * run_z
        yc = ye + t * dy
        depth = len_z / courses * 1.2
        n = max(1, round(2 * xc / tile_w))
        w = 2 * xc / n - 0.025
        for sgn, rx in ((1, alpha), (-1, -alpha)):
            nrm = (0.0, math.cos(alpha), sgn * math.sin(alpha))
            if sgn < 0:
                tiles.box(2 * xc, thick, depth, tile_mats[j % len(tile_mats)], cx, yc + nrm[1] * (thick / 2 + lift), cz + sgn * zc + nrm[2] * (thick / 2 + lift), rot=(rx, 0, 0))
                continue
            for i in range(n):
                px = -xc + (i + 0.5) * 2 * xc / n
                tiles.box(w, thick, depth, rng.choice(tile_mats), cx + px, yc + nrm[1] * (thick / 2 + lift), cz + sgn * zc + nrm[2] * (thick / 2 + lift), rot=(rx, 0, 0))
        # E/W slopes
        xc2 = a - t * run_x
        zh = b - t * (b - tb)
        yc2 = ye + t * dy
        depth2 = len_x / courses * 1.2
        n2 = max(1, round(2 * zh / tile_w))
        w2 = 2 * zh / n2 - 0.025
        for sgn, rz in ((1, -beta), (-1, beta)):
            nrm = (sgn * math.sin(beta), math.cos(beta), 0.0)
            if sgn < 0:
                tiles.box(depth2, thick, 2 * zh, tile_mats[j % len(tile_mats)], cx + sgn * xc2 + nrm[0] * (thick / 2 + lift), yc2 + nrm[1] * (thick / 2 + lift), cz, rot=(0, 0, rz))
                continue
            for i in range(n2):
                pz = -zh + (i + 0.5) * 2 * zh / n2
                tiles.box(depth2, thick, w2, rng.choice(tile_mats), cx + sgn * xc2 + nrm[0] * (thick / 2 + lift), yc2 + nrm[1] * (thick / 2 + lift), cz + pz, rot=(0, 0, rz))
    tiles.commit()

    ridge = Batch(f"ROOF_{prefix}_ridge")
    rm = ridge_mat or tile_mats[-1]
    if ridge_mode == "line":
        ridge.box(2 * ta + 0.3, 0.1, 0.16, rm, cx, yt + 0.04, cz, bevel=0.015)
        for sx in (-1, 1):
            for sz in (-1, 1):
                ridge.cyl_between((cx + sx * ta, yt + 0.03, cz), (cx + sx * (a - 0.05), ye + 0.03, cz + sz * (b - 0.05)), 0.035, rm, segs=5)
    else:
        ridge.box(2 * ta + 0.14, 0.07, 0.14, rm, cx, yt + 0.02, cz + tb, bevel=0.012)
        ridge.box(2 * ta + 0.14, 0.07, 0.14, rm, cx, yt + 0.02, cz - tb, bevel=0.012)
        ridge.box(0.14, 0.07, 2 * tb + 0.14, rm, cx + ta, yt + 0.02, cz, bevel=0.012)
        ridge.box(0.14, 0.07, 2 * tb + 0.14, rm, cx - ta, yt + 0.02, cz, bevel=0.012)
        for sx in (-1, 1):
            for sz in (-1, 1):
                ridge.cyl_between((cx + sx * ta, yt + 0.02, cz + sz * tb), (cx + sx * (a - 0.05), ye + 0.03, cz + sz * (b - 0.05)), 0.03, rm, segs=5)
    # eave strips
    for sz in (-1, 1):
        ridge.box(2 * a + 0.02, 0.07, 0.05, rm, cx, ye + 0.03, cz + sz * (b + 0.0), bevel=0.01)
    for sx in (-1, 1):
        ridge.box(0.05, 0.07, 2 * b + 0.02, rm, cx + sx * a, ye + 0.03, cz, bevel=0.01)
    ridge.commit()


def brick_courses(b, face, axis_len, center, y0, y1, row=0.12, rng=None, mats=None, patches=60):
    """Brick course lines + random brick patches on a wall face. face: '+x' (east, plane x=center[0]) or '+z' (south, plane z=center[1])."""
    rng = rng or seeded("brick")
    line = mats[0]
    n = int((y1 - y0) / row)
    cx, cz = center
    for r in range(1, n):
        yy = y0 + r * row
        if face == "+x":
            b.box(0.012, 0.012, axis_len, line, cx, yy, cz)
        else:
            b.box(axis_len, 0.012, 0.012, line, cx, yy, cz)
    for _ in range(patches):
        yy = y0 + (rng.randrange(n) + 0.5) * row
        off = rng.uniform(-axis_len / 2 + 0.1, axis_len / 2 - 0.1)
        m = rng.choice(mats[1:])
        if face == "+x":
            b.box(0.012, row * 0.85, 0.22, m, cx, yy, cz + off)
        else:
            b.box(0.22, row * 0.85, 0.012, m, cx + off, yy, cz)


def pendant(name, x, y, z, support_y, mat_emissive, light=None, shade_r=0.17, shade_h=0.22):
    """Cone pendant lamp: emissive LAMP_SHADE_<name> (pivot = (x,y,z)) + brass socket/cord to support_y (+ optional point light)."""
    s = Batch(f"LAMP_SHADE_{name}", origin=(x, y, z))
    s.cyl(0.05, shade_r, shade_h, mat_emissive, x, y, z, segs=10)
    s.commit()
    acc = Batch(f"FURN_pendant_{name}")
    brass = get_mat("brass", metallic=0.6)
    acc.cyl(0.03, 0.04, 0.07, brass, x, y + shade_h / 2 + 0.03, z, segs=8)
    acc.cyl(0.07, 0.07, 0.03, brass, x, y - shade_h / 2 - 0.01, z, segs=8)
    top = y + shade_h / 2 + 0.06
    if support_y - top > 0.02:
        acc.cyl(0.008, 0.008, support_y - top, metal("iron"), x, top + (support_y - top) / 2, z, segs=4)
    acc.cyl(0.05, 0.05, 0.02, brass, x, support_y - 0.005, z, segs=8)
    acc.commit()
    if light:
        add_point_light(f"LIGHT_lamp_{name}", x, y - 0.12, z, light[0], 1.6, 12.0)


def arch_prism(b, mat, cx, cz, half_w, y0, y_spring, depth, steps=10, axis="z"):
    """
    Arched-window slab: flat bottom at y0, semicircular top springing from y_spring.
    axis='z' faces +Z (south): centre x = cx, thin axis z centred on cz.   axis='x' faces +X (east): thin axis x centred on cx, centre z = cz.
    """
    pts = [(-half_w, y0), (half_w, y0)]
    for i in range(steps + 1):
        th = math.pi * i / steps
        pts.append((math.cos(th) * half_w, y_spring + math.sin(th) * half_w))
    n = len(pts)
    h = depth / 2
    if axis == "z":
        verts = [(cx + px, py, cz + h) for px, py in pts] + [(cx + px, py, cz - h) for px, py in pts]
    else:  # viewer at +X looks toward -X: screen-right is -Z
        verts = [(cx + h, py, cz - px) for px, py in pts] + [(cx - h, py, cz - px) for px, py in pts]
    faces = [tuple(range(n)), tuple(range(2 * n - 1, n - 1, -1))]
    for i in range(n):
        j = (i + 1) % n
        faces.append((i, j, n + j, n + i))
    b.mesh(verts, faces, mat)


def mug(b, x, y, z, mat, r=0.04, h=0.07):
    b.cyl(r, r * 0.9, h, mat, x, y + h / 2, z, segs=8)
    b.box(0.012, h * 0.55, 0.03, mat, x + r + 0.006, y + h / 2, z)


def potted_plant(b, x, y, z, s=1.0, pot="leather", leaves=("leaf", "leaf_light")):
    rng = seeded(f"plant{x:.2f}{z:.2f}")
    b.cyl(0.16 * s, 0.11 * s, 0.26 * s, get_mat(pot), x, y + 0.13 * s, z, segs=8)
    b.cyl(0.17 * s, 0.17 * s, 0.03 * s, get_mat("wood_dark"), x, y + 0.27 * s, z, segs=8)
    for i in range(7):
        a = i * math.tau / 7 + rng.uniform(-0.3, 0.3)
        h = rng.uniform(0.28, 0.5) * s
        tip = (x + math.cos(a) * 0.2 * s, y + 0.27 * s + h, z + math.sin(a) * 0.2 * s)
        b.cyl_between((x, y + 0.27 * s, z), tip, 0.012 * s, get_mat("leaf_dark"), segs=4)
        b.ico(0.1 * s, get_mat(rng.choice(leaves)), tip[0], tip[1], tip[2], subdiv=1, scale=(1.0, 0.6, 1.0), jitter=0.015, rng=rng)


# ---------------------------------------------------------------------------
# 2. venue_cafe.glb (local origin = (-7.0, -1.6, 16.1))
# ---------------------------------------------------------------------------
def build_venue_cafe():
    clear_scene()
    m_brick = get_mat("brick")
    m_trim = get_mat("brick_trim")
    m_floor = get_mat("oak")
    m_wood = get_mat("wood_mid")
    m_wood_d = get_mat("wood_dark")
    m_wood_l = get_mat("wood_light")
    m_roof = get_mat("roof_cafe")
    m_leather = get_mat("leather")
    m_awning_r = get_mat("awning_red")
    m_awning_c = get_mat("awning_cream")
    m_win = get_mat("window_warm", name="MAT_win_cafe", emissive="#ffc970", emissive_strength=0.45)
    iron, brass = metal("iron"), get_mat("brass", metallic=0.6)
    cream, teal = get_mat("cream"), get_mat("teal_tile")
    glass = get_mat("glass", name="MAT_glass", alpha=0.28)
    pend_mat = lambda n: get_mat("lamp_shade", name=f"MAT_shade_{n}", emissive="#ffd28a", emissive_strength=0.6)

    # ---- v1 contract shell: coordinates unchanged ------------------------------------------------------------------
    add_box("FLOOR_cafe", 6.77, 0.14, 5.77, m_floor, 0, 0.07, 0, bevel=0.02)
    add_box("WALL_cafe_n", 6.8, 2.45, 0.18, m_brick, 0, 1.28, -2.81, bevel=0.02)
    add_box("WALL_cafe_w", 0.18, 2.45, 5.8, m_brick, -3.31, 1.28, 0, bevel=0.02)
    add_box("TRIM_cafe_n", 6.6, 0.14, 0.04, m_wood_d, 0, 0.18, -2.7, bevel=0.01)
    add_box("WALL_FRONT_cafe_corner_s", 6.8, 2.45, 0.18, m_brick, 0, 1.28, 2.81, bevel=0.02)
    add_box("WALL_FRONT_cafe_corner_e", 0.18, 2.45, 5.8, m_brick, 3.31, 1.28, 0, bevel=0.02)
    add_box("ROOF_cafe_corner", 7.3, 0.32, 6.3, m_roof, 0, 2.66, 0, bevel=0.06)
    add_box("ROOF_cafe_corner_cap", 5.8, 0.22, 4.8, m_roof, 0, 2.86, 0, bevel=0.08)
    add_box("ROOF_cafe_corner_chimney", 0.56, 0.65, 0.56, m_brick, -2.2, 2.95, -1.8, bevel=0.03)
    add_box("ROOF_cafe_corner_trim", 7.45, 0.08, 6.45, m_trim, 0, 2.52, 0, bevel=0.02)
    for i in range(6):
        aw_m = m_awning_r if i % 2 == 0 else m_awning_c
        add_box(f"WALL_FRONT_cafe_corner_e_awning_{i}", 0.72, 0.08, 0.52, aw_m, 3.68, 2.08, -1.65 + i * 0.52, bevel=0.015, rot_z=-0.28)
    add_box("WINDOW_GLOW_cafe_rain", 0.08, 1.25, 2.3, m_win, 3.38, 1.32, -0.5, bevel=0.01)

    # ---- tiled hip roof + chimney detail (fades with ROOF_cafe_corner_*) ---------------------------------------------
    tiled_hip("cafe_corner", ye=2.85, a=3.65, b=3.15, ta=0.5, tb=0.03, yt=3.42, base_mat=get_mat("tile_c"),
              tile_mats=[get_mat("tile_a"), get_mat("tile_b"), get_mat("tile_c")], tile_w=0.34, courses=10, ridge_mat=get_mat("roof_cafe"))
    ch = Batch("ROOF_cafe_corner_chimney_detail")
    bl, bd = get_mat("brick_light"), get_mat("brick_dark")
    for yy in (2.78, 2.98, 3.18):
        ch.box(0.62, 0.035, 0.62, m_trim, -2.2, yy, -1.8, bevel=0.006)
    for yy in (2.7, 2.82, 2.94, 3.06, 3.18, 3.26):
        ch.box(0.575, 0.012, 0.575, bd, -2.2, yy, -1.8)
    ch.box(0.74, 0.08, 0.74, m_trim, -2.2, 3.31, -1.8, bevel=0.012)
    ch.box(0.64, 0.05, 0.64, bd, -2.2, 3.37, -1.8, bevel=0.008)
    for px in (-2.34, -2.06):
        ch.cyl(0.075, 0.085, 0.2, get_mat("brick_light"), px, 3.5, -1.8, segs=8)
        ch.cyl(0.095, 0.095, 0.03, get_mat("brick_dark"), px, 3.61, -1.8, segs=8)
    ch.commit()

    # ---- facade detail on the cutaway (S + E) faces: named WALL_FRONT_* so it fades with the walls --------------------
    fe = Batch("WALL_FRONT_cafe_corner_e_facade")
    rng = seeded("cafe_facade")
    bmats = [m_brick, get_mat("brick_dark"), get_mat("brick_light")]
    brick_courses(fe, "+x", 5.8, (3.404, 0.0), 0.5, 2.45, mats=[bmats[1], bmats[1], bmats[2], bmats[1]], rng=rng, patches=44)
    fe.box(0.1, 0.46, 5.9, get_mat("brick_dark"), 3.45, 0.29, 0.0, bevel=0.01)  # stone-brick plinth
    fe.box(0.14, 0.12, 5.9, m_trim, 3.47, 2.47, 0.0, bevel=0.012)  # cornice
    for k in range(12):
        fe.box(0.17, 0.06, 0.12, m_trim, 3.46, 2.38, -2.7 + k * 0.49)  # dentils
    # corner quoins (SE corner, both faces)
    for i in range(9):
        yy = 0.6 + i * 0.2
        ln = 0.34 if i % 2 == 0 else 0.2
        fe.box(0.08, 0.17, ln, m_trim, 3.44, yy, 2.9 - ln / 2 - 0.0, bevel=0.01)
    for sz in (-1,):
        for i in range(9):
            yy = 0.6 + i * 0.2
            ln = 0.34 if i % 2 == 0 else 0.2
            fe.box(0.08, 0.17, ln, m_trim, 3.44, yy, -2.9 + ln / 2, bevel=0.01)
    # shopfront: frame around WINDOW_GLOW_cafe_rain (z -1.65..0.65, y 0.7..1.95) + glazed door at z = 0
    for zz in (-1.69, 0.69):
        fe.box(0.1, 1.5, 0.08, m_wood_d, 3.45, 1.32, zz, bevel=0.01)
    fe.box(0.12, 0.08, 2.5, m_wood_d, 3.46, 1.99, -0.5, bevel=0.01)
    fe.box(0.15, 0.06, 2.5, m_trim, 3.47, 0.66, -0.5, bevel=0.01)  # sill
    for zz in (-1.1, -0.5):
        fe.box(0.07, 1.25, 0.04, m_wood_d, 3.44, 1.32, zz)
    for zz in (-0.45, 0.45):
        fe.box(0.1, 1.95, 0.07, m_wood_d, 3.45, 1.1, zz, bevel=0.008)  # door posts down to the floor
    fe.box(0.1, 0.5, 0.9, m_wood, 3.44, 0.45, 0.0, bevel=0.01)  # kick panel
    fe.box(0.07, 0.04, 0.9, m_wood_d, 3.44, 0.72, 0.0)
    fe.cyl(0.02, 0.02, 0.4, brass, 3.52, 1.1, 0.3, segs=6)  # long brass pull
    pixel_text(fe, "OPEN", get_mat("awning_red"), 3.5, 1.65, 0.0, px=0.028, depth=0.012, face="+x")
    # awning supports + scalloped valance
    for zz in (-1.88, 1.18):
        fe.cyl_between((3.42, 1.7, zz), (4.0, 1.93, zz), 0.014, iron, segs=5)
    for i in range(6):
        aw = m_awning_r if i % 2 == 0 else m_awning_c
        fe.box(0.035, 0.13, 0.5, aw, 4.0, 1.9, -1.65 + i * 0.52, bevel=0.006)
        fe.taper(0.035, 0.46, 0.035, 0.1, 0.07, aw, 4.0, 1.835, -1.65 + i * 0.52, rot=(0, 0, math.pi))
    # blade sign "CAFE" hanging from a bracket at the south end of the east face
    fe.cyl_between((3.42, 2.2, 2.45), (4.0, 2.2, 2.45), 0.016, iron, segs=5)
    fe.cyl_between((3.42, 1.92, 2.45), (3.8, 2.2, 2.45), 0.012, iron, segs=4)
    for xx in (3.5, 3.92):
        fe.cyl_between((xx, 2.2, 2.45), (xx, 1.98, 2.45), 0.008, iron, segs=4)
    fe.box(0.62, 0.46, 0.05, m_wood_d, 3.71, 1.75, 2.45, bevel=0.012)
    fe.box(0.55, 0.39, 0.012, get_mat("chalkboard"), 3.71, 1.75, 2.482)
    pixel_text(fe, "CAFE", get_mat("cream"), 3.71, 1.75, 2.495, px=0.022, depth=0.01, face="+z")
    fe.ico(0.04, brass, 4.0, 2.2, 2.45, subdiv=1)
    # downspout
    fe.cyl_between((3.47, 2.45, 2.86), (3.47, 0.14, 2.86), 0.03, get_mat("copper"), segs=6)
    fe.commit()

    fs = Batch("WALL_FRONT_cafe_corner_s_facade")
    brick_courses(fs, "+z", 6.8, (0.0, 2.904), 0.5, 2.45, mats=[bmats[1], bmats[1], bmats[2], bmats[1]], rng=seeded("cafe_south"), patches=50)
    fs.box(6.9, 0.46, 0.1, get_mat("brick_dark"), 0, 0.29, 2.95, bevel=0.01)
    fs.box(6.9, 0.12, 0.14, m_trim, 0, 2.47, 2.97, bevel=0.012)
    for k in range(14):
        fs.box(0.12, 0.06, 0.17, m_trim, -3.25 + k * 0.5, 2.38, 2.96)
    for i in range(9):
        yy = 0.6 + i * 0.2
        ln = 0.34 if i % 2 == 0 else 0.2
        fs.box(ln, 0.17, 0.08, m_trim, -3.4 + ln / 2, yy, 2.94, bevel=0.01)
    # two street windows with flower boxes (day glass, not emissive so the shell still fades cleanly)
    for wx in (-1.55, 1.2):
        fs.box(1.5, 0.08, 0.1, m_wood_d, wx, 2.1, 2.95, bevel=0.01)
        fs.box(1.5, 1.2, 0.03, get_mat("window_day"), wx, 1.5, 2.915)
        for sx in (-0.72, 0.72):
            fs.box(0.08, 1.28, 0.1, m_wood_d, wx + sx, 1.5, 2.95, bevel=0.01)
        fs.box(0.06, 1.2, 0.07, m_wood_d, wx, 1.5, 2.945)
        fs.box(1.5, 0.06, 0.06, m_wood_d, wx, 1.5, 2.945)
        fs.box(1.66, 0.07, 0.2, m_trim, wx, 0.88, 2.98, bevel=0.01)
        fs.box(1.4, 0.2, 0.2, m_wood, wx, 0.72, 3.02, bevel=0.015)
        fs.box(1.32, 0.03, 0.16, get_mat("soil"), wx, 0.83, 3.02)
        for k in range(5):
            fs.ico(0.09, get_mat("leaf" if k % 2 else "leaf_light"), wx - 0.56 + k * 0.28, 0.93, 3.02, subdiv=1, scale=(1, 0.8, 1))
            fs.ico(0.04, get_mat(("flower_pink", "flower_yellow", "flower_white")[k % 3]), wx - 0.5 + k * 0.28, 1.02, 3.05, subdiv=0)
    fs.commit()

    # rain streaks + drops on the shopfront glass (fade with the east wall)
    rn = Batch("WALL_FRONT_cafe_corner_e_rain")
    rr = seeded("rain")
    rmat = get_mat("rain")
    for i in range(46):
        zz = rr.uniform(-1.6, 0.6)
        if abs(zz) < 0.5:
            continue
        yy = rr.uniform(0.85, 1.9)
        ln = rr.uniform(0.1, 0.42)
        rn.box(0.012, ln, 0.014, rmat, 3.43, yy, zz)
        rn.ico(0.017, rmat, 3.43, yy - ln / 2 - 0.02, zz, subdiv=0, scale=(0.5, 1.2, 1.0))
    for i in range(18):
        rn.ico(0.016, rmat, 3.43, rr.uniform(0.75, 1.9), rr.uniform(-1.6, 0.6), subdiv=0)
    rn.commit()

    # ---- interior: floor, wainscot, rug, wall art ---------------------------------------------------------------------
    d = Batch("DECO_cafe_interior")
    oak_d = get_mat("oak_dark")
    for k in range(14):
        d.floor_quad(-3.15 + k * 0.45, 0.144, 0, 0.014, 5.7, oak_d)
    checker_a, checker_b = get_mat("cream"), get_mat("brick_dark")
    for ix in range(12):
        for iz in range(4):
            d.floor_quad(-1.55 + ix * 0.3 + 0.15, 0.148, -2.6 + iz * 0.3 + 0.15, 0.3, 0.3, checker_a if (ix + iz) % 2 == 0 else checker_b)
    d.box(1.7, 0.012, 3.0, get_mat("rug_red"), -1.75, 0.146, 0.85, bevel=0.003)
    d.box(1.5, 0.014, 2.8, get_mat("rug_cream"), -1.75, 0.149, 0.85, bevel=0.003)
    # wainscot on N + W walls
    d.box(6.4, 0.86, 0.03, m_wood_d, 0, 0.57, -2.705)
    d.box(0.03, 0.86, 5.4, m_wood_d, -3.205, 0.57, 0)
    for k in range(15):
        d.box(0.03, 0.78, 0.035, m_wood, -3.1 + k * 0.45, 0.57, -2.68)
    for k in range(14):
        d.box(0.035, 0.78, 0.03, m_wood, -3.18, 0.57, -2.5 + k * 0.4)
    d.box(6.5, 0.05, 0.06, m_wood_l, 0, 1.03, -2.7, bevel=0.01)
    d.box(0.06, 0.05, 5.5, m_wood_l, -3.2, 1.03, 0, bevel=0.01)
    # tufted leather booth panel on the west wall
    d.box(0.08, 0.95, 3.1, get_mat("brick_dark"), -3.16, 1.5, 0.85, bevel=0.015)
    for r in range(4):
        for c in range(8):
            d.box(0.03, 0.03, 0.03, brass, -3.115, 1.15 + r * 0.22, -0.55 + c * 0.38, rot=(0.6, 0.6, 0.0))
    # record sleeves on the west wall above booths + framed prints on the north wall
    sleeve = ["book_red", "book_blue", "book_yellow", "book_green", "book_orange", "book_teal"]
    for i in range(5):
        d.box(0.02, 0.3, 0.3, get_mat("wood_dark"), -3.19, 2.12, -0.5 + i * 0.5)
        d.box(0.025, 0.25, 0.25, get_mat(sleeve[i % 6]), -3.18, 2.12, -0.5 + i * 0.5)
        d.cyl(0.09, 0.09, 0.012, get_mat("vinyl"), -3.165, 2.12, -0.5 + i * 0.5, segs=12, axis="x")
    for i, (px, pw, ph) in enumerate([(-2.2, 0.5, 0.65), (-1.65, 0.4, 0.4)]):
        d.box(pw + 0.06, ph + 0.06, 0.03, m_wood_d, px, 1.75 if i == 0 else 1.62, -2.695)
        d.box(pw, ph, 0.012, get_mat(["book_blue", "book_orange"][i]), px, 1.75 if i == 0 else 1.62, -2.68)
    d.cyl(0.19, 0.19, 0.04, m_wood_d, 2.1, 1.95, -2.7, segs=16, axis="z")  # wall clock
    d.cyl(0.16, 0.16, 0.02, cream, 2.1, 1.95, -2.675, segs=16, axis="z")
    d.box(0.012, 0.12, 0.012, iron, 2.1, 1.99, -2.66)
    d.box(0.09, 0.012, 0.012, iron, 2.14, 1.95, -2.66)
    # sill display on the east side (kept clear of the entry sprite at z = 0)
    for k, (zz, kind) in enumerate([(-1.5, "plant"), (-1.18, "books"), (-0.86, "cup")]):
        if kind == "plant":
            potted_plant(d, 3.04, 0.70, zz, 0.55)
        elif kind == "books":
            d.box(0.16, 0.05, 0.24, get_mat("book_red"), 3.04, 0.725, zz, bevel=0.0)
            d.box(0.15, 0.05, 0.22, get_mat("book_blue"), 3.04, 0.775, zz, bevel=0.0)
        else:
            mug(d, 3.04, 0.70, zz, cream)
    # window-side console (stands on its own legs: the east wall fades away on L1 entry, so nothing may hang from it)
    d.box(0.3, 0.04, 1.06, m_wood_d, 3.04, 0.68, -1.15, bevel=0.0)
    for lz in (-1.62, -0.68):
        for lx in (2.93, 3.15):
            d.box(0.04, 0.54, 0.04, m_wood_d, lx, 0.41, lz)
    d.box(0.26, 0.03, 0.04, m_wood_d, 3.04, 0.3, -1.62)
    d.box(0.26, 0.03, 0.04, m_wood_d, 3.04, 0.3, -0.68)
    d.commit()

    # ---- bar: counter, espresso machine, pour-over stand, pastry dome -----------------------------------------------
    c = Batch("PROP_cafe_counter", origin=(0.3, 0.56, -1.58))
    c.box(3.46, 0.1, 0.66, m_wood_d, 0.3, 0.19, -1.58)
    c.box(3.5, 0.8, 0.72, m_wood, 0.3, 0.64, -1.58, bevel=0.02)
    for k in range(17):
        c.box(0.17, 0.68, 0.02, m_wood_l if k % 2 else m_floor, -1.33 + k * 0.205, 0.62, -1.22)
    c.box(3.5, 0.12, 0.03, teal, 0.3, 0.97, -1.215, bevel=0.008)
    c.cyl(0.022, 0.022, 3.3, brass, 0.3, 0.3, -1.09, segs=8, axis="x")
    for px in (-1.3, -0.1, 1.0, 1.9):
        c.cyl_between((px, 0.14, -1.09), (px, 0.3, -1.09), 0.02, brass, segs=6)
    c.box(0.04, 0.8, 0.72, m_wood_d, 2.07, 0.64, -1.58)
    c.commit(props={"propKey": "cafe_counter"})
    add_box("FURN_cafe_counter_top", 3.6, 0.06, 0.8, m_trim, 0.3, 1.07, -1.58, bevel=0.02)

    es = Batch("FURN_cafe_espresso", origin=(-0.65, 1.31, -1.58))
    ep = get_mat("espresso", metallic=0.65)
    es.box(0.66, 0.04, 0.46, iron, -0.65, 1.12, -1.58, bevel=0.01)
    es.box(0.62, 0.34, 0.42, ep, -0.65, 1.31, -1.58, bevel=0.025)
    es.box(0.64, 0.05, 0.44, get_mat("awning_red"), -0.65, 1.2, -1.58, bevel=0.01)
    for rx in (-0.93, -0.37):
        for rz in (-1.75, -1.41):
            es.cyl(0.008, 0.008, 0.08, brass, rx, 1.52, rz, segs=4)
    es.box(0.58, 0.012, 0.012, brass, -0.65, 1.56, -1.41)
    es.box(0.58, 0.012, 0.012, brass, -0.65, 1.56, -1.75)
    for gx in (-0.82, -0.48):
        es.cyl(0.04, 0.045, 0.07, iron, gx, 1.25, -1.37, segs=8)
        es.box(0.035, 0.03, 0.17, m_wood_d, gx, 1.23, -1.3)
        es.cyl(0.03, 0.03, 0.04, cream, gx, 1.17, -1.32, segs=8)
    es.cyl_between((-0.9, 1.42, -1.38), (-0.93, 1.16, -1.3), 0.011, ep, segs=5)
    es.cyl_between((-0.4, 1.42, -1.38), (-0.37, 1.16, -1.3), 0.011, ep, segs=5)
    es.cyl(0.04, 0.04, 0.025, cream, -0.65, 1.38, -1.365, segs=12, axis="z")
    for k in range(3):
        mug(es, -0.83 + k * 0.18, 1.48, -1.58, cream, r=0.035, h=0.05)
    es.ico(0.035, brass, -0.65, 1.5, -1.58, subdiv=1)
    es.commit()

    bp = Batch("FURN_cafe_bar_props")
    # grinder
    bp.box(0.2, 0.1, 0.24, iron, -1.15, 1.15, -1.58, bevel=0.01)
    bp.cyl(0.095, 0.045, 0.22, get_mat("choc"), -1.15, 1.31, -1.6, segs=8)
    bp.box(0.04, 0.12, 0.04, iron, -1.15, 1.17, -1.46)
    # cups + saucers near the pass
    for k in range(3):
        bp.cyl(0.07, 0.07, 0.012, cream, -0.1 + k * 0.17, 1.116, -1.38, segs=10)
        mug(bp, -0.1 + k * 0.17, 1.122, -1.38, cream, r=0.04, h=0.06)
    # pour-over stand: base, posts, rail, hanging mugs, kettle, dripper + carafe
    bp.box(0.56, 0.03, 0.34, m_wood, 1.0, 1.115, -1.6, bevel=0.008)
    for px in (0.76, 1.24):
        bp.cyl(0.018, 0.018, 0.5, m_wood_d, px, 1.38, -1.74, segs=6)
    bp.cyl(0.014, 0.014, 0.52, m_wood_d, 1.0, 1.62, -1.74, segs=6, axis="x")
    for k in range(3):
        hx = 0.86 + k * 0.14
        bp.cyl_between((hx, 1.62, -1.74), (hx, 1.52, -1.74), 0.004, iron, segs=3)
        mug(bp, hx, 1.45, -1.74, get_mat("matcha") if k == 1 else cream, r=0.033, h=0.06)
    copper = get_mat("copper", metallic=0.7)
    bp.cyl(0.075, 0.09, 0.13, copper, 0.82, 1.19, -1.58, segs=10)
    bp.cyl(0.06, 0.075, 0.02, copper, 0.82, 1.265, -1.58, segs=10)
    bp.ico(0.02, m_wood_d, 0.82, 1.29, -1.58, subdiv=1)
    spout = [(0.89, 1.15, -1.58), (0.97, 1.2, -1.6), (1.03, 1.29, -1.62), (1.05, 1.36, -1.64)]
    for p0, p1 in zip(spout, spout[1:]):
        bp.cyl_between(p0, p1, 0.011, copper, segs=5)
    bp.cyl_between((0.74, 1.15, -1.58), (0.68, 1.22, -1.58), 0.012, m_wood_d, segs=4)
    bp.cyl_between((0.68, 1.22, -1.58), (0.75, 1.27, -1.58), 0.012, m_wood_d, segs=4)
    bp.cyl(0.055, 0.055, 0.14, glass, 1.05, 1.19, -1.64, segs=10)
    bp.cyl(0.075, 0.02, 0.08, cream, 1.05, 1.3, -1.64, segs=10)
    bp.cyl(0.08, 0.08, 0.012, m_wood_d, 1.05, 1.255, -1.64, segs=10)
    # pastry cloche
    bp.cyl(0.19, 0.19, 0.02, get_mat("stone_light"), 1.7, 1.12, -1.55, segs=14)
    bp.cyl(0.03, 0.04, 0.05, get_mat("stone_light"), 1.7, 1.15, -1.55, segs=8)
    bp.cyl(0.18, 0.18, 0.012, get_mat("stone_light"), 1.7, 1.18, -1.55, segs=14)
    bp.cyl(0.12, 0.12, 0.09, cream, 1.7, 1.23, -1.55, segs=12)
    bp.cyl(0.125, 0.125, 0.015, get_mat("choc"), 1.7, 1.275, -1.55, segs=12)
    for a in (0.0, 2.1, 4.2):
        bp.ico(0.025, get_mat("strawberry"), 1.7 + math.cos(a) * 0.06, 1.3, -1.55 + math.sin(a) * 0.06, subdiv=0)
    bp.ico(0.22, glass, 1.7, 1.28, -1.55, subdiv=1, scale=(1.0, 1.0, 1.0))
    # cash register + tip jar
    bp.box(0.28, 0.14, 0.24, iron, 1.95, 1.17, -1.85, bevel=0.015)
    bp.box(0.2, 0.1, 0.02, get_mat("book_green"), 1.95, 1.3, -1.93, rot=(0.0, 0, 0))
    bp.cyl(0.05, 0.05, 0.1, glass, 1.62, 1.15, -1.86, segs=8)
    bp.cyl(0.045, 0.045, 0.03, brass, 1.62, 1.17, -1.86, segs=8)
    bp.commit()

    # stools in front of the bar (leave x = 0.2 free for WP_cafe_bar_1)
    st = Batch("FURN_cafe_stools")
    for sx in (-0.6, 1.1):
        st.cyl(0.17, 0.17, 0.06, m_leather, sx, 0.68, -0.85, segs=10)
        st.cyl(0.15, 0.17, 0.03, m_wood_d, sx, 0.64, -0.85, segs=10)
        for a in (0.0, 2.1, 4.2):
            st.cyl_between((sx + math.cos(a) * 0.1, 0.62, -0.85 + math.sin(a) * 0.1), (sx + math.cos(a) * 0.19, 0.14, -0.85 + math.sin(a) * 0.19), 0.02, iron, segs=5)
        st.cyl(0.18, 0.18, 0.015, brass, sx, 0.32, -0.85, segs=12)
    st.commit()

    # back bar + shelf items
    bb = Batch("FURN_cafe_back_bar")
    bb.box(3.5, 0.88, 0.34, m_wood_d, 0.3, 0.58, -2.55, bevel=0.015)
    bb.box(3.56, 0.04, 0.38, m_floor, 0.3, 1.04, -2.55, bevel=0.008)
    for k in range(7):
        bb.box(0.46, 0.7, 0.012, m_wood, -1.2 + k * 0.5, 0.58, -2.375)
        bb.ico(0.015, brass, -1.0 + k * 0.5, 0.62, -2.37, subdiv=0)
    for i, (jx, jh) in enumerate([(-1.3, 0.2), (-1.12, 0.26), (-0.94, 0.2)]):
        bb.cyl(0.065, 0.065, jh, get_mat(["book_cream", "choc", "book_cream"][i]), jx, 1.06 + jh / 2, -2.55, segs=8)
        bb.cyl(0.07, 0.07, 0.03, brass, jx, 1.07 + jh, -2.55, segs=8)
    bb.cyl(0.12, 0.16, 0.2, copper, 1.5, 1.16, -2.55, segs=10)
    bb.cyl(0.1, 0.12, 0.03, copper, 1.5, 1.28, -2.55, segs=10)
    potted_plant(bb, 1.95, 1.06, -2.55, 0.7)
    for k in range(6):
        mug(bb, -1.0 + k * 0.28, 1.69, -2.55, cream if k % 2 else get_mat("book_blue"), r=0.045, h=0.08)
    for k in range(3):
        bb.cyl(0.05, 0.05, 0.09, get_mat("matcha"), 1.0 + k * 0.2, 1.695, -2.55, segs=8)
    for bx in (-1.2, 1.7):
        bb.cyl_between((bx, 1.62, -2.7), (bx, 1.62, -2.42), 0.01, brass, segs=4)
        bb.cyl_between((bx, 1.62, -2.42), (bx, 1.46, -2.7), 0.01, brass, segs=4)
    pixel_text(bb, "COFFEE", cream, 0.3, 2.14, -2.645, px=0.035, depth=0.01, face="+z")
    for k in range(3):
        bb.box(0.5, 0.012, 0.01, cream, 0.3, 1.93 - k * 0.07, -2.645)
    bb.box(1.52, 0.04, 0.03, m_wood, 0.3, 2.38, -2.7)
    bb.box(1.52, 0.04, 0.03, m_wood, 0.3, 1.72, -2.7)
    bb.commit()

    # ---- jukebox (NW corner): arched top, glowing window, record, grille, brass trim ----------------------------------
    jb = Batch("PROP_jukebox", origin=(-2.45, 0.82, -2.05))
    jx, jz = -2.45, -2.05
    jb.box(0.8, 0.12, 0.62, m_wood_d, jx, 0.2, jz, bevel=0.015)
    jb.box(0.72, 0.8, 0.56, m_wood_d, jx, 0.66, jz, bevel=0.02)
    jb.box(0.72, 0.22, 0.56, m_wood_d, jx, 1.17, jz)
    jb.cyl(0.36, 0.36, 0.56, m_wood_d, jx, 1.28, jz, segs=14, axis="z")
    arch_prism(jb, brass, jx, jz + 0.285, 0.31, 0.97, 1.2, 0.03)  # arch bezel (front face stays 0.01 behind the glow window)
    for sx in (-1, 1):
        jb.cyl(0.04, 0.04, 1.32, brass, jx + sx * 0.37, 0.8, jz + 0.27, segs=8)
    jb.box(0.5, 0.36, 0.02, iron, jx, 0.5, jz + 0.285)
    for k in range(10):
        jb.box(0.018, 0.32, 0.012, brass, jx - 0.22 + k * 0.049, 0.5, jz + 0.3)
    jb.box(0.4, 0.08, 0.03, m_leather, jx, 0.8, jz + 0.29, bevel=0.01)
    for k in range(5):
        jb.ico(0.017, get_mat(["flower_pink", "flower_yellow", "awning_green", "book_blue", "book_orange"][k]), jx - 0.16 + k * 0.08, 0.8, jz + 0.31, subdiv=0)
    jb.cyl(0.19, 0.19, 0.02, get_mat("vinyl"), jx, 1.2, jz + 0.31, segs=16, axis="z")
    jb.cyl(0.06, 0.06, 0.025, get_mat("awning_red"), jx, 1.2, jz + 0.32, segs=10, axis="z")
    jb.cyl_between((jx + 0.28, 1.34, jz + 0.31), (jx + 0.08, 1.24, jz + 0.325), 0.01, brass, segs=4)
    jb.box(0.5, 0.03, 0.4, brass, jx, 1.67, jz, bevel=0.006)
    jb.commit(props={"propKey": "jukebox"})
    # glowing arch window (LAMP_SHADE_jukebox keeps the v1 pivot (-2.45, 1.42, -1.74))
    wb = Batch("LAMP_SHADE_jukebox", origin=(jx, 1.42, -1.74))
    arch_prism(wb, get_mat("lamp_shade", name="MAT_jukebox_glow", emissive="#f59e0b", emissive_strength=0.9), jx, -1.74 - 0.02, 0.27, 1.02, 1.2, 0.04)
    wb.commit()

    # ---- booths along the west wall (table + two benches each) ---------------------------------------------------------
    bo = Batch("FURN_cafe_booths")
    for idx, bz in enumerate([0.1, 1.55], start=1):
        bo.box(0.94, 0.05, 0.74, m_floor, -2.15, 0.76, bz, bevel=0.025)
        bo.box(0.98, 0.035, 0.78, m_wood_d, -2.15, 0.72, bz, bevel=0.012)
        bo.cyl(0.05, 0.07, 0.6, iron, -2.15, 0.43, bz, segs=8)
        bo.cyl(0.2, 0.22, 0.03, iron, -2.15, 0.155, bz, segs=10)
        bo.cyl(0.02, 0.025, 0.1, cream, -2.15, 0.84, bz + 0.04, segs=8)
        bo.ico(0.035, get_mat("flower_pink"), -2.15, 0.93, bz + 0.04, subdiv=1)
        mug(bo, -2.35, 0.785, bz - 0.12, cream)
        mug(bo, -1.95, 0.785, bz + 0.15, get_mat("book_blue"))
        for side, off in (("n", -0.52), ("s", 0.52)):
            zc = bz + off
            bo.box(0.98, 0.2, 0.44, m_wood_d, -2.15, 0.24, zc, bevel=0.015)
            bo.box(0.92, 0.1, 0.4, m_leather, -2.15, 0.38, zc, bevel=0.035)
            bz_back = zc + (-0.25 if side == "n" else 0.25)
            bo.box(0.98, 0.32, 0.07, m_leather, -2.15, 0.62, bz_back, bevel=0.025)
            bo.box(1.0, 0.04, 0.09, m_wood_d, -2.15, 0.8, bz_back, bevel=0.01)
            for tx in (-2.45, -2.15, -1.85):
                bo.ico(0.018, brass, tx, 0.62, bz_back + (0.04 if side == "s" else -0.04) * -1, subdiv=0)
    bo.commit()

    # ---- dessert chiller in the NE corner (against the north wall) --------------------------------------------------
    ch2 = Batch("FURN_cafe_chiller")
    cx0, cz0 = 2.62, -2.41
    ch2.box(0.9, 0.5, 0.62, get_mat("store_white"), cx0, 0.39, cz0, bevel=0.02)
    ch2.box(0.92, 0.1, 0.64, teal, cx0, 0.19, cz0 + 0.0, bevel=0.01)
    ch2.box(0.92, 0.06, 0.64, iron, cx0, 0.66, cz0, bevel=0.01)
    for px in (cx0 - 0.43, cx0 + 0.43):
        for pz in (cz0 - 0.29, cz0 + 0.29):
            ch2.cyl(0.012, 0.012, 0.56, ep, px, 0.97, pz, segs=5)
    ch2.box(0.92, 0.04, 0.64, teal, cx0, 1.27, cz0, bevel=0.01)
    for sy in (0.85, 1.07):
        ch2.box(0.82, 0.012, 0.52, get_mat("stone_light"), cx0, sy, cz0)
    cakes = [("cream", "strawberry"), ("choc", "cream"), ("matcha", "cream"), ("cream", "flower_yellow")]
    for k, (cb, ct) in enumerate(cakes):
        ax = cx0 - 0.27 + (k % 2) * 0.54
        ay = 0.86 if k < 2 else 1.08
        ch2.cyl(0.12, 0.12, 0.1, get_mat(cb), ax, ay + 0.05, cz0, segs=10)
        ch2.cyl(0.12, 0.12, 0.014, get_mat(ct), ax, ay + 0.107, cz0, segs=10)
        ch2.ico(0.025, get_mat("strawberry" if ct == "strawberry" else "flower_white"), ax, ay + 0.14, cz0, subdiv=0)
    ch2.box(0.84, 0.54, 0.012, glass, cx0, 0.97, cz0 + 0.31)
    ch2.box(0.82, 0.04, 0.02, brass, cx0, 0.7, cz0 + 0.32)
    ch2.commit()

    # ---- plants in corners ------------------------------------------------------------------------------------------
    pl = Batch("FURN_cafe_plants")
    potted_plant(pl, -2.9, 0.14, 2.35, 1.2)
    potted_plant(pl, 3.0, 0.14, 2.35, 0.9)
    pl.commit()

    # ---- ceiling beams cantilevered from the solid W / N walls + pendants (no floating fixtures after the roof fades) -----------
    bm = Batch("FURN_cafe_beams")
    for bz_ in (-0.2, -1.55):  # two parallel beams cantilevered from the solid west wall (main pendant + bar pendant)
        bm.box(3.7 if bz_ == -0.2 else 3.8, 0.14, 0.12, m_wood_d, -1.37 if bz_ == -0.2 else -1.32, 2.4, bz_, bevel=0.012)
        bm.cyl_between((-3.18, 1.88, bz_), (-2.35, 2.33, bz_), 0.035, m_wood_d, segs=5)
    for bz in (0.1, 1.55):
        bm.box(1.1, 0.12, 0.1, m_wood_d, -2.66, 2.38, bz, bevel=0.012)
    bm.commit()
    pendant("cafe_main", 0.2, 2.22, -0.2, 2.33, pend_mat("cafe_main"), light=(6.5,))
    pendant("cafe_bar", 0.3, 2.15, -1.55, 2.33, pend_mat("cafe_bar"), light=(4.5,))
    pendant("cafe_booth_1", -2.15, 2.12, 0.1, 2.32, pend_mat("cafe_booth_1"), shade_r=0.15)
    pendant("cafe_booth_2", -2.15, 2.12, 1.55, 2.32, pend_mat("cafe_booth_2"), shade_r=0.15)

    # ---- v1 contract nodes (unchanged): NPC, hitbox, waypoints ---------------------------------------------------------
    add_empty("NPC_barista_01", 0.3, 0.14, -2.18, {"npcId": "barista_01"})
    add_hitbox("HIT_VENUE_cafe_corner", "cafe_corner", 7.2, 2.9, 6.2, 0, 1.45, 0)
    for k, (x, y, z) in {
        "WP_cafe_entry": (2.9, 0.14, 0.0),
        "WP_cafe_bar_1": (0.2, 0.14, -1.0),
        "WP_cafe_booth_1": (-2.0, 0.14, 0.1),
        "WP_cafe_booth_2": (-2.0, 0.14, 1.5),
        "WP_cafe_jukebox": (-1.8, 0.14, -1.8),
    }.items():
        add_empty(k, x, y, z, {"pose": "sit"} if "booth" in k else None)
    export_module("venue_cafe")


# ---------------------------------------------------------------------------
# 3. venue_library.glb (local origin = (+7.2, -1.6, 16.1))
# ---------------------------------------------------------------------------
BOOK_KEYS = ["book_red", "book_blue", "book_yellow", "book_green", "book_orange", "book_purple", "book_teal", "book_cream"]


def shelf_unit(b, wall, u0, length, depth, height, rows, bays, rng, mats, wood, wood_d, plank_y0=0.14, brass_mat=None, wall_pos=None, goods=False):
    """
    Divided shelf unit. wall='n': runs along +X against the north wall (u = x, depth toward +Z, items face +Z).
    wall='w': runs along +Z against the west wall (u = z, depth toward +X, items face +X). u0 = start coordinate.
    goods=False -> spine-by-spine books; goods=True -> shop goods (jars, boxes, bottles, plush toys).
    wall_pos overrides the wall plane (library: n -2.82 / w -3.42).
    """
    if wall_pos is None:
        wall_pos = {"n": -2.82, "w": -3.42}[wall]

    def W(u, v):
        return (u, wall_pos + v) if wall == "n" else (wall_pos + v, u)

    def bx(wu, h, dv, mat, u, y, v, bevel=0.0, lean=0.0):
        if wall == "n":
            b.box(wu, h, dv, mat, u, y, wall_pos + v, bevel=bevel, rot=(0, 0, lean))
        else:
            b.box(dv, h, wu, mat, wall_pos + v, y, u, bevel=bevel, rot=(lean, 0, 0))

    row_h = (height - 0.12) / rows
    uc = u0 + length / 2
    bx(length, height, 0.04, wood_d, uc, plank_y0 + height / 2, 0.02)  # back panel
    for k in range(bays + 1):
        bx(0.05, height, depth, wood_d, u0 + k * length / bays, plank_y0 + height / 2, depth / 2, bevel=0.0)
    for r in range(rows + 1):
        bx(length, 0.045, depth, wood, uc, plank_y0 + 0.02 + r * row_h, depth / 2)
    bx(length + 0.1, 0.07, depth + 0.06, wood_d, uc, plank_y0 + height + 0.03, depth / 2 + 0.02, bevel=0.012)  # cornice
    bx(length + 0.04, 0.12, depth + 0.02, wood_d, uc, plank_y0 + 0.06, depth / 2 + 0.01)  # plinth
    bay_w = length / bays
    for r in range(rows):
        ytop = plank_y0 + 0.043 + r * row_h
        for k in range(bays):
            x = u0 + k * bay_w + 0.07
            end = u0 + (k + 1) * bay_w - 0.07
            if goods:
                while x < end - 0.1:
                    kind = rng.choice(("jar", "box", "bottle", "plush", "box"))
                    m_ = mats[rng.randrange(len(mats))]
                    wx, wz = W(x + 0.09, depth / 2)
                    if kind == "jar":
                        b.cyl(0.055, 0.055, 0.15, m_, wx, ytop + 0.075, wz, segs=8)
                        b.cyl(0.06, 0.06, 0.03, wood_d, wx, ytop + 0.165, wz, segs=8)
                    elif kind == "bottle":
                        b.cyl(0.04, 0.045, 0.2, m_, wx, ytop + 0.1, wz, segs=8)
                        b.cyl(0.015, 0.02, 0.07, m_, wx, ytop + 0.235, wz, segs=6)
                    elif kind == "plush":
                        b.ico(0.075, m_, wx, ytop + 0.075, wz, subdiv=1)
                        b.ico(0.04, m_, wx - 0.05, ytop + 0.14, wz, subdiv=0)
                        b.ico(0.04, m_, wx + 0.05, ytop + 0.14, wz, subdiv=0)
                    else:
                        h_ = rng.uniform(0.12, 0.22)
                        bx(0.15, h_, 0.15, m_, x + 0.09, ytop + h_ / 2, depth / 2)
                    x += 0.2
                continue
            if rng.random() < 0.18:  # leave a gap with a lying stack
                stack = rng.randrange(2, 4)
                for s in range(stack):
                    bx(0.28, 0.05, depth - 0.12, mats[rng.randrange(len(mats))], x + 0.18, ytop + 0.025 + s * 0.052, depth / 2)
                x += 0.42
            while x < end - 0.05:
                w = rng.uniform(0.045, 0.1)
                if x + w > end:
                    break
                h = rng.uniform(0.2, min(0.34, row_h - 0.08))
                lean = 0.0
                if rng.random() < 0.06:
                    lean = rng.choice([-0.22, 0.22])
                bx(w, h, depth - 0.12, mats[rng.randrange(len(mats))], x + w / 2, ytop + h / 2, depth / 2 + 0.04, lean=lean)
                x += w + 0.004


def chair(b, x, z, facing, mat, mat_d):
    """Wooden library chair on the floor (top 0.14); facing='s' sits north of the table (back to the north, tall back), 'n' sits south (low back)."""
    seat = 0.14 + 0.45
    b.box(0.44, 0.05, 0.44, mat, x, seat, z, bevel=0.012)
    for sx in (-0.19, 0.19):
        for sz in (-0.19, 0.19):
            b.box(0.04, seat - 0.14 - 0.025, 0.04, mat_d, x + sx, 0.14 + (seat - 0.14 - 0.025) / 2, z + sz)
    sgn = -1 if facing == "s" else 1
    bh = 0.42 if facing == "s" else 0.2
    for sx in (-0.19, 0.19):
        b.box(0.04, bh + 0.05, 0.04, mat_d, x + sx, seat + 0.025 + (bh + 0.05) / 2, z + sgn * 0.2)
    for k in range(3 if facing == "s" else 2):
        b.box(0.36, 0.05, 0.03, mat, x, seat + 0.1 + k * 0.13, z + sgn * 0.2)


def build_venue_library():
    clear_scene()
    m_wall = get_mat("wall_cream")
    m_wood = get_mat("wood_mid")
    m_wood_d = get_mat("wood_dark")
    m_wood_l = get_mat("wood_light")
    m_oak = get_mat("oak")
    m_roof = get_mat("roof_lib")
    m_win = get_mat("window_warm", name="MAT_win_lib", emissive="#ffd98a", emissive_strength=0.4)
    iron, brass = metal("iron"), get_mat("brass", metallic=0.6)
    stone, stone_l, trim = get_mat("stone"), get_mat("stone_light"), get_mat("brick_trim")
    mats = [get_mat(k) for k in BOOK_KEYS]
    pend_mat = lambda n: get_mat("lamp_shade", name=f"MAT_shade_{n}", emissive="#ffd28a", emissive_strength=0.6)

    # ---- v1 contract shell: coordinates unchanged ------------------------------------------------------------------
    add_box("FLOOR_library", 7.17, 0.14, 5.97, m_oak, 0, 0.07, 0, bevel=0.02)
    add_box("WALL_lib_n", 7.2, 2.5, 0.18, m_wall, 0, 1.3, -2.91, bevel=0.02)
    add_box("WALL_lib_w", 0.18, 2.5, 6.0, m_wall, -3.51, 1.3, 0, bevel=0.02)
    add_box("WALL_FRONT_community_library_s", 7.2, 2.5, 0.18, m_wall, 0, 1.3, 2.91, bevel=0.02)
    add_box("WALL_FRONT_community_library_e", 0.18, 2.5, 6.0, m_wall, 3.51, 1.3, 0, bevel=0.02)
    add_box("ROOF_community_library", 7.7, 0.3, 6.5, m_roof, 0, 2.7, 0, bevel=0.06)
    add_box("ROOF_community_library_ridge", 6.2, 0.2, 5.0, m_roof, 0, 2.86, 0, bevel=0.07)
    add_box("ROOF_community_library_skylight", 2.4, 0.14, 1.4, m_win, 0, 2.96, 0, bevel=0.02)
    add_box("WINDOW_GLOW_lib_front", 2.8, 1.35, 0.08, m_win, 0.2, 1.38, 2.98, bevel=0.01)

    # ---- slate hip roof with a glazed skylight lantern -----------------------------------------------------------------
    tiled_hip("community_library", ye=2.88, a=3.85, b=3.25, ta=1.55, tb=0.95, yt=3.22, base_mat=get_mat("slate_b"),
              tile_mats=[get_mat("slate_a"), get_mat("slate_b"), get_mat("slate_c")], tile_w=0.36, courses=8, ridge_mat=get_mat("wood_dark"), ridge_mode="rim")
    gl = Batch("ROOF_community_library_skylight_glass")
    gv = [(-1.15, 3.32, -0.65), (1.15, 3.32, -0.65), (1.15, 3.32, 0.65), (-1.15, 3.32, 0.65), (-1.15, 3.46, 0.0), (1.15, 3.46, 0.0)]
    gf = [(0, 1, 2, 3), (0, 1, 5, 4), (2, 3, 4, 5), (3, 0, 4), (1, 2, 5)]
    gl.mesh(gv, gf, m_win)
    gl.commit()
    sk = Batch("ROOF_community_library_skylight_frame")
    sk.box(2.7, 0.1, 1.6, m_wood_d, 0, 3.27, 0, bevel=0.012)
    sk.box(2.4, 0.045, 0.05, m_wood_d, 0, 3.47, 0)
    for rx in (-1.15, -0.38, 0.38, 1.15):
        sk.cyl_between((rx, 3.34, -0.66), (rx, 3.47, 0.0), 0.016, m_wood_d, segs=4)
        sk.cyl_between((rx, 3.34, 0.66), (rx, 3.47, 0.0), 0.016, m_wood_d, segs=4)
    sk.box(2.36, 0.04, 0.05, m_wood_d, 0, 3.33, -0.66)
    sk.box(2.36, 0.04, 0.05, m_wood_d, 0, 3.33, 0.66)
    sk.commit()

    # ---- facade detail on the cutaway faces (named WALL_FRONT_* so they fade with the shell) ------------------------------
    fs = Batch("WALL_FRONT_community_library_s_facade")
    fs.box(7.4, 0.42, 0.1, stone, 0, 0.27, 3.05, bevel=0.012)
    fs.box(7.4, 0.12, 0.14, trim, 0, 2.5, 3.07, bevel=0.012)
    fs.box(7.4, 0.05, 0.1, m_wood_d, 0, 0.5, 3.05)
    for px in (-3.55, -1.5, 1.95, 3.55):
        fs.box(0.16, 2.02, 0.12, m_wood_d, px, 1.5, 3.06, bevel=0.01)
        fs.box(0.24, 0.07, 0.17, trim, px, 2.5, 3.07)
    fs.box(3.1, 0.07, 0.1, m_wood_d, 0.2, 2.1, 3.05)  # window header
    fs.box(3.2, 0.06, 0.17, trim, 0.2, 0.68, 3.08, bevel=0.01)  # sill
    for wx in (-1.2, -0.27, 0.66, 1.6):
        fs.box(0.06, 1.4, 0.06, m_wood_d, wx, 1.38, 3.05)
    fs.box(2.8, 0.05, 0.05, m_wood_d, 0.2, 1.38, 3.05)
    fs.box(3.0, 0.3, 0.06, m_wood_d, 0.2, 2.3, 3.07, bevel=0.01)
    pixel_text(fs, "LIBRARY", get_mat("cream"), 0.2, 2.3, 3.105, px=0.03, depth=0.01, face="+z")
    for wx in (-2.55, 2.75):  # arched side windows
        arch_prism(fs, m_wood_d, wx, 3.02, 0.5, 0.82, 1.62, 0.07)
        arch_prism(fs, get_mat("window_day"), wx, 3.045, 0.42, 0.9, 1.62, 0.05)
        fs.box(0.05, 1.3, 0.06, m_wood_d, wx, 1.45, 3.08)
        fs.box(0.8, 0.05, 0.06, m_wood_d, wx, 1.4, 3.08)
        fs.box(1.1, 0.06, 0.17, trim, wx, 0.78, 3.08, bevel=0.01)
        for k in range(4):
            fs.box(0.12, 0.16, 0.14, get_mat(BOOK_KEYS[(k + int(wx * 2)) % 8]), wx - 0.36 + k * 0.24, 0.9, 3.1, bevel=0.0)  # book crates on the sill
    # downspout + brass plaque
    fs.cyl_between((3.56, 2.5, 3.06), (3.56, 0.12, 3.06), 0.03, get_mat("copper"), segs=6)
    fs.box(0.34, 0.22, 0.02, brass, -3.0, 1.5, 3.07)
    fs.commit()
    fe = Batch("WALL_FRONT_community_library_e_facade")
    fe.box(0.1, 0.42, 6.2, stone, 3.65, 0.27, 0, bevel=0.012)
    fe.box(0.14, 0.12, 6.2, trim, 3.67, 2.5, 0, bevel=0.012)
    fe.box(0.1, 0.05, 6.2, m_wood_d, 3.65, 0.5, 0)
    for pz in (-3.0, -0.85, 0.95, 3.0):
        fe.box(0.12, 2.02, 0.16, m_wood_d, 3.66, 1.5, pz, bevel=0.01)
        fe.box(0.17, 0.07, 0.24, trim, 3.67, 2.5, pz)
    for wz in (-1.95, 0.05, 2.0):
        arch_prism(fe, m_wood_d, 3.62, wz, 0.5, 0.82, 1.62, 0.07, axis="x")
        arch_prism(fe, get_mat("window_day"), 3.645, wz, 0.42, 0.9, 1.62, 0.05, axis="x")
        fe.box(0.06, 1.3, 0.05, m_wood_d, 3.68, 1.45, wz)
        fe.box(0.06, 0.05, 0.8, m_wood_d, 3.68, 1.4, wz)
        fe.box(0.17, 0.06, 1.1, trim, 3.68, 0.78, wz, bevel=0.01)
    fe.box(0.04, 0.2, 0.66, get_mat("awning_green"), 3.7, 2.32, 1.0, bevel=0.0)
    pixel_text(fe, "OPEN", get_mat("cream"), 3.725, 2.32, 1.0, px=0.02, depth=0.01, face="+x")
    fe.commit()

    # ---- interior: floor rug, bookcases, reading table, board ---------------------------------------------------------------
    rng = seeded("library_books")
    bk = Batch("FURN_lib_shelves")
    shelf_unit(bk, "n", 0.0, 2.6, 0.44, 2.1, 4, 4, rng, mats, m_wood, m_wood_d)
    shelf_unit(bk, "w", -2.55, 1.8, 0.4, 2.0, 4, 3, rng, mats, m_wood, m_wood_d)
    shelf_unit(bk, "w", 0.8, 1.8, 0.4, 2.0, 4, 3, rng, mats, m_wood, m_wood_d)
    # rolling ladder on the north bookcase
    bk.cyl(0.014, 0.014, 2.62, brass, 1.3, 2.3, -2.37, segs=6, axis="x")
    for rx in (0.1, 2.5):
        bk.box(0.03, 0.05, 0.1, brass, rx, 2.3, -2.4)
    for sx in (0.62, 0.92):
        bk.cyl_between((sx, 0.14, -2.0), (sx, 2.24, -2.36), 0.022, m_wood_l, segs=5)
    for k in range(9):
        t = (k + 0.5) / 9
        bk.cyl_between((0.62, 0.14 + t * 2.1, -2.0 - t * 0.36), (0.92, 0.14 + t * 2.1, -2.0 - t * 0.36), 0.015, m_wood, segs=4)
    bk.commit()
    # wooden door on the west wall (entry WP_lib_entry at z = 0) with transom
    dr = Batch("FURN_lib_door")
    dr.box(0.06, 2.1, 1.1, m_wood_d, -3.39, 1.19, 0, bevel=0.012)
    dr.box(0.05, 1.9, 0.9, m_wood, -3.37, 1.1, 0, bevel=0.01)
    for pz in (-0.22, 0.22):
        dr.box(0.06, 0.65, 0.3, m_wood_l, -3.345, 0.7, pz)
        dr.box(0.06, 0.65, 0.3, m_wood_l, -3.345, 1.5, pz)
    dr.cyl(0.02, 0.02, 0.1, brass, -3.32, 1.1, 0.35, segs=6, axis="x")
    dr.box(0.04, 0.3, 0.9, m_win, -3.39, 2.12, 0)
    dr.commit()
    add_box("FURN_lib_board_frame", 2.02, 1.2, 0.06, m_wood, -1.5, 1.48, -2.79, bevel=0.02)
    add_board_plane("BOARD_library", 1.88, 1.06, get_mat("chalkboard"), -1.5, 1.48, -2.75)
    bd = Batch("FURN_lib_board_detail")
    bd.box(2.1, 0.04, 0.12, m_wood_d, -1.5, 0.84, -2.73)  # chalk ledge
    for k in range(5):
        bd.cyl(0.012, 0.012, 0.09 - (k % 2) * 0.02, get_mat("flower_white"), -2.2 + k * 0.1, 0.89, -2.69, segs=5, axis="x")
    bd.commit()

    tb = Batch("FURN_lib_table")
    tb.box(2.5, 0.07, 1.15, m_wood, 0.1, 0.78, 0.25, bevel=0.02)
    tb.box(2.34, 0.07, 0.99, m_wood_d, 0.1, 0.71, 0.25, bevel=0.012)
    for lx, lz in [(-1.0, -0.2), (1.2, -0.2), (-1.0, 0.7), (1.2, 0.7)]:
        tb.taper(0.1, 0.1, 0.06, 0.06, 0.64, m_wood_d, lx, 0.14, lz)
    tb.box(0.06, 0.05, 0.86, m_wood_d, -1.0, 0.3, 0.25)
    tb.box(0.06, 0.05, 0.86, m_wood_d, 1.2, 0.3, 0.25)
    tb.box(2.1, 0.05, 0.06, m_wood_d, 0.1, 0.3, 0.25)
    # table clutter (kept low and off the sprite spots at x = -0.4 / 1.2, z = -0.1)
    tb.box(0.3, 0.015, 0.22, get_mat("book_cream"), 0.45, 0.82, 0.55, rot=(0, 0.3, 0))
    tb.box(0.3, 0.015, 0.22, get_mat("book_red"), 0.45, 0.835, 0.55, rot=(0, 0.3, 0))
    for k in range(3):
        tb.box(0.22, 0.04, 0.3, mats[(k + 2) % 8], -0.5, 0.835 + k * 0.042, 0.62, rot=(0, 0.12 * k, 0))
    for k in range(2):
        tb.box(0.2, 0.012, 0.28, get_mat("book_cream"), 1.0, 0.82 + k * 0.011, 0.6, rot=(0, 0.2 + 0.1 * k, 0))
    mug(tb, 0.2, 0.815, 0.62, get_mat("matcha"))
    tb.cyl(0.055, 0.045, 0.1, get_mat("choc"), 1.6, 0.865, 0.55, segs=8)
    tb.cyl(0.12, 0.12, 0.012, get_mat("rug_red"), 1.6, 0.82, 0.55, segs=10)
    for k in range(6):  # a few pens in the cup
        tb.cyl_between((1.6, 0.92, 0.55), (1.6 + 0.03 * (k - 3), 1.0, 0.55 + 0.02 * (k % 2)), 0.004, get_mat(BOOK_KEYS[k]), segs=3)
    tb.commit()
    for i, lx in enumerate((-1.0, 0.4)):  # green banker's lamps (emissive shade drives the night glow)
        lb = Batch(f"FURN_lib_desk_lamp_{i + 1}")
        lz = 0.55 if i == 0 else 0.62
        lb.box(0.2, 0.025, 0.14, brass, lx, 0.8275, lz, bevel=0.0)
        lb.cyl(0.015, 0.02, 0.26, brass, lx, 0.96, lz, segs=6)
        lb.cyl(0.01, 0.01, 0.12, brass, lx, 1.12, lz, segs=5, axis="x")
        lb.commit()
        sb = Batch(f"LAMP_SHADE_lib_desk_{i + 1}", origin=(lx, 1.12, lz))
        sb.cyl(0.075, 0.075, 0.3, get_mat("green_lamp", name=f"MAT_shade_lib_desk_{i + 1}", emissive="#6bd6a0", emissive_strength=0.25), lx, 1.12, lz, segs=8, axis="x")
        sb.commit()
    ch = Batch("FURN_lib_chairs")
    for cx in (-0.55, 0.75):
        chair(ch, cx, -0.58, "s", m_oak, m_wood_d)
        chair(ch, cx, 1.08, "n", m_oak, m_wood_d)
    ch.commit()
    rg = Batch("DECO_lib_rug")
    rg.box(3.4, 0.012, 2.3, get_mat("rug_red"), 0.1, 0.146, 0.25, bevel=0.003)
    rg.box(3.2, 0.014, 2.1, get_mat("rug_cream"), 0.1, 0.149, 0.25, bevel=0.003)
    rg.box(2.9, 0.016, 1.8, get_mat("rug_red"), 0.1, 0.152, 0.25, bevel=0.003)
    for k in range(12):
        rg.floor_quad(-1.3 + k * 0.24, 0.164, 0.25, 0.05, 1.72, get_mat("rug_cream"))
    rg.commit()

    # reading nook (NE corner, against the north wall), window seat, book cart, globe, plants
    nk = Batch("FURN_lib_nook")
    nk.box(0.7, 0.28, 0.72, get_mat("leather"), 3.0, 0.3, -2.25, bevel=0.04)
    nk.box(0.7, 0.55, 0.16, get_mat("leather"), 3.0, 0.72, -2.58, bevel=0.04)
    for sx in (-1, 1):
        nk.box(0.12, 0.28, 0.6, get_mat("leather"), 3.0 + sx * 0.4, 0.55, -2.25, bevel=0.03)
    nk.box(0.6, 0.08, 0.5, get_mat("cushion"), 3.0, 0.5, -2.2, bevel=0.03)
    nk.cyl(0.18, 0.18, 0.03, m_wood, 2.35, 0.55, -1.65, segs=10)
    nk.cyl(0.02, 0.02, 0.4, m_wood_d, 2.35, 0.34, -1.65, segs=6)
    nk.cyl(0.1, 0.1, 0.02, m_wood_d, 2.35, 0.15, -1.65, segs=8)
    mug(nk, 2.35, 0.565, -1.65, get_mat("flower_pink"))
    nk.cyl(0.015, 0.015, 1.3, brass, 2.75, 0.8, -1.2, segs=6)  # floor lamp
    nk.cyl(0.18, 0.12, 0.24, get_mat("lamp_shade"), 2.75, 1.5, -1.2, segs=8)
    nk.cyl(0.09, 0.09, 0.02, brass, 2.75, 0.15, -1.2, segs=8)
    # window seat under the south window
    nk.box(2.8, 0.34, 0.45, m_wood_d, 0.2, 0.31, 2.55, bevel=0.015)
    nk.box(2.7, 0.1, 0.42, get_mat("awning_green"), 0.2, 0.53, 2.55, bevel=0.03)
    for k, cxp in enumerate((-0.9, 0.0, 0.9)):
        nk.box(0.32, 0.3, 0.1, get_mat(["book_orange", "cream", "book_teal"][k]), cxp, 0.72, 2.68, bevel=0.03, rot=(-0.2, 0, 0))
    # book cart (low, SW) -- nothing tall on the S/E sides
    nk.box(0.9, 0.04, 0.45, m_wood, -2.4, 0.74, 2.05, bevel=0.012)
    nk.box(0.9, 0.04, 0.45, m_wood, -2.4, 0.38, 2.05, bevel=0.012)
    for sx in (-0.42, 0.42):
        for sz in (-0.2, 0.2):
            nk.cyl(0.02, 0.02, 0.62, iron, -2.4 + sx, 0.45, 2.05 + sz, segs=5)
    for sx in (-0.36, 0.36):
        nk.cyl(0.05, 0.05, 0.03, iron, -2.4 + sx, 0.14, 2.3, segs=8, axis="z")
    for k in range(6):
        nk.box(0.06, 0.2, 0.17, mats[(k + 3) % 8], -2.65 + k * 0.095, 0.86, 2.05)
    for k in range(5):
        nk.box(0.07, 0.17, 0.2, mats[(k + 1) % 8], -2.62 + k * 0.1, 0.5, 2.05)
    potted_plant(nk, -2.65, 0.14, 2.5, 1.0)
    potted_plant(nk, 3.1, 0.14, 1.0, 0.8)
    nk.commit()
    # ceiling beam cantilevered from the west wall + pendants (no floating fixtures once the roof fades)
    cb = Batch("FURN_lib_beam")
    cb.box(4.85, 0.14, 0.12, m_wood_d, -0.995, 2.47, 0.1, bevel=0.012)
    cb.cyl_between((-3.4, 1.92, 0.1), (-2.55, 2.4, 0.1), 0.035, m_wood_d, segs=5)
    cb.commit()
    pendant("lib_main", 0.1, 2.28, 0.1, 2.41, pend_mat("lib_main"), light=(6.8,), shade_r=0.19)
    pendant("lib_table_1", -1.0, 2.14, 0.1, 2.41, pend_mat("lib_table_1"), shade_r=0.16)
    pendant("lib_table_2", 1.2, 2.14, 0.1, 2.41, pend_mat("lib_table_2"), shade_r=0.16)

    # ---- outdoor newsstand (west of the building, open toward the street; sprite spot WP_lib_newsstand inside) -------------
    ns = Batch("PROP_newsstand", origin=(-4.02, 0.76, 1.4))
    green, cream_a = get_mat("awning_green"), get_mat("awning_cream")
    ns.box(0.84, 0.03, 1.56, m_wood_d, -4.02, 0.015, 1.4, bevel=0.0)
    ns.box(0.08, 1.5, 1.5, green, -4.36, 0.78, 1.4, bevel=0.012)  # back wall (street side)
    for r in range(3):
        for c in range(6):
            col = get_mat(BOOK_KEYS[(r * 2 + c) % 8])
            ns.box(0.012, 0.2, 0.2, col, -4.31, 0.6 + r * 0.3, 0.8 + c * 0.24, rot=(0, 0, 0.0))
        ns.box(0.1, 0.03, 1.46, m_wood_d, -4.3, 0.49 + r * 0.3, 1.4)
    ns.box(0.7, 0.88, 0.14, green, -4.02, 0.48, 2.12, bevel=0.012)  # south counter
    ns.box(0.78, 0.05, 0.3, m_wood, -4.02, 0.94, 2.14, bevel=0.012)
    for c in range(5):  # slanted magazine display on the counter
        ns.box(0.11, 0.15, 0.012, get_mat(BOOK_KEYS[(c + 3) % 8]), -4.32 + c * 0.14, 1.04, 2.16, rot=(-0.4, 0, 0))
    ns.box(0.7, 0.6, 0.1, green, -4.02, 0.32, 0.7, bevel=0.012)  # north counter / pillar
    for sx, sz in ((-4.36, 0.66), (-3.7, 0.66), (-4.36, 2.14), (-3.7, 2.14)):
        ns.cyl(0.03, 0.03, 1.55, m_wood_d, sx, 0.78, sz, segs=6)
    for k in range(6):  # striped canopy (slopes down toward the street like v1)
        mat = green if k % 2 == 0 else cream_a
        ns.box(0.98, 0.04, 0.29, mat, -4.02, 1.57, 0.58 + k * 0.29 + 0.145, rot=(0, 0, 0.14))
    ns.box(0.04, 0.12, 1.74, green, -4.5, 1.5, 1.4)  # street-side valance
    ns.box(0.9, 0.16, 0.04, m_wood_d, -4.02, 1.45, 2.3, bevel=0.01)
    pixel_text(ns, "NEWS", get_mat("cream"), -4.02, 1.45, 2.325, px=0.024, depth=0.01, face="+z")
    for k in range(4):  # stacked newspapers on the north pillar
        ns.box(0.3, 0.02, 0.4, get_mat("book_cream"), -4.0, 0.64 + k * 0.022, 0.72, rot=(0, 0.05 * k, 0))
    ns.commit(props={"propKey": "newsstand"})
    add_shade_mesh("LAMP_SHADE_newsstand_alert", *_bulb_mesh(0.12), get_mat("lamp_shade", name="MAT_shade_newsstand_alert", emissive="#ffd28a", emissive_strength=0.6), (-4.02, 1.74, 1.4))
    nb = Batch("FURN_lib_newsstand_beacon")
    nb.cyl(0.03, 0.03, 0.05, iron, -4.02, 1.625, 1.4, segs=6)
    nb.cyl(0.075, 0.075, 0.012, iron, -4.02, 1.865, 1.4, segs=8)
    nb.cyl(0.015, 0.015, 0.2, iron, -4.02, 1.96, 1.4, segs=4)
    nb.box(0.2, 0.12, 0.012, get_mat("flower_orange"), -3.92, 2.0, 1.4)
    nb.commit()
    add_point_light("LIGHT_lamp_newsstand_alert", -4.02, 1.62, 1.4, 3.5, 1.6, 12.0)

    # ---- v1 contract nodes (unchanged): hitbox, waypoints -----------------------------------------------------------------
    add_hitbox("HIT_VENUE_community_library", "community_library", 7.6, 2.9, 6.4, 0, 1.45, 0)
    for k, (x, y, z) in {
        "WP_lib_entry": (-3.0, 0.14, 0.0),
        "WP_lib_table_1": (-0.4, 0.14, -0.1),
        "WP_lib_table_2": (1.2, 0.14, -0.1),
        "WP_lib_shelf": (0.0, 0.14, -1.9),
        "WP_lib_board": (-1.8, 0.14, -1.9),
        "WP_lib_newsstand": (-3.8, 0.0, 1.5),
    }.items():
        add_empty(k, x, y, z, {"pose": "sit"} if "table" in k else None)
    export_module("venue_library")


def _bulb_mesh(r):
    """Icosphere-ish bulb vertices/faces (offsets from its pivot) for emissive lamp shades that must be one mesh."""
    bm = bmesh.new()
    bmesh.ops.create_icosphere(bm, subdivisions=1, radius=r)
    verts = [(v.co.x, v.co.z * 1.1, -v.co.y) for v in bm.verts]  # Blender-local -> Three-local (rotate +90 deg about X)
    idx = {v: i for i, v in enumerate(bm.verts)}
    faces = [tuple(idx[v] for v in f.verts) for f in bm.faces]
    bm.free()
    return verts, faces


# ---------------------------------------------------------------------------
# 4-6. Dynamic templates (MAT_TINT_primary / MAT_TINT_accent / MAT_TINT_trim stay tintable by the frontend)
# ---------------------------------------------------------------------------
def tpl_materials():
    return (
        get_mat("tint_neutral", name="MAT_TINT_primary"),
        get_mat("tint_neutral", name="MAT_TINT_accent"),
        get_mat("wood_mid", name="MAT_TINT_trim"),
    )


def tpl_sign(pos, m_trim, post_base=None):
    """BOARD_tpl_sign (v1 position, UV 0..1) + frame; post_base = y the two posts stand on (None = wall-mounted, no posts)."""
    x, y, z = pos
    add_board_plane("BOARD_tpl_sign", 1.7, 0.68, get_mat("plaster", name="MAT_tpl_sign"), x, y, z)
    b = Batch("FURN_tpl_sign_frame")
    for dx, dy, w, h in ((0, 0.37, 1.84, 0.07), (0, -0.37, 1.84, 0.07), (-0.89, 0, 0.07, 0.8), (0.89, 0, 0.07, 0.8)):
        b.box(w, h, 0.06, m_trim, x + dx, y + dy, z - 0.005, bevel=0.012)
    if post_base is not None:
        for px in (x - 0.8, x + 0.8):
            top = y - 0.34
            b.box(0.08, top - post_base, 0.08, m_trim, px, post_base + (top - post_base) / 2, z - 0.03, bevel=0.012)
    b.commit()


def build_tpl_park():
    m_pri, m_acc, m_trim = tpl_materials()
    stone, stone_d, iron = get_mat("stone"), get_mat("stone_dark"), metal("iron")
    add_box("TERRAIN_tpl_plinth", 8.0, 0.5, 8.0, get_mat("soil"), 0, -0.35, 0, bevel=0.03)
    # top 5 mm under the slot origin: the s2 slot sits on the street terrace lawn (same plane), the grass must win
    add_box("FLOOR_tpl_outdoor_park", 7.96, 0.18, 7.96, m_pri, 0, -0.095, 0, bevel=0.03)
    cobbles = [get_mat("cobble", name="MAT_cobble"), get_mat("cobble_b", name="MAT_cobble_b"), get_mat("cobble_c", name="MAT_cobble_c")]
    road_slabs("tpl_path", -0.9, 1.3, -2.5, 3.7, 0.045, 0.012, cobbles)
    # low curb around the lawn
    cb = Batch("DECO_tpl_curb")
    for sx in (-1, 1):
        cb.box(0.14, 0.1, 8.0, stone, sx * 3.93, 0.05, 0, bevel=0.015)
    cb.box(8.0, 0.1, 0.14, stone, 0, 0.05, 3.93, bevel=0.015)
    cb.box(8.0, 0.1, 0.14, stone, 0, 0.05, -3.93, bevel=0.015)
    cb.commit()
    bench_curved("FURN_tpl_bench", -1.2, 0.0, -1.4, m_acc, m_trim)
    # trees stand on the N / W edges only (a canopy on the E side would hide the pergola, the bench and the sign from the SE camera)
    tree("tpl_park_tree_w", -3.35, 0.0, -1.7, 1.1)
    tree("tpl_park_tree_e", 3.3, 0.0, -3.25, 0.9)
    lamp_iron("tpl_1", 2.4, 0.0, -1.6)
    tpl_sign((-1.8, 1.4, -2.76), m_trim, post_base=0.0)

    # fountain (SE of the path; low so the SE camera sees past it)
    fx, fz = 2.7, 1.8
    f = Batch("FURN_tpl_fountain")
    f.cyl(0.88, 0.9, 0.3, stone, fx, 0.15, fz, segs=16)
    f.cyl(0.78, 0.78, 0.02, get_mat("water"), fx, 0.295, fz, segs=16)
    f.cyl(0.14, 0.2, 0.55, stone_d, fx, 0.3, fz, segs=10)
    f.cyl(0.42, 0.14, 0.12, stone, fx, 0.62, fz, segs=12)
    f.cyl(0.36, 0.36, 0.02, get_mat("water"), fx, 0.68, fz, segs=12)
    f.cyl(0.06, 0.1, 0.25, stone_d, fx, 0.78, fz, segs=8)
    f.cyl(0.2, 0.06, 0.07, stone, fx, 0.93, fz, segs=10)
    f.cyl(0.012, 0.03, 0.22, get_mat("water"), fx, 1.0, fz, segs=6)
    f.ico(0.05, get_mat("water"), fx, 1.12, fz, subdiv=1)
    for k in range(10):  # rim stones in the accent colour
        a = k * math.tau / 10
        f.box(0.46, 0.1, 0.2, m_acc, fx + math.cos(a) * 0.9, 0.34, fz + math.sin(a) * 0.9, bevel=0.02, rot=(0, -a + math.pi / 2, 0))
    f.commit()

    # flower pergola on the north edge (tall elements stay N/W)
    pg = Batch("FURN_tpl_pergola")
    px0, px1, pz0, pz1 = 0.3, 2.5, -3.7, -2.6
    for px in (px0, px1):
        for pz in (pz0, pz1):
            pg.box(0.11, 2.1, 0.11, m_trim, px, 1.05, pz, bevel=0.012)
            pg.box(0.2, 0.06, 0.2, m_acc, px, 0.03, pz, bevel=0.01)
    for pz in (pz0, pz1):
        pg.box(2.5, 0.1, 0.1, m_trim, (px0 + px1) / 2, 2.1, pz, bevel=0.012)
    for k in range(10):
        pg.box(0.06, 0.06, 1.3, m_acc if k % 2 == 0 else m_trim, px0 - 0.05 + k * 0.255, 2.17, (pz0 + pz1) / 2, bevel=0.0)
    pg.commit()
    vines = Batch("FOLIAGE_tpl_pergola_vines", origin=(1.4, 2.1, -3.15))
    rng = seeded("pergola")
    fm = [get_mat(k) for k in ("flower_pink", "flower_white", "flower_purple")]
    for k in range(9):
        vx = px0 + 0.1 + k * 0.24
        vines.ico(0.17, get_mat("leaf" if k % 2 else "leaf_light"), vx, 2.22, rng.uniform(pz0 + 0.1, pz1 - 0.1), subdiv=1, scale=(1.0, 0.55, 1.0), jitter=0.02, rng=rng)
        for _ in range(2):
            vines.ico(0.04, rng.choice(fm), vx + rng.uniform(-0.1, 0.1), 2.0 + rng.uniform(-0.2, 0.15), rng.uniform(pz0 + 0.05, pz1 - 0.05), subdiv=0)
    for pz in (pz0 + 0.05, pz1 - 0.05):
        for px in (px0, px1):
            vines.ico(0.12, get_mat("leaf"), px, 1.5, pz, subdiv=1, scale=(0.8, 1.6, 0.8), jitter=0.02, rng=rng)
    vines.commit()
    bench_curved("FURN_tpl_bench_pergola", 1.4, 0.0, -3.1, m_acc, m_trim, width=1.4, arm=False)

    # swing set on the west edge
    sw = Batch("FURN_tpl_swing")
    sx = -3.15
    for z0 in (0.1, 2.0):
        sw.cyl_between((sx - 0.4, 0.0, z0), (sx, 1.95, z0), 0.045, m_trim, segs=6)
        sw.cyl_between((sx + 0.4, 0.0, z0), (sx, 1.95, z0), 0.045, m_trim, segs=6)
    sw.cyl(0.055, 0.055, 2.1, m_trim, sx, 1.97, 1.05, segs=8, axis="z")
    for zc in (0.7, 1.4):
        for dz in (-0.18, 0.18):
            sw.cyl_between((sx, 1.93, zc + dz), (sx, 0.47, zc + dz), 0.008, iron, segs=4)
        sw.box(0.2, 0.04, 0.42, m_acc, sx, 0.45, zc, bevel=0.012)
    sw.commit()

    # picnic blanket, basket, shrubs, stepping stones, stone lantern
    pk = Batch("DECO_tpl_picnic")
    rc = [get_mat("rug_red"), get_mat("rug_cream")]
    for i in range(6):
        pk.floor_quad(-2.65 + i * 0.25, 0.012, 2.2, 0.25, 1.1, rc[i % 2])
    pk.box(0.34, 0.2, 0.24, get_mat("wood_light"), -2.2, 0.11, 2.1, bevel=0.02, rot=(0, 0.3, 0))
    pk.box(0.3, 0.03, 0.2, get_mat("rug_cream"), -2.2, 0.225, 2.1, rot=(0, 0.3, 0))
    pk.ico(0.06, get_mat("strawberry"), -1.85, 0.07, 2.35, subdiv=1)
    pk.ico(0.06, get_mat("flower_yellow"), -1.72, 0.07, 2.3, subdiv=1)
    # stone lantern (ishidoro) near the path
    lx_, lz_ = -1.5, 2.9
    pk.taper(0.34, 0.34, 0.24, 0.24, 0.12, stone_d, lx_, 0.0, lz_)
    pk.cyl(0.05, 0.06, 0.34, stone, lx_, 0.29, lz_, segs=8)
    pk.box(0.26, 0.2, 0.26, stone, lx_, 0.56, lz_, bevel=0.015)
    pk.box(0.12, 0.1, 0.012, get_mat("lamp_shade"), lx_, 0.56, lz_ + 0.135)
    pk.taper(0.42, 0.42, 0.06, 0.06, 0.13, stone_d, lx_, 0.66, lz_)
    pk.ico(0.035, stone, lx_, 0.82, lz_, subdiv=1)
    pk.commit()
    bush("tpl_park_a", -3.4, 0.0, 3.3, 0.9, flowers=("flower_pink", "flower_white"))
    bush("tpl_park_b", 3.3, 0.0, 3.4, 0.8, flowers=("flower_yellow",))
    bush("tpl_park_c", -3.4, 0.0, -3.4, 0.9)
    bush("tpl_park_d", 3.5, 0.0, 0.7, 0.7, flowers=("flower_purple",))


def build_tpl_cozy():
    m_pri, m_acc, m_trim = tpl_materials()
    iron, cream, brass = metal("iron"), get_mat("cream"), get_mat("brass", metallic=0.6)
    wood_d, wood_l = get_mat("wood_dark"), get_mat("wood_light")
    add_box("TERRAIN_tpl_plinth", 7.0, 0.4, 6.5, get_mat("soil"), 0, -0.3, 0, bevel=0.03)
    # top 5 mm under the slot origin (templates move between slots; never coplanar with a terrace top)
    add_box("FLOOR_tpl_cozy_shop", 6.96, 0.16, 6.46, m_trim, 0, -0.085, 0, bevel=0.02)
    add_box("WALL_tpl_n", 7.0, 2.5, 0.18, m_pri, 0, 1.25, -3.16, bevel=0.02)
    add_box("WALL_tpl_w", 0.18, 2.5, 6.5, m_pri, -3.41, 1.25, 0, bevel=0.02)
    mats = [get_mat(k) for k in ("book_red", "book_blue", "book_yellow", "book_green", "book_orange", "book_purple", "book_teal", "cream")]
    rng = seeded("cozy_goods")
    sh = Batch("FURN_tpl_shelf")
    shelf_unit(sh, "n", -0.2, 2.4, 0.42, 1.85, 4, 4, rng, mats, m_trim, wood_d, plank_y0=0.0, wall_pos=-3.07, goods=True)
    shelf_unit(sh, "n", -3.25, 0.9, 0.42, 1.85, 4, 2, rng, mats, m_trim, wood_d, plank_y0=0.0, wall_pos=-3.07, goods=True)
    sh.commit()
    # awning moved east (v1: centred at x = 0) so it shades the shelf and no longer covers the dynamic BOARD_tpl_sign
    add_box("FURN_tpl_awning", 2.8, 0.12, 0.72, m_acc, 1.0, 2.35, -2.85, bevel=0.02, rot_x=0.2)
    aw = Batch("FURN_tpl_awning_valance")
    for k in range(7):  # striped valance with scalloped tips under the awning front edge
        vm = m_acc if k % 2 == 0 else cream
        aw.box(0.38, 0.12, 0.03, vm, -0.2 + k * 0.4, 2.2, -2.5)
        aw.taper(0.38, 0.03, 0.06, 0.03, 0.08, vm, -0.2 + k * 0.4, 2.14, -2.5, rot=(0, 0, math.pi))
    for ax in (-0.2, 2.2):  # brackets under the awning, bolted to the north wall
        aw.cyl_between((ax, 1.95, -3.05), (ax, 2.2, -2.55), 0.02, m_trim, segs=5)
    aw.commit()
    # shop counter peninsula from the west wall
    ct = Batch("FURN_tpl_counter")
    ct.box(1.9, 0.9, 0.6, m_trim, -2.37, 0.45, -1.7, bevel=0.02)
    ct.box(2.0, 0.06, 0.7, wood_l, -2.37, 0.93, -1.7, bevel=0.015)
    for k in range(8):
        ct.box(0.2, 0.7, 0.02, wood_d if k % 2 else m_trim, -3.15 + k * 0.23, 0.45, -1.39)
    ct.box(0.26, 0.18, 0.22, iron, -3.0, 1.05, -1.7, bevel=0.015)  # register
    ct.box(0.2, 0.12, 0.02, get_mat("book_green"), -3.0, 1.2, -1.62, rot=(-0.3, 0, 0))
    ct.cyl(0.05, 0.05, 0.06, brass, -2.5, 0.99, -1.55, segs=8)  # service bell
    ct.cyl(0.055, 0.055, 0.2, get_mat("glass", name="MAT_glass", alpha=0.3), -1.75, 1.06, -1.75, segs=8)
    for k in range(4):
        ct.ico(0.03, get_mat(["strawberry", "flower_yellow", "matcha", "flower_orange"][k]), -1.75 + (k % 2) * 0.03 - 0.015, 1.0 + (k // 2) * 0.05, -1.75, subdiv=0)
    for k in range(3):
        ct.box(0.18, 0.14, 0.1, get_mat("book_cream"), -2.2 + k * 0.17, 1.03, -1.85, rot=(0, 0.2 * k, 0))
    ct.commit()
    # window display cabinet on the west wall (south half)
    dc = Batch("FURN_tpl_display")
    # open-front cabinet: back panel (lit), two end panels, top, plinth and shelves -- the goods stand inside it
    dc.box(0.03, 1.4, 1.5, get_mat("window_warm", name="MAT_display_back", emissive="#ffd98a", emissive_strength=0.25), -3.295, 0.8, 1.9)
    for ez in (1.15, 2.65):
        dc.box(0.42, 1.55, 0.05, m_trim, -3.11, 0.775, ez, bevel=0.012)
    dc.box(0.42, 0.1, 1.5, m_trim, -3.11, 0.05, 1.9)
    dc.box(0.46, 0.08, 1.6, wood_d, -3.1, 1.58, 1.9, bevel=0.015)
    for sy in (0.35, 0.75, 1.15):
        dc.box(0.38, 0.035, 1.46, wood_l, -3.11, sy, 1.9)
    items = [get_mat(k) for k in ("book_red", "book_blue", "book_yellow", "book_green", "book_orange", "book_teal")]
    for r, sy in enumerate((0.35, 0.75, 1.15)):
        for c in range(5):
            zc = 1.34 + c * 0.28
            if (r + c) % 3 == 0:
                dc.cyl(0.06, 0.08, 0.12, items[(r + c) % 6], -3.1, sy + 0.075, zc, segs=8)
                dc.cyl(0.02, 0.03, 0.05, items[(r + c) % 6], -3.1, sy + 0.17, zc, segs=6)
            elif (r + c) % 3 == 1:
                dc.ico(0.075, items[(r + c) % 6], -3.1, sy + 0.1, zc, subdiv=1)
                dc.ico(0.04, items[(r + c) % 6], -3.1, sy + 0.19, zc - 0.04, subdiv=0)
                dc.ico(0.04, items[(r + c) % 6], -3.1, sy + 0.19, zc + 0.04, subdiv=0)
            else:
                dc.box(0.12, 0.16, 0.12, items[(r + c) % 6], -3.1, sy + 0.1, zc, bevel=0.01)
    dc.commit()
    # round table, stools, tea things, rug (v1 table position kept)
    tb = Batch("FURN_tpl_table")
    tb.cyl(0.88, 0.88, 0.012, get_mat("rug_red"), -1.1, 0.006, 0.3, segs=20)
    tb.cyl(0.8, 0.8, 0.014, m_acc, -1.1, 0.008, 0.3, segs=20)
    tb.cyl(0.62, 0.62, 0.06, m_acc, -1.1, 0.75, 0.3, segs=16)
    tb.cyl(0.64, 0.64, 0.02, cream, -1.1, 0.73, 0.3, segs=16)
    tb.cyl(0.06, 0.08, 0.72, m_trim, -1.1, 0.36, 0.3, segs=8)
    for a in (0.0, 2.1, 4.2):
        tb.cyl_between((-1.1, 0.07, 0.3), (-1.1 + math.cos(a) * 0.32, 0.01, 0.3 + math.sin(a) * 0.32), 0.03, m_trim, segs=5)
    tb.cyl(0.07, 0.09, 0.11, cream, -1.1, 0.835, 0.25, segs=10)  # teapot
    tb.cyl(0.03, 0.03, 0.03, cream, -1.1, 0.915, 0.25, segs=8)
    tb.cyl_between((-1.02, 0.84, 0.25), (-0.95, 0.89, 0.25), 0.012, cream, segs=4)
    mug(tb, -1.3, 0.78, 0.45, get_mat("book_blue"))
    mug(tb, -0.9, 0.78, 0.15, get_mat("flower_pink"))
    for a in (1.0, 3.6):
        sx_, sz_ = -1.1 + math.cos(a) * 0.85, 0.3 + math.sin(a) * 0.85
        tb.cyl(0.18, 0.18, 0.05, get_mat("leather"), sx_, 0.42, sz_, segs=10)
        tb.cyl(0.03, 0.04, 0.4, wood_d, sx_, 0.2, sz_, segs=6)
        tb.cyl(0.15, 0.15, 0.02, wood_d, sx_, 0.02, sz_, segs=8)
    tb.commit()
    # display island (low), crates, plants, hanging lantern beam
    ds = Batch("FURN_tpl_island")
    ds.box(0.9, 0.06, 0.7, m_trim, 1.9, 0.62, 0.9, bevel=0.015)
    ds.box(0.8, 0.5, 0.6, wood_d, 1.9, 0.33, 0.9, bevel=0.015)
    for k in range(5):
        ds.box(0.12, 0.2 + (k % 2) * 0.06, 0.12, items[k % 6], 1.65 + k * 0.12, 0.75 + (k % 2) * 0.03, 0.82, bevel=0.0)
    ds.ico(0.09, get_mat("flower_pink"), 1.8, 0.72, 1.07, subdiv=1)
    ds.box(0.45, 0.3, 0.35, wood_l, 2.8, 0.15, -1.9, bevel=0.012, rot=(0, 0.2, 0))
    ds.box(0.4, 0.26, 0.32, get_mat("wood_mid"), 2.78, 0.43, -1.88, bevel=0.012, rot=(0, -0.1, 0))
    potted_plant(ds, -3.0, 0.0, 3.0, 1.1)
    potted_plant(ds, 3.1, 0.0, 2.9, 0.8)
    ds.commit()
    bm = Batch("FURN_tpl_beam")
    bm.box(3.6, 0.12, 0.1, m_trim, -1.55, 2.45, 0.0, bevel=0.012)
    bm.cyl_between((-3.3, 1.95, 0.0), (-2.6, 2.39, 0.0), 0.03, m_trim, segs=5)
    bm.commit()
    pendant("tpl_1", 0.0, 2.15, 0.0, 2.39, get_mat("lamp_shade", name="MAT_shade_tpl_1", emissive="#ffd28a", emissive_strength=0.6), light=(6.0,))
    tpl_sign((-1.5, 1.65, -3.02), m_trim)


def build_tpl_quiet():
    m_pri, m_acc, m_trim = tpl_materials()
    iron, stone, stone_d = metal("iron"), get_mat("stone"), get_mat("stone_dark")
    wood_d, wood_l, paper = get_mat("wood_dark"), get_mat("wood_light"), get_mat("paper")
    add_box("TERRAIN_tpl_plinth", 7.0, 0.5, 7.0, get_mat("soil"), 0, -0.35, 0, bevel=0.03)
    # top 5 mm under the slot origin (see FLOOR_tpl_outdoor_park)
    add_box("FLOOR_tpl_quiet_corner", 6.96, 0.18, 6.96, m_pri, 0, -0.095, 0, bevel=0.03)
    add_box("WALL_tpl_parapet_n", 7.0, 0.95, 0.22, m_pri, 0, 0.48, -3.35, bevel=0.025)
    add_box("WALL_tpl_parapet_cap", 7.1, 0.08, 0.28, m_acc, 0, 0.98, -3.35, bevel=0.02)
    bench_curved("FURN_tpl_bench", -0.2, 0.0, -2.35, m_acc, m_trim)
    lamp_iron("tpl_1", 2.5, 0.0, -2.35)
    tpl_sign((-1.8, 1.38, -3.18), m_trim, post_base=0.55)  # posts are bolted down the parapet face (v1 board hovered above it)

    # tea platform with stone steps, low table, cushions, kettle
    tp = Batch("FURN_tpl_tea")
    tp.box(2.0, 0.18, 2.3, m_trim, -2.4, 0.09, 0.75, bevel=0.015)
    tp.box(2.04, 0.04, 2.34, m_acc, -2.4, 0.2, 0.75, bevel=0.012)
    tp.box(0.3, 0.07, 1.0, stone, -0.93, 0.035, 0.75, bevel=0.012)  # two stone steps on the east edge of the platform
    tp.box(0.3, 0.14, 1.0, stone, -1.23, 0.07, 0.75, bevel=0.012)
    tp.box(0.9, 0.04, 0.5, m_trim, -2.6, 0.5, 0.75, bevel=0.012)
    for sx in (-0.38, 0.38):
        for sz in (-0.18, 0.18):
            tp.box(0.05, 0.28, 0.05, wood_d, -2.6 + sx, 0.36, 0.75 + sz)
    tp.cyl(0.07, 0.09, 0.1, get_mat("iron"), -2.75, 0.57, 0.75, segs=10)  # kettle
    tp.cyl(0.03, 0.03, 0.03, iron, -2.75, 0.64, 0.75, segs=8)
    tp.cyl_between((-2.68, 0.58, 0.75), (-2.58, 0.64, 0.75), 0.012, iron, segs=4)
    for k, dz in enumerate((-0.12, 0.12)):
        mug(tp, -2.45, 0.52, 0.75 + dz, get_mat("cream"), r=0.035, h=0.05)
    tp.box(0.14, 0.02, 0.14, get_mat("matcha"), -2.45, 0.525, 0.75)
    for cz in (0.0, 1.5):  # floor cushions
        tp.box(0.5, 0.08, 0.5, m_acc, -2.6, 0.26, cz, bevel=0.03)
        tp.box(0.46, 0.02, 0.46, get_mat("rug_cream"), -2.6, 0.31, cz)
    tp.commit()

    # bamboo folding screen behind the platform (west edge, tall allowed)
    bs = Batch("FURN_tpl_screen")
    sx = -3.33
    zs = (-0.4, 0.4, 1.2, 2.0)
    for i in range(3):
        z0, z1 = zs[i], zs[i + 1]
        x0, x1 = sx + (0.0 if i % 2 == 0 else 0.15), sx + (0.15 if i % 2 == 0 else 0.0)
        zc = (z0 + z1) / 2
        xc = (x0 + x1) / 2
        yaw = math.atan2(x1 - x0, z1 - z0)
        bs.box(0.04, 1.45, 0.8, m_trim, xc, 0.78, zc, bevel=0.01, rot=(0, yaw, 0))
        bs.box(0.02, 1.3, 0.7, paper, xc + 0.025, 0.78, zc, rot=(0, yaw, 0))
        for k, off in enumerate((-0.22, 0.0, 0.22)):  # bamboo silhouettes on the paper
            hh = 1.1 - 0.15 * k
            bs.cyl(0.012, 0.014, hh, get_mat("bamboo"), xc + 0.045, 0.3 + hh / 2, zc + off, segs=5)
            for lk in range(3):
                bs.box(0.004, 0.025, 0.16, get_mat("bamboo_stem"), xc + 0.047, 0.55 + lk * 0.22 + 0.1 * k, zc + off + 0.07 * (lk % 2 * 2 - 1), rot=(0.3, 0, 0.3))
    bs.commit()

    # low writing desk with scrolls, ink stone, brush pot
    wd = Batch("FURN_tpl_desk")
    dx, dz = 1.5, -2.45
    wd.box(0.95, 0.05, 0.5, m_trim, dx, 0.42, dz, bevel=0.012)
    for sx_ in (-0.4, 0.4):
        for sz_ in (-0.2, 0.2):
            wd.box(0.05, 0.4, 0.05, wood_d, dx + sx_, 0.2, dz + sz_)
    wd.box(0.34, 0.012, 0.24, paper, dx - 0.15, 0.452, dz + 0.02, rot=(0, 0.15, 0))
    for k in range(3):
        wd.box(0.2, 0.03, 0.14, [get_mat("book_blue"), get_mat("book_cream"), get_mat("book_red")][k], dx + 0.28, 0.465 + k * 0.032, dz - 0.08, rot=(0, 0.1 * k, 0))
    wd.cyl(0.04, 0.04, 0.09, get_mat("choc"), dx + 0.3, 0.5, dz + 0.12, segs=8)
    for k in range(3):
        wd.cyl_between((dx + 0.3, 0.55, dz + 0.12), (dx + 0.3 + 0.025 * (k - 1), 0.66, dz + 0.12), 0.004, get_mat("ink"), segs=3)
    wd.box(0.12, 0.03, 0.09, get_mat("ink"), dx - 0.38, 0.465, dz + 0.1, bevel=0.0)
    wd.cyl(0.002, 0.002, 0.4, get_mat("ink"), dx, 0.5, dz + 0.18, segs=3, axis="x")
    wd.box(0.4, 0.06, 0.4, m_acc, dx, 0.035, dz + 0.55, bevel=0.03)  # floor cushion resting on the terrace
    wd.commit()

    # raked sand garden + rocks (SE, low)
    rk = Batch("DECO_tpl_rock_garden")
    rk.box(1.8, 0.05, 1.3, get_mat("cream"), 2.0, 0.025, 2.2, bevel=0.012)
    for k in range(8):
        rk.floor_quad(2.0, 0.056, 1.7 + k * 0.14, 1.64, 0.025, get_mat("stone_light"))
    rng = seeded("rocks")
    for k, (rx, rz, rr) in enumerate([(1.6, 2.05, 0.2), (2.3, 2.35, 0.14), (2.05, 2.55, 0.1)]):
        rk.ico(rr, stone_d, rx, 0.05 + rr * 0.45, rz, subdiv=1, scale=(1.0, 0.7, 0.9), jitter=0.02, rng=rng)
    rk.commit()
    # railing on the west edge + low rope posts on S/E edges
    rl = Batch("FURN_tpl_railing")
    for k in range(9):
        rl.box(0.07, 0.95, 0.07, m_trim, -3.46, 0.475, -3.0 + k * 0.78, bevel=0.01)
    rl.box(0.09, 0.06, 6.4, m_acc, -3.46, 0.95, 0.2, bevel=0.01)
    rl.box(0.05, 0.05, 6.4, m_trim, -3.46, 0.55, 0.2)
    for k in range(7):
        rl.box(0.07, 0.34, 0.07, m_trim, -3.0 + k * 1.0, 0.17, 3.46, bevel=0.01)
        rl.box(0.07, 0.34, 0.07, m_trim, 3.46, 0.17, -2.4 + k * 0.9, bevel=0.01)
    rl.cyl(0.012, 0.012, 6.0, get_mat("rug_cream"), 0.0, 0.3, 3.46, segs=4, axis="x")
    rl.cyl(0.012, 0.012, 5.4, get_mat("rug_cream"), 3.46, 0.3, 0.2, segs=4, axis="z")
    rl.commit()
    # bamboo clumps on the north side
    for name, bx_, bz_ in (("tpl_quiet_a", 3.1, -3.0), ("tpl_quiet_b", -3.2, -3.0)):
        fb = Batch(f"FOLIAGE_{name}", origin=(bx_, 0.0, bz_))
        rngb = seeded(name)
        for k in range(7):
            ox, oz = bx_ + rngb.uniform(-0.3, 0.3), bz_ + rngb.uniform(-0.25, 0.25)
            hh = rngb.uniform(1.6, 2.4)
            fb.cyl(0.022, 0.03, hh, get_mat("bamboo_stem"), ox, hh / 2, oz, segs=5)
            for lk in range(4):
                ly = hh * (0.55 + 0.11 * lk)
                fb.ico(0.12, get_mat("leaf_light" if lk % 2 else "leaf"), ox + rngb.uniform(-0.1, 0.1), ly, oz + rngb.uniform(-0.1, 0.1), subdiv=1, scale=(1.0, 0.45, 0.7), rot=(0, rngb.uniform(0, 3), 0))
        fb.commit()
    bush("tpl_quiet_c", 3.2, 0.0, 0.6, 0.6, flowers=("flower_white",))


def build_dynamic_template(kind):
    clear_scene()
    {"outdoor_park": build_tpl_park, "cozy_shop": build_tpl_cozy, "quiet_corner": build_tpl_quiet}[kind]()
    add_empty("WP_tpl_entry", 0.0, 0.0, 2.2)
    add_empty("WP_tpl_spot_1", -0.6, 0.0, 0.8)
    add_empty("WP_tpl_spot_2", 1.0, 0.0, -0.4)
    export_module(f"tpl_{kind}")


BUILDERS = {
    "base": build_town_base,
    "cafe": build_venue_cafe,
    "library": build_venue_library,
    "store": lambda: build_venue_store(export_module),
    "park": lambda: build_dynamic_template("outdoor_park"),
    "shop": lambda: build_dynamic_template("cozy_shop"),
    "quiet": lambda: build_dynamic_template("quiet_corner"),
    # default buildings on the reserved slots (town-spec.ts SLOT_MODULES; module origin = slot origin)
    "parcel": lambda: build_venue_parcel(export_module, LAYOUT["slotModules"]["venue_parcel"]),
    "flea": lambda: build_venue_flea(export_module, LAYOUT["slotModules"]["venue_flea"]),
    "workshop": lambda: build_venue_workshop(export_module, LAYOUT["slotModules"]["venue_workshop"]),
    "nightmarket": lambda: build_venue_nightmarket(export_module, LAYOUT["slotModules"]["venue_nightmarket"]),
    "arcade": lambda: build_venue_arcade(export_module, LAYOUT["slotModules"]["venue_arcade"]),
    "pocket": lambda: build_venue_pocket(export_module, LAYOUT["slotModules"]["venue_pocket"]),
    "popup": lambda: build_venue_popup(export_module, LAYOUT["slotModules"]["venue_popup"]),
}
# ---------------------------------------------------------------------------
# Preview renders (imports the exported GLBs, SE camera like the Terrarium L0/L1 views)
# ---------------------------------------------------------------------------
TEMPLATE_ORIGINS = {k: tuple(LAYOUT["modules"][k]["position"]) for k in ("tpl_outdoor_park", "tpl_cozy_shop", "tpl_quiet_corner")}
VENUE_ORIGINS = {k: tuple(LAYOUT["modules"][k]["position"]) for k in ("venue_cafe", "venue_library", "venue_store")}
# default slot buildings (origin = their slot's origin)
SLOT_MODULE_ORIGINS = {k: tuple(LAYOUT["modules"][k]["position"]) for k in LAYOUT.get("slotModules", {})}
# slots a dynamic template or a default building stands on: their pad is hidden in the preview (the module covers it)
TEMPLATE_SLOT_IDS = set(LAYOUT["templateSlots"].values()) | {m["slot"] for m in LAYOUT.get("slotModules", {}).values()}
# template module -> default building on the same slot ("默认入驻、模板顶替"): the preview shows the default building,
# the template's own shot shows the template instead (same rule as resolveSlotOccupancy at runtime)
SLOT_OF_MODULE = {k: m["slot"] for k, m in LAYOUT.get("slotModules", {}).items()}
TEMPLATE_REPLACES = {
    f"tpl_{kind}": next((k for k, s in SLOT_OF_MODULE.items() if s == slot), None)
    for kind, slot in LAYOUT["templateSlots"].items()
}
MODULE_OBJECTS = {}


def setup_preview_scene():
    clear_scene()
    imports = [("apartment", (0.0, 0.0, 0.0)), ("town_base", (0.0, 0.0, 0.0))]
    imports += list(VENUE_ORIGINS.items()) + list(TEMPLATE_ORIGINS.items()) + list(SLOT_MODULE_ORIGINS.items())
    for name, (x, y, z) in imports:
        path = os.path.join(OUT_DIR, f"{name}.glb")
        if not os.path.exists(path):
            continue
        before = set(bpy.data.objects)
        bpy.ops.import_scene.gltf(filepath=path)
        added = [o for o in bpy.data.objects if o not in before]
        MODULE_OBJECTS[name] = added
        for o in added:
            if o.name.startswith(("HIT_VENUE_", "ROOM_HIT_")):
                o.hide_render = True
            if o.name.startswith("SLOT_") and o.name.split("_")[1] in TEMPLATE_SLOT_IDS:
                o.hide_render = True
            if o.parent is None and (x or y or z):
                o.location += t2b(x, y, z)
    sun_data = bpy.data.lights.new("PreviewSun", type="SUN")
    sun_data.energy = 3.4
    sun_data.color = (1.0, 0.96, 0.9)
    sun_data.angle = math.radians(4)
    sun = bpy.data.objects.new("PreviewSun", sun_data)
    sun.rotation_euler = Euler((math.radians(52), math.radians(15), math.radians(-35)), "XYZ")
    link_obj(sun)
    world = bpy.data.worlds.new("PreviewWorld")
    bpy.context.scene.world = world
    world.use_nodes = True
    bg = next(n for n in world.node_tree.nodes if n.type == "BACKGROUND")
    bg.inputs["Color"].default_value = hex_rgba("#d8e6f2")
    bg.inputs["Strength"].default_value = 0.9
    scene = bpy.context.scene
    scene.render.engine = "BLENDER_EEVEE"
    try:
        scene.eevee.taa_render_samples = 32
    except AttributeError:
        pass
    cam_data = bpy.data.cameras.new("PreviewCam")
    cam = bpy.data.objects.new("PreviewCam", cam_data)
    link_obj(cam)
    scene.camera = cam
    return cam


def render_view(cam, name, target, offset, lens=50.0, hide=(), res=(1280, 720)):
    """Render `name` from target+offset looking at target. `hide` = name prefixes/substrings pairs hidden for this shot (L1 cutaway)."""
    scene = bpy.context.scene
    cam.data.lens = lens
    cam.location = t2b(*(target[i] + offset[i] for i in range(3)))
    direction = t2b(*target) - cam.location
    cam.rotation_euler = direction.to_track_quat("-Z", "Y").to_euler()
    hidden = []
    for o in bpy.data.objects:
        if any(o.name.startswith(pre) and sub in o.name for pre, sub in hide):
            hidden.append((o, o.hide_render))
            o.hide_render = True
    scene.render.resolution_x, scene.render.resolution_y = res
    scene.render.filepath = os.path.join(PREVIEW_DIR, f"{name}.png")
    bpy.ops.render.render(write_still=True)
    for o, prev in hidden:
        o.hide_render = prev
    print(f"RENDERED PREVIEW {scene.render.filepath}")


SE = (8.8, 6.6, 10.1)


def render_previews(only=None):
    cam = setup_preview_scene()
    # L1 entry: town-controller fades ROOF_*, WALL_FRONT_* and the shopfront glass set into those walls
    cafe_hide = (("ROOF_", "cafe_corner"), ("WALL_FRONT_", "cafe_corner"), ("WINDOW_GLOW_", "cafe_rain"))
    lib_hide = (("ROOF_", "community_library"), ("WALL_FRONT_", "community_library"), ("WINDOW_GLOW_", "lib_front"))
    store_hide = (
        ("ROOF_", "convenience_store"),
        ("WALL_FRONT_", "convenience_store"),
        ("WINDOW_GLOW_", "store_front"),
        ("WINDOW_GLOW_", "store_sign"),
        ("WINDOW_GLOW_", "store_door"),
    )
    ox_c, oy_c, oz_c = VENUE_ORIGINS["venue_cafe"]
    ox_l, oy_l, oz_l = VENUE_ORIGINS["venue_library"]
    ox_s, oy_s, oz_s = VENUE_ORIGINS["venue_store"]
    shots = [
        ("town_overview_v4", (0.75, -1.0, 3.5), (36.0, 34.5, 41.0), 55.0, (), (1280, 720)),
        ("town_ring_apartment_v4", (0.5, 0.6, -2.0), (15.0, 13.0, 17.0), 50.0, (), (1280, 760)),
        ("town_ring_backyard_v4", (-2.0, 0.4, -11.0), (14.0, 12.0, 15.0), 50.0, (), (1280, 760)),
        ("town_store_exterior_v4", (ox_s, oy_s + 1.1, oz_s), (7.2, 4.8, 8.4), 50.0, (), (1280, 760)),
        ("town_store_cutaway_v4", (ox_s, oy_s + 0.8, oz_s), SE, 50.0, store_hide, (1280, 760)),
        ("town_store_cutaway_close_v4", (ox_s - 0.3, oy_s + 0.7, oz_s - 0.1), (5.3, 4.3, 6.1), 50.0, store_hide, (1280, 760)),
        ("town_store_cutaway_bar_v4", (ox_s + 0.3, oy_s + 0.8, oz_s + 0.6), (3.6, 4.6, 4.2), 50.0, store_hide, (1280, 760)),
        ("town_store_topdown_v4", (ox_s, oy_s + 0.2, oz_s), (0.4, 8.6, 1.2), 50.0, store_hide, (1280, 760)),
        ("town_store_vending_v4", (ox_s + 3.0, oy_s + 0.9, oz_s - 1.2), (4.2, 2.6, 4.4), 50.0, (), (1280, 760)),
        ("town_cafe_cutaway_v3", (ox_c, oy_c + 1.0, oz_c), SE, 50.0, cafe_hide, (1280, 760)),
        ("town_library_cutaway_v3", (ox_l, oy_l + 1.0, oz_l), SE, 50.0, lib_hide, (1280, 760)),
        ("town_cafe_exterior_v3", (ox_c, oy_c + 1.2, oz_c), (9.0, 6.4, 10.0), 50.0, (), (1280, 760)),
        ("town_library_exterior_v3", (ox_l, oy_l + 1.2, oz_l), (9.0, 6.4, 10.0), 50.0, (), (1280, 760)),
        ("town_yard_v3", (1.0, -0.4, 8.6), (7.5, 5.5, 8.5), 50.0, (), (1280, 760)),
        ("town_signpost_v3", (4.6, -1.5, 22.2), (6.0, 3.6, 6.2), 50.0, (), (1280, 760)),
        ("town_tpl_park_v3", (TEMPLATE_ORIGINS["tpl_outdoor_park"][0], TEMPLATE_ORIGINS["tpl_outdoor_park"][1] + 0.6, TEMPLATE_ORIGINS["tpl_outdoor_park"][2]), (6.8, 5.4, 8.0), 50.0, (), (1280, 760)),
        ("town_tpl_cozy_shop_v3", (TEMPLATE_ORIGINS["tpl_cozy_shop"][0], 1.0, TEMPLATE_ORIGINS["tpl_cozy_shop"][2]), (6.8, 5.4, 8.0), 50.0, (), (1280, 760)),
        ("town_tpl_quiet_corner_v3", (TEMPLATE_ORIGINS["tpl_quiet_corner"][0], TEMPLATE_ORIGINS["tpl_quiet_corner"][1] + 0.6, TEMPLATE_ORIGINS["tpl_quiet_corner"][2]), (6.8, 5.4, 8.0), 50.0, (), (1280, 760)),
    ]
    # default slot buildings: SE exterior close-up + a closer look from the residents' side of the entrance
    for key, (ox, oy, oz) in SLOT_MODULE_ORIGINS.items():
        short = key.replace("venue_", "")
        shots.append((f"town_slot_{short}_v1", (ox, oy + 0.9, oz), (7.2, 5.6, 8.4), 50.0, (), (1280, 760)))
        shots.append((f"town_slot_{short}_close_v1", (ox, oy + 0.9, oz), (4.4, 3.4, 5.0), 50.0, (), (1280, 760)))
    for name, target, offset, lens, hide, res in shots:
        if only and not any(k in name for k in only):
            continue
        set_slot_occupancy(name)
        render_view(cam, name, target, offset, lens, hide, res)


TEMPLATE_SHOT_KEYS = {"town_tpl_park_": "tpl_outdoor_park", "town_tpl_cozy_shop_": "tpl_cozy_shop", "town_tpl_quiet_corner_": "tpl_quiet_corner"}


def set_slot_occupancy(shot_name):
    """Template vs default building on a shared slot: the template only in its own shot, the default building elsewhere."""
    shown_tpl = next((t for pre, t in TEMPLATE_SHOT_KEYS.items() if shot_name.startswith(pre)), None)
    for tpl, default in TEMPLATE_REPLACES.items():
        if not default or tpl not in MODULE_OBJECTS or default not in MODULE_OBJECTS:
            continue
        tpl_on = tpl == shown_tpl
        for o in MODULE_OBJECTS[tpl]:
            if not o.name.startswith(("HIT_VENUE_", "ROOM_HIT_")):
                o.hide_render = not tpl_on
        for o in MODULE_OBJECTS[default]:
            o.hide_render = tpl_on


def main():
    argv = sys.argv[sys.argv.index("--") + 1 :] if "--" in sys.argv else []
    only = None
    if "--only" in argv:
        only = set(argv[argv.index("--only") + 1].split(","))
    for key, fn in BUILDERS.items():
        if only is None or key in only:
            fn()
    if "--no-preview" not in argv:
        shots = None
        if "--shots" in argv:
            shots = argv[argv.index("--shots") + 1].split(",")
        try:
            render_previews(shots)
        except Exception as exc:  # preview is best effort, never blocks the GLB export
            import traceback

            traceback.print_exc()
            print(f"[WARN] Preview render skipped: {exc}")


if __name__ == "__main__":
    main()
