//! 小鸭壁纸 Tauri 2 宿主（T-107 交互模式，T-108 托盘/热键/自启/单实例，
//! T-109 锁屏暂停与隐藏壁纸，T-111 巡检兜底）。
//!
//! 启动流程：
//! 1. 单实例插件最先初始化：第二个实例直接退出，不创建窗口/热键；
//! 2. 启动早期检查 WebView2 Runtime，缺失时中文提示后退出；
//! 3. 从 Tauri app config dir 加载 `config.json`（缺失/损坏回退默认）；
//! 4. `EnumDisplayMonitors` 枚举物理显示器；
//! 5. 每块显示器创建一个无边框、隐藏的 Tauri/WebView2 窗口，
//!    注入 `window.__DUCK_DESKTOP__ = { mode: "wallpaper", ... }`；
//! 6. 查找 WorkerW 并把窗口 `SetParent` 到桌面图标之后的壁纸层，
//!    设置鼠标穿透、不激活、无任务栏样式；
//! 7. WorkerW 不可用时降级为普通置底桌面窗口，并弹一次中文提示
//!    （与首次运行提示合并，避免一次启动弹两个框）；
//! 8. 按配置注册全局热键（失败回退默认），同步开机自启；
//! 9. 创建完整托盘菜单（交互/隐藏/暂停/热键/自启/关于/退出）；
//! 10. 启动 Windows 会话通知监听（锁屏暂停，解锁按有效暂停恢复）；
//! 11. 启动巡检线程（T-111）：检测 WorkerW 重建、显示器增减/DPI 变化、
//!     壁纸窗口被外部销毁，并在主线程 reconcile 重建/重挂载；
//! 12. 首次运行时显示一次中文提示，关闭后写回 `first_run = false`。
//!
//! 窗口记录统一放在 [`AppState`] 里。HWND 以 `isize` 保存以满足
//! `Send + Sync`，Win32 调用前再转回 `HWND`。

pub mod config;
pub mod host;
pub mod hotkey;
pub mod monitors;
pub mod session;
pub mod tray;
pub mod wallpaper;

use std::path::PathBuf;
use std::sync::Mutex;
use std::time::{Duration, Instant};

use tauri::{AppHandle, Manager, WebviewUrl, WebviewWindowBuilder};
use tauri_plugin_global_shortcut::{GlobalShortcutExt, Shortcut, ShortcutEvent, ShortcutState};
use windows_sys::Win32::Foundation::HWND;

use crate::config::DesktopConfig;
use crate::hotkey::Preset;
use crate::monitors::MonitorRect;

/// 开机自启在 HKCU Run 中的值名。
const AUTOSTART_APP_NAME: &str = "小鸭壁纸";

/// T-111：巡检间隔（WorkerW / 显示器 / 窗口存活）。
const WATCH_INTERVAL: Duration = Duration::from_millis(1500);

/// T-111：降级状态下每隔多少次巡检重试一次 WorkerW 发现。
///
/// WorkerW 发现会向 Progman 发送 0x052C；降级时低频重试，既能
/// 在 Explorer 重启后自动恢复，又不会频繁打扰 shell。
const WORKER_RETRY_TICKS: u32 = 4;

/// 一个壁纸窗口的稳定记录。
#[derive(Debug, Clone)]
pub struct WindowRecord {
    /// Tauri 窗口 label，同时用于 `app.get_webview_window`。
    pub label: String,
    /// 原生窗口句柄，保存为 `isize` 以便跨线程共享。
    pub hwnd: isize,
    /// 创建窗口时使用（并挂到 WorkerW）的显示器矩形。
    pub monitor: MonitorRect,
}

