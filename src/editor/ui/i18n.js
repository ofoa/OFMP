import { BASE_CATEGORIES } from '../model/catalog.js';

const translations = new Map(Object.entries({
  '手绘草图转面': 'Sketch to Area', '手绘': 'Sketch', '手绘选项': 'Sketch options',
  '手绘位图并生成面或闭合线': 'Draw a bitmap sketch and create areas or closed lines',
  '铅笔': 'Pencil', '橡皮': 'Eraser', '选区': 'Selection', '草图填充': 'Sketch Fill',
  '草图选区': 'Sketch Selection', '生成面': 'Generate Area', '退出手绘': 'Exit Sketch',
  '确认生成': 'Confirm generation', '取消生成': 'Cancel generation',
  '草图像素大小 / m': 'Sketch pixel size / m', '笔刷大小 / px': 'Brush size / px',
  '手绘不透明度 / %': 'Sketch opacity / %',
  '笔刷形状': 'Brush shape', '擦除整个相连区域': 'Erase the entire connected region',
  '自由选区': 'Freeform selection', '取消选区': 'Clear selection', '擦除选区内草图': 'Erase inside selection',
  '选区形状': 'Selection shape', '矩形选区': 'Rectangle', '相连像素': 'Connected pixels',
  '选区操作': 'Selection mode', '替换选区': 'Replace selection', '增加选区': 'Add to selection', '减少选区': 'Subtract from selection',
  '填充选区': 'Fill selection',
  '相连': 'Connected', '矩形': 'Rectangle', '自由': 'Freeform', '局部擦除': 'Erase brush strokes',
  '替换': 'Replace', '增加': 'Add', '减少': 'Subtract',
  '点击封闭区域填充。也可先划定选区。': 'Click an enclosed region to fill it. You can also draw a selection first.',
  '请选择封闭区域或先划定选区': 'Choose an enclosed region or draw a selection first',
  '请先划定选区': 'Draw a selection first', '填充范围': 'Fill scope',
  '相连空白区域': 'Connected empty region', '整个选区': 'Entire selection',
  '选择一个面': 'Select an area', '拟合精度 / m': 'Fitting tolerance / m',
  '请选择线图层或面图层': 'Select a line or area layer', '生成图层已锁定': 'The output layer is locked',
  '无法生成有效轮廓': 'Could not generate a valid outline', '编辑手绘草图': 'Edit bitmap sketch',
  '从草图生成路径': 'Generate paths from sketch',
  '点击插入节点，优先使用选中路径': 'Click to insert a node, preferring the selected path',
  '将所选线路的端点合并连接': 'Join the endpoints of the selected paths',
  '在选中节点处拆开线路': 'Break paths at the selected nodes',
  '将所选单向支路平滑接入目标路径': 'Connect the selected one-way branch smoothly to the target path',
  '为所选单向路径生成渠化道': 'Create channelized lanes for the selected one-way path',
  '绘制环岛并连接周边道路': 'Draw a roundabout and connect nearby roads',
  '使用参考线和缓和曲线构建道路或铁路': 'Build roads or railways using reference lines and transition curves',
  '为路径生成等距复线': 'Create an equidistant parallel path',
  '在相邻股道之间生成道岔': 'Create a turnout between adjacent tracks',
  '沿铁路绘制站台并调整站场线间距': 'Draw a platform along tracks and adjust their spacing',
  '填充街区用地或生成建筑': 'Fill land or generate buildings within a block',
  '沿首段方向及其垂线正交绘制': 'Draw orthogonally along the first segment and its perpendicular',
  '测量路径长度、分段距离与封闭区域面积': 'Measure path length, segment distances and enclosed area',
  '缩放并居中显示整个画布': 'Zoom and centre the entire canvas',
  '圆画法': 'Circle construction method', '圆弧画法': 'Arc construction method',
  '圆心、半径': 'Centre and radius', '三点定圆': 'Three points',
  '圆心、起点、端点': 'Centre, start and end', '起点、圆心、端点': 'Start, centre and end',
  '起点、端点、半径': 'Start, end and radius',
  '在两个参考元素之间生成平滑过渡曲线': 'Create a transition curve between two reference elements',
  '将所选连续参考元素生成为道路或铁路': 'Create a road or railway from selected connected reference elements',
  '宽度 / 米': 'Width / m', '高度 / 米': 'Height / m', '吸附节点': 'Snap to nodes',
  '对应': 'Corresponds to', '单位': 'Unit',
  '已从 GeoTIFF 读取地理比例。': 'Geographic scale read from the GeoTIFF.',
  '放置位置': 'Placement', '当前画面中央': 'Centre of current view', 'PDF 页面': 'PDF page',
  '当前画面左上角': 'Top left of current view', '画布左上角': 'Top left of canvas',
  '所选页面作为锁定底图导入。': 'The selected page will be imported as a locked basemap.',
  '导入后可直接选择 SVG 线条，复制、剪切或转移到地图图层。': 'After import, select SVG lines to copy, cut or move them to map layers.',
  '背景颜色': 'Background colour', '线颜色': 'Line colour',
  '历史状态缺少素材：': 'History state is missing an asset: ',
  '，停止回收': '; cleanup stopped',
  '历史审计进程异常退出：': 'History audit process exited unexpectedly: ',
  '历史缓存回收已跳过：': 'History cache cleanup was skipped: ',
  '历史节点引用无效': 'Invalid history node reference',
  '历史目录包含非普通文件，停止回收': 'History cleanup stopped because the history folder contains a non-regular file',
  '历史目录越界': 'The history folder is outside its allowed location',
  '历史目录为链接，停止回收': 'History cleanup stopped because the history folder is a link',
  '历史索引损坏，停止回收': 'History cleanup stopped because the history index is corrupt',
  '历史素材引用损坏，停止回收': 'History cleanup stopped because an asset reference is corrupt',
  '历史素材校验失败，停止回收': 'History cleanup stopped because an asset failed validation',
  '历史状态引用损坏，停止回收': 'History cleanup stopped because a state reference is corrupt',
  '历史状态损坏，停止回收': 'History cleanup stopped because a history state is corrupt',
  '历史审计目录不一致': 'History audit directory does not match',
  '历史记录在审计后改变，停止回收': 'History cleanup stopped because the history changed after the audit',
  '历史文件路径越界': 'The history file path is outside its allowed location',
  '待回收文件已改变': 'A file selected for cleanup has changed',
  '历史素材正在读取，延后回收': 'History cleanup was deferred while an asset is being read',
  'GeoTIFF 数据无效': 'Invalid GeoTIFF data',
  'GeoTIFF 缺少有效的地理比例信息': 'The GeoTIFF is missing valid geographic scale information',
  '暂不支持此 GeoTIFF 坐标单位：': 'Unsupported GeoTIFF coordinate unit: ',
  '地名库数据无效': 'Invalid place-name library data',
  '项目数据无效': 'Invalid project data',
  '剪贴板数据过大': 'Clipboard data is too large',
  '请选择OFMP项目文件': 'Select an OFMP project file',
  '目标文件已被其他项目替换，请使用另存为': 'The destination file has been replaced by another project; use Save As',
  '项目标识无效': 'Invalid project identifier',
  '版本数据无效': 'Invalid version data',
  '历史记录内容不完整': 'The history record is incomplete',
  '历史记录不能混入其他项目': 'History records cannot contain data from another project',
  '版本引用无效': 'Invalid version reference',
  '版本文件校验失败': 'Version file validation failed',
  '历史记录无效': 'Invalid history record',
  '历史素材无效': 'Invalid history asset',
  '历史记录版本不受支持': 'Unsupported history version',
  '请输入不超过 120 字的快照名称': 'Enter a snapshot name of at most 120 characters',
  '快照不存在': 'Snapshot does not exist',
  '生成建筑需要有效的位置': 'A valid location is required to generate a building.',
  '无法读取建筑风格模板': 'Could not read the building style templates.',
  '虚线偏移无效：': 'Invalid dash offset: ',
  '描边不透明度无效：': 'Invalid casing opacity: ',
  '导入方式': 'Import method',
  '项目已切换': 'The active project has changed.',
  '撤回': 'Undo',
  '以图片中心缩放。': 'Scale around the image centre.',
  '以图片中心旋转。': 'Rotate around the image centre.',
  '选择选项': 'Choose an option', '工程工具': 'Engineering tools',
  '高级设置': 'Advanced settings', '设置名称': 'Set name', '更多': 'More',
  '描边': 'Outline', '文字角度': 'Label angle', '字符宽度 / px': 'Character width / px', '字符高度 / px': 'Character height / px',
  'SVG 矢量图': 'SVG vector', 'PNG 位图': 'PNG image', 'JPG 位图': 'JPG image',
  'WebP 位图': 'WebP image', 'PDF 文档': 'PDF document', 'TIFF 位图': 'TIFF image',
  '普通地图': 'Normal map', '线描地图': 'Line drawing', '导出图层': 'Export layers',
  '地面 / 普通': 'Ground',
  '水面': 'Water surface',
  '设备上没有可导入的存档': 'No saved projects are available on this device',
  '已保存': 'Saved',
  '框选区域': 'Select an area',
  '路径绘制': 'Draw path',
  '滑动以预览': 'Drag to preview',
  '滑动以手绘': 'Drag to draw',
  '撤回节点': 'Undo node',
  '重做节点': 'Redo node',
  '翻转': 'Flip',
  '两侧': 'Both sides',
  '副线虚线序列（如 4 2）': 'Secondary line dash pattern (e.g. 4 2)',
  '添加桥梁外观属性': 'Add bridge appearance property',
  '添加隧道外观属性': 'Add tunnel appearance property',
  'PNG 纹理尺寸无效': 'Invalid PNG texture dimensions',
  '启用': 'Enabled', '水平': 'Horizontal', '垂直': 'Vertical',
  '以两个端点绘制参考线段': 'Draw a reference line between two points',
  '按所选画法绘制参考圆': 'Draw a reference circle using the selected method',
  '按所选画法绘制参考圆弧': 'Draw a reference arc using the selected method',
  '以相交参考线为边界裁去多余部分': 'Trim reference geometry at intersections',
  '用矩形区域选择参考元素': 'Select reference geometry in a rectangle',
  '逐点绘制直线、圆弧和缓和曲线': 'Draw lines, arcs, and transition curves point by point',
  '结束参考元素编辑，返回普通绘图': 'Exit engineering and return to the map',
  '请先选择参考线': 'Select reference lines first',
  '在地图上点击或拖动以插入节点': 'Tap or drag on the map to insert a node',
  '选取正交方向': 'Pick orthogonal direction', '已创建副本': 'Copy created',
  '选择与吸附': 'Selection and snapping',
  '对象操作': 'Object actions', '节点操作': 'Node actions', '地图工具': 'Map tools',
  '返回首页': 'Back to home', '设备上的存档': 'Projects on this device',
  '还没有存档': 'No saved projects yet', '导入存档': 'Import project', '导出存档': 'Export project',
  '导入素材': 'Import assets', '导出图片': 'Export image',
  '保存并退出': 'Save and exit', '不保存': 'Discard changes',
  '继续编辑': 'Keep editing',
  '删除存档': 'Delete project', '图层类别': 'Layer categories',
  '要保存当前存档并退出编辑吗？': 'Save this project and return home?',
  '读取或保存项目失败：': 'Could not read or save the project: ',
  ' · 恢复草稿': ' · Recovered draft', ' 副本': ' copy',
  '吸附距离必须为 2～40 像素': 'Snap distance must be between 2 and 40 pixels',
  '星球视图': 'Planet view', '导出星球地图': 'Export planet map', '导出范围': 'Export area',
  '在地图上框选区域': 'Select an area on the map', '输入经纬度范围': 'Enter geographic bounds',
  '全图（墨卡托投影）': 'Whole planet (Mercator)', '西经度': 'West longitude', '东经度': 'East longitude',
  '南纬度': 'South latitude', '北纬度': 'North latitude', '请输入有效的经纬度范围': 'Enter valid geographic bounds',
  'Enter 确认导出区域 · Esc 取消': 'Enter to confirm the export area · Esc to cancel',
  '导入地形': 'Import terrain', '导出地形': 'Export terrain', '导出地形…': 'Export terrain…',
  '导入地形…': 'Import terrain…', '请选择 GeoTIFF 地形文件': 'Select a terrain GeoTIFF file',
  '导入平面地图…': 'Import planar map…', '生成等高线': 'Generate contours', '作为底图': 'As a basemap',
  '导入素材…': 'Import assets…',
  '写回截取文件…': 'Apply edits from cropped file…',
  '等高距 / m': 'Contour interval / m', '每几条设为重要等高线': 'Major contour every',
  '高程转米系数': 'Elevation-to-metres factor', '高程图块': 'Elevation tile', '读取高程': 'Reading elevation',
  '等高线计算失败': 'Could not generate contours', '等高线参数无效': 'Invalid contour parameters',
  'GeoTIFF 高程数据不完整': 'Incomplete GeoTIFF elevation data',
  '地形 GeoTIFF 必须包含一个高程波段': 'Terrain GeoTIFF requires one elevation band',
  '等高距过小，无法为相邻像元之间的高差生成等高线': 'The contour interval is too small for the elevation difference between adjacent pixels',
  '缓和曲线控制方式': 'Transition curve control', '最大曲率变化率': 'Maximum rate of curvature change',
  '曲率变化率': 'Curvature rate', '缓和曲线长度': 'Transition length',
  '最大缓和曲线长度': 'Maximum transition curve length', '最大缓和曲线长度 / m': 'Maximum transition curve length / m',
  '最大缓和曲线长度应大于 0 米且不超过 1000000 米': 'Maximum transition curve length must be greater than 0 m and at most 1,000,000 m',
  '拟合结果超过最大缓和曲线长度': 'The fitted transition exceeds the maximum length',
  '智能道路未关联派生道路': 'Smart road has no linked derived roads',
  '地图编辑器': 'Map editor', '地图绘制器': 'Map editor', '本地创作 · 自由构建你的世界': 'Create locally · build your world',
  '新地图': 'New map', '新星球': 'New planet', '打开…': 'Open…', '最近文件': 'Recent files',
  '打开或保存的地图将显示在这里': 'Maps you open or save will appear here', '关闭': 'Close', '继续已恢复的项目': 'Continue recovered project',
  '新建': 'New', '打开': 'Open', '保存': 'Save', '另存为': 'Save As', '导出地图 ↗': 'Export Map ↗',
  '地图内容': 'Map contents', '＋ 导入': '+ Import', '搜索图层': 'Search layers', '离线工作空间': 'Offline workspace', '单位 · 米': 'Units · metres',
  '选择对象与节点，拖动进行编辑': 'Select objects or nodes and drag to edit', '在当前图层点击绘制，按住拖动可手绘线或面': 'Click to draw on the current layer; drag to sketch a line or area',
  '选择': 'Select', '绘制': 'Draw', '继续绘制': 'Continue drawing', '插入节点': 'Insert node', '删除节点': 'Delete node',
  '连接': 'Join', '断开': 'Break', '接入': 'Connect', '渠化': 'Channelized turn', '生成渠化道': 'Create channelized turn', '环岛': 'Roundabout',
  '工程': 'Engineering', '真实线形': 'Rail alignment', '复线': 'Parallel track', '道岔': 'Turnout', '站台': 'Platform', '填充': "Fill",
  '正交': 'Orthogonal', '测量': 'Measure', '适合画布': 'Fit canvas', '撤销上一步修改': 'Undo the last change', '恢复已撤销的修改': 'Redo the last change',
  '选择对象': "Select object", '选择对象以开始': 'Select an object to begin', '对象': 'Object', '样式': 'Style', '变换': 'Transform', '图层': 'Layers',
  '工具': 'Tools', '路口': 'Intersections', '属性': 'Properties', '道路': 'Roads', '交通路线': 'Transport routes', '水系': 'Water', '建筑': 'Buildings',
  '用地': 'Land use', '设施': 'Amenities', '特殊线条': 'Special lines', '自定义': 'Custom', '地名': 'Places', 'SVG': 'SVG',
  '点图层': 'Point layers', '线图层': 'Line layers', '面图层': 'Area layers', '其他': 'Other',
  '全部': 'All', '清除筛选': 'Clear filter', '图层筛选': 'Layer filter',
  '项目设置': 'Project settings', '地图': 'Map', '画布': 'Canvas', '界面': 'Interface', '选择功能': 'Selection',
  '界面与绘制': 'Interface & drawing', '绘制选项': 'Drawing options', '手绘路径精细度': 'Freehand detail',
  '更平滑': 'Smoother', '保留细节': 'Keep detail', '手绘路径精细度设置无效': 'Invalid freehand detail setting',
  '绘制时显示距离': 'Show distance while drawing', '绘制时显示方向角': 'Show bearing while drawing',
  '返回地图': 'Back to map', '项目': 'Project', '保存与导入导出': 'Save and share',
  '地图样式': 'Map style', 'OSM 默认样式': 'OSM default', '图层操作': 'Layer actions', '框选设置': 'Box selection settings',
  '完成测量': 'Finish measurement', '退出测量': 'Exit measurement',
  '测量对象': 'Measure objects', '取消测量对象': 'Stop measuring objects',
  '请选择可测量的对象或连续节点': 'Select measurable objects or consecutive nodes.',
  '地图显示': 'Map display', '渲染质量': 'Render quality', '渲染质量设置无效': 'Invalid render quality',
  '清晰': 'Sharp', '均衡': 'Balanced', '流畅': 'Fast',
  '半径框反向输入': 'Reverse radius input', '绘制参考圆时吸附角平分线': 'Snap reference circle centres to angle bisectors',
  '快捷绘制时预览下一段': 'Preview the next segment in Quick Draw',
  '道路与工程': 'Roads and Engineering',
  '圆弧后预览直线': 'Preview a straight after an arc',
  '圆弧后预览同向圆弧': 'Preview a same-direction arc after an arc',
  '圆弧后预览反向圆弧': 'Preview a reverse arc after an arc',
  '直线后预览圆弧': 'Preview arcs after a straight',
  '显示工程参考线半径标注': 'Show engineering guide radius labels',
  '请求范围内的两条铁路无法形成连续站台': 'The two tracks cannot form a continuous platform over this interval',
  '现有引线空间内无法平顺接回原轨的端点和切线': 'The leads cannot reconnect smoothly to the original track within the available space',
  '已按可用空间放宽部分站台参数': 'Some platform constraints were relaxed to fit the available space',
  '两条锁定轨道之间没有满足净距的岛式站台空间': 'There is no room for an island platform at the required clearance between the locked tracks.',
  '此处无法同时保留站台宽度和轨道间距': 'The specified platform width and track clearance cannot both be maintained here.',
  '自动保存': 'Autosave', '导出': 'Export', '快捷键': 'Keyboard shortcuts', '语言': 'Language', '中文': 'Chinese', '英语': 'English',
  '画布尺寸与布局': 'Canvas size and layout', '智能道路与地图显示': 'Smart roads and map display', '框选与输入': 'Selection and input', '高级选项': 'Advanced options',
  '工程绘制时自动多选': 'Automatically select multiple items in engineering mode',
  '生成道岔时自动多选': 'Automatically select multiple tracks in turnout mode',
  '收起工具栏': 'Collapse toolbar', '删除所选对象': 'Delete selected objects',
  '导出图片': 'Export image', '项目名称': 'Project name', '地图名称': 'Map name', '画布颜色': 'Canvas colour', '宽度 / m': 'Width / m', '高度 / m': 'Height / m',
  '画布适合全部内容': 'Fit canvas to all content', '内容四周留白 / m': 'Content padding / m', '新建平面地图': 'New plane map', '创建': 'Create', '应用': 'Apply', '取消': 'Cancel',
  '名称': 'Name', '名称与标注': 'Names & labels', '保存项目': 'Save project', '导出地图': 'Export map', '搜索对象': 'Search objects',
  '赤道半径 / m': 'Equatorial radius / m', '赤道周长 / m': 'Equatorial circumference / m', '扁率': 'Flattening', '地图名称': 'Map name',
  '搜索图层与要素': 'Search layers and objects', '选择图层': 'Choose layer', '更改图层': 'Change layer', '确认图层': 'Confirm layer', '当前图层': 'Current layer',
  '生成图层': 'Output layer', '建筑风格': 'Building style', '填充用地': 'Fill land', '生成建筑': 'Generate buildings', '散布设施': 'Scatter amenities',
  '生成': 'Generate', '重新生成': 'Regenerate', '忽略低等级道路': 'Ignore minor roads', '忽略隧道': 'Ignore tunnels', '排除既有用地': 'Exclude existing land', '排除建筑': 'Exclude buildings',
  '行政区划作为边界': 'Use administrative boundaries as limits', '道路边缘退让 / m': 'Road-edge setback / m', '退让随机程度（0–1）': 'Setback variation (0–1)',
  '最小地块宽度 / m': 'Minimum parcel width / m', '建筑群缝隙阈值 / m': 'Building-cluster gap threshold / m', '最小地块面积 / m²': 'Minimum parcel area / m²',
  '边缘简化距离 / m': 'Edge simplification distance / m', '建筑群边缘退让 / m': 'Building-cluster edge setback / m', '贴合建筑程度': 'Building fit',
  '随机种子': 'Random seed', '留空时每次生成不同结果': 'Leave blank for a different result each time', '移动鼠标预览街区': 'Move the pointer to preview a block',
  '生成建筑时自动简化节点': 'Simplify nodes when generating buildings', '生成道岔时自动简化节点': 'Simplify nodes when generating turnouts', '生成站台时自动简化节点': 'Simplify nodes when generating platforms',
  '最大允许偏差': 'Maximum allowed deviation', '忽略道路圆头': 'Ignore road end caps', '绘制站台时自动锁定': 'Automatically lock platforms while drawing',
  '绘制铁路时自动锁定': 'Automatically lock tracks while drawing', '锁定线形': 'Lock alignment', '取消锁定': 'Unlock', '锁定': 'Lock', '解锁': 'Unlock',
  '岛式站台': 'Island platform', '侧式站台': 'Side platform', '直线式站台': 'Straight platform', '鱼腹式站台': 'Bulb platform', '等宽段长度': 'Full-width section length', '等宽段偏移': 'Full-width section offset',
  '最小站台宽度 / m': 'Minimum platform width / m', '最大站台宽度 / m': 'Maximum platform width / m', '站台与铁路线距离 / m': 'Platform-to-track distance / m',
  '引线最小半径 / m': 'Lead minimum radius / m', '曲率变化率 / 10⁻⁶ m⁻²': 'Rate of curvature change / 10⁻⁶ m⁻²', '夹直线长度 / m': 'Tangent length / m',
  '图层样式': 'Layer style', '对象样式': 'Object style', '恢复图层样式': 'Restore layer style', '道路选项': 'Road options', '辅路区段': 'Frontage sections',
  '开始显示级别 / z': 'Show from zoom level / z', '停止显示级别 / z': 'Hide after zoom level / z', '显示级别': 'Visibility', '文字显示级别': 'Label visibility',
  '颜色': 'Colour', '填充颜色': 'Fill colour', '描边颜色': 'Stroke colour', '描边宽度': 'Stroke width', '线宽': 'Line width', '宽度单位': 'Width unit',
  '实线': 'Solid', '虚线': 'Dashed', '点线': 'Dotted', '无描边': 'No stroke', '有描边': 'Stroke', '端头': 'Cap', '圆头': 'Round', '平头': 'Butt',
  '顺时针': 'Clockwise', '逆时针': 'Counterclockwise', '保持宽高比例': 'Keep aspect ratio', '旋转': 'Rotate', '缩放': 'Scale', '水平翻转': 'Flip horizontally', '垂直翻转': 'Flip vertically',
  '设置行政关系': 'Set administrative relation', '增加面': 'Add area', '删除面': 'Remove area', '行政边界': 'Administrative boundary', '行政区划': 'Administrative area',
  '桥梁': 'Bridge', '隧道': 'Tunnel', '桥梁区段': 'Bridge section', '隧道区段': 'Tunnel section', '地面': 'Ground', '普通': 'Normal', '高架': 'Bridge',
  '结构': 'Structure', '高度层级': 'Level', '地名文字': 'Place name', '未命名': 'Untitled', '文本内容': 'Text',
  '打开地名生成器': 'Open place-name generator', '地名生成器': 'Place-name generator', '打开地名库': 'Open place-name library',
  '文件': 'File', '编辑': 'Edit', '视图': 'View', '绘制': 'Draw', '图层': 'Layers', '样式': 'Style', '工具': 'Tools', '帮助': 'Help',
  '插件市场': 'Plugin market', '打开插件市场…': 'Open plugin market…',
  '新建地图': 'New map', '新建星球': 'New planet', '打开项目': 'Open project', '项目名称': 'Project name', '本地草稿': 'Local draft',
  '离线工作空间': 'Offline workspace', '地图编辑画布': 'Map editing canvas', '退出工程': 'Exit engineering', '生成路径': 'Create path', '生成接入道': 'Connect road',
  '单击确定': 'Click to confirm', '双击完成': 'Double-click to finish', '按下快捷键': 'Press a shortcut', '输入搜索内容': 'Search', '搜索…': 'Search…',
  '默认': 'Default', '关闭': 'Close', '停用': 'Off', '返回': 'Back', '重试': 'Retry', '确定': 'OK', '是': 'Yes', '否': 'No',
  '项目已打开': 'Project opened', '就绪': 'Ready', '道路宽度 / m': 'Road width / m', '通行方向': 'Travel direction', '双向': 'Two-way', '单向': 'One-way',
  '切换语言': 'Switch language', '显示或隐藏': 'Show or hide', '仅查看此图层': 'View this layer only', '设为常用': 'Add to favourites', '图层编号': 'Layer number',
  '全局行驶侧': 'Global driving side', '交通规则': 'Traffic rules', '左侧通行': 'Left-hand traffic', '右侧通行': 'Right-hand traffic',
  '行驶侧': 'Driving side', '遵循全局': 'Project default', '靠左': 'Left-hand traffic', '靠右': 'Right-hand traffic', '总车道数': 'Total lanes', '限速 / km/h': 'Speed limit / km/h',
  '路面': 'Surface', '沥青': 'Asphalt', '通行权限': 'Access', '开放': 'Open', '照明': 'Lighting', '未指定': 'Unspecified', '编辑参考元素': 'Edit reference geometry',
  '收起更多图层': 'Collapse layers', '管理常用图层': 'Manage favourite layers', '搜索对象': 'Search objects', '移点(Shift)': 'Move node (Shift)',
  '特殊线(S)': 'Special lines (S)', '道路宽度': 'Road width', '通行方向': 'Travel direction', '道路等级': 'Road class', '车道数': 'Number of lanes',
  '自由变换': 'Free transform', '框选': 'Box select', '吸附': 'Snap', '平移': 'Pan', '选择对象': 'Select object', '项目设置': 'Project settings',
  '撤销': 'Undo', '重做': 'Redo', '增点': 'Insert node', '移点': 'Move node', '切换图层': 'Change layer', '反序': 'Reverse direction',
  '简化': 'Simplify', '平滑': 'Smooth', '定向': 'Set direction', '取消吸附': 'Disable snapping', '完成': 'Finish', '确认': 'Confirm',
  '确认(Tab)': 'Confirm (Tab)', '取消(Esc)': 'Cancel (Esc)', '增点(Ctrl)': 'Insert node (Ctrl)', '移点(Shift)': 'Move node (Shift)',
  '默认样式': 'Default style', '使用默认值': 'Use default', '选择文件': 'Choose file', '导出文件': 'Export file', '取消操作': 'Cancel operation',
  '选中桥梁或隧道时显示高度层级框': 'Show the level control when a bridge or tunnel is selected',
  '实时预览智能道路与路口': 'Preview smart roads and junctions',
  '复杂地图关闭后，拖动节点和调整参数时只显示控制对象，松开后再生成完整道路。': 'On complex maps, show control geometry while dragging or editing parameters, then rebuild the full road on release.',
  '方向箭头开始显示级别 / z': 'Show direction arrows from zoom level / z', '自由选择': 'Freeform selection',
  '框选仅同一类别': 'Box-select within the same category', '框选仅同一图层': 'Box-select within the same layer',
  '框选仅选择完全位于框内的对象': 'Only select objects fully inside the box', '允许复制到 SVG 图层': 'Allow copying to SVG layers',
  '粘贴到底图时使用上一次编辑图层': 'Use the last edited layer when pasting to the map',
  '快捷键提示': 'Shortcut hints', '显示快捷键提示': 'Show shortcut hints', '字号 / px': 'Text size / px',
  '显示继续绘制提示': 'Show the continue-drawing hint', '显示绘制行政区划提示': 'Show the draw-administrative-area hint',
  '图层': 'Layers', '显示图层': 'Show layers', '显示当前图层提示': 'Show the current-layer hint', '图层选择框显示行数': 'Rows in the layer picker',
  '对象搜索每页结果数': 'Object search results per page', '搜索匹配中文': 'Match Chinese in searches', '搜索匹配拼音': 'Match Pinyin in searches',
  '搜索匹配英文': 'Match English in searches', '地名生成器': 'Place-name generator', '每批生成数量': 'Names per batch',
  '比例尺': 'Scale bar', '显示比例尺': 'Show the scale bar', '缩放控件': 'Zoom controls', '显示缩放控件': 'Show zoom controls',
  '坐标显示': 'Coordinates', '显示坐标显示': 'Show coordinates', '地图标题': 'Map title', '显示地图标题': 'Show the map title',
  '绘制工具栏': 'Drawing toolbar', '显示绘制工具栏': 'Show the drawing toolbar',
  '启用自动保存': 'Enable autosave', '保存间隔 / 分钟': 'Save interval / minutes',
  '已保存的项目写回原文件；未命名项目保存为磁盘恢复文件。': 'Saved projects are written to their original file; untitled projects use a recovery file.',
  'JPG / WebP / PDF 图片质量 / %': 'JPG / WebP / PDF image quality / %', '语言': 'Language', '界面语言': 'Interface language',
  '文档设置': 'Document settings', '智能道路': 'Smart roads', '分级显示': 'Zoom-based display', '选择功能': 'Selection',
  '行政关系': 'Administrative relations', '显示与选择': 'Display and selection', '道路设置': 'Road settings',
  '自由变换': 'Free transform', '框选': 'Box select', '吸附': 'Snap', '平移': 'Pan', '选择对象': 'Select object',
  '撤销': 'Undo', '重做': 'Redo', '增点': 'Insert node', '移点': 'Move node', '切换图层': 'Change layer', '反序': 'Reverse direction',
  '简化': 'Simplify', '平滑': 'Smooth', '定向': 'Set direction', '取消吸附': 'Disable snapping', '完成': 'Finish',
  '轻按添加节点': 'Tap to insert a node', '轻按移动节点': 'Tap to move a node', '拖动线以': 'Drag a line to', '插入节点修饰键': 'Node insertion modifier',
  '移动线修饰键': 'Move-line modifier', '双击画布或线路开始新线': 'Double-click the canvas or a line to start a new line',
  '临时取消吸附': 'Temporarily disable snapping', '按固定方向绘制': 'Draw in fixed directions', '道路与填充': 'Roads and fill',
  '文件与项目': 'Files and projects', '编辑与剪贴板': 'Editing and clipboard', '选择与节点': 'Selection and nodes', '绘制与形状': 'Drawing and shapes',
  '鼠标与修饰键': 'Mouse and modifier keys', '工程绘制': "Engineering", '轨道布置': 'Rail layout', '图层选择': 'Layer selection',
  '图层管理': 'Layer management', '视图': 'View', '样式': "Style", '选项卡': 'Tabs', '检查与历史': 'Validation and history',
  '导入': 'Import', '复制': 'Copy', '剪切': 'Cut', '粘贴': 'Paste', '粘贴到原位置': 'Paste in place', '删除对象': 'Delete object',
  '裁剪图片': 'Crop image', '全选': 'Select all', '断开路径（解除连接）': 'Break paths', '反转线方向': 'Reverse path direction',
  '撤回当前节点': 'Undo the last node', '绘制孔洞': 'Draw a hole', '提高线路高度层级': 'Raise path level', '降低线路高度层级': 'Lower path level',
  '工程线段': 'Engineering line', '工程圆': 'Engineering circle', '工程圆弧': 'Engineering arc', '工程修剪': 'Engineering trim',
  '工程快捷绘制': 'Engineering quick draw', '工程缓和曲线': 'Engineering transition curve', '生成工程路径': 'Create engineering path',
  '选择工程候选 1': 'Select engineering candidate 1', '选择工程候选 2': 'Select engineering candidate 2', '选择工程候选 3': 'Select engineering candidate 3',
  '选择工程候选 4': 'Select engineering candidate 4', '选择工程候选 5': 'Select engineering candidate 5', '选择工程候选 6': 'Select engineering candidate 6',
  '选择工程候选 7': 'Select engineering candidate 7', '选择工程候选 8': 'Select engineering candidate 8', '选择工程候选 9': 'Select engineering candidate 9',
  '切换道岔方向': 'Switch turnout direction', '锁定所选轨道或站台': 'Lock selected tracks or platforms', '解锁所选轨道或站台': 'Unlock selected tracks or platforms',
  '上一选项': 'Previous option', '下一选项': 'Next option', '隐藏当前图层': 'Hide current layer', '锁定当前图层': 'Lock current layer',
  '图层不透明度': 'Layer opacity', '仅查看当前图层': 'View current layer only', '恢复所有图层': 'Restore all layers',
  '显示网格': 'Show grid', '显示文字': 'Show labels', '启用吸附': 'Enable snapping', '地图内容栏': 'Map contents panel',
  '属性面板': 'Properties panel', '灰色样式': 'Grey style', '明亮样式': 'Bright style', '暗黑样式': 'Dark style', '导入样式': 'Import style',
  '导出样式': 'Export style', '道路选项卡': 'Roads tab', '对象属性选项卡': 'Object properties tab', '外观选项卡': 'Appearance tab', '样式选项卡': 'Style tab',
  '图层选项卡': 'Layers tab', '工程选项卡': 'Engineering tab', '填充选项卡': 'Fill tab', '检查地图': 'Check map', '历史记录': 'History',
  '版本快照': 'Version snapshots', '地名库': 'Place-name library', '操作指南': 'User guide', '生成星球': 'Create planet',
  '搜索图层': 'Search layers', '搜索对象': 'Search objects', '连接路径': 'Join paths', '断开路径': 'Break paths', '断开路径（解除连接）': 'Break paths', '连接': 'Join',
  '打开图层选择': 'Open layer picker', '打开项目': 'Open project', '新建地图': 'New map', '删除': 'Delete',
  '靠右通行': 'Drive on right', '靠左通行': 'Drive on left', '启用吸附': 'Enable snapping', '关闭': "Close",
  '常用': 'Favourite', '显示或隐藏此类别': 'Show or hide this category', '锁定或解锁此类别': 'Lock or unlock this category',
  '仅查看此类别': 'View this category only', '锁定或解锁此图层': 'Lock or unlock this layer', '不透明度': 'Opacity',
  '二维地图工作区 / 米制坐标': '2D map workspace / metric coordinates',
  '选择与编辑': 'Select and edit', '平移画面': 'Pan the canvas', '测量距离与面积': 'Measure distance and area',
  '更多编辑工具': 'More editing tools', '公制与英制共用比例尺': 'Metric and imperial scale bar',
  '拖动调整地图内容栏': 'Drag to resize the map contents panel', '拖动调整属性栏': 'Drag to resize the properties panel', '属性栏': 'Properties panel',
  '快捷键设置': 'Shortcut settings', '选择工具': 'Select tool', '正交绘制': 'Orthogonal drawing', '移动线': 'Move line',
  '工程框选': 'Engineering box select', '放大': 'Zoom in', '缩小': 'Zoom out', 'OSM 样式': 'OSM style',
  '新建平面地图': 'New plane map', '新建星球…': 'New planet…', '打开项目…': 'Open project…', '快捷键…': 'Keyboard shortcuts…',
  '载入示例地图': 'Load example map', '粘贴到原位置': 'Paste in place', '删除选中节点': 'Delete selected nodes', '显示 / 隐藏网格': 'Show / hide grid',
  '另存为…': 'Save as…', '项目设置…': 'Project settings…', '导出地图…': 'Export map…', '自由变换…': 'Free transform…', '裁剪图片…': 'Crop image…',
  '导入样式…': 'Import style…', '导出样式…': 'Export style…',
  '显示 / 隐藏文字': 'Show / hide labels', '显示 / 隐藏快捷键提示': 'Show / hide shortcut hints', '显示 / 隐藏比例尺': 'Show / hide scale bar',
  '显示 / 隐藏坐标': 'Show / hide coordinates', '显示 / 隐藏缩放控件': 'Show / hide zoom controls', '显示 / 隐藏当前图层提示': 'Show / hide current-layer hint',
  '显示 / 隐藏地图标题': 'Show / hide map title', '显示 / 隐藏绘制工具栏': 'Show / hide drawing toolbar', '显示 / 隐藏属性面板': 'Show / hide properties panel',
  '显示 / 隐藏地图内容栏': 'Show / hide map contents panel', '开始绘制': 'Start drawing', '选择当前类别中的图层…': 'Choose a layer in this category…',
  '更改图层…': 'Change layer…', '取消绘制': 'Cancel drawing', '启用 / 关闭吸附': 'Enable / disable snapping',
  '隐藏 / 显示当前图层': 'Hide / show current layer', '锁定 / 解锁当前图层': 'Lock / unlock current layer',
  '当前图层不透明度…': 'Current layer opacity…', '仅查看当前图层 / 恢复全部': 'View current layer only / restore all',
  '显示并解锁全部图层': 'Show and unlock all layers', '使用 OSM 默认样式': 'Use OSM default style', '使用灰色样式': 'Use grey style',
  '使用明亮样式': 'Use bright style',
  '使用暗黑样式': 'Use dark style', '简化节点…': 'Simplify nodes…', '平滑线形…': 'Smooth line…', '面布尔运算…': 'Area Boolean…',
  '生成环岛': 'Create roundabout', '生成复线': "Create parallel tracks", '生成道岔': 'Create turnout', '绘制站台': 'Draw platform',
  '工程绘制': 'Engineering', '操作指南与快捷键': 'Guide and shortcuts', '关于 OFMP': 'About OFMP', '二维地图工作区  /  米制坐标': '2D map workspace / metric coordinates',
  '吸附设置': 'Snap settings', '智能吸附': 'Smart snapping', '仅同一图层': 'Same layer only', '仅吸附节点': 'Snap to nodes only',
  '仅同一高度层级': 'Same level only', '吸附距离 / 屏幕像素': 'Snap distance / screen pixels',
  '智能吸附按对象类别限制目标；关闭后允许跨类别吸附，但仍遵守图层和高度层级限制。': 'Smart snapping limits targets by object category. When off, snapping may cross categories but still respects layer and level constraints.',
  '将绘制与编辑位置对齐附近的节点或路径': 'Align drawing and editing positions to nearby nodes or paths',
  '关于': 'About', '设置': 'Settings', '导出…': 'Export…', '导入…': 'Import…', '载入地图': 'Load map',
  '填充': 'Fill', '智能填充': 'Smart fill', '填充用地': 'Fill land', '生成建筑': 'Generate buildings', '散布设施': 'Scatter amenities',
  '在街区内生成建筑': 'Generate buildings in a block', '在用地中生成建筑': 'Generate buildings on land', '绘制一个面生成建筑': 'Draw an area to generate buildings', '绘制一条线生成建筑': 'Draw a line to generate buildings',
  '绘制站台': 'Draw platform', '绘制道岔': 'Create turnout', '切换方向': 'Switch direction', '切换圆弧方向': 'Switch arc direction', '应用线形': 'Apply alignment',
  '平滑线形': 'Smooth line', '简化节点': 'Simplify nodes', '面布尔运算': 'Area Boolean operation', '自动简化节点': 'Simplify nodes automatically',
  '最大偏差 / m': 'Maximum deviation / m', '偏差 / m': 'Deviation / m', '完成绘制': 'Finish drawing', '继续': 'Continue',
  '插入节点（Ctrl）': 'Insert node (Ctrl)', '增点(Ctrl)': 'Insert node (Ctrl)', '绘制(Tab)': 'Draw (Tab)', '完成绘制(Tab)': 'Finish drawing (Tab)',
  '搜索(Space)': 'Search (Space)', '绘制(Tab)': 'Draw (Tab)', '插入(I)': 'Insert (I)', '连接(J)': 'Join (J)', '断开(P)': 'Break (P)',
  '接入(K)': 'Connect (K)', '渠化(L)': 'Channelize (L)', '环岛(O)': 'Roundabout (O)', '工程(E)': 'Engineering (E)', '填充(F)': 'Fill (F)',
  '正交(D)': 'Orthogonal (D)', '测量(M)': 'Measure (M)', '地名(N)': 'Places (N)', '道路(R)': 'Roads (R)', '交通(T)': 'Transport (T)',
  '水系(W)': 'Water (W)', '建筑(C)': 'Buildings (C)', '用地(Z)': 'Land use (Z)', '设施(A)': 'Amenities (A)', '自定义(X)': 'Custom (X)',
  '高速公路': 'Motorway', '快速路 / 干线': 'Trunk road', '主干道': 'Primary road', '次干道': 'Secondary road', '三级道路': 'Tertiary road',
  '乡村连接道路': 'Unclassified road', '居住区道路': 'Residential road', '高速匝道': 'Motorway link', '快速路匝道': 'Trunk link', '主干连接道': 'Primary link',
  '次干连接道': 'Secondary link', '三级连接道': 'Tertiary link', '生活街道': 'Living street', '服务道路': 'Service road', '步行街': 'Pedestrian street',
  '农林道路': 'Track', '导向公交道路': 'Busway', '赛车场道路': 'Raceway', '未确定等级道路': 'Road (unclassified)', '骑马道': 'Bridleway', '台阶': 'Steps', '人行道': 'Footway',
  '小径 / 通用路径': 'Path', '自行车道': 'Cycleway', '在建道路': 'Road under construction', '人行天桥': 'Footbridge', '跑道': 'Runway', '滑行道': 'Taxiway',
  '干线铁路': 'Railway', '高速铁路': 'High-speed railway', '地铁': 'Metro', '轻轨': 'Light rail', '有轨电车': 'Tram', '车站': 'Station', '电车站': 'Tram stop',
  '轮渡': 'Ferry', '海域': 'Sea', '陆地': 'Land', '湖泊 / 水面': 'Lake / water', '水库': 'Reservoir', '河流面': 'River area', '码头水域': 'Dock',
  '蓄水池': 'Basin', '盐田': 'Salt pond', '水产养殖用地': 'Aquaculture', '港口用地': 'Port', '游艇码头': 'Marina', '河流': 'River', '溪流': 'Stream',
  '运河': 'Canal', '排水渠': 'Drain', '沟渠': 'Ditch', '瀑布': 'Waterfall', '独立住宅': 'Detached house', '公寓': 'Apartments', '商业建筑': 'Commercial building',
  '国家': 'Country', '一级行政区': 'First-level administrative area', '三级行政区': 'Third-level administrative area', '省域': 'Province / state', '五级行政区': 'Fifth-level administrative area',
  '城市': 'City', '七级行政区': 'Seventh-level administrative area', '城区': 'Suburb', '城镇': 'Town', '村庄': 'Village', '社区': 'Neighbourhood', '小聚落': 'Hamlet',
  '桥梁(B)': 'Bridge (B)', '隧道(U)': 'Tunnel (U)', '增点(Ctrl)': 'Insert node (Ctrl)', '移动(Shift)': 'Move (Shift)', '绘制(Tab)': 'Draw (Tab)', '继续绘制': 'Continue drawing',
  '插入(I)': 'Insert (I)', '连接(J)': 'Join (J)', '断开(P)': 'Break (P)', '接入(K)': 'Connect (K)', '渠化(L)': 'Channelize (L)', '环岛(O)': 'Roundabout (O)',
  '工程(E)': 'Engineering (E)', '填充(F)': 'Fill (F)', '正交(D)': 'Orthogonal (D)', '测量(M)': 'Measure (M)', '地名(N)': 'Places (N)', '道路(R)': 'Roads (R)',
  '交通(T)': 'Transport (T)', '水系(W)': 'Water (W)', '建筑(C)': 'Buildings (C)', '用地(Z)': 'Land use (Z)', '设施(A)': 'Amenities (A)', '特殊线条(S)': 'Special lines (S)', '自定义(X)': 'Custom (X)',
  '断开': 'Break', '断开路径': 'Break paths', '断开路径（解除连接）': 'Break paths',
  '编号': 'Reference (ref)', '备注': 'Description', '人口': 'Population',
  '不显示': 'Not shown', '单向 · 沿绘制方向': 'One-way · forward', '单向 · 逆绘制方向': 'One-way · reverse',
  '靠右行驶': 'Right-hand traffic', '靠左行驶': 'Left-hand traffic', '混凝土': 'Concrete', '铺砖': 'Paving stones',
  '碎石': 'Gravel', '未铺装': 'Unpaved', '仅目的地通行': 'Destination access only', '私人': 'Private', '禁止': 'No access',
  '有': 'Yes', '无': 'No', 'OSM 道路类型': 'Road type (highway)', '轨道数量': 'Number of tracks',
  '轨距 / mm': 'Track gauge / mm', '电气化': 'Electrification', '接触网': 'Overhead line', '第三轨': 'Third rail',
  '运营者': 'Operator', '用途': 'Usage', '干线': 'Main line', '支线': 'Branch line', '工业线': 'Industrial line',
  '起点': 'From', '终点': 'To', '运营状态': 'Service status', '运营': 'In service', '建设中': 'Under construction',
  '规划中': 'Proposed', '停运': 'Disused', '班次间隔 / 分钟': 'Service interval / min', '季节性水体': 'Intermittent',
  '常年': 'Perennial', '季节性': 'Intermittent', '管理者': 'Operator', '水体类型': 'Water type', '湖泊': 'Lake',
  '池塘': 'Pond', '海洋': 'Sea', '水流方向': 'Flow direction', '沿绘制方向': 'Forward', '逆绘制方向': 'Backward',
  '楼层': 'Building levels', '建筑类型': 'Building type', '停车场类型': 'Parking type', '地面停车场': 'Surface parking',
  '地下停车场': 'Underground parking', '立体停车场': 'Multi-storey parking', '路边停车位': 'Street-side parking',
  '车道停车位': 'Parking lane', '所属路网': 'Network', '经过线路，逗号分隔': 'Lines served, comma-separated',
  '车站类型': 'Station type', '普通站': 'Station', '换乘站': 'Interchange', '乘降所': 'Halt', '无障碍设施': 'Wheelchair access',
  '树叶类型': 'Leaf type', '阔叶': 'Broadleaved', '针叶': 'Needleleaved', '混合': 'Mixed', '树种': 'Species',
  '是否争议边界': 'Disputed boundary',
  '绘制对象': 'Draw object', '未保存 · 自动草稿': 'Unsaved · automatic draft',
  '行政级别': 'Administrative level', '多个值': 'Multiple values', '设置行政级别': 'Set administrative level',
  '结束设置': 'Finish setting', '绘制行政区划': 'Draw administrative area', '已关联 ': 'Linked ', ' 条边界': ' boundaries',
  '所选面包含已锁定的行政边界': 'The selected area contains a locked administrative boundary', '删除行政区域': 'Remove administrative area',
  '增加行政区域': 'Add administrative area', '取消行政关系': 'Clear administrative relation', '请选择可编辑的地名': 'Select an editable place label',
  '合并面': 'Union areas', '相减 / 裁切': 'Subtract / clip', '取相交区域': 'Intersect areas', '排除重叠区域': 'Exclude overlapping areas',
  '拖动调整最大允许偏差': 'Drag to adjust the maximum allowed deviation', '有 ': 'There are ', ' 个未被对象使用的节点': ' unused nodes',
  '读取历史记录失败：': 'Failed to load history: ', '初始状态': 'Initial state', '当前': 'Current', '显示更早记录': 'Show earlier entries',
  '点击任一步骤恢复到该状态。': 'Select a step to restore that state.',
  '版本快照需要在桌面版使用': 'Version snapshots are available in the desktop app', '创建版本快照': 'Create snapshot', '版本 ': 'Version ',
  '保存快照': 'Save snapshot', '快照已保存': 'Snapshot saved', '保存失败：': 'Save failed: ', '恢复前自动备份 · ': 'Automatic backup before restore · ',
  '恢复快照：': 'Restore snapshot: ', '已恢复快照，可用 Ctrl+Z 撤销恢复': 'Snapshot restored. Press Ctrl+Z to undo the restore.',
  '恢复失败：': 'Restore failed: ', '还没有快照': 'No snapshots yet', '删除快照“': 'Delete snapshot “',
  '正在检查…': 'Checking…', '智能道路没有派生道路': 'Smart road has no derived roads', ' 个错误 · ': ' errors · ', ' 个提醒 · ': ' warnings · ', ' 个提示': ' notes',
  '地图已变化，请重新检查。': 'The map has changed. Run the check again.', '错误': 'Errors', '提醒': 'Warnings', '提示': 'Notes',
  '点击定位': 'Click to locate', '当前显示前 200 项，修正后重新检查。': 'Showing the first 200 items. Run the check again after fixing them.',
  '检查完成，未发现上述类型的问题。': 'Check complete. No issues of these types were found.', '清理无主节点': 'Remove unused nodes',
  '该问题已变化，请重新检查': 'This issue has changed. Run the check again.', '修复地图检查问题': 'Fix map-check issue',
  '检查工具启动失败，请重试': 'Could not start the map checker. Try again.', '检查失败：': 'Check failed: ',
  '请先用 Ctrl/Shift 或框选工具选择至少两个面': 'Select at least two areas with Ctrl/Shift or the box-select tool first',
  '运算': 'Operation', '主体': 'Subject', '保留原对象': 'Keep original objects', '排除重叠区域需要恰好选择两个面': 'Exclude overlaps requires exactly two areas',
  '预览：': 'Preview: ', ' 个面，': ' areas, ', ' 个孔洞': ' holes', '。应用后结果为空。': '. The result would be empty.',
  '请选择需要简化的线或面': 'Select a line or area to simplify', '最大允许偏差必须大于 0': 'Maximum allowed deviation must be greater than 0',
  '简化节点：': 'Simplified nodes: ', ' 个节点，减少 ': ' nodes, removed ', '真实铁路线形': 'Real railway alignment',
  '最大允许偏差 / m': 'Maximum allowed deviation / m', '平滑线形：': 'Smoothed alignment: ', ' 处弯道': ' bends',
  '请选择需要平滑的线或面': 'Select a line or area to smooth', ' 处弯道 · ': ' bends · ', ' 个节点': ' nodes',
  '当前偏差下没有可平滑的折角': 'No corners can be smoothed at this deviation', '平滑线形时自动简化节点': 'Simplify nodes automatically when smoothing',
  '紧凑匝道': 'Compact ramp', '一般匝道': 'Standard ramp', '直连匝道': 'Direct ramp', '参考圆半径': 'Reference circle radius',
  '框选参考元素': 'Box-select reference geometry', '绘制线段': 'Draw line segment', '绘制圆': 'Draw circle', '绘制圆弧': 'Draw arc',
  '快捷绘制': 'Quick draw', '连接两个元素': 'Connect two elements', '修剪参考元素': 'Trim reference geometry',
  '选择要生成路径的参考元素': 'Select reference geometry for the path', '沿当前线形延伸，终点未吸附': 'Continue along the current alignment; the end is not snapped',
  '正在求解可见线段…': 'Solving visible segments…', '请先选择道路或铁路图层': 'Select a road or railway layer first',
  '此位置暂时无法求解缓和曲线': 'A transition curve cannot be solved at this location yet', '提取工程参考线段': 'Extract engineering reference segments',
  '创建或调整工程缓和曲线': 'Create or adjust an engineering transition curve',
  '修剪后的曲线请先生成普通路径，再选取局部线段建立新连接': 'Create a regular path from the trimmed curve first, then select a segment to create a new connection',
  '此处没有找到可用的欧拉连接': 'No valid Euler connection was found here', '请点选参考元素上的其他位置': 'Select another point on the reference geometry',
  '请选择线图层生成工程路径': 'Select a line layer for the engineering path', '生成工程线路': 'Create engineering alignment',
  '快捷绘制工程线形': 'Quick-draw engineering alignment', '创建工程参考元素': 'Create engineering reference geometry',
  '粘贴工程参考元素': 'Paste engineering reference geometry', '删除工程参考元素': 'Delete engineering reference geometry',
  '修剪移除了此缓和曲线的接点，连接线已移除': 'Trimming removed a transition-curve endpoint; its connector was removed',
  '修剪工程参考元素': 'Trim engineering reference geometry', '设置工程警告显示': 'Set engineering warning visibility',
  '调整工程参考元素': 'Adjust engineering reference geometry', '线段长度过小': 'The segment is too short',
  '无法确定有效圆：半径过小或三点共线': 'Cannot define a valid circle: the radius is too small or the three points are collinear',
  '无法确定有效圆弧：半径过小或端点重合': 'Cannot define a valid arc: the radius is too small or the endpoints overlap',
  '解锁生成图层': 'Unlock output layer', '锁定生成图层': 'Lock output layer', '较小角度': 'Smaller arc', '较大角度': 'Larger arc',
  '自动生成路径': 'Create path automatically', '决定平滑线形窗口是否使用真实铁路参数': 'Use railway alignment parameters in the smoothing panel',
  '点击两个位置绘制线段。': 'Click two points to draw a segment.', '按所选画法绘制圆。': 'Draw a circle using the selected method.',
  '按所选画法绘制圆弧。': 'Draw an arc using the selected method.', '选择两个参考元素或道路中心线，生成欧拉螺线。': 'Select two reference elements or a road centerline to create an Euler spiral.',
  '点击要修剪掉的参考线部分。': 'Click the part of the reference line to trim.', '选择构成线路的参考元素；按 Enter 生成路径。': 'Select reference elements for the alignment, then press Enter to create the path.',
  '自动布置桥隧与层级': 'Assign structures and levels',
  '立交预设': 'Interchange preset', '高速枢纽': 'Freeway', '紧凑立交': 'Compact',
  '最大纵坡 / %': 'Max. grade / %', '最小净空 / m': 'Min. clearance / m',
  '请选择匝道或相交的主路': 'Select ramps or intersecting main roads',
  '所选道路无需调整': 'No changes needed for the selected roads',
  '部分区段的坡长不足，请核对净空': 'Check clearance on short approaches.',
  '请核对多路重合处的接入方向和短坡段净空': 'Check connections at overlapping roads and clearance on short approaches.',
  '请核对多路重合处的接入方向': 'Check connections at overlapping roads.',
  '已布置桥隧与层级': 'Structures and levels assigned',
  '已有桥隧存在同层交叉，已保留原区段，请手动核对': 'Existing structures cross at the same level. They were preserved. Please check the crossing.',
  '忽略线形警告': 'Ignore alignment warnings', '连接线形': 'Connect alignments', '单段欧拉': 'Single Euler spiral', '双段欧拉': 'Double Euler spiral',
  '四段欧拉': 'Four-part Euler spiral', '直线—欧拉—圆弧—欧拉—直线': 'Tangent–Euler spiral–arc–Euler spiral–tangent',
  '最大曲率变化率 / 10⁻⁶ m⁻²': 'Maximum rate of curvature change / 10⁻⁶ m⁻²', '线宽 / px': 'Line width / px',
  '节点间距 / m': 'Node spacing / m', '更新工程线形参数': 'Update engineering alignment parameters',
  '生成路径时自动简化节点': 'Simplify nodes automatically when creating a path', '生成路径(Enter/E)': 'Create path (Enter/E)',
  '信号灯位置由路口结构确定，重新生成不会改变位置': 'Signal locations are determined by junction geometry and do not change when regenerated',
  '请先截取区域进入平面编辑': 'Crop an area before switching to plane editing', '分析道路连接…': 'Analyzing road connections…',
  '匹配设施分布…': 'Matching amenity distribution…', '识别街区…': 'Identifying block…', '鼠标处没有可用的面': 'No usable area under the pointer',
  '这片建成区已完成本类设施散布，可清除散布记录后重试': 'This built-up area already has this amenity type. Clear its scatter record and try again.',
  ' · 点击散布': ' · Click to scatter', '点击生成单个建筑': 'Click to generate one building', ' · 点击生成建筑': ' · Click to generate buildings',
  ' · 点击填充用地': ' · Click to fill land', '鼠标处尚未识别到已绘制的建成区，可使用已有面或绘制范围': 'No mapped built-up area was found here. Use an existing area or draw a boundary.',
  '点击可尝试生成城市边缘建筑': 'Click to try generating an urban-edge building', '该位置没有可填充的街区': 'No fillable block at this location',
  '请点击一个面或改用街区范围': 'Click an area or switch to block-based generation', '该图层已锁定': 'This layer is locked',
  '匹配建筑模板并检查道路间距…': 'Matching building templates and checking road clearance…', '计算填充范围…': 'Calculating fill area…',
  '地图已改变，本次生成未写入，请重试': 'The map changed during generation. Nothing was added; try again.', '鼠标处没有可用的散布范围': 'No usable scatter area under the pointer',
  '该位置没有可填充区域': 'No fillable area at this location', '记录已检查的散布范围': 'Record checked scatter area',
  '没有新增公交站：附近干道已覆盖，或没有可用的候车侧位置': 'No bus stops added: nearby main roads are already covered or no suitable waiting-side locations were found',
  '没有新增信号灯：现有路口已覆盖，或范围内没有符合道路结构条件的地面路口': 'No traffic signals added: junctions are already covered or no eligible at-grade junctions were found',
  '没有新增人行横道：已有横道已覆盖，或范围内没有合适的地面步行过街点': 'No crossings added: existing crossings cover the area or no suitable at-grade pedestrian crossing points were found',
  '没有新增设施：已有同类设施已充足，或此处建筑的样本分布没有新增位置；可扩大范围或调整密度': 'No amenities added: existing amenities are sufficient or the sampled building pattern has no additional locations. Expand the area or adjust density.',
  '没有新增设施：现有数量已充足，或范围内没有合适的步道位置': 'No amenities added: enough already exist or no suitable paths were found in the area',
  '生成结果包含已锁定的图层：': 'The result uses locked layers: ', '智能填充用地': 'Smart land fill', '重新生成建筑': 'Regenerate buildings',
  '生成结果未写入，请重试': 'The result was not added. Try again.', ' · 当前样式需放大后显示设施图标': ' · Zoom in to show amenity icons in the current style',
  '已散布 ': 'Scattered ', ' 个设施': ' amenities', '已填充用地': 'Land filled', '填充的用地与既有用地完全相同': 'The fill exactly matches existing land use', '已重新生成': 'Regenerated', '已生成': 'Generated', ' 栋建筑': ' buildings',
  '绘制沿线生成建筑的引导线': 'Draw a guide line for buildings along a road', '绘制生成范围': 'Draw a generation boundary',
  '房屋间距 / m': 'House spacing / m', '平均占地 / m²': 'Average footprint / m²',
  '房屋形状相似度': 'Footprint shape similarity', '房屋大小相似度': 'Footprint size similarity',
  '建筑朝向': 'Orientation', '重画生成线': 'Redraw line', '重画生成面': 'Redraw area',
  '长边垂直于线': 'Long edge ⟂', '短边垂直于线': 'Short edge ⟂', '按模板原有朝向': 'Use template',
  '在街区内生成建筑': "Generate buildings in a block", '在用地中生成建筑': "Generate buildings on land", '绘制一个面生成建筑': 'Draw an area to generate buildings',
  '绘制一条线生成建筑': 'Draw a line to generate buildings', '生成单个建筑': 'Generate one building', '重画生成': 'Redraw to generate',
  '道路边缘间距 / m': 'Road setback / m', '步道边缘间距 / m': 'Path setback / m', '按空地匹配模板': 'Match templates to open space',
  '与既有建筑间距 / m': 'Spacing from existing buildings / m', '排除建筑时生效。较低：简单直线勾勒；较高：贴合建筑轮廓。': 'Used when excluding buildings. Lower values use simpler outlines; higher values follow building shapes.',
  '巷道额外间距 / m': 'Additional alley clearance / m', '城市边缘面积阈值 / m²': 'Urban-edge area threshold / m²', '城市边缘进深 / m': 'Urban-edge depth / m',
  '城市边缘长度 / m': 'Urban-edge length / m', '房屋大小随机程度（0–1）': 'House-size variation (0–1)', '选择范围后点击生成建筑': 'Select an area, then click to generate buildings',
  '每次调整占地面积 / %': 'Footprint adjustment / %', '清除所有设施的散布范围记录': 'Clear scatter records for all amenities',
  '清除本类设施的散布范围记录': 'Clear scatter records for this amenity type', '清除散布范围记录': 'Clear scatter records',
  '已清除本类设施的范围记录，已有设施仍会减少新增量': 'Scatter records cleared for this amenity type. Existing amenities will still reduce new placements.',
  '该设施不支持散布，请选择其他设施': 'This amenity cannot be scattered. Choose another type.',
  '枕木线': 'Sleeper line', '中空线': 'Hollow line', '图标大小 / px': 'Icon size / px', '边线宽度 / px': 'Outline width / px',
  '面内图标大小 / px': 'Area icon size / px', '从图层复制外观': 'Copy appearance from layer', '复制外观…': 'Copy appearance…', '外观': 'Appearance',
  '遮挡优先级': 'Occlusion order', '不透明度 / %': 'Opacity / %', '对象权限': 'Object permissions', '允许对象单独设置颜色': 'Allow per-object colour',
  '纹理叠加设置无效：': 'Invalid texture overlay setting: ',
  '主线混合模式': 'Line blending', '变暗': 'Darken', '混合模式无效：': 'Invalid blend mode: ',
  '显示填充的最小面积 / px²': 'Minimum fill area / px²', '面填充显示面积无效：': 'Invalid minimum fill area: ',
  '填充不透明度 / %': 'Fill opacity / %', '边线位置': 'Outline placement', '内侧': 'Inside', '外侧': 'Outside',
  '内侧晕边宽度 / px': 'Inner halo width / px', '纹理叠加在水面上': 'Draw texture over water',
  '面边线位置无效：': 'Invalid outline position: ', '面填充不透明度无效：': 'Invalid fill opacity: ',
  '整体不透明度 / %': 'Overall opacity / %', '描边不透明度 / %': 'Casing opacity / %', '边线不透明度 / %': 'Outline opacity / %',
  '图标不透明度 / %': 'Icon opacity / %', '文字不透明度 / %': 'Label opacity / %',
  '纹理不透明度 / %': 'Pattern opacity / %', '纹理底色不透明度 / %': 'Pattern background opacity / %',
  '置底': 'Below the base map',
  '置底但高于图片': 'Above reference images', '实体': 'Physical features',
  '置顶但低于点图标': 'Just below point icons', '置顶': 'Above point icons',
  '显示点图标': 'Show point icon', '显示方式': 'Display mode', '使用图标': 'Use icon',
  '图标形状': 'Icon shape', '显示图标的最小面积 / px²': 'Minimum screen area for icons / px²',
  '图标避让': 'Icon collision', '允许重叠': 'Allow overlap', '同图层避让': 'Avoid within layer', '跨图层避让': 'Avoid across layers',
  '图标避让优先级': 'Icon collision priority',
  '始终使用简单形状': 'Always use a simple shape', '没有内置图标时使用': 'If no built-in icon is available',
  '低于此缩放级别时改用简单形状': 'Use a simple shape below this zoom', '留空则始终使用图标': 'Leave blank to always use the icon',
  '简单形状': 'Simple shape', '导入自定义 SVG 图标…': 'Import custom SVG icon…',
  '移除自定义图标': 'Remove custom icon', '自定义图标文件名': 'Custom icon filename',
  '自定义 SVG 源码': 'Custom SVG source', '自定义 SVG 详情': 'Custom SVG details', '已保存的备用符号': 'Saved fallback symbol', '通用标记': 'Generic marker',
  '医疗': 'Medical cross', '水滴': 'Water drop', '书本': 'Book', '停车': 'Parking', '长椅': 'Bench', '塔': 'Tower', '飞机': 'Airplane',
  '允许对象单独设置显示级别': 'Allow per-object visibility levels',
  '允许对象单独设置文字避让优先级': 'Allow per-object label priority', '文字避让优先级': 'Label collision priority',
  '图标下方垂直偏移 / px': 'Vertical offset below icon / px', '线路样式与区段': 'Line style and sections',
  '允许对象单独设置宽度': 'Allow per-object width', '大面积的面提前显示图标': 'Show icons early on large areas', '大面积图标最早层级': "Earliest zoom for large-area icons",
  '提前显示的最小屏幕面积 / px²': "Minimum screen area for early icons / px²",
  '导入 SVG 图标…': 'Import SVG icon…', 'SVG 图标文件名': 'SVG icon filename', 'SVG 图标源码': 'SVG icon source', '默认宽度 / m': 'Default width / m',
  '默认宽度 / px': 'Default width / px', '米制宽度换算': 'Metric width conversion', '已保存的宽度规则': 'Saved width rules', '自定义最小屏幕宽度 / px': 'Custom minimum screen width / px',
  '缩放区间宽度过渡': 'Width transition between zoom ranges', '按区间切换': 'Switch by range', '连续变化': 'Continuous', '默认主线': "Default main stroke",
  '线条行为': "Line rendering", '普通线': 'Standard line', '水道': 'Waterway', '虚线序列（如 4 2）': 'Dash pattern (for example, 4 2)',
  '虚线序列单位': 'Dash pattern units', '屏幕像素': 'Screen pixels', '地图米': 'Map metres', '虚线偏移': 'Dash offset', '底色': 'Casing',
  '底色宽度 / px': 'Casing width / px', '内线颜色': 'Inner line colour', '内线宽度比例': 'Inner line width ratio', '枕木颜色': 'Sleeper colour',
  '副线颜色': 'Secondary line colour', '副线宽度比例': 'Secondary line width ratio', '副线线型': 'Secondary line style', '无副线': 'No secondary line',
  '副线虚线序列': 'Secondary line dash pattern', '描边虚线序列（如 4 2）': 'Stroke dash pattern (for example, 4 2)', 'SVG 线型': 'SVG line pattern',
  '附加线条': 'Additional lines', '简化图标的最高级别': 'Highest zoom level for simplified icons', '简化图标形状': 'Simplified icon shape', '圆形': 'Circle', '方形': 'Square', '三角形': 'Triangle',
  '图标描边 / px': 'Icon stroke / px', '图标描边颜色': 'Icon stroke colour', '边线颜色': 'Outline colour', '边线不透明度（0–1）': 'Outline opacity (0–1)',
  '显示边线的最小面积 / px²': 'Minimum area for outline display / px²', '纹理': 'Texture', '纯色': 'Solid', '点状': 'Dotted', '斜线': 'Diagonal lines',
  '交叉线': 'Crosshatch', '水平线': 'Horizontal lines', '纹理颜色': 'Texture colour', '纹理间距 / px': 'Texture spacing / px', '图标颜色': 'Icon colour',
  '图标不透明度（0–1）': 'Icon opacity (0–1)', '图标起始层级': 'Icon start zoom level', '图标停止层级': 'Icon stop zoom level', '文字字号 / px': 'Label size / px',
  '文字颜色': 'Label colour', '文字描边颜色': 'Label halo colour', '文字描边 / px': 'Label halo / px', '文字边距 / px': 'Label padding / px', '换行宽度 / px': 'Wrap width / px',
  '行距 / px': 'Line spacing / px', '文字粗细': 'Label weight', '文字样式': 'Label style', '常规': 'Normal', '斜体': 'Italic', '字体': 'Font family', '文字不透明度（0–1）': 'Label opacity (0–1)', '字间距 / px': 'Letter spacing / px', '水平偏移 / px': 'Horizontal offset / px', '垂直偏移 / px': 'Vertical offset / px', '文字位置': 'Label position', '显示文字的最小面积 / px²': 'Minimum area for label display / px²', '重复文字间距 / px': 'Label repeat distance / px', '允许文字重叠': 'Allow label overlap', '图标间距 / px': 'Icon spacing / px', '图标角度': 'Icon angle', '默认外观': 'Default appearance', '添加': 'Add', '外观属性': 'Appearance properties', '添加外观属性': 'Add appearance property',
  '编号字号 / px': 'Reference label size / px', '编号字符宽度 / px': 'Reference character width / px', '编号字符高度 / px': 'Reference character height / px',
  '纹理宽度 / px': 'Pattern width / px', '纹理高度 / px': 'Pattern height / px', '纹理线宽 / px': 'Pattern stroke width / px', '纹理不透明度': 'Pattern opacity', '纹理底色': 'Pattern background colour',
  '默认平铺间距 / px': 'Default tile spacing / px', '平铺宽度 / px': 'Tile width / px', '平铺高度 / px': 'Tile height / px',
  '简化图标切换级别': 'Simplify icons below zoom', '继承图层外观': 'Inherit layer appearance', '主线': 'Main stroke', '副线': 'Secondary stroke',
  '沿线文字间距 / px': 'Along-line label spacing / px', '同名文字最小间距 / px': 'Minimum same-name spacing / px',
  '纹理不透明度（0–1）': 'Pattern opacity (0–1)', '纹理底色不透明度（0–1）': 'Pattern background opacity (0–1)',
  '纹理开始显示级别': 'Pattern minimum zoom', '纹理停止显示级别': 'Pattern maximum zoom',
  '面纹理显示级别无效：': 'Invalid pattern zoom: ',
  '＋ 添加附加描边': '＋ Add stroke', '删除附加描边': 'Remove stroke',
  '起点线帽': 'Start cap', '终点线帽': 'End cap', '圆头': 'Round', '平头': 'Butt', '方头': 'Square',
  '沿线图案': 'Along-line pattern', '沿线图案宽度 / px': 'Line pattern width / px', '沿线图案高度 / px': 'Line pattern height / px',
  '纹理单位': 'Texture units', '图标样式': 'Icon style', '正式图标': 'Full symbol', '圆点': 'Dot',
  '低缩放 SVG 图案': 'Low-zoom SVG pattern', '切换至主图案的缩放级别': 'Zoom to switch to the main pattern',
  '低缩放纹理或切换级别无效：': 'Invalid low-zoom pattern or switch zoom: ',
  '＋ 添加外观属性': '+ Add appearance property', '显示': 'Show', '隐藏': 'Hide', '虚线序列需要偶数个非负数': 'Dash pattern must contain an even number of non-negative values', '恢复默认': 'Restore defaults',
  '站台长度': 'Platform length', '在两条同高度的铁路之间预览站台': 'Preview a platform between two tracks at the same level', '在铁路一侧预览站台': 'Preview a platform alongside a track',
  '距轨道中心 / m': 'Distance from track centre / m', '最小宽度 / m': 'Minimum width / m', '最大宽度 / m': 'Maximum width / m', '等宽段长度 / m': 'Full-width section length / m',
  '等宽段偏移 / m': 'Full-width section offset / m', '站台宽度 / m': 'Platform width / m', '取消线形锁定': 'Unlock alignment', '生成站台': 'Create platform',
  '调整站台等宽段': 'Adjust platform full-width section', '沿铁路移动站台': 'Move platform along track', '调整站台端点': 'Adjust platform endpoint',
  '左边线': 'Left edge', '中心线': 'Centre line', '右边线': 'Right edge', '只生成道岔': 'Create turnout only', '生成道岔并接入': 'Create turnout and connect',
  '请选择一条路径或一个面': 'Select a path or area', '请选择一条路径或面': 'Select a path or area',
  '选择一条路径或面以开始': 'Select a path or area to begin', '所选路径已锁定或隐藏': 'The selected path is locked or hidden',
  '所选对象已锁定或隐藏': 'The selected object is locked or hidden', '已预览复线': 'Parallel path preview',
  '已恢复快照，可撤销此次恢复': 'Snapshot restored. You can undo this change.',
  '点选区域的第一个角': 'Tap the first corner of the area',
  '点选区域的对角': 'Tap the opposite corner',
  '确认所选区域': 'Confirm the selected area',
  '确认导出范围': 'Confirm the export area',
  '点选地图摆放位置': 'Tap the map to choose a location',
  '在地图上摆放': 'Place on the map',
  '该位置没有可用的面': 'No usable area here',
  '该位置尚未识别到已绘制的建成区，可使用已有面或绘制范围': 'No built-up area was found here. Select an existing area or draw a boundary.',
  '该位置没有可用的散布范围': 'No scatter area is available here',
  '选择要填充的街区': 'Select a block to fill',
  '选中的街区': 'Selected block',
  '选择散布范围以预览设施位置': 'Choose an area to preview facility locations',
  '选择道岔位置': 'Select a turnout location',
  '该处暂时无法连接，请换一个位置或调整半径': 'Cannot connect here. Choose a different location or adjust the radius.',
  '选择构成线路的参考元素，然后使用生成路径。': 'Select the guides that form the alignment, then use Generate Path.',
  '多个地名用空格分隔': 'Separate place names with spaces',
  '点选区段后，使用选择栏的删除按钮': 'Select the segment, then tap Delete in the selection toolbar',
  '移动鼠标预览道岔': 'Move the pointer to preview a turnout', '已预览道岔': 'Turnout preview', '该处暂时无法连接，请移动鼠标或调整半径': 'Cannot connect here yet. Move the pointer or adjust the radius.',
  '局部中心线偏移遇到尖角，请减小间距': 'The local centre-line offset reaches a sharp corner. Reduce the spacing.',
  '填充类型': 'Fill type', '留空随机': 'Leave blank for a random value', '生成方式': 'Generation mode', '散布所有设施': 'Scatter all amenities',
  '设施类型': 'Amenity type', '重新散布': 'Rescatter', '散布范围': 'Scatter area', '统计密度倍率': 'Density multiplier',
  '移动鼠标预览范围与设施位置': 'Move the pointer to preview the area and amenity locations', '道岔半径 / m': 'Turnout radius / m',
  '道岔号数': 'Turnout number', '道岔生成方式': 'Turnout generation mode', '站台类型': 'Platform type', '站台外形': 'Platform shape',
  '起点形状': 'Start cap', '终点形状': 'End cap', '方头': 'Square', '轨道样式': 'Track style', '双色线': 'Two-colour line', '横枕线': 'Cross-sleeper line',
  '复合道路': 'Composite road', '设置': 'Settings', '从软件存档导入': 'Import from saved projects',
  '导入图片': 'Import image', '导入文件': 'Import file', '导入来源': 'Import source',
  '十六进制': 'Hexadecimal', '最近使用的颜色': 'Recently used colours',
  '退出铁路工具': 'Exit railway tool', '设置道路宽度': 'Road width settings', '对象属性': 'Object properties',
  '设置属性': 'Edit properties', '检查结果': 'Check results', '粘贴图片': 'Paste image',
  '请在相同地图模式下粘贴此图片': 'Paste this image in the same map mode',
  '该区段的高度层级': 'Level for this section', '修改道路区段高度层级': 'Change road section level',
  '删除区段': 'Delete section', '清除全部区段': 'Clear all sections', '图层样式…': 'Layer style…', '编辑图层样式': 'Edit layer style', '原始值：': 'Original value: ',
  '留白必须为非负米数': 'Padding must be a non-negative distance in metres', '画布范围超过支持的尺寸': 'Canvas extent exceeds the supported size', '画布没有内容': 'The canvas is empty',
  '显示 / 隐藏经纬线': 'Show / hide graticule', '启用吸附': 'Enable snapping', '⌖ 吸附': '⌖ Snap', '吸附距离': 'Snap distance', ' 像素': ' pixels', '知道了': 'Got it',
  '正在加载本地地名词库…': 'Loading the local place-name library…', ' · 聚落名称': ' · Settlement name', '在 工具-地名库 中添加地名': 'Add place names under Tools > Place-name library',
  '名称类型': 'Name type', '随机组合器v1.0': 'Random name generator v1.0', '生成结果': 'Generated names', '换一批': 'Generate more',
  '选择正交方向(': 'Choose orthogonal direction (', '插入': 'Insert', '交通': 'Transport', '特殊线': 'Special lines', '搜索': 'Search',
  '双色线': 'Two-colour line', '铁路': 'Railway', '生成复线': 'Create parallel tracks', '只生成道岔': 'Create turnout only', '道岔忽略所选铁路': 'Ignore selected tracks when creating turnouts',
  '道岔使用所选铁路': 'Use selected tracks when creating turnouts', '请先进入平面地图编辑区': 'Switch to the 2D map editor first',
  '请先选择一条可编辑的线、面或其节点': 'Select an editable line, area, or one of its nodes first', '所选线路已锁定或隐藏': 'The selected path is locked or hidden',
  '已应用；调整参数或选择另一条草图继续': 'Applied. Adjust the parameters or select another sketch to continue.', '正在拟合铁路…': 'Fitting railway alignment…',
  '铁路拟合未完成，请重试': 'Railway alignment fitting did not complete. Try again.', '平滑并简化真实线形': 'Smooth and simplify real alignment', '请输入完整的铁路参数': 'Enter all railway parameters',
  '按住 Ctrl/Shift 或框选至少两个面': 'Select at least two areas with Ctrl/Shift or box selection',
  '此对象没有可设置的选项': 'This object has no configurable options', '无障碍设施': "Wheelchair access",
  '道路等级': "Road class", '道路类型': 'Road type (highway)', '通行方向': "Travel direction", '照明': "Lighting", '车道数': "Number of lanes",
  '道路宽度': "Road width", '限速 / km/h': "Speed limit / km/h", '路面': "Surface", '通行权限': "Access", '轨道数量': "Number of tracks",
  '轨距 / mm': "Track gauge / mm", '电气化': "Electrification", '楼层': "Building levels", '建筑类型': "Building type",
  '树叶类型': "Leaf type", '树种': "Species", '停车场类型': "Parking type", '是否争议边界': "Disputed boundary",
  '导入文件不是 SVG': 'The selected file is not an SVG', 'SVG 文件过大（最大 500 KB）': 'SVG file is too large (500 KB maximum)',
  '导入文件不是 PNG': 'The selected file is not a PNG',
  'PNG 纹理文件过大（最大 360 KB）': 'PNG texture is too large (360 KB maximum)',
  'PNG 纹理宽度和高度必须在 1 至 4096 之间': 'PNG texture width and height must be between 1 and 4096 pixels',
  '显示图标': 'Show icons', '图标颜色': 'Icon colour', '图标不透明度': 'Icon opacity', '大面积的面提前显示图标': 'Show icons early on large areas',
  '大面积图标最早层级': 'Earliest zoom for large-area icons', '提前显示的最小屏幕面积 / px²': 'Minimum screen area for early icons / px²',
  'SVG 图标文件名': 'SVG icon filename', 'SVG 图标源码': 'SVG icon source',
  'm（地图米）': 'm (map metres)', 'px（屏幕像素）': 'px (screen pixels)', '米制宽度换算': 'Metric width conversion', '已保存的宽度规则': 'Saved width rules',
  '自定义最小屏幕宽度 / px': 'Custom minimum screen width / px', '缩放区间宽度过渡': 'Width transition between zoom ranges', '按区间切换': 'Switch by range',
  '连续变化': 'Continuous', '默认主线': 'Default main stroke', '线条行为': 'Line rendering', '普通线': 'Standard line', '线形': 'Line style',
  '虚线序列单位': 'Dash pattern units', '内线宽度 / 主线宽度': 'Inner-to-main line width ratio', '默认描边': 'Default outline', '描边宽度方式': 'Outline width method',
  '每侧宽度': 'Width per side', '包含主线的总宽': 'Total width including main line', '留空沿用当前宽度规则。': 'Leave blank to use the current width rule.',
  '描边内底色': 'Outline inner casing', '描边内底色宽度 / px': 'Inner casing width / px', '填充纹理': 'Fill texture', '自定义纹理': 'Custom texture',
  '描边不透明度（0–1）': 'Casing opacity (0–1)', '方向箭头颜色': 'Direction arrow colour',
  '方向箭头间距 / px': 'Direction arrow spacing / px', '后备图标': 'Fallback icon',
  '移除 SVG 图标': 'Remove SVG icon', '附加边线': 'Additional outlines',
  '导入 SVG 或 PNG 纹理…': 'Import SVG or PNG texture…', '纹理来源文件名': 'Texture source filename', 'SVG 纹理（导入后内嵌）': 'SVG texture (embedded after import)',
  '低于 z 时简化图标': 'Simplify icons below zoom level', 'SVG 图标文件名/相对路径': 'SVG icon filename / relative path', 'SVG 图标（导入后内嵌）': 'SVG icon (embedded after import)',
  '关联地名分列边界两侧': 'Place linked labels on both sides of the boundary', '边界两侧距离 / px': 'Distance from boundary / px', '最小区域面积 / px²': 'Minimum area / px²',
  '字体': 'Font', '字重': 'Font weight', '中等': 'Medium', '半粗': 'Semibold', '文字开始显示级别': 'Label start zoom level', '文字停止显示级别': 'Label stop zoom level',
  '水平居中': 'Horizontally centred', '图标下方': 'Below icon', '图标上方': 'Above icon', '避让分组': 'Collision group', '允许文字重叠': 'Allow label overlap',
  '对象开始显示级别': 'Object start zoom level', '图层开始显示级别': 'Layer start zoom level', '对象停止显示级别': 'Object stop zoom level', '图层停止显示级别': 'Layer stop zoom level',
  '显示道路编号': 'Show road references', '排列方式': 'Layout', '编号框，沿线路重复': 'Reference boxes repeated along the line', '文字沿线路排列': 'Place labels along the line',
  '圆角 / px': 'Corner radius / px', '水平留白 / px': 'Horizontal padding / px', '垂直留白 / px': 'Vertical padding / px', '同一线路间距 / px': 'Spacing along the same line / px',
  '相同编号最小间距 / px': 'Minimum spacing for matching references / px', '避让留白 / px': 'Collision padding / px', '每行最多字符': 'Maximum characters per line', '每框最多行数': 'Maximum lines per box',
  '完整对象样式 JSON': 'Full object style JSON', '完整图层样式 JSON': 'Full layer style JSON', '对象缩放区间 JSON': 'Object zoom-range JSON', '缩放区间 JSON': 'Zoom-range JSON',
  '保留全部高级属性。图形控件只覆盖本次实际修改的字段；未修改字段沿用此 JSON。': 'Preserves all advanced properties. Controls override only fields changed in this edit; other fields remain as defined here.',
  '不是有效 JSON': 'Invalid JSON', '文本': 'Text', '基础': 'Basic', '图标': 'Icon', '线条': 'Line', '文字': 'Label', '样式必须为 JSON 对象': 'Style must be a JSON object',
  'SVG 图标请使用导入按钮，不能填写网址': 'Use the import button for SVG icons; URLs are not supported', '请导入或填写 SVG 纹理': 'Import or enter an SVG texture',
  '缩放区间外观': 'Zoom-range appearance', '＋ 添加缩放区间': '+ Add zoom range', '沿用图层': 'Inherit from layer', ' 颜色值': ' Colour value', ' 选色': ' Choose colour',
  '从 z': 'From z', '至 z': 'To z', '收起缩放区间属性': 'Collapse zoom-range properties', '展开缩放区间属性': 'Expand zoom-range properties',
  '已恢复本地草稿': 'Local draft restored', '草稿无法恢复，已打开空白地图': 'The draft could not be restored. An empty map was opened.', '草稿已自动备份': 'Draft backed up automatically',
  '草稿空间不足，请保存文件': 'Not enough space for the draft. Save the project to a file.', '删除空地名': 'Delete empty place label', '编辑地名': 'Edit place label', '无法生成 SVG 编辑预览': 'Could not create an SVG editing preview',
  '未选择': 'No selection', '修改区段高度层级': 'Change section level', '正在绘制': 'Drawing', '对象样式…': 'Object style…', '所属图层': 'Layer', '结构': 'Structure',
  '保存为图层…': 'Save as layer…', '修改道路路径图层': 'Change road path layer', '修改道路路径颜色': 'Change road path colour', '修改道路路径宽度': 'Change road path width',
  '修改道路路径层级': 'Change road path level', '修改道路路径结构': 'Change road path structure', '恢复道路路径样式': 'Restore road path style', '宽度需大于 0': 'Width must be greater than 0',
  '层级需为 -20～20 的整数': 'Level must be an integer from -20 to 20', '修改区段结构': 'Change section structure', '矢量对象': 'Vector objects', '保存为图层': 'Save as layer',
  '保存图层': 'Save layer', '类别': 'Category', '标记': 'Places', '保存项目自定义图层': 'Save project custom layer', '先选择节点': 'Select nodes first',
  '删除桥隧区段': 'Delete bridge or tunnel section', '闭合面': 'Close area', '请选择两条不同线路的两个节点': 'Select one node on each of two different paths',
  '两条线需要仅有一对重合端点；否则请选择要连接的两个节点': 'The paths must share exactly one pair of endpoints. Otherwise, select the two nodes to join.',
  '请选择两条线的两个节点后再合并': 'Select one node on each path before joining them', '合并节点': 'Join nodes', '剪贴板中没有可粘贴的对象': 'There are no objects to paste',
  '剪贴板数据无效': 'Clipboard data is invalid', '底图': 'Background map', 'SVG 或底图图层不可编辑，已粘贴到上一次编辑图层': 'SVG and background layers cannot be edited. Pasted to the last editable layer.',
  '跨多个对象的节点目前只能批量删除，请一次选择一条线的节点后复制': 'Nodes from multiple objects can only be deleted in bulk. Select nodes from one path at a time to copy them.',
  '已剪切': 'Cut', '已复制': 'Copied', '请先添加足够的节点再闭合': 'Add more nodes before closing the area', '请选择区段终点': 'Select the end of the section',
  '当前图层不可编辑': 'The current layer cannot be edited', '创建地名': 'Create place label', '新增 1 个对象': 'Added 1 object', '继续绘制的对象已不存在': 'The object to continue drawing no longer exists',
  '删除图片': 'Delete image', '请输入有效尺寸': 'Enter a valid size', '项目已保存 · 有新更改': 'Project saved · new changes', '项目已保存': 'Project saved', '保存失败：': 'Save failed: ',
  '样式已导出': 'Style exported', '样式导出失败：': 'Style export failed: ', '样式已导入，': 'Style imported; ', ' 个缺失或损坏图层已采用 OSM 默认样式': ' missing or damaged layers now use the default OSM style',
  '样式已导入': 'Style imported', '样式导入失败：': 'Style import failed: ', '预设样式导入失败：': 'Preset style import failed: ', '应用预设样式': 'Apply preset style', '预设样式已应用': 'Preset style applied',
  '项目已自动保存': 'Project autosaved', '恢复文件已保存': 'Recovery file saved', '自动保存失败：': 'Autosave failed: ', '打开失败：': 'Open failed: ', '剪贴板图片.png': 'Clipboard image.png',
  '图片无法解码': 'The image could not be decoded', '导出尺寸过大，仍将继续导出': 'The export is very large. Exporting anyway.', '图片质量应为 50–100': 'Image quality must be between 50 and 100',
  '项目会链接到原始图片文件。请保留该文件以查看完整细节。': 'This project links to the original image. Keep the file to view it in full detail.',
  '渲染导出地图': 'Rendering map for export', '编码并保存文件': 'Encoding and saving file', '当前环境无法创建此尺寸的画布': 'This environment cannot create a canvas of this size',
  '当前环境无法编码此尺寸的图片': 'This environment cannot encode an image of this size', '此环境不支持所选格式': 'The selected format is not supported in this environment', '地图已导出': 'Map exported', '导出失败：': 'Export failed: ',
  '图片已保存到相册': 'Image saved to your gallery', '未获得保存到相册的权限': 'Gallery permission was not granted',
  '当前环境不支持保存到系统相册': 'Saving to the gallery is unavailable here',
  '水平翻转图片': 'Flip image horizontally', '垂直翻转图片': 'Flip image vertically',
  '重命名图片': 'Rename image',
  '调整图片顺序': 'Reorder images',
  '调整高度层级': 'Adjust level', '删除自定义图层': 'Delete custom layer', '请选择可编辑线或面': 'Select an editable line or area', 'SVG 线条请先转移到可编辑图层': 'Move SVG paths to an editable layer first',
  '请选择线路起点或终点继续绘制': 'Select a path endpoint to continue drawing', '行政级别无效': 'Invalid administrative level', '对应行政边界图层已锁定': 'The corresponding administrative-boundary layer is locked',
  '请先选择可编辑对象或底图': 'Select an editable object or background map first', '请选择一个面': 'Select an area', '反转节点顺序': 'Reverse node order',
  '显示 / 隐藏': 'Show / hide', '粘贴到当前图层': 'Paste to current layer', '原位粘贴': 'Paste in place', '转换为地名': 'Convert to place label',
  '设置桥梁段': 'Set bridge section', '设置隧道段': 'Set tunnel section', '设置地面段': 'Set ground section', '删除桥梁/隧道': 'Delete bridge/tunnel',
  '桥梁段': 'Bridge section', '隧道段': 'Tunnel section', '地面段': 'Ground section',
  '单击选择桥梁、地面或隧道区段，再按 Delete 删除': 'Click a bridge, ground, or tunnel section, then press Delete to remove it', '尽头样式': 'Endpoint style',
  '转移选中对象到图层…': 'Move selected objects to layer…', '新增节点': 'Insert node', '生成辅路': 'Create frontage road', '生成普通辅路': 'Create standard frontage road',
  '设置辅路区段': 'Set frontage section', '清除辅路区段': 'Clear frontage section', '双侧': 'Both sides', '左侧': 'Left side', '右侧': 'Right side', '合并选中节点': 'Join selected nodes',
  '部分存档已损坏，已跳过 ': 'Some project data was damaged and skipped: ', ' 项异常数据并打开其余内容': ' invalid records. The rest of the project was opened.',
  '已为 ': 'Used default values for ', ' 项无效设置或属性使用默认值': ' invalid settings or properties',
  '修改道路宽度': 'Change road width',
  '快照属于其他项目': 'This snapshot belongs to another project', '设置框选的形状和选择范围': 'Set the box-selection shape and scope', ' 智能吸附': ' Smart snapping',
  ' 仅同一图层': ' Same layer only', ' 仅吸附节点': ' Snap to nodes only', ' 仅同一高度层级': ' Same level only', ' 自由选择': ' Free selection', '设置框选方式': 'Set box-selection mode',
  ' 仅同一类别': ' Same category only', '设置框选范围': 'Set box-selection scope', ' 仅完全位于框内': ' Fully inside the box only',
  '打开变换选项卡，拖动控制框自由变换所选对象': 'Open the Transform tab and drag the handles to transform selected objects', '简化所选线或面的节点': 'Simplify nodes on selected lines or areas',
  '平滑所选线或面的轮廓': 'Smooth selected line or area outlines', '对所选面进行合并、相交或相减': 'Union, intersect, or subtract selected areas', '在选中的面内绘制孔洞': 'Draw a hole inside a selected area',
  '反转所选线路的节点方向': 'Reverse the direction of selected paths', '删除选中节点，或点击地图上的节点删除': 'Delete selected nodes, or click a node on the map to remove it',
  '选择对象后，点击起点或终点继续绘制': 'Select an object, then click an endpoint to continue drawing', '切换平移，拖动地图移动画面': 'Switch to Pan and drag the map to move the view',
  '选择和编辑操作': 'Selection and editing', '道路边缘吸附': 'Snap to road edge', '中心线吸附道路边缘': 'Snap road centreline to its edge', '内侧边缘贴合道路外侧': 'Fit the inner edge to the road exterior',
  '已恢复上次项目': 'Restored the last project', '读取上次项目失败：': 'Failed to load the last project: ', '留空随机': "Leave blank for a random value",
  '正在启动…': 'Starting…', '正在读取地图…': 'Reading the map…',
  '正在整理地图数据…': 'Preparing map data…', '正在绘制地图…': 'Drawing the map…',
  'SVG 素材': 'SVG assets', '图片': 'Image', '调整': 'Edit', '锁定或解锁': 'Lock or unlock', '仅查看此': 'View only: ', '删除': 'Delete',
  '展开 ': 'Show ', ' 个图层': ' more layers', '图片不透明度': 'Image opacity', '名称与标注': "Names & labels", '显示优先级': 'Display priority',
  '重复间距 / px': 'Repeat spacing / px', '垂直偏移 / px': 'Vertical offset / px', '文字角度 / °': 'Label angle / °', '沿线路': 'Along line',
  '线路左侧': 'Left of line', '线路右侧': 'Right of line', '水平显示': 'Horizontal', '自动排列': 'Auto-arrange', '下方': 'Below',
  '左右侧以主路的绘制方向为准。负间距表示重叠。': 'Left and right are relative to the main road direction. Negative spacing means overlap.',
  '辅路宽度 / m': 'Frontage road width / m', '道路图层': 'Road layer', '与主路边缘的间距 / m': 'Spacing from main-road edge / m', '生成位置': 'Placement',
  '移动到': 'Move to', '按米移动': 'Move in meters', '按尺寸缩放': 'Scale to size',
  '输入方式': 'Input mode', '距离': 'Distance', '经纬度差': 'Degree offset', '目标经纬度': 'Target coordinates', '目标位置': 'Target position', '比例': 'Scale', '尺寸': 'Dimensions',
  '通行制度': 'Traffic rule', '移动': 'Move', '错切': 'Skew', '经度位移': 'Longitude offset', '纬度位移': 'Latitude offset', '目标经度': 'Target longitude', '目标纬度': 'Target latitude', '变换图片': 'Transform image', '应用错切': 'Apply skew', '变换错切': 'Skew selection', '水平位移': 'Horizontal offset', '垂直位移': 'Vertical offset', '当前位置 X ': 'Current position X ',
  '宽度比例': 'Width scale', '高度比例': 'Height scale', '宽度': 'Width', '高度': 'Height', '以图片中心缩放；拖动角点保持比例，Shift 可自由缩放。': 'Scale from the image centre. Drag a corner to preserve proportions; hold Shift to scale freely.',
  '旋转角度': 'Rotation angle', '以图片中心旋转；拖动旋转手柄时按住 Shift 可按 15° 对齐。': 'Rotate around the image centre. Hold Shift while dragging the rotation handle to snap in 15° steps.',
  '水平错切': 'Horizontal skew', '垂直错切': 'Vertical skew', '以图片中心错切；先水平、后垂直。': 'Skew around the image centre, horizontally first and then vertically.',
  '图片已锁定，请在图层栏解锁后编辑。': 'The image is locked. Unlock it in the layer panel to edit.', '请输入有效数值': 'Enter a valid number',
  '覆盖整圈经度的底图无法使用局部变换': 'Basemaps that span all longitudes cannot use a local transform',
  '变换超出局部编辑的墨卡托纬度范围': 'The transformation exceeds the Mercator latitude limit for local editing',
  '纬度须在 −90° 至 90° 之间': 'Latitude must be between −90° and 90°',
  '应用移动': 'Apply move', '应用缩放': 'Apply scale', '应用旋转': 'Apply rotation',
  '移动图片': 'Move image', '缩放图片': 'Scale image', '旋转图片': 'Rotate image', '错切图片': 'Skew image',
  '所选路径没有可生成的连接': 'The selected path has no valid connection', '请先指定环岛圆心和半径': 'Set the roundabout centre and radius first', '绘制环岛': 'Draw roundabout',
  '没有可确认的接入预览': 'There is no join preview to confirm', '没有可确认的渠化预览': 'There is no channelized-turn preview to confirm',
  '接入和渠化只接受单向道路': 'Road joining and channelized turns require one-way roads', '请依次选择至少两条单向路径': 'Select at least two one-way paths in sequence',
  '移动鼠标设置半径，再点击完成环岛': 'Move the pointer to set the radius, then click to finish the roundabout', '生成道路图层': 'Output road layer', '请选择线或面图层': 'Select a line or area layer',
  '半径 / m': 'Radius / m', '采样精度 / °': 'Sampling precision / °', '接入半径 / m': 'Join radius / m', '确认接入': 'Confirm join', '确认渠化': 'Confirm channelized turn',
  '确认环岛': 'Confirm roundabout', '中央隔离带宽度 / m': 'Median width / m', '左侧辅路': 'Left frontage road', '右侧辅路': 'Right frontage road',
  '辅路距主路 / m': 'Frontage road offset / m', '辅路图层': 'Frontage road layer', '辅路结构': 'Frontage road structure', '地面辅路': 'At-grade frontage road',
  '跟随主路结构': 'Follow main-road structure', '左侧人行道': 'Left sidewalk', '右侧人行道': 'Right sidewalk', '人行道宽度 / m': 'Sidewalk width / m',
  '左侧自行车道': 'Left cycleway', '右侧自行车道': 'Right cycleway', '自行车道宽度 / m': 'Cycleway width / m', '切换智能道路': 'Toggle smart road',
  '修改道路宽度': 'Change road width', '修改道路属性': 'Change road properties', '调整智能道路': 'Edit smart road', '辅路区段侧别': 'Frontage section side', '双侧辅路': 'Frontage roads on both sides',
  '地图检查': 'Map check', '显示更早记录': 'Show earlier entries', '点击任一步骤恢复到该状态。': 'Select a step to restore that state.',
  '还没有快照': 'No snapshots yet', '地图已变化，请重新检查。': 'The map has changed. Run the check again.', '点击定位': 'Click to locate',
  '当前显示前 200 项，修正后重新检查。': 'Showing the first 200 items. Run the check again after fixing them.', '检查完成，未发现上述类型的问题。': 'Check complete. No issues of these types were found.',
  '确认工程缓和曲线': 'Confirm engineering transition curve', '生成图层：': 'Output layer: ', '线形预设': 'Alignment preset', '最小半径 / m': 'Minimum radius / m',
  '最小圆曲线半径 / m': 'Minimum radius / m', '最小圆曲线半径': 'Minimum curve radius',
  '半径步长 / m': 'Radius increment / m', '半径步长': 'Radius increment', '半径步长应大于 0 米': 'Radius increment must be greater than 0 m',
  '当前半径步长无法拟合此线形，请减小半径步长': 'This alignment cannot be fitted at the current radius increment. Use a smaller increment.',
  '缓和曲线变化率 / 10⁻⁶ m⁻²': 'Curvature rate / 10⁻⁶ m⁻²', '缓和曲线变化率': 'Curvature rate',
  '最小夹直线长度 / m': 'Min. tangent / m', '最小夹直线长度': 'Minimum tangent length',
  '自动': 'Automatic', '线段': 'Line segment', '圆弧': 'Arc', '修剪': 'Trim', '缓和曲线': 'Transition curve',
  ' 段直线 · ': ' straight sections · ', ' 段圆曲线 · ': ' circular arcs · ', ' 段缓和曲线': ' transition curves',
  '切换方向(': 'Switch direction (', ') 取消吸附(': ') Disable snapping (', '以当前线为': 'Create with current line as ', '源路径位置': 'Source path position',
  '重画生成': 'Redraw to generate', '长边垂直于线': 'Long edge ⟂', '短边垂直于线': 'Short edge ⟂', '按模板原有朝向': 'Use template',
  '在街区内生成建筑': 'Inside a block', '在用地中生成建筑': 'Inside land use', '绘制一个面生成建筑': 'Draw an area',
  '绘制一条线生成建筑': 'Along a line', '生成单个建筑': 'One building', '贴合建筑程度': 'Building fit',
  '排除建筑时生效。较低：简单直线勾勒；较高：贴合建筑轮廓。': 'Used when excluding buildings. Lower values use simpler outlines; higher values follow building shapes.',
  '每次调整占地面积 / %': 'Footprint adjustment / %', '清除所有设施的散布范围记录': 'Clear scatter records for all amenities',
  '清除本类设施的散布范围记录': 'Clear scatter records for this amenity type', '清除散布范围记录': 'Clear scatter records',
  '源路径位置': 'Source path position', '道岔忽略所选铁路': 'Ignore selected tracks when creating turnouts', '道岔使用所选铁路': 'Use selected tracks when creating turnouts',
  '编辑路口道路路径': 'Edit junction road path', '独立编辑道路组成对象': 'Edit road components independently', '在主路上选择区段起点。': 'Select the section start on the main road.',
  '选择区段终点。区段两端自动并入主路。': 'Select the section end. Both ends will be joined to the main road.', '选择区段两端 取消(': 'Select both ends of the section. Cancel (',
}));

