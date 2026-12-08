//! Windows 壁纸层（WorkerW）与窗口降级逻辑。
//!
//! 发现方式沿用 Explorer 的公开行为：
//! 1. `FindWindowW("Progman")` 取得桌面窗口；
//! 2. 向 Progman 发送 `0x052C`，触发 Explorer 生成 WorkerW 层；
//! 3. `EnumWindows` 找到包含 `SHELLDLL_DefView` 的窗口，再取它
//!    z 序之后的 `WorkerW`——桌面图标之后的壁纸层；
//! 4. 找不到时依次尝试 Progman 的 WorkerW 子窗口、DefView 宿主窗口、
//!    任意顶层 WorkerW；全部失败则调用方使用普通窗口降级。
//!
//! 窗口挂到 WorkerW 之后会改为 `WS_CHILD` 并设置
//! `WS_EX_TOOLWINDOW | WS_EX_NOACTIVATE | WS_EX_TRANSPARENT`，
//! 再用 `MapWindowPoints` 把显示器物理矩形换算到父窗口客户区。

use std::time::{Duration, Instant};

use tauri::{AppHandle, Manager};
use windows_sys::Win32::Foundation::{HWND, LPARAM, POINT, TRUE};
use windows_sys::Win32::Graphics::Gdi::MapWindowPoints;
use windows_sys::Win32::UI::Input::KeyboardAndMouse::SetFocus;
use windows_sys::Win32::UI::WindowsAndMessaging::{
    EnumWindows, FindWindowExW, FindWindowW, GetAncestor, GetForegroundWindow, GetParent,
    GetWindowLongPtrW, IsWindow, SendMessageTimeoutW, SetForegroundWindow, SetParent,
    SetWindowLongPtrW, SetWindowPos, ShowWindow, GA_ROOT, GWL_EXSTYLE, GWL_STYLE, HWND_BOTTOM,
    HWND_NOTOPMOST, HWND_TOPMOST, SWP_FRAMECHANGED, SWP_NOACTIVATE, SWP_NOMOVE, SWP_NOSIZE,
    SWP_NOZORDER, SWP_SHOWWINDOW, SW_HIDE, SW_SHOW, SW_SHOWNOACTIVATE, SMTO_NORMAL, WS_CAPTION,
    WS_CHILD, WS_CLIPCHILDREN, WS_CLIPSIBLINGS, WS_MAXIMIZEBOX, WS_MINIMIZEBOX, WS_POPUP,
    WS_SYSMENU, WS_THICKFRAME, WS_VISIBLE, WS_EX_APPWINDOW, WS_EX_NOACTIVATE, WS_EX_TOOLWINDOW,
    WS_EX_TRANSPARENT,
};

use crate::monitors::MonitorRect;
use crate::{AppState, WindowRecord};

const PROGMAN_CLASS: &str = "Progman";
const WORKERW_CLASS: &str = "WorkerW";
const DEFVIEW_CLASS: &str = "SHELLDLL_DefView";

/// Explorer 用来生成/回收 WorkerW 壁纸层的未公开消息。
const WM_SPAWN_WORKERW: u32 = 0x052C;

/// 窗口最终挂载的层。
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum WallpaperLayer {
    /// 成功挂到 WorkerW（或等价的 Explorer 桌面子窗口）。
    WorkerW(HWND),
    /// 没有可用的 WorkerW，窗口作为普通桌面层窗口显示。
    DesktopFallback,
}

fn wide(value: &str) -> Vec<u16> {
    value.encode_utf16().chain(std::iter::once(0)).collect()
}

/// 查找 Windows 壁纸层。
///
/// 返回的 HWND 可能是标准 WorkerW（Progman 的 z 序兄弟），
/// 也可能是 Win11 上容纳 DefView 的顶层窗口；挂载时都会统一处理。
pub fn find_worker_w() -> Option<HWND> {
    unsafe {
        let progman = FindWindowW(wide(PROGMAN_CLASS).as_ptr(), std::ptr::null());
        if progman.is_null() {
            return None;
        }

        // 0x052C 的 wParam 在不同 Windows 版本里出现过 0xD / 0 两种用法，
        // 两者都发一次，并在每次发送后重新枚举。
        for wparam in [0xDusize, 0] {
            let mut message_result: usize = 0;
            let _ = SendMessageTimeoutW(
                progman,
                WM_SPAWN_WORKERW,
                wparam,
                0,
                SMTO_NORMAL,
                1000,
                &mut message_result,
            );

            if let Some(worker) = enumerate_workerw(progman) {
                return Some(worker);
            }
        }

        // 即使消息没有生效，也可能已有 WorkerW 存在。
        enumerate_workerw(progman)
    }
}

