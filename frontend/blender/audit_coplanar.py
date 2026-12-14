"""
Coplanar-face audit (z-fighting finder) for the town .blend modules.

Two same-facing, axis-aligned faces that lie in one plane (within TOL) and overlap in area fight for the depth buffer:
the renderer picks one per pixel, so the surface shows stripes / hatching that change with the zoom distance.
Pairs with the same material are skipped: identical colour and lighting make the fight invisible.
(Opposite-facing coplanar faces are back-face culled and do not fight; undersides are skipped.)
Axes are Blender's (Z up): z+ = top faces, y = north/south faces, x = east/west faces.

Usage (headless, one file per run):
  "C:/Program Files/Blender Foundation/Blender 5.3/blender.exe" --background blender/venue_store.blend --python blender/audit_coplanar.py -- [--tol 0.003] [--min-area 0.0004] [--top 25] [--same-material] [--all-sides]

Prints the worst overlaps grouped by (object A, object B, plane); exit code is not used, the numbers are the report.
"""
import sys
from collections import defaultdict

import bpy

argv = sys.argv[sys.argv.index("--") + 1:] if "--" in sys.argv else []


def opt(name, default):
    return type(default)(argv[argv.index(name) + 1]) if name in argv else default


TOL = opt("--tol", 0.003)
MIN_AREA = opt("--min-area", 0.0004)
TOP = opt("--top", 25)
ALL_SIDES = "--all-sides" in argv  # by default only faces the SE camera can see (Blender x+, y-, z+) are checked
SAME_MAT = "--same-material" in argv  # also list pairs that share a material (invisible, off by default)
AXES = ((1, 0, 0), (0, 1, 0), (0, 0, 1))

deps = bpy.context.evaluated_depsgraph_get()
faces = defaultdict(list)  # (axis, sign) -> [(d, u0, u1, v0, v1, obj_name)]
for obj in bpy.context.scene.objects:
    if obj.type != "MESH" or obj.hide_render or obj.name.startswith(("HIT_", "ROOM_HIT_")):
        continue
    ev = obj.evaluated_get(deps)
    me = ev.to_mesh()
    mw = ev.matrix_world
    nm = mw.to_3x3()
    for p in me.polygons:
        n = (nm @ p.normal).normalized()
        axis = max(range(3), key=lambda i: abs(n[i]))
        if abs(n[axis]) < 0.999:
            continue
        sign = 1 if n[axis] > 0 else -1
        if axis == 2 and sign < 0:
            continue  # undersides (Blender -Z) are never seen from the camera above
        if not ALL_SIDES and ((axis == 0 and sign < 0) or (axis == 1 and sign > 0)):
            continue  # faces turned away from the south-east camera (x-, north-facing) are back faces / hidden
        mat = obj.material_slots[p.material_index].material if p.material_index < len(obj.material_slots) else None
        mname = mat.name if mat else ""
        pts = [mw @ me.vertices[i].co for i in p.vertices]
        d = sum(v[axis] for v in pts) / len(pts)
        o = [i for i in range(3) if i != axis]
        us = [v[o[0]] for v in pts]
        vs = [v[o[1]] for v in pts]
        faces[(axis, sign)].append((d, min(us), max(us), min(vs), max(vs), obj.name, mname))
    ev.to_mesh_clear()

hits = defaultdict(lambda: [0.0, 0, None, 0.0])
for (axis, sign), lst in faces.items():
    lst.sort(key=lambda f: f[0])
    n = len(lst)
    for i in range(n):
        di, u0, u1, v0, v1, ni, mi = lst[i]
        for j in range(i + 1, n):
            dj, a0, a1, b0, b1, nj, mj = lst[j]
            if dj - di > TOL:
                break
            ou = min(u1, a1) - max(u0, a0)
            ov = min(v1, b1) - max(v0, b0)
            if ou <= 0 or ov <= 0 or ou * ov < MIN_AREA:
                continue
            if mi == mj and not SAME_MAT:
                continue  # same material + same normal: the fight is invisible
            key = (min(ni, nj), max(ni, nj), "xyz"[axis] + ("+" if sign > 0 else "-"), round((di + dj) / 2, 3))
            rec = hits[key]
            rec[0] += ou * ov
            rec[1] += 1
            rec[3] = max(rec[3], dj - di)
            if rec[2] is None:
                rec[2] = (round((max(u0, a0) + min(u1, a1)) / 2, 2), round((max(v0, b0) + min(v1, b1)) / 2, 2))

print(f"=== coplanar audit: {bpy.data.filepath.replace(chr(92), '/').split('/')[-1]}  tol={TOL} min_area={MIN_AREA} ===")
rows = sorted(hits.items(), key=lambda kv: -kv[1][0])
total = sum(v[0] for v in hits.values())
print(f"AUDIT pairs={len(rows)} total_overlap_m2={total:.3f}")
for (a, b, ax, d), (area, cnt, at, gap) in rows[:TOP]:
    print(f"AUDIT {area:7.4f} m2 x{cnt:<3d} gap={gap * 1000:4.1f}mm {ax} plane={d:+.3f} at(uv)={at}  {a}  <->  {b}")