for (const [zh, en] of Object.entries({
  '打断': 'Break', '断开(P)': 'Break (P)', '切断路径': 'Break paths',
  '地图状态已变化，请重试': 'The map changed. Try again.', '路网': 'Road network', '点标记': 'Point marker',
  '所选对象已不存在': 'The selected object no longer exists', '通行侧设置无效': 'Invalid driving-side setting',
  '该设施尚无通过验证的散布模型': 'No validated scattering model is available for this amenity',
  '更新地图': 'Updating map', '图片': 'Image',
  '分组 ': 'Group ',
  '打开其他项目？当前更改将保留在自动恢复文件中，请先保存需要保留的内容。': 'Open another project? Current changes will remain in the recovery file. Save anything you need to keep first.',
  '点击选择按钮进入选择': 'Click Select to enter selection mode', '在图层选择框中输入编号或滚动选择分类。': 'Type a number or scroll to choose a category in the layer picker.',
  '绘制和继续绘制时，': 'While drawing or continuing, ', '/Esc/双击保存当前绘制。': '/Esc/double-click to finish the current drawing.',
  '悬停端点后继续绘制(': 'Hover over an endpoint to continue drawing (', 'Shift/Ctrl 追加选择节点或对象；框选可选择多个对象的节点。': 'Shift/Ctrl adds nodes or objects to the selection; box selection can select nodes from multiple objects.',
  '反转节点顺序': 'Reverse node order', '右键可新增节点、生成辅路、设置尽头样式和更改图层。': 'Right-click to insert nodes, create frontage roads, set end styles, or change layers.',
  '预览': 'Preview', '留空随机': 'Random (blank)', '建筑群缝隙阈值 / m': 'Block gap threshold / m', '边缘简化距离 / m': 'Edge simplification / m',
  '建筑群边缘退让 / m': 'Building-cluster edge setback / m', '在面内散布': 'Scatter within an area', '在建成区内散布': 'Scatter within the built-up area',
  '设施类型': 'Amenity type', '没有匹配的图层': 'No matching layers', '选择绘制图层': 'Choose a drawing layer',
  '请选择一张可编辑的平面图片': 'Select an editable plane image', '请先选择可编辑对象': 'Select an editable object first',
  '拖动手柄缩放 / 旋转 · Shift 切换约束': 'Drag a handle to scale or rotate · Shift toggles constraints',
  '拆分线路': 'Split path', '移动到图层…': 'Move to layer…', '创建副本': 'Duplicate', '调整': 'Adjust', '显示或隐藏此图层': 'Show or hide this layer',
  '锁定或解锁此图层': 'Lock or unlock this layer', '仅查看此图层': 'View this layer only', '图片': 'Images', '图片不透明度': 'Image opacity',
  '文字位置': 'Label position', '居中': 'Centre', '最近使用的颜色': 'Recent colours', '使用颜色 ': 'Use colour ',
  '颜色值': 'Colour value', '选择颜色': 'Choose a colour', '请输入 #RGB 或 #RRGGBB 颜色': 'Enter a colour in #RGB or #RRGGBB format',
  '显示级别应为 0–24': 'Zoom level must be between 0 and 24', '线宽必须为有效的正数': 'Line width must be a valid positive number',
  '尚无地名，可输入、点击生成结果或导入 TXT。': 'No place names yet. Enter names, generate suggestions, or import a TXT file.',
  '正在生成…': 'Generating…', '添加到地名库': 'Add to place-name library', '地名库已导入，重复地名已合并': 'Place-name library imported; duplicates were merged',
  '移除地名': 'Remove place name', '语言与地区': 'Language and region', '名称类型': 'Name type', '生成来源': 'Generation source', '生成灵感': 'Name ideas',
  '换一批': 'Generate another batch', '导出地名库…': 'Export place-name library…', '导入地名库…': 'Import place-name library…',
  '我的地名库': 'My place-name library', '保存到软件配置。输入或导入时支持空格、换行等空白分隔，TXT 导出为每行一个地名。': 'Saved in app settings. Separate names with spaces or line breaks. TXT exports use one name per line.',
  '添加地名': 'Add place name', '空格分隔多个地名，按 Enter 添加': 'Separate names with spaces, then press Enter to add', '添加': 'Add', '生成结果': 'Generated names',
  '在 工具-地名库 中添加地名': 'Add names in Tools → Place-name library', '随机组合器v1.0': 'Random name generator v1.0',
  '点击应用': 'Click to apply', '地名生成器资源加载失败：': 'Failed to load place-name generator resources: ', '地名生成器初始化失败': 'Could not initialize the place-name generator',
  '聚落名称': 'Settlement name', '中国 · 简体中文': 'China · Simplified Chinese', '县级以上 · 城市与区县': 'County level and above · cities and districts',
  '村镇 · 小型聚落': 'Towns and villages · small settlements', '城区社区 · 街道地名': 'Urban neighbourhoods · street names', '日本 · 日语汉字': 'Japan · Japanese kanji',
  '市区町村 · 都道府县与市区': 'Municipalities · prefectures and cities', '町村 · 小型聚落': 'Towns and villages · small settlements',
  '城区街坊 · 町丁目与社区': 'Urban neighbourhoods · chōme and communities', 'English · 英语': 'English', 'French · 法语': 'French',
  'Spanish–Portuguese · 西葡语': 'Spanish–Portuguese', 'Italian · 意大利语': 'Italian', 'Germanic–Nordic · 日耳曼与北欧': 'Germanic–Nordic',
  'Slavic–Cyrillic · 西里尔字母斯拉夫语': 'Slavic–Cyrillic', '没有匹配的对象': 'No matching objects', '输入名称或图层名称': 'Enter an object or layer name',
  '上一页': 'Previous page', '下一页': 'Next page', '智能道路': 'Smart road', '派生道路': 'Derived road', '编辑工具': 'Editing tools',
  '追加选择': 'Add to selection', '切换追加选择，点击已选对象可取消选择': 'Toggle additive selection; click a selected object to deselect it',
  '复制选中节点或对象': 'Copy selected nodes or objects', '剪切选中节点或对象': 'Cut selected nodes or objects',
  '将剪贴板内容粘贴到画面中央': 'Paste clipboard contents at the centre of the canvas', '按原坐标粘贴剪贴板内容': 'Paste clipboard contents at their original coordinates',
  '删除所选对象或底图': 'Delete selected objects or the background image', '选择图层，将所选对象转移到该图层': 'Choose a layer and move the selected objects to it',
  '升高层级': 'Raise level', '将所选线路升高一个高度层级': 'Raise selected paths by one level', '降低层级': 'Lower level',
  '将所选线路降低一个高度层级': 'Lower selected paths by one level', '星球设置': 'Planet settings', '坐标投影': 'Coordinate projection',
  '墨卡托拆分经线 / °E': 'Mercator split meridian / °E', '从充满海洋的世界开始': 'Start with an ocean world',
  '默认采用 WGS84 地球参数。墨卡托视图覆盖南北纬 85.051129° 之间；极点不能展开为有限平面。': 'WGS84 is used by default. The Mercator view covers latitudes between 85.051129° N and S; the poles cannot be projected onto a finite plane.',
  '编辑图片': 'Edit image', '移动节点': 'Move node', '屏幕 px': 'screen px', '可编辑宽度 / ': 'Editable width / ',
  '曲率变化率 ': 'Curvature rate ', '半径 ': 'Radius ', ' m 小于最小半径 ': ' m is below the minimum radius ', '正在求解可见线段 ': 'Solving visible segments ',
  '主路宽度 / m': 'Main-road width / m', '道岔生成方式': 'Turnout generation mode', '站台外形': 'Platform shape', '站台类型': 'Platform type',
  '生成复线': 'Create parallel tracks', '只生成道岔': 'Create turnout only', '生成道岔并接入': 'Create turnout and connect',
  '道岔半径 / m': 'Turnout radius / m', '道岔号数': 'Turnout number', '自定义半径': 'Custom radius', '复线数量': 'Number of parallel tracks', '线间距 / m': 'Track spacing / m',
  '开始显示级别': 'Show from zoom level', '停止显示级别': 'Hide after zoom level', '缩放区间': 'Zoom range', '收起': 'Collapse', '删除区间': 'Delete range',
  '连接': 'Join', '断开': 'Break',
  '格式': 'Format', '地图形式': 'Map type', '输出宽度 / 像素': 'Output width / pixels', '图片质量 / %': 'Image quality / %',
  '清空': 'Clear', '保持画布长宽比，导出整个画布。显示级别控制地图外观，输出宽度控制图片精度。': 'Keep the canvas aspect ratio and export the whole canvas. Zoom level controls map appearance; output width controls image resolution.',
  '命名快照独立保存在本机。恢复前自动备份当前版本，恢复操作也可撤销。': 'Named snapshots are stored locally. The current version is backed up before restoring, and restore can be undone.',
  '＋ 创建快照': '+ Create snapshot', '关闭面板': 'Close panel', '版本快照': 'Snapshots', '地名库': 'Place names',
  '填充用地': 'Land', '生成建筑': 'Buildings', '散布设施': 'Amenities', '建筑群边缘退让 / m': 'Block-edge setback / m',
  '圆半径': 'Circle radius', '圆': 'Circle', '线': 'Line', '面': 'Area', '请检查输入内容': 'Check the entered values',
  '目标': 'Target', '位移': 'Translation', '水平比例': 'Horizontal scale', '垂直比例': 'Vertical scale', '段': 'segment',
  '预览 ': 'Preview ', ' · 智能道路': ' · smart road', ' · 派生道路': ' · derived road', '取消(': 'Cancel (',
  'SVG 素材': 'SVG asset', '仅查看此图片': 'View this image only', '仅查看此SVG 素材': 'View this SVG asset only',
  '设置星球参数': 'Set planet parameters', '设置': 'Settings', '将平面地图导入星球': 'Import a plane map into the planet', '导入': 'Import',
  '截取局部区域进行编辑': 'Crop a local area for editing', '截取': 'Crop', '截取区域并在当前窗口编辑': 'Crop an area and edit it in this window', '编辑': 'Edit',
  '将截取项目的编辑写回星球': 'Write cropped project edits back to the planet', '写回': 'Write back', '保存当前区域的编辑': 'Save edits to the current area',
  '保存编辑': 'Save edits', '取消当前区域的编辑': 'Cancel edits to the current area', '取消编辑': 'Cancel edits', '收起': 'Collapse', '星球工具': 'Planet tools',
  '编辑投影': 'Edit projection', '墨卡托总览': 'Mercator overview', '北极总览': 'North polar overview', '南极总览': 'South polar overview',
  '星球只读地图预览': 'Read-only planet map preview', '星球经纬网': 'Planet graticule', '星球视图': 'Planet view',
  '北极投影': 'North polar', '南极投影': 'South polar', '墨卡托投影': 'Mercator', '球体': 'Globe', '坐标投影': 'Coordinate projection',
  'OFMP数据': 'OFMP data', '底图': 'Basemaps', 'GeoTIFF 底图': 'GeoTIFF basemap', 'SVG 底图': 'SVG basemap', '图片底图': 'Image basemap',
  '调整星球底图顺序': 'Reorder planet basemaps', '显示经纬线': 'Show graticule', '星球工作区 / 经纬度定位': 'Planet workspace / geographic coordinates',
  '移动底图': 'Move basemap',
  '大型项目的索引或非分块数据过大': 'The index or unchunked data in this project is too large',
  '大型项目缺少星球索引': 'This large project has no planet index',
  '大型项目处理失败': 'Could not process the large project',
  '读取期间项目文件已更改': 'The project file changed while it was being read',
  '星球数据记录无效': 'Invalid planet record',
  '项目文件不完整': 'The project file is incomplete',
  '存档属性索引无效': 'Invalid archived property index',
  '无法读取星球存档的外部属性': 'Could not read the deferred planet properties',
  '星球编辑区 / 局部投影': 'Planet edit area / local projection', '底图渲染失败：': 'Basemap rendering failed: ', '地图预览图片无法读取': 'Could not read the map preview image',
  '星球矢量总览失败': 'Planet vector overview failed', '星球矢量总览失败：': 'Planet vector overview failed: ',
  '球体图形初始化失败，已切换墨卡托视图：': 'Could not initialize the globe renderer; switched to Mercator view: ',
  '视角高度': 'Camera altitude', '经度': 'Longitude', '经度 ': 'Longitude ', '纬度': 'Latitude', ' 纬度 ': ' Latitude ',
  '经度 / °E': 'Longitude / °E', '纬度 / °N': 'Latitude / °N', '定位点': 'Anchor point', '放置平面地图': 'Place plane map',
  '放置方式': 'Placement method', '输入经纬度': 'Enter coordinates', '鼠标摆放预览': 'Place with pointer preview', '中心': 'Centre', '左上角': 'Top left',
  '右上角': 'Top right', '左下角': 'Bottom left', '右下角': 'Bottom right', '移动预览后单击放置 · Enter 确认 · Esc 取消': 'Move the preview and click to place · Enter to confirm · Esc to cancel',
  '选择经纬度矩形的第一个角 · Esc 取消': 'Select the first corner of the geographic rectangle · Esc to cancel', 'Enter 保存截取区域 · Esc 取消': 'Enter to save the cropped area · Esc to cancel',
  '准备地图对象': 'Preparing map objects', '更新星球预览': 'Updating planet preview', '裁剪边缘对象': 'Clipping objects at the edge', '保存平面项目': 'Saving plane project',
  '截取区域对象': 'Extracting area objects', '已进入局部编辑，完成后请点击“保存编辑”': 'Local editing started. Click “Save edits” when finished.',
  '局部编辑已就绪': 'Local edit is ready', '进入局部编辑失败：': 'Could not enter local edit: ', '保存局部编辑': 'Saving local edits', '取消局部编辑': 'Cancel local edits',
  '合并区域编辑': 'Merging area edits', '写回星球局部编辑': 'Writing local edits back to the planet', '已写回星球数据': 'Planet data updated',
  '已恢复原星球数据': 'Original planet data restored', '保存编辑失败：': 'Could not save edits: ', '取消编辑失败：': 'Could not cancel edits: ',
  '局部编辑存档无效': 'Invalid local edit recovery data',
  '读取平面地图': 'Reading plane map', '请选择平面地图项目': 'Select a plane map project', '此平面项目不是从当前星球截取的编辑区域': 'This plane project was not cropped from the current planet',
  '星球投影参数已改变，无法将截取区域写回原位置': 'Planet projection settings changed; the cropped area cannot be written back to its original location',
  '星球项目在写回过程中已切换': 'The planet project changed during writeback', '写回星球局部文件': 'Writing local changes to the planet file', '已将截取区域的编辑写回星球': 'Cropped area edits were written back to the planet',
  '导入平面地图': 'Import plane map', '地图超出墨卡托可用纬度范围，请移动位置或缩小源地图': 'The map exceeds Mercator’s usable latitude range. Move it or reduce its size.',
  '截取平面地图': 'Crop plane map', '截取项目的画布尺寸已改变，无法准确写回原区域': 'The cropped project canvas size changed; it cannot be written back accurately to the original area',
  '进入局部编辑': 'Enter local editing', '取消编辑将丢失当前区域的修改，确定取消吗？': 'Cancel editing and lose changes to this area?',
  '导入失败：': 'Import failed: ', '底图缺少地理范围，无法建立索引': 'Basemap has no geographic bounds and cannot be indexed',
  '底图缺少地理定位网格': 'Basemap has no geolocation grid', '底图的地理定位网格无法准确还原': 'Could not accurately restore the basemap geolocation grid',
  '底图坐标系暂不支持：EPSG:': 'Basemap coordinate system is not supported yet: EPSG:', '暂不支持，请先重投影为 WGS84、Web Mercator 或 UTM': ' is not supported yet. Reproject to WGS84, Web Mercator, or UTM first.',
  'GeoTIFF 坐标系 EPSG:': 'GeoTIFF coordinate system EPSG:', 'GeoTIFF 地理范围无效': 'Invalid GeoTIFF geographic bounds',
  'GeoTIFF 地理变换不可逆': 'GeoTIFF geotransform is not invertible', 'GeoTIFF 不在墨卡托可用纬度范围内': 'GeoTIFF lies outside Mercator’s usable latitude range',
  '按经纬度重投影 GeoTIFF': 'Reproject GeoTIFF using geographic coordinates', '底图渲染失败': 'Basemap rendering failed',
  '无法执行变换': 'Could not perform the transformation', '删除星球底图': 'Delete planet basemap', '显示星球底图': 'Show planet basemap', '隐藏星球底图': 'Hide planet basemap',
  '赤道半径应在 1 至 100000000 米之间': 'Equatorial radius must be between 1 and 100,000,000 metres', '扁率应在 0 至 0.5 之间': 'Flattening must be between 0 and 0.5',
  '不支持此星球投影': 'This planet projection is not supported', '中央经线应在 -180° 至 180° 之间': 'Central meridian must be between −180° and 180°',
  '请输入有效经纬度；纬度范围为 ±90°': 'Enter valid coordinates. Latitude must be within ±90°.', '请输入有效经纬度；墨卡托纬度范围为 ±85.051129°': 'Enter valid coordinates. Mercator latitude must be within ±85.051129°.',
  '请选择有宽度和高度的区域': 'Select an area with a non-zero width and height', ' · 截取': ' · crop', '裁剪地理底图': 'Crop geographic basemap',
  '裁剪重投影图片': 'Crop reprojected image', '裁剪图片与 SVG 装饰': 'Crop image and SVG decoration', '文件无法打开，请检查是否已移动或删除': 'Could not open the file. Check whether it was moved or deleted.',
  '底图地理范围无效': 'Invalid basemap geographic bounds', '导入失败': 'Import failed', '已进入局部编辑': 'Local editing started',
  '图层编号': 'Layer number', '仅查看此类别': 'View this category only', '仅查看此图层': 'View this layer only', '仅查看此': 'View only this ',
  '仅查看此SVG 素材': 'View this SVG asset only', '仅查看此图片': 'View this image only',
  ' · 中键拖动平移': ' · pan with the middle mouse button', '选择区域对角 · Esc 取消': 'Select opposite corners of the area · Esc to cancel',
  '所选区域超出墨卡托投影的有效纬度（±85.051129°），无法生成平面地图': 'The selected area exceeds Mercator’s valid latitude range (±85.051129°); a plane map cannot be created.',
  '请选择有面积的截取区域': 'Select a crop area with non-zero area', '视角高度 ': 'Camera altitude ', '° · 纬度 ': '° · latitude ',
  '仅显示此图层': 'Show this layer only',
  '此缓和曲线已不再与参考元素平滑连接': 'This transition curve is no longer smoothly connected to its reference geometry',
  '此处连接了超过两条缓和曲线，无法确定唯一线路': 'More than two transition curves meet here, so a unique route cannot be determined',
  '尚未选择缓和曲线': 'No transition curve is selected', '这两段缓和曲线在此重合，但没有建立连续连接': 'These two transition curves meet here but are not joined continuously',
  '这两段缓和曲线在此断开，相距 ': 'These two transition curves are disconnected here by ',
  '此接点所在的线路存在分叉，无法确定唯一走向': 'The line branches at this connection, so a unique direction cannot be determined',
  '此接点的线路方向不平滑；可切换缓和曲线候选或调整参考元素': 'The line is not smooth at this connection. Try another transition candidate or adjust the reference geometry.',
  '圆弧拼接需要经过超过半圈的不可见弧': 'Joining these arcs would require an unseen arc longer than half a circle',
  '完整圆只有一个接点；请修剪为圆弧或再接一条缓和曲线': 'A full circle has only one connection point. Trim it to an arc or connect another transition curve.',
  '此接点没有与前一段平滑接合': 'This connection is not smooth with the previous segment', '这段缓和曲线与已选线路不连通': 'This transition curve is not connected to the selected route',
  '此处有多个相切参考元素，无法确定唯一线路': 'Several tangent reference elements meet here, so a unique route cannot be determined',
  '此参考元素在标记位置未接入已选线路': 'This reference element does not connect to the selected route at the marked point',
  '两端既有道路的通行方向冲突；线路仍已生成': 'The travel directions of the existing roads at each end conflict. The route was still created.',
  '请点击交点两侧要移除的部分': 'Click the parts on either side of the intersection to remove them', '交点不在线段上': 'The intersection is not on the segment',
  '请选择线路中间的节点': 'Select an interior node on the path', '只能断开线路': 'Only paths can be broken', '节点不在线路上': 'The node is not on the path',
  '只能合并两条线路': 'Only two paths can be joined', '两条线的端点必须重合': 'The endpoints of both paths must coincide', '裁剪区域无效': 'Invalid crop area',
  '请在同一条边界上选择节点': 'Select nodes on the same boundary', '至少选择两个节点才能复制为路径': 'Select at least two nodes to copy them as a path',
  '剪贴板中没有有效节点路径': 'The clipboard contains no valid node path', '剪贴板分类无效': 'Invalid clipboard category',
  '请先选择对象': 'Select an object first', '剪贴板中没有有效对象': 'The clipboard contains no valid objects',
  '剪贴板坐标无效': 'Invalid clipboard coordinates', '目标图层不存在': 'The target layer does not exist', '请选择面边界上的节点': 'Select nodes on an area boundary',
  '生成接入道至少需要两条单向道路': 'At least two one-way roads are required to create a road connection',
  '生成渠化道至少需要两条单向道路': 'At least two one-way roads are required to create a channelized turn',
  '该功能仅对普通的单向道路路径生效': 'This tool only works with ordinary one-way road paths',
  '所选道路过于复杂，无法生成渠化道': 'The selected roads are too complex to create a channelized turn',
  '所选道路在画面内没有可生成的顺向渠化道': 'No forward channelized turn can be created from the selected roads in the current view',
  '接入要求路径的起点或终点位于目标路径上': 'A connecting path must start or end on the target path',
  '接入半径超过了路径可用长度，或路径方向无法平滑连接': 'The connection radius exceeds the available path length, or the path direction cannot connect smoothly',
  '画面内没有可接入的丁字交叉点': 'There is no T-junction to connect to in the current view',
  '请选择道路作为主路和辅路类型': 'Select roads for the main-road and frontage-road roles', '辅路参数无效': 'Invalid frontage-road settings',
  '重叠距离不能超过两条道路半宽之和': 'The overlap distance cannot exceed the sum of the two road half-widths',
  '误差过大会使面退化，请减小误差': 'This error tolerance would collapse the area. Reduce it.',
  '误差过大会使线路退化，请减小误差': 'This error tolerance would collapse the path. Reduce it.',
  '此次简化会造成自交或破坏孔洞，请减小误差': 'This simplification would create a self-intersection or damage a hole. Reduce the tolerance.',
  '此次简化会使线路自交，请减小误差': 'This simplification would make the path self-intersect. Reduce the tolerance.',
  '平滑后会产生自交，请减小最大允许偏差': 'Smoothing would create a self-intersection. Reduce the maximum allowed deviation.',
  '此次平滑会破坏面或孔洞，请减小最大允许偏差': 'Smoothing would damage an area or hole. Reduce the maximum allowed deviation.',
  '道路偏移参数无效': 'Invalid road offset settings', '道路坐标无效': 'Invalid road coordinates', '道路方向无效': 'Invalid road direction',
  '道路参数无效': 'Invalid road settings', '此图层不支持智能道路': 'This layer does not support smart roads',
  '中心线与派生道路不能合并；请分别选择中心线或派生道路': 'A centreline cannot be joined to a derived road. Select either the centrelines or the derived roads.',
  '不同道路类型应保留为两个对象': 'Different road types must remain separate objects',
  '合并智能道路时请选择两条道路的端点': 'To join smart roads, select an endpoint on each road', '道路长度无效': 'Invalid road length',
  '无法读取图片': 'Could not read the image', '读取图片': 'Read image',
  '当前星球与地球不同，已保留原始经纬度并按当前星球重新投影。': 'This planet differs from Earth. The original coordinates were kept and projected onto the current planet.',
  '已按经纬度定位并转换为当前星球投影。': 'Positioned by longitude and latitude, then converted to the current planet projection.',
  '已读取地理信息，无需指定比例尺。': 'Geographic information was read; no scale needs to be specified.',
  '读取素材': 'Read asset', '导入素材': 'Import asset', '导入尺寸无效': 'Invalid import dimensions', '创建素材与图层': 'Create asset and layer',
  '素材已导入，复杂矢量装饰保留在底图中': 'The asset was imported. Complex vector decoration remains in the basemap.',
  '请先完成当前素材的导入': 'Finish importing the current asset first', '比例必须为正数': 'Scale must be greater than zero',
  '合并星球项目': 'Merge planet projects', '转换星球坐标': 'Convert planet coordinates', '向右偏移 / m': 'Offset right / m', '向下偏移 / m': 'Offset down / m',
  '合并项目': 'Merge projects', '复制对象与素材': 'Copy objects and assets', '行政关系引用了不存在或无效的边界': 'An administrative relation refers to a missing or invalid boundary',
  '行政边界未闭合或存在分支': 'The administrative boundary is open or branched', '行政关系中存在重叠的重复边界': 'The administrative relation contains overlapping duplicate boundaries',
  '地名不在其关联边界围成的区域内': 'The place name lies outside its associated boundaries', '请选择地名和行政边界': 'Select a place name and an administrative boundary',
  '工程类别无效': 'Invalid engineering category', '工程参考线缺少坐标，无法转换投影': 'An engineering reference line has no coordinates and cannot be reprojected',
  '请选择已有图层的外观': 'Choose the appearance of an existing layer', '遮挡关系': 'Occlusion order', '交叉': 'Crossing',
  '反转遮挡关系': 'Reverse occlusion order', '位于上方': 'Above', '位于下方': 'Below', '地图尺寸无效': 'Invalid map dimensions',
  '星球参数缺失': 'Planet parameters are missing', '星球地理分块数据无效': 'Invalid planet geographic tile data', '星球节点经纬度无效': 'Invalid planet node coordinates',
  '项目结构不完整': 'The project structure is incomplete', '项目坐标系或名称无效': 'Invalid project coordinate system or name',
  '图层样式无效': 'Invalid layer style', '节点坐标无效': 'Invalid node coordinates', '地图对象无效': 'Invalid map object', '对象样式无效': 'Invalid object style',
  '对象属性无效': 'Invalid object properties', '桥梁区段无效': 'Invalid bridge section', '面的孔洞数据无效': 'Invalid area hole data',
  '对象显示级别无效': 'Invalid object visibility level', '文字设置无效': 'Invalid text settings', '参考图片无效': 'Invalid reference image', '图片变换参数无效': 'Invalid image transform settings',
  '现有轨道与引线空间无法满足站台最小宽度': 'The existing tracks and lead space cannot meet the minimum platform width',
  '该位置无法放置站台': 'A platform cannot be placed here', '此处铁路间距不足，无法生成站台': 'The tracks are too close together to create a platform here',
  '项目自定义图层列表无效': 'Invalid project custom-layer list', '项目自定义图层定义无效：': 'Invalid project custom-layer definition: ',
  '请选择一个自定义对象': 'Select a custom object', '请选择有效类别': 'Select a valid category', '请选择项目自定义图层': 'Select a project custom layer',
  '未知': 'Unknown', '未知属性': 'Unknown property', '属性选项无效': 'Invalid property option', '请输入非负有效数值': 'Enter a valid non-negative number',
  '对象引用了不存在的节点': 'The object refers to a missing node', '节点坐标不是有效数字': 'Node coordinates are not valid numbers', '对象没有节点': 'The object has no nodes',
  '对象或孔洞的节点数量不足': 'The object or hole has too few nodes', '存在相邻重复节点': 'Adjacent nodes are duplicated', '孔洞面积为零': 'The hole has zero area',
  '面面积为零': 'The area has zero area', '线路长度为零': 'The path has zero length', '边界或线路存在自交': 'The boundary or path self-intersects',
  '孔洞与其他边界相交': 'The hole intersects another boundary', '孔洞位于面外': 'The hole lies outside the area', '两个孔洞重叠或互相包含': 'Two holes overlap or contain one another',
  '两个对象的分类和几何完全重叠': 'Two objects of the same category and geometry overlap completely', '行政关系引用了不存在的地名': 'An administrative relation refers to a missing place name',
  '对象的部分区段重叠，请确认是否符合绘图意图': 'Part of this object overlaps another section. Check that this is intentional.',
  '道路端点接近其他道路，请确认是否需要对齐': 'A road endpoint is near another road. Check whether they should be aligned.',
  '对象显示级别权限无效：': 'Invalid object visibility permission: ', '历史记录字符串无效': 'Invalid history record string',
  '历史记录缺少样式配置': 'The history record is missing style settings', '历史记录缺少素材': 'The history record is missing assets',
  '历史记录缺少节点数据': 'The history record is missing node data', '历史记录缺少节点序列': 'The history record is missing a node sequence',
  '项目设置数值无效：': 'Invalid project setting value: ', '项目设置开关无效': 'Invalid project setting toggle', '常用分类设置无效': 'Invalid favourite category settings',
  '图层显示级别无效': 'Invalid layer visibility level', '边缘吸附模式无效': 'Invalid edge snapping mode', '拖动方式无效': 'Invalid drag action',
  '添加节点与移动节点不能使用同一个按键': 'Insert-node and move-node actions cannot use the same key', '快捷键设置无效': 'Invalid shortcut settings', '快捷键格式无效：': 'Invalid shortcut format: ',
  '磁盘空间不足，历史记录暂未写入；当前会话的撤销记录仍保留。释放空间后将自动重试。': 'Not enough disk space to save history. Undo remains available in this session; saving will retry when space is available.',
  '历史记录写入失败：': 'Could not write history: ', '请输入有效颜色': 'Enter a valid colour', ' 位移': ' offset', ' · 完成': ' · complete',
  ' · 视角高度 ': ' · view altitude ', ' 暂不支持，请先重投影为 WGS84、Web Mercator 或 UTM': ' is not supported yet. Reproject to WGS84, Web Mercator, or UTM first.',
  '点击选择按钮进入选择': 'Click Select to enter selection mode', ' · 中键拖动平移': ' · pan with the middle mouse button',
  '在图层选择框中输入编号或滚动选择分类。': 'Type a number in the layer picker or scroll to choose a category.',
  '绘制和继续绘制时，': 'While drawing or continuing a path, ', '/Esc/双击保存当前绘制。': '/Esc/double-click to finish the current drawing.',
  '悬停端点后继续绘制': 'Continue drawing by hovering over an endpoint', '临时取消吸附': 'Temporarily disable snapping', '固定方向': 'Lock the direction',
  'Shift/Ctrl 追加选择节点或对象；框选可选择多个对象的节点。': 'Use Shift/Ctrl to add nodes or objects to the selection. Box select can select nodes from multiple objects.',
  '反转节点顺序': 'Reverse node order', '右键可新增节点、生成辅路、设置尽头样式和更改图层。': 'Right-click to insert nodes, create frontage roads, set endpoint styles, or change layers.',
  '样式对象无效：': 'Invalid style object: ', '宽度单位无效：': 'Invalid width unit: ', '面内图标选项无效：': 'Invalid area-icon option: ',
  '面内图标数值无效：': 'Invalid area-icon value: ', '面内图标停止层级不能小于起始层级：': 'An area icon stop level cannot be lower than its start level: ',
  '面内图标面积规则无效：': 'Invalid area-icon area rule: ', '面内图标颜色无效：': 'Invalid area-icon colour: ', '遮挡优先级无效：': 'Invalid occlusion priority: ',
  '编号样式无效：': 'Invalid numbering style: ', '编号开关无效：': 'Invalid numbering toggle: ', '编号颜色无效：': 'Invalid numbering colour: ',
  '编号数值无效：': 'Invalid numbering value: ', '编号显示区间无效：': 'Invalid numbering visibility range: ', '编号排列方式无效：': 'Invalid numbering layout: ',
  '编号字符或行数限制无效：': 'Invalid numbering character or line limit: ', '样式颜色无效：': 'Invalid style colour: ', '样式数值无效：': 'Invalid style value: ',
  '图标显示选项无效：': 'Invalid icon visibility option: ', '样式透明度无效：': 'Invalid style opacity: ', '图标描边宽度无效：': 'Invalid icon outline width: ',
  '遮挡关系类型无效：': 'Invalid occlusion relationship type: ', '样式图标无效：': 'Invalid style icon: ', '图标形状无效：': 'Invalid icon shape: ',
  '图标避让方式无效：': 'Invalid icon collision mode: ', '图标避让优先级应为 0–100：': 'Icon collision priority must be 0–100: ',
  '面边线宽度无效：': 'Invalid area-edge width: ', '面边线显示面积无效：': 'Invalid area-edge display area: ', '面边线不透明度无效：': 'Invalid area-edge opacity: ',
  '沿线图案无效：': 'Invalid line pattern: ', '沿线图案尺寸无效：': 'Invalid line-pattern size: ', '附加描边无效：': 'Invalid additional outline: ',
  '面纹理内容过大：': 'Area texture is too large: ', '面纹理无效：': 'Invalid area texture: ', '面纹理类型无效：': 'Invalid area texture type: ',
  '面纹理参数无效：': 'Invalid area texture settings: ', '面纹理透明度无效：': 'Invalid area texture opacity: ', '面纹理颜色无效：': 'Invalid area texture colour: ',
  '样式线型无效：': 'Invalid style line pattern: ', '样式辅助线型无效：': 'Invalid secondary line pattern: ', '样式边框线型无效：': 'Invalid outline pattern: ',
  '样式虚线单位无效：': 'Invalid dash unit: ', '样式虚线序列无效：': 'Invalid dash sequence: ', '样式渲染方式无效：': 'Invalid rendering mode: ',
  '线条渲染规则无效：': 'Invalid line-rendering rule: ', '桥梁符号样式无效：': 'Invalid bridge-symbol style: ', '样式宽度过渡无效：': 'Invalid width transition: ',
  '线路结构样式无效：': 'Invalid route-structure style: ', '线路结构类型无效：': 'Invalid route-structure type: ', '文字样式无效：': 'Invalid text style: ',
  '行政边界文字选项无效：': 'Invalid administrative-boundary label option: ', '文字颜色无效：': 'Invalid text colour: ', '文字样式数值无效：': 'Invalid text-style value: ',
  '文字位置数值无效：': 'Invalid text-position value: ', '文字透明度无效：': 'Invalid text opacity: ', '文字显示级别无效：': 'Invalid label visibility level: ',
  '文字显示级别范围无效：': 'Invalid label visibility range: ', '文字碰撞分组无效：': 'Invalid label collision group: ', ' 样式': ' style',
  '样式文件格式无效': 'Invalid style-file format', '样式文件包含无效图层：': 'The style file contains an invalid layer: ', '样式级别区间无效': 'Invalid style zoom ranges',
  '样式级别区间图层无效：': 'Invalid layer in style zoom ranges: ', '样式级别区间内容无效：': 'Invalid style zoom-range content: ',
  '样式级别区间范围无效：': 'Invalid style zoom-range bounds: ', '样式主题无效': 'Invalid style theme', '样式背景颜色无效': 'Invalid style background colour',
  '样式水域颜色无效': 'Invalid style water colour', '样式图层顺序无效': 'Invalid style layer order', '未知预设样式：': 'Unknown style preset: ',
  '样式压缩包路径无效': 'Invalid path in the style archive',
  '样式压缩包根目录缺少 style.json': 'The style archive root is missing style.json', '样式缺少图标：': 'The style is missing an icon: ',
  '无法读取预设样式文件': 'Could not read the preset style file', '快捷键设置无效': 'Invalid keyboard shortcut settings',
  '填充计算器启动失败：': 'Could not start the fill worker: ', '填充已关闭': 'Fill tool closed',
  '用地轮廓校验未通过，请重新选择该区域': 'Land outline validation failed. Select the area again.',
  '填充计算线程未能启动': 'Could not start the fill worker', '附近没有可用于生成城市边缘建筑的道路': 'No nearby road can be used to generate city-edge buildings',
  '附近的道路区段过短，请选择更长的一段道路': 'The nearby road segment is too short. Choose a longer segment.',
  '该位置离道路过远，请靠近道路或增加城市边缘进深': 'This point is too far from a road. Move closer or increase the city-edge depth.',
  '该处道路弯曲过大，请换一处位置或减小城市边缘进深': 'The road curves too sharply here. Choose another point or reduce the city-edge depth.',
  '所选风格无法匹配该段道路，请增加城市边缘长度或进深': 'This building style does not fit the road segment. Increase the city-edge length or depth.',
  '所选风格无法匹配这个范围，请扩大范围或切换建筑风格': 'This building style does not fit this area. Expand the area or choose another style.',
  '该范围内没有足够空间放置建筑': 'There is not enough room for buildings in this area', '该位置没有足够空间放置建筑': 'There is not enough room for a building here',
  '该位置被水域、建筑群或过窄区域占用': 'This point is occupied by water, a building cluster, or a narrow gap',
  '该位置没有足够宽的建筑生成区域': 'The building area here is not wide enough', '请点击一个用地面': 'Click a land-use area',
  '该位置没有可生成建筑的区域': 'There is no area here where buildings can be generated', '当前范围暂时没有找到新的切分与模板组合，原结果已保留': 'No new subdivision and template combination was found. The previous result was kept.',
  '闭合路径至少需要三个节点': 'A closed path needs at least three nodes', '草图中有无效节点': 'The sketch contains an invalid node',
  '请选择有足够长度的草图线': 'Select a sketch line that is long enough', '请在闭合线路上断开一个位置后再调整线形': 'Break the closed line at one point before adjusting its alignment',
  '请选择包含有效节点的路径': 'Select a path with valid nodes', '接入切线已改变': 'The connection tangent changed',
  '分区接合未收敛': 'The segmented join did not converge', '接合后的端点切线需要重新拟合': 'The endpoint tangent needs to be fitted again after joining',
  '局部分组未保留明确弯道，改用整段拟合': 'Local grouping did not preserve a clear curve; fitting the full path instead',
  '接合偏移过大，重新比较分段方案': 'The join offset is too large. Comparing segmented options again.',
  '当前草图与参数无法同时满足接入切线，请增加线路长度或调整走向': 'The sketch and settings cannot both meet the connection tangent. Extend the path or change its direction.',
  '当前参数无法生成连续的铁路，请调整草图走向': 'These settings cannot produce a continuous railway. Change the sketch direction.',
  '请选择至少两个相邻节点': 'Select at least two adjacent nodes', '线间距过大，偏移后发生交叉，请减小线间距': 'Track spacing is too large and the offset crosses itself. Reduce the spacing.',
  '选择一条路径或面以开始': 'Select a path or area to begin', '请选择连续的一段节点': 'Select one continuous run of nodes',
  '选择铁路或草图线以开始': 'Select a railway or sketch line to begin', '所选草图已改变，请重新预览': 'The selected sketch changed. Preview it again.',
  '草图已改变，请重新预览': 'The sketch changed. Preview it again.', '接入线路已改变，请重新预览': 'The connecting line changed. Preview it again.',
  '草图端点已改变，请重新预览': 'A sketch endpoint changed. Preview it again.', '线路区段端点无效': 'Invalid line-section endpoint',
  '当前范围内无法生成满足引线半径的平顺线形，请留出更长的引线空间': 'There is not enough lead space here to meet the lead radius. Leave more room for the lead.',
  '当前引线空间无法保持相邻股道间距': 'The available lead space cannot maintain the spacing between adjacent tracks',
  '现有轨道与引线空间无法满足站台最小宽度': 'The existing tracks and lead space cannot meet the minimum platform width',
  '未知面运算': 'Unknown area operation', '请先选择至少两个面': 'Select at least two areas first',
  '现有轨道与引线空间无法满足站台宽度': 'The existing tracks and lead space cannot fit the specified platform width.',
  '排除重叠区域目前需要恰好选择两个面': 'Subtracting an overlap currently requires exactly two areas', '请先选择两个面': 'Select two areas first',
  '主体对象已不存在': 'The source object no longer exists', '孔洞至少需要三个节点，且不能自交': 'A hole needs at least three nodes and must not self-intersect',
  '孔洞必须完整位于面的填充区域内': 'A hole must lie entirely inside the filled area',
  '孔洞不能接触外边界或已有孔洞；裁开区域请使用相减': 'A hole cannot touch the outer boundary or another hole. Use Subtract to cut through an area.',
  '区段类型无效': 'Invalid section type', '桥梁段只能设置在线路上': 'Bridge sections can only be placed on paths', '桥梁端点必须在线上': 'Bridge endpoints must lie on the path',
  '请选择两个不同位置': 'Choose two different points', '请选择线路节点': 'Select a path node', '所选节点不在线路上': 'The selected node is not on a path',
  '同一条线请选择首尾节点': 'On one path, select its two endpoints', '请选择至少两条可连接的路径': 'Select at least two paths that can be connected',
  '没有可连接的端点链；交会端点只能由两条路径共用': 'No chain of endpoints can be connected. An intersection endpoint can only be shared by two paths.',
  '连接端点已发生变化': 'The connection endpoints changed', '缓和段短于设计参考值 ': 'The transition is shorter than the design reference value ',
  '缓和段短于设计参考长度': 'The transition is shorter than the design reference length', '过渡圆弧半径低于设计参考值 ': 'The transition arc radius is below the design reference value ',
  '仅查看此': 'View only this ', '仅查看此图层': 'View this layer only', '仅查看此类别': 'View this category only',
  '教育类型': 'Education type', '中小学': 'Primary or secondary school', '大学': 'University', '学院': 'College', '幼儿园': 'Kindergarten', '地铁站': 'Subway station',
  '描边线形': 'Outline pattern', '每侧描边宽度 / px': 'Outline width per side / px', '描边总宽 / px': 'Total outline width / px',
  '描边总宽（含主线）/ px': 'Total width including main line / px', '附加边线 ': 'Additional outline ', '宽度 / px': 'Width / px', '偏移 / px': 'Offset / px',
  '不透明度（0–1）': 'Opacity (0–1)', '正常': 'Regular', '粗体': 'Bold', '避让优先级': 'Collision priority', '描边宽度 / px': 'Stroke width / px',
  '点': 'Dot', '最小屏幕宽度 / px': 'Minimum screen width / px', '虚线单位': 'Dash units', '旋转方向': 'Rotation direction',
  '顺时针旋转': 'Rotate clockwise', '逆时针旋转': 'Rotate counterclockwise', '保持宽高比例（已开启），点击取消': 'Aspect ratio locked; click to unlock',
  '保持宽高比例（已关闭），点击开启': 'Aspect ratio unlocked; click to lock', '最小化': 'Minimise', '全屏': 'Full screen',
  '原始值：': 'Raw value: ', '导入 GeoTIFF': 'Import GeoTIFF', 'GeoTIFF 需要在桌面版导入': 'GeoTIFF files must be imported in the desktop app',
  '线宽 / m': 'Line width / m', '线宽 / m" data-export-width="': 'Line width / m" data-export-width="',
  'group:图片': 'group:Images', 'group:矢量对象': 'group:Vector objects', 'group:OFMP数据': 'group:OFMP data',
  '地铁 1 号线': 'Metro line 1', '合并 OFMP 项目': 'Merge OFMP project', '矢量对象': 'Vector objects',
  '日本住宅街区': 'Japanese residential block', '欧洲城市街区': 'European urban block', '北美住宅街区': 'North American residential block',
  '中国住宅小区': 'China housing', '综合住宅': 'Mixed residential', '传统商业街区': 'Traditional commercial block',
  '办公街区': 'Office block', '工业街区': 'Industrial block',
  '常规地铁': 'Metro – standard', '紧凑地铁': 'Metro – compact', '快速地铁': 'Metro – express', '独立路权轻轨': 'Light rail – exclusive right of way',
  '街道轻轨': 'Light rail – street running', '普速干线': 'Conventional main line', '快速干线': 'Fast main line', '区域铁路': 'Regional railway',
  '山区与地方支线': 'Mountain and local branch', '工业与货场线路': 'Industrial and freight-yard track', '新干线式高速铁路': 'Shinkansen-style high-speed rail',
  '高速铁路 · 250 km/h': 'High-speed rail · 250 km/h', '高速铁路 · 300 km/h': 'High-speed rail · 300 km/h', '高速铁路 · 350 km/h': 'High-speed rail · 350 km/h',
  'GB 50157—2013 A型车正线一般最小半径350m；按60km/h的50m缓和长度换算定曲率变化率，夹直线采用0.5V。': 'GB 50157—2013: 350 m typical minimum radius for Type A metro trains; curvature rate derived from a 50 m transition at 60 km/h, with a 0.5V tangent between curves.',
  'GB 50157—2013 B型车困难地段250m；按50km/h的45m缓和长度和25m夹直线换算。': 'GB 50157—2013: 250 m for constrained Type B metro sections; curvature rate derived from a 45 m transition at 50 km/h, with a 25 m tangent.',
  'GB 50157—2013 100km/h、800m圆曲线的85m缓和长度，夹直线采用0.5V；为地图线形档位。': 'GB 50157—2013: 85 m transition for an 800 m curve at 100 km/h; tangent length is 0.5V. Adapted as a mapping preset.',
  'Valley Metro桥梁段300英尺（91.44m）最小半径的量级取100m；25m缓和及15m夹直线为制图等效参数。': 'Based on Valley Metro’s 300 ft (91.44 m) minimum bridge-track radius; 100 m radius, 25 m transition, and 15 m tangent are mapping equivalents.',
  'Valley Metro街道轨道100英尺（30.48m）最小半径的量级取35m；10m缓和及6m夹直线为制图等效参数。': 'Based on Valley Metro’s 100 ft (30.48 m) minimum street-track radius; 35 m radius, 10 m transition, and 6 m tangent are mapping equivalents.',
  '中国普速 120 km/h 半径尺度，结合英国回旋线与超高变化原则；缓和段为制图等效参考。': 'Based on Chinese conventional rail at 120 km/h, with UK clothoid and cant-transition principles; the transition is a mapping equivalent.',
  '中国 160 km/h 客货共线半径尺度；英德干线原则归并，缓和段为制图等效参考。': 'Based on Chinese 160 km/h mixed-traffic railway, combining UK and German main-line principles; the transition is a mapping equivalent.',
  '中国 80 km/h 及日本传统铁路常用线形尺度归并；不采用法规允许的极端小半径作一般默认。': 'Combines typical Chinese 80 km/h and Japanese conventional railway geometry; unusually tight statutory minima are not used as defaults.',
  '参考日本普通铁路 160 m、德国支线 180 m 的半径下限，采用 180 m；缓和和夹直线为制图参考。': 'Uses a 180 m radius based on 160 m for Japanese conventional rail and 180 m for German branches; transitions and tangents are mapping references.',
  '参考 BNSF 2023 工业线一般最大 10°弦定义曲率（约 175 m），采用 185 m 半径；20 m 缓和与 16 m 夹直线为制图参考，并非 AREMA 逐项校核。': 'Uses a 185 m radius, near the curvature implied by BNSF 2023’s typical 10° industrial-track chord (about 175 m); 20 m transition and 16 m tangent are mapping references, not a full AREMA check.',
  '日本整备新干线 4000 m 主要线形尺度；采用回旋线等效缓和段，非半正弦曲线的标准复现。': 'Based on the 4,000 m principal radius used for Japanese Shinkansen upgrades; uses an equivalent clothoid transition, not a standards-exact reproduction.',
  'TB 10621—2009 有砟参考，正常推荐缓和长度及一般条件夹直线，换算恒定曲率变化率。': 'Based on TB 10621—2009 ballasted-track guidance; recommended transition and ordinary tangent lengths are converted to a constant curvature rate.',
  'TB 10621—2009 正常推荐缓和长度和一般条件夹直线；换算恒定曲率变化率。': 'Based on TB 10621—2009 recommended transition and ordinary tangent lengths, converted to a constant curvature rate.',
  '中国高铁 300 km/h 参考；DB InfraGO 汉诺威—比勒费尔德项目大于 4300 m 的 300 km/h 尺度归入同档，采用中国参考参数。': 'Based on Chinese 300 km/h high-speed rail; the DB InfraGO Hanover–Bielefeld project’s >4,300 m radius is grouped here, using Chinese reference parameters.',
  '沿地面干道的行驶侧布置候车站点，避开高速、匝道、桥隧和路口占地。普通双向道路及几何上相邻的反向单行道以两侧成组为主，单行道以单站为主；同名站组、站距和路口附近分布取自实际 OSM 样本。': 'Place stops on the travel side of at-grade arterials, away from motorways, ramps, bridges, tunnels, and junction footprints. Two-way roads and adjacent opposite one-way roads tend to get paired stops; one-way roads tend to get a single stop. Stop groups, spacing, and junction proximity are based on OSM samples.',
  '识别干道平交路口中存在交叉车流的位置；单向丁字路口的单纯汇流或分流不设灯。排除服务路出入口、普通弯道、匝道、环岛和桥隧。不随机选点，不受种子或密度影响；已有信号灯不重复添加。': 'Find at-grade arterial junctions with crossing traffic. A one-way T-junction with only merging or diverging traffic gets no signal. Exclude service-road access, ordinary bends, ramps, roundabouts, bridges, and tunnels. Placement is rule-based, independent of seed or density, and does not duplicate existing signals.',
  '在人行路线横穿同一高度地面道路的位置，按道路等级生成人行横道，并跳过已有横道。': 'Place pedestrian crossings where walking routes cross roads at the same ground level. Use road class to determine frequency and skip existing crossings.',
  '按实际 OSM 数据分别统计每类店铺在商场、公寓、住宅、办公及商业建筑中的出现概率与出现后的数量，再结合面积、用地和临街条件安排位置。步行街和普通道路分别匹配，高速、快速路和匝道不提供临街加权。已有同类设施会减少新增量。': 'Use OSM-derived rates for each shop type by mall, apartment, residential, office, and commercial buildings, including counts when present. Placement also considers area, land use, and street frontage. Pedestrian streets and ordinary roads are treated separately; motorways, expressways, and ramps add no frontage weight. Existing amenities reduce new placements.',
  '按 OSM 样区的步道分布统计散布；已有同类设施会减少总量，并抑制附近的位置。需要范围内有步道、人行道、步行街或台阶。': 'Scatter based on path distributions in OSM samples. Existing amenities reduce the total and suppress nearby placements. The area must contain a path, footway, pedestrian street, or steps.',
  '移除地名': 'Remove place name', ' ‹ 返回': ' ‹ Back', '‹ 返回': '‹ Back', ' 启用吸附': ' Enable snapping',
  '保持宽高比例': 'Keep aspect ratio', '目标': 'Target', '位移': 'Translation', '编辑地图': 'Edit map', '新增 ': 'Added ', '删除 ': 'Deleted ', '替换 ': 'Replaced ',
  ' 个对象，生成 ': ' objects, generated ', ' 个对象': ' objects', ' 个地名': ' place names', '修改孔洞': 'Edit hole', '修改对象名称': 'Edit object name',
  '删除或简化节点': 'Delete or simplify nodes', '增加节点': 'Insert nodes', '修改桥梁或隧道区段': 'Edit bridge or tunnel section', '修改对象属性': 'Edit object properties',
  '移动节点或对象': 'Move nodes or objects', '修改交叉关系': 'Edit crossing relation', '修改项目设置': 'Edit project settings', '重命名地图': 'Rename map', '调整或导入底图': 'Adjust or import basemap',
  '导出尺寸必须为有效的正数': 'Export dimensions must be positive numbers', '无法读取图片预览源': 'Could not read the image preview source', '无法生成图片预览': 'Could not generate the image preview',
  '导出显示级别无效': 'Invalid export zoom level', '高速道路': 'Motorway', '快速道路': 'Expressway', '主干道 / 次干道': 'Primary / secondary roads', '普通公路': 'Ordinary road',
  '优先图标下方': 'Prefer below icon',
  '远景加宽系数': 'Overview width factor', '保底宽度 / px': 'Minimum width / px',
  '类别样式': 'Category Style', '编辑类别样式': 'Edit Category Style',
  '宽度换算和编号应在图层全局设置': 'Set width conversion and road references for the whole layer',
  '居住区道路 / 小径': 'Residential road / path', '公交专用道路': 'Busway', '赛道': 'Raceway', '真实比例': 'True scale',
  '地铁拟合结果包含无效几何': 'Rail alignment contains invalid geometry', '铁路拟合结果包含无效几何': 'Rail alignment contains invalid geometry',
  '线路过长，请分段调整线形': 'Path is too long; adjust it in sections', '拟合结果不满足最小曲线半径': 'The fitted alignment is below the minimum radius',
  '拟合结果不满足缓和曲线变化率': 'The fitted alignment violates the transition curvature rate', '拟合结果不满足最小夹直线长度': 'The fitted alignment has a tangent shorter than the minimum',
  '拟合结果的连接不连续': 'The fitted alignment is not continuous at a join', '最小半径应为 5–10000000 米': 'Minimum radius must be 5–10,000,000 m',
  '缓和曲线变化率应为 0.000001–100000 ×10⁻⁶ m⁻²': 'Transition curvature rate must be 0.000001–100,000 ×10⁻⁶ m⁻²',
  '最小夹直线长度应为 0–1000000 米': 'Minimum tangent length must be 0–1,000,000 m', '线形概括程度应为 0–100%': 'Alignment generalisation must be 0–100%',
  '线间距应大于 0 且不超过 10000 米': 'Track spacing must be greater than 0 and at most 10,000 m', '复线数量应为 1–50': 'Parallel track count must be 1–50',
  '请选择路径或面；导入的 SVG 请先转换为可编辑对象': 'Select a path or area. Convert imported SVG artwork to editable objects first.',
  '简化误差需大于 0，且不超过 1000000 米': 'Simplification tolerance must be greater than 0 and at most 1,000,000 m',
  '最大允许偏差应为 0.1–1000000 米': 'Maximum allowed deviation must be 0.1–1,000,000 m',
  'SVG 局部预览失败': 'Could not preview the SVG fragment', '素材超过 200 MB，请先缩小图片': 'The asset exceeds 200 MB. Reduce the image size first.',
  ' 张外部图片无法读取，请将图片嵌入 SVG 或放在 SVG 同目录下': ' external images could not be read. Embed them in the SVG or place them beside the SVG file.',
  'PDF 页面读取失败：': 'Could not read PDF page: ', '比例必须大于 0': 'Scale must be greater than 0', 'SVG 节点过多，请分批导入': 'The SVG has too many nodes. Import it in smaller batches.',
  'SVG 文件无效': 'Invalid SVG file', '旧 SVG 图片需要恢复局部地理投影后才能分离': 'Legacy SVG images need their local geographic projection restored before they can be separated.',
  '不支持此项目版本，请使用较新版本的 OFMP。': 'This project version is not supported. Open it with a newer version of OFMP.', '对象 ID 无效或重复': 'Object ID is invalid or duplicated',
  '图层名称需要 1–120 个字符': 'Layer names must contain 1–120 characters', '面内图标透明度应为 0–1：': 'Area icon opacity must be between 0 and 1: ',
  '样式图标 XML 无效：': 'Invalid icon SVG/XML: ', '面纹理 SVG 无效：': 'Invalid fill-pattern SVG: ', 'SVG 含有外部文件引用，请将图像嵌入 SVG 后导入': 'The SVG contains external references. Embed the images before importing it.',
  '密度倍率应为 0–10': 'Density multiplier must be 0–10', '导出显示级别应为 0–24': 'Export zoom level must be 0–24',
  '历史记录缺少 SVG 几何': 'History record is missing SVG geometry', '节点快捷操作只支持 Ctrl、Shift 或停用': 'Node shortcut actions support Ctrl, Shift, or Off',
  '样式图标 XML 无效：': 'Invalid icon SVG/XML: ', '导入 GeoTIFF': 'Import GeoTIFF',
  '移除地名': 'Remove place name', '组:矢量对象': 'Group: Vector objects',
  '恢复': 'Restore', '修复': 'Fix',
  '检查全部图层。错误需要修正，提醒与提示可按地图意图判断。':
    'Check every layer. Fix errors and review warnings and notices in the context of your map.',
  '暂无图片': 'No images yet', '仅查看图片': 'Show only images', '仅显示此底图': 'Show only this basemap',
  '生成更大建筑': 'Generate larger buildings', '生成更小建筑': 'Generate smaller buildings',
  '点击已有的面': 'Select an existing area', '绘制一个范围': 'Draw an area',
  '裁剪比例': 'Crop aspect ratio', '自由比例': 'Free ratio', '原始比例': 'Original ratio', '重置': 'Reset',
  '仅显示此图层': 'Show this layer only',
})) translations.set(zh, en);

