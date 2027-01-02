# Open Fictional Map Pointer (OFMP) 1.0

## 中文
OFMP 是一个离线运行的架空地图编辑器，提供平面地图、星球模式、铁路与工程绘制、图层样式、建筑生成和设施散布功能。桌面端使用 Electron，Android 端使用本地 WebView。

### 使用与打包

新建平面地图或星球，也可以打开已有的 `.ofmp` 项目。星球编辑时先选择一个区域进入局部编辑，再保存修改写回星球。Android 支持横屏、竖屏以及双指移动和缩放。项目内的地图和素材可以通过各端的导入、导出功能交换。

发行包提供 Windows x64、Linux x64 与 Android 版本。解压后运行 Windows 的 OFMP.exe 或 Linux 的 ./OFMP。Android 可直接安装 APK。首次启动使用系统首选语言，中文系统显示中文，其他语言显示英文。更改后记住所选语言。

macOS 测试包分为 Apple Silicon（arm64）和 Intel（x64）。解压 ZIP 后打开 `OFMP.app`。测试包采用临时签名，尚未通过 Apple 公证。如果被系统拦截，在“系统设置 → 隐私与安全性”中对这个应用选择“仍要打开”。

Windows 桌面构建运行 `build-and-package.cmd`，便携程序位于 `release/native/OFMP-win32-x64/`。Linux 下运行 ./build-and-package.sh。Android 构建需要 Android SDK、Build Tools、JDK 和 Node.js。先运行 `npm ci` 安装生成旧 WebView 兼容资源所需的依赖，再从仓库根目录运行 `powershell -ExecutionPolicy Bypass -File scripts/build/build-android.ps1`。输出为 `release/android/OFMP-debug.apk`。有多个设备时，用 `adb -s <serial> install -r release/android/OFMP-debug.apk` 选择安装目标。发行产物由构建生成，Git 忽略 `release/`。

### 开发
```powershell
npm install
npm start
npm test
```

运行时资源位于 `src/`、`assets/`、`electron/` 和 `android/`。建筑模板及预计算运行数据位于 `src/building/runtime-data/`，属于运行时资源。

在 macOS 上安装 Node.js、Python 3 并运行 `npm ci` 后，执行 `sh build-and-package.sh`。也可以传入 `arm64` 或 `x64` 来指定架构。ZIP 输出到 `release/macos/`。默认使用仓库中的 WebAssembly；如果修改了 `native/`，用 `OFMP_USE_PREBUILT_GEOMETRY=0 sh build-and-package.sh` 重新编译。

运行依赖外部样例的测试或样式审查前，将维护者保存的素材放回仓库根目录的 `test-fixtures/`。该目录包含地形样例和样式审查源文件，由维护者单独保管。

### 插件市场

桌面版顶栏“帮助”右侧提供“插件市场”：可以管理程序根目录 `Local-plugin/` 下的本地插件，并从内置插件源或自定义 HTTP(S) catalog 源安装、更新插件。首次打开需阅读并同意《OFMP 插件市场协议》，之后可在市场右上角再次查看；已安装插件在商店出现更高版本时，市场会显示更新提醒。内置源随程序提供 AI 对话、道路描摹（ofmp.image.trace）与协作联机（ofmp.collab）三个插件。插件清单、命令、右键菜单、宿主 API 与商店格式见 [插件制作规范](docs/PLUGINS.md)，插件源码位于同级仓库 OFMP-Plugin。

参见[使用教程](docs/USER-GUIDE.md)、[逐项工具手册](docs/MAP-TOOLS.md)、[工程绘制与求解](docs/ENGINEERING-TOOL.md)和[建筑生成器](src/building/README.md)。项目源代码按 [MIT 协议](LICENSE)发布，第三方库、样式、符号和数据遵循各自的许可。

## English
OFMP is an offline fictional-map editor with planar and planet views, railway and engineering tools, layer styles, building generation, and facility scattering. The desktop app uses Electron and the Android app uses a local WebView.

### Use and package

Create a planar map or planet, or open an existing `.ofmp` project. In planet mode, select an area to edit locally and save the edits back to the planet. Android supports portrait and landscape layouts with two-finger panning and zooming. Use the import and export tools to exchange projects and assets across platforms.

The release provides Windows x64, Linux x64 and Android builds. Extract the desktop archive and run OFMP.exe on Windows or ./OFMP on Linux. Install the APK on Android. On first launch OFMP uses Chinese on Chinese-language systems and English otherwise. A later language choice is saved.

macOS test builds are available for Apple Silicon (arm64) and Intel (x64). Extract the ZIP and open `OFMP.app`. The test builds are ad hoc signed and have not been notarized by Apple. If macOS blocks the app, use Open Anyway for this app in System Settings → Privacy & Security.

On Windows, run `build-and-package.cmd` to build the portable desktop app under `release/native/OFMP-win32-x64/`. On Linux, run ./build-and-package.sh. For Android, install the Android SDK, Build Tools, a JDK, and Node.js. Run `npm ci` to install the dependencies used to generate older WebView assets, then run `powershell -ExecutionPolicy Bypass -File scripts/build/build-android.ps1` from the repository root. The output is `release/android/OFMP-debug.apk`. If several devices are connected, use `adb -s <serial> install -r release/android/OFMP-debug.apk` to choose a target. Build outputs under `release/` are ignored by Git.

### Development
```powershell
npm install
npm start
npm test
```

Runtime resources live in `src/`, `assets/`, `electron/`, and `android/`. Building templates and precomputed runtime data live in `src/building/runtime-data/` and are required at runtime.

On macOS, install Node.js and Python 3, run `npm ci`, then run `sh build-and-package.sh`. Pass `arm64` or `x64` to select an architecture. ZIP archives go to `release/macos/`. The build uses the checked-in WebAssembly by default. If you edit `native/`, rebuild it with `OFMP_USE_PREBUILT_GEOMETRY=0 sh build-and-package.sh`.

Before running fixture-dependent tests or style audits, restore the separately maintained terrain samples and style reference files into `test-fixtures/` at the repository root.

### Plugin market

The desktop app provides a **Plugin market** entry to the right of **Help** in the top bar. It manages local plugins under the program-root `Local-plugin/` folder and installs or updates plugins from the built-in store or a custom HTTP(S) catalog. On first open you must read and accept the OFMP Plugin Market Agreement; it remains available from the top-right of the market, and update notices appear when installed plugins have newer versions in the store. The built-in store ships three plugins: AI Chat, Road Trace (`ofmp.image.trace`) and Collaboration (`ofmp.collab`). See the [Plugin Authoring Guide](docs/PLUGINS.md) for manifests, commands, context menus, host APIs and the store format; plugin source code lives in the sibling OFMP-Plugin repository.

See the [User Guide](docs/USER-GUIDE.md), [Map Tool Reference](docs/MAP-TOOLS.md), [Engineering and Geometry](docs/ENGINEERING-TOOL.md) and [Building Generator](src/building/README.md). The source code is released under the [MIT License](LICENSE). Third-party libraries, map styles, symbols and datasets follow their respective licenses.
