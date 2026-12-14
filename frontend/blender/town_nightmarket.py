"""
venue_nightmarket.glb -- default building of reserved slot ye (front yard, east side): night-market food stall / community kitchen.

Module-local frame (Three.js axes, +Y up, +Z south toward the SE camera, +X east):
  module origin (world) = slot ye origin (12.0, -0.8, 9.2)   -> local y = 0 is the front yard, paving top PL = 0.04
  footprint 4.4 (x) x 3.0 (z)   -> x -2.2..2.2, z -1.5..1.5 (0.3 m inside the 5 x 3.6 slot)
  height <= 2.4 m (pergola beams 2.3); open-air, no walls (the camera-side slots x > 8 stay <= 2.4 m).
  entrance: west (slot facing W), residents come from WP_TOWN_slot_ye in the yard.

Layout: a light timber pergola strung with warm bulbs and three paper lanterns, a cooking counter on the east edge
(faces west: wok on a burner, glowing skewer grill, bamboo steamers), a long shared table with two benches in the middle,
a round table with red stools in the SW corner and a menu board by the entrance.
Nodes: no HIT_VENUE_*. WP_nightmarket_* come from town_layout.json. Night light: LAMP_SHADE_nightmarket_bulbs,
LAMP_SHADE_nightmarket_lanterns, LAMP_SHADE_nightmarket_grill, LIGHT_lamp_nightmarket_main.
"""
import math

import bpy  # noqa: F401  (Blender context)

from town_kit import (
    Batch,
    add_empty,
    add_point_light,
    clear_scene,
    flagstones,
    get_mat,
    metal,
    pixel_text,
    seeded,
)

PL = 0.04
X0, X1, Z0, Z1 = -2.2, 2.2, -1.5, 1.5
POSTS_X = (-2.0, 2.0)
POSTS_Z = (-1.3, 1.3)
BEAM_Y = 2.24


def build_paving(rng):
    g = Batch("GROUT_nightmarket_paving")
    g.box(X1 - X0 - 0.04, 0.04, Z1 - Z0 - 0.04, get_mat("grout"), 0, 0.005, 0)
    g.commit()
    s = Batch("ROAD_cobble_nightmarket_paving")
    flagstones(s, X0, X1, Z0, Z1, 0.0, 0.04,
               [get_mat("cobble", name="MAT_cobble"), get_mat("cobble_b", name="MAT_cobble_b"), get_mat("cobble_c", name="MAT_cobble_c")],
               rng, row=(0.6, 0.8), width=(0.75, 1.1))
    s.commit()


def build_pergola():
    wood_d, wood = get_mat("wood_dark"), get_mat("wood_mid")
    b = Batch("BLDG_nightmarket_pergola")
    for px in POSTS_X:
        for pz in POSTS_Z:
            b.box(0.1, BEAM_Y - PL, 0.1, wood_d, px, PL + (BEAM_Y - PL) / 2, pz)
            b.box(0.2, 0.06, 0.2, get_mat("stone_dark"), px, PL + 0.03, pz)
    for pz in POSTS_Z:  # long beams along X (top 2.3)
        b.box(X1 - X0 - 0.1, 0.12, 0.08, wood_d, 0, BEAM_Y, pz)
    for k in range(5):  # rafters along Z, resting on the beams
        b.box(0.06, 0.06, POSTS_Z[1] - POSTS_Z[0] + 0.3, wood, -1.9 + k * 0.95, BEAM_Y + 0.035, 0)  # 5 mm above the beam tops
    # knee braces
    for px in POSTS_X:
        for pz in POSTS_Z:
            dx = 0.3 if px < 0 else -0.3
            b.cyl_between((px, BEAM_Y - 0.36, pz), (px + dx, BEAM_Y - 0.06, pz), 0.025, wood_d, segs=4)
    b.commit()


