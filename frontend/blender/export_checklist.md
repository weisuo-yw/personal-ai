# Blender 导出 `apartment.glb` 前自检清单

1. **同步锚点契约**（灰盒 `src/scene/greybox-builder.ts` 是唯一数据源）：
   ```powershell
   npm.cmd run export:layout
   blender --background --python blender/generate_greybox.py
   ```
   第一条把灰盒全部命名节点导出到 `blender/layout.json`；第二条据此在 `blender/apartment_master.blend` 重建 1:1 底稿（坐标、名称、`roomId` 自定义属性、灯光 distance/decay 都对齐）。
   ⚠️ 第二条会覆盖 `apartment_master.blend`，已开始精修建模后不要再跑，改用 `blender/build_apartment.py`。

2. **建模与烘焙要求**：
   - 锚点（`WP_*` `PROP_*` `SCREEN_*` `BOARD_living` `CLUTTER_*` `ROOF_*` `LIGHT_lamp_*` `LAMP_SHADE_*` `DECOR_slot_*` `ROOM_HIT_*` `PLANT_stage_*`）只能改造型，不能改名、不能删除。
   - 全选可见 Mesh 执行 `Ctrl+A → Apply All Transforms`。
   - Cycles 只烘焙 **AO** 到第二套 UV（`UVMap_Lightmap`），贴图不超过 1024×1024；昼夜光照由前端动态控制，不烘焙完整光照。
   - 总三角面数控制在 `25,000–45,000`。

2.5 **精修建模（可重复执行）**：`blender/build_apartment.py` 按房间分了多个函数，包括 `architecture`、`living_room`、4 间卧室 `bedroom_*`、`study`、`kitchen`、`bathroom`、`balcony` 和 `corridor`。运行时会先删除该房间旧的建模结果再重建：
   ```powershell
   blender blender/apartment_master.blend --background --python blender/build_apartment.py -- architecture living_room kitchen
   ```

3. **导出**：运行 `blender blender/apartment_master.blend --background --python blender/export_glb.py`。脚本会自动排除 `99_Preview` 集合（预览用的相机和太阳光），下面这些设置都已经写在脚本里。

   **glTF 2.0 (`.glb`) 导出设置**：
   - 导出路径：`public/assets/models/apartment.glb`
   - 勾选：`+Y Up`、`Apply Modifiers`、`Punctual Lights`、**`Include › Custom Properties`**（`ROOM_HIT_*` 的 `roomId` 依赖它）、`Compression (Draco)`，图片格式选 `WebP (85)`。

4. **导出后自动校验**：
   ```powershell
   npm.cmd run validate:glb
   ```
   校验项：`layout.json` 中的全部锚点齐全、`ROOM_HIT_*` 带 `roomId`、`LIGHT_lamp_*` 为点光源、体积不超过 12 MB、三角面不超过 45k、贴图不超过 1024。通过后刷新浏览器，即自动替换灰盒（Draco 解码器从本地 `/draco/` 加载）。
