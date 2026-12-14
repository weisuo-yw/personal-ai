"""
venue_parcel.glb -- default building of reserved slot s1 (street terrace, west of the central alley): parcel station + drift-letter box.

Module-local frame (Three.js axes, +Y up, +Z south toward the SE camera, +X east):
  module origin (world) = slot s1 origin (-7.0, -1.6, 16.1)   -> local y = 0 is the street terrace, paving top PL = 0.06
  footprint 6.2 (x) x 5.2 (z)   -> x -3.1..3.1, z -2.6..2.6 (0.3 m inside the 6.8 x 5.8 slot on every side)
  height <= 2.4 m (canopy ridge 2.38); open-air: a lean-to canopy, no walls on the S / E sides.
  entrance: east (slot facing E), residents come from WP_TOWN_slot_s1 on the alley.

Zones: parcel lockers against the west edge (face +X), service counter + parcel shelves against the north edge (face +Z),
open east yard with the red pillar box and a delivery tricycle, drift-letter cubby cabinet along the south edge.
Tall parts (lockers 2.0 m, back wall 2.1 m) stand on the N / W edges, everything on the S / E side stays <= 1.2 m.

Nodes: no HIT_VENUE_* (visual + walkable only). WP_parcel_* empties come from blender/town_layout.json slotModules.venue_parcel
(src/scene/town/town-spec.ts SLOT_MODULES). Night light: LAMP_SHADE_parcel_door + LIGHT_lamp_parcel_door under the canopy front.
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
    pillar_box,
    pixel_text,
    planter,
    seeded,
)

PL = 0.06  # paving top (local y)
X0, X1, Z0, Z1 = -3.1, 3.1, -2.6, 2.6
BOX_COLORS = ["wood_light", "oak", "oak_dark", "cream", "bun_dough"]


def _parcel(b, x, y, z, w, h, d, rng):
    """Cardboard box standing on y: body + a tape strip + (sometimes) a white label on the south / east face."""
    m = get_mat(rng.choice(BOX_COLORS))
    b.box(w, h, d, m, x, y + h / 2, z)
    b.box(w + 0.004, 0.012, 0.05, get_mat("wood_mid"), x, y + h + 0.002, z)
    if rng.random() < 0.6:
        b.box(min(0.12, w * 0.6), min(0.08, h * 0.6), 0.004, get_mat("paper"), x, y + h * 0.55, z + d / 2 + 0.002)


def build_paving(rng):
    g = Batch("GROUT_parcel_paving")
    g.box(X1 - X0 - 0.04, 0.05, Z1 - Z0 - 0.04, get_mat("grout"), 0, 0.02, 0)  # 2 cm short of the curb faces
    g.commit()
    s = Batch("ROAD_cobble_parcel_paving")
    flagstones(
        s, X0, X1, Z0, Z1, 0.02, 0.04,
        [get_mat("cobble", name="MAT_cobble"), get_mat("cobble_b", name="MAT_cobble_b"), get_mat("cobble_c", name="MAT_cobble_c")],
        rng, row=(0.62, 0.9), width=(0.8, 1.3),
    )
    s.commit()
    # low stone curb on the N / W / S edges (the east edge stays open to the alley)
    c = Batch("BLDG_parcel_curb")
    stone = get_mat("stone_dark")
    c.box(X1 - X0, 0.12, 0.12, stone, 0, 0.06, Z0 + 0.06)
    c.box(0.12, 0.12, Z1 - Z0 - 0.24, stone, X0 + 0.06, 0.06, 0)
    c.box(X1 - X0 - 1.6, 0.12, 0.12, stone, -0.8, 0.06, Z1 - 0.06)
    c.commit()


def build_canopy():
    """Lean-to canopy over the lockers and the counter: four posts, striped roof sloping down to the east, signed fascias."""
    green, cream, iron = get_mat("awning_green"), get_mat("awning_cream"), metal("iron")
    wood_d = get_mat("wood_dark")
    xw, xe, zn, zs = -3.15, 0.75, -2.58, 0.95
    b = Batch("BLDG_parcel_canopy")
    for px, pz in ((-3.0, -2.45), (-3.0, 0.82), (0.62, -2.45), (0.62, 0.82)):
        top = 2.3 if px < 0 else 2.03
        b.box(0.1, top - PL, 0.1, iron, px, PL + (top - PL) / 2, pz)
        b.box(0.18, 0.05, 0.18, iron, px, PL + 0.025, pz)
    # roof strips (alternating green / cream) sloping down toward +X: west top 2.38, east top 2.1
    slope = math.atan2(0.26, xe - xw)
    xc = (xw + xe) / 2
    n = 7
    dz = (zs - zn) / n
    for i in range(n):
        mat = green if i % 2 == 0 else cream
        b.box(xe - xw, 0.05, dz + 0.004, mat, xc, 2.215, zn + dz * (i + 0.5), rot=(0, 0, -slope))
    # beams under the roof (front / back) and the purlin over the middle
    b.box(xe - xw, 0.1, 0.08, wood_d, xc, 2.11, -2.45, rot=(0, 0, -slope))
    b.box(xe - xw, 0.1, 0.08, wood_d, xc, 2.11, 0.82, rot=(0, 0, -slope))
    b.box(0.08, 0.1, zs - zn - 0.04, wood_d, 0.62, 2.0, (zn + zs) / 2)
    b.box(0.08, 0.1, zs - zn - 0.04, wood_d, -3.0, 2.24, (zn + zs) / 2)
    # fascia boards with lettering (east fascia faces the alley, south fascia faces the camera)
    b.box(0.04, 0.2, zs - zn, cream, xe + 0.02, 1.98, (zn + zs) / 2)
    pixel_text(b, "PARCEL", green, xe + 0.045, 1.98, (zn + zs) / 2, px=0.024, face="+x")
    b.box(xe - xw, 0.18, 0.04, cream, xc, 2.1, zs + 0.02, rot=(0, 0, -slope))
    pixel_text(b, "POST", green, -0.6, 2.09, zs + 0.045, px=0.024, face="+z")
    b.commit()

    # hanging door lamp from the east fascia (warm night light)
    lamp_mat = get_mat("lamp_shade", name="MAT_parcel_lamp", emissive="#ffd28a", emissive_strength=1.2)
    h = Batch("FURN_parcel_lamp_hanger")
    h.cyl(0.008, 0.008, 0.22, iron, 0.66, 1.78, 0.45, segs=4)
    h.cyl(0.09, 0.05, 0.08, iron, 0.66, 1.64, 0.45, segs=8)
    h.commit()
    s = Batch("LAMP_SHADE_parcel_door", origin=(0.66, 1.55, 0.45))
    s.cyl(0.075, 0.06, 0.12, lamp_mat, 0.66, 1.55, 0.45, segs=8)
    s.commit()
    add_point_light("LIGHT_lamp_parcel_door", 0.66, 1.45, 0.45, 5.5, 1.6, 10.0)


def build_lockers():
    """Parcel locker bank against the west edge, facing +X: steel frame, door grid, a lit touch screen and a header sign."""
    frame, door_a, door_b = metal("iron"), get_mat("chrome", metallic=0.5), get_mat("store_green")
    handle = get_mat("store_dark")
    x_face = -2.425
    z0, z1 = -2.05, 0.75
    b = Batch("FURN_parcel_lockers")
    b.box(0.55, 1.95, z1 - z0, frame, -2.7, PL + 0.975, (z0 + z1) / 2)
    b.box(0.6, 0.06, z1 - z0 + 0.06, frame, -2.7, PL + 1.98, (z0 + z1) / 2)
    cols = 6
    cw = (z1 - z0 - 0.08) / cols
    rows = [0.46, 0.34, 0.34, 0.34, 0.3]
    for c in range(cols):
        zc = z0 + 0.04 + cw * (c + 0.5)
        y = PL + 0.1
        for r, rh in enumerate(rows):
            if c == 2 and r in (1, 2):  # screen module takes two cells of the third column
                y += rh
                continue
            mat = door_b if (c + r) % 4 == 0 else door_a
            b.box(0.016, rh - 0.03, cw - 0.03, mat, x_face + 0.008, y + rh / 2, zc)
            b.box(0.02, 0.07, 0.02, handle, x_face + 0.026, y + rh / 2, zc + cw / 2 - 0.06)
            y += rh
    # screen module: dark bezel + glowing screen + keypad
    zc = z0 + 0.04 + cw * 2.5
    yb = PL + 0.1 + rows[0]
    b.box(0.016, rows[1] + rows[2] - 0.03, cw - 0.03, get_mat("mat_dark"), x_face + 0.008, yb + (rows[1] + rows[2]) / 2, zc)
    screen = get_mat("water_blue", name="MAT_parcel_screen", emissive="#a8e4ff", emissive_strength=0.8)
    b.box(0.006, 0.26, cw - 0.12, screen, x_face + 0.019, yb + rows[1] + 0.06, zc)
    for k in range(3):
        for j in range(3):
            b.box(0.008, 0.03, 0.03, get_mat("milk_white"), x_face + 0.02, yb + 0.1 + k * 0.05, zc - 0.06 + j * 0.05)
    # header: green band with lettering
    b.box(0.03, 0.16, z1 - z0 - 0.1, door_b, x_face + 0.015, PL + 1.86, (z0 + z1) / 2)
    pixel_text(b, "LOCKER", get_mat("milk_white"), x_face + 0.032, PL + 1.86, (z0 + z1) / 2, px=0.02, face="+x")
    b.commit()


def build_counter(rng):
    """Service counter along the north edge (faces +Z) with a parcel shelf wall behind it."""
    green, cream, wood, wood_d = get_mat("awning_green"), get_mat("awning_cream"), get_mat("wood_mid"), get_mat("wood_dark")
    b = Batch("FURN_parcel_counter")
    # back wall (north edge, under the canopy): plank panel, 2.1 m
    b.box(2.85, 2.04, 0.08, cream, -0.95, PL + 1.02, -2.51)  # front face 1 cm proud of the curb
    for k in range(6):
        b.box(0.02, 2.0, 0.012, wood_d, -2.25 + k * 0.52, PL + 1.0, -2.462)
    # shelves on the back wall with parcels
    for sy in (1.12, 1.48, 1.84):
        b.box(2.6, 0.03, 0.32, wood, -0.95, PL + sy, -2.32)
        x = -2.15
        while x < 0.2:
            w = rng.uniform(0.18, 0.34)
            h = rng.uniform(0.14, 0.28) if sy < 1.8 else rng.uniform(0.08, 0.14)
            _parcel(b, x + w / 2, PL + sy + 0.015, -2.32, w, h, rng.uniform(0.2, 0.28), rng)
            x += w + rng.uniform(0.03, 0.08)
    # counter body + top + kick band
    b.box(2.6, 0.96, 0.62, green, -0.95, PL + 0.48, -1.85)
    b.box(2.7, 0.05, 0.7, wood, -0.95, PL + 0.985, -1.85)
    b.box(2.6, 0.1, 0.02, wood_d, -0.95, PL + 0.08, -1.53)
    pixel_text(b, "POST", cream, -0.95, PL + 0.62, -1.534, px=0.026, face="+z")
    # on the counter: parcel scale, a stack of parcels, a pen cup, a small sign
    b.box(0.34, 0.06, 0.3, get_mat("chrome", metallic=0.5), -1.8, PL + 1.04, -1.85)
    b.box(0.12, 0.1, 0.03, get_mat("mat_dark"), -1.8, PL + 1.1, -1.99)
    _parcel(b, -1.78, PL + 1.07, -1.85, 0.26, 0.16, 0.22, rng)
    _parcel(b, -0.2, PL + 1.01, -1.87, 0.42, 0.22, 0.34, rng)
    _parcel(b, -0.22, PL + 1.23, -1.89, 0.3, 0.14, 0.26, rng)
    b.cyl(0.035, 0.03, 0.09, get_mat("book_blue"), 0.25, PL + 1.055, -1.72, segs=6)
    b.box(0.22, 0.14, 0.02, get_mat("paper"), -1.1, PL + 1.08, -1.62, rot=(-0.3, 0, 0))
    # parcels piled on the floor in front of the lockers' south end
    for x, z, w, h, d in ((-2.1, 1.35, 0.5, 0.36, 0.42), (-1.5, 1.4, 0.34, 0.28, 0.3)):
        _parcel(b, x, PL, z, w, h, d, rng)
    _parcel(b, -2.07, PL + 0.36, 1.35, 0.36, 0.2, 0.3, rng)
    b.commit()

    # clock on the back wall
    c = Batch("FURN_parcel_clock")
    c.cyl(0.16, 0.16, 0.04, get_mat("milk_white"), 0.25, PL + 1.72, -2.46, segs=12, axis="z")
    c.cyl(0.175, 0.175, 0.03, wood_d, 0.25, PL + 1.72, -2.47, segs=12, axis="z")
    c.box(0.012, 0.11, 0.006, get_mat("ink"), 0.25, PL + 1.77, -2.437)
    c.box(0.08, 0.012, 0.006, get_mat("ink"), 0.28, PL + 1.72, -2.437)
    c.commit()


def build_letters():
    """Drift-letter cubby cabinet along the south edge: residents post letters from the north side; the back faces the camera."""
    wood, wood_d, cream = get_mat("wood_light"), get_mat("wood_dark"), get_mat("cream")
    b = Batch("FURN_parcel_letters")
    x0, x1, zc, h = 0.05, 1.75, 2.22, 1.12
    b.box(x1 - x0, h, 0.38, wood, (x0 + x1) / 2, PL + h / 2, zc)
    b.box(x1 - x0 + 0.08, 0.05, 0.44, wood_d, (x0 + x1) / 2, PL + h + 0.025, zc)
    # cubby openings on the north face (dark insets) with letters sticking out
    cols, rows = 5, 3
    cw = (x1 - x0 - 0.1) / cols
    for r in range(rows):
        for c in range(cols):
            cx = x0 + 0.05 + cw * (c + 0.5)
            cy = PL + 0.35 + r * 0.25
            b.box(cw - 0.05, 0.18, 0.01, get_mat("mat_dark"), cx, cy, zc - 0.195)
            if (r * cols + c) % 3 != 1:
                tint = ["paper", "flower_pink", "book_cream", "flower_yellow"][(r + c) % 4]
                b.box(cw * 0.55, 0.1, 0.006, get_mat(tint), cx, cy + 0.02, zc - 0.203, rot=(0.0, 0.0, 0.06 * ((c % 3) - 1)))
    # back (south) face: painted panel + lettering, faces the SE camera
    b.box(x1 - x0 - 0.12, 0.5, 0.006, cream, (x0 + x1) / 2, PL + 0.72, zc + 0.196)
    pixel_text(b, "LETTERS", get_mat("book_red"), (x0 + x1) / 2, PL + 0.72, zc + 0.204, px=0.022, face="+z")
    # paper stack + a little roof (a slanted lid on the cabinet)
    b.box(x1 - x0 + 0.12, 0.03, 0.5, get_mat("roof_cafe"), (x0 + x1) / 2, PL + h + 0.1, zc, rot=(0.12, 0, 0))
    b.commit()


def build_yard(rng):
    """East yard: red pillar box, delivery tricycle, planters and a bush in the SW corner."""
    pillar_box("FURN_parcel_postbox", 2.55, 0.0, -1.95, PL)
    # delivery tricycle (cargo box at the back), parked along X near the south-east corner
    t = Batch("FURN_parcel_tricycle")
    iron, green, rubber = metal("iron"), get_mat("awning_green"), get_mat("mat_dark")
    tx, tz = 2.25, 1.55
    for wx, wz in ((tx - 0.55, tz - 0.32), (tx - 0.55, tz + 0.32), (tx + 0.62, tz)):
        t.cyl(0.2, 0.2, 0.06, rubber, wx, PL + 0.2, wz, segs=10, axis="z")
        t.cyl(0.06, 0.06, 0.07, iron, wx, PL + 0.2, wz, segs=6, axis="z")
    t.cyl_between((tx - 0.55, PL + 0.2, tz - 0.32), (tx - 0.55, PL + 0.2, tz + 0.32), 0.02, iron)
    t.box(0.82, 0.5, 0.72, green, tx - 0.5, PL + 0.62, tz)
    t.box(0.84, 0.04, 0.74, get_mat("awning_cream"), tx - 0.5, PL + 0.89, tz)
    pixel_text(t, "POST", get_mat("awning_cream"), tx - 0.5, PL + 0.62, tz + 0.362, px=0.02, face="+z")
    t.cyl_between((tx - 0.08, PL + 0.4, tz), (tx + 0.62, PL + 0.2, tz), 0.025, iron)
    t.cyl_between((tx + 0.3, PL + 0.3, tz), (tx + 0.42, PL + 0.92, tz), 0.022, iron)
    t.box(0.18, 0.05, 0.12, rubber, tx + 0.22, PL + 0.82, tz)
    t.cyl_between((tx + 0.42, PL + 0.95, tz - 0.25), (tx + 0.42, PL + 0.95, tz + 0.25), 0.016, iron)
    t.commit()
    p = Batch("FURN_parcel_tricycle_load")
    _parcel(p, tx - 0.52, PL + 0.91, tz - 0.1, 0.4, 0.22, 0.34, rng)
    _parcel(p, tx - 0.45, PL + 1.13, tz - 0.08, 0.28, 0.14, 0.24, rng)
    p.commit()
    planter("parcel_e", 2.75, 0.0, -0.75, 0.9, depth=0.36, height=0.36, flowers=("flower_yellow", "flower_white"), rot_y=math.pi / 2)
    bush("parcel_sw", -2.6, 0.0, 2.1, 0.75, flowers=("flower_white",))


def build_venue_parcel(export_module, spec):
    clear_scene()
    rng = seeded("venue_parcel")
    build_paving(rng)
    build_canopy()
    build_lockers()
    build_counter(rng)
    build_letters()
    build_yard(rng)
    for name, (x, y, z) in spec["waypoints"].items():
        add_empty(name, x, y, z)
    export_module("venue_parcel")
