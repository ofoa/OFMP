# 地图工具手册 · Map Tool Reference

[快速入门 / Getting started](USER-GUIDE.md) · [工程工具与求解 / Engineering and geometry](ENGINEERING-TOOL.md)

桌面端的命令可从工具栏、菜单或右键菜单进入。移动端从底部工具组或选中对象后的浮动栏进入。浮动栏齿轮打开当前工具的高级设置。以下示例都可以用新建平面地图练习。

On desktop, use the toolbar, menus or context menus. On Android, use the bottom tool groups or the floating bar that appears after selecting an object. Its gear opens the current tool’s advanced settings. You can follow the examples in a new planar map.

## 平移与缩放视图 · Pan and Zoom

桌面端按住中键平移，滚轮以指针所在位置为参照缩放。移动端双指同向拖动平移，捏合缩放。找不到画布时使用适合画布命令；需要改变画布实际尺寸时使用项目设置，视图缩放只改变观察比例。

Drag with the middle button to pan on desktop and use the wheel to zoom around the pointer. Drag two fingers together to pan on Android or pinch to zoom. Use Fit Canvas to return to the drawing. To change the document’s actual dimensions, use Project Settings.

## 选择与追加选择 · Select and add to selection

先用选择工具点一个对象，再点对象上的节点切换到节点操作。桌面端按项目配置的追加选择键点选，移动端打开底部的追加选择开关。要选叠在另一对象下面的线，先隐藏上层，或在其未被覆盖的位置点选。锁定图层可保留视觉参照，同时避免误改。

Use Select to pick a feature, then pick its handles for node operations. Hold the configured additive selection modifier on desktop or toggle Add Selection on Android. To pick an overlapping line, hide the upper layer or select the exposed portion. Lock a layer to keep it visible while protecting it from edits.

## 框选与全选 · Box Select and Select All

在框选设置中选择形状、对象或节点范围，再拖出选择区域。全选也使用框选范围设置。先锁定不参与的图层，可在改造街区时只选到目标对象和节点。

Choose the shape and object or node scope in Box Select settings, then drag out a region. Select All also follows the selection scope. Lock unrelated layers before selecting a block for editing.

## 绘制对象 · Draw

选好图层后进入绘制。点和文字图层使用落点定位，文字可通过文本框编辑。线路依次落节点后确认，面在确认时闭合。桌面端移动指针预览，移动端滑动预览并松手落点。移动端切到手绘后，一次拖动可采样一串节点。用绘制栏的撤回和重做修正本次草稿。

Choose the layer first. Place a point or text object at a location and edit text in its text box. Place a sequence of nodes for a line or area. Confirm to finish, which closes an area’s boundary. Preview with the desktop pointer or slide and lift on Android. In Freehand, a drag samples a sequence of nodes. Use the drawing bar’s undo and redo for the current draft.

## 继续绘制 · Continue Drawing

选中未闭合线路并进入绘制，使用高亮起点或终点接续。选另一处空白位置可开始独立路径。接续后检查原线路的名称、方向和衔接处形状。

Select an open path and enter Draw. Pick a highlighted endpoint to extend the path, or start a separate path elsewhere. After extending, check the original name, direction and shape at the join.

## 吸附 · Snapping

打开吸附后，先观察当前指示的节点、线段或其他几何位置，再落点。项目设置中的“选择与吸附”控制候选和吸附偏好。已有桥面上下重叠时应先看指示位置，必要时暂时关闭吸附。

Enable snapping and check the indicated node, segment or other target before placing a point. Selection and Snapping in Project Settings controls target preferences. Where bridge decks overlap, inspect the target or temporarily disable snapping.

## 正交与定向 · Orthogonal Drawing and Direction

打开正交后，根据参考方向沿轴绘制。可重新选取正交方向，让建筑边与倾斜的街网对齐。桌面端可在绘制时查看定向控制，移动端打开正交后从绘制栏选取方向。

Enable Orthogonal Drawing to place edges along axes based on a reference direction. Pick a new direction to align a footprint with a rotated street grid. Use the drawing controls on desktop or the direction button in the Android drawing bar.

## 插入节点 · Insert Node

选中路径，启动插入节点。桌面端在路径上选择位置。移动端点击画面添加最接近的一点，或拖动观察预览，松手确定位置。插入后可移动新节点并检查相邻区段。

