# OFMP 插件制作规范

OFMP 的桌面版（Electron）提供**插件市场**：顶栏“帮助”右侧的“插件市场”菜单可以打开本地插件管理器与插件商店。本地管理器自动扫描程序根目录下的 Local-plugin 文件夹，商店可以从内置离线示例源或自定义的 HTTP(S) 目录源安装插件。首次打开插件市场需阅读并同意《OFMP 插件市场协议》，之后可在市场右上角“插件市场协议”查看；协议版本更新时会再次要求确认。

插件运行在编辑器的渲染进程中，与编辑器具有相同的信任级别：可以注册菜单命令和地图右键菜单、调用宿主 API（包括主进程代发的 HTTP 请求）、直接操作 DOM/CSS。本文档说明插件如何制作、校验、安装和运行。

> Android 版和普通浏览器页面没有桌面的插件桥接（window.desktop），插件市场会显示不可用提示，插件无法运行。

## 快速开始

OFMP 仓库不包含插件源码或 `Local-plugin` 预装目录；`Local-plugin` 目录由应用在运行时自动创建。以下插件可通过内置插件商店安装（安装后位于 `Local-plugin/`）：

- `ofmp.ai.chat`：**AI 对话**，在地图右键菜单选择“对话…”，或在地图区域按 Shift+G 打开与插件市场一致的右侧抽屉；在抽屉设置中填写 OpenAI 兼容的 Base URL、模型名和 API Key 后即可对话。输入框为空时再次按 Shift+G 关闭面板，正在输入文字时 Shift+G 正常输入大写 G；按 Esc 或点击遮罩也可关闭。AI 配置保存在宿主级共享配置中，供本机其他 AI 插件（如道路描摹）复用。
  也可用自然语言要求模型按当前项目图层目录绘制常用的点、线、面和文字标注对象：默认直接绘制到地图并记为一次可撤销的“AI 绘制”操作，在对话设置中可改为先预览再确认。
- `ofmp.image.trace`：**道路描摹 Road Trace**，在右侧抽屉中导入 PNG 位图，按颜色提取道路中心线并映射到道路图层，也支持接入 AI 识别道路，详见后文。
- `ofmp.collab`：**协作联机**，通过手动信令的 WebRTC 点对点连接与 Yjs 同步编辑本地坐标项目，详见后文。

通过 npm start 启动桌面版后，打开“插件市场”的“插件商店”标签安装所需插件；安装后可在“本地插件”标签看到它们，状态为“可运行”或“已启用”。插件命令会出现在两处：“插件市场”菜单底部以插件名为子菜单，以及插件卡片中的命令按钮。

“插件商店”标签默认使用内置示例源。已安装插件在商店出现更高版本时，市场顶部会显示可更新提醒，商店页签和本地插件卡片会显示更新数量或版本徽标；在商店中点击“更新”即可安装新版本。

修改插件目录后，在“本地插件”标签点击“重新扫描”。“打开 Local-plugin 文件夹”按钮会直接在资源管理器中打开扫描目录。

## 插件放在哪里

Local-plugin 的位置：

- 开发模式（npm start）：仓库根目录的 Local-plugin/；
- 打包后的桌面程序：OFMP.exe 所在目录的 Local-plugin/；
- 环境变量 OFMP_PLUGIN_ROOT 可以覆盖以上位置，指向包含 Local-plugin 子目录的根目录。

OFMP 不会随安装包预装 Local-plugin，用户可从内置商店安装插件，或手动将插件文件夹放入该目录。

目录结构：

    Local-plugin/
      ofmp.example.hello/         插件文件夹，名称任意
        plugin.json               必需，插件清单
        index.js                  入口脚本，由 main 指定
        style.css                 可选，由 styles 指定
        lib/helper.js             入口可自行加载或引用的其他文件

扫描规则：

- 只扫描 Local-plugin 的直接子文件夹，不递归寻找插件；以点开头的隐藏文件夹会被忽略。
- 文件夹根目录有 plugin.json 才会被当作插件；没有 plugin.json 的文件夹会被静默忽略，可用于放置临时文件。
- 扫描根目录为真实目录，符号链接目录不会被跟随；清单、入口脚本和样式必须是普通文件，符号链接会被拒绝。
- plugin.json 存在但不合法、入口文件缺失、id 重复等情况会让插件显示为“不可用”，卡片中给出具体原因；这类插件不会执行。重复 id 的所有文件夹都不可用，需要删除或修复冲突。
- 合法插件默认启用。启用/禁用状态按插件 id 持久化在用户数据目录的 plugins/plugins-state.json 中，因此重命名文件夹不会丢失状态。
- 插件代码的改动不会在“重新扫描”时自动热重载（运行时会比较文件夹名和 version）；提升 plugin.json 的 version 后重新扫描，或先禁用再启用，或重启 OFMP。不要依赖重载页面来更新插件，因为页面重载会丢失未保存的编辑状态。

## plugin.json 清单

UTF-8 JSON 对象，最大 64 KB。未知字段会被忽略。

| 字段 | 必需 | 规则 |
| --- | --- | --- |
| id | 是 | 2–64 个字符，小写字母、数字、点、下划线或连字符；首尾必须是字母或数字。正则：^[a-z0-9][a-z0-9._-]{0,62}[a-z0-9]$ |
| name | 是 | 1–80 个字符，显示名称 |
| version | 是 | 语义化版本，例如 1.0.0、1.2.3-beta.1 |
| apiVersion | 是 | 必须为数字 1 |
| main | 是 | 插件目录内相对路径的 .js 入口脚本 |
| styles | 否 | 最多 16 个插件目录内相对路径的 .css 文件，不能重复，总大小不超过 1 MB |
| description | 否 | 最多 500 个字符 |
| author | 否 | 最多 80 个字符 |
| homepage | 否 | http 或 https 地址，最多 300 个字符 |

路径规则：main 和 styles 中的路径必须相对插件根目录，使用正斜杠；不允许绝对路径、盘符、反斜杠、空路径段、点段（. 或 ..），长度不超过 240 个字符。入口脚本最大 1 MB，单个样式文件最大 256 KB。所有文件解析后的真实路径必须仍在插件目录内。

