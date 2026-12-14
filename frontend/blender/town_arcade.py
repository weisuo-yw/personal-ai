"""
venue_arcade.glb -- default building of reserved slot n1 (back ring, west): board-game cafe + arcade.

Module-local frame (Three.js axes, +Y up, +Z south toward the SE camera, +X east):
  module origin (world) = slot n1 origin (-9.5, 0.0, -14.2)   -> local y = 0 is the plateau, paving top PL = 0.04
  footprint 7.0 (x) x 7.0 (z)   -> x -3.5..3.5, z -3.5..3.5 (0.5 m inside the 8 x 8 slot)
  building x -3.1..3.1, z -3.3..0.2; front plaza z 0.2..3.5 faces the back lane (door south, slot facing S)
  height <= 2.9 m (flat roof 2.6, parapet 2.74, the giant rooftop die 2.86); closed shell, no interior (lit panes).

The n1 slot is also where the cozy_shop template stands: while an approved cozy_shop venue exists the frontend hides
this module (resolveSlotOccupancy in town-spec.ts).

Outside: two claw machines west of the door, a board-game table with four stools east of it, a planter and a bush on
the plaza edge. Facade: purple fascia with the ARCADE sign, pink/cyan neon tubes, pixel-art invader on the east wall,
PLAY lettering on the shop window.
Nodes: no HIT_VENUE_*, no ROOF_* (that prefix fades + stops casting shadows). WP_arcade_* come from town_layout.json.
Night light: WINDOW_GLOW_arcade_front / _door / _east, LAMP_SHADE_arcade_neon, LAMP_SHADE_arcade_sign,
LAMP_SHADE_arcade_claw, LIGHT_lamp_arcade_front.
"""
import math

import bpy  # noqa: F401  (Blender context)

from town_kit import (
    Batch,
    add_empty,
    add_point_light,
    bush,
    clear_scene,
    flagstones,
    get_mat,
    metal,
    pixel_text,
    planter,
    seeded,
)

PL = 0.04
BX0, BX1, BZ0, BZ1 = -3.1, 3.1, -3.3, 0.2  # building shell (outer faces)
WALL_T = 0.14
WALL_H = 2.5
ROOF_TOP = 2.6  # slab 2.5..2.6
EDGE = 0.06  # roof slab overhang
WIN_L = (-2.75, -0.95, 0.55, 1.9)  # south windows x0, x1, y0, y1
WIN_R = (0.95, 2.75, 0.55, 1.9)
DOOR = (-0.6, 0.6, 2.02)  # south double door x0, x1, top
WIN_EAST = (-2.4, -0.9, 0.9, 1.85)  # east window z0, z1, y0, y1

INVADER = [
    "00100000100",
    "00010001000",
    "00111111100",
    "01101110110",
    "11111111111",
    "10111111101",
    "10100000101",
    "00011011000",
]


def iron():
    return metal("iron")


def pixel_art(b, rows, mat, x, y, z, px, face="+z"):
    """Bitmap decal (centre x, y, z); one quad per lit pixel, like pixel_text."""
    h, w = len(rows), len(rows[0])
    for r, line in enumerate(rows):
        for c, bit in enumerate(line):
            if bit != "1":
                continue
            u = (c - (w - 1) / 2) * px
            vy = y + ((h - 1) / 2 - r) * px
            e = px * 0.48
            if face == "+z":
                b.quad((x + u - e, vy - e, z), (x + u + e, vy - e, z), (x + u + e, vy + e, z), (x + u - e, vy + e, z), mat)
            else:  # +x: reads from south (+Z) to north (-Z)
                b.quad((x, vy - e, z - u + e), (x, vy - e, z - u - e), (x, vy + e, z - u - e), (x, vy + e, z - u + e), mat)


def wall_with_openings(b, axis, fixed, a0, a1, openings, mat):
    """Wall slab along `axis` ('x' or 'z') centred on `fixed`, spanning a0..a1, height 0..WALL_H, with rectangular holes."""
    cuts = sorted(openings)
    edges = [a0] + [v for o in cuts for v in (o[0], o[1])] + [a1]
    for i in range(0, len(edges), 2):
        s0, s1 = edges[i], edges[i + 1]
        if s1 - s0 > 1e-3:
            _wall_piece(b, axis, fixed, s0, s1, 0.0, WALL_H, mat)
    for o0, o1, y0, y1 in cuts:
        if y0 > 1e-3:
            _wall_piece(b, axis, fixed, o0, o1, 0.0, y0, mat)
        if WALL_H - y1 > 1e-3:
            _wall_piece(b, axis, fixed, o0, o1, y1, WALL_H, mat)