def build_lights():
    """Warm bulb strings zig-zagging between the two long beams + three paper lanterns (all emissive, night halo)."""
    iron = metal("iron")
    bulb = get_mat("lamp_shade", name="MAT_nightmarket_bulb", emissive="#ffcf7a", emissive_strength=1.6)
    w = Batch("FURN_nightmarket_wires")
    s = Batch("LAMP_SHADE_nightmarket_bulbs", origin=(0.0, BEAM_Y - 0.2, 0.0))
    n_runs = 4
    for r in range(n_runs):
        xa = -1.9 + r * (3.8 / n_runs)
        xb = xa + 3.8 / n_runs
        za, zb = (POSTS_Z[0], POSTS_Z[1]) if r % 2 == 0 else (POSTS_Z[1], POSTS_Z[0])
        pts = []
        for i in range(7):
            t = i / 6
            pts.append((xa + (xb - xa) * t, BEAM_Y - 0.06 - 0.22 * math.sin(math.pi * t), za + (zb - za) * t))
        for q0, q1 in zip(pts, pts[1:]):
            w.cyl_between(q0, q1, 0.005, iron, segs=4)
        for p in pts[1:-1]:
            s.ico(0.028, bulb, p[0], p[1] - 0.045, p[2], subdiv=1)
    w.commit()
    s.commit()

    lantern = get_mat("vend_red", name="MAT_nightmarket_lantern", emissive="#ff7a3a", emissive_strength=1.1)
    gold = get_mat("brass", metallic=0.6)
    lw = Batch("FURN_nightmarket_lantern_caps")
    ls = Batch("LAMP_SHADE_nightmarket_lanterns", origin=(0.0, 1.72, -0.55))
    for lx in (-0.95, 0.0, 0.95):  # hang from the rafters
        lw.cyl(0.004, 0.004, 0.37, iron, lx, BEAM_Y - 0.185, -0.55, segs=3)
        lw.cyl(0.07, 0.07, 0.03, gold, lx, BEAM_Y - 0.37, -0.55, segs=8)
        lw.cyl(0.07, 0.07, 0.03, gold, lx, BEAM_Y - 0.67, -0.55, segs=8)
        lw.cyl(0.008, 0.008, 0.12, gold, lx, BEAM_Y - 0.74, -0.55, segs=3)
        ls.ico(0.17, lantern, lx, BEAM_Y - 0.52, -0.55, subdiv=2, scale=(1.0, 0.85, 1.0))
    lw.commit()
    ls.commit()
    add_point_light("LIGHT_lamp_nightmarket_main", -0.2, 1.9, 0.0, 6.0, 1.6, 12.0)