示例 plugin.json：

    {
      "id": "ofmp.example.hello",
      "name": "Hello OFMP",
      "version": "1.0.0",
      "apiVersion": 1,
      "main": "index.js",
      "styles": ["style.css"],
      "description": "一个示例插件。",
      "author": "OFMP",
      "homepage": "https://example.com/plugins/hello"
    }

## 入口脚本

入口脚本以**经典脚本**方式在页面主世界中执行，不是 ES 模块：

- 不要在顶层使用 import 或 export；应使用立即执行函数包裹，避免污染全局变量。
- 宿主传入两个全局参数：ofmp（宿主 API）和 plugin（当前插件的只读元数据，与 ofmp.plugin 相同）。
- 脚本可以使用浏览器 DOM、CSS、事件、定时器和 Promise；manifest 声明的样式会在脚本执行前注入，禁用或移除插件时移除。
- 可以使用 async 函数作为命令的 run。顶层初始化中如使用异步操作，应自行捕获异常并等待需要的数据。
- 每次启用/更新后都会重新执行入口脚本；不要在多次激活之间依赖未清理的全局状态。

最小示例（保存为 index.js）：

    (function () {
      ofmp.registerCommand({
        id: 'hello',
        title: ofmp.locale() === 'en' ? 'Say hello' : '打个招呼',
        description: '显示一条通知',
        run: function () {
          var project = ofmp.project.get();
          ofmp.notify('Hello from ' + plugin.name + ', ' + project.name);
        }
      });
    })();

关于项目数据：OFMP 在打开、新建或切换项目时会替换当前项目对象，因此每次使用都应该调用 ofmp.project.get() 获取最新对象，不要在插件顶层缓存它。需要修改项目时，在 ofmp.edit(fn) 的回调里修改最新项目对象。

命令标题在注册时确定。若插件希望在运行时切换语言，可以在 run 内调用 ofmp.locale() 组织消息；已在菜单中注册的命令标题不会随界面语言变化自动翻译，提升 version 或切换启用状态可重新注册。

清理责任：禁用、移除或更新插件时，宿主会自动撤销该插件注册的命令和右键菜单项、移除 manifest 注入的样式、按注册的逆序调用 ofmp.onCleanup 注册的回调，并中止仍在进行的 ofmp.http 请求。请用 ofmp.onCleanup 释放插件自己创建的 DOM 节点、事件监听器、定时器和其他资源；清理回调同步执行，抛出的错误只会写入控制台，不会阻止后续清理。未通过该接口登记的资源不会被自动清理，因此应避免在插件生命周期外留下副作用。

## 宿主 API

插件运行时向脚本提供 ofmp 对象。以下方法中，未特别说明的均为同步调用。

| 成员 | 说明 |
| --- | --- |
| ofmp.apiVersion | 当前 API 版本，值为 1 |
| ofmp.plugin / plugin | 只读元数据：id、name、version、apiVersion、description、author |
| ofmp.registerCommand(def) | 注册命令，返回一个注销函数。见下文 |
| ofmp.registerContextMenu(def) | 注册地图右键菜单项，返回一个注销函数。见下文 |
| ofmp.onCleanup(fn) | 注册停用或更新插件时调用的清理函数，返回一个注销函数。见下文 |
| ofmp.http.request(options) | 通过主进程代发 HTTP(S) GET/POST 请求，返回带 abort() 方法的 Promise。见下文 |
| ofmp.project.get() | 返回当前项目对象（每次调用都取最新项目） |
| ofmp.selection.get() | 返回已选对象 id 数组的副本 |
| ofmp.selection.set(ids) | 设置选择，ids 必须是字符串数组；只保留项目中存在的对象 id 并去重，更新选择并重绘，返回实际选中的 id 数组 |
| ofmp.edit(fn, label?, options?) | 在一次可撤销编辑中执行同步回调 fn，返回布尔值表示是否成功。撤销记录名称为“插件名: label”或“插件名” |
| ofmp.drawing.context() | 返回当前项目可绘制图层目录与地图状态快照；当前环境不支持 AI 绘制时 supported 为 false。见下文 |
| ofmp.drawing.add(features) | 校验并一次绘制矢量对象数组，返回 { ids, count }；任一项无效时抛错且不修改地图。见下文 |
| ofmp.drawing.addMany(features) | 批量绘制（最多 512 个对象，支持面对象的 holes），返回 { ids, count }；作为一次可撤销的“图像描摹”编辑。见下文 |
| ofmp.runCommand(action) | 执行编辑器的内置菜单动作，action 是动作名（如 help） |
| ofmp.commandEnabled(action) | 返回内置动作当前是否可用 |
| ofmp.render() | 重绘地图画布 |
| ofmp.refresh() | 重绘画布并刷新面板 |
| ofmp.notify(message) | 在编辑器右下角显示一条提示消息（转换为字符串） |
| ofmp.locale() | 当前界面语言，'zh' 或 'en' |
| ofmp.clipboard.writeText(text) | 写入系统剪贴板，返回 Promise；text 必须是字符串 |
| ofmp.clipboard.readText() | 读取系统剪贴板，返回 Promise<string> |
| ofmp.storage.get(key) | 读取插件私有存储，返回 Promise；不存在时返回 null |
| ofmp.storage.set(key, value) | 写入插件私有存储，返回 Promise<true>；value 必须是可 JSON 序列化的值 |
| ofmp.storage.remove(key) | 删除插件私有存储，返回 Promise<boolean>，表示是否存在并删除 |
| ofmp.aiConfig.get() | 读取宿主级共享 AI 配置（本机所有插件共享，不随项目保存），返回 Promise；未配置时返回 null |
| ofmp.aiConfig.set(value) | 写入共享 AI 配置，返回 Promise<true>；value 必须是可 JSON 序列化的普通对象，最大 16 KB |
| ofmp.collab.createSession({ role }) | 在当前项目上创建 Yjs 协作同步会话，role 为 'host' 或 'guest'。见下文 |

### registerCommand

    ofmp.registerCommand({
      id: 'stats',                    // 1–64 位小写字母、数字、点、下划线或连字符
      title: 'Statistics',            // 1–80 个字符
      description: 'Optional text',   // 可选，最多 200 个字符
      run: function () { /* ... */ }  // 函数，可以返回 Promise
    });