def _wall_piece(b, axis, fixed, s0, s1, y0, y1, mat):
    if axis == "x":
        b.box(s1 - s0, y1 - y0, WALL_T, mat, (s0 + s1) / 2, (y0 + y1) / 2, fixed)
    else:
        b.box(WALL_T, y1 - y0, s1 - s0, mat, fixed, (y0 + y1) / 2, (s0 + s1) / 2)


def build_shell():
    plaster, tile = get_mat("wall_cream"), get_mat("teal_tile")
    pl = Batch("BLDG_arcade_plinth")
    pl.box(BX1 - BX0 + 0.04, PL, BZ1 - BZ0 + 0.04, get_mat("stone_light"), 0, PL / 2, (BZ0 + BZ1) / 2)
    pl.commit()

    b = Batch("BLDG_arcade_walls")
    wall_with_openings(b, "x", BZ1 - WALL_T / 2, BX0, BX1, [WIN_L, (DOOR[0], DOOR[1], 0.0, DOOR[2]), WIN_R], plaster)
    wall_with_openings(b, "z", BX1 - WALL_T / 2, BZ0 + WALL_T, BZ1 - WALL_T, [WIN_EAST], plaster)
    b.box(BX1 - BX0, WALL_H, WALL_T, plaster, 0, WALL_H / 2, BZ0 + WALL_T / 2)  # north
    b.box(WALL_T, WALL_H, BZ1 - BZ0 - 2 * WALL_T, plaster, BX0 + WALL_T / 2, WALL_H / 2, (BZ0 + BZ1) / 2)  # west
    b.commit()

    # teal tiled base band on the camera faces (S / E), 3 cm proud; the east band stops 5 mm short of the south one
    t = Batch("BLDG_arcade_trim")
    for x0, x1 in ((BX0, WIN_L[0]), (WIN_L[1], DOOR[0]), (DOOR[1], WIN_R[0]), (WIN_R[1], BX1 + 0.03)):
        t.box(x1 - x0, 0.45, 0.03, tile, (x0 + x1) / 2, 0.225, BZ1 + 0.015)
    for x0, x1, y0, _ in (WIN_L, WIN_R):
        t.box(x1 - x0, y0, 0.03, tile, (x0 + x1) / 2, y0 / 2, BZ1 + 0.015)  # under the windows, up to the sill
    t.box(0.03, 0.45, BZ1 - BZ0 - 0.005, tile, BX1 + 0.015, 0.225, (BZ0 + BZ1 - 0.005) / 2)
    # window + door frames (dark metal), sills 4 mm above the opening bottom
    frame = metal("metal_dark")
    for x0, x1, y0, y1 in (WIN_L, WIN_R):
        t.box(x1 - x0 + 0.12, 0.06, 0.1, frame, (x0 + x1) / 2, y0 - 0.026, BZ1 + 0.05)
        t.box(x1 - x0 + 0.08, 0.06, 0.05, frame, (x0 + x1) / 2, y1 + 0.03, BZ1 - 0.02)
        for mx in (x0, (x0 + x1) / 2, x1):
            t.box(0.05, y1 - y0, 0.05, frame, mx, (y0 + y1) / 2, BZ1 - 0.03)
    dx0, dx1, dtop = DOOR
    for mx in (dx0, 0.0, dx1):
        t.box(0.06, dtop - PL, 0.06, frame, mx, PL + (dtop - PL) / 2, BZ1 - 0.04)
    t.box(dx1 - dx0 + 0.06, 0.06, 0.06, frame, 0.0, dtop + 0.03, BZ1 - 0.04)
    for hx in (-0.12, 0.12):  # push bars
        t.box(0.03, 0.5, 0.03, get_mat("chrome", metallic=0.6), hx, 1.05, BZ1 - 0.0)
    t.box(dx1 - dx0 + 0.3, 0.08, 0.4, get_mat("stone"), 0.0, PL + 0.04, BZ1 + 0.2)  # door step
    z0, z1, y0, y1 = WIN_EAST
    t.box(0.1, 0.06, z1 - z0 + 0.12, frame, BX1 + 0.05, y0 - 0.026, (z0 + z1) / 2)
    t.box(0.05, 0.06, z1 - z0 + 0.08, frame, BX1 - 0.02, y1 + 0.03, (z0 + z1) / 2)
    for mz in (z0, (z0 + z1) / 2, z1):
        t.box(0.05, y1 - y0, 0.05, frame, BX1 - 0.03, (y0 + y1) / 2, mz)
    t.commit()

    # flat roof: slab, parapet (side parapets fit between the front / back ones), tar top, AC unit, giant die
    r = Batch("BLDG_arcade_roof")
    rx0, rx1, rz0, rz1 = BX0 - EDGE, BX1 + EDGE, BZ0 - EDGE, BZ1 + EDGE
    r.box(rx1 - rx0, ROOF_TOP - WALL_H, rz1 - rz0, get_mat("stone_light"), 0, (WALL_H + ROOF_TOP) / 2, (rz0 + rz1) / 2)
    r.box(rx1 - rx0 - 0.2, 0.01, rz1 - rz0 - 0.2, get_mat("tar"), 0, ROOF_TOP + 0.005, (rz0 + rz1) / 2)
    ph = 0.14
    purple = get_mat("book_purple")
    for zc in (rz1 - 0.05, rz0 + 0.05):
        r.box(rx1 - rx0, ph, 0.1, purple, 0, ROOF_TOP + ph / 2, zc)
    for xc in (rx0 + 0.05, rx1 - 0.05):
        r.box(0.1, ph - 0.005, rz1 - rz0 - 0.2, purple, xc, ROOF_TOP + (ph - 0.005) / 2, (rz0 + rz1) / 2)
    r.box(0.8, 0.24, 0.55, get_mat("cooler_body"), -2.0, ROOF_TOP + 0.12, -2.4)  # AC unit, top 2.84
    r.cyl(0.17, 0.17, 0.02, iron(), -2.0, ROOF_TOP + 0.25, -2.4, segs=10)
    r.cyl(0.05, 0.05, 0.24, iron(), 1.4, ROOF_TOP + 0.12, -2.6, segs=6)
    r.commit()

    die = Batch("DECO_arcade_die")
    dxc, dzc, ds = 2.55, -0.35, 0.26
    die.box(ds, ds, ds, get_mat("milk_white"), dxc, ROOF_TOP + 0.012 + ds / 2, dzc, bevel=0.03)
    dot = get_mat("vend_red")
    top_y = ROOF_TOP + 0.012 + ds
    for ox, oz in ((-0.07, -0.07), (0.07, 0.07), (0.0, 0.0), (-0.07, 0.07), (0.07, -0.07)):  # five on top
        die.box(0.04, 0.008, 0.04, dot, dxc + ox, top_y + 0.002, dzc + oz)
    die.box(0.05, 0.05, 0.008, dot, dxc, ROOF_TOP + 0.012 + ds / 2, dzc + ds / 2 + 0.002)  # one facing south
    for k in (-1, 0, 1):  # three facing east, on the diagonal
        die.box(0.008, 0.04, 0.04, dot, dxc + ds / 2 + 0.002, ROOF_TOP + 0.012 + ds / 2 + k * 0.07, dzc - k * 0.07)
    die.commit()