/// 跨线程共享的宿主状态。
#[derive(Debug, Default)]
pub struct Inner {
    pub windows: Vec<WindowRecord>,
    /// WorkerW 句柄；`None` 表示启动时已降级为普通桌面窗口。
    pub worker: Option<isize>,
    /// 当前交互窗口在 `windows` 中的下标；`None` 表示全部在壁纸层。
    pub interactive: Option<usize>,
    /// 进入交互模式的时间，用于过滤重挂载瞬间的失焦事件。
    pub interactive_since: Option<Instant>,
    /// 进入交互前的目标前台窗口；Esc/热键退出时归还焦点，失焦退出时不动。
    pub previous_foreground: Option<isize>,
    /// 上一次热键切换时间，避免键盘自动重复连续翻转。
    pub last_toggle: Option<Instant>,
    /// T-108：托盘「暂停壁纸」的全局暂停状态。
    pub tray_paused: bool,
    /// T-109：Windows 会话已锁屏（WTS_SESSION_LOCK）。
    pub session_locked: bool,
    /// T-109：用户从托盘隐藏了全部壁纸窗口。
    pub hidden: bool,
    /// T-108：当前热键预设（面板文案/请求的预设）。
    pub hotkey: Preset,
    /// T-115：该预设是否真的注册成功；false 时托盘不勾选任何组合。
    pub hotkey_registered: bool,
    /// T-108：配置文件路径（app config dir/config.json）。
    pub config_path: PathBuf,
    /// T-108：内存中的配置，热键/自启变更时整体原子保存。
    pub config: DesktopConfig,
    /// T-108：托盘「开机自启」显示的系统实际状态。
    pub autostart: bool,
    /// T-108：WorkerW 不可用时的降级标志，用于托盘 tooltip。
    pub degraded: bool,
    /// T-111：降级提示（WorkerW 不可用）是否已经弹过，保证每次启动只弹一次。
    pub degraded_notified: bool,
    /// T-111：运行期壁纸窗口重建失败提示是否已经弹过。
    pub window_failure_notified: bool,
    /// T-111：WorkerW 连续丢失的巡检轮数；短暂重启 Explorer 不立即报降级。
    pub worker_missing_ticks: u32,
    /// T-111：窗口重建失败后的短暂退避，避免每轮巡检重复尝试与刷日志。
    pub create_backoff: Option<Instant>,
}

impl Inner {
    /// T-109：有效暂停 = 托盘暂停 || 锁屏 || 已隐藏。
    ///
    /// 托盘暂停是用户意图，锁屏与隐藏是临时状态；任一成立都冻结
    /// 所有屏幕，解除后回到其余状态共同决定的结果。
    pub fn effective_paused(&self) -> bool {
        self.tray_paused || self.session_locked || self.hidden
    }
}

/// Tauri 托管状态。
pub struct AppState(pub Mutex<Inner>);

impl Default for AppState {
    fn default() -> Self {
        Self(Mutex::new(Inner::default()))
    }
}

/// 枚举显示器；Win32 枚举失败时退回到 Tauri 的显示器 API，
/// 再失败则构造一块 1280x800 的兜底屏幕，保证程序仍可启动。
///
/// T-111：巡检线程也复用该函数，因此接受 `AppHandle`（而不是启动期的
/// `App`），保证启动与巡检使用完全相同的枚举/兜底/排序规则。
pub(crate) fn collect_monitors(app: &AppHandle) -> Vec<MonitorRect> {
    let mut screens = monitors::enumerate_monitors();

    if screens.is_empty() {
        if let Ok(tauri_monitors) = app.available_monitors() {
            for monitor in tauri_monitors {
                let position = monitor.position();
                let size = monitor.size();
                let right = position.x + size.width as i32;
                let bottom = position.y + size.height as i32;
                screens.push(MonitorRect {
                    index: 0,
                    primary: false,
                    left: position.x,
                    top: position.y,
                    right,
                    bottom,
                    work_left: position.x,
                    work_top: position.y,
                    work_right: right,
                    work_bottom: bottom,
                });
            }
        }
    }

    if screens.is_empty() {
        screens.push(MonitorRect {
            index: 0,
            primary: true,
            left: 0,
            top: 0,
            right: 1280,
            bottom: 800,
            work_left: 0,
            work_top: 0,
            work_right: 1280,
            work_bottom: 800,
        });
    }

    screens.sort_by_key(|monitor| (monitor.left, monitor.top));
    for (index, monitor) in screens.iter_mut().enumerate() {
        monitor.index = index;
    }
    screens
}

