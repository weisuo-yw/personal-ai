"""
venue_flea.glb -- default building of reserved slot e1 (apartment plateau, south of the library): flea market + community notice board.

Module-local frame (Three.js axes, +Y up, +Z south toward the SE camera, +X east):
  module origin (world) = slot e1 origin (13.0, 0.0, 3.5)   -> local y = 0 is the plateau, paving top PL = 0.04
  footprint 4.4 (x) x 4.4 (z)   -> x -2.2..2.2, z -2.2..2.2 (0.3 m inside the 5 x 5 slot)
  height <= 2.4 m (stall awning 2.36, board lamp arm 2.26); open-air, no walls.
  entrance: west (slot facing W), residents come from WP_TOWN_slot_e1 on the east walk.

Layout: notice board on the north edge facing +Z (the camera and the residents both read it), a market stall on the east edge
(counter faces the residents on the west, its low back faces the camera so the goods stay visible), two ground rugs with
second-hand goods in the south half and a capsule-toy machine in the SW corner. A string of warm bulbs joins the board and
the stall for the night view.

Nodes: no HIT_VENUE_* (visual + walkable only). BOARD_flea_news is a UV-mapped plane (a later canvas texture can paint the
daily town news on it). WP_flea_* empties come from blender/town_layout.json slotModules.venue_flea.
Night light: LAMP_SHADE_flea_board + LIGHT_lamp_flea_board (spotlight over the board), LAMP_SHADE_flea_bulbs (bulb string).
"""
import math

import bpy  # noqa: F401  (Blender context)

from town_kit import (
    Batch,
    add_board_plane,
    add_empty,
    add_point_light,
    bush,
    clear_scene,
    flagstones,
    get_mat,
    metal,
    pixel_text,
    seeded,
)

PL = 0.04  # paving top (local y)
X0, X1, Z0, Z1 = -2.2, 2.2, -2.2, 2.2
GOODS = ["book_red", "book_blue", "book_yellow", "book_green", "book_teal", "book_purple", "flower_pink", "copper", "cream", "matcha"]


def build_paving(rng):
    g = Batch("GROUT_flea_paving")
    g.box(X1 - X0, 0.04, Z1 - Z0, get_mat("grout"), 0, 0.005, 0)
    g.commit()
    s = Batch("ROAD_cobble_flea_paving")
    flagstones(
        s, X0, X1, Z0, Z1, 0.0, 0.04,
        [get_mat("cobble", name="MAT_cobble"), get_mat("cobble_b", name="MAT_cobble_b"), get_mat("cobble_c", name="MAT_cobble_c")],
        rng, row=(0.6, 0.85), width=(0.75, 1.2),
    )
    s.commit()