const enToZh = new Map([...translations].map(([zh, en]) => [en, zh]));
const groupNames = new Map([
  ['标记', 'Places'], ['路网', 'Roads'], ['交通路线', 'Transport routes'], ['水系', 'Water'], ['建筑', 'Buildings'],
  ['用地', 'Land use'], ['设施', 'Amenities'], ['特殊线条', 'Special lines'], ['自定义', 'Custom'], ['矢量对象', 'SVG'],
]);
const objectLabels = new WeakMap();
const translatedAttributes = ['title', 'aria-label', 'placeholder', 'data-tooltip', 'label', 'alt'];
const textLabels = new WeakMap();
const excluded = 'svg#map, .map-caption, .map-label-editor-wrap, [data-no-translate]';
const categoryOverrides = {
  rail_branch: 'Branch railway', rail_industrial: 'Industrial railway', rail_preserved: 'Preserved railway',
  rail: 'Main railway', rail_highspeed: 'High-speed railway', rail_construction: 'Railway under construction',
  rail_disused: 'Disused railway', metro: 'Subway', narrow_gauge: 'Narrow-gauge railway',
  rail_station: 'Railway station', rail_halt: 'Railway halt', metro_station: 'Metro station', tram_stop: 'Tram stop',
  public_transport_platform: 'Public transport platform', platform_point: 'Platform', aerialway_station: 'Aerialway station',
  building_train_station: 'Train station', airport_terminal: 'Airport terminal', hospital_area: 'Hospital grounds',
  university: 'University grounds', college: 'College grounds', education: 'School', plaza: 'Pedestrian area',
  track_area: 'Sports track', junction: 'Road junction', bridge_name: 'Bridge label', boundary_admin1: 'Level 1 boundary',
  boundary_country: 'Country boundary', boundary_admin3: 'Level 3 boundary', boundary_state: 'State or province boundary',
  boundary_admin5: 'Level 5 boundary', boundary_county: 'County boundary', boundary_admin7: 'Level 7 boundary',
  boundary_local: 'Local boundary', boundary_admin9: 'Level 9 boundary', boundary_admin10: 'Level 10 boundary',
  contour: 'Contour line', contour_major: 'Major contour line', power_line: 'Power line',
  label_admin1: 'Admin level 1 place', label_admin3: 'Admin level 3 place', label_admin5: 'Admin level 5 place',
  label_admin7: 'Admin level 7 place', label_state: 'State or province', label_suburb: 'Suburb',
  label_neighbourhood: 'Neighbourhood', label_hamlet: 'Hamlet',
  road: 'Road (unclassified)', island: 'Island', water: 'Water',
  building_office: 'Office', building_commercial: 'Commercial', building_retail: 'Retail',
  building_supermarket: 'Supermarket', building_government: 'Government', building_school: 'School',
  building_university: 'University', building_hospital: 'Hospital', building_religious: 'Religious',
  building_civic: 'Civic', building_transportation: 'Transportation', building_fire_station: 'Fire station',
  building_sports_hall: 'Sports hall', building_parking: 'Parking', building_industrial: 'Industrial',
  building_service: 'Service', building_construction: 'Construction', bridge_area: 'Bridge',
  commercial: 'Commercial', retail: 'Retail', industrial: 'Industrial', religious: 'Religious',
  military: 'Military', institutional: 'Institutional', land_railway: 'Railway', depot: 'Depot',
  storage: 'Storage', garages: 'Garages', parking: 'Parking', rail_crossing: 'Level crossing',
  railway_miniature: 'Miniature railway', traffic_signals: 'Traffic signals', highway_elevator: 'Elevator',
  doctors: 'Doctors', fuel: 'Fuel', atm: 'ATM', toilets: 'Toilets', clothes: 'Clothes',
  convenience: 'Convenience', books: 'Books', bicycle: 'Bicycle', hardware: 'Hardware', rock: 'Stone',
  power_pole: 'Power pole', power_tower: 'Power pylon', svg_path: 'SVG path', svg_text: 'SVG text',
};
let currentLocale = 'zh-CN';
let observer;

