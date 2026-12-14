"""
venue_pocket.glb -- default building of reserved slot s3 (street corner, west, below the lower plaza): pocket park.

Module-local frame (Three.js axes, +Y up, +Z south toward the SE camera, +X east):
  module origin (world) = slot s3 origin (-7.8, -2.0, 22.4)   -> local y = 0 is the street corner, lawn top PL = 0.04
  footprint 4.8 (x) x 3.4 (z)   -> x -2.4..2.4, z -1.7..1.7 (0.3 m inside the 5.4 x 4 slot)
  height <= 2.0 m (the little tree tops out at ~1.95); open-air, nothing taller than 0.6 m on the south / east edges.
  entrance: east (slot facing E), residents come from WP_TOWN_slot_s3 on the alley.

Layout: a low stone curb around a lawn, open on the east side; stepping stones lead west to a paved nook with a bench
(faces +Z, a cat asleep on it) under a small tree in the NW corner; a bird bath on the lawn, a low hedge on the west
edge, flower clumps along the south curb, a bollard lamp and a PARK plaque by the entrance.
Nodes: no HIT_VENUE_*. WP_pocket_* come from town_layout.json. Night light: LAMP_SHADE_pocket_bollard + LIGHT_lamp_pocket.
"""
import math

import bpy  # noqa: F401  (Blender context)

from town_kit import (
    Batch,
    add_empty,
    add_point_light,
    bench_curved,
    bush,
    clear_scene,
    flagstones,
    get_mat,
    metal,
    pixel_text,
    seeded,
    tree,
)

PL = 0.04
X0, X1, Z0, Z1 = -2.4, 2.4, -1.7, 1.7
CURB = 0.1  # curb width
CURB_H = 0.12
GATE = (-0.8, 0.2)  # east opening z0..z1


def cobble_mats():
    return [get_mat("cobble", name="MAT_cobble"), get_mat("cobble_b", name="MAT_cobble_b"), get_mat("cobble_c", name="MAT_cobble_c")]


def build_ground(rng):
    stone, stone_d = get_mat("stone"), get_mat("stone_dark")
    c = Batch("BLDG_pocket_curb")
    c.box(X1 - X0, CURB_H, CURB, stone, 0, CURB_H / 2, Z0 + CURB / 2)  # north
    c.box(X1 - X0, CURB_H, CURB, stone, 0, CURB_H / 2, Z1 - CURB / 2)  # south
    c.box(CURB, CURB_H, Z1 - Z0 - 2 * CURB, stone, X0 + CURB / 2, CURB_H / 2, 0)  # west
    for z0, z1 in ((Z0 + CURB, GATE[0]), (GATE[1], Z1 - CURB)):  # east, either side of the gate
        c.box(CURB, CURB_H, z1 - z0, stone, X1 - CURB / 2, CURB_H / 2, (z0 + z1) / 2)
    c.box(CURB, 0.06, GATE[1] - GATE[0], stone_d, X1 - CURB / 2, 0.03, (GATE[0] + GATE[1]) / 2)  # threshold
    c.commit()

    lawn = Batch("GROUND_pocket_lawn")
    lawn.box(X1 - X0 - 2 * CURB, PL, Z1 - Z0 - 2 * CURB, get_mat("grass_light"), 0, PL / 2, 0)
    lawn.commit()

    # paved nook under the bench + stepping stones from the gate
    p = Batch("ROAD_cobble_pocket_path")
    flagstones(p, -1.55, 0.15, -1.55, -0.1, PL, 0.03, cobble_mats(), rng, row=(0.42, 0.55), width=(0.45, 0.7))
    for k, (sx, sz) in enumerate(((2.0, -0.3), (1.45, -0.42), (0.9, -0.28), (0.4, -0.4))):
        p.cyl(0.22, 0.23, 0.03 + 0.003 * k, rng.choice(cobble_mats()), sx, PL + 0.015, sz, segs=9, rot=(0, rng.uniform(0, 1), 0))
    p.commit()