- 每个插件最多注册 32 个命令，同一插件内命令 id 不能重复。
- 应在插件仍处于激活状态时注册（通常就在入口脚本执行期间）；插件被禁用后再使用旧的 ofmp 对象调用注册、selection 等 API 会抛出“Plugin is not active”等错误。
- 返回的函数用于注销该命令；注销后菜单和市场卡片会刷新。
- 命令运行时抛出的错误会被宿主捕获并显示通知；异步命令的拒绝也会被捕获。需要更精细的控制请在命令内部自行 try/catch。

### registerContextMenu

    ofmp.registerContextMenu({
      id: 'inspect',                 // 1–64 位小写字母、数字、点、下划线或连字符
      title: '查看位置',              // 1–80 个字符的字符串，或返回标题的函数
      description: '可选说明',        // 可选，最多 200 个字符
      when: function (context) { return true; }, // 可选；返回 false 时隐藏
      run: function (context) { /* ... */ }       // 函数，可以返回 Promise
    });

注册的菜单项会出现在编辑器的地图右键菜单中，位于内置菜单项之后，并用分隔线隔开。每个插件最多注册 16 个右键菜单项，同一插件内 id 不能重复；返回的函数用于注销。

- title 和 when 在每次打开右键菜单时调用，参数是新的冻结上下文对象。返回的标题会去除首尾空白，空标题不显示，过长会截断到 80 个字符；when、title 抛出的错误会写入控制台并跳过该项。
- run 可以是同步或异步函数；它抛出的错误或返回的 Promise 拒绝会被宿主捕获并显示通知，不会关闭面板或让菜单失效。run 仍可使用原来激活时获得的 ofmp 对象，但插件被停用后菜单项会被移除。
- 上下文对象：clientX、clientY 为视口坐标，world 为右键处的世界坐标 { x, y }（无法确定时为 null），selection 为当前选中对象 id 的只读副本（最多 1000 个），target 为命中的对象 id，reference 为命中的参考对象 id，nodeSelection 为命中的节点 id；没有对应值时这些 id 为 null。selection 是副本，修改它不会改变编辑器选择，请使用 ofmp.selection.set()。
- 右键菜单项只在桌面版插件桥接可用且插件处于启用状态时显示。

### onCleanup

    var off = ofmp.onCleanup(function () {
      window.removeEventListener('resize', onResize);
      clearInterval(timer);
      panel.remove();
    });

每个插件最多登记 64 个清理函数。插件被禁用、更新，或激活失败需要回滚时，宿主会按登记的逆序同步调用它们；单个回调抛出的错误会写入控制台，但不会阻止其余清理。返回值是一个注销函数，可提前移除该回调。清理回调不会等待 Promise，异步资源请在回调里发起取消或中止操作。

### http

    var request = ofmp.http.request({
      url: 'https://api.example.com/v1/chat/completions',
      method: 'POST',              // 可选，默认 POST；仅支持 GET 或 POST
      headers: {
        'Content-Type': 'application/json',
        'Authorization': 'Bearer ...'
      },
      body: JSON.stringify({ model: '...', messages: [] }), // 字符串；GET 不允许 body
      timeoutMs: 120000            // 可选，1000–180000，默认 120000
    });

    // request.abort() 可取消请求
    var response = await request;
    if (!response.ok) {
      // response.status、response.statusText、response.body 可用于显示错误
    }
    var data = JSON.parse(response.body);

ofmp.http.request 通过 Electron 主进程代发请求，返回 Promise；Promise 上附有 abort() 方法。规则与限额：

- url 必填，只支持 http/https，长度不超过 4096 个字符，不能包含用户名或密码；不跟随重定向，请直接填写最终地址。
- method 默认 POST，只支持 GET 与 POST。body 必须是 UTF-8 字符串，最多 2 MB；GET 请求不能带 body。
- headers 必须是字符串值的普通对象，最多 32 个，总大小不超过 16 KB；头名称必须合法，不能重复（不区分大小写），值不能包含回车、换行或 NUL。禁止手动设置 host、content-length、connection、cookie、transfer-encoding、upgrade、proxy-authorization、proxy-connection、keep-alive 和 te。
- timeoutMs 必须是 1000–180000 的整数毫秒；超时、网络错误、被取消、配置非法或响应过大时 Promise 会拒绝。request.abort() 会取消请求并让 Promise 拒绝，重复调用 abort() 没有副作用；插件被停用时尚未完成的请求也会自动中止。
- 成功得到响应时返回 { ok, status, statusText, contentType, body }。即使服务返回 4xx/5xx，只要收到了完整响应，Promise 也会成功，ok 为 false，需要插件自行根据 status 和 body 处理错误。
- 响应正文按 UTF-8 解码为字符串，大小最多 8 MB（同时检查 content-length 与实际读取大小）；不提供二进制、流式传输或自动 JSON 解析。需要流式或非文本接口时请自行设计方案，当前 API 不支持。

### edit 与撤销

ofmp.edit(fn, label, options) 把 fn 作为一次可撤销操作执行。fn 必须是同步函数并直接修改项目对象；返回 Promise 会报错。fn 抛错时 OFMP 会恢复编辑前的状态并显示错误。只有在 edit 中使用修改才能可靠地进入撤销栈并标记项目为已修改；直接修改 ofmp.project.get() 返回的对象不会被记录。

    ofmp.edit(function () {
      var project = ofmp.project.get();
      project.features.push({ /* 新对象 */ });
    }, '添加示例对象');

### drawing（AI 绘制）

ofmp.drawing 让插件读取当前项目的可绘制图层目录，并通过编辑器的标准对象创建流程写入地图。它只支持平面地图（coordinateSystem 为 'local'）；星球地图不应尝试绘制。当前没有桌面插件桥接、或宿主没有提供绘制接口时，调用这些方法会抛错。