for (const category of BASE_CATEGORIES) {
  if (categoryOverrides[category.id]) {
    translations.set(category.name, categoryOverrides[category.id]);
    continue;
  }
  const known = translations.get(category.name);
  if (known) continue;
  const osm = category.osm || {};
  const tag = Object.entries(osm).find(([key]) => !key.includes(':'));
  const value = tag?.[1];
  const layer = value ? String(value).replaceAll('_', ' ') : category.id.replaceAll('_', ' ');
  translations.set(category.name, layer.replace(/\b\w/g, (letter) => letter.toUpperCase()));
}
for (const [zh, en] of translations) enToZh.set(en, zh);
const osmPropertyLabels = new Map([
  ['oneway', 'One-way'], ['maxspeed', 'Speed limit / km/h'], ['surface', 'Surface'],
  ['access', 'Access'], ['lit', 'Lighting'], ['highway', 'Road type'], ['lanes', 'Lanes'],
  ['tracks', 'Number of tracks'], ['gauge', 'Track gauge / mm'], ['electrified', 'Electrification'],
  ['building:levels', 'Building levels'], ['building', 'Building'], ['parking', 'Parking type'],
  ['wheelchair', 'Wheelchair access'], ['leaf_type', 'Leaf type'], ['species', 'Species'],
  ['disputed', 'Disputed boundary'],
]);
const compositeEntries = [...translations]
  .filter(([zh]) => zh.length > 1 && /[\u3400-\u9fff]/.test(zh))
  .sort((a, b) => b[0].length - a[0].length);
