"""
venue_workshop.glb -- default building of reserved slot n2 (back yard, behind the apartment): craft workshop + photo darkroom.

Module-local frame (Three.js axes, +Y up, +Z south toward the SE camera, +X east):
  module origin (world) = slot n2 origin (0.0, 0.0, -14.2)   -> local y = 0 is the plateau, paving top PL = 0.04
  footprint 6.6 (x) x 6.6 (z)   -> x -3.3..3.3, z -3.3..3.3 (0.3 m inside the 7.2 x 7.2 slot)
  building x -2.8..2.8, z -3.0..0.8; front yard z 0.8..3.3 faces the back lane (door south, slot facing S)
  height <= 2.9 m (gable ridge cap top 2.9); closed shell, no interior (the windows are lit panes).

The n2 slot is also where the quiet_corner template stands: while an approved quiet_corner venue exists the frontend hides
this module (resolveSlotOccupancy in town-spec.ts), so nothing here may be needed by another module.

Outside: a workbench under a small awning west of the door, a polaroid drying line in the SE corner, a lumber rack on the
west wall, potted plants by the door. The east wall (seen by the camera) carries the darkroom window: a constant red
safelight pane (DECO_*, not WINDOW_GLOW_*: those get a warm night halo).
Nodes: no HIT_VENUE_*, no ROOF_* (that prefix fades + stops casting shadows). WP_workshop_* come from town_layout.json.
Night light: WINDOW_GLOW_workshop_front / _east, LAMP_SHADE_workshop_door + LIGHT_lamp_workshop_door.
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
    seeded,
)

PL = 0.04
BX0, BX1, BZ0, BZ1 = -2.8, 2.8, -3.0, 0.8  # building shell (outer faces); eaves stay inside the 6.6 m footprint
WALL_T = 0.14
WALL_H = 2.2
RIDGE_Z = (BZ0 + BZ1) / 2
RIDGE_Y = 2.82
EAVE = 0.28  # roof overhang beyond the walls
WIN_FRONT = (-2.2, -0.3, 1.05, 1.95)  # south window x0, x1, y0, y1
DOOR = (0.15, 1.05, 2.04)  # south door x0, x1, top
WIN_EAST = (-0.9, 0.1, 1.05, 1.85)  # east window z0, z1, y0, y1
WIN_DARK = (-2.5, -1.9, 1.2, 1.75)  # east darkroom window z0, z1, y0, y1


def wall_with_openings(b, axis, fixed, a0, a1, openings, mat):
    """Wall slab along `axis` ('x' or 'z') at `fixed` (centre of the slab), spanning a0..a1, height 0..WALL_H.
    openings = [(o0, o1, y0, y1)]: rectangular holes. Emits the pieces between the holes."""
    cuts = sorted(openings)
    edges = [a0] + [v for o in cuts for v in (o[0], o[1])] + [a1]
    for i in range(0, len(edges), 2):  # full-height piers between openings
        s0, s1 = edges[i], edges[i + 1]
        if s1 - s0 > 1e-3:
            _wall_piece(b, axis, fixed, s0, s1, 0.0, WALL_H, mat)
    for o0, o1, y0, y1 in cuts:  # below / above each opening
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
    plaster, wood_d, stone = get_mat("wall_cream"), get_mat("wood_dark"), get_mat("stone_dark")
    b = Batch("BLDG_workshop_walls")
    zs, xe = BZ1 - WALL_T / 2, BX1 - WALL_T / 2
    wall_with_openings(b, "x", zs, BX0, BX1, [WIN_FRONT, (DOOR[0], DOOR[1], 0.0, DOOR[2])], plaster)
    wall_with_openings(b, "z", xe, BZ0 + WALL_T, BZ1 - WALL_T, [WIN_EAST, WIN_DARK], plaster)
    b.box(BX1 - BX0, WALL_H, WALL_T, plaster, 0, WALL_H / 2, BZ0 + WALL_T / 2)  # north
    b.box(WALL_T, WALL_H, BZ1 - BZ0 - 2 * WALL_T, plaster, BX0 + WALL_T / 2, WALL_H / 2, (BZ0 + BZ1) / 2)  # west
    # gable triangles on the east / west walls (up to the ridge)
    half = (BZ1 - BZ0) / 2
    for gx in (BX0 + WALL_T / 2, BX1 - WALL_T / 2):
        t = WALL_T / 2
        v = [(gx - t, WALL_H, BZ0), (gx - t, WALL_H, BZ1), (gx - t, RIDGE_Y - 0.06, RIDGE_Z),
             (gx + t, WALL_H, BZ0), (gx + t, WALL_H, BZ1), (gx + t, RIDGE_Y - 0.06, RIDGE_Z)]
        b.mesh(v, [(0, 1, 2), (5, 4, 3), (0, 3, 4, 1), (1, 4, 5, 2), (2, 5, 3, 0)], plaster)
    assert half > 0
    b.commit()

    # timber framing on the camera faces (S / E): corner posts, sill + head beams, braces (proud of the plaster by 2 cm)
    f = Batch("BLDG_workshop_timber")
    for cx, cz in ((BX0, BZ1), (BX1, BZ1), (BX1, BZ0)):
        f.box(0.16, WALL_H - 0.005, 0.16, wood_d, cx - math.copysign(0.055, cx), (WALL_H - 0.005) / 2, cz - math.copysign(0.055, cz))
    f.box(BX1 - BX0, 0.11, 0.04, wood_d, 0, WALL_H - 0.06, BZ1 + 0.02)
    f.box(0.04, 0.11, BZ1 - BZ0, wood_d, BX1 + 0.02, WALL_H - 0.06, (BZ0 + BZ1) / 2)
    for x0, x1 in ((-2.6, -2.25), (1.2, 2.6)):
        f.cyl_between((x0, 0.3, BZ1 + 0.02), (x1, WALL_H - 0.14, BZ1 + 0.02), 0.035, wood_d, segs=4)
    # stone base course
    f.box(BX1 - BX0 + 0.06, 0.26, 0.04, stone, 0, 0.13, BZ1 + 0.02)
    f.box(0.04, 0.26, BZ1 - BZ0 + 0.06, stone, BX1 + 0.02, 0.13, (BZ0 + BZ1) / 2)
    # window frames + sills + mullions
    x0, x1, y0, y1 = WIN_FRONT
    f.box(x1 - x0 + 0.12, 0.06, 0.12, wood_d, (x0 + x1) / 2, y0 - 0.026, BZ1 + 0.03)
    for mx in (x0, (x0 + x1) / 2, x1):
        f.box(0.06, y1 - y0, 0.06, wood_d, mx, (y0 + y1) / 2, BZ1 - 0.02)
    f.box(x1 - x0, 0.05, 0.06, wood_d, (x0 + x1) / 2, (y0 + y1) / 2, BZ1 - 0.02)
    f.box(x1 - x0 + 0.08, 0.06, 0.06, wood_d, (x0 + x1) / 2, y1 + 0.03, BZ1 - 0.02)
    z0, z1, y0, y1 = WIN_EAST
    f.box(0.12, 0.06, z1 - z0 + 0.12, wood_d, BX1 + 0.03, y0 - 0.026, (z0 + z1) / 2)
    for mz in (z0, (z0 + z1) / 2, z1):
        f.box(0.06, y1 - y0, 0.06, wood_d, BX1 - 0.02, (y0 + y1) / 2, mz)
    z0, z1, y0, y1 = WIN_DARK
    f.box(0.08, y1 - y0 + 0.1, 0.06, iron_mat(), BX1 + 0.0, (y0 + y1) / 2, z0 - 0.02)
    f.box(0.08, y1 - y0 + 0.1, 0.06, iron_mat(), BX1 + 0.0, (y0 + y1) / 2, z1 + 0.02)
    f.box(0.08, 0.06, z1 - z0 + 0.1, iron_mat(), BX1 + 0.0, y1 + 0.03, (z0 + z1) / 2)
    f.box(0.08, 0.06, z1 - z0 + 0.1, iron_mat(), BX1 + 0.0, y0 - 0.026, (z0 + z1) / 2)
    f.commit()

    # door: plank leaf (recessed 4 cm), iron strap hinges, ring handle, transom-less head
    d = Batch("BLDG_workshop_door")
    dx0, dx1, dtop = DOOR
    d.box(dx1 - dx0, dtop - PL, 0.05, get_mat("wood_mid"), (dx0 + dx1) / 2, PL + (dtop - PL) / 2, BZ1 - 0.06)
    for k in range(4):
        d.box(0.012, dtop - PL - 0.04, 0.006, wood_d, dx0 + 0.18 + k * 0.18, PL + (dtop - PL) / 2, BZ1 - 0.032)
    for hy in (0.45, 1.6):
        d.box(0.4, 0.05, 0.01, iron_mat(), dx0 + 0.22, hy, BZ1 - 0.028)
    d.cyl(0.05, 0.05, 0.012, get_mat("brass", metallic=0.6), dx1 - 0.15, 1.05, BZ1 - 0.026, segs=10, axis="z")
    d.box(dx1 - dx0 + 0.2, 0.1, 0.08, wood_d, (dx0 + dx1) / 2, dtop + 0.05, BZ1 + 0.01)
    # step in front of the door
    d.box(dx1 - dx0 + 0.3, 0.08, 0.36, get_mat("stone"), (dx0 + dx1) / 2, PL + 0.04, BZ1 + 0.2)
    d.commit()


def iron_mat():
    return metal("iron")


def build_roof():
    """Gable roof along X: tile strips on both planes, ridge cap, two skylights on the south plane, a vent pipe north."""
    ta, tb, tc = get_mat("tile_a"), get_mat("tile_b"), get_mat("tile_c")
    wood_d = get_mat("wood_dark")
    run = (BZ1 - BZ0) / 2 + EAVE
    rise = RIDGE_Y - WALL_H
    slope = math.atan2(rise, (BZ1 - BZ0) / 2)
    length = run / math.cos(slope)
    width = BX1 - BX0 + 2 * EAVE
    n = 7
    r = Batch("BLDG_workshop_roof")
    for side in (1, -1):  # +1 south plane (down toward +Z), -1 north plane
        for i in range(n):
            t = (i + 0.5) / n
            zc = RIDGE_Z + side * t * run
            yc = RIDGE_Y - t * length * math.sin(slope) + 0.03
            mat = (ta, tb, tc)[(i + (side > 0)) % 3]
            r.box(width - 0.008 * ((i + (side > 0)) % 2), 0.05, length / n + 0.006, mat, 0, yc, zc, rot=(side * slope, 0, 0))
    # ridge cap (top <= 2.9) + fascia boards along the eaves
    r.box(width + 0.04, 0.07, 0.16, tc, 0, RIDGE_Y + 0.045, RIDGE_Z)
    for side in (1, -1):
        r.box(width + 0.02, 0.12, 0.04, wood_d, 0, WALL_H - rise * EAVE / ((BZ1 - BZ0) / 2) + 0.02, RIDGE_Z + side * (run + 0.02))
    # barge boards on the gable ends (follow the slope)
    for gx in (-width / 2 - 0.02, width / 2 + 0.02):
        for side in (1, -1):
            r.box(0.04, 0.1, length, wood_d, gx, RIDGE_Y - length * math.sin(slope) / 2 + 0.01, RIDGE_Z + side * run / 2, rot=(side * slope, 0, 0))
    r.commit()

    # skylights on the south plane: dark frame + sky-tinted glass, 4 cm proud of the tiles
    s = Batch("BLDG_workshop_skylights")
    glass = get_mat("glass", name="MAT_workshop_skylight", alpha=0.55)
    for sx in (-1.4, 0.9):
        t = 0.42
        zc = RIDGE_Z + t * run
        yc = RIDGE_Y - t * length * math.sin(slope) + 0.09
        s.box(0.9, 0.06, 0.8, wood_d, sx, yc, zc, rot=(slope, 0, 0))
        s.box(0.78, 0.02, 0.68, glass, sx, yc + 0.035, zc, rot=(slope, 0, 0))
    # stove vent pipe through the north plane (top 2.88)
    s.cyl(0.07, 0.07, 1.0, iron_mat(), 1.9, 2.38, -2.3, segs=8)
    s.cyl(0.11, 0.11, 0.05, iron_mat(), 1.9, 2.86, -2.3, segs=8)
    s.commit()


def build_windows():
    """Lit panes: warm workshop light (south + east, night halo) and the red darkroom safelight (constant, no halo)."""
    warm = get_mat("window_warm", name="MAT_win_workshop", emissive="#ffd98a", emissive_strength=0.45)
    x0, x1, y0, y1 = WIN_FRONT
    g = Batch("WINDOW_GLOW_workshop_front", origin=((x0 + x1) / 2, (y0 + y1) / 2, BZ1 - 0.08))
    g.box(x1 - x0, y1 - y0, 0.03, warm, (x0 + x1) / 2, (y0 + y1) / 2, BZ1 - 0.08)
    g.commit()
    z0, z1, y0, y1 = WIN_EAST
    g = Batch("WINDOW_GLOW_workshop_east", origin=(BX1 - 0.08, (y0 + y1) / 2, (z0 + z1) / 2))
    g.box(0.03, y1 - y0, z1 - z0, warm, BX1 - 0.08, (y0 + y1) / 2, (z0 + z1) / 2)
    g.commit()
    red = get_mat("vend_red", name="MAT_workshop_safelight", emissive="#ff3b2f", emissive_strength=1.4)
    z0, z1, y0, y1 = WIN_DARK
    g = Batch("DECO_workshop_darkroom_glow")
    g.box(0.03, y1 - y0, z1 - z0, red, BX1 - 0.08, (y0 + y1) / 2, (z0 + z1) / 2)
    # little "DARK" plate under the safelight (no M in the pixel font)
    g.box(0.02, 0.12, 0.5, get_mat("mat_dark"), BX1 + 0.05, y0 - 0.16, (z0 + z1) / 2)
    pixel_text(g, "DARK", red, BX1 + 0.066, y0 - 0.16, (z0 + z1) / 2, px=0.018, face="+x")
    g.commit()


def build_sign_and_lamp():
    cream, wood_d, green = get_mat("awning_cream"), get_mat("wood_dark"), get_mat("awning_green")
    s = Batch("FURN_workshop_sign")
    # blade sign east of the door: projects from the wall on an iron arm, lettering faces +X (the camera side)
    SX, SZ = 1.95, BZ1 + 0.42
    s.cyl_between((SX, 2.0, BZ1 + 0.02), (SX, 2.0, BZ1 + 0.74), 0.016, iron_mat(), segs=5)
    s.box(0.04, 0.3, 0.62, cream, SX, 1.72, SZ)
    s.box(0.05, 0.04, 0.66, wood_d, SX, 1.89, SZ)
    for dz in (-0.25, 0.25):
        s.cyl_between((SX, 1.9, SZ + dz), (SX, 2.0, SZ + dz), 0.006, iron_mat(), segs=4)
    pixel_text(s, "CRAFT", green, SX + 0.025, 1.72, SZ, px=0.02, face="+x")
    s.commit()
    lamp = get_mat("lamp_shade", name="MAT_workshop_lamp", emissive="#ffd28a", emissive_strength=1.2)
    h = Batch("FURN_workshop_lamp_bracket")
    h.cyl_between((0.6, 2.0, BZ1 + 0.02), (0.6, 2.0, BZ1 + 0.3), 0.014, iron_mat(), segs=5)
    h.cyl(0.08, 0.05, 0.06, iron_mat(), 0.6, 1.95, BZ1 + 0.3, segs=8)
    h.commit()
    sh = Batch("LAMP_SHADE_workshop_door", origin=(0.6, 1.87, BZ1 + 0.3))
    sh.cyl(0.065, 0.05, 0.1, lamp, 0.6, 1.87, BZ1 + 0.3, segs=8)
    sh.commit()
    add_point_light("LIGHT_lamp_workshop_door", 0.6, 1.75, BZ1 + 0.45, 5.0, 1.6, 9.0)


def build_yard(rng):
    """Front yard (z 0.8..3.3): paving, workbench under an awning, polaroid drying line, lumber rack, plants."""
    g = Batch("GROUT_workshop_yard")
    g.box(6.56, 0.04, 2.46, get_mat("grout"), 0, 0.005, 2.05)
    g.commit()
    s = Batch("ROAD_cobble_workshop_yard")
    flagstones(s, -3.3, 3.3, BZ1, 3.3, 0.0, 0.04,
               [get_mat("cobble", name="MAT_cobble"), get_mat("cobble_b", name="MAT_cobble_b"), get_mat("cobble_c", name="MAT_cobble_c")],
               rng, row=(0.6, 0.85), width=(0.75, 1.2))
    s.commit()

    wood, wood_l, wood_d = get_mat("wood_mid"), get_mat("wood_light"), get_mat("wood_dark")
    iron = iron_mat()
    b = Batch("FURN_workshop_bench")
    bx0, bx1, bz = -2.6, -0.6, 1.17
    for lx in (bx0 + 0.08, bx1 - 0.08):
        for lz in (bz - 0.2, bz + 0.2):
            b.box(0.07, 0.86, 0.07, wood_d, lx, PL + 0.43, lz)
    b.box(bx1 - bx0, 0.07, 0.56, wood_l, (bx0 + bx1) / 2, PL + 0.895, bz)
    b.box(bx1 - bx0 - 0.1, 0.03, 0.46, wood, (bx0 + bx1) / 2, PL + 0.25, bz)
    # vise, mallet, chisels, a clay pot and two finished mugs, a tin of brushes
    b.box(0.16, 0.12, 0.12, iron, bx0 + 0.2, PL + 0.99, bz + 0.22)
    b.box(0.04, 0.04, 0.2, iron, bx0 + 0.2, PL + 1.0, bz + 0.34)
    b.box(0.26, 0.06, 0.06, wood_d, -1.6, PL + 0.96, bz + 0.1)
    b.cyl(0.04, 0.04, 0.1, wood_l, -1.43, PL + 0.96, bz + 0.1, segs=6, axis="x")
    for k in range(3):
        b.box(0.18, 0.012, 0.02, iron, -1.2, PL + 0.937, bz - 0.12 + k * 0.05)
    b.cyl(0.12, 0.09, 0.18, get_mat("leather"), -0.95, PL + 1.02, bz - 0.05, segs=10)
    for k, mc in enumerate(("teal_tile", "book_yellow")):
        b.cyl(0.045, 0.045, 0.09, get_mat(mc), -2.05 + k * 0.14, PL + 0.975, bz - 0.12, segs=8)
    b.cyl(0.05, 0.05, 0.12, get_mat("chrome", metallic=0.5), -0.75, PL + 0.99, bz + 0.18, segs=8)
    for k in range(3):
        b.cyl_between((-0.75 + (k - 1) * 0.02, PL + 1.0, bz + 0.18), (-0.75 + (k - 1) * 0.04, PL + 1.2, bz + 0.18 + (k - 1) * 0.02), 0.008, wood_d, segs=4)
    # wood shavings + offcuts on the shelf below
    for k in range(4):
        b.box(rng.uniform(0.2, 0.4), 0.06, 0.1, wood_l, -2.3 + k * 0.42, PL + 0.3, bz + rng.uniform(-0.1, 0.1))
    b.commit()

    a = Batch("FURN_workshop_awning")  # small lean-to over the bench, from the wall head down to 1.95
    cream, green = get_mat("awning_cream"), get_mat("awning_green")
    for i in range(5):
        a.box(0.44, 0.03, 0.78, green if i % 2 == 0 else cream, -2.48 + i * 0.44, 2.03, BZ1 + 0.38, rot=(0.25, 0, 0))
    for ax in (-2.66, -0.5):
        a.cyl_between((ax, 1.6, BZ1 + 0.02), (ax, 1.98, BZ1 + 0.68), 0.014, iron, segs=4)
    a.commit()

    # polaroid drying line in the SE corner (photos face +Z, toward the camera)
    p = Batch("FURN_workshop_photo_line")
    px0, px1, pz = 1.3, 3.05, 2.75
    for px in (px0, px1):
        p.box(0.07, 1.72, 0.07, wood_d, px, PL + 0.86, pz)
        p.box(0.2, 0.05, 0.2, get_mat("stone_dark"), px, PL + 0.025, pz)
    pts = []
    for i in range(7):
        t = i / 6
        pts.append((px0 + (px1 - px0) * t, PL + 1.62 - 0.12 * math.sin(math.pi * t), pz))
    for q0, q1 in zip(pts, pts[1:]):
        p.cyl_between(q0, q1, 0.005, iron, segs=4)
    tints = ["water_blue", "flower_pink", "matcha", "book_yellow", "flower_purple"]
    for i in range(1, 6):
        x, y, z = pts[i]
        p.box(0.16, 0.19, 0.006, get_mat("milk_white"), x, y - 0.12, z + 0.006, rot=(0, 0, rng.uniform(-0.1, 0.1)))
        p.box(0.13, 0.13, 0.004, get_mat(tints[i - 1]), x, y - 0.1, z + 0.013, rot=(0, 0, rng.uniform(-0.05, 0.05)))
        p.box(0.02, 0.05, 0.02, wood_l, x, y - 0.01, z + 0.006)
    p.commit()

    # lumber rack against the west wall (seen edge-on by the camera)
    lr = Batch("FURN_workshop_lumber")
    for lz in (-2.6, -0.6):
        lr.box(0.06, 1.6, 0.06, wood_d, BX0 - 0.3, PL + 0.8, lz)
        for ly in (0.5, 1.0, 1.5):
            lr.box(0.36, 0.04, 0.05, wood_d, BX0 - 0.18, PL + ly, lz)
    for k, ly in enumerate((0.55, 0.58, 1.05, 1.08, 1.55)):
        lr.box(0.08, 0.05, 2.3, (wood_l, wood, get_mat("oak"))[k % 3], BX0 - 0.12 - (k % 2) * 0.1, PL + ly, -1.6)
    lr.commit()

    # plants by the door, a bush in the SW corner
    pp = Batch("FURN_workshop_pots")
    for k, (x, z) in enumerate(((1.45, BZ1 + 0.28), (-0.3, BZ1 + 0.26))):
        pp.cyl(0.13, 0.1, 0.24, get_mat("copper"), x, PL + 0.12, z, segs=8)
        pp.ico(0.17, get_mat("leaf" if k else "leaf_light"), x, PL + 0.36, z, subdiv=1, scale=(1.0, 0.85, 1.0))
    pp.commit()
    bush("workshop_sw", -2.85, 0.0, 2.85, 0.75, flowers=("flower_white", "flower_yellow"))


def build_venue_workshop(export_module, spec):
    clear_scene()
    rng = seeded("venue_workshop")
    # ground under the building (hidden pad: the plinth covers it) + building plinth
    pl = Batch("BLDG_workshop_plinth")
    pl.box(BX1 - BX0 + 0.04, PL, BZ1 - BZ0 + 0.04, get_mat("stone_light"), 0, PL / 2, (BZ0 + BZ1) / 2)
    pl.commit()
    build_shell()
    build_roof()
    build_windows()
    build_sign_and_lamp()
    build_yard(rng)
    for name, (x, y, z) in spec["waypoints"].items():
        add_empty(name, x, y, z)
    export_module("venue_workshop")