Select a path and enter Insert Node. Pick a position on the desktop path. On Android, tap to insert the nearest point on the selected path, or drag to preview and lift to insert. Move the new node and inspect neighbouring sections as needed.

## 删除节点与对象 · Delete Nodes and Objects

选中节点后使用节点操作栏或菜单删除。选中对象后删除则移除整个对象。对闭合面删点前注意轮廓至少需要三个有效顶点，对连接道路删点后检查是否仍然连通。

Choose nodes and use the node toolbar or menu to delete them. Deleting a selected feature removes the whole feature. A closed area needs at least three valid vertices. Check connectivity after removing nodes from joined roads.

## 合并与连接 · Merge and Join

先选中应汇合的节点或应接续的线路，再使用相应的合并操作。不可合并时检查选择类型、端点位置和线路属性。操作后核对方向和编号，尤其是只允许单向行驶的线路。

Select the nodes to merge or the paths to join, then choose the corresponding command. If unavailable, check selection type, endpoints and path properties. Inspect direction and route numbers afterward, especially for one-way roads.

## 断开节点 · Disconnect Nodes

选共享节点再断开，以解除几何连接，便于分别移动道路。断开后可先拖开一点确认两段不再联动，再放回需要的位置。

Select a shared node and disconnect it so connected paths can be edited separately. Move one endpoint slightly to check that the other stays put, then position it where needed.

## 复制、剪切和粘贴 · Copy, Cut and Paste

选对象或符合条件的节点后复制或剪切。普通粘贴用于摆放，粘贴到原位置适合把同一几何转到另一存档或在相同坐标复用。移动端在相应编辑状态长按画布打开粘贴菜单。

Copy or cut selected objects or eligible nodes. Paste for interactive positioning, or use Paste in Place to retain the source coordinates in a compatible project. On Android, hold the canvas in a compatible editing mode to open the paste menu.

## 更换图层 · Change Layer

选中对象后从菜单进入更换图层，选择兼容类型的目标层。移动端打开左侧图层选择栏。把道路换成其他等级后应检查默认宽度、编号和名称是否符合所需表现。

Select features and choose Change Layer, then pick a compatible destination layer. On Android this opens the left layer picker. After moving a road to a different class, inspect width, route number and name.

## 升高和降低线路 · Raise and Lower a Path

选中线路，用升高或降低控制相交线路的相对高度。完成后在交叉处检查绘制顺序。若还要按桥梁、隧道样式渲染，另外标注实际区段。

Select a path and use Raise or Lower to change its relative level at crossings. Inspect the crossing afterwards. Mark the actual bridge or tunnel span as well when its appearance should follow structural styling.

## 反转线路 · Reverse a Path

选中线路后执行反转，让终点成为起点。单向道路反转后检查箭头方向，带辅路的道路检查左右定义和接入端。

Select a line and reverse it to exchange its ends. Check the arrow on a one-way road and the side and attachment of any frontage roads.

## 桥梁、隧道和地面区段 · Bridge, Tunnel and Ground Sections

先选目标路径，再沿它指定两个端点，预览并确认所需区段。地面区段用于把选定范围恢复为地面。移动端还可按住起点拖到终点。缩放后检查区段是否越过预期交点。

Select the target path first, then specify two locations along it. Review and confirm the section. Use Ground to restore the marked span to ground styling. On Android you can also drag between endpoints. Zoom in to check section limits at crossings.

## 复合道路与辅路区段 · Compound Roads and Frontage Sections

选中道路，在属性中启用复合道路。先设主路宽度，再按左右侧启用辅路、人行道、自行车道。若某侧只需要一小段辅路，在对应区段操作中标出开始和结束位置。核对道路的方向，左右以路径方向为准。

Enable Compound Road in the selected road’s properties. Set the main carriageway width first, then enable side-specific frontage roads, footways or cycleways. Mark the beginning and end with the frontage section tool when a side feature should cover only part of the road. Left and right follow path direction.

## 接入道 · Road Join

打开道路工具中的接入道，按预览选择接入位置和方向，调整控制尺寸后确认。例：让支路平顺接入主路，在确认前检查端点所在的一侧及合流方向。

Open Road Join from the road tools, choose an attachment and direction with the preview, then adjust the available dimensions and confirm. For a branch entering a main road, check the side of both contacts and the direction of travel.