def build_facade():
    """Fascia sign, neon tubes, glowing panes, window lettering and the east-wall invader mural."""
    purple = get_mat("book_purple")
    f = Batch("FURN_arcade_fascia")
    f.box(2.2, 0.36, 0.06, purple, 0.0, 2.27, BZ1 + 0.03)
    f.commit()
    sign = get_mat("awning_cream", name="MAT_arcade_sign", emissive="#fff1c8", emissive_strength=1.2)
    s = Batch("LAMP_SHADE_arcade_sign", origin=(0.0, 2.27, BZ1 + 0.065))
    pixel_text(s, "ARCADE", sign, 0.0, 2.27, BZ1 + 0.065, px=0.042, face="+z")
    s.commit()

    pink = get_mat("flower_pink", name="MAT_arcade_neon_pink", emissive="#ff5fa8", emissive_strength=1.8)
    cyan = get_mat("water_blue", name="MAT_arcade_neon_cyan", emissive="#4fe3ff", emissive_strength=1.8)
    n = Batch("LAMP_SHADE_arcade_neon", origin=(0.0, 2.27, BZ1 + 0.09))
    n.cyl_between((BX0 + 0.1, 2.47, BZ1 + 0.09), (BX1 - 0.1, 2.47, BZ1 + 0.09), 0.016, pink, segs=6)
    n.cyl_between((-1.05, 2.07, BZ1 + 0.09), (1.05, 2.07, BZ1 + 0.09), 0.016, cyan, segs=6)
    n.cyl_between((BX1 + 0.09, 2.47, BZ1 - 0.1), (BX1 + 0.09, 2.47, BZ0 + 0.1), 0.016, pink, segs=6)  # east roofline
    n.commit()

    warm = get_mat("window_warm", name="MAT_win_arcade", emissive="#ffd0e0", emissive_strength=0.5)
    for key, (x0, x1, y0, y1) in (("front_l", WIN_L), ("front_r", WIN_R)):
        g = Batch(f"WINDOW_GLOW_arcade_{key}", origin=((x0 + x1) / 2, (y0 + y1) / 2, BZ1 - 0.09))
        g.box(x1 - x0, y1 - y0, 0.03, warm, (x0 + x1) / 2, (y0 + y1) / 2, BZ1 - 0.09)
        g.commit()
    dx0, dx1, dtop = DOOR
    g = Batch("WINDOW_GLOW_arcade_door", origin=(0.0, (PL + dtop) / 2, BZ1 - 0.1))
    g.box(dx1 - dx0, dtop - PL, 0.03, warm, 0.0, (PL + dtop) / 2, BZ1 - 0.1)
    g.commit()
    z0, z1, y0, y1 = WIN_EAST
    g = Batch("WINDOW_GLOW_arcade_east", origin=(BX1 - 0.09, (y0 + y1) / 2, (z0 + z1) / 2))
    g.box(0.03, y1 - y0, z1 - z0, warm, BX1 - 0.09, (y0 + y1) / 2, (z0 + z1) / 2)
    g.commit()

    d = Batch("DECO_arcade_decals")
    # an invader on the east pane of the right window (1 cm in front of the lit pane; the mullion sits at the middle)
    pixel_art(d, INVADER, get_mat("vend_red"), (WIN_R[0] + WIN_R[1]) / 2 + 0.45, 1.22, BZ1 - 0.07, px=0.055, face="+z")
    # mural on the east wall, south of the window
    pixel_art(d, INVADER, get_mat("book_purple"), BX1 + 0.005, 1.35, -0.3, px=0.07, face="+x")
    d.commit()
    add_point_light("LIGHT_lamp_arcade_front", 0.0, 1.7, 1.2, 6.0, 1.6, 10.0)