const compositeByInitial = new Map();
for (const pair of compositeEntries) {
  const initial = pair[0][0];
  if (!compositeByInitial.has(initial)) compositeByInitial.set(initial, []);
  compositeByInitial.get(initial).push(pair);
}
const renderedText = new WeakMap();
function translateComposite(value) {
  let result = '';
  let complete = true;
  for (let index = 0; index < value.length;) {
    const match = compositeByInitial.get(value[index])?.find(([source]) => value.startsWith(source, index));
    if (match) {
      if (/[A-Za-z0-9]$/.test(result) && /^[A-Za-z0-9]/.test(match[1])) result += ' ';
      result += match[1];
      index += match[0].length;
      continue;
    }
    const character = value[index];
    if (/[\u3400-\u9fff]/.test(character)) complete = false;
    result += character;
    index++;
  }
  return complete ? result : value;
}

export function locale() { return currentLocale; }
export function defaultMapName() { return currentLocale.startsWith('en') ? 'New map' : '新地图'; }
export function defaultPlanetName() { return currentLocale.startsWith('en') ? 'New planet' : '新星球'; }
export function t(value) {
  const text = String(value ?? '');
  return currentLocale.startsWith('en') ? translateContent(text) : text;
}
export function propertyLabel(field) {
  const label = String(field?.label ?? '');
  return currentLocale.startsWith('en')
    ? osmPropertyLabels.get(String(field?.key ?? '')) || translateContent(label)
    : label;
}
export function groupLabel(value) {
  const text = String(value ?? '');
  return currentLocale.startsWith('en') ? groupNames.get(text) || t(text) : text;
}
export function categoryLabel(category) {
  if (!category) return '';
  return currentLocale.startsWith('en') ? translations.get(category.name) || category.id?.replaceAll('_', ' ') || category.name : category.name;
}
function canonicalText(node) {
  const value = node.nodeValue || '';
  return enToZh.get(value.trim()) ? value.replace(value.trim(), enToZh.get(value.trim())) : value;
}
function translateText(node) {
  const parent = node.parentElement;
  if (!parent || parent.closest(excluded)) return;
  let source = textLabels.get(node);
  if (source === undefined || (node.nodeValue !== source && node.nodeValue !== renderedText.get(node))) {
    source = canonicalText(node);
    textLabels.set(node, source);
  }
  if (currentLocale.startsWith('en')) {
    const leading = source.match(/^\s*/)?.[0] || '';
    const trailing = source.match(/\s*$/)?.[0] || '';
    const core = source.slice(leading.length, source.length - trailing.length || undefined);
    const label = parent.closest('label');
    const propertyKey = !parent.closest('select,option,datalist') && core.trim()
      ? label?.querySelector(':scope > [data-property]')?.dataset.property : null;
    const option = parent.closest('option');
    if (option && !option.hasAttribute('value')) option.value = option.value;
    const translated = propertyKey && osmPropertyLabels.has(propertyKey)
      ? osmPropertyLabels.get(propertyKey)
      : translateContent(core);
    const display = translated ? leading + translated + trailing : source;
    renderedText.set(node, display);
    if (node.nodeValue !== display) node.nodeValue = display;
  } else if (node.nodeValue !== source) node.nodeValue = source;
}
function translateContent(value) {
  if (translations.has(value)) return translations.get(value);
  // Electron wraps errors crossing the main-process boundary in an English
  // diagnostic. Translate the actual message before translating its UI prefix.
  const remoteError = value.match(/^([\s\S]*?)Error invoking remote method '[^']+': (?:[\w.]*Error: )?([\s\S]+)$/);
  if (remoteError) {
    const prefix = remoteError[1];
    const message = translateContent(remoteError[2]);
    return (prefix ? translateContent(prefix) : '') + message;
  }
  if (value.includes('点击选择按钮进入选择')) {
    return value
      .replace('点击选择按钮进入选择', 'Click Select to enter selection mode')
      .replace('中键拖动平移', 'pan with the middle mouse button')
      .replace('在图层选择框中输入编号或滚动选择分类。', 'Type a number or scroll to choose a category in the layer picker.')
      .replace('绘制和继续绘制时，', 'While drawing or continuing a path, ')
      .replace('保存当前绘制。', ' to finish the current drawing.')
      .replace('悬停端点后继续绘制', 'Hover over an endpoint to continue drawing')
      .replace('临时取消吸附', 'Temporarily disable snapping')
      .replace('固定方向', 'Lock the direction')
      .replace('追加选择', 'Add to selection')
      .replace('节点或对象；框选可选择多个对象的节点。', 'nodes or objects; box select can select nodes from multiple objects.')
      .replace('连接', 'Connect').replace('断开', 'Break').replace('反转节点顺序', 'Reverse node order')
      .replace('接入', 'Connect').replace('渠化', 'Channelize').replace('环岛', 'Roundabout')
      .replace('正交', 'Orthogonal').replace('工程', 'Engineering').replace('简化节点', 'Simplify nodes').replace('平滑线形', 'Smooth line')
      .replace('右键可新增节点、生成辅路、设置尽头样式和更改图层。', 'Right-click to insert nodes, create frontage roads, set endpoint styles, or change layers.');
  }
  const categoryStyle = value.match(/^类别样式[：:]\s*(.+)$/);
  if (categoryStyle) return `Category style: ${translateContent(categoryStyle[1])}`;
  const drawLayer = value.match(/^绘制(.+)$/);
  if (drawLayer && translations.has(drawLayer[1])) return `Draw ${translations.get(drawLayer[1])}`;
  const removeName = value.match(/^移除地名\s*(.+)$/);
  if (removeName) return `Remove place name “${removeName[1]}”`;
  const pageLabel = value.match(/^第\s*(\d+)\s*页$/);
  if (pageLabel) return `Page ${pageLabel[1]}`;
  const namedPage = value.match(/^(.*?)\s*·\s*第\s*(\d+)\s*页$/);
  if (namedPage) return `${namedPage[1]} · page ${namedPage[2]}`;
  const namedImage = value.match(/^(.*?)\s*·\s*图片$/);
  if (namedImage) return `${namedImage[1]} · image`;
  const groupedOption = value.split(' · ');
  if (groupedOption.length > 1 && groupedOption.every(label => translations.has(label)))
    return groupedOption.map(label => translations.get(label)).join(' · ');
  const engineeringCandidate = value.match(/^选择工程候选\s*(\d+)$/);
  if (engineeringCandidate) return `Select alignment candidate ${engineeringCandidate[1]}`;
  const pagedCount = value.match(/^(\d+)\s*\/\s*(\d+)\s*·\s*(\d[\d,]*)\s*个$/);
  if (pagedCount) return `${pagedCount[1]} / ${pagedCount[2]} · ${pagedCount[3]} items`;
  const previewCount = value.match(/^预览\s*(\d[\d,]*)\s*个$/);
  if (previewCount) return `Preview ${previewCount[1]} items`;
  const itemCount = value.match(/^(\d[\d,]*)\s*个$/);
  if (itemCount) return `${itemCount[1]} items`;
  const turnoutNumber = value.match(/^(\d+)\s*号$/);
  const simplifiedNodes = value.match(/^(\d+) → (\d+) 个节点，减少 (\d+) 个$/);
  if (simplifiedNodes) return `${simplifiedNodes[1]} → ${simplifiedNodes[2]} nodes, removed ${simplifiedNodes[3]}`;
  if (turnoutNumber) return `No. ${turnoutNumber[1]}`;
  const parallelSide = value.match(/^以当前线为(左边线|中心线|右边线)生成$/);
  if (parallelSide) return `Create parallel track with current line as ${translations.get(parallelSide[1])}`;
  const count = value.match(/^(\d[\d,]*)\s*个对象$/);
  if (count) return `${count[1]} objects`;
  const layers = value.match(/^展开\s*(\d+)\s*个图层$/);
  if (layers) return `Show ${layers[1]} more layers`;
  const adminLevel = value.match(/^行政(\d+)级（admin(\d+)）(?: · (国家|省 \/ 州|市 \/ 县|地方))?$/);
  if (adminLevel) {
    const suffix = ({ '国家': ' · Country', '省 / 州': ' · State / province', '市 / 县': ' · City / county', '地方': ' · Local' })[adminLevel[3]] || '';
    return `Admin level ${adminLevel[1]} (admin${adminLevel[2]})${suffix}`;
  }
  const composed = translateComposite(value);
  if (composed !== value) return composed.replace(/\b(?:[A-Za-z]+(?:\s+[A-Za-z]+)*)\s+\([^)]+\)/g, (item) => item.replace(/\s/g, '\u00a0'));
  if (value.includes('\n') || (value.includes('  ') && /\([^()]+\)/.test(value))) {
    let composed = value;
    for (const [zh, en] of compositeEntries) if (composed.includes(zh)) composed = composed.replaceAll(zh, en);
    if (composed !== value) return composed.replace(/\b(?:[A-Za-z]+(?:\s+[A-Za-z]+)*)\s+\([^)]+\)/g, (item) => item.replace(/\s/g, '\u00a0'));
  }
  const hints = value.split(/(\n|\s{2,})/);
  if (hints.length > 1) {
    const translated = hints.map((part) => translations.get(part.trim()) || part);
    if (translated.join('').replace(/[\s\n]/g, '') !== value.replace(/[\s\n]/g, '')) return translated.join('');
  }
  return value;
}
function translateElement(element) {
  if (!(element instanceof Element) || element.closest(excluded)) return;
  for (const attribute of translatedAttributes) {
    const value = element.getAttribute(attribute);
    if (value === null) {
      objectLabels.get(element)?.delete(attribute);
      continue;
    }
    let originals = objectLabels.get(element);
    if (!originals) objectLabels.set(element, (originals = new Map()));
    const previous = originals.get(attribute);
    const original = previous?.display === value ? previous.source : enToZh.get(value) || value;
    let next = original;
    if (currentLocale.startsWith('en')) {
      const favorite = original.match(/^常用(.+)$/);
      next = favorite
        ? `Favourite ${translations.get(favorite[1]) || favorite[1]}`
        : translateContent(original);
    }
    originals.set(attribute, { source: original, display: next });
    if (value !== next) element.setAttribute(attribute, next);
  }
}
function translateTree(root = document) {
  if (root instanceof Text) return translateText(root);
  if (root instanceof Element && root.closest(excluded)) return;
  if (root instanceof Element) translateElement(root);
  const walker = document.createTreeWalker(root, NodeFilter.SHOW_ELEMENT | NodeFilter.SHOW_TEXT, {
    acceptNode: node => node instanceof Element && node.matches(excluded)
      ? NodeFilter.FILTER_REJECT : NodeFilter.FILTER_ACCEPT,
  });
  let node;
  while ((node = walker.nextNode()))
    if (node instanceof Text) translateText(node);
    else translateElement(node);
}
export function setLocale(value) {
  currentLocale = String(value).toLowerCase().startsWith('en') ? 'en' : 'zh-CN';
  try { localStorage.setItem('ofmp.locale', currentLocale); } catch {}
  if (typeof document !== 'undefined') {
    document.documentElement.lang = currentLocale;
    document.documentElement.dataset.locale = currentLocale;
    translateTree();
    document.dispatchEvent(new CustomEvent('ofmp:localechange', { detail: { locale: currentLocale } }));
  }
  return currentLocale;
}
export function preferredLocale(language) {
  return /^zh(?:[-_]|$)/i.test(language || '') ? 'zh-CN' : 'en';
}