## 渠化道 · Channelised Connector

用渠化道为交叉口建立单独的连接线。根据道路的行进方向放置两端，查看预览是否留出适当的空间，再确认。建议在近景核对主路与支线的接点。

Use the channelised connector to create a separate route through an intersection. Place the two ends along the direction of travel, review the available space, then confirm. Inspect the contacts at a close zoom.

## 环岛与圆形绘制 · Roundabouts and Circular Drawing

先选择支持该几何的目标图层，再定圆心和半径。移动端可从圆心拖出半径，也可点击圆心后再点击或滑动确定半径。要创建道路环岛时选择道路；在其他适用图层中可用于画圆。

Choose a destination layer that supports the geometry, then set the centre and radius. On Android, drag from the centre or tap the centre and then tap or slide to set the radius. Choose a road layer for a roundabout, or another compatible layer to draw a circle.

## 生成复线 · Parallel Geometry

选择源路径，打开生成复线，按需要选左侧、中间或右侧并设置间距。左右以源路径方向判断。确认后检查平行线在急弯、桥头和隧道口的几何与区段。

Select the source path, open Parallel Geometry, set left, centre or right and specify the spacing. Sides follow the source direction. After confirming, check the geometry and structure limits at tight bends, bridge ends and tunnel portals.

## 生成道岔 · Turnout

进入道岔工具，选择要连接的轨道，再预览接入点。可用道岔号和半径设置控制线形。移动端点击或拖动后，从预览浮动栏切换方向或确认。确认前沿两条轨道检查接入方向。

Open Turnout, choose the tracks and preview the connection. Use the turnout number and radius controls to shape it. On Android, tap or drag, then reverse direction or confirm in the preview bar. Check the approach direction along both tracks before confirming.

## 绘制站台 · Platform

沿单条轨道使用侧式站台，在两条轨道之间使用岛式站台。先选直线或鱼腹样式、宽度或最大宽度，以及距轨道中心的距离，再标出长度。锁定应保持原位的轨道。两侧都锁定时，岛式工具按两轨间隙和设定净距构造轮廓。确认前查看是否只涉及临近轨道。

Use a side platform along one track or an island platform between two. Set the straight or tapered footprint, width or maximum width and clearance from the track centre, then mark the length. Lock tracks that must stay fixed. With both tracks locked, the island shape follows the gap and specified clearance. Review the affected tracks before confirming.

## 真实铁路线形 · Fit Railway Alignment

选择需要拟合的线路，打开真实铁路线形并查看拟合预览。拟合使用直线、圆弧和适用的缓和曲线。对比原线路和拟合结果的接点、偏差及急弯；要求局部经过精确位置时，可分段拟合并通过工程参考元素调整。生成工程参考线后，检查缓和段和相邻参考元素的连接。

Select the line to fit and inspect the alignment preview. The fitting uses tangents, circular arcs and applicable transitions. Compare contacts, offsets and tight bends against the original. Fit sections separately and adjust the engineering guides when a local contact must be exact. After creating guides, inspect the transition links.

## 简化节点 · Simplify Nodes

选路径或节点范围，给出最大允许偏差，预览后确认。用较小的偏差保留码头折角、建筑轮廓等细节。操作后核对相接线路、短边及孔洞。

Select paths or a range of nodes, set the maximum deviation and review the result. Use a small tolerance to retain details such as pier corners and building edges. Check joins, short edges and holes afterwards.

## 平滑线形 · Smooth Geometry

先选对象或节点再打开平滑工具。可用自动简化和简化偏差控制平滑后生成的节点数。例：从手绘道路去除锯齿时，先只处理弯曲段，并检查已有交叉口是否仍接得上。

Select a feature or its nodes before opening Smooth Geometry. Automatic simplification and its tolerance help control the number of resulting nodes. To soften a freehand road, begin with the curved portion and check that junctions still connect.

## 面布尔运算 · Area Boolean Operations

选中相交或相邻的面，再选并集、交集或差集等所需结果。做差前检查选择顺序和哪个面被扣除。例：用差集从一片广场扣出建筑轮廓。确认后检查接缝和孔洞。

Select overlapping or adjacent areas, then choose the required operation, such as union, intersection or difference. Check operand order before subtracting. For example, subtract a footprint from a plaza and inspect the resulting joins and holes.