struct WorkerSearch {
    /// 包含桌面图标（SHELLDLL_DefView）的顶层窗口。
    defview_host: HWND,
    /// 位于图标 z 序之后的 WorkerW（真正的壁纸层）。
    worker_behind_icons: HWND,
}

unsafe fn enumerate_workerw(progman: HWND) -> Option<HWND> {
    let mut search = WorkerSearch {
        defview_host: std::ptr::null_mut(),
        worker_behind_icons: std::ptr::null_mut(),
    };

    EnumWindows(
        Some(find_defview_host),
        &mut search as *mut WorkerSearch as LPARAM,
    );

    if !search.worker_behind_icons.is_null() {
        return Some(search.worker_behind_icons);
    }

    // Win11 某些版本把 DefView 放进 Progman 的子 WorkerW 里。
    let worker_child = FindWindowExW(
        progman,
        std::ptr::null_mut(),
        wide(WORKERW_CLASS).as_ptr(),
        std::ptr::null(),
    );
    if !worker_child.is_null() {
        return Some(worker_child);
    }

    if !search.defview_host.is_null() {
        return Some(search.defview_host);
    }

    // 最后手段：任意顶层 WorkerW。挂载时会把它自己的子窗口压到最底层，
    // 因此即使它是 DefView 宿主，也不会盖住桌面图标。
    let any_worker = FindWindowW(wide(WORKERW_CLASS).as_ptr(), std::ptr::null());
    if !any_worker.is_null() {
        return Some(any_worker);
    }

    None
}

unsafe extern "system" fn find_defview_host(hwnd: HWND, lparam: LPARAM) -> i32 {
    let search = &mut *(lparam as *mut WorkerSearch);

    let defview = FindWindowExW(
        hwnd,
        std::ptr::null_mut(),
        wide(DEFVIEW_CLASS).as_ptr(),
        std::ptr::null(),
    );
    if defview.is_null() {
        return TRUE;
    }

    search.defview_host = hwnd;

    // 在同一个顶层窗口之后（z 序更低）寻找 WorkerW。
    let worker = FindWindowExW(
        std::ptr::null_mut(),
        hwnd,
        wide(WORKERW_CLASS).as_ptr(),
        std::ptr::null(),
    );
    if !worker.is_null() {
        search.worker_behind_icons = worker;
        return 0; // 停止枚举
    }

    TRUE
}

/// 把窗口挂到 WorkerW，并设置为鼠标穿透、不激活的壁纸层。
///
/// 返回 `true` 表示 `GetParent` 已确认挂载成功；失败时调用方应降级。
pub fn attach_to_worker(hwnd: HWND, monitor: &MonitorRect, worker: HWND) -> bool {
    unsafe {
        if hwnd.is_null() || worker.is_null() {
            return false;
        }

        // 从交互层退回时可能还带着置顶标志，先清掉再变成子窗口。
        SetWindowPos(
            hwnd,
            HWND_NOTOPMOST,
            0,
            0,
            0,
            0,
            SWP_NOMOVE | SWP_NOSIZE | SWP_NOACTIVATE,
        );

        set_desktop_ex_style(hwnd);
        set_child_style(hwnd);

        SetParent(hwnd, worker);
        if GetParent(hwnd) != worker {
            return false;
        }

        // 屏幕坐标 -> WorkerW 客户区坐标（父窗口不一定从 (0,0) 开始）。
        let mut points = [
            POINT {
                x: monitor.left,
                y: monitor.top,
            },
            POINT {
                x: monitor.right,
                y: monitor.bottom,
            },
        ];
        MapWindowPoints(
            std::ptr::null_mut(),
            worker,
            points.as_mut_ptr(),
            points.len() as u32,
        );

        let width = points[1].x - points[0].x;
        let height = points[1].y - points[0].y;

        SetWindowPos(
            hwnd,
            std::ptr::null_mut(),
            points[0].x,
            points[0].y,
            width,
            height,
            SWP_FRAMECHANGED | SWP_NOACTIVATE | SWP_NOZORDER | SWP_SHOWWINDOW,
        );

        // 作为子窗口压到兄弟窗口最底层，避免盖住 DefView 桌面图标。
        SetWindowPos(
            hwnd,
            HWND_BOTTOM,
            0,
            0,
            0,
            0,
            SWP_NOMOVE | SWP_NOSIZE | SWP_NOACTIVATE,
        );

        ShowWindow(hwnd, SW_SHOWNOACTIVATE);
        true
    }
}