def build_furniture(rng):
    wood, iron = get_mat("wood_light"), metal("iron")
    bench_curved("FURN_pocket_bench", -0.7, PL + 0.03, -1.22, wood, iron, width=1.3)

    # orange cat asleep on the east end of the seat
    cat = Batch("DECO_pocket_cat")
    fur, fur_l = get_mat("book_orange"), get_mat("cream")
    cy = PL + 0.03 + 0.45
    cat.ico(0.11, fur, -0.3, cy + 0.06, -1.2, subdiv=1, scale=(1.35, 0.7, 1.0))
    cat.ico(0.07, fur, -0.17, cy + 0.07, -1.12, subdiv=1)
    cat.ico(0.035, fur_l, -0.13, cy + 0.06, -1.07, subdiv=1)
    for ex in (-0.2, -0.14):
        cat.cyl(0.0, 0.025, 0.045, fur, ex, cy + 0.14, -1.13, segs=4)
    cat.cyl_between((-0.43, cy + 0.03, -1.2), (-0.36, cy + 0.03, -1.07), 0.022, fur, segs=5)
    cat.commit()

    # stone bird bath on the lawn (bowl + water + a sparrow on the rim)
    bb = Batch("FURN_pocket_birdbath")
    bx, bz = 0.7, 1.2
    bb.cyl(0.2, 0.24, 0.06, get_mat("stone_dark"), bx, PL + 0.03, bz, segs=10)
    bb.cyl(0.07, 0.1, 0.5, get_mat("stone"), bx, PL + 0.31, bz, segs=8)
    bb.cyl(0.3, 0.14, 0.1, get_mat("stone"), bx, PL + 0.61, bz, segs=12)
    bb.cyl(0.25, 0.25, 0.01, get_mat("water", name="MAT_pocket_water"), bx, PL + 0.664, bz, segs=12)
    bb.ico(0.035, get_mat("tea_amber"), bx + 0.22, PL + 0.69, bz - 0.1, subdiv=1, scale=(1.3, 1.0, 1.0))
    bb.ico(0.022, get_mat("tea_amber"), bx + 0.27, PL + 0.72, bz - 0.1, subdiv=1)
    bb.commit()

    # low clipped hedge along the west curb
    h = Batch("FURN_pocket_hedge")
    h.box(0.32, 0.45, 2.6, get_mat("leaf_dark"), X0 + CURB + 0.18, PL + 0.225, 0.1, bevel=0.06)
    h.box(0.26, 0.08, 2.5, get_mat("leaf"), X0 + CURB + 0.18, PL + 0.47, 0.1, bevel=0.03)
    h.commit()

    # bollard lamp by the path + plaque
    lamp = get_mat("lamp_shade", name="MAT_pocket_bollard", emissive="#ffd28a", emissive_strength=1.2)
    lx, lz = 1.6, 0.35
    bo = Batch("FURN_pocket_bollard")
    bo.cyl(0.07, 0.08, 0.5, iron, lx, PL + 0.25, lz, segs=8)
    bo.cyl(0.09, 0.09, 0.04, iron, lx, PL + 0.62, lz, segs=8)
    bo.commit()
    sh = Batch("LAMP_SHADE_pocket_bollard", origin=(lx, PL + 0.55, lz))
    sh.cyl(0.075, 0.075, 0.1, lamp, lx, PL + 0.55, lz, segs=8)
    sh.commit()
    add_point_light("LIGHT_lamp_pocket", lx, PL + 0.8, lz, 4.5, 1.6, 7.0)

    pq = Batch("FURN_pocket_sign")
    sx, sz = 1.95, 1.05
    pq.box(0.06, 0.62, 0.06, get_mat("wood_dark"), sx, PL + 0.31, sz - 0.04)
    pq.box(0.56, 0.22, 0.04, get_mat("wood_mid"), sx, PL + 0.68, sz)
    pixel_text(pq, "PARK", get_mat("awning_cream"), sx, PL + 0.68, sz + 0.025, px=0.022, face="+z")
    pq.commit()


def build_planting():
    tree("pocket_nw", -1.7, PL, -0.95, s=0.62)
    for k, (x, z, s) in enumerate(((-1.55, 1.25, 0.55), (-0.45, 1.3, 0.48), (1.55, 1.3, 0.45))):
        bush(f"pocket_s{k}", x, PL, z, s, flowers=(("flower_pink", "flower_white"), ("flower_yellow", "flower_orange"), ("flower_purple", "flower_white"))[k])
    # flower dots in the lawn
    fl = Batch("DECO_pocket_flowers")
    for k in range(18):
        a = k * 2.399
        r = 0.25 + 0.04 * k
        fx, fz = 0.1 + math.cos(a) * r * 1.4, 0.55 + math.sin(a) * r * 0.5
        fl.ico(0.035, get_mat(("flower_white", "flower_yellow", "flower_pink")[k % 3]), fx, PL + 0.04, fz, subdiv=0)
    fl.commit()


def build_venue_pocket(export_module, spec):
    clear_scene()
    rng = seeded("venue_pocket")
    build_ground(rng)
    build_furniture(rng)
    build_planting()
    for name, (x, y, z) in spec["waypoints"].items():
        add_empty(name, x, y, z)
    export_module("venue_pocket")