## 绘制孔洞 · Draw a Hole

选择要开孔的面，进入绘制孔洞，在该面内画一条闭合轮廓。例：在公园中为一片水域留空。孔洞随宿主面一起选择和编辑，可以有独立的边界节点。

Select the parent area and draw a closed ring inside it. For example, leave space for a lake within a park. The hole is selected with its parent and has its own boundary nodes.

## 自由变换 · Free Transform

选中对象后打开自由变换。拖动选框内部平移，用边或角手柄调整尺寸，用旋转手柄改变朝向。先看选框和对象是否一起移动，再确认或取消。

Select the objects and enter Free Transform. Drag inside the box to move, drag a side or corner handle to resize, or use the rotation handle. Check that the box follows the feature, then confirm or cancel.

## 移动 · Move

输入相对位移。平面编辑通常用 X/Y 米制位移，星球使用当前界面提供的地理位移量。要沿道路移动一组对象，先保持选择组完整，再输入偏移量。

Enter a relative offset. Planar editing typically uses X/Y in metres. In planet mode use the geographic offset fields shown by the tool. Keep the full group selected when moving several objects together.

## 移动到 · Move To

使用目标坐标精确定位。选择对象后核对工具使用的参考点，再输入平面坐标或经纬度。适合把底图对到已知位置。

Use target coordinates for precise placement. Check the selection anchor before entering planar coordinates or longitude and latitude. This is useful for positioning a reference image at a known location.

## 缩放 · Scale

输入水平、垂直比例；需要保持形状时开启宽高比例联动。以百分比表示时，100% 表示原尺寸。对校准好的底图缩放前可先复制一份。

Enter horizontal and vertical scale. Link the axes to preserve proportions. A value of 100% retains the current size. Consider duplicating a calibrated reference image before scaling.

## 旋转 · Rotate

输入所需旋转角度并检查预览。定位点至关重要时，旋转后可用“移动到”重新对准。

Enter the rotation angle and inspect the result. When a reference point must stay exact, use Move To to align it after rotating.

## 错切 · Skew

沿横向或纵向改变对象斜度。可用于校正参考几何的一侧偏斜。应用后核对平行边和对象位置。

Change the horizontal or vertical skew. Use it to correct a slanted edge in reference geometry. Check the parallel edges and placement after applying.

## 水平和垂直翻转 · Flip Horizontally or Vertically

用水平翻转换左右，用垂直翻转换上下。复合道路和图像翻转后检查左右结构、文字或方向标记是否符合预期。

Flip horizontally to swap left and right, or vertically to swap top and bottom. After flipping a compound road or image, check its side-specific structures, text or orientation marks.

## 裁剪图片 · Crop Image

解锁并选择图片，再进入裁剪。选择宽高比或自由比例，调整边框后确认。地图参照对齐完成后可重新锁定图片。

Unlock and select the image, then choose Crop. Set a ratio or use free proportions, adjust the bounds and confirm. Lock the reference image again after aligning it.

## 填充用地 · Fill Land Use

选择用地图层，打开智能填充后点需要的街区。按需要设置忽略低等级道路、忽略隧道、排除建筑或既有用地。查看预览是否与道路包围范围一致，特别是狭窄入口、建筑转角及临水边。

Choose a land-use layer and pick the block in Smart Fill. Set whether to ignore minor roads or tunnels and whether to exclude buildings or existing land use. Inspect the preview against the road enclosure, especially at narrow entrances, building corners and waterfronts.

## 生成建筑 · Generate Buildings

生成方式有五种。街区内生成使用道路围合范围，用地内生成使用选中的地块，绘制一个面则由用户手工限定范围。沿线生成时画一条基准线，调整风格、平均占地、间距及大小和形状相似度，选长边垂直、短边垂直或模板朝向。生成单个建筑时可开启“按空地匹配模板”以利用附近边界，并设置与既有建筑的间距。街区生成如遇大面积区域，可用城市边缘阈值和进深、长度控制沿街生成的范围。生成后检查既有建筑、道路退距和密度。

There are five methods. Generate inside a street block, within an existing land-use area, or inside a boundary you draw. For buildings along a line, draw a guide, set style, average footprint, spacing and size and shape similarity, then choose long-edge perpendicular, short-edge perpendicular or template orientation. For a single building, enable vacant-space template matching to use nearby boundaries and choose clearance from existing buildings. For large blocks, use the urban-edge area threshold, depth and length to control roadside generation. Inspect collisions, setbacks and density.