def build_board():
    """Notice board on the north edge, facing +Z: two posts, a small gabled cap, cork board, pinned notes and a spotlight."""
    wood, wood_d, roof = get_mat("wood_mid"), get_mat("wood_dark"), get_mat("roof_cafe")
    iron = metal("iron")
    bx, bz = -0.45, -1.9
    w = 1.9
    b = Batch("FURN_flea_board_frame")
    for sx in (-1, 1):
        b.box(0.12, 2.0, 0.12, wood_d, bx + sx * (w / 2 + 0.06), PL + 1.0, bz)
        b.box(0.22, 0.08, 0.22, get_mat("stone_dark"), bx + sx * (w / 2 + 0.06), PL + 0.04, bz)
    b.box(w + 0.1, 0.08, 0.1, wood_d, bx, PL + 0.74, bz)  # bottom rail
    b.box(w + 0.1, 0.08, 0.1, wood_d, bx, PL + 1.86, bz)  # top rail
    b.box(w, 1.04, 0.04, wood, bx, PL + 1.3, bz - 0.03)  # backing panel
    # gabled cap (two sloped planks) + ridge
    for s in (-1, 1):
        b.box(w + 0.4, 0.04, 0.3, roof, bx, PL + 2.0, bz + s * 0.12, rot=(-s * 0.45, 0, 0))
    b.box(w + 0.42, 0.05, 0.05, wood_d, bx, PL + 2.06, bz)
    # header plank with lettering
    b.box(0.9, 0.13, 0.02, get_mat("awning_cream"), bx, PL + 1.86, bz + 0.06)
    pixel_text(b, "NEWS", get_mat("book_red"), bx, PL + 1.86, bz + 0.074, px=0.022, face="+z")
    b.commit()

    # cork board (UV plane in front of the backing panel)
    add_board_plane("BOARD_flea_news", w - 0.12, 0.98, get_mat("wood_light", name="MAT_flea_cork"), bx, PL + 1.3, bz - 0.005)

    # pinned notes, photos and a hand-drawn map (5 mm in front of the board)
    rng = seeded("flea_notes")
    n = Batch("FURN_flea_board_notes")
    for k in range(11):
        nx = bx - 0.78 + (k % 6) * 0.31 + rng.uniform(-0.04, 0.04)
        ny = PL + 1.56 - (k // 6) * 0.48 + rng.uniform(-0.05, 0.05)
        nw, nh = rng.uniform(0.17, 0.26), rng.uniform(0.15, 0.28)
        tint = rng.choice(["paper", "paper", "flower_yellow", "flower_pink", "book_cream", "water_blue"])
        nz = bz + 0.004 + (k % 3) * 0.006  # three layers: overlapping neighbours never share a plane
        n.box(nw, nh, 0.004, get_mat(tint), nx, ny, nz, rot=(0, 0, rng.uniform(-0.12, 0.12)))
        for li in range(3):
            n.box(nw * 0.7, 0.008, 0.002, get_mat("ink"), nx, ny + nh * 0.25 - li * 0.045, nz + 0.004)
        n.ico(0.012, get_mat("book_red" if k % 2 else "book_blue"), nx, ny + nh / 2 - 0.02, nz + 0.007, subdiv=0)
    n.commit()

    # spotlight arm over the board (warm night light on the news)
    a = Batch("FURN_flea_board_lamp_arm")
    a.cyl_between((bx, PL + 2.08, bz - 0.02), (bx, PL + 2.2, bz + 0.32), 0.014, iron, segs=5)
    a.cyl(0.07, 0.05, 0.09, iron, bx, PL + 2.17, bz + 0.34, segs=8)
    a.commit()
    lamp = get_mat("lamp_shade", name="MAT_flea_lamp", emissive="#ffd28a", emissive_strength=1.2)
    s = Batch("LAMP_SHADE_flea_board", origin=(bx, PL + 2.1, bz + 0.34))
    s.cyl(0.055, 0.04, 0.03, lamp, bx, PL + 2.11, bz + 0.34, segs=8)
    s.commit()
    add_point_light("LIGHT_lamp_flea_board", bx, PL + 1.95, bz + 0.5, 4.0, 1.6, 8.0)


def build_stall(rng):
    """Market stall on the east edge: counter faces west, striped awning slopes down to the west, crates of goods."""
    wood, wood_d, iron = get_mat("wood_light"), get_mat("wood_dark"), metal("iron")
    red, cream = get_mat("awning_red"), get_mat("awning_cream")
    sx, z0, z1 = 1.55, -1.35, 1.25
    b = Batch("FURN_flea_stall")
    for px in (1.2, 2.05):
        for pz in (z0, z1):
            top = 2.3 if px > 1.6 else 2.02
            b.box(0.08, top - PL, 0.08, wood_d, px, PL + (top - PL) / 2, pz)
    # counter table + lower shelf
    b.box(0.72, 0.05, z1 - z0 + 0.1, wood, sx, PL + 0.86, (z0 + z1) / 2)
    b.box(0.68, 0.04, z1 - z0, wood, sx, PL + 0.3, (z0 + z1) / 2)
    b.box(0.03, 0.5, z1 - z0, wood_d, 1.92, PL + 0.6, (z0 + z1) / 2)  # low back board (camera side)
    # awning: stripes along Z, sloping down toward -X (west top 2.02 -> east top 2.36)
    slope = math.atan2(0.3, 1.2)
    n = 6
    dz = (z1 - z0 + 0.4) / n
    for i in range(n):
        b.box(1.3, 0.035, dz + 0.003, red if i % 2 == 0 else cream, 1.6, 2.18, z0 - 0.2 + dz * (i + 0.5), rot=(0, 0, slope))
    # scalloped valance on the low (west) edge
    for i in range(n):
        b.box(0.03, 0.12, dz - 0.01, red if i % 2 == 0 else cream, 0.97, 1.96, z0 - 0.2 + dz * (i + 0.5))
    b.commit()

    # goods on the counter and the shelf: crates of books, a lamp, vases, a radio, a teddy, plates
    g = Batch("FURN_flea_goods")
    crate = get_mat("wood_mid")
    for cz in (-0.95, 0.05):
        g.box(0.42, 0.2, 0.5, crate, sx, PL + 0.985, cz)
        for k in range(6):
            g.box(0.05, rng.uniform(0.2, 0.28), 0.32 - (k % 2) * 0.02, get_mat(rng.choice(GOODS[:6])), sx - 0.15 + k * 0.06, PL + 1.1, cz, rot=(0.0, 0.0, rng.uniform(-0.15, 0.15)))
    # table lamp
    g.cyl(0.06, 0.08, 0.04, get_mat("brass", metallic=0.6), sx, PL + 0.905, 0.75, segs=8)
    g.cyl(0.012, 0.012, 0.26, get_mat("brass", metallic=0.6), sx, PL + 1.05, 0.75, segs=5)
    g.cyl(0.08, 0.14, 0.14, get_mat("flower_pink"), sx, PL + 1.21, 0.75, segs=8)
    # vases + radio + teddy on the lower shelf
    for k, vz in enumerate((-1.1, -0.65, -0.25)):
        g.cyl(0.05, 0.08, 0.2 + k * 0.04, get_mat(["teal_tile", "copper", "book_blue"][k]), sx - 0.1, PL + 0.42 + k * 0.02, vz, segs=8)
    g.box(0.3, 0.18, 0.14, get_mat("wood_dark"), sx - 0.05, PL + 0.41, 0.35)
    g.cyl(0.05, 0.05, 0.015, get_mat("chrome", metallic=0.5), sx - 0.12, PL + 0.42, 0.42, segs=8, axis="z")
    g.ico(0.1, get_mat("leather"), sx - 0.1, PL + 0.42, 0.95, subdiv=1)
    g.ico(0.075, get_mat("leather"), sx - 0.1, PL + 0.58, 0.95, subdiv=1)
    g.ico(0.03, get_mat("leather"), sx - 0.13, PL + 0.65, 0.92, subdiv=0)
    g.ico(0.03, get_mat("leather"), sx - 0.07, PL + 0.65, 0.98, subdiv=0)
    # price tags hanging from the counter edge
    for k in range(5):
        g.box(0.006, 0.06, 0.05, get_mat("price_tag"), sx - 0.37, PL + 0.8, z0 + 0.3 + k * 0.5)
    # "FLEA" banner on the south end of the stall (faces the camera)
    g.box(0.7, 0.2, 0.02, cream, 1.62, 1.72, z1 + 0.05)
    pixel_text(g, "FLEA", red, 1.62, 1.72, z1 + 0.066, px=0.024, face="+z")
    g.commit()


def build_rugs(rng):
    """Two ground rugs with second-hand goods in the south half, a capsule-toy machine in the SW corner."""
    g = Batch("FURN_flea_rugs")
    for (rx, rz, rw, rd, m1, m2) in ((-0.85, 1.4, 1.3, 0.9, "rug_red", "rug_cream"), (0.55, 1.65, 1.0, 0.75, "rug_cream", "book_teal")):
        g.box(rw, 0.012, rd, get_mat(m1), rx, PL + 0.006, rz)
        g.box(rw - 0.16, 0.004, rd - 0.16, get_mat(m2), rx, PL + 0.014, rz)
    # rug 1: book stacks, a tea set, a record crate, a framed picture leaning on a crate
    for k in range(3):
        h = 0.0
        for j in range(rng.randint(2, 4)):
            th = rng.uniform(0.04, 0.07)
            g.box(rng.uniform(0.18, 0.24), th, rng.uniform(0.13, 0.17), get_mat(rng.choice(GOODS[:7])), -1.3 + k * 0.28, PL + 0.016 + h + th / 2, 1.25, rot=(0, rng.uniform(-0.2, 0.2), 0))
            h += th
    for k in range(3):
        g.cyl(0.035, 0.03, 0.06, get_mat("milk_white"), -0.55 + k * 0.1, PL + 0.046, 1.55, segs=6)
    g.cyl(0.06, 0.07, 0.11, get_mat("milk_white"), -0.4, PL + 0.071, 1.35, segs=8)
    g.box(0.36, 0.22, 0.32, get_mat("wood_mid"), -0.95, PL + 0.126, 1.7)
    for k in range(5):
        g.box(0.3, 0.3, 0.012, get_mat(rng.choice(GOODS)), -0.95, PL + 0.2, 1.58 + k * 0.055)
    g.box(0.42, 0.32, 0.03, get_mat("wood_dark"), -0.3, PL + 0.18, 1.78, rot=(-0.25, 0, 0))
    g.box(0.34, 0.24, 0.006, get_mat("water_blue"), -0.3, PL + 0.18, 1.797, rot=(-0.25, 0, 0))
    # rug 2: plants in pots, a basket of capsule toys, a stack of plates
    for k, (px, pz) in enumerate(((0.25, 1.45), (0.45, 1.85))):
        g.cyl(0.08, 0.06, 0.14, get_mat("copper"), px, PL + 0.09, pz, segs=8)
        g.ico(0.11, get_mat("leaf" if k else "leaf_light"), px, PL + 0.23, pz, subdiv=1, scale=(1.0, 0.8, 1.0))
    g.cyl(0.17, 0.14, 0.12, get_mat("bamboo"), 0.8, PL + 0.08, 1.55, segs=10)
    for k in range(7):
        a = k * math.tau / 7
        g.ico(0.04, get_mat(["book_red", "book_yellow", "book_blue", "flower_pink"][k % 4]), 0.8 + math.cos(a) * 0.08, PL + 0.16, 1.55 + math.sin(a) * 0.08, subdiv=0)
    for k in range(4):
        g.cyl(0.11, 0.09, 0.02, get_mat("milk_white"), 0.85, PL + 0.03 + k * 0.022, 1.9, segs=10)
    g.commit()

    # capsule-toy machine (gacha): red base, clear dome of capsules, crank
    c = Batch("FURN_flea_gacha")
    gx, gz = -1.8, 1.75
    c.box(0.38, 0.7, 0.36, get_mat("vend_red"), gx, PL + 0.35, gz)
    c.box(0.14, 0.1, 0.02, get_mat("milk_white"), gx, PL + 0.45, gz + 0.19)
    c.cyl(0.04, 0.04, 0.03, get_mat("chrome", metallic=0.5), gx, PL + 0.56, gz + 0.19, segs=8, axis="z")
    c.cyl(0.2, 0.2, 0.36, get_mat("glass", name="MAT_glass", alpha=0.28), gx, PL + 0.88, gz, segs=10)
    c.cyl(0.21, 0.21, 0.04, get_mat("vend_red"), gx, PL + 1.08, gz, segs=10)
    for k in range(9):
        a = k * 2.4
        c.ico(0.05, get_mat(["book_yellow", "book_blue", "flower_pink", "matcha"][k % 4]), gx + math.cos(a) * 0.11, PL + 0.76 + (k % 3) * 0.08, gz + math.sin(a) * 0.11, subdiv=0)
    c.commit()


def build_bulbs():
    """Warm bulb string from the notice board's east post to the stall's north-west post (night accent)."""
    iron = metal("iron")
    p0, p1 = (0.56, PL + 1.98, -1.9), (1.2, PL + 1.98, -1.35)
    w = Batch("FURN_flea_bulb_wire")
    pts = []
    n = 6
    for i in range(n + 1):
        t = i / n
        sag = 0.18 * math.sin(math.pi * t)
        pts.append((p0[0] + (p1[0] - p0[0]) * t, p0[1] + (p1[1] - p0[1]) * t - sag, p0[2] + (p1[2] - p0[2]) * t))
    for a, b in zip(pts, pts[1:]):
        w.cyl_between(a, b, 0.006, iron, segs=4)
    w.commit()
    bulb = get_mat("lamp_shade", name="MAT_flea_bulb", emissive="#ffcf7a", emissive_strength=1.6)
    s = Batch("LAMP_SHADE_flea_bulbs", origin=pts[3])
    for p in pts[1:-1]:
        s.ico(0.03, bulb, p[0], p[1] - 0.05, p[2], subdiv=1)
    s.commit()


def build_venue_flea(export_module, spec):
    clear_scene()
    rng = seeded("venue_flea")
    build_paving(rng)
    build_board()
    build_stall(rng)
    build_rugs(rng)
    build_bulbs()
    bush("flea_se", 1.75, 0.0, 1.85, 0.6, flowers=("flower_yellow", "flower_pink"))
    for name, (x, y, z) in spec["waypoints"].items():
        add_empty(name, x, y, z)
    export_module("venue_flea")
