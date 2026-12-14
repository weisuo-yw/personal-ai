"""
Export blender/apartment_master.blend -> public/assets/models/apartment.glb (see export_checklist.md).

Headless:  blender blender/apartment_master.blend --background --python blender/export_glb.py
GUI/MCP:   exec this file inside the open session.

Everything except the 99_Preview collection (render camera / sun used for preview renders) is exported.
"""
import os

import bpy

PREVIEW_COLLECTION = "99_Preview"


def export(out_path=None):
    blend_dir = os.path.dirname(bpy.data.filepath)
    out_path = out_path or os.path.normpath(os.path.join(blend_dir, "..", "public", "assets", "models", "apartment.glb"))
    os.makedirs(os.path.dirname(out_path), exist_ok=True)

    preview = bpy.data.collections.get(PREVIEW_COLLECTION)
    skip = set(preview.all_objects) if preview else set()
    view_layer = bpy.context.view_layer
    for obj in bpy.data.objects:
        if obj.name not in view_layer.objects:
            continue
        obj.hide_set(False)
        obj.select_set(obj not in skip)

    bpy.ops.export_scene.gltf(
        filepath=out_path,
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
    for obj in bpy.data.objects:
        if obj.name in view_layer.objects:
            obj.select_set(False)
    size_mb = os.path.getsize(out_path) / 1024 / 1024
    print(f"EXPORTED {out_path} ({size_mb:.2f} MB)")
    return out_path


export()