def claw_machine(b, glass_b, prizes_b, mx, mz, body, rng):
    """UFO catcher facing +Z: cabinet, control deck, glass case with plush prizes, claw; header light goes elsewhere."""
    dark = metal("metal_dark")
    b.box(0.72, 0.85, 0.72, body, mx, PL + 0.425, mz)
    b.box(0.22, 0.24, 0.01, get_mat("mat_dark"), mx + 0.18, PL + 0.36, mz + 0.365)  # prize chute
    b.box(0.64, 0.07, 0.18, body, mx, PL + 0.82, mz + 0.43)  # control deck
    b.cyl(0.012, 0.012, 0.1, dark, mx - 0.12, PL + 0.905, mz + 0.43, segs=5)
    b.ico(0.03, get_mat("vend_red"), mx - 0.12, PL + 0.965, mz + 0.43, subdiv=1)
    b.cyl(0.03, 0.03, 0.02, get_mat("price_tag"), mx + 0.1, PL + 0.865, mz + 0.43, segs=8)
    for cx in (-0.33, 0.33):
        for cz in (-0.33, 0.33):
            b.box(0.04, 0.8, 0.04, dark, mx + cx, PL + 0.85 + 0.4, mz + cz)
    glass_b.box(0.62, 0.78, 0.62, get_mat("glass", name="MAT_arcade_glass", alpha=0.25), mx, PL + 0.85 + 0.39, mz)
    for _ in range(9):
        prizes_b.ico(rng.uniform(0.06, 0.085), get_mat(rng.choice(["flower_pink", "book_yellow", "water_blue", "matcha", "cream"])),
                     mx + rng.uniform(-0.2, 0.2), PL + 0.93 + rng.uniform(0.0, 0.05), mz + rng.uniform(-0.2, 0.2), subdiv=1)
    b.cyl(0.008, 0.008, 0.35, dark, mx + 0.05, PL + 1.47, mz - 0.05, segs=4)
    b.cyl(0.04, 0.03, 0.05, get_mat("chrome", metallic=0.6), mx + 0.05, PL + 1.275, mz - 0.05, segs=6)
    for k in range(3):
        a = k * math.tau / 3
        b.cyl_between((mx + 0.05, PL + 1.25, mz - 0.05), (mx + 0.05 + 0.06 * math.cos(a), PL + 1.17, mz - 0.05 + 0.06 * math.sin(a)), 0.006, dark, segs=3)


