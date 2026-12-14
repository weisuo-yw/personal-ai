"""
venue_store.glb -- P4 module: 24h convenience store (west side of the front yard since the v4 ring layout), split out of town_base.glb.

Module-local frame (Three.js axes, +Y up, +Z south toward the SE camera, +X east):
  module origin (world) = (-11.0, -0.8, 9.2)   -> local y = 0 is the front-yard floor, local floor top (FL) = 0.08
  footprint 5.4 (x) x 4.0 (z)   -> x -2.7..2.7, z -2.0..2.0, roof <= 2.36 m (SE sightline budget 2.4 m)
  cutaway faces (SE camera): south wall (z = +2.0) and east wall (x = +2.7); north / west walls stay.
  door: east wall, centre z = -0.4 (world z 8.8, faces WP_TOWN_store_front); shopfront window: south wall, x -1.6..1.6.

Node contract (see docs/blender-town-handoff.md section 8):
  HIT_VENUE_convenience_store (venueId = convenience_store)   -- identical world bounds to the v1 hit box in town_base
  WALL_FRONT_convenience_store_s / _e (+ _s_* / _e_* detail meshes that fade with them)
  ROOF_convenience_store (+ ROOF_convenience_store_* detail)
  WP_store_entry / WP_store_counter / WP_store_shelf_1 / WP_store_window, NPC_clerk_01, PROP_store_*, LIGHT_lamp_store_*

Rule of thumb used everywhere: anything attached to the S/E walls is named WALL_FRONT_convenience_store_s_* / _e_* so it fades
with the wall; tall furniture (coolers, wall shelf, back bar) sits against the N / W walls; everything on the S / E side of the
room is <= 1.1 m and stands on its own legs.
"""
import math

import bpy  # noqa: F401  (Blender context)

from town_kit import (
    Batch,
    add_box,
    add_empty,
    add_hitbox,
    add_point_light,
    bush,
    clear_scene,
    flagstones,
    get_mat,
    metal,
    pixel_text,
    seeded,
)

FL = 0.08  # interior floor top (local y)
ORIGIN_WORLD = (-11.0, -0.8, 9.2)
SNACK_COLORS = ["book_red", "book_blue", "book_yellow", "book_green", "book_orange", "book_purple", "book_teal", "strawberry", "matcha", "cream"]


def _snack(b, kind, x, y, z, mat, mat2):
    """One product on a shelf; (x, y, z) = centre of the item footprint on the shelf board."""
    if kind == 0:  # chips bag
        b.taper(0.13, 0.045, 0.1, 0.036, 0.2, mat, x, y, z)
        b.box(0.07, 0.05, 0.004, mat2, x, y + 0.11, z + 0.02)
    elif kind == 1:  # box
        b.box(0.12, 0.15, 0.07, mat, x, y + 0.075, z)
        b.box(0.1, 0.035, 0.004, mat2, x, y + 0.09, z + 0.037)
    elif kind == 2:  # cup noodle
        b.cyl(0.055, 0.04, 0.11, mat, x, y + 0.055, z, segs=6)
        b.cyl(0.056, 0.056, 0.012, mat2, x, y + 0.116, z, segs=6)
    else:  # candy pillow bag
        b.box(0.11, 0.1, 0.04, mat, x, y + 0.05, z)
        b.box(0.04, 0.1, 0.01, mat2, x, y + 0.05, z + 0.022)


def gondola(name, cx, cz, length, depth, rng):
    """Double-sided snack gondola along X (height 1.4 m). Dressed on both long sides."""
    b = Batch(f"FURN_store_{name}")
    white, steel, green = get_mat("store_white"), get_mat("chrome", metallic=0.6), get_mat("store_green")
    dark, tag = get_mat("mat_dark"), get_mat("price_tag")
    # Inset parts: the end panels' outer faces sit at x = +-length/2, so the base and the back panel stop 1 cm / 4 cm short of
    # them (same-plane faces z-fought: grey end panels showed stripes and a hatched base). Base is also 2 cm narrower in depth.
    b.box(length - 0.02, 0.14, depth - 0.02, dark, cx, FL + 0.07, cz)
    b.box(length - 0.08, 1.18, 0.04, white, cx, FL + 0.14 + 0.59, cz)
    for sx in (-1, 1):
        b.box(0.04, 1.3, depth, steel, cx + sx * (length / 2 - 0.02), FL + 0.65, cz)
    b.box(length + 0.04, 0.03, depth + 0.02, green, cx, FL + 1.315, cz)
    n = int((length - 0.12) / 0.19)
    x0 = cx - (n - 1) * 0.19 / 2
    for lvl in (0.22, 0.5, 0.78, 1.06):
        y = FL + lvl
        for s in (-1, 1):
            b.box(length - 0.08, 0.02, depth / 2 - 0.03, steel, cx, y, cz + s * (depth / 4 + 0.005))
            b.box(length - 0.08, 0.035, 0.01, tag, cx, y + 0.02, cz + s * (depth / 2 - 0.02))
            for i in range(n):
                kind = rng.randrange(4)
                m1 = get_mat(rng.choice(SNACK_COLORS))
                m2 = get_mat(rng.choice(SNACK_COLORS))
                _snack(b, kind, x0 + i * 0.19 + rng.uniform(-0.01, 0.01), y + 0.01, cz + s * (depth / 4 + 0.03), m1, m2)
    b.commit()