/// 解析配置文件路径：Tauri app config dir 下的 `config.json`。
///
/// 拿不到系统配置目录时退回 `%APPDATA%\com.duckwallpaper.app`，
/// 再不行用临时目录，保证启动流程不会因此中断。
fn resolve_config_path(app: &tauri::AppHandle) -> PathBuf {
    match app.path().app_config_dir() {
        Ok(dir) => dir.join("config.json"),
        Err(error) => {
            eprintln!("[小鸭壁纸] 无法取得应用配置目录：{error}，改用 %APPDATA%");
            let base = std::env::var_os("APPDATA")
                .map(PathBuf::from)
                .unwrap_or_else(std::env::temp_dir);
            base.join("com.duckwallpaper.app").join("config.json")
        }
    }
}

/// 生成以 NUL 结尾的 UTF-16 字符串。
fn wide(value: &str) -> Vec<u16> {
    value.encode_utf16().chain(std::iter::once(0)).collect()
}

/// WebView2 Evergreen Runtime 的产品 GUID。
const WEBVIEW2_CLIENT_GUID: &str = "{F3017226-FE2A-4295-8BDF-00C3A9A7E4C5}";

/// 从注册表读取 WebView2 Runtime 版本。
///
/// 依次检查 HKLM 64 位视图、HKLM 32 位视图与 HKCU（按用户安装）。
/// 返回 `None` 表示三个位置都没有可用版本。
fn webview2_registry_version() -> Option<String> {
    use windows_sys::Win32::Foundation::ERROR_SUCCESS;
    use windows_sys::Win32::System::Registry::{
        RegGetValueW, HKEY_CURRENT_USER, HKEY_LOCAL_MACHINE, KEY_WOW64_32KEY, KEY_WOW64_64KEY,
        RRF_RT_REG_SZ,
    };

    let key = wide(&format!(
        "SOFTWARE\\Microsoft\\EdgeUpdate\\Clients\\{WEBVIEW2_CLIENT_GUID}"
    ));
    let value = wide("pv");

    for (root, view) in [
        (HKEY_LOCAL_MACHINE, KEY_WOW64_64KEY),
        (HKEY_LOCAL_MACHINE, KEY_WOW64_32KEY),
        (HKEY_CURRENT_USER, 0),
    ] {
        let mut buffer = [0u16; 256];
        let mut size = (buffer.len() * std::mem::size_of::<u16>()) as u32;
        let status = unsafe {
            RegGetValueW(
                root,
                key.as_ptr(),
                value.as_ptr(),
                RRF_RT_REG_SZ | view,
                std::ptr::null_mut(),
                buffer.as_mut_ptr() as *mut std::ffi::c_void,
                &mut size,
            )
        };

        if status == ERROR_SUCCESS {
            let units = (size as usize / std::mem::size_of::<u16>()).saturating_sub(1);
            let version = String::from_utf16_lossy(&buffer[..units.min(buffer.len())]);
            let version = version.trim().to_string();
            if !version.is_empty() && version != "0.0.0.0" {
                return Some(version);
            }
        }
    }

    None
}

/// 注册表不可用时的兜底：检查固定版本运行时目录与常见安装目录。
fn webview2_runtime_directory() -> bool {
    // 固定版本运行时（Fixed Version）通常与 exe 同目录部署。
    if let Ok(exe) = std::env::current_exe() {
        if let Some(directory) = exe.parent() {
            if directory.join("msedgewebview2.exe").is_file() {
                return true;
            }
        }
    }

    for variable in ["ProgramFiles(x86)", "ProgramFiles", "LOCALAPPDATA"] {
        let Some(base) = std::env::var_os(variable) else {
            continue;
        };
        let applications = PathBuf::from(base)
            .join("Microsoft")
            .join("EdgeWebView")
            .join("Application");
        let Ok(entries) = std::fs::read_dir(applications) else {
            continue;
        };
        if entries
            .flatten()
            .any(|entry| entry.path().join("msedgewebview2.exe").is_file())
        {
            return true;
        }
    }
    false
}