/// WorkerW 不可用时的降级：普通无边框置底窗口。
///
/// `WS_EX_TRANSPARENT` 提供鼠标穿透，`WS_EX_NOACTIVATE` 防止抢焦点，
/// `WS_EX_TOOLWINDOW` 移除任务栏/Alt+Tab 条目。
pub fn attach_desktop_fallback(hwnd: HWND, monitor: &MonitorRect) -> bool {
    unsafe {
        if hwnd.is_null() {
            return false;
        }

        // 从交互层退回时清除置顶，恢复为置底桌面窗口。
        SetWindowPos(
            hwnd,
            HWND_NOTOPMOST,
            0,
            0,
            0,
            0,
            SWP_NOMOVE | SWP_NOSIZE | SWP_NOACTIVATE,
        );

        // 万一之前已经设过 WS_CHILD，恢复成置底顶层窗口。
        let style = GetWindowLongPtrW(hwnd, GWL_STYLE) as u32;
        let new_style = (style
            & !(WS_CHILD
                | WS_CAPTION
                | WS_THICKFRAME
                | WS_SYSMENU
                | WS_MINIMIZEBOX
                | WS_MAXIMIZEBOX))
            | WS_POPUP
            | WS_VISIBLE
            | WS_CLIPSIBLINGS
            | WS_CLIPCHILDREN;
        SetWindowLongPtrW(hwnd, GWL_STYLE, new_style as isize);

        set_desktop_ex_style(hwnd);

        SetWindowPos(
            hwnd,
            HWND_BOTTOM,
            monitor.left,
            monitor.top,
            monitor.width(),
            monitor.height(),
            SWP_FRAMECHANGED | SWP_NOACTIVATE | SWP_SHOWWINDOW,
        );

        ShowWindow(hwnd, SW_SHOWNOACTIVATE);
        true
    }
}

/// 把已挂到 WorkerW 的壁纸窗口重挂载为覆盖指定显示器工作区的
/// 顶层置顶交互窗口。
///
/// Windows 的 `SetParent` 不会自动修改 `WS_CHILD` / `WS_POPUP`，
/// 因此这里显式切换样式：
/// - 去掉 `WS_CHILD`、加回 `WS_POPUP`（顶层窗口）；
/// - 去掉 `WS_EX_TRANSPARENT | WS_EX_NOACTIVATE`，允许鼠标与激活；
/// - 保留 `WS_EX_TOOLWINDOW`（不进入任务栏 / Alt+Tab）；
/// - 用 `HWND_TOPMOST` 覆盖 `rcWork`，任务栏不被遮挡。
///
/// 返回 `false` 表示窗口失效或无法脱离 WorkerW，调用方应保持壁纸状态。
pub fn enter_interactive(hwnd: HWND, monitor: &MonitorRect) -> bool {
    unsafe {
        if hwnd.is_null() || IsWindow(hwnd) == 0 {
            return false;
        }

        let work_width = monitor.work_right - monitor.work_left;
        let work_height = monitor.work_bottom - monitor.work_top;
        if work_width <= 0 || work_height <= 0 {
            return false;
        }

        let style = GetWindowLongPtrW(hwnd, GWL_STYLE) as u32;
        let new_style = (style
            & !(WS_CHILD
                | WS_CAPTION
                | WS_THICKFRAME
                | WS_SYSMENU
                | WS_MINIMIZEBOX
                | WS_MAXIMIZEBOX))
            | WS_POPUP
            | WS_VISIBLE
            | WS_CLIPSIBLINGS
            | WS_CLIPCHILDREN;
        SetWindowLongPtrW(hwnd, GWL_STYLE, new_style as isize);

        let ex_style = GetWindowLongPtrW(hwnd, GWL_EXSTYLE) as u32;
        let new_ex_style =
            (ex_style & !(WS_EX_TRANSPARENT | WS_EX_NOACTIVATE | WS_EX_APPWINDOW))
                | WS_EX_TOOLWINDOW;
        SetWindowLongPtrW(hwnd, GWL_EXSTYLE, new_ex_style as isize);

        // 脱离 WorkerW。SetParent 返回旧父窗口，失败时父窗口保持不变。
        let previous_parent = GetParent(hwnd);
        SetParent(hwnd, std::ptr::null_mut());
        if !previous_parent.is_null() && GetParent(hwnd) == previous_parent {
            return false;
        }

        SetWindowPos(
            hwnd,
            HWND_TOPMOST,
            monitor.work_left,
            monitor.work_top,
            work_width,
            work_height,
            SWP_FRAMECHANGED | SWP_SHOWWINDOW,
        );

        ShowWindow(hwnd, SW_SHOW);
        true
    }
}