ofmp.drawing.context() 返回冻结快照：

    {
      supported: true,
      coordinateSystem: 'local',
      viewport: { x, y, w, h },      // 当前视口；无法取得时为 null
      extent: { width, height },      // 项目范围；无法取得时为 null
      activeCategory: 'road_local',   // 当前激活的可绘制图层 id，可能为 null
      categories: [
        {
          id: 'road_local',
          name: '居住区道路',
          group: '道路',
          geometry: 'polygon',       // point、line 或 polygon
          text: false,
          available: true,
          reason: ''                 // planet、locked、hidden 或 filtered
        }
      ]
    }

- categories 只包含当前项目图层目录中的点、线、面图层，不包含 svg_path、svg_text 等特殊图层。图层目录由宿主每次重新读取，插件不能通过修改快照绕过校验。
- available 为 false 时，reason 说明不可用原因：planet（星球地图暂不支持 AI 绘制）、locked（图层已锁定）、hidden（图层已隐藏）或 filtered（当前图层视图未显示该图层）。可用性按 planet、locked、hidden、filtered 的顺序判定。只能向 available 为 true 的图层绘制。
- viewport、extent 和 activeCategory 反映编辑器当前状态，与项目对象使用同一局部坐标系。

ofmp.drawing.add(features) 是同步调用，接受对象数组并返回 { ids, count }。每个对象包含：

    {
      category: 'road_local',       // 必需的可用图层 id
      name: '示例道路',              // 可选；空白会压成单个空格并去除首尾空白，最多 120 字符；文字标注必填
      points: [                     // 必需；[x, y] 或 { x, y }
        [0, 0], [100, 0], [100, 40]
      ]
    }

- 一次最多 64 个对象，每个对象最多 2000 个点（多边形可额外带一个闭合点）。name 超过 120 个字符、坐标不是有限数字或绝对值超过 10^9 时都会失败。
- geometry 只取自图层目录，调用方无法指定。点对象最终必须恰好 1 个点；线对象至少需要 2 个不同的点；面对象至少需要 3 个不同的点且面积不能为零。连续重复的点会被去除，多边形的首尾闭合重复点也会被去除。
- 每个对象都会再次检查 category 是否存在且可用；文字类图层必须提供非空 name。不要向隐藏、锁定、被图层视图过滤的图层或星球地图绘制。
- 宿主在真正写入前会根据最新项目、图层可见性、锁定和过滤状态重新校验全部对象。任意一项失败都会抛出包含错误的 Error，整批对象都不会写入地图。
- 成功后整批对象只产生一次撤销记录，标签为“AI 绘制”，新对象会被选中；撤销一次即可移除整批对象。add 返回新对象的 id 数组与数量 count。
- 插件被禁用或停用后再调用会抛出“Plugin is not active”之类的错误。

先读取目录、再绘制一段线：

    var context = ofmp.drawing.context();
    if (!context.supported) {
      ofmp.notify('AI 绘制在当前地图中不可用');
      return;
    }
    var layer = context.categories.find(function (item) {
      return item.available && item.geometry === 'line';
    });
    if (!layer) {
      ofmp.notify('当前没有可用的线图层');
      return;
    }
    var result = ofmp.drawing.add([
      { category: layer.id, name: '示例线', points: [[0, 0], [80, 20]] }
    ]);
    ofmp.notify('已绘制 ' + result.count + ' 个对象');

如果需要先让用户确认，应在展示预览前调用 context() 读取目录，用户确认后再调用一次 context() 并重新校验，然后才调用 add()；宿主在 add 时仍会做最终校验。

#### ofmp.drawing.addMany(features)

addMany 与 add 使用相同的对象结构和图层规则，但面向批量写入（例如位图描摹）：

- 一次最多 512 个对象，全部对象合计最多 60000 个点；单个对象的外环与所有空洞合计最多 20000 个点；每个环（外环或单个空洞）最多 2000 个点（多边形可额外带一个闭合点）；最多 256 个空洞。
- 面对象可以带可选的 holes 字段，值为环数组，每个环是至少 3 个不同点的多边形（格式与 points 相同）；非面对象不能带 holes。每个环至少 3 个不同点且面积大于零，坐标同样限制为绝对值不超过 10^9。外环与空洞的点数计入上述限额。
- 一次调用只产生一条撤销记录，标签为“图像描摹”；新对象会被选中。成功返回 { ids, count }；任一对象、环或限额校验失败时整批不写入地图。
- 与 add 一样，写入前会按最新项目、图层可用性重新校验。原始 add 的 64 对象 / 每对象 2000 点上限保持不变。

### storage 限制

- key 为 1–64 位字母、数字、点、下划线或连字符：^[A-Za-z0-9._-]{1,64}$。
- 单个值按 JSON 序列化后的字节数最多 16 KB；每个插件所有值合计最多 64 KB；每个插件最多 64 个 key。
- 数据按插件 id 隔离，保存在用户数据目录的 plugins/plugins-state.json 中，跨重启和升级保留，不随项目保存。函数、undefined、循环引用等不可 JSON 序列化的值会被拒绝。

### 共享 AI 配置

- `ofmp.aiConfig.get()` / `ofmp.aiConfig.set(value)` 读写宿主级的 `aiConfig`（保存在 plugins-state.json 中，不按插件 id 隔离），让 AI 对话与道路描摹等插件共用同一份 Base URL、模型名和 API Key。
- 值是普通 JSON 对象（不能是数组、null 或原始值），序列化后最大 16 KB；读写均为深拷贝，未配置时 `get()` 返回 null。
- 配置由各插件自行校验；API Key 以明文保存在本机用户数据目录，不会写入地图项目或日志。旧版宿主没有 `ofmp.aiConfig`，插件应做能力检测并回退到自己的存储。

### 协作联机（ofmp.collab）