/// T-111：启动早期检测 WebView2 Runtime。
///
/// 缺失时无法创建任何 WebView 窗口。Tauri/wry 在窗口创建阶段才报错，
/// 这里提前检测并给出中文提示，避免用户只看到白屏或进程闪退。
fn webview2_runtime_present() -> bool {
    if webview2_registry_version().is_some() {
        return true;
    }
    webview2_runtime_directory()
}

/// 阻塞式中文错误对话框（启动失败时使用，调用线程等待用户关闭）。
fn show_fatal_message(title: &str, text: &str) {
    use windows_sys::Win32::UI::WindowsAndMessaging::{
        MessageBoxW, MB_ICONERROR, MB_OK, MB_SETFOREGROUND,
    };

    let text: Vec<u16> = text.encode_utf16().chain(std::iter::once(0)).collect();
    let title: Vec<u16> = title.encode_utf16().chain(std::iter::once(0)).collect();

    unsafe {
        MessageBoxW(
            std::ptr::null_mut(),
            text.as_ptr(),
            title.as_ptr(),
            MB_OK | MB_ICONERROR | MB_SETFOREGROUND,
        );
    }
}

/// T-111：创建一块显示器的壁纸窗口。
///
/// 启动流程与巡检重建共用，保证注入脚本、窗口样式与暂停状态一致。
/// 初始 `visible(false)`，由调用方挂载到 WorkerW 或降级桌面层后显示。
pub(crate) fn create_wallpaper_window(
    app: &AppHandle,
    label: &str,
    monitor: &MonitorRect,
    paused: bool,
) -> Result<tauri::WebviewWindow, String> {
    let init_script = format!(
        "window.__DUCK_DESKTOP__ = {{ mode: \"wallpaper\", paused: {paused}, monitorIndex: {index}, \
         exitInteractive: function () {{ return window.__TAURI_INTERNALS__.invoke(\"exit_interactive\", {{}}); }} }};",
        paused = paused,
        index = monitor.index
    );

    WebviewWindowBuilder::new(app, label, WebviewUrl::App("index.html".into()))
        .title("小鸭壁纸")
        .decorations(false)
        .resizable(false)
        .skip_taskbar(true)
        .focused(false)
        .visible(false)
        .shadow(false)
        .initialization_script(init_script)
        .build()
        .map_err(|error| error.to_string())
}

/// 巡检线程：定时探测 WorkerW，并把 reconcile 调度到 Tauri 主线程。
///
/// 探测（含 `find_worker_w` 的 0x052C 消息）在后台线程完成；主线程只做
/// 窗口创建/重挂载/状态更新，避免阻塞页面与托盘事件。
fn start_watcher(app: AppHandle) {
    std::thread::spawn(move || {
        let mut tick: u32 = 0;
        loop {
            std::thread::sleep(WATCH_INTERVAL);
            tick = tick.wrapping_add(1);

            // 只在加锁期间读取句柄；WorkerW 发现（可能发送消息并等待
            // 最多 1 秒）必须在锁外完成，避免阻塞托盘/热键访问状态。
            let worker = {
                let Some(state) = app.try_state::<AppState>() else {
                    return;
                };
                let Ok(inner) = state.0.lock() else {
                    eprintln!("[小鸭壁纸] 应用状态锁已损坏，巡检停止");
                    return;
                };
                inner.worker
            };

            let probe = match worker {
                Some(worker) if wallpaper::is_window(worker as HWND) => {
                    wallpaper::WorkerProbe::NotNeeded
                }
                // Explorer 重启后旧 WorkerW 失效：每轮都尝试重新发现，
                // 通常一两轮内即可恢复。
                Some(_) => discover_worker(),
                // 启动时已降级：低频重试，避免频繁向 Progman 发消息。
                None if tick % WORKER_RETRY_TICKS == 0 => discover_worker(),
                None => wallpaper::WorkerProbe::NotNeeded,
            };

            let handle = app.clone();
            if app
                .run_on_main_thread(move || wallpaper::reconcile(&handle, probe))
                .is_err()
            {
                eprintln!("[小鸭壁纸] 巡检线程无法调度到主线程，停止巡检");
                return;
            }
        }
    });
}