def build_venue_store(export_module):
    clear_scene()
    white, green, orange, dark = get_mat("store_white"), get_mat("store_green"), get_mat("store_orange"), get_mat("store_dark")
    iron, steel = metal("iron"), get_mat("chrome", metallic=0.6)
    glass = get_mat("glass", name="MAT_glass", alpha=0.28)
    stone_l = get_mat("stone_light")
    tube = get_mat("lamp_shade", name="MAT_store_tube", emissive="#fff1d2", emissive_strength=0.9)
    cool_glow = get_mat("cooler_body", name="MAT_store_cooler_glow", emissive="#e6f5ff", emissive_strength=0.5)
    warm = get_mat("window_warm", name="MAT_store_warm", emissive="#ffc46b", emissive_strength=0.5)
    cooler_body, mat_dark, price = get_mat("cooler_body"), get_mat("mat_dark"), get_mat("price_tag")

    # ------------------------------------------------------------------------------------------------ shell
    add_box("FLOOR_store", 5.37, FL, 3.97, get_mat("store_floor_a"), 0, FL / 2, 0, bevel=0.0)
    add_box("WALL_store_n", 5.4, 2.05, 0.14, white, 0, 1.025, -1.93, bevel=0.0)
    add_box("WALL_store_w", 0.14, 2.05, 4.0, white, -2.63, 1.025, 0, bevel=0.0)

    s = Batch("WALL_FRONT_convenience_store_s")  # south wall, window opening x -1.6..1.6, y 0.375..1.625
    for px in (-2.15, 2.15):
        s.box(1.1, 2.05, 0.14, white, px, 1.025, 1.93)
    s.box(3.2, 0.375, 0.14, white, 0, 0.1875, 1.93)
    s.box(3.2, 0.425, 0.14, white, 0, 1.8375, 1.93)
    s.commit()
    e = Batch("WALL_FRONT_convenience_store_e")  # east wall, door opening z -0.925..0.125, y 0..1.975
    e.box(0.14, 2.05, 0.935, white, 2.63, 1.025, -1.3925)
    e.box(0.14, 2.05, 1.735, white, 2.63, 1.025, 0.9925)
    e.box(0.14, 0.075, 1.05, white, 2.63, 2.0125, -0.4)
    e.commit()

    # fascia: S / E boards fade with the walls, N / W stay as parapet
    f = Batch("WALL_FRONT_convenience_store_s_fascia")
    f.box(5.55, 0.24, 0.075, green, 0, 2.15, 2.0375)
    f.box(5.58, 0.1, 0.085, orange, 0, 2.31, 2.0425)
    f.commit()
    f = Batch("WALL_FRONT_convenience_store_e_fascia")
    f.box(0.075, 0.24, 4.0, green, 2.7375, 2.15, 0)
    f.box(0.085, 0.1, 4.0, orange, 2.7425, 2.31, 0)
    f.commit()
    p = Batch("BLDG_store_parapet")
    p.box(5.55, 0.24, 0.075, green, 0, 2.15, -2.0375)
    p.box(5.58, 0.1, 0.085, orange, 0, 2.31, -2.0425)
    p.box(0.075, 0.24, 4.0, green, -2.7375, 2.15, 0)
    p.box(0.085, 0.1, 4.0, orange, -2.7425, 2.31, 0)
    p.commit()

    add_box("ROOF_convenience_store", 5.4, 0.12, 4.0, get_mat("tar"), 0, 2.11, 0, bevel=0.0)

    # roof furniture (<= 2.36 m): rooftop AC, vents, drain, ceiling light frames (underside)
    rd = Batch("ROOF_convenience_store_detail")
    rd.box(0.9, 0.17, 0.6, white, -1.3, 2.255, -0.8)
    rd.cyl(0.2, 0.2, 0.025, iron, -1.3, 2.35, -0.8, segs=10)
    rd.box(0.2, 0.03, 0.4, steel, -0.5, 2.19, -0.8)
    for vx, vz in ((1.2, -1.3), (1.6, 1.0)):
        rd.cyl(0.04, 0.04, 0.16, white, vx, 2.25, vz, segs=6)
        rd.cyl(0.06, 0.06, 0.02, white, vx, 2.33, vz, segs=6)
    rd.cyl(0.1, 0.1, 0.012, mat_dark, 0.6, 2.176, 1.2, segs=8)
    rd.box(0.04, 0.04, 2.0, steel, 0.2, 2.2, -0.2)
    rd.commit()
    cl = Batch("ROOF_convenience_store_ceiling")
    for z in (-1.1, 0.1, 1.2):
        for x in (-1.3, 1.3):
            cl.box(1.45, 0.025, 0.22, white, x, 2.035, z)
            cl.box(1.3, 0.025, 0.1, tube, x, 2.012, z)
    cl.box(0.3, 0.012, 0.3, steel, 2.3, 2.04, 1.4)
    cl.cyl(0.05, 0.05, 0.03, white, -2.3, 2.035, 1.4, segs=8)
    cl.commit()

    # ------------------------------------------------------------------------------------------------ floor + entry
    fl = Batch("DECO_store_floor")
    a, bm_ = get_mat("store_floor_a"), get_mat("store_floor_b")
    for ix in range(17):
        for iz in range(12):
            fl.floor_quad(-2.4 + ix * 0.3, FL + 0.005, -1.65 + iz * 0.3, 0.3, 0.3, a if (ix + iz) % 2 == 0 else bm_)
    fl.box(0.8, 0.012, 1.0, mat_dark, 2.1, FL + 0.006, -0.4)  # door mat
    fl.box(5.1, 0.1, 0.02, mat_dark, 0, FL + 0.05, -1.85)  # north baseboard
    fl.box(0.14, 0.015, 1.05, steel, 2.63, FL + 0.0075, -0.4)  # threshold plate
    fl.box(0.05, 0.003, 4.0, green, -0.9, FL + 0.0095, 0)  # green wayfinding stripe
    fl.commit()

    # ------------------------------------------------------------------------------------------------ W wall: cold drink coolers (tall, W wall is a back wall)
    c = Batch("PROP_store_cooler", origin=(-2.26, 1.0, 0.0))
    rng = seeded("store_cooler")
    drink_mats = ["cola_red", "juice_orange", "tea_amber", "water_blue", "milk_white", "matcha", "strawberry", "book_teal"]
    zs = [-1.47 + i * 0.735 for i in range(5)]
    c.box(0.03, 1.6, 0.03, cooler_body, -2.26, 0.98, zs[0] - 0.3675)
    for zc in zs:
        c.box(0.02, 1.6, 0.7, cool_glow, -2.545, 0.98, zc)
        c.box(0.6, 0.22, 0.72, cooler_body, -2.26, 0.19, zc)
        c.box(0.02, 0.1, 0.5, iron, -1.955, 0.17, zc)
        c.box(0.6, 0.2, 0.72, cooler_body, -2.26, 1.88, zc)
        c.box(0.02, 0.05, 0.6, tube, -1.955, 1.88, zc)
        c.box(0.58, 1.6, 0.03, cooler_body, -2.26, 0.98, zc + 0.3675)
        for ly in (0.5, 0.86, 1.22, 1.58):
            c.box(0.55, 0.02, 0.68, steel, -2.28, ly, zc)
            for k in range(5):
                zz = zc - 0.28 + k * 0.14
                m = get_mat(rng.choice(drink_mats))
                t = rng.randrange(3)
                if t == 0:
                    c.cyl(0.028, 0.032, 0.2, m, -2.15, ly + 0.11, zz, segs=6)
                    c.cyl(0.015, 0.015, 0.025, steel, -2.15, ly + 0.222, zz, segs=6)
                elif t == 1:
                    c.cyl(0.031, 0.031, 0.12, m, -2.15, ly + 0.07, zz, segs=6)
                else:
                    c.box(0.07, 0.19, 0.06, m, -2.15, ly + 0.105, zz)
        c.box(0.02, 1.42, 0.68, glass, -1.945, 0.99, zc)
        c.box(0.03, 0.04, 0.72, iron, -1.94, 0.28, zc)
        c.box(0.03, 0.04, 0.72, iron, -1.94, 1.7, zc)
        for sz in (-1, 1):
            c.box(0.03, 1.42, 0.03, iron, -1.94, 0.99, zc + sz * 0.345)
        c.cyl(0.012, 0.012, 0.34, steel, -1.915, 1.0, zc + 0.27, segs=6)
        c.box(0.03, 0.03, 0.03, steel, -1.93, 1.15, zc + 0.27)
        c.box(0.03, 0.03, 0.03, steel, -1.93, 0.85, zc + 0.27)
    c.commit(props={"propKey": "store_cooler"})

    # ------------------------------------------------------------------------------------------------ N wall: bread / bento wall shelf (tall, N wall)
    ws = Batch("FURN_store_wall_shelf")
    r2 = seeded("store_wall_shelf")
    ws.box(2.0, 0.34, 0.3, mat_dark, -0.9, FL + 0.17, -1.71)
    for sx in (-1, 1):
        ws.box(0.04, 1.7, 0.3, white, -0.9 + sx * 0.99, FL + 0.85, -1.71)
    ws.box(2.0, 1.7, 0.03, white, -0.9, FL + 0.85, -1.845)
    ws.box(2.04, 0.04, 0.32, green, -0.9, FL + 1.72, -1.71)
    for ly in (0.5, 0.85, 1.2, 1.55):
        y = FL + ly - 0.1
        ws.box(1.94, 0.02, 0.28, steel, -0.9, y, -1.71)
        ws.box(1.94, 0.04, 0.01, price, -0.9, y + 0.02, -1.565)
        for k in range(8):
            xx = -1.8 + k * 0.255
            t = r2.randrange(4)
            if t == 0:  # bento
                ws.box(0.2, 0.05, 0.14, get_mat(r2.choice(SNACK_COLORS)), xx, y + 0.035, -1.68)
                ws.box(0.2, 0.06, 0.14, white, xx, y + 0.095, -1.68)
            elif t == 1:  # onigiri
                ws.taper(0.1, 0.035, 0.03, 0.03, 0.1, white, xx - 0.06, y + 0.01, -1.68)
                ws.taper(0.104, 0.04, 0.0765, 0.04, 0.035, get_mat("nori"), xx - 0.06, y + 0.01, -1.68)
                ws.taper(0.1, 0.035, 0.03, 0.03, 0.1, white, xx + 0.06, y + 0.01, -1.68)
            elif t == 2:  # sandwich
                ws.box(0.17, 0.07, 0.1, get_mat("cream"), xx, y + 0.045, -1.68)
                ws.box(0.15, 0.015, 0.09, get_mat(r2.choice(["leaf_light", "strawberry"])), xx, y + 0.083, -1.68)
            else:  # bread loaf
                ws.box(0.22, 0.09, 0.1, get_mat("wood_light"), xx, y + 0.055, -1.68)
                ws.ico(0.05, get_mat("wood_light"), xx, y + 0.1, -1.68, subdiv=0, scale=(2.0, 0.6, 1.0))
    ws.commit()
    sale = Batch("DECO_store_banner_n")
    sale.box(1.6, 0.16, 0.02, get_mat("cola_red"), -0.9, 1.9, -1.84)
    pixel_text(sale, "SALE", get_mat("milk_white"), -0.9, 1.9, -1.825, px=0.018, depth=0.01, face="+z")
    sale.commit()

    # ------------------------------------------------------------------------------------------------ N wall: back bar, cigarette wall, menu, security mirror
    bb = Batch("FURN_store_backbar")
    r3 = seeded("store_backbar")
    bb.box(2.25, 0.9, 0.22, white, 1.375, FL + 0.45, -1.75)
    bb.box(2.29, 0.03, 0.26, stone_l, 1.375, 0.995, -1.75)
    bb.box(0.85, 0.72, 0.2, mat_dark, 0.7, 1.55, -1.76)
    for ry, row in enumerate((1.3, 1.46, 1.62)):
        bb.box(0.8, 0.012, 0.16, steel, 0.7, row - 0.05, -1.7)
        for k in range(9):
            bb.box(0.07, 0.1, 0.03, get_mat(r3.choice(SNACK_COLORS)), 0.32 + k * 0.083, row + 0.0, -1.665)
    # coffee machine + cup stack
    bb.box(0.42, 0.42, 0.24, steel, 1.65, 1.21, -1.72)
    bb.box(0.34, 0.12, 0.02, mat_dark, 1.65, 1.3, -1.595)
    bb.box(0.06, 0.1, 0.06, iron, 1.58, 1.14, -1.62)
    bb.box(0.06, 0.1, 0.06, iron, 1.72, 1.14, -1.62)
    bb.cyl(0.04, 0.03, 0.07, white, 1.65, 1.065, -1.62, segs=8)
    for k in range(4):
        bb.cyl(0.04, 0.03, 0.09, white, 2.15 + k * 0.0, 1.04 + 0.02 + k * 0.04, -1.72, segs=8)
    bb.cyl(0.05, 0.05, 0.1, get_mat("cola_red"), 2.38, 1.045, -1.72, segs=8)
    bb.commit()
    mb = Batch("DECO_store_menu_n")
    mb.box(1.0, 0.5, 0.04, dark, 1.8, 1.7, -1.84)
    pixel_text(mb, "ODEN", get_mat("milk_white"), 1.8, 1.82, -1.815, px=0.03, depth=0.01, face="+z")
    pixel_text(mb, "BUN", get_mat("juice_orange"), 1.8, 1.58, -1.815, px=0.03, depth=0.01, face="+z")
    mb.cyl_between((2.4, 1.86, -1.84), (2.46, 1.78, -1.74), 0.01, iron, segs=4)
    mb.ico(0.12, steel, 2.46, 1.76, -1.7, subdiv=1, scale=(1.0, 1.0, 0.45))
    mb.commit()

    # ------------------------------------------------------------------------------------------------ cashier counter + oden / bun warmers + register
    ct = Batch("PROP_store_counter", origin=(1.35, 1.0, -0.94))
    # The kick plate and the two colour bands wrap 1 cm past the body's end faces (x = 1.35 +- 0.9): flush ends shared a plane
    # with the white body and z-fought (hatching on the green band / base at the counter corner).
    ct.box(1.8, 0.9, 0.48, white, 1.35, FL + 0.45, -0.94)
    ct.box(1.82, 0.1, 0.5, dark, 1.35, FL + 0.05, -0.94)
    ct.box(1.82, 0.07, 0.01, orange, 1.35, 0.78, -0.69)
    ct.box(1.82, 0.07, 0.01, green, 1.35, 0.68, -0.69)
    ct.box(1.9, 0.04, 0.56, stone_l, 1.35, 1.0, -0.94)
    # register
    ct.box(0.3, 0.1, 0.26, iron, 0.62, 1.07, -1.0)
    ct.box(0.22, 0.17, 0.02, mat_dark, 0.62, 1.21, -1.1, rot=(0.35, 0, 0))
    ct.box(0.2, 0.012, 0.12, get_mat("book_green"), 0.62, 1.123, -0.96)
    ct.box(0.09, 0.04, 0.13, mat_dark, 0.88, 1.04, -0.8)
    ct.box(0.06, 0.012, 0.08, get_mat("book_blue"), 0.88, 1.063, -0.8)
    # oden warmer (x 0.92..1.5)
    ct.box(0.58, 0.14, 0.36, steel, 1.21, 1.09, -0.98)
    for sx in (-1, 1):
        ct.box(0.02, 0.1, 0.36, steel, 1.21 + sx * 0.28, 1.21, -0.98)
    for sz in (-1, 1):
        ct.box(0.58, 0.1, 0.02, steel, 1.21, 1.21, -0.98 + sz * 0.17)
    ct.box(0.54, 0.01, 0.32, get_mat("broth"), 1.21, 1.235, -0.98)
    r4 = seeded("oden")
    for k in range(6):
        sx = 0.99 + k * 0.1
        ct.cyl(0.006, 0.006, 0.17, get_mat("wood_light"), sx, 1.31, -1.0, segs=4)
        for j, (yy, kind) in enumerate([(1.26, 0), (1.31, 1), (1.36, 2)]):
            ik = (k + j) % 4
            if ik == 0:
                ct.cyl(0.032, 0.032, 0.03, get_mat("milk_white"), sx, yy, -1.0, segs=6)
            elif ik == 1:
                ct.ico(0.03, get_mat("cream"), sx, yy, -1.0, subdiv=0, scale=(1.0, 1.15, 1.0))
            elif ik == 2:
                ct.box(0.05, 0.035, 0.03, get_mat("choc"), sx, yy, -1.0)
            else:
                ct.cyl(0.024, 0.024, 0.04, get_mat("tea_amber"), sx, yy, -1.0, segs=6)
    ct.box(0.58, 0.19, 0.008, glass, 1.21, 1.3, -0.79, rot=(-0.45, 0, 0))
    # bun steamer (x 1.6..2.1)
    ct.box(0.5, 0.12, 0.4, steel, 1.85, 1.08, -0.98)
    ct.box(0.48, 0.34, 0.36, glass, 1.85, 1.31, -0.98)
    for sx in (-1, 1):
        for sz in (-1, 1):
            ct.box(0.02, 0.34, 0.02, iron, 1.85 + sx * 0.24, 1.31, -0.98 + sz * 0.18)
    ct.box(0.5, 0.025, 0.4, steel, 1.85, 1.49, -0.98)
    ct.box(0.4, 0.014, 0.012, warm, 1.85, 1.46, -0.8)
    for ty in (1.18, 1.34):
        ct.box(0.44, 0.012, 0.32, steel, 1.85, ty, -0.98)
        for k in range(4):
            for zq in (-0.07, 0.07):
                ct.ico(0.055, get_mat("bun_dough"), 1.7 + k * 0.1, ty + 0.04, -0.98 + zq, subdiv=0, scale=(1.0, 0.8, 1.0))
    ct.box(0.2, 0.07, 0.01, get_mat("cola_red"), 1.85, 1.545, -0.77)
    # candy basket + lucky cat near the register
    ct.box(0.2, 0.09, 0.14, get_mat("wood_mid"), 2.17, 1.065, -0.94)
    for k in range(5):
        ct.ico(0.03, get_mat(SNACK_COLORS[k]), 2.1 + k * 0.03, 1.12, -0.94 + (k % 2) * 0.03, subdiv=0)
    ct.commit(props={"propKey": "store_counter"})

    # staff-side tidy: step stool + bin behind the counter, tobacco tray
    bk = Batch("FURN_store_backroom")
    bk.box(0.3, 0.2, 0.3, get_mat("wood_light"), 0.6, FL + 0.1, -1.44)
    bk.cyl(0.15, 0.12, 0.38, mat_dark, 2.4, FL + 0.19, -1.44, segs=8)
    bk.commit()

    # ------------------------------------------------------------------------------------------------ gondolas A / B (centre of the room)
    gondola("gondola_a", -0.55, -0.5, 1.7, 0.42, seeded("gondola_a"))
    gondola("gondola_b", -0.55, 0.52, 1.7, 0.42, seeded("gondola_b"))

    # ------------------------------------------------------------------------------------------------ window-side high bar + stools (south side: <= 1.1 m, own legs)
    wb = Batch("FURN_store_window_bar")
    oak = get_mat("oak")
    wb.box(2.9, 0.04, 0.36, oak, 0, 1.04, 1.67)
    wb.box(2.9, 0.06, 0.02, steel, 0, 1.0, 1.495)
    for lx in (-1.35, 1.35):
        for lz in (1.55, 1.8):
            wb.cyl(0.025, 0.025, 0.96, steel, lx, FL + 0.48, lz, segs=6)
        wb.box(0.03, 0.04, 0.3, steel, lx, 0.99, 1.67)
    wb.cyl(0.012, 0.012, 2.7, steel, 0, 0.3, 1.53, segs=6, axis="x")
    for i, sx in enumerate((-0.95, -0.3, 0.35)):
        sm = green if i != 1 else orange
        wb.cyl(0.17, 0.17, 0.06, sm, sx, 0.74, 1.12, segs=10)
        wb.cyl(0.19, 0.19, 0.02, iron, sx, 0.705, 1.12, segs=10)
        wb.cyl(0.022, 0.022, 0.64, steel, sx, 0.4, 1.12, segs=6)
        wb.cyl(0.1, 0.1, 0.014, steel, sx, 0.34, 1.12, segs=8)
        wb.cyl(0.14, 0.14, 0.02, iron, sx, FL + 0.01, 1.12, segs=8)
    # bar items
    wb.box(0.22, 0.04, 0.15, white, -0.95, 1.08, 1.64)
    wb.box(0.22, 0.015, 0.15, get_mat("cola_red"), -0.95, 1.105, 1.64)
    wb.box(0.2, 0.004, 0.012, get_mat("wood_light"), -0.95, 1.12, 1.6)
    wb.box(0.2, 0.004, 0.012, get_mat("wood_light"), -0.95, 1.12, 1.57)
    wb.taper(0.09, 0.03, 0.025, 0.03, 0.08, white, -0.34, 1.06, 1.62)
    wb.taper(0.09, 0.03, 0.025, 0.03, 0.08, white, -0.2, 1.06, 1.64)
    wb.taper(0.094, 0.034, 0.0615, 0.034, 0.04, get_mat("nori"), -0.34, 1.06, 1.62)
    wb.cyl(0.035, 0.028, 0.09, white, 0.4, 1.105, 1.62, segs=8)
    wb.cyl_between((0.4, 1.12, 1.62), (0.43, 1.22, 1.6), 0.005, get_mat("cola_red"), segs=4)
    wb.box(0.1, 0.1, 0.06, steel, 1.0, 1.11, 1.76)
    wb.box(0.3, 0.012, 0.2, orange, 0.1, 1.066, 1.7)
    wb.cyl(0.05, 0.04, 0.07, get_mat("leather"), 1.25, 1.095, 1.68, segs=8)
    rp = seeded("bar_plant")
    for k in range(5):
        ang = k * math.tau / 5
        wb.ico(0.05, get_mat("leaf"), 1.25 + math.cos(ang) * 0.04, 1.17 + (k % 2) * 0.03, 1.68 + math.sin(ang) * 0.04, subdiv=0, scale=(1.0, 0.7, 1.0))
    wb.commit()

    # ------------------------------------------------------------------------------------------------ door-side small things (stay low)
    dz = Batch("FURN_store_entry_bits")
    for k in range(3):
        dz.taper(0.34, 0.26, 0.38, 0.3, 0.17, orange, 2.38, FL + k * 0.16, 1.35)
    dz.cyl(0.085, 0.07, 0.5, mat_dark, 2.38, FL + 0.25, 0.72, segs=8)
    for k in range(3):
        dz.cyl_between((2.38, FL + 0.45, 0.72), (2.38 + (k - 1) * 0.04, FL + 0.7, 0.72 + (k - 1) * 0.03), 0.014, get_mat(["book_blue", "book_red", "book_green"][k]), segs=4)
    dz.commit()

    # ------------------------------------------------------------------------------------------------ lighting
    lt = Batch("LAMP_SHADE_store_tube_n", origin=(-0.9, 1.96, -1.8))
    lt.box(1.5, 0.05, 0.09, tube, -0.9, 1.96, -1.8)
    lt.commit()
    lt = Batch("LAMP_SHADE_store_tube_w", origin=(-2.5, 2.0, 0.0))
    lt.box(0.09, 0.04, 2.2, tube, -2.5, 2.0, 0.0)
    lt.commit()
    lh = Batch("FURN_store_tube_housing")
    lh.box(1.56, 0.02, 0.05, white, -0.9, 1.985, -1.84)
    lh.box(0.05, 0.02, 2.3, white, -2.54, 2.025, 0)
    lh.commit()
    add_point_light("LIGHT_lamp_store_main", 0.2, 1.85, 0.2, 7.0, 1.6, 14.0)
    add_point_light("LIGHT_lamp_store_counter", 1.4, 1.7, -0.9, 4.2, 1.6, 8.0)

    build_exterior()

    # ------------------------------------------------------------------------------------------------ contract nodes
    add_hitbox("HIT_VENUE_convenience_store", "convenience_store", 5.8, 2.4, 4.4, 0, 1.2, 0)
    add_empty("NPC_clerk_01", 1.35, FL, -1.41, {"npcId": "clerk_01"})
    for k, (x, z) in {
        "WP_store_entry": (2.2, -0.3),
        "WP_store_counter": (1.35, -0.3),
        "WP_store_shelf_1": (-0.5, 0.01),
        "WP_store_window": (1.05, 1.15),
    }.items():
        add_empty(k, x, FL, z)
    export_module("venue_store")