## 散布设施 · Scatter Amenities

选设施类型和散布范围，预览后执行。若希望给扩建区域补散，使用未散布范围并检查覆盖记录。可先在一个小区试散，核对设施密度及是否落在适当的道路或建筑附近。

Choose the amenity type and coverage, then preview and run. When extending a built-up area, use the unscattered scope and inspect the coverage record. Try a small neighbourhood first and check density and placement relative to roads or buildings.

## 测量 · Measure

进入测量后依次添加节点。移动端每次点击或拖动后松手添加一个节点，拖动中可看预览。折线路径可用来测量绕行距离。结束测量后退出工具，地图对象不会被创建。

Enter Measure and add points in order. On Android, tap or drag and lift to add one point, with a preview during the drag. Use a polyline to measure a route around a bend. Exit Measure when done. Measurements create no map features.

## 搜索图层 · Search Layers

输入图层名并确认匹配项，以切到对应绘制图层。桌面默认 Space；若要用 Shift+Space，在快捷键设置中给“搜索图层”录入，必要时为“搜索对象”另设一个不同的快捷键。录入后按实际组合键检查。

Enter a layer name and confirm a match to switch the drawing layer. The desktop default is Space. To use Shift+Space, record it for Search Layers in Shortcut Settings and give Search Objects a distinct shortcut if needed. Verify by pressing the chord in the editor.

## 搜索对象 · Search Objects

输入现有对象的名称，选择结果后定位。多个街道同名时可结合预览判断。桌面默认 Shift+Space，可在快捷键设置更改。

Search by an existing feature name and select a result to locate it. Use the preview to distinguish streets with the same name. The desktop default is Shift+Space and can be reassigned.

## 图层样式与类别样式 · Layer and Category Style

图层样式改一个层，类别样式批量改同组层。先设常用全局值，再用显示级别改例外。例：让学校从 z16 显示，并在 z16–17 降低文字字号，z18 恢复全局字号。规则可重叠，同一个属性以后列的规则为准。预览时同时检查端点附近的分数缩放级别。

Layer Style edits one layer. Category Style applies changes across a group. Set shared appearance globally and use zoom rules for exceptions. For example, show schools from z16, use smaller labels at z16–17 and return to the global size at z18. Overlapping rules apply in order, with the last value taking precedence. Check fractional zooms near rule boundaries.

## 设置名称与地名生成器 · Set Name and Generate Place Names

选中对象后打开名称入口并直接输入，或从生成器选一个候选。先选择语言和来源，中日语可按可用的名称类型进一步筛选。给对象命名后检查地图上实际显示的字号和避让位置。

Open the name field for a selected object and type a name or pick a generated suggestion. Choose a language and source first. Chinese and Japanese offer a name-type filter where applicable. After naming a feature, check its label size and placement on the map.

## 设置行政关系 · Set Administrative Relations

先选地名，再进入行政关系，在地图上选择相应的辖区或地名并确认。移动端浮动栏中的撤回、重做用于当前设置过程。完成后抽查相邻社区是否仍归属各自的区域。

Select a place label, enter Administrative Relations and pick the relevant area or label on the map. Confirm afterwards. The Android floating bar’s undo and redo apply to the current operation. Check neighbouring communities’ assignments after the edit.

## 绘制行政区划 · Draw Administrative Boundaries

从目标地名进入绘制行政区划，依次绘出边界。应检查边界闭合情况并确认所选地名对应正确的区划。

Start Draw Administrative Boundary from the target place label and trace the boundary. Check closure and confirm that the selected label belongs to the intended area.

## 导入素材 · Import Assets

按素材类型选择导入入口。使用图像或 SVG 作底图时，先确认单位、放置位置和尺寸，再锁定。导入另一幅平面地图到星球时，在放置界面核对经纬度和定位点。

Choose the import command for the asset type. For an image or SVG reference, check units, placement and size before locking it. When bringing a planar project onto a planet, verify longitude, latitude and the placement anchor.

## 导出图片与存档 · Export Images and Projects

存档用于保留可编辑数据。导出图片时选格式、显示级别和图层，星球还需选择地理范围。线描 SVG 便于在矢量软件中按图层编辑。移动端可导出文件，支持的位图格式还可保存到系统相册。