/// 在后台线程发现 WorkerW，返回本轮探测结果。
fn discover_worker() -> wallpaper::WorkerProbe {
    match wallpaper::find_worker_w() {
        Some(worker) => {
            eprintln!("[小鸭壁纸] 巡检：已重新发现 WorkerW");
            wallpaper::WorkerProbe::Found(worker as isize)
        }
        None => wallpaper::WorkerProbe::Lost,
    }
}

/// 当前用户（HKCU Run）的开机自启管理器。
///
/// tauri-plugin-autostart 仍然初始化，用于插件/JS 能力；但其底层
/// auto-launch 的默认 Dynamic 模式在管理员身份运行时会写 HKLM。
/// 产品要求固定为当前用户，因此这里直接使用同一 crate 的
/// `WindowsEnableMode::CurrentUser`，保证只写
/// `HKCU\Software\Microsoft\Windows\CurrentVersion\Run`。
fn autolaunch() -> Result<auto_launch::AutoLaunch, String> {
    let exe = std::env::current_exe().map_err(|error| format!("无法取得程序路径：{error}"))?;
    let path = exe.to_string_lossy().into_owned();
    Ok(auto_launch::AutoLaunch::new(
        AUTOSTART_APP_NAME,
        &path,
        auto_launch::WindowsEnableMode::CurrentUser,
        &[] as &[&str],
    ))
}

fn autostart_enable() -> Result<(), String> {
    autolaunch()?.enable().map_err(|error| error.to_string())
}

fn autostart_disable() -> Result<(), String> {
    autolaunch()?.disable().map_err(|error| error.to_string())
}

fn autostart_is_enabled() -> Result<bool, String> {
    autolaunch()?
        .is_enabled()
        .map_err(|error| error.to_string())
}

/// 启动时按配置同步开机自启，返回系统实际状态。
///
/// 失败只提示并记录，不阻止程序启动；托盘菜单仍可重试。
///
/// `auto-launch` 的 `enable()` 每次都会把 HKCU Run 值重写为当前
/// 可执行文件路径（并恢复任务管理器启用状态），因此移动 exe 后
/// 启动一次即可自动刷新自启路径，无需 disable+enable 两步。
fn sync_autostart(wanted: bool) -> bool {
    if wanted {
        match std::env::current_exe() {
            Ok(exe) => eprintln!("[小鸭壁纸] 开机自启按当前程序路径刷新：{}", exe.display()),
            Err(error) => {
                eprintln!("[小鸭壁纸] 无法取得当前程序路径，开机自启可能无法刷新：{error}")
            }
        }
    }

    let result = if wanted {
        autostart_enable()
    } else {
        autostart_disable()
    };

    if let Err(error) = result {
        eprintln!(
            "[小鸭壁纸] 同步开机自启失败（期望{}）：{error}",
            if wanted { "开启" } else { "关闭" }
        );
        tray::show_message(
            "开机自启",
            &format!(
                "按配置{}开机自启失败：{error}\n\n程序仍可正常使用，可在托盘菜单中重试。",
                if wanted { "启用" } else { "禁用" }
            ),
        );
    }

    match autostart_is_enabled() {
        Ok(enabled) => {
            eprintln!(
                "[小鸭壁纸] 开机自启当前为{}",
                if enabled { "开启" } else { "关闭" }
            );
            enabled
        }
        Err(error) => {
            eprintln!("[小鸭壁纸] 无法读取开机自启状态：{error}");
            wanted
        }
    }
}