/// 把焦点交给交互窗口。焦点会由 wry 的父窗口子类转发给 WebView2，
/// 这样进入交互模式后 Esc / 空格无需先点击页面即可生效。
pub fn focus_interactive(hwnd: HWND) {
    unsafe {
        if hwnd.is_null() || IsWindow(hwnd) == 0 {
            return;
        }
        SetForegroundWindow(hwnd);
        SetFocus(hwnd);
    }
}

/// 当前前台窗口句柄（可能为空）。
pub fn foreground_window() -> HWND {
    unsafe { GetForegroundWindow() }
}

/// 把前台焦点归还给进入交互前的窗口；窗口失效时返回 false。
pub fn restore_foreground(hwnd: HWND) -> bool {
    unsafe {
        if hwnd.is_null() || IsWindow(hwnd) == 0 {
            return false;
        }
        SetForegroundWindow(hwnd) != 0
    }
}

/// 窗口句柄是否仍然有效。
pub fn is_window(hwnd: HWND) -> bool {
    unsafe { !hwnd.is_null() && IsWindow(hwnd) != 0 }
}

/// 当前前台窗口是否属于 `hwnd`（自身或它的子窗口）。
///
/// 用于过滤 WebView2 子窗口焦点变化造成的误判：点击页面内部的输入
/// 区域时前台窗口仍是壁纸窗口；只有切到任务栏/其他应用才返回 false。
pub fn foreground_owns(hwnd: HWND) -> bool {
    unsafe {
        let foreground = GetForegroundWindow();
        if foreground.is_null() {
            return false;
        }
        foreground == hwnd || GetAncestor(foreground, GA_ROOT) == hwnd
    }
}

unsafe fn set_child_style(hwnd: HWND) {
    let style = GetWindowLongPtrW(hwnd, GWL_STYLE) as u32;
    let new_style = (style
        & !(WS_POPUP
            | WS_CAPTION
            | WS_THICKFRAME
            | WS_SYSMENU
            | WS_MINIMIZEBOX
            | WS_MAXIMIZEBOX))
        | WS_CHILD
        | WS_VISIBLE
        | WS_CLIPSIBLINGS
        | WS_CLIPCHILDREN;
    SetWindowLongPtrW(hwnd, GWL_STYLE, new_style as isize);
}

unsafe fn set_desktop_ex_style(hwnd: HWND) {
    let ex_style = GetWindowLongPtrW(hwnd, GWL_EXSTYLE) as u32;
    let new_ex_style = (ex_style | WS_EX_TOOLWINDOW | WS_EX_NOACTIVATE | WS_EX_TRANSPARENT)
        & !WS_EX_APPWINDOW;
    SetWindowLongPtrW(hwnd, GWL_EXSTYLE, new_ex_style as isize);
}

/// 从 Tauri 的 raw window handle 取出 Win32 HWND。
pub fn hwnd_from_window(window: &tauri::WebviewWindow) -> Option<HWND> {
    use raw_window_handle::{HasWindowHandle, RawWindowHandle};

    let handle = window.window_handle().ok()?;
    match handle.as_raw() {
        RawWindowHandle::Win32(win32) => Some(win32.hwnd.get() as HWND),
        _ => None,
    }
}

/// 一次性中文提示：WorkerW 不可用时告知用户已降级。
///
/// 放在后台线程里弹出，避免阻塞 Tauri 主线程；每次启动最多一次
/// （是否已提示由调用方通过 [`crate::Inner::degraded_notified`] 记录）。
pub fn notify_desktop_fallback() {
    use windows_sys::Win32::UI::WindowsAndMessaging::{
        MessageBoxW, MB_ICONINFORMATION, MB_OK, MB_SETFOREGROUND,
    };

    let text: Vec<u16> = "未找到或无法挂载 Windows 壁纸层（WorkerW），已降级为普通桌面层窗口。\n\n\
        壁纸可能无法显示在桌面图标之后，或无法覆盖全部显示器；托盘、热键等其余功能仍可正常使用。"
        .encode_utf16()
        .chain(std::iter::once(0))
        .collect();
    let title: Vec<u16> = "小鸭壁纸"
        .encode_utf16()
        .chain(std::iter::once(0))
        .collect();

    std::thread::spawn(move || unsafe {
        MessageBoxW(
            std::ptr::null_mut(),
            text.as_ptr(),
            title.as_ptr(),
            MB_OK | MB_ICONINFORMATION | MB_SETFOREGROUND,
        );
    });
}