def build_kitchen(rng):
    """Cooking counter on the east edge, facing west: burner + wok, skewer grill with glowing coals, steamers, ingredients."""
    steel, iron = get_mat("chrome", metallic=0.6), metal("iron")
    wood, wood_d = get_mat("wood_light"), get_mat("wood_dark")
    cx, z0, z1 = 1.62, -1.05, 1.05
    k = Batch("FURN_nightmarket_kitchen")
    k.box(0.66, 0.84, z1 - z0, steel, cx, PL + 0.42, (z0 + z1) / 2)
    k.box(0.72, 0.05, z1 - z0 + 0.06, wood, cx, PL + 0.865, (z0 + z1) / 2)
    k.box(0.02, 0.6, z1 - z0 - 0.1, get_mat("awning_red"), cx - 0.34, PL + 0.42, (z0 + z1) / 2)  # red front skirt
    pixel_text(k, "EAT", get_mat("awning_cream"), cx - 0.356, PL + 0.5, 0.0, px=0.03, face="-x")
    # burner + wok (north end)
    k.cyl(0.2, 0.2, 0.08, iron, cx, PL + 0.93, -0.65, segs=10)
    k.cyl(0.26, 0.12, 0.12, iron, cx, PL + 1.03, -0.65, segs=12)
    k.cyl(0.24, 0.24, 0.01, get_mat("broth"), cx, PL + 1.089, -0.65, segs=12)
    k.cyl_between((cx - 0.24, PL + 1.07, -0.65), (cx - 0.5, PL + 1.12, -0.65), 0.015, wood_d, segs=4)
    # bamboo steamers (middle)
    for i in range(3):
        k.cyl(0.17, 0.17, 0.09, get_mat("bamboo"), cx + 0.05, PL + 0.94 + i * 0.095, -0.05, segs=10)
    k.cyl(0.13, 0.17, 0.06, get_mat("bamboo_stem"), cx + 0.05, PL + 1.25, -0.05, segs=10)
    # skewer grill (south end): box + grate + skewers over glowing coals
    k.box(0.4, 0.14, 0.55, iron, cx, PL + 0.96, 0.62)
    for i in range(6):
        k.cyl_between((cx - 0.2, PL + 1.04, 0.4 + i * 0.09), (cx + 0.2, PL + 1.04, 0.4 + i * 0.09), 0.006, get_mat("wood_light"), segs=3)
        for j in range(3):
            k.ico(0.022, get_mat(["strawberry", "choc", "matcha"][(i + j) % 3]), cx - 0.1 + j * 0.1, PL + 1.06, 0.4 + i * 0.09, subdiv=0)
    # ingredient bowls + bottles on a back shelf (east, low so the camera sees the cooking)
    k.box(0.26, 0.03, z1 - z0, wood_d, 2.06, PL + 1.05, (z0 + z1) / 2)
    for lz in (z0 + 0.05, z1 - 0.05):  # shelf legs down to the counter top
        k.box(0.03, 0.16, 0.03, wood_d, 2.12, PL + 0.97, lz)
    for i in range(6):
        h = rng.uniform(0.14, 0.22)
        k.cyl(0.035, 0.03, h, get_mat(rng.choice(["tea_amber", "cola_red", "juice_orange", "nori"])), 2.06, PL + 1.065 + h / 2, -0.85 + i * 0.32, segs=6)
    # two ingredient bowls in the gap between the steamers and the grill
    for bx, mc in ((cx - 0.17, "matcha"), (cx + 0.08, "strawberry")):
        k.cyl(0.07, 0.05, 0.06, get_mat("milk_white"), bx, PL + 0.92, 0.23, segs=8)
        k.cyl(0.062, 0.062, 0.02, get_mat(mc), bx, PL + 0.945, 0.23, segs=8)
    # gas bottle under the counter end
    k.cyl(0.13, 0.13, 0.5, get_mat("water_blue"), 1.55, PL + 0.25, 1.28, segs=8)
    k.commit()

    coal = get_mat("juice_orange", name="MAT_nightmarket_coal", emissive="#ff6a2a", emissive_strength=1.3)
    g = Batch("LAMP_SHADE_nightmarket_grill", origin=(cx, PL + 1.0, 0.62))
    g.box(0.34, 0.02, 0.48, coal, cx, PL + 1.035, 0.62)
    g.commit()


