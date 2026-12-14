"""
venue_popup.glb -- default building of reserved slot s2 (street, east of the lower plaza): pop-up plaza, seasonal market.

Module-local frame (Three.js axes, +Y up, +Z south toward the SE camera, +X east):
  module origin (world) = slot s2 origin (7.6, -1.6, 15.8)   -> local y = 0 is the street level, paving top PL = 0.04
  footprint 6.6 (x) x 6.4 (z)   -> x -3.3..3.3, z -3.2..3.2 (0.7 m inside the 8 x 8 slot)
  height <= 2.4 m (tent peaks 2.35); open-air only: s2 takes no enclosed building (SE camera rule).
  entrance: west, residents come from WP_TOWN_slot_s2 on the plaza side.

The s2 slot is also where the outdoor_park template stands: while an approved outdoor_park venue exists the frontend
hides this module (resolveSlotOccupancy in town-spec.ts).

Layout (winter edition): three peaked market tents along the north edge (knitwear, hot drinks, ornaments), triangle
bunting across their fronts, a low stage with a mic stand in the SE, two standing tables, a decorated tree with gifts
in the SW and a POP UP board by the west entrance. Everything seasonal is grouped in DECO_popup_season_* nodes so a later
edition can swap them without touching the tents, stage or paving.
Nodes: no HIT_VENUE_*. WP_popup_* come from town_layout.json. Night light: LAMP_SHADE_popup_bulbs,
LAMP_SHADE_popup_star, LIGHT_lamp_popup_main.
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
X0, X1, Z0, Z1 = -3.3, 3.3, -3.2, 3.2
TENTS = ((-2.0, "awning_red"), (0.2, "awning_green"), (2.4, "book_blue"))  # centre x, valance colour
TENT_W = 1.7
TENT_Z = -2.25  # tent centre z (z -3.1 .. -1.4)
LEG_H = 1.9
PEAK = 2.35


def build_paving(rng):
    g = Batch("GROUT_popup_plaza")
    g.box(X1 - X0 - 0.04, 0.04, Z1 - Z0 - 0.04, get_mat("grout"), 0, 0.005, 0)
    g.commit()
    s = Batch("ROAD_cobble_popup_plaza")
    flagstones(s, X0, X1, Z0, Z1, 0.0, 0.04,
               [get_mat("cobble", name="MAT_cobble"), get_mat("cobble_b", name="MAT_cobble_b"), get_mat("cobble_c", name="MAT_cobble_c")],
               rng, row=(0.6, 0.85), width=(0.75, 1.2))
    s.commit()


def build_tents(rng):
    iron, cream = metal("iron"), get_mat("awning_cream")
    wood, wood_d = get_mat("wood_light"), get_mat("wood_dark")
    t = Batch("BLDG_popup_tents")
    h = TENT_W / 2
    for tx, vc in TENTS:
        for lx in (tx - h + 0.03, tx + h - 0.03):
            for lz in (TENT_Z - h + 0.03, TENT_Z + h - 0.03):
                t.cyl(0.022, 0.022, LEG_H - PL, iron, lx, PL + (LEG_H - PL) / 2, lz, segs=5)
                t.box(0.12, 0.03, 0.12, iron, lx, PL + 0.015, lz)
        t.taper(TENT_W + 0.06, TENT_W + 0.06, 0.08, 0.08, PEAK - LEG_H, cream, tx, LEG_H, TENT_Z)
        val = get_mat(vc)
        for side in (-1, 1):  # valance strips hang 16 cm below the roof edge, 1 cm outside the legs
            t.box(TENT_W + 0.08, 0.16, 0.012, val, tx, LEG_H - 0.08, TENT_Z + side * (h + 0.035))
            t.box(0.012, 0.16, TENT_W + 0.056, val, tx + side * (h + 0.035), LEG_H - 0.08, TENT_Z)
        # trestle table + cloth
        t.box(1.4, 0.04, 0.6, wood, tx, PL + 0.74, TENT_Z + 0.25)
        t.box(1.42, 0.5, 0.01, val, tx, PL + 0.5, TENT_Z + 0.555)
        for lx in (tx - 0.62, tx + 0.62):
            t.box(0.05, 0.72, 0.5, wood_d, lx, PL + 0.36, TENT_Z + 0.25)
    t.commit()

    # goods: knitwear (west), hot drinks (middle), handmade ornaments (east)
    g = Batch("DECO_popup_season_goods")
    top = PL + 0.76
    x0 = TENTS[0][0]
    for k in range(5):
        c = get_mat(("awning_red", "cream", "book_teal", "book_yellow", "awning_green")[k])
        hx = x0 - 0.5 + k * 0.25
        g.cyl(0.0, 0.085, 0.16, c, hx, top + 0.08, TENT_Z + 0.2, segs=8)  # beanie
        g.ico(0.035, get_mat("milk_white"), hx, top + 0.17, TENT_Z + 0.2, subdiv=0)  # bobble
    for k in range(3):
        g.box(0.36, 0.04, 0.18, get_mat(("book_red", "book_teal", "book_cream")[k]), x0 - 0.3 + k * 0.3, top + 0.02 + k * 0.042, TENT_Z + 0.42)
    x1 = TENTS[1][0]
    chrome = get_mat("chrome", metallic=0.6)
    g.cyl(0.14, 0.14, 0.4, chrome, x1 - 0.4, top + 0.2, TENT_Z + 0.15, segs=10)
    g.cyl(0.02, 0.02, 0.08, metal("iron"), x1 - 0.4, top + 0.12, TENT_Z + 0.3, segs=4, axis="z")
    for k in range(6):
        mx, mz = x1 - 0.1 + (k % 3) * 0.18, TENT_Z + 0.15 + (k // 3) * 0.18
        g.cyl(0.045, 0.04, 0.09, get_mat(("cream", "awning_red", "book_teal")[k % 3]), mx, top + 0.045, mz, segs=8)
        g.cyl(0.038, 0.038, 0.01, get_mat("choc"), mx, top + 0.089, mz, segs=8)
    x2 = TENTS[2][0]
    for k in range(10):
        g.ico(0.05, get_mat(("vend_red", "price_tag", "book_teal", "flower_pink", "milk_white")[k % 5]), x2 - 0.5 + (k % 5) * 0.25, top + 0.05, TENT_Z + 0.12 + (k // 5) * 0.22, subdiv=1)
    g.commit()


def build_lights_and_bunting(rng):
    iron = metal("iron")
    bulb = get_mat("lamp_shade", name="MAT_popup_bulb", emissive="#ffcf7a", emissive_strength=1.6)
    fz = TENT_Z + TENT_W / 2 + 0.05  # just in front of the south valances
    xa, xb = TENTS[0][0] - TENT_W / 2, TENTS[-1][0] + TENT_W / 2
    w = Batch("FURN_popup_wires")
    s = Batch("LAMP_SHADE_popup_bulbs", origin=(0.0, 1.7, fz))
    bunt = Batch("DECO_popup_bunting")
    n = 18
    pts = []
    for i in range(n + 1):
        t = i / n
        x = xa + (xb - xa) * t
        sag = 0.12 * math.sin(math.pi * ((t * 3) % 1.0))  # sags between the tents
        pts.append((x, LEG_H - 0.18 - sag, fz))
    for q0, q1 in zip(pts, pts[1:]):
        w.cyl_between(q0, q1, 0.005, iron, segs=4)
    flag_mats = [get_mat(k) for k in ("awning_red", "price_tag", "book_teal", "milk_white", "awning_green")]
    for i, (q0, q1) in enumerate(zip(pts, pts[1:])):
        mx = (q0[0] + q1[0]) / 2
        my = (q0[1] + q1[1]) / 2
        if i % 2 == 0:
            tri = [(q0[0] + 0.02, q0[1] - 0.01), (q1[0] - 0.02, q1[1] - 0.01), (mx, my - 0.2)]
            v = [(px, py, fz + 0.003) for px, py in tri] + [(px, py, fz - 0.003) for px, py in tri]
            bunt.mesh(v, [(0, 1, 2), (5, 4, 3), (0, 3, 4, 1), (1, 4, 5, 2), (2, 5, 3, 0)], flag_mats[(i // 2) % 5])
        else:
            s.ico(0.03, bulb, mx, my - 0.05, fz, subdiv=1)
    w.commit()
    s.commit()
    bunt.commit()
    add_point_light("LIGHT_lamp_popup_main", 0.0, 2.0, -0.6, 7.0, 1.6, 12.0)


def build_stage_and_tables():
    wood, wood_d, iron = get_mat("wood_mid"), get_mat("wood_dark"), metal("iron")
    st = Batch("FURN_popup_stage")
    sx0, sx1, sz0, sz1 = 1.35, 3.1, 0.6, 2.4
    st.box(sx1 - sx0, 0.22, sz1 - sz0, wood, (sx0 + sx1) / 2, 0.11 + PL, (sz0 + sz1) / 2)
    st.box(sx1 - sx0 + 0.04, 0.05, sz1 - sz0 + 0.04, wood_d, (sx0 + sx1) / 2, PL + 0.25, (sz0 + sz1) / 2)
    st.box(0.7, 0.11, 0.3, wood_d, sx0 - 0.15, PL + 0.055, (sz0 + sz1) / 2)  # step on the west side
    top = PL + 0.275
    # mic stand + a speaker on the north-east corner (low, the stage faces the plaza / camera)
    st.box(0.36, 0.008, 0.36, iron, 2.2, top + 0.004, 1.5)
    st.cyl(0.012, 0.012, 1.3, iron, 2.2, top + 0.65, 1.5, segs=5)
    st.cyl_between((2.2, top + 1.3, 1.5), (2.12, top + 1.4, 1.62), 0.01, iron, segs=4)
    st.ico(0.04, get_mat("mat_dark"), 2.11, top + 1.42, 1.64, subdiv=1)
    st.box(0.42, 0.62, 0.36, get_mat("mat_dark"), 2.8, top + 0.31, 0.85)
    for cy in (0.18, 0.43):
        st.cyl(0.11 if cy < 0.3 else 0.07, 0.11 if cy < 0.3 else 0.07, 0.01, iron, 2.8, top + cy, 1.035, segs=10, axis="z")
    st.commit()

    tb = Batch("FURN_popup_tables")
    for tx, tz in ((-0.9, 0.55), (-0.25, 2.15)):
        tb.cyl(0.32, 0.32, 0.03, get_mat("milk_white"), tx, PL + 1.05, tz, segs=12)
        tb.cyl(0.035, 0.035, 1.02, iron, tx, PL + 0.52, tz, segs=6)
        tb.cyl(0.2, 0.22, 0.03, iron, tx, PL + 0.015, tz, segs=8)
        for k in range(2):
            a = 0.7 + k * 2.4
            mx, mz = tx + math.cos(a) * 0.16, tz + math.sin(a) * 0.16
            tb.cyl(0.04, 0.035, 0.09, get_mat(("cream", "awning_red")[k]), mx, PL + 1.11, mz, segs=8)
            tb.cyl(0.033, 0.033, 0.01, get_mat("choc"), mx, PL + 1.154, mz, segs=8)
    # POP UP board by the west entrance (A-frame, faces +Z toward the camera)
    mx, mz = -2.75, 0.75
    tb.box(0.6, 0.7, 0.03, get_mat("chalkboard"), mx, PL + 0.48, mz, rot=(-0.12, 0, 0))
    tb.box(0.66, 0.05, 0.05, wood_d, mx, PL + 0.85, mz - 0.03)
    for lx in (mx - 0.3, mx + 0.3):
        tb.cyl_between((lx, PL, mz + 0.06), (lx, PL + 0.85, mz - 0.03), 0.015, wood_d, segs=4)
        tb.cyl_between((lx, PL, mz - 0.3), (lx, PL + 0.85, mz - 0.05), 0.015, wood_d, segs=4)
    pixel_text(tb, "POP UP", get_mat("price_tag"), mx, PL + 0.6, mz + 0.03, px=0.02, face="+z")
    tb.commit()


def build_season_tree(rng):
    """Winter edition: a stacked-cone tree with baubles, a glowing star and gifts underneath (SW corner)."""
    tx, tz = -2.3, 2.1
    tr = Batch("DECO_popup_season_tree")
    tr.cyl(0.07, 0.08, 0.25, get_mat("trunk"), tx, PL + 0.125, tz, segs=6)
    tr.cyl(0.24, 0.26, 0.16, get_mat("wood_mid"), tx, PL + 0.08, tz, segs=8)  # tub
    for k, (y0, r, hh) in enumerate(((0.25, 0.62, 0.55), (0.62, 0.48, 0.5), (0.98, 0.34, 0.5))):
        tr.cyl(0.04, r, hh, get_mat(("leaf_dark", "leaf", "leaf_dark")[k]), tx, PL + y0 + hh / 2, tz, segs=9)
    for k in range(14):
        a = k * 2.399
        lvl = k % 3
        y = PL + (0.36, 0.72, 1.06)[lvl] + rng.uniform(0.0, 0.08)
        rr = (0.5, 0.38, 0.25)[lvl] * rng.uniform(0.85, 0.95)
        tr.ico(0.04, get_mat(("vend_red", "price_tag", "milk_white", "book_teal")[k % 4]), tx + math.cos(a) * rr, y, tz + math.sin(a) * rr, subdiv=1)
    for k, (gx, gz, gs, c) in enumerate(((0.45, 0.25, 0.22, "awning_red"), (0.5, -0.2, 0.17, "book_teal"), (-0.05, 0.55, 0.2, "price_tag"))):
        tr.box(gs, gs * 0.8, gs, get_mat(c), tx + gx, PL + gs * 0.4, tz + gz, rot=(0, 0.3 * k, 0))
        tr.box(gs + 0.01, gs * 0.8 + 0.01, 0.03, get_mat("milk_white"), tx + gx, PL + gs * 0.4, tz + gz, rot=(0, 0.3 * k, 0))
    tr.commit()
    star = get_mat("price_tag", name="MAT_popup_star", emissive="#ffd84a", emissive_strength=1.8)
    s = Batch("LAMP_SHADE_popup_star", origin=(tx, PL + 1.58, tz))
    s.ico(0.08, star, tx, PL + 1.58, tz, subdiv=0, scale=(1.0, 1.2, 0.5))
    s.commit()


def build_venue_popup(export_module, spec):
    clear_scene()
    rng = seeded("venue_popup")
    build_paving(rng)
    build_tents(rng)
    build_lights_and_bunting(rng)
    build_stage_and_tables()
    build_season_tree(rng)
    for name, (x, y, z) in spec["waypoints"].items():
        add_empty(name, x, y, z)
    export_module("venue_popup")