/// T-111：运行期壁纸窗口无法重建时的中文提示（每次运行最多一次）。
pub fn notify_window_failure() {
    use windows_sys::Win32::UI::WindowsAndMessaging::{
        MessageBoxW, MB_ICONWARNING, MB_OK, MB_SETFOREGROUND,
    };

    let text: Vec<u16> = "壁纸窗口创建失败，可能是 WebView2 运行时异常或系统资源不足。\n\n\
        壁纸暂时无法显示；托盘与热键仍可使用，程序会在后台继续尝试恢复。"
        .encode_utf16()
        .chain(std::iter::once(0))
        .collect();
    let title: Vec<u16> = "小鸭壁纸"
        .encode_utf16()
        .chain(std::iter::once(0))
        .collect();

    std::thread::spawn(move || unsafe {
        MessageBoxW(
            std::ptr::null_mut(),
            text.as_ptr(),
            title.as_ptr(),
            MB_OK | MB_ICONWARNING | MB_SETFOREGROUND,
        );
    });
}

// ---------------------------------------------------------------------------
// T-111：巡检与主线程对账（reconcile）
// ---------------------------------------------------------------------------

/// 巡检线程交给主线程的 WorkerW 探测结果。
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum WorkerProbe {
    /// WorkerW 仍然有效（或本轮不需要探测）。
    NotNeeded,
    /// 在后台重新发现了可用的 WorkerW。
    Found(isize),
    /// WorkerW 失效，且本轮未能重新发现。
    Lost,
}

/// WorkerW 连续丢失多少轮才标记降级并提示；短暂重启 Explorer 不误报。
const DEGRADE_AFTER_MISSES: u32 = 3;

/// 窗口重建失败后的退避时间，避免每轮巡检重复尝试与刷日志。
const CREATE_BACKOFF: Duration = Duration::from_secs(5);

/// 只比较物理矩形与工作区，不比较会随屏幕增减变化的 index/primary。
fn same_geometry(a: &MonitorRect, b: &MonitorRect) -> bool {
    a.left == b.left
        && a.top == b.top
        && a.right == b.right
        && a.bottom == b.bottom
        && a.work_left == b.work_left
        && a.work_top == b.work_top
        && a.work_right == b.work_right
        && a.work_bottom == b.work_bottom
}

/// 窗口当前父句柄（壁纸窗口应为 WorkerW，降级/交互窗口为空）。
pub fn parent_of(hwnd: HWND) -> HWND {
    unsafe { GetParent(hwnd) }
}

fn hide_window(hwnd: HWND) {
    unsafe {
        ShowWindow(hwnd, SW_HIDE);
    }
}

/// 销毁指定 label 的 Tauri 窗口（显示器被移除时使用）。
fn destroy_window(app: &AppHandle, label: &str) {
    let Some(window) = app.get_webview_window(label) else {
        return;
    };
    let _ = window.hide();
    match window.destroy() {
        Ok(()) => eprintln!("[小鸭壁纸] 已移除显示器窗口 {label}"),
        Err(error) => eprintln!("[小鸭壁纸] 销毁显示器窗口 {label} 失败：{error}"),
    }
}

/// 为新窗口生成不与现有记录/Tauri 窗口冲突的 label。
///
/// Tauri 资源表在原生窗口被外部销毁后可能仍保留旧对象（收不到
/// Destroyed 事件），因此必须同时检查资源表，避免复用旧 label。
fn next_label(app: &AppHandle, slots: &[Option<WindowRecord>]) -> String {
    let mut index = 0usize;
    loop {
        let label = format!("wallpaper-{index}");
        let used = slots
            .iter()
            .flatten()
            .any(|record| record.label == label);
        if !used && app.get_webview_window(&label).is_none() {
            return label;
        }
        index += 1;
    }
}