def build_plaza(rng):
    g = Batch("GROUT_arcade_plaza")
    g.box(6.96, 0.04, 3.26, get_mat("grout"), 0, 0.005, (BZ1 + 3.5) / 2)
    g.commit()
    s = Batch("ROAD_cobble_arcade_plaza")
    flagstones(s, -3.5, 3.5, BZ1, 3.5, 0.0, 0.04,
               [get_mat("cobble", name="MAT_cobble"), get_mat("cobble_b", name="MAT_cobble_b"), get_mat("cobble_c", name="MAT_cobble_c")],
               rng, row=(0.6, 0.85), width=(0.75, 1.2))
    s.commit()

    # two claw machines west of the door
    b = Batch("FURN_arcade_claw")
    gl = Batch("FURN_arcade_claw_glass")
    pr = Batch("FURN_arcade_claw_prizes")
    claw_machine(b, gl, pr, -2.45, 0.9, get_mat("vend_red"), rng)
    claw_machine(b, gl, pr, -1.55, 0.9, get_mat("vend_blue"), rng)
    b.commit()
    pr.commit()
    gl.commit()
    head = get_mat("lamp_shade", name="MAT_arcade_claw_head", emissive="#ffe6a8", emissive_strength=1.1)
    h = Batch("LAMP_SHADE_arcade_claw", origin=(-2.0, PL + 1.76, 0.9))
    for mx in (-2.45, -1.55):
        h.box(0.74, 0.2, 0.74, head, mx, PL + 1.75, 0.9)
    h.commit()
    lt = Batch("DECO_arcade_claw_label")  # PLAY on the front of each header, 4 mm proud
    for mx in (-2.45, -1.55):
        pixel_text(lt, "PLAY", get_mat("vend_red" if mx < -2 else "book_purple"), mx, PL + 1.75, 0.9 + 0.374, px=0.022, face="+z")
    lt.commit()

    # board-game table + four stools east of the door: checkerboard top, pieces, dice
    wood, wood_d = get_mat("wood_light"), get_mat("wood_dark")
    t = Batch("FURN_arcade_boardgame")
    tx, tz = 1.9, 1.9
    t.box(0.9, 0.04, 0.9, wood, tx, PL + 0.72, tz)
    t.cyl(0.05, 0.05, 0.68, wood_d, tx, PL + 0.36, tz, segs=6)
    t.box(0.5, 0.03, 0.5, wood_d, tx, PL + 0.015, tz)
    cell = 0.08
    for i in range(8):
        for j in range(8):
            if (i + j) % 2:
                continue
            cx, cz = tx + (i - 3.5) * cell, tz + (j - 3.5) * cell
            t.box(cell, 0.006, cell, get_mat("ink"), cx, PL + 0.748, cz)  # 5 mm above the board
    t.box(0.66, 0.006, 0.66, get_mat("cream"), tx, PL + 0.743, tz)  # board top 6 mm above the table
    for k, (i, j) in enumerate(rng.sample([(i, j) for i in range(8) for j in range(8)], 6)):  # one piece per cell
        t.cyl(0.03, 0.03, 0.02, get_mat("vend_red" if k % 2 else "milk_white"), tx + (i - 3.5) * cell, PL + 0.761, tz + (j - 3.5) * cell, segs=8)
    for k, (ox, oz) in enumerate(((0.36, -0.32), (0.3, -0.38))):
        t.box(0.05, 0.05, 0.05, get_mat("milk_white"), tx + ox, PL + 0.765, tz + oz, rot=(0, 0.3 * k + 0.2, 0))
    for ox, oz in ((-0.62, 0.0), (0.62, 0.0), (0.0, -0.62), (0.0, 0.62)):
        t.cyl(0.17, 0.17, 0.05, get_mat("book_orange"), tx + ox, PL + 0.45, tz + oz, segs=8)
        t.cyl(0.03, 0.03, 0.42, wood_d, tx + ox, PL + 0.21, tz + oz, segs=5)
    t.commit()

    planter("arcade_sw", -2.4, 0.0, 3.1, 1.6, flowers=("flower_pink", "flower_purple", "flower_white"))
    bush("arcade_se", 3.05, 0.0, 3.05, 0.7, flowers=("flower_yellow", "flower_white"))


def build_venue_arcade(export_module, spec):
    clear_scene()
    rng = seeded("venue_arcade")
    build_shell()
    build_facade()
    build_plaza(rng)
    for name, (x, y, z) in spec["waypoints"].items():
        add_empty(name, x, y, z)
    export_module("venue_arcade")