/// 全局热键回调运行在 global-hotkey 的事件线程上；
/// 所有窗口操作必须转发到 Tauri 主线程执行。
fn handle_hotkey(app: &tauri::AppHandle, _shortcut: &Shortcut, event: ShortcutEvent) {
    if event.state != ShortcutState::Pressed {
        return;
    }

    let main_app = app.clone();
    if let Err(error) = app.run_on_main_thread(move || {
        if let Err(error) = host::toggle(&main_app) {
            eprintln!("[小鸭壁纸] 切换交互模式失败：{error}");
        }
    }) {
        eprintln!("[小鸭壁纸] 无法把热键任务调度到主线程：{error}");
    }
}

/// 托盘「退出」的清理流程（T-110）：
/// 1. 注销全部全局热键；
/// 2. 隐藏并销毁所有壁纸 WebView 窗口；
/// 3. 移除托盘图标；
/// 4. `app.exit(0)` 结束进程。
///
/// 销毁/退出请求通过 Tauri 主线程事件队列按顺序处理，因此窗口
/// 销毁事件先于进程退出。销毁窗口前清空交互状态，避免失焦回调
/// 把正在销毁的窗口重新挂回 WorkerW。
pub fn shutdown(app: &tauri::AppHandle) {
    eprintln!("[小鸭壁纸] 开始退出：注销全局热键、销毁壁纸窗口、移除托盘");

    if let Some(state) = app.try_state::<AppState>() {
        if let Ok(mut inner) = state.0.lock() {
            inner.interactive = None;
            inner.interactive_since = None;
            inner.previous_foreground = None;
        }
    }

    if let Err(error) = app.global_shortcut().unregister_all() {
        eprintln!("[小鸭壁纸] 退出时注销全局热键失败：{error}");
    } else {
        eprintln!("[小鸭壁纸] 已注销全部全局热键");
    }

    let mut destroyed = 0usize;
    for (label, window) in app.webview_windows() {
        if let Err(error) = window.hide() {
            eprintln!("[小鸭壁纸] 退出时隐藏窗口 {label} 失败：{error}");
        }
        match window.destroy() {
            Ok(()) => destroyed += 1,
            Err(error) => eprintln!("[小鸭壁纸] 退出时销毁窗口 {label} 失败：{error}"),
        }
    }
    eprintln!("[小鸭壁纸] 已请求销毁 {destroyed} 个壁纸窗口");

    // T-135：这里只是进程退出清理（T-110），不是 Explorer 重启恢复路径；
    // 运行期始终保留同一个 TrayIcon，Explorer 重启由 tray-icon 的
    // TaskbarCreated 自动恢复，不在这里 remove/drop 后重建。
    if let Some(tray) = app.remove_tray_by_id(tray::TRAY_ID) {
        if let Err(error) = tray.set_visible(false) {
            eprintln!("[小鸭壁纸] 退出时移除托盘图标失败：{error}");
        } else {
            eprintln!("[小鸭壁纸] 托盘图标已移除");
        }
        drop(tray);
    }

    eprintln!("[小鸭壁纸] 退出清理完成");
    app.exit(0);
}