def build_tables():
    """Long shared table with two benches, a round table with red plastic stools, crates and a menu board."""
    wood, wood_d, red = get_mat("wood_light"), get_mat("wood_dark"), get_mat("vend_red")
    t = Batch("FURN_nightmarket_tables")
    tx0, tx1, tz = -1.4, 0.7, -0.72
    t.box(tx1 - tx0, 0.05, 0.62, wood, (tx0 + tx1) / 2, PL + 0.74, tz)
    for lx in (tx0 + 0.12, tx1 - 0.12):
        t.box(0.06, 0.7, 0.5, wood_d, lx, PL + 0.36, tz)
    for bz in (tz - 0.5, tz + 0.5):  # benches
        t.box(tx1 - tx0 - 0.2, 0.05, 0.28, wood, (tx0 + tx1) / 2, PL + 0.44, bz)
        for lx in (tx0 + 0.2, tx1 - 0.2):
            t.box(0.05, 0.42, 0.22, wood_d, lx, PL + 0.21, bz)
    # bowls, cups, chopsticks and a shared plate on the long table
    for i in range(5):
        x = tx0 + 0.25 + i * 0.4
        side = -1 if i % 2 else 1
        t.cyl(0.07, 0.05, 0.05, get_mat("milk_white"), x, PL + 0.79, tz + side * 0.17, segs=8)
        t.cyl(0.06, 0.06, 0.01, get_mat("broth"), x, PL + 0.814, tz + side * 0.17, segs=8)
        t.box(0.2, 0.01, 0.01, wood_d, x + 0.1, PL + 0.77, tz + side * 0.24)
    t.cyl(0.18, 0.15, 0.03, get_mat("teal_tile"), (tx0 + tx1) / 2, PL + 0.78, tz, segs=12)
    for i in range(4):
        t.ico(0.04, get_mat(["strawberry", "matcha", "bun_dough", "choc"][i]), (tx0 + tx1) / 2 - 0.08 + i * 0.05, PL + 0.82, tz + (i % 2) * 0.05 - 0.02, subdiv=0)

    # round table + red plastic stools (SW corner)
    rx, rz = -1.0, 0.95
    t.cyl(0.36, 0.36, 0.03, get_mat("milk_white"), rx, PL + 0.7, rz, segs=12)
    t.cyl(0.04, 0.04, 0.68, iron_m(), rx, PL + 0.35, rz, segs=6)
    t.cyl(0.2, 0.22, 0.03, iron_m(), rx, PL + 0.015, rz, segs=8)
    for i in range(3):
        a = 0.5 + i * math.tau / 3
        sx, sz = rx + math.cos(a) * 0.55, rz + math.sin(a) * 0.48
        t.cyl(0.15, 0.17, 0.04, red, sx, PL + 0.42, sz, segs=8)
        t.cyl(0.14, 0.18, 0.4, red, sx, PL + 0.2, sz, segs=8, cap=False)
    t.cyl(0.05, 0.045, 0.12, get_mat("tea_amber"), rx + 0.1, PL + 0.775, rz, segs=6)
    t.cyl(0.035, 0.03, 0.08, get_mat("glass", name="MAT_glass", alpha=0.28), rx - 0.1, PL + 0.755, rz + 0.08, segs=6)

    # beverage crates stacked by the kitchen's south end
    for i, (cx, cy) in enumerate(((0.95, 0.0), (0.95, 0.3), (0.62, 0.0))):
        t.box(0.32, 0.28, 0.42, get_mat("book_blue" if i != 1 else "book_yellow"), cx, PL + cy + 0.14, 1.15)

    # menu board by the entrance (A-frame, faces +Z toward the camera)
    mx, mz = -1.85, -1.05
    t.box(0.5, 0.7, 0.03, get_mat("chalkboard"), mx, PL + 0.48, mz, rot=(-0.12, 0, 0))
    t.box(0.56, 0.05, 0.05, wood_d, mx, PL + 0.85, mz - 0.03)
    for lx in (mx - 0.25, mx + 0.25):
        t.cyl_between((lx, PL, mz + 0.06), (lx, PL + 0.85, mz - 0.03), 0.015, wood_d, segs=4)
        t.cyl_between((lx, PL, mz - 0.3), (lx, PL + 0.85, mz - 0.05), 0.015, wood_d, segs=4)
    pixel_text(t, "FOOD", get_mat("price_tag"), mx, PL + 0.62, mz + 0.03, px=0.024, face="+z")
    for k in range(3):
        t.box(0.3, 0.012, 0.004, get_mat("paper"), mx, PL + 0.46 - k * 0.07, mz + 0.03)
    t.commit()


def iron_m():
    return metal("iron")


def build_venue_nightmarket(export_module, spec):
    clear_scene()
    rng = seeded("venue_nightmarket")
    build_paving(rng)
    build_pergola()
    build_lights()
    build_kitchen(rng)
    build_tables()
    for name, (x, y, z) in spec["waypoints"].items():
        add_empty(name, x, y, z)
    export_module("venue_nightmarket")