def build_exterior():
    """Shopfront, awnings, door, lightboxes, vending machine and street furniture. S/E items fade with the cutaway walls."""
    white, green, orange, dark = get_mat("store_white"), get_mat("store_green"), get_mat("store_orange"), get_mat("store_dark")
    iron = metal("iron")
    steel = get_mat("chrome", metallic=0.6)
    sil = get_mat("silhouette")
    stone_l = get_mat("stone_light")

    # ---- south facade (WALL_FRONT_convenience_store_s_*)
    b = Batch("WALL_FRONT_convenience_store_s_facade")
    b.box(5.5, 0.28, 0.06, dark, 0, 0.14, 2.03)
    b.box(3.5, 0.06, 0.16, stone_l, 0, 0.34, 2.08)
    b.box(3.4, 0.07, 0.05, white, 0, 1.67, 2.04)
    for mx in (-1.65, 1.65, -0.53, 0.53):
        b.box(0.06, 1.3, 0.05, white, mx, 1.0, 2.04)
    # shop-window display shelves sit in the opening (ends anchored in the piers), silhouettes in front of the glow pane
    b.box(3.2, 0.035, 0.07, sil, 0, 0.58, 1.965)
    b.box(3.2, 0.035, 0.07, sil, 0, 1.1, 1.965)
    xs = [-1.35 + i * 0.27 for i in range(11)]
    sz = 1.985
    for i, xx in enumerate(xs):
        kind = i % 4
        base = 0.58 + 0.0175
        if kind == 0:
            b.cyl(0.04, 0.05, 0.28, sil, xx, base + 0.14, sz, segs=6)
            b.cyl(0.02, 0.025, 0.07, sil, xx, base + 0.31, sz, segs=6)
        elif kind == 1:
            b.box(0.15, 0.24, 0.06, sil, xx, base + 0.12, sz)
        elif kind == 2:
            b.cyl(0.05, 0.05, 0.14, sil, xx, base + 0.07, sz, segs=6)
            b.cyl(0.05, 0.05, 0.14, sil, xx + 0.12, base + 0.07, sz, segs=6)
        else:
            b.box(0.2, 0.1, 0.08, sil, xx, base + 0.05, sz)
        up = 1.1 + 0.0175
        if i % 3 == 0:
            b.box(0.13, 0.2, 0.05, sil, xx + 0.05, up + 0.1, sz)
        elif i % 3 == 1:
            b.cyl(0.035, 0.04, 0.22, sil, xx + 0.04, up + 0.11, sz, segs=6)
        else:
            b.ico(0.08, sil, xx + 0.04, up + 0.08, sz, subdiv=1, scale=(1.0, 0.9, 0.6))
    b.ico(0.1, sil, 1.25, 0.58 + 0.0175 + 0.14, sz, subdiv=1, scale=(1.0, 1.1, 0.7))
    b.ico(0.045, sil, 1.18, 0.58 + 0.0175 + 0.27, sz, subdiv=0)
    b.ico(0.045, sil, 1.32, 0.58 + 0.0175 + 0.27, sz, subdiv=0)
    # striped rain awning (slopes down toward +Z), brackets, scalloped valance
    for i in range(8):
        mat = green if i % 2 == 0 else white
        ax = -2.0 + i * 0.5 + 0.25
        b.box(0.5, 0.035, 0.72, mat, ax, 1.8, 2.37, rot=(0.34, 0, 0))
        b.box(0.5, 0.1, 0.03, mat, ax, 1.63, 2.75)
    for ax in (-2.0, 2.0):
        b.cyl_between((ax, 1.88, 2.0), (ax, 1.58, 2.72), 0.014, iron, segs=5)
    # lightbox letters (dark) in front of the WINDOW_GLOW_store_sign pane
    pixel_text(b, "24H STORE", dark, 0, 2.15, 2.132, px=0.026, depth=0.012, face="+z")
    # corner downspout + wall lamp
    b.cyl_between((2.64, 2.03, 2.03), (2.64, 0.1, 2.03), 0.028, white, segs=6)
    b.commit()

    # ---- east facade (WALL_FRONT_convenience_store_e_*)
    e = Batch("WALL_FRONT_convenience_store_e_facade")
    e.box(0.06, 0.28, 1.075, dark, 2.73, 0.14, -1.4625)  # plinth stops at the door opening (z -0.925..0.125)
    e.box(0.06, 0.28, 1.875, dark, 2.73, 0.14, 1.0625)
    # door frame (opening z -0.925..0.125), push bar, kick plate, OPEN sticker
    for zz in (-0.89, 0.09):
        e.box(0.07, 1.975, 0.07, dark, 2.735, 0.9875, zz)
    e.box(0.07, 0.07, 1.05, dark, 2.735, 1.94, -0.4)
    # door awning (5 stripes, clear of the vending machine)
    for i in range(5):
        mat = green if i % 2 == 0 else white
        az = -0.96 + i * 0.28
        e.box(0.62, 0.035, 0.28, mat, 3.0, 1.94, az, rot=(0, 0, -0.34))
    for zz in (-1.08, 0.28):
        e.cyl_between((2.74, 2.02, zz), (3.28, 1.84, zz), 0.012, iron, segs=4)
    # "24H" lightbox on the E fascia + promo posters + security camera
    e.box(0.03, 0.18, 0.5, white, 2.795, 2.15, 1.35)
    pixel_text(e, "24H", green, 2.812, 2.15, 1.35, px=0.024, depth=0.01, face="+x")
    for pz, pc in ((0.55, "book_orange"), (1.0, "book_blue"), (1.45, "book_yellow")):
        e.box(0.02, 0.62, 0.34, get_mat(pc), 2.71, 1.0, pz)
        e.box(0.022, 0.52, 0.28, get_mat("milk_white"), 2.712, 1.0, pz)
        e.box(0.024, 0.16, 0.2, get_mat(pc), 2.714, 1.14, pz)
    e.box(0.14, 0.07, 0.07, iron, 2.77, 1.78, 0.5)
    e.cyl_between((2.72, 1.88, 0.5), (2.8, 1.8, 0.5), 0.008, iron, segs=4)
    # low street furniture on the east side (fades with the wall so it never blocks the interior)
    e.cyl(0.17, 0.15, 0.55, dark, 3.07, 0.275, 1.05, segs=8)
    e.cyl(0.18, 0.18, 0.04, iron, 3.07, 0.57, 1.05, segs=8)
    e.cyl(0.17, 0.15, 0.55, get_mat("book_blue"), 3.07, 0.275, 1.5, segs=8)
    e.cyl(0.18, 0.18, 0.04, iron, 3.07, 0.57, 1.5, segs=8)
    e.box(0.5, 0.3, 0.4, get_mat("wood_light"), 3.05, 0.15, 1.85)
    e.box(0.46, 0.25, 0.38, get_mat("wood_mid"), 3.03, 0.425, 1.88)
    e.commit()

    # door leaf hardware (separate node: the sliding leaf is treated as open by the walkability check)
    dl = Batch("WALL_FRONT_convenience_store_e_door")
    dl.box(0.03, 0.25, 0.86, steel, 2.665, 0.2, -0.4)
    dl.cyl(0.015, 0.015, 0.5, get_mat("brass", metallic=0.6), 2.765, 1.0, -0.12, segs=6)
    dl.box(0.04, 0.1, 0.04, iron, 2.75, 1.25, -0.12)
    dl.box(0.04, 0.1, 0.04, iron, 2.75, 0.75, -0.12)
    pixel_text(dl, "OPEN", get_mat("cola_red"), 2.772, 1.62, -0.4, px=0.02, depth=0.01, face="+x")
    dl.commit()

    # ---- emissive panes (WINDOW_GLOW_*: night glow + halo; frontend fades them with the cutaway walls)
    glow = get_mat("window_warm", name="MAT_win_store", emissive="#ffd98a", emissive_strength=0.45)
    g = Batch("WINDOW_GLOW_store_front", origin=(0, 1.0, 1.92))
    g.box(3.2, 1.25, 0.04, glow, 0, 1.0, 1.92)
    g.commit()
    sg = get_mat("window_warm", name="MAT_win_store_sign", emissive="#fff0c2", emissive_strength=0.9)
    g = Batch("WINDOW_GLOW_store_sign", origin=(0, 2.15, 2.1))
    g.box(3.7, 0.2, 0.05, sg, 0, 2.15, 2.1)
    g.commit()
    dg = get_mat("window_warm", name="MAT_win_store_door", emissive="#ffd98a", emissive_strength=0.4)
    g = Batch("WINDOW_GLOW_store_door", origin=(2.63, 1.0, -0.4))
    g.box(0.04, 1.75, 0.88, dg, 2.63, 1.0, -0.4)
    g.commit()

    # ---- outdoor vending machine (stays visible on L1; PROP_store_vending marks the interaction point)
    v = Batch("PROP_store_vending", origin=(3.05, 0.9, -1.55))
    vb, vr = get_mat("vend_blue"), get_mat("vend_red")
    vx, vz = 3.05, -1.55
    v.box(0.6, 1.78, 0.85, vb, vx, 0.89, vz)  # body
    v.box(0.02, 0.2, 0.8, get_mat("milk_white"), vx + 0.31, 1.7, vz)  # header panel
    pixel_text(v, "DRINK", vr, vx + 0.322, 1.7, vz, px=0.026, depth=0.01, face="+x")
    v.box(0.02, 1.0, 0.56, get_mat("mat_dark"), vx + 0.305, 1.16, vz + 0.12)  # product window frame
    vglow = get_mat("cooler_body", name="MAT_store_vend_glow", emissive="#eaf6ff", emissive_strength=0.5)
    v.box(0.015, 0.94, 0.5, vglow, vx + 0.317, 1.16, vz + 0.12)
    rv = seeded("vend")
    dm = ["cola_red", "juice_orange", "tea_amber", "water_blue", "milk_white", "matcha", "strawberry", "book_teal"]
    for r in range(4):
        v.box(0.03, 0.012, 0.5, steel, vx + 0.33, 0.8 + r * 0.24, vz + 0.12)
        for c in range(4):
            m = get_mat(rv.choice(dm))
            if (r + c) % 2:
                v.cyl(0.026, 0.03, 0.17, m, vx + 0.34, 0.8 + r * 0.24 + 0.095, vz - 0.07 + c * 0.13, segs=6)
            else:
                v.cyl(0.029, 0.029, 0.11, m, vx + 0.34, 0.8 + r * 0.24 + 0.065, vz - 0.07 + c * 0.13, segs=6)
        v.box(0.012, 0.025, 0.5, get_mat("price_tag"), vx + 0.337, 0.8 + r * 0.24 - 0.02, vz + 0.12)
    # control column: price LEDs, buttons, coin slot, bill reader, IC reader
    v.box(0.02, 1.0, 0.18, get_mat("mat_dark"), vx + 0.305, 1.16, vz - 0.3)
    for r in range(4):
        v.box(0.012, 0.04, 0.12, get_mat("cola_red", name="MAT_store_vend_led", emissive="#ff5a4a", emissive_strength=0.8), vx + 0.322, 1.52 - r * 0.1, vz - 0.3)
        v.box(0.014, 0.04, 0.04, get_mat("milk_white"), vx + 0.322, 1.47 - r * 0.1, vz - 0.3)
    v.box(0.02, 0.03, 0.12, get_mat("cooler_body"), vx + 0.31, 0.78, vz - 0.3)
    v.box(0.016, 0.06, 0.16, get_mat("book_green", name="MAT_store_vend_bill", emissive="#6bd88a", emissive_strength=0.6), vx + 0.315, 0.68, vz - 0.3)
    v.box(0.016, 0.06, 0.1, get_mat("book_blue", name="MAT_store_vend_ic", emissive="#6fb2ff", emissive_strength=0.6), vx + 0.315, 0.58, vz - 0.3)
    # pick-up flap + plinth
    v.box(0.03, 0.24, 0.6, get_mat("mat_dark"), vx + 0.3, 0.3, vz + 0.1)
    v.box(0.02, 0.2, 0.52, iron, vx + 0.31, 0.3, vz + 0.1)
    v.box(0.62, 0.08, 0.87, iron, vx, 0.04, vz)
    v.commit(props={"propKey": "store_vending"})

    # ---- paving apron (south) + planted corners, all stay
    apron = Batch("GROUT_store_apron")
    apron.box(5.75, 0.05, 0.8, get_mat("grout"), -0.125, 0.0, 2.45)
    apron.commit()
    ra = seeded("store_apron")
    sl = Batch("ROAD_cobble_store_apron")
    flagstones(sl, -3.0, 2.75, 2.05, 2.85, 0.0, 0.04, [get_mat("cobble", name="MAT_cobble"), get_mat("cobble_b", name="MAT_cobble_b"), get_mat("cobble_c", name="MAT_cobble_c")], ra)
    sl.commit()
    bush("store_w", -3.35, 0.0, 0.6, 1.0, flowers=("flower_white", "flower_pink"))
    bush("store_sw", -3.3, 0.0, 2.7, 0.9)

    # ---- AC condenser on the ground at the SW corner (roof stays below 2.4 m)
    ac = Batch("BLDG_store_ac")
    ac.box(0.62, 0.5, 0.34, white, -2.4, 0.29, 2.2)
    ac.cyl(0.19, 0.19, 0.03, iron, -2.4, 0.29, 2.385, segs=10, axis="z")
    for k in range(4):
        ac.box(0.5, 0.012, 0.012, iron, -2.4, 0.1 + k * 0.045, 2.386)
    ac.commit()