/// 重建一个被外部原因（Explorer 重启、父窗口销毁）销毁的壁纸窗口。
///
/// Explorer 重启会销毁 WorkerW 及其子窗口，但 Tauri 资源表可能仍持有
/// 失效的窗口对象且不会自动清理（Destroyed 事件已经错过）。因此这里
/// 对该对象做一次 best-effort 销毁，并改用新的 label 创建窗口；旧对象
/// 不参与后续壁纸层操作，不会产生重复窗口。
fn rebuild_window(
    app: &AppHandle,
    record: &mut WindowRecord,
    worker: Option<HWND>,
    hidden: bool,
    paused: bool,
) -> Result<HWND, String> {
    if let Some(stale) = app.get_webview_window(&record.label) {
        let _ = stale.destroy();
        let new_label = next_label(app, &[]);
        eprintln!(
            "[小鸭壁纸] 旧壁纸窗口 {} 已失效，改用新标识 {} 重建",
            record.label, new_label
        );
        record.label = new_label;
    }

    let window = crate::create_wallpaper_window(app, &record.label, &record.monitor, paused)?;
    let Some(hwnd) = hwnd_from_window(&window) else {
        let _ = window.destroy();
        return Err("无法取得重建窗口的原生句柄".to_string());
    };

    let attached = match worker {
        Some(worker) => attach_to_worker(hwnd, &record.monitor, worker),
        None => false,
    };
    if !attached {
        attach_desktop_fallback(hwnd, &record.monitor);
    }
    if hidden {
        hide_window(hwnd);
    }

    eprintln!(
        "[小鸭壁纸] 已重建显示器 {} 的壁纸窗口（{}）",
        record.monitor.index, record.label
    );
    Ok(hwnd)
}

