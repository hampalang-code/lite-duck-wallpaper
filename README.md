# 小鸭壁纸 · Lite Duck Wallpaper

一个面向 Windows 10/11 x64 的轻量桌面壁纸：低多边形小鸭子骑自行车的黄昏骑行场景，作为真正的 WorkerW 壁纸常驻桌面，同时保留完整交互。

![小鸭壁纸场景](docs/screenshot.png)

## 下载

Windows 10/11 x64 便携版：[GitHub Releases](https://github.com/hampalang-code/lite-duck-wallpaper/releases/latest)

- 文件：[`lite-duck-wallpaper-v0.1.0.exe`](https://github.com/hampalang-code/lite-duck-wallpaper/releases/download/v0.1.0/lite-duck-wallpaper-v0.1.0.exe)
- SHA256：`efd5f916f46c9ccfada823667b919e644e42007e8f1315d7ec52b7ca92e941ce`
- 需要系统 WebView2 Runtime；未签名 exe 可能触发 SmartScreen，请自行确认来源
- 本地双击即用，无需安装；移动 exe 后可在托盘重新开启自启

## 特性

- **真壁纸层**：场景位于桌面图标之后，鼠标穿透，任务栏/Alt+Tab 不出现壁纸窗口
- **一键交互**：`Ctrl+Alt+D` 或托盘菜单，在鼠标所在屏进入全屏交互层；`Esc`/再次热键/失焦退出，场景状态连续
- **全部交互**：拖拽环视、滚轮/双指缩放、跟随/侧面/正面视角、暂停/继续、空格、帮助提示
- **多屏**：每个显示器一个独立场景；壁纸约 30fps，交互屏 60fps
- **托盘常驻**：暂停/继续、隐藏/显示、4 组热键切换、开机自启、关于、退出
- **静默行为**：锁屏/隐藏暂停；自动画质只在交互模式降档；不联网、不采集、无音频
- **便携单 exe**：无需安装、无需管理员；自启写入当前用户 `HKCU\...\Run`
- **浏览器版保留**：`原型/小鸭骑行.html` 双击即开，不依赖桌面宿主

## 构建

### 环境

- Windows 10/11 x64
- [WebView2 Runtime](https://developer.microsoft.com/microsoft-edge/webview2/)（Windows 11 通常已内置）
- Node.js 20+ / npm
- Rust stable（MSVC）与 Visual Studio 2022 Build Tools（C++ 桌面开发）
- Tauri CLI 由 `desktop/package.json` 的 devDependency 提供

### 桌面版

```powershell
cd desktop
npm install
cd ..
node scripts/build-desktop.mjs
```

产物：`dist/小鸭壁纸.exe`（便携单文件，资源已内嵌）。

首次构建会拉取 Rust 依赖并编译 Tauri，耗时取决于网络与机器。

### 浏览器版

```powershell
node build.mjs
```

产物：`原型/小鸭骑行.html`，可独立打开。

## 使用

1. 双击 `dist/小鸭壁纸.exe`，首次运行会提示热键与托盘操作。
2. 壁纸在桌面图标之后播放；按 `Ctrl+Alt+D` 进入交互。
3. 交互中：拖拽环视、滚轮缩放、空格暂停、底部按钮切换视角、`Esc` 返回壁纸。
4. 托盘菜单可暂停/继续、隐藏/显示、切换热键、开关自启或退出。
5. 程序默认开机自启（可在托盘关闭）；配置位于
   `%APPDATA%\com.duckwallpaper.app\config.json`。

### 热键预设

| ID | 组合 |
| --- | --- |
| `ctrl-alt-d` | Ctrl+Alt+D（默认） |
| `ctrl-alt-s` | Ctrl+Alt+S |
| `ctrl-shift-d` | Ctrl+Shift+D |
| `alt-shift-d` | Alt+Shift+D |

## 目录

```text
src/                   场景、UI、逻辑、页面宿主桥
test/                  场景逻辑与宿主映射测试
vendor/three.min.js    Three.js r158 UMD
build.mjs              浏览器单文件构建
原型/小鸭骑行.html     浏览器交付物
desktop/               Tauri 2 工程（Rust 宿主）
  frontend/index.html  Tauri 前端（由构建脚本同步）
  src-tauri/           窗口/WorkerW/托盘/热键/会话/配置
scripts/build-desktop.mjs  桌面端构建
docs/screenshot.png   场景截图
```

## 测试

```powershell
node --test test/logic.test.mjs
node --test test/desktop-host.test.mjs
cargo test --manifest-path desktop/src-tauri/Cargo.toml
```

场景规则 74 项、页面宿主映射 32 项、Rust 纯逻辑/配置/热键/锁屏门禁 38 项。

## 已知限制

- 仅支持 Windows 10/11 x64；依赖系统 WebView2 Runtime。
- 未签名 exe 可能触发 SmartScreen；没有安装包/卸载器。
- Explorer 重启后的托盘图标恢复在部分 Windows shell 状态/虚拟显示器环境可能不稳定；真壁纸层本身会尝试重新挂载。
- 8 小时连续运行目标尚未完整观察；发布前建议在自己的显示器组合上做长时冒烟。
- 交互屏物理断开、WebView2 缺失等异常路径以代码兜底为主，未在所有环境实测。

## 第三方

- Three.js r158 — MIT
- Tauri 2 / Tauri plugins — Apache-2.0 或 MIT
- 其他 Rust crate 的许可证见 `Cargo.lock` 与各自仓库

详见 [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md)。
