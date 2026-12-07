# OFMP 使用教程 · User Guide

[中文](#中文) · [English](#english) · [逐项工具手册 / Map Tool Reference](MAP-TOOLS.md) · [工程绘制与求解 / Engineering and Geometry](ENGINEERING-TOOL.md)

## 中文

### 1. 完成第一张地图

1. 在首页新建平面地图，设置名称与画布尺寸。平面地图使用米制坐标。建议先以一个街区作为练习。
2. 打开左边栏，在“道路”中选择“居住区道路”。桌面端按 Tab 开始绘制，依次点击节点，再按 Enter 完成。Android 点击底部绘制图标，用单指按住并滑动可预览节点与吸附位置，松开手指落点。切到手绘后，单指拖动会连续采样路径。绘制栏提供撤回节点、重做、确认和取消。
3. 选一个用地图层，沿街区绘制闭合面。建筑、用地与水域可以分别编辑。选择对象后，桌面端用右侧属性栏或右键菜单，Android 用底部浮动栏及“更多”。可改名称、插入节点、切换图层或设置线路区段。
4. 保存为 .ofmp。用“导出图片”生成 PNG 或 SVG，按需选择显示级别和图层。图片体现相应比例尺下的样式。下次要继续编辑时打开 .ofmp。

桌面端滚轮缩放、中键拖动平移。默认 Shift+Space 搜索对象，Space 搜索图层。两项可在快捷键设置中重新绑定，绑定相同时优先打开图层搜索。Android 用双指缩放或平移。在测量模式下，单指点击添加一个节点，拖动时预览，松手时在当前位置添加一个节点。长按左栏开关后可滑选类别和图层，手指停在列表上下边缘时会自动滚动。更改界面语言可到项目设置的“语言”，Android 首页的齿轮也可进入。

### 2. 图层、样式与标注

图层控制分类，图层里的对象有独立的几何和属性。用左栏的显示、锁定和不透明度控件组织编辑现场。图层样式管理单个图层，类别样式给同类图层统一赋值。选择 OSM、灰色、明亮或暗黑预设可切换地图外观。

例如，把公园的全局填充设为浅绿，然后在显示级别添加 15–17 规则，仅调整填充不透明度。规则端点为整数，包含起止两级的整个范围，所以这条规则覆盖 15 ≤ z < 18。未列出的属性继承全局设置。规则重叠时按列表顺序依次应用，同一属性由后出现的规则覆盖。线条、面、点和文字有各自适用的控件。导入 SVG 可用于自定义图标或纹理；在可用的图层中调节图标出现级别、最小面积、文字描边或避让优先级，并在地图上来回缩放检查。

命名对象时可以输入名称，也可通过地名生成器选择候选。地名层还支持行政关系。优先摆放重要地名可用文字避让优先级，需要逐个设置时在图层开启对象级优先级。

### 3. 道路、铁路和智能填充

- 在合适的道路图层绘制并启用“复合道路”，可由中心线建立主路、辅路、人行道或自行车道。通过对象设置修改断面，通过线路区段工具分别标注桥梁、隧道或地面段。用连接、断开与反转维护现有线网。
- 用复线从最后选中的路径或面生成平行几何，可切换左、中、右类型。用道岔在轨道间预览并确认接入。绘制站台前选择侧式或岛式、直线或鱼腹，并按需要锁住不允许移动的轨道。先用预览核对影响的轨道。两条轨道都锁定时，岛式站台填充绘制区间内的轨道间空隙，两侧保留设定的距轨道中心净距，其余设计参数无需调整。
- 智能填充可以在道路围合处填充用地、生成建筑，也可以按范围散布设施。先缩放到街区、设置图层和排除项，再预览实际边界。设施散布会记录覆盖范围，可在扩建后对新增区域补散。
- 要绘制严谨的线路线形，请见[工程绘制教程](ENGINEERING-TOOL.md)。

### 4. 从平面地图扩展到星球

1. 新建星球，在球体、墨卡托、北极和南极视图之间切换。将已有平面项目导入并为其指定摆放位置。
2. 启动区域编辑，框选区域并确认，可使用平面编辑的大部分工具。选择“保存编辑”把修改写回星球。要独立交付小区域，可截取成平面项目。
3. 导出前选择地图范围。选取墨卡托全图时，两极超出投影有效纬度。桌面端可导入含高程波段的 GeoTIFF，设定等高距以生成等高线，或按地理范围导出 GeoTIFF。

### 5. 载入 OGF 数据与导出 OSM

1. “文件 → 载入 OGF 数据…”用与 JOSM 下载相同的框选手势。地图已有经纬度范围时，点“在地图上框选区域”再在图上拖动即可，按 Esc 或关闭对话框取消；也可直接填写西、东经度和南、北纬度。当前地图还没有范围时按钮不可用，先直接填经纬度载入一次。单次上限 0.25 平方度，超出时服务器会拒绝请求。
2. 选“合并到当前地图”会把数据放到与经纬度对应的位置，一次撤回即可整体撤销。选“新建地图”会先确认已保存，再按该范围的实际米制尺寸建立新地图，并记住它的经纬度范围。
3. 标签映射到 OFMP 图层：highway=residential 进居住区道路，building=* 进建筑，符合面条件的闭合线按面绘制，多面关系拆成面带内环孔洞。没有对应图层的标签落到通用自定义图层，原始标签仍完整保留在对象上。
4. 带经纬度范围的地图可用“文件 → 导出 OSM…”写回。坐标按当前范围换算回 WGS84，共享节点去重、面自动闭合、孔洞写成多面关系，桥梁、隧道与站台语义保留。没有地理范围的项目该命令为灰色。

### 6. 保存、检查与恢复

先通过独立的“检查地图”功能定位问题，再决定是否使用自动修复。修改复杂对象前可创建版本快照。撤回和重做按编辑事务恢复。Android 使用设备内存档库管理项目，需要在系统文件管理器或另一设备使用时，先导出存档。

## English

### 1. Draw your first map

1. Create a planar map from the home screen and set its name and canvas size. Planar coordinates are in metres. A single neighbourhood is a good starting point.
2. Open the left sidebar and choose Residential Road under Roads. On desktop, press Tab to draw, click to place each node, then press Enter to finish. On Android, tap Draw in the bottom bar. Touch and drag to preview the node and snapping, then lift your finger to place it. Freehand mode samples points as you drag. The drawing bar lets you undo or redo nodes, finish, or cancel.
3. Choose a land-use layer and draw a closed area around a block. Buildings, land use and water have separate editable geometry. Select an object, then use the desktop inspector or context menu, or the Android floating bar and More menu. You can set its name, insert nodes, change layers or mark sections of a path.
4. Save as .ofmp. Use Export image to make a PNG or SVG and select the zoom and layers for the result. The chosen scale controls map appearance. Open the .ofmp file to continue editing.

On desktop, use the wheel to zoom and middle-button drag to pan. The default shortcuts are Shift+Space for object search and Space for layer search. Both can be reassigned in the shortcut settings. If they share a shortcut, layer search takes priority. On Android, pinch or drag with two fingers. In Measure, tap to add one vertex, or drag to preview and lift to add one vertex at the release point. Hold the left sidebar handle to slide-select a category and layer. The list scrolls while you hold near its top or bottom edge. Change the interface language in Project Settings. The gear on Android home also opens settings.

### 2. Layers, styles and labels

Layers classify objects, each of which has its own geometry and properties. Use visibility, locking and opacity in the sidebar to manage your workspace. Layer Style changes one layer. Category Style applies common settings across a category. Choose OSM, Gray, Bright or Dark to change the map's appearance.

For example, set a park's global fill to pale green, then add a 15–17 zoom rule changing just fill opacity. Both integer endpoints cover their full zoom levels, so the rule applies at 15 ≤ z < 18. Omitted properties inherit global settings. Overlapping rules apply in list order, with the last value for any repeated property taking precedence. The editor offers controls appropriate for lines, areas, points and labels. Import an SVG for a custom icon or pattern. Where applicable, set icon zoom and minimum area, text halos or collision priority, and check them at several zooms.

Type an object name or choose a suggestion from the place-name generator. Place layers also support administrative relations. Use label collision priority to favour important labels. Enable object-level priority on the layer when individual labels need their own ranking.

### 3. Roads, railways and smart fill

- Draw on a road layer and enable Compound Road to create carriageways, frontage roads, sidewalks or cycleways from the centreline. Edit the cross section in object settings and mark bridge, tunnel or ground sections with the section tools. Join, Break and Reverse help maintain the network.
- Use Parallel to generate offset geometry from the last selected path or area. Choose left, centre or right. Use Turnout to preview and confirm the connection between tracks. For a platform, choose side or island and straight or fish-belly, then lock any track that must stay fixed. Check the affected tracks in the preview. When both tracks are locked, an island platform fills the gap along the drawn interval, leaving the specified clearance from each track centre. No adjustment to the other design parameters is needed.
- Smart Fill can fill a block with land use, generate buildings or scatter facilities. Zoom into a block, set the target layer and exclusions, then inspect the preview and boundaries. Facility scattering records coverage, so later runs can target areas added after an expansion.
- For precise line geometry, see the [engineering tutorial](ENGINEERING-TOOL.md).

### 4. Bring a planar map onto a planet

1. Create a planet and switch between Globe, Mercator, North Pole and South Pole. Import an existing planar project and choose where to place it.
2. Start region editing, select and confirm an area, and use the planar editing tools. Save edits to write back to the planet. To deliver a region separately, crop it to a planar project.
3. Choose the export extent. Whole-planet Mercator omits the poles beyond the projection's latitude limit. On desktop, import a GeoTIFF with an elevation band and set the contour interval, or export a georeferenced GeoTIFF.

### 5. Load OGF data and export OSM

1. File → Load OGF data… uses the same box gesture as downloading in JOSM. When the map already has a geographic extent, press Pick area on the map and drag; press Esc or close the dialog to cancel. You can also type the west, east, south and north edges. Without an extent the picker stays disabled, so type the coordinates for the first download. One request covers at most 0.25 square degrees; larger boxes are refused by the server.
2. Merge into current map places the download at its matching longitude and latitude, and a single undo removes it. New map confirms any unsaved changes, then builds a separate planar map at the true metre size of that box and remembers its geographic extent.
3. Tags map onto OFMP layers: highway=residential becomes a residential road, building=* becomes a building, closed ways that read as areas are drawn as areas, and multipolygon relations become areas with inner rings for holes. Tags without a matching layer land on the generic custom layers, and every original tag is still kept on the object.
4. A map with a geographic extent can be written back with File → Export OSM…. Coordinates are converted to WGS84 for the current extent, shared vertices are deduplicated, areas are closed, holes become multipolygon relations, and bridge, tunnel and platform semantics are preserved. The command is disabled for projects without bounds.

### 6. Save, inspect and recover

Open the separate Map Check tool to locate issues before applying any automatic fixes. Create a version snapshot before complex changes. Undo and redo restore editing transactions. Android manages projects in its on-device library. Export a project before copying it through the system file manager or opening it on another device.