/// T-131/T-140：菜单刷新的 crate 级包装（app 层协调）。
///
/// `host` 与 `wallpaper` 都不直接引用 `tray` 模块；菜单刷新统一由
/// crate 根转发。这是有意的 app 层协调：业务控制仍保持 tray → host
/// 单向（托盘只调用 host 的控制入口），刷新需求集中在 lib 一处。
pub(crate) fn refresh_tray(app: &AppHandle) {
    tray::refresh(app);
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    // T-111：WebView2 Runtime 是 Tauri/WebView 窗口的硬依赖。缺失时
    // 窗口创建必然失败，提前用中文对话框说明并退出，避免白屏/闪退。
    if !webview2_runtime_present() {
        eprintln!("[小鸭壁纸] 未检测到 WebView2 Runtime，无法创建壁纸窗口");
        show_fatal_message(
            "缺少 WebView2 运行时",
            "小鸭壁纸需要 Microsoft Edge WebView2 运行时才能显示壁纸。\n\n\
             请安装 WebView2 Runtime 后重新启动程序。\n\
             下载地址：https://go.microsoft.com/fwlink/p/?LinkId=2124703\n\n\
             程序即将退出。",
        );
        return;
    }

    let result = tauri::Builder::default()
        // 单实例必须最先注册：第二个实例在创建壁纸窗口/热键前退出。
        .plugin(tauri_plugin_single_instance::init(|app, _args, _cwd| {
            tray::notify_second_instance(app);
        }))
        .plugin(
            tauri_plugin_autostart::Builder::new()
                .app_name(AUTOSTART_APP_NAME)
                .build(),
        )
        .plugin(
            tauri_plugin_global_shortcut::Builder::new()
                .with_handler(handle_hotkey)
                .build(),
        )
        .invoke_handler(tauri::generate_handler![host::exit_interactive])
        .on_window_event(|window, event| {
            // 交互窗口失去焦点（点击任务栏/其他应用）时退回壁纸层。
            if let tauri::WindowEvent::Focused(false) = event {
                host::on_focus_lost(window.app_handle(), window.label());
            }
        })
        .setup(|app| {
            let config_path = resolve_config_path(app.handle());
            let mut config = DesktopConfig::load(&config_path);
            let preferred = Preset::from_id(&config.hotkey_preset);
            // 内存中的日志/托盘以校验后的预设为准；配置文件只在用户
            // 实际切换热键或自启时重写。
            config.hotkey_preset = preferred.id().to_string();
            eprintln!(
                "[小鸭壁纸] 配置：{}（热键 {}，开机自启 {}，首次运行 {}）",
                config_path.display(),
                preferred.label(),
                config.autostart,
                config.first_run
            );

            let screens = collect_monitors(app.handle());
            eprintln!("[小鸭壁纸] 检测到 {} 块显示器", screens.len());

            let worker = wallpaper::find_worker_w();
            eprintln!(
                "[小鸭壁纸] WorkerW：{}",
                if worker.is_some() {
                    "已找到"
                } else {
                    "未找到，将降级"
                }
            );

            let mut degraded = worker.is_none();
            let mut created = 0usize;
            let mut records: Vec<WindowRecord> = Vec::new();
            let mut last_create_error: Option<String> = None;

            for monitor in &screens {
                let label = format!("wallpaper-{}", monitor.index);

                // T-111：窗口创建抽成与巡检共用的函数；初始暂停值由
                // 启动期固定为 false（托盘暂停/锁屏/隐藏在启动时均为关闭）。
                let window = match create_wallpaper_window(app.handle(), &label, monitor, false) {
                    Ok(window) => window,
                    Err(error) => {
                        eprintln!(
                            "[小鸭壁纸] 创建显示器 {} 的窗口失败：{error}",
                            monitor.index
                        );
                        last_create_error = Some(error);
                        continue;
                    }
                };

                let Some(hwnd) = wallpaper::hwnd_from_window(&window) else {
                    eprintln!(
                        "[小鸭壁纸] 无法取得显示器 {} 窗口的原生句柄",
                        monitor.index
                    );
                    let _ = window.destroy();
                    continue;
                };

                let attached = match worker {
                    Some(worker) => wallpaper::attach_to_worker(hwnd, monitor, worker),
                    None => false,
                };

                if !attached {
                    degraded = true;
                    wallpaper::attach_desktop_fallback(hwnd, monitor);
                    eprintln!(
                        "[小鸭壁纸] 显示器 {} 使用降级桌面窗口",
                        monitor.index
                    );
                }

                records.push(WindowRecord {
                    label: label.clone(),
                    hwnd: hwnd as isize,
                    monitor: *monitor,
                });
                created += 1;
            }

            // T-111：WebView2 初始化失败或系统资源不足时不再静默启动
            // 一个没有壁纸的进程；给出中文提示后退出，避免白屏/闪退。
            if created == 0 {
                let detail = last_create_error
                    .unwrap_or_else(|| "没有可用的显示器或窗口创建被系统拒绝".to_string());
                eprintln!("[小鸭壁纸] 没有成功创建任何壁纸窗口：{detail}");
                show_fatal_message(
                    "小鸭壁纸启动失败",
                    &format!(
                        "无法创建壁纸窗口，可能是 WebView2 运行时初始化失败或系统资源不足。\n\n{detail}\n\n程序即将退出。"
                    ),
                );
                std::process::exit(1);
            }

            let hotkey_registration = hotkey::register_startup(app.handle(), preferred);
            let autostart_enabled = sync_autostart(config.autostart);

            app.manage(AppState(Mutex::new(Inner {
                windows: records,
                worker: worker.map(|hwnd| hwnd as isize),
                interactive: None,
                interactive_since: None,
                previous_foreground: None,
                last_toggle: None,
                tray_paused: false,
                session_locked: false,
                hidden: false,
                hotkey: hotkey_registration.actual(),
                hotkey_registered: hotkey_registration.is_registered(),
                config_path,
                config,
                autostart: autostart_enabled,
                degraded,
                degraded_notified: degraded,
                window_failure_notified: false,
                worker_missing_ticks: 0,
                create_backoff: None,
            })));

            tray::create_tray(app.handle(), degraded)?;

            // T-109：托盘与 AppState 就绪后启动锁屏/解锁监听。
            session::start(app.handle().clone());

            // T-111：巡检 WorkerW/显示器/窗口存活；发现变化后在主线程
            // 重建或重挂载，托盘与热键始终可用。
            start_watcher(app.handle().clone());

            // T-110/T-111/T-115：首次运行、WorkerW 降级与热键回退/失败
            // 提示合并为一次可见提示；关闭提示后写回 first_run=false。
            tray::notify_startup(app.handle(), degraded, hotkey_registration);

            Ok(())
        })
        .run(tauri::generate_context!());

    // T-111：Tauri 在进入我们的 setup 之前失败（例如 WebView2 环境
    // 创建失败、资源缺失）时，给用户中文提示而不是直接 panic。
    if let Err(error) = result {
        eprintln!("[小鸭壁纸] 运行失败：{error}");
        show_fatal_message(
            "小鸭壁纸启动失败",
            &format!(
                "壁纸宿主运行失败：{error}\n\n\
                 如果系统缺少 WebView2 运行时，请安装后重试。\n\n\
                 程序即将退出。"
            ),
        );
        std::process::exit(1);
    }
}

#[cfg(test)]
mod tests {
    use super::Inner;

    fn flags(tray: bool, locked: bool, hidden: bool) -> Inner {
        let mut inner = Inner::default();
        inner.tray_paused = tray;
        inner.session_locked = locked;
        inner.hidden = hidden;
        inner
    }

    #[test]
    fn effective_pause_is_false_without_any_flag() {
        assert!(!flags(false, false, false).effective_paused());
    }

    #[test]
    fn effective_pause_matches_combination_table() {
        // 托盘, 锁屏, 隐藏, 有效暂停
        let cases = [
            (false, false, false, false),
            (true, false, false, true),
            (false, true, false, true),
            (false, false, true, true),
            (true, true, false, true),
            (true, false, true, true),
            (false, true, true, true),
            (true, true, true, true),
        ];

        for (tray, locked, hidden, expected) in cases {
            assert_eq!(
                flags(tray, locked, hidden).effective_paused(),
                expected,
                "托盘暂停={tray}, 锁屏={locked}, 隐藏={hidden}"
            );
        }
    }
}