export function initI18n() {
  let saved = '';
  try { saved = localStorage.getItem('ofmp.locale') || ''; } catch {}
  const system = globalThis.desktop?.systemLanguage || globalThis.ofmpWelcome?.systemLanguage ||
    new URLSearchParams(location.search).get('systemLocale') || navigator.languages?.find(Boolean) || navigator.language;
  currentLocale = preferredLocale(saved || system);
  document.documentElement.lang = currentLocale;
  document.documentElement.dataset.locale = currentLocale;
  translateTree();
  observer?.disconnect();
  observer = new MutationObserver((records) => {
    const skipped = new WeakSet();
    for (const record of records) {
      if (skipped.has(record.target)) continue;
      if (record.target instanceof Element && record.target.closest(excluded)) {
        skipped.add(record.target);
        continue;
      }
      if (record.type === 'characterData') translateText(record.target);
      else {
        record.addedNodes.forEach((node) => {
          if (node.nodeType === Node.TEXT_NODE) translateText(node);
          else if (node.nodeType === Node.ELEMENT_NODE) translateTree(node);
        });
        if (record.type === 'attributes') translateElement(record.target);
      }
    }
  });
  observer.observe(document.documentElement, { subtree: true, childList: true, characterData: true, attributes: true, attributeFilter: translatedAttributes });
  return currentLocale;
}