/// T-111：主线程巡检对账。
///
/// 负责：
/// - 应用 WorkerW 探测结果（恢复则全部重挂载，持续丢失则降级并只提示一次）；
/// - 交互屏被移除/变化/窗口失效时先退出交互模式；
/// - 按显示器集合创建/销毁/重定位壁纸窗口，并重建被外部销毁的窗口；
/// - 保持托盘 tooltip 与降级状态一致，不重复创建托盘。
pub fn reconcile(app: &AppHandle, probe: WorkerProbe) {
    let Some(state) = app.try_state::<AppState>() else {
        return;
    };

    // 快照状态后释放锁：后续 host::exit / 托盘刷新会再次加锁。
    let snapshot = {
        let Ok(inner) = state.0.lock() else {
            eprintln!("[小鸭壁纸] 应用状态锁已损坏，跳过本轮巡检");
            return;
        };
        (
            inner.windows.clone(),
            inner.interactive,
            inner.worker,
            inner.hidden,
            inner.effective_paused(),
            inner.degraded,
            inner.degraded_notified,
            inner.worker_missing_ticks,
            inner.window_failure_notified,
            inner.create_backoff,
        )
    };
    let (
        records,
        interactive,
        worker,
        hidden,
        paused,
        degraded,
        degraded_notified,
        worker_missing_ticks,
        failure_notified,
        backoff,
    ) = snapshot;

    let screens = crate::collect_monitors(app);
    if screens.is_empty() {
        return;
    }

    // ---- 1. WorkerW 状态机 ----
    let mut worker_now = worker.filter(|worker| is_window(*worker as HWND));
    let mut degraded_now = degraded;
    let mut missing_now = worker_missing_ticks;
    let mut notify_fallback = false;
    let mut worker_recovered = false;

    let mut lost = false;
    match probe {
        WorkerProbe::Found(found) => {
            let found = found as HWND;
            if is_window(found) {
                if worker_now.is_some() || degraded_now {
                    eprintln!("[小鸭壁纸] WorkerW 已恢复，重新挂载壁纸窗口");
                }
                // 旧句柄失效（Explorer 重启）或从降级恢复时，Shell 的
                // 托盘图标可能已消失；保留同一个 TrayIcon，由 tray-icon
                // 的 TaskbarCreated 自动重新注册，这里只标记恢复以便
                // 重挂完成后触发一次刷新。
                if worker_now.is_none() && (worker.is_some() || degraded_now) {
                    worker_recovered = true;
                }
                worker_now = Some(found as isize);
                degraded_now = false;
                missing_now = 0;
            } else {
                lost = true;
            }
        }
        WorkerProbe::Lost => lost = true,
        WorkerProbe::NotNeeded => {
            // 防御：快照时句柄有效，但巡检间隙被 Explorer 销毁。
            if worker.is_some() && worker_now.is_none() {
                lost = true;
            }
        }
    }

    if lost {
        worker_now = None;
        missing_now = missing_now.saturating_add(1);
        if missing_now >= DEGRADE_AFTER_MISSES && !degraded_now {
            degraded_now = true;
            if !degraded_notified {
                notify_fallback = true;
                eprintln!("[小鸭壁纸] WorkerW 持续不可用，进入降级模式（只提示一次）");
            }
        }
    }

    // ---- 2. 交互状态：屏幕移除/变化/窗口失效时先退出 ----
    let mut interactive_now = interactive;
    if let Some(index) = interactive {
        let record = records.get(index);
        let alive = record
            .map(|record| is_window(record.hwnd as HWND))
            .unwrap_or(false);
        let changed = match record {
            Some(record) => match screens.iter().find(|screen| {
                screen.left == record.monitor.left && screen.top == record.monitor.top
            }) {
                Some(screen) => !same_geometry(&record.monitor, screen),
                None => true,
            },
            None => true,
        };

        if !alive || changed {
            if alive {
                if let Err(error) = crate::host::exit(app, index, true) {
                    eprintln!("[小鸭壁纸] 交互屏变化时退出交互模式失败：{error}");
                }
            }
            // host::exit 正常会清空；窗口失效等异常路径下兜底清理，
            // 避免失焦回调把已失效窗口重新挂载。
            if let Ok(mut inner) = state.0.lock() {
                if inner.interactive == Some(index) {
                    inner.interactive = None;
                    inner.interactive_since = None;
                    inner.previous_foreground = None;
                }
            }
            interactive_now = None;
            eprintln!(
                "[小鸭壁纸] 交互屏{}，已退出交互模式",
                if alive { "发生变化" } else { "窗口已失效" }
            );
        }
    }

    // ---- 3. 显示器集合对账：按屏幕左上角匹配现有窗口 ----
    let mut slots: Vec<Option<WindowRecord>> = records.iter().cloned().map(Some).collect();
    let mut used = vec![false; records.len()];
    let mut new_screens: Vec<MonitorRect> = Vec::new();
    let mut geometry_changed: Vec<usize> = Vec::new();

    for screen in &screens {
        let matched = records.iter().enumerate().position(|(index, record)| {
            !used[index]
                && record.monitor.left == screen.left
                && record.monitor.top == screen.top
        });

        match matched {
            Some(index) => {
                used[index] = true;
                if !same_geometry(&records[index].monitor, screen) {
                    geometry_changed.push(index);
                }
                // index/primary 可能因屏幕增减变化；保持记录与本次枚举一致。
                if let Some(record) = slots[index].as_mut() {
                    record.monitor = *screen;
                }
            }
            None => new_screens.push(*screen),
        }
    }

    for index in 0..records.len() {
        if used[index] {
            continue;
        }
        slots[index] = None;
        destroy_window(app, &records[index].label);
    }

    let worker_hwnd = worker_now
        .map(|worker| worker as HWND)
        .filter(|worker| is_window(*worker));

    let backoff_active = backoff
        .map(|until| Instant::now() < until)
        .unwrap_or(false);
    let mut created_count = 0usize;
    let mut create_error: Option<String> = None;
    let mut attach_failed = false;

    // ---- 4. 重建被外部销毁的窗口 / 重定位父级丢失的窗口 ----
    for (index, slot) in slots.iter_mut().enumerate() {
        let Some(record) = slot.as_mut() else {
            continue;
        };

        if !is_window(record.hwnd as HWND) {
            if backoff_active {
                continue;
            }
            match rebuild_window(app, record, worker_hwnd, hidden, paused) {
                Ok(hwnd) => {
                    record.hwnd = hwnd as isize;
                    created_count += 1;
                }
                Err(error) => create_error = Some(error),
            }
            continue;
        }

        // 交互窗口保持顶层置顶，不参与 WorkerW 重挂载。
        if interactive_now == Some(index) {
            continue;
        }

        let parent = parent_of(record.hwnd as HWND);
        let needs_attach = match worker_hwnd {
            Some(worker) => parent != worker,
            None => false,
        };
        let changed = geometry_changed.contains(&index);

        if changed || (needs_attach && !degraded_now) {
            let attached = match worker_hwnd {
                Some(worker) => attach_to_worker(record.hwnd as HWND, &record.monitor, worker),
                None => false,
            };
            if !attached {
                attach_desktop_fallback(record.hwnd as HWND, &record.monitor);
                // WorkerW 存在但窗口无法挂载：标记降级，停止每轮反复重挂。
                if worker_hwnd.is_some() {
                    attach_failed = true;
                }
            }
            if hidden {
                hide_window(record.hwnd as HWND);
            }
        }

        // 降级窗口（没有 WorkerW 父级）：WebView2 初始化完成、关闭提示
        // 对话框等操作可能把顶层窗口抬到任务栏之前。每轮巡检重新压到
        // z 序底部，保证桌面层窗口不遮挡任务栏；WorkerW 子窗口不做此处理。
        let attached_to_worker = worker_hwnd
            .map(|worker| parent_of(record.hwnd as HWND) == worker)
            .unwrap_or(false);
        if !attached_to_worker {
            unsafe {
                SetWindowPos(
                    record.hwnd as HWND,
                    HWND_BOTTOM,
                    0,
                    0,
                    0,
                    0,
                    SWP_NOMOVE | SWP_NOSIZE | SWP_NOACTIVATE,
                );
            }
        }
        // WorkerW 存在但挂载一直失败（degraded_now）时保持降级窗口，
        // 不每轮反复 SetParent，避免闪烁。
    }

    // ---- 5. 新增显示器：补建壁纸窗口 ----
    if !backoff_active {
        for screen in new_screens {
            let label = next_label(app, &slots);
            match crate::create_wallpaper_window(app, &label, &screen, paused) {
                Ok(window) => {
                    let Some(hwnd) = hwnd_from_window(&window) else {
                        eprintln!("[小鸭壁纸] 无法取得新显示器窗口的原生句柄");
                        let _ = window.destroy();
                        continue;
                    };

                    let attached = match worker_hwnd {
                        Some(worker) => attach_to_worker(hwnd, &screen, worker),
                        None => false,
                    };
                    if !attached {
                        attach_desktop_fallback(hwnd, &screen);
                    }
                    if hidden {
                        hide_window(hwnd);
                    }

                    eprintln!(
                        "[小鸭壁纸] 已为显示器 {} 补建壁纸窗口（{}）",
                        screen.index, label
                    );
                    slots.push(Some(WindowRecord {
                        label,
                        hwnd: hwnd as isize,
                        monitor: screen,
                    }));
                    created_count += 1;
                }
                Err(error) => create_error = Some(error),
            }
        }
    }

    // ---- 6. 写回状态（交互下标随窗口列表重排） ----
    let mut final_records = Vec::with_capacity(slots.len());
    let mut final_interactive = None;
    for (index, slot) in slots.into_iter().enumerate() {
        if let Some(record) = slot {
            if interactive_now == Some(index) {
                final_interactive = Some(final_records.len());
            }
            final_records.push(record);
        }
    }

    // WorkerW 存在但窗口无法挂载时同样进入降级（托盘 tooltip 标注），
    // 并停止每轮 SetParent 重试；新的 WorkerW 或屏幕变化会重新尝试。
    if attach_failed && !degraded_now {
        degraded_now = true;
        if !degraded_notified {
            notify_fallback = true;
            eprintln!("[小鸭壁纸] WorkerW 挂载失败，进入降级模式（只提示一次）");
        }
    }

    let degraded_changed = degraded_now != degraded;
    {
        let Ok(mut inner) = state.0.lock() else {
            eprintln!("[小鸭壁纸] 应用状态锁已损坏，本轮巡检结果无法写回");
            return;
        };
        inner.windows = final_records;
        inner.interactive = final_interactive;
        inner.worker = worker_now;
        inner.degraded = degraded_now;
        inner.worker_missing_ticks = missing_now;
        if notify_fallback {
            inner.degraded_notified = true;
        }
        if create_error.is_some() {
            inner.create_backoff = Some(Instant::now() + CREATE_BACKOFF);
        }
    }

    // ---- 7. 提示与托盘刷新（只做一次 / 只在状态变化时） ----
    if let Some(error) = create_error {
        eprintln!("[小鸭壁纸] 重建/新建壁纸窗口失败：{error}");
        if !failure_notified {
            if let Ok(mut inner) = state.0.lock() {
                inner.window_failure_notified = true;
            }
            notify_window_failure();
        }
    }
    if notify_fallback {
        notify_desktop_fallback();
    }
    // T-140：统一走 lib/app 层包装，不直接依赖 tray 模块。
    // T-135：只刷新现有 TrayIcon（set_visible(true) + 菜单/tooltip），
    // 不销毁/重建对象；Explorer 重启的重新注册由 tray-icon 的
    // TaskbarCreated 负责。
    if worker_recovered || degraded_changed {
        crate::refresh_tray(app);
    }
    if created_count > 0 {
        let total = state
            .0
            .lock()
            .map(|inner| inner.windows.len())
            .unwrap_or(0);
        eprintln!(
            "[小鸭壁纸] 巡检完成：重建/补建 {created_count} 个壁纸窗口，当前共 {total} 个"
        );
    }
}