Use a project file to retain editable data. For image export, select the format, zoom and layers. In planet mode, also choose a geographic extent. Linework SVG is useful for editing layers in a vector editor. Android can export a file or save supported raster formats to the photo gallery.

## 星球截取与区域编辑 · Planet Extraction and Regional Editing

先切到合适的投影，框选范围并确认。区域编辑后用“保存编辑”写回；需要独立文件时使用截取平面地图。写回前检查编辑范围内的对象与边缘衔接。

Choose a suitable projection, select a region and confirm. Save the regional edit to write changes back. Use planar extraction when you need a separate map. Check features and connections at the region boundary before saving.

## 地形导入与导出 · Import and Export Terrain

在支持的地形导入界面选择含高程波段的 GeoTIFF，设定等高距后生成等高线。导入相邻块时宜用相同等高距。导出支持地理范围的地形数据时，核对范围和坐标信息。

In the terrain importer, choose a GeoTIFF with elevation data and set the contour interval. Use the same contour interval for adjacent tiles. For georeferenced terrain exports, verify the extent and coordinate information.

## 城市统计 · City Statistics

平面地图中打开「工具 → 城市统计」，Android 在项目设置的「地图」页。默认统计整个画布。要查看某个行政区，先把地名与闭合边界关联起来，再从统计范围中选择。打开工具前选中该地名可直接查看该区。编辑后重新打开面板以刷新数据，使用「导出 CSV」保存当前范围的结果。

- 统计包含隐藏图层。范围内的道路、轨道和面按边界裁切，飞地计入，孔洞扣除。恰好位于边界上的站点与线段计入该区，相邻区结果不宜直接相加。
- 路网长度包括步道和自行车道，复合道路按源线计，机场跑道和滑行道除外。轨道长度按绘制的轨道线累计，包含在建及停用线路。站点按点对象计数。
- 建筑只要在范围内有正面积就计一栋。建筑占地与各类用地按对象求和，同类面重叠可能重复计入。人口仅读取所选行政区地名的「人口」字段，不累加下级地名。全图和未填人口时显示「—」，CSV 对应单元格留空。

On a planar map open **Tools → City statistics** (Android: project settings → Map). Choose the canvas or a place linked to closed administrative boundaries. Preselect the place to open its district directly. Reopen after edits to recalculate, then export the current scope to CSV.

- All layers count, including hidden ones. Lines and polygons are clipped to the scope, including islands and excluding holes. Stops and lines on a shared boundary count in both districts.
- Roads include walking and cycling paths. Compound roads count by source line. Runways and taxiways are excluded. Track length includes tracks under construction and disused tracks. Stops count as individual points.
- Each building with positive area inside the scope counts once. Footprints and land use sum individual polygons, so overlaps may count twice. Population uses only the selected place's recorded value. Missing values and canvas population appear as a dash and export as empty cells.

## 地图检查 · Map Check

从独立的检查入口运行，选择一项在地图上定位。先核对该要素以及参与相交或关联的另一个要素，再执行自动修复。复杂道路和区段修复后应放大检查。

Run the standalone Map Check and choose an issue to locate it. Review the feature and any connected or overlapping feature before applying an automatic fix. Zoom in to inspect complex roads and sections afterwards.

## 历史记录与撤回重做 · History, Undo and Redo

用撤回和重做在编辑事务之间移动，也可从历史记录跳到某一步。绘制工具里的节点撤回作用于草稿。回到历史状态后继续编辑，会从该状态开始新的编辑序列。

Use Undo and Redo to move between edit transactions, or jump to a step in History. Node undo in a drawing tool applies to its draft. Editing after returning to an earlier state starts a new edit sequence from that point.

## 版本快照 · Version Snapshots

对街区重绘、批量改样式或大范围导入前可建一份快照。恢复前先看快照名称和时间，以免混淆多个相近版本。

Create a snapshot before rebuilding a neighbourhood, changing styles in bulk or importing a large area. Check the snapshot name and time before restoring it.

## 地名库 · Place Name Library

用独立的地名库管理可复用的名称。批量命名时可先整理候选，再在对象名称入口用地名生成器选择合适的名称。

Use the standalone Place Name Library to manage reusable names. For a naming session, organise candidates first and use the generator in an object’s name editor to choose a suitable name.