- \`ofmp.collab.createSession({ role })\` 为当前项目创建一个同步会话，role 必须是 \`'host'\` 或 \`'guest'\`。同一进程同时只保留一个活动会话，创建新会话会以 \`'replaced'\` 关闭旧会话；打开、新建或切换项目、加载工作区时会以 \`'project-changed'\` 关闭当前会话。仅支持本地坐标项目，星球项目（\`coordinateSystem.type === 'planet'\`）会抛错。旧版宿主没有该 API，插件应做能力检测。
- 会话对象（由宿主实现，插件只负责用 WebRTC DataChannel 等任意通道交换下面的 Yjs 二进制数据）：
  - \`role\`：\`'host'\` 或 \`'guest'\`；\`ready\`：是否已有可交换的文档；\`initialized\`：房主为 true，加入者在 \`importState\` 成功后为 true。
  - \`exportState()\`：返回 \`Uint8Array\` 完整 Yjs 状态（未 ready 时抛错）；房主在 DataChannel 打开后先发送它作为首包快照，再发送本机产生的增量更新。
  - \`importState(state)\`：仅加入者调用，返回 Promise；用对方的完整状态替换当前项目（保留昵称、快捷键、吸附等本机编辑偏好，清空参考图片/底图、隐藏/锁定与视图状态），成功后会话变为 ready。替换前是否提示未保存修改由插件负责。
  - \`importUpdate(update)\`：应用对端的增量 Yjs 更新（\`Uint8Array\`）。ready 之前到达的更新会先缓冲（最多 8192 条），ready 后按顺序应用；无法应用时会关闭会话并以 \`'error'\` 通知。
  - \`onUpdate(fn)\`：订阅本机产生的增量 Yjs 更新（回调参数为 \`Uint8Array\`），返回取消订阅函数。仅在会话 ready 且编辑器空闲时产生；插件通过它把更新传给对端。
  - \`onClose(fn)\`：订阅会话关闭，回调参数为 \`(reason, error)\`，reason 为 \`'closed'\`、\`'project-changed'\`、\`'replaced'\` 或 \`'error'\`；返回取消订阅函数。
  - \`notifyProjectChanged()\`：宿主在每次项目改动后会自动调用，插件通过 \`ofmp.edit\` 修改项目时无需手动调用；只有直接改动 \`ofmp.project.get()\` 返回的对象（不推荐）时才需要调用以触发同步。
  - \`close(reason?)\`：关闭会话并释放 Y.Doc，默认 reason 为 \`'closed'\`，会触发 onClose。
  - \`flush()\`：等待同步泵处理当前积压（最多 8 轮），返回 Promise；主要用于测试或确认远端更新已写回项目。
- 同步内容：项目 id、名称、坐标系、范围、节点、对象、关系、自定义图层（\`extensions.customLayers\`）、\`styles\`、\`defaults\`、样式策略/主题等地图数据，以及 \`extensions.display\` 中共享的样式设置（\`styleRanges\`、\`minZoom\`、\`maxZoom\`、\`styleLabelOverridesByLayer\`、\`styleRevisionByLayer\`、\`styleRevision\`、\`pointTextStyleVersion\`、\`drivingSide\`）。字段级修改通过 Yjs 合并，双方同时修改同一对象的同一字段时由 Yjs 决定结果，不同字段互不覆盖；对象与关系顺序也作为共享数据同步。
- 不同步内容：参考图片/底图清单（\`project.references\`）与 feature 上的 \`extensions.svgSource\`/\`svgTextBox\`、隐藏/锁定/仅查看状态（\`extensions.layers\`）、视图与工具偏好（\`gridVisible\`、\`layerOrder\`、\`activeLabelPlace\`、\`smartFill\`、\`railwayTool\`、\`railwayLayout\`、\`platformTool\`、\`fill\`、\`buildingGenerator\`、\`circle\`、\`engineeringSettings\` 等，完整清单见 \`src/editor/collab/project-sync.js\` 的 \`LOCAL_ONLY_EXTENSION_KEYS\`）、星球与地形数据（\`planet*\`、\`terrain*\`）。加入者换用房主项目后参考图片与底图不会随项目带过来，需要自行准备；带 \`svgSource\` 的 SVG 文字对象在加入者以及收到远端更新的对端那里表现为普通几何文字（各端已有的本地 SVG 引用绑定会保留，不会发给对方）。
- 撤销与空闲：编辑器正在拖拽或存在未提交的绘制草稿时同步泵会暂停，空闲后自动继续。应用远端更新会作为一次内部编辑写回地图并清空本地撤销/重做历史（远端更新不可撤销）；本机正常编辑与撤销在下次远端更新前仍然有效，本机撤销后新状态也会同步给对端。
- 安全与网络：\`ofmp.collab\` 不发起任何网络连接，不依赖服务器；实际连接由插件使用 WebRTC 原生 \`RTCPeerConnection\`、\`RTCDataChannel\` 完成。WebRTC 传输自带 DTLS 加密，但手动交换的连接码没有身份认证，代码中包含主机/候选地址（host、srflx 等），应与可信对象交换，不要把连接码公开发布。直连需要双方网络允许 NAT 穿透；公共 STUN 只能发现地址，对称 NAT 等场景可能无法连接，本宿主不提供 TURN 中继或 EasyTier 虚拟组网集成。

## 插件商店目录 catalog.json

商店读取一个 catalog.json 并显示其中的插件条目。当前 OFMP 不内置公共在线商店地址；“内置示例源”随程序分发，位于安装包的 assets/plugin-store/，由同级插件仓库 OFMP-Plugin 的构建脚本生成（AI 对话与协作联机源码位于 plugins/，道路描摹源码位于 scripts/build/image-trace-plugin/；在 OFMP-Plugin 中运行 npm run build:store）。

### 内置示例插件：道路描摹（ofmp.image.trace）

内置示例源提供“道路描摹 Road Trace”插件（id `ofmp.image.trace`，v1.3.0）。它在菜单栏的插件命令中打开右侧抽屉，只接受 PNG 位图（最大 32 MB），提供两种方式：

- **AI 识别道路**：点击“AI 识别道路”，把按最大处理边长缩放后的 PNG（白底、data URL）发送到 OpenAI 兼容的对话补全接口，模型返回 JSON 道路中心线；插件再按 JSON 中每条道路的图层名匹配当前项目可用的道路线图层（`geometry: 'line'` 且属于“路网”组）。面板列出每条 AI 道路，可逐条勾选、修改目标道路图层，预览以不同颜色的线条显示中心线，可设置放置范围后一次应用并一次撤销。
- **开始描摹（本地颜色描摹）**：在 Blob Worker 中用纯 JavaScript 按颜色聚类，为每种颜色生成二值掩码，再经过细节过滤与清理、Zhang-Suen 骨架化、折线追踪、碎片合并、近邻去重与简化，得到道路中心线。面板列出调色板中每种颜色的道路条数与面积占比；每种颜色都可勾选并分别映射到可用的道路线图层。

AI 识图复用宿主共享的 AI 配置（与 AI 对话插件的设置共用 Base URL、模型名和 API Key，在本机配置一次即可）；尚未配置时点击会提示先到 AI 对话插件的“设置”中填写，不会自动回退。图像坐标统一按 0–1000 归一化解释（也兼容 0–1 与像素坐标）。请求超时 180 秒，发送的图片 data URL 限制在约 150 万字符、请求体不超过 1.9 MB。AI 请求失败（网络错误、HTTP 错误、响应无法解析或没有道路等，且非用户取消）时，插件会自动回退到本地颜色描摹，再用纯文字请求请模型把调色板颜色推荐映射到道路图层；纯文字映射失败时保留本地结果，供手动映射后应用。缺配置、没有可用道路图层等配置类错误会直接报错而不回退。插件只使用 ofmp.http.request 访问已配置的模型服务；API Key 不会写入提示、错误或日志。

- 背景色（图像边缘的多数颜色）默认不勾选，并且始终不会生成中心线（即使手动勾选也没有道路输出）；透明像素不参与描摹；没有可用道路图层时不能应用。
- 清理与合并：细节过滤大于 0 时，先移除面积小于该数值平方的连通色块，并用形态学开运算去除宽度不超过 `2 × clamp(floor(细节过滤 / 2), 1, 4)` 像素的细条，因此默认 4 像素会去掉抗锯齿杂边、细描边、3 像素及更细的道路等小于等于 4 像素宽的细条（上限 8 像素；极细道路可把细节过滤设为 0 或较小值）。骨架化后，同一交叉口或拐角处的碎线会按方向重新连接为连续中心线，独立的短线头与小于细节过滤长度的小碎片会被丢弃；两条在默认约 6 像素范围内高度重合的中心线会去重，只保留一条，避免一条填充道路在附近出现多条描摹线。
- 只输出线对象，不生成面、建筑或用地填充，也不识别语义或道路等级；文字和图标会被当作普通颜色区域描成线条。
- 可调参数：颜色数量上限 2–32（默认 12）、细节过滤 0–16 像素（默认 4）、曲线简化 0–5（默认 0.5）、最大处理边长 512 / 768 / 1024 / 1536（默认 1024）。细节过滤越大，清理越强（同时会去掉更细的道路）；设为 0 只保留连通色块和骨架清理，不去除细边与噪点。
- 应用通过 `ofmp.drawing.addMany` 写入，受宿主批量限制：一次最多 512 个对象、合计 60000 点、每个对象最多 2000 点；一次调用产生一条撤销记录，标签为“图像描摹”。

插件为纯 JavaScript worker，不包含第三方运行时或 WebAssembly。源码位于同级插件仓库 OFMP-Plugin 的 scripts/build/image-trace-engine/worker.js 与 scripts/build/image-trace-plugin/，由 scripts/build/build-image-trace-plugin.mjs 构建到 plugins/ofmp.image.trace，再由 scripts/build/build-plugin-store.mjs 打包为内置插件商店中的压缩包。插件目录下的 THIRD_PARTY_LICENSES.txt 声明其仅包含 OFMP 自有代码。渲染进程的 CSP 已允许 blob: Worker（`worker-src 'self' blob:`）。

- 内置示例源：插件市场“插件商店”标签中源输入框留空即使用内置源；
- 自定义源：在输入框填写一个 HTTP(S) 的 catalog.json 地址并点击“使用此源并刷新”；“恢复内置源”清空自定义地址。
- 源地址保存在插件状态文件中，只接受 http/https URL，最长 2048 个字符。没有内置网页面板、账户或付费功能；自定义源可以是任意静态 HTTP(S) 托管服务，只需能提供 catalog.json 和压缩包。

### 内置示例插件：协作联机（ofmp.collab）

内置示例源还提供“协作联机”插件（id \`ofmp.collab\`，v1.0.0，源码位于同级仓库 OFMP-Plugin 的 \`plugins/ofmp.collab/\`）。它通过“协作联机…”命令打开与插件市场一致的右侧抽屉，使用手动信令的 WebRTC 点对点连接与宿主 \`ofmp.collab\` 的 Yjs 同步层协作编辑，全程不需要服务器、EasyTier 或 Tailscale。

- 流程：房主点击“创建房间”，插件创建 \`RTCPeerConnection\`（默认 STUN \`stun:stun.l.google.com:19302\`，可在设置中修改或留空），创建标签为 \`ofmp-sync\`、可靠有序的 DataChannel，收集 ICE 候选后把 Offer SDP 与候选打包成邀请码；加入者点击“加入房间”，粘贴邀请码并解析，确认“加入后将用对方的项目替换当前项目，未保存的修改会丢失”后生成应答码发回房主；房主粘贴应答码并确认，DataChannel 打开后房主先发送当前项目的完整 Yjs 状态，再加入者开始双向同步。连接码前缀为 \`OFMP-COLLAB-1-G-\`（压缩后）或 \`OFMP-COLLAB-1-J-\`（未压缩），内容是 \`{v, type, sdp, candidates}\` JSON 的 Base64URL 编码；解析只接受合法 Offer/Answer，不会在确认前修改地图。
- 状态机与超时：\`IDLE → GENERATING_OFFER → WAITING_ANSWER → CONNECTED\`（房主），\`IDLE → WAITING_OFFER → GENERATING_ANSWER → WAITING_CONNECT → CONNECTED\`（加入者）；生成/等待状态可取消，失败或超时回到 IDLE 并可重试。ICE 收集最多等待约 4 秒，取已收集的候选继续生成连接码；应答码生成后或房主接受应答后约 60 秒内未建立连接则超时。连接断开后原连接码失效，需要重新走完整流程生成新的邀请码和应答码。
- 数据通道：首包发送房主项目的完整 Yjs 状态，之后发送增量更新；较大的快照/更新按约 12 KB 分片（每片以 JSON 文本发送，接收端校验并重组，最多 6000 片；单次快照最大 32 MB、单次更新最大 16 MB，最多同时缓冲 8 个分片传输）。发送队列在通道 \`bufferedAmount\` 超过约 1 MB 时等待降到约 256 KB 以下再继续，避免一次写入过多数据。昵称与选中对象 id 列表作为 presence 消息走同一通道，约每 500 ms 检查一次、变化时节流到 50 ms 一次发送；当前版本不包含光标世界坐标。
- 同步范围与限制：只同步 \`ofmp.collab\` 支持的地图核心数据；参考图片/底图、隐藏/锁定、视图和工具偏好不同步。仅支持本地坐标项目（星球项目不可用）。切换当前项目会关闭会话并通知对端“对方切换了项目，协作已断开”；关闭抽屉不会断开连接，已连接后可在面板底部点击“断开连接”。加入者最终会使用房主项目覆盖当前项目，房主本地的参考图片不会发送给加入者。
- 网络失败处理：双方都是对称 NAT 等无法直连时，面板会显示“连接失败，可能双方网络无法直连（例如对称 NAT）。请更换网络后重试，必要时可改用 EasyTier 共享节点方案。”当前版本未集成 EasyTier 共享节点或 TURN 中继，仅提供该提示。昵称与 STUN 服务器设置保存在插件私有存储 \`settings\` 中（本机明文，不随项目保存）。

catalog.json 格式（UTF-8 JSON，最大 1 MB，最多 200 个插件条目）：

    {
      "schemaVersion": 1,
      "name": "我的插件源",
      "plugins": [
        {
          "id": "ofmp.example.hello",
          "name": "Hello OFMP",
          "version": "1.0.0",
          "description": "一个示例插件。",
          "author": "OFMP",
          "homepage": "https://example.com/plugins/hello",
          "download": "plugins/ofmp.example.hello-1.0.0.zip",
          "sha256": "64 位小写十六进制 SHA-256（可选，强烈推荐）"
        }
      ]
    }

- schemaVersion 必须为 1；name 为 1–100 个字符；plugins 必须是数组。
- 每个条目必须提供 id、name、version、download；可选 description、author、homepage、sha256。id、name、version 的规则与清单相同，download 最长 2048 个字符，sha256 必须是 64 位十六进制字符串。
- 非法条目会被跳过，并在商店中显示警告；重复的 id 条目全部标记为不可安装。
- download 可以是相对于 catalog.json 地址的相对路径，也可以是绝对 URL（最终必须为 http/https）。内置示例源中的 download 必须是示例商店目录内的安全相对路径。
- 条目下载上下载包的最大体积均为 16 MB，请求超时约 20 秒。提供 sha256 时，宿主安装前会核对压缩包的 SHA-256；不匹配会拒绝安装。

## 插件压缩包（ZIP）

商店中的插件包必须是 ZIP，且结构符合以下规则：

- plugin.json 必须位于压缩包**根目录**；不要把整个插件文件夹作为压缩包的顶层目录打进包里。
- 压缩包内可以包含入口脚本、样式和其他相对路径文件；全部文件会被解压到同一个插件目录。
- 仅支持不加密的 stored 或 deflate 压缩；不支持 ZIP64 和加密条目。
- 压缩包（压缩后）与解压后总大小均不得超过 16 MB，文件数不超过 200。
- 拒绝绝对路径、盘符、反斜杠、空路径段、. 与 .. 段、重复条目，以及任何以点开头的文件或文件夹（例如 .git、.env）。拒绝符号链接类文件。
- 解压先落在 Local-plugin 内的临时暂存目录，清单校验与 id/version 一致性验证成功后才替换正式插件目录；失败不会留下半安装状态。
- 入口脚本和样式的存在性及大小限制与本地插件相同；压缩包中清单的 id 和 version 必须分别与商店条目的 id 和 version 完全一致，否则拒绝安装。

在插件仓库中构建内置示例源：

    cd ../OFMP-Plugin
    npm run build:store

该命令读取 OFMP-Plugin 的 plugins/ 下的插件文件夹，重新生成 ../OFMP/assets/plugin-store/plugins/*.zip 与 ../OFMP/assets/plugin-store/catalog.json（包含每个 zip 的 sha256）；可用 OFMP_PLUGIN_STORE_ROOT 指定其他输出目录。assets/ 在打包白名单中，因此内置商店随打包程序分发；Local-plugin、OFMP-Plugin 源码和 docs 不在桌面打包白名单中，需要单独处理。

## 安装与更新行为

在“插件商店”点击安装按钮后：

1. 宿主读取当前插件源；内置源从 assets/plugin-store 读取归档，在线源从 catalog.json 解析 download 地址并下载，带有 sha256 的条目会核对摘要。
2. 解析 ZIP、检查路径安全与大小限制，写入 Local-plugin 下的隐藏暂存目录。
3. 校验清单、入口、样式以及 id/version 与商店条目一致。
4. 查找 Local-plugin 中同 id 的合法插件：存在则复用原文件夹名并替换其内容（整体重命名，失败时恢复旧目录）；不存在则为新插件创建文件夹，优先使用 id，重名时使用 id-2、id-3……；Windows 保留设备名会追加 -plugin。
5. 新安装的插件会被启用；更新已有插件保持原来的启用/禁用状态。安装完成后重新扫描并同步运行状态，已运行的插件会被替换为新版本。
6. 如果 Local-plugin 中已经存在同 id 的损坏插件目录，或多个合法目录使用同一 id，安装会拒绝并提示先手动修复/删除，不会自动覆盖未知内容。

当前市场界面不提供卸载按钮。要移除插件，可在关闭 OFMP 后删除 Local-plugin 中对应的插件文件夹；插件私有存储数据不会自动清除。

## 信任模型与安全边界

- 插件与编辑器运行在同一渲染进程、同一主世界，**不是沙箱程序**。插件脚本可以读取和修改页面 DOM、样式与页面可见数据，其能力范围与编辑器自身代码相同。请只安装和运行可信来源的插件。
- 插件代码在 contextIsolation 开启、nodeIntegration 关闭的渲染器环境中执行，只能使用 ofmp 提供的宿主 API 和页面标准浏览能力，没有 Node.js 的 require 或任意文件系统访问接口。文件、剪贴板和持久化都通过受控的 preload/IPC 桥接完成。网络请求可通过主进程代发的 ofmp.http.request 发出（仅 http/https 的 GET/POST，受上文大小、请求头和超时限制）；它不受页面 connect-src 限制，仍请只向可信服务发送数据。
- 宿主会校验清单位置、相对路径、符号链接、ZIP 结构、大小和数量限制；这些校验防止路径逃逸和资源滥用，不等同于代码签名或恶意代码防护。sha256 只能校验压缩包与目录清单的一致性：目录清单本身若来自不受信任的服务器，摘要也由该服务器提供，不能验证发布者身份。
- 自定义源没有审核机制。页面 CSP 仍适用于渲染页面的普通脚本与资源加载，插件不应依赖外部脚本加载；需要联网时应使用 ofmp.http.request 并在插件中说明数据去向。资源应随插件目录一起分发。
- 插件私有存储保存在用户数据目录的 plugins/plugins-state.json 中，是本机明文 JSON，不会加密。不要保存不必要的敏感信息，也不要让设置界面回显已保存的 API Key 等凭据。
- 使用协作联机等点对点插件时，页面或插件可通过 WebRTC 直接向对端发送地图数据；连接码包含网络候选地址，DTLS 加密不验证对端身份，请只与可信对象交换连接码。Yjs 库已随程序分发在 `assets/vendor/yjs/`，许可文件位于同目录。
- 插件加载失败或命令出错不会让市场界面失去响应：错误会显示在市场卡片（状态“加载失败”）或通知中，并写入开发者工具控制台。禁用插件会撤销命令、右键菜单和 manifest 样式，调用 ofmp.onCleanup 回调并中止其未完成的 HTTP 请求；未登记清理的 DOM 改动或其他外部副作用仍可能残留。

## 常见问题

**插件没有被检测到。** 确认目录是 Local-plugin 的直接子文件夹且根目录有 plugin.json；文件夹名不要以点开头；检查市场卡片中的“不可用”原因，修正后点“重新扫描”。

**显示“不可用”。** 根据卡片里的错误信息修复 plugin.json：常见原因是 id 格式不符合（必须以小写字母或数字开头和结尾、至少 2 个字符）、version 不是 x.y.z、apiVersion 不是 1、main 路径不存在或不是 .js、样式文件缺失、文件超过大小上限。

**显示“加载失败”。** 入口脚本执行时抛出了错误。常见原因是顶层使用了 import/export、语法错误、访问了不存在的 DOM 元素或 ofmp 方法。查看开发者工具控制台中的 “OFMP plugin "<id>" failed to load” 日志，修正后提升 version 或取消/重新启用插件。

**修改代码后没有变化。** 再次扫描不会重新运行目录名和 version 都没变的活跃插件。提升 manifest 中的 version，或者在插件卡片中先关闭再打开启用开关，或者重启应用。

**插件重复。** Local-plugin 中多个文件夹的 id 相同。所有同 id 插件都会显示为不可用；删除多余文件夹后重新扫描。

**插件商店无法加载。** 检查自定义源的 URL 是否为有效的 http/https 地址、服务器是否返回 catalog.json；检查错误提示是网络超时、HTTP 状态错误、catalog.json 格式问题还是摘要/压缩包校验失败。留空源输入框并点击“恢复内置源”可回到随程序分发的示例源。

**AI 对话插件无法回答或无法绘制。** 在对话抽屉右上角打开设置，确认 Base URL、模型名与该服务的 API Key 填写正确；HTTP 错误、超时或网络错误会显示在对话中。插件只使用 ofmp.http.request 访问你填写的地址，API Key 保存在本机共享的 AI 配置（plugins-state.json）中且不会在设置界面回显；旧版宿主回退到插件私有存储并自动迁移。直接绘制失败时，错误会显示在对话中，地图不会只写入一部分对象；预览模式下会在应用前重新检查图层目录、隐藏、锁定、过滤状态以及当前地图是否仍为平面地图。星球地图不支持 AI 直接绘制。

**道路描摹的 AI 识别失败或提示未配置。** 先在 AI 对话插件的“设置”中填写 Base URL、模型名与 API Key（两者共享同一份配置）。AI 识别遇到网络、HTTP、响应解析或空结果等运行期错误会自动回退到本地颜色描摹，并尝试用纯文字请求推荐颜色到道路图层的映射；提示中会说明回退原因与映射状态。未配置或配置无效时不会自动回退，请修正 AI 设置后重试；也可以直接点击“开始描摹”使用本地颜色描摹。

**协作联机一直连不上或提示对称 NAT。** 确认双方都安装了 OFMP 且启用了协作联机插件，连接码完整复制并与角色匹配（邀请码给加入者、应答码给房主），并在约 60 秒窗口内完成交换。若双方处于公司/校园网或对称 NAT 后，ICE 可能无法穿透；可更换网络（例如同一局域网或手机热点）后重试。当前版本不含 TURN 中继或自动重连，断开或切换项目后需要重新生成邀请码/应答码。

**协作联机加入后参考图片、锁定状态或视图变了。** 这是设计限制：只同步地图核心数据；加入者用房主项目替换当前项目时会清空参考图片/底图并保留本机偏好，隐藏/锁定状态按本机状态重新初始化；带 SVG 参考的文字对象在对方那里会变成普通文字；房主本机的 SVG 引用绑定会在收到对方编辑后保留。星球项目不支持协作联机。

**在 Android 或浏览器中看不到可用插件。** 插件运行依赖桌面版 Electron 的受控桥接；Android 和普通网页环境不支持运行插件。

**需要示例代码。** 参考同级仓库 OFMP-Plugin 的 plugins/ofmp.ai.chat/index.js（右键菜单、onCleanup、HTTP 请求、设置存储、右侧抽屉 UI 与通过 ofmp.drawing 直接绘制矢量对象）、plugins/ofmp.collab/index.js（WebRTC 手动信令、DataChannel 分片/背压、状态机、右侧抽屉与 ofmp.collab 同步）；道路描摹的源码位于 OFMP-Plugin 的 scripts/build/image-trace-plugin/。
