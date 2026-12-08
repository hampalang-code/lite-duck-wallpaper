//! 交互模式切换（T-107）。
//!
//! 同一个 WebView 窗口在两种状态间切换，页面不重载：
//! - wallpaper：`SetParent` 到 WorkerW，鼠标穿透、不激活、覆盖整块显示器；
//! - interactive：脱离 WorkerW，覆盖鼠标所在屏的 `rcWork`（任务栏保留），
//!   顶层置顶、可点击、可激活，并把页面切到 `mode: "interactive"`。
//!
//! 所有 Win32 / Tauri 窗口操作都必须在主线程执行；全局热键回调在
//! global-hotkey 事件线程上，因此统一用 `run_on_main_thread` 转发。

use std::time::{Duration, Instant};

use tauri::{AppHandle, Manager};
use windows_sys::Win32::Foundation::{HWND, POINT};
use windows_sys::Win32::UI::WindowsAndMessaging::{
    GetCursorPos, IsWindowVisible, SetWindowPos, ShowWindow, SWP_NOACTIVATE, SWP_NOMOVE,
    SWP_NOSIZE, SWP_NOZORDER, SWP_SHOWWINDOW, SW_HIDE, SW_SHOWNOACTIVATE,
};

use crate::monitors::MonitorRect;
use crate::wallpaper;
use crate::{AppState, WindowRecord};

/// 进入交互模式后忽略失焦事件的时间窗口，避开重挂载/聚焦过程本身
/// 产生的焦点抖动。
const FOCUS_GUARD: Duration = Duration::from_millis(400);

/// 热键自动重复时的最小切换间隔，避免按住组合键连续翻转。
const TOGGLE_DEBOUNCE: Duration = Duration::from_millis(300);

/// T-136：进入交互模式的状态门禁（纯逻辑）。
///
/// 返回 `Some(中文原因)` 表示拒绝进入；`None` 表示可以进入。
/// 锁屏期间必须拒绝，避免热键/托盘/合成事件再次创建 60fps 覆盖层。
fn enter_interactive_denied(
    locked: bool,
    hidden: bool,
    interactive: Option<usize>,
) -> Option<&'static str> {
    if locked {
        Some("Windows 会话已锁屏，不能进入交互模式")
    } else if hidden {
        Some("壁纸已隐藏，请先在托盘中选择「显示壁纸」")
    } else if interactive.is_some() {
        Some("已经处于交互模式")
    } else {
        None
    }
}

/// 热键切换：壁纸 -> 鼠标所在屏的交互窗口；交互中再按 -> 退出。
///
/// 保留热键的 toggle 语义与去抖；实际进入/退出复用
/// [`enter_at_cursor`] / [`exit_active`]，与托盘的两个独立命令保持一致。
pub fn toggle(app: &AppHandle) -> Result<(), String> {
    let exit = {
        let state = app
            .try_state::<AppState>()
            .ok_or_else(|| "应用状态尚未初始化".to_string())?;
        let mut inner = state.0.lock().map_err(|_| "应用状态锁已损坏".to_string())?;

        // T-109：隐藏期间不响应交互切换，避免在不可见窗口上聚焦。
        // 用户需要先从托盘「显示壁纸」再进入交互模式。
        if inner.hidden {
            eprintln!("[小鸭壁纸] 壁纸已隐藏，忽略交互模式切换");
            return Ok(());
        }

        if let Some(last) = inner.last_toggle {
            if last.elapsed() < TOGGLE_DEBOUNCE {
                return Ok(());
            }
        }
        inner.last_toggle = Some(Instant::now());

        if inner.interactive.is_some() {
            // 已有交互时允许退出（锁屏期间也需要这条路径清理覆盖层）。
            true
        } else if let Some(reason) =
            enter_interactive_denied(inner.session_locked, inner.hidden, None)
        {
            // T-136：锁屏期间拒绝进入；热键保持可用且不崩溃。
            eprintln!("[小鸭壁纸] 忽略进入交互模式：{reason}");
            return Ok(());
        } else {
            false
        }
    };

    if exit {
        exit_active(app)
    } else {
        enter_at_cursor(app)
    }
}

/// 进入交互模式（鼠标所在屏）；已经处于交互模式时不做任何事。
///
/// T-117：托盘「进入交互模式」使用该入口，与「退出交互模式」分开，
/// 避免失焦退出后点旧菜单项又按 toggle 语义重新进入。
pub fn enter_at_cursor(app: &AppHandle) -> Result<(), String> {
    let index = {
        let state = app
            .try_state::<AppState>()
            .ok_or_else(|| "应用状态尚未初始化".to_string())?;
        let inner = state.0.lock().map_err(|_| "应用状态锁已损坏".to_string())?;

        if inner.interactive.is_some() {
            return Ok(());
        }

        // T-136：锁屏/隐藏时拒绝进入交互，返回 no-op 并记录原因，
        // 托盘与热键调用方不会因此报错或崩溃。
        if let Some(reason) = enter_interactive_denied(inner.session_locked, inner.hidden, None) {
            eprintln!("[小鸭壁纸] 拒绝进入交互模式：{reason}");
            return Ok(());
        }

        match pick_cursor_window(&inner.windows) {
            Some(index) => index,
            None => return Err("没有可用的壁纸窗口".to_string()),
        }
    };

    enter(app, index)
}

/// 退出当前交互模式；没有交互窗口时不做任何事。
///
/// T-117：托盘「退出交互模式」、Esc 命令与热键共用；无交互时是 no-op，
/// 不会因为光标屏幕变化而反向进入交互。
pub fn exit_active(app: &AppHandle) -> Result<(), String> {
    let index = {
        let state = app
            .try_state::<AppState>()
            .ok_or_else(|| "应用状态尚未初始化".to_string())?;
        let inner = state.0.lock().map_err(|_| "应用状态锁已损坏".to_string())?;
        inner.interactive
    };

    match index {
        Some(index) => exit(app, index, true),
        None => Ok(()),
    }
}

/// 选择鼠标所在显示器对应的窗口；找不到时退回主屏/第一块屏。
fn pick_cursor_window(windows: &[WindowRecord]) -> Option<usize> {
    if windows.is_empty() {
        return None;
    }

    let mut point = POINT { x: 0, y: 0 };
    if unsafe { GetCursorPos(&mut point) } != 0 {
        if let Some(index) = windows
            .iter()
            .position(|window| window.monitor.contains(point.x, point.y))
        {
            return Some(index);
        }
    }

    windows
        .iter()
        .position(|window| window.monitor.primary)
        .or(Some(0))
}

/// 把窗口恢复到 WorkerW（优先）或降级桌面层。
///
/// 进入交互失败或锁屏竞态取消进入时使用，避免留下半改样式的窗口。
fn restore_wallpaper_layer(app: &AppHandle, hwnd: HWND, monitor: &MonitorRect) {
    let worker = app
        .try_state::<AppState>()
        .and_then(|state| state.0.lock().ok().and_then(|inner| inner.worker));
    let restored = match worker {
        Some(worker) if wallpaper::is_window(worker as HWND) => {
            wallpaper::attach_to_worker(hwnd, monitor, worker as HWND)
        }
        _ => false,
    };
    if !restored {
        wallpaper::attach_desktop_fallback(hwnd, monitor);
    }
}

/// 把指定窗口重挂载为交互层，并同步页面模式。
pub fn enter(app: &AppHandle, index: usize) -> Result<(), String> {
    let (label, hwnd, monitor) = {
        let state = app
            .try_state::<AppState>()
            .ok_or_else(|| "应用状态尚未初始化".to_string())?;
        let inner = state.0.lock().map_err(|_| "应用状态锁已损坏".to_string())?;
        let record = inner
            .windows
            .get(index)
            .ok_or_else(|| format!("交互窗口下标 {index} 不存在"))?;

        if let Some(reason) =
            enter_interactive_denied(inner.session_locked, inner.hidden, inner.interactive)
        {
            return Err(reason.to_string());
        }

        (record.label.clone(), record.hwnd, record.monitor)
    };

    let hwnd = hwnd as HWND;
    if !wallpaper::is_window(hwnd) {
        return Err(format!("窗口 {label} 已失效，无法进入交互模式"));
    }

    // 在激活交互窗口前记住当前前台应用，Esc/热键退出时归还焦点。
    let previous_foreground = {
        let foreground = wallpaper::foreground_window();
        if foreground.is_null() || foreground == hwnd || wallpaper::foreground_owns(hwnd) {
            None
        } else {
            Some(foreground as isize)
        }
    };

    if !wallpaper::enter_interactive(hwnd, &monitor) {
        // 重挂载中途失败时尽量恢复壁纸层，避免留下半改样式的窗口。
        restore_wallpaper_layer(app, hwnd, &monitor);
        return Err(format!("窗口 {label} 无法脱离 WorkerW 壁纸层"));
    }

    let committed = {
        let state = app
            .try_state::<AppState>()
            .ok_or_else(|| "应用状态尚未初始化".to_string())?;
        let mut inner = state.0.lock().map_err(|_| "应用状态锁已损坏".to_string())?;

        // T-136：锁屏（以及隐藏/已有交互）可能与进入过程竞态。提交
        // 交互状态前在同一把锁内二次校验，绝不提交被状态门禁拒绝
        // 的交互层。
        if enter_interactive_denied(inner.session_locked, inner.hidden, inner.interactive).is_some()
        {
            false
        } else {
            inner.interactive = Some(index);
            inner.interactive_since = Some(Instant::now());
            inner.previous_foreground = previous_foreground;
            true
        }
    };

    if !committed {
        // 窗口已经重挂载为交互层，但状态在竞态中变为锁屏/隐藏：
        // 恢复到壁纸层，不留下交互状态，页面保持 wallpaper + 硬暂停。
        eprintln!("[小鸭壁纸] 进入交互过程中状态已变化（锁屏/隐藏），取消并恢复壁纸层");
        restore_wallpaper_layer(app, hwnd, &monitor);
        eval_current_mode(app, &label);
        return Ok(());
    }

    // Tauri 的 set_focus 负责前台激活；SetFocus 把键盘焦点交给窗口，
    // wry 的父窗口子类再把焦点转给 WebView2。
    if let Some(window) = app.get_webview_window(&label) {
        if let Err(error) = window.set_focus() {
            eprintln!("[小鸭壁纸] 聚焦窗口 {label} 失败：{error}");
        }
    }
    wallpaper::focus_interactive(hwnd);

    eprintln!(
        "[小鸭壁纸] 进入交互模式：显示器 {}（{label}），工作区 {}x{} @ ({}, {})",
        monitor.index,
        monitor.work_width(),
        monitor.work_height(),
        monitor.work_left,
        monitor.work_top
    );

    eval_current_mode(app, &label);
    spawn_page_sync(app.clone(), label);
    crate::refresh_tray(app);
    Ok(())
}

/// 退出交互模式：窗口重新挂到 WorkerW 并恢复壁纸样式/位置。
///
/// `restore_focus` 为 true 时把前台焦点还给进入交互前的应用；
/// 用户主动点击任务栏/其他应用导致的失焦退出传 false，避免抢回焦点。
pub fn exit(app: &AppHandle, index: usize, restore_focus: bool) -> Result<(), String> {
    let (label, hwnd, monitor, worker, previous_foreground) = {
        let state = app
            .try_state::<AppState>()
            .ok_or_else(|| "应用状态尚未初始化".to_string())?;
        let mut inner = state.0.lock().map_err(|_| "应用状态锁已损坏".to_string())?;

        if inner.interactive != Some(index) {
            return Ok(());
        }

        // 先清状态：随后的 SetParent 会触发焦点变化，避免递归退出。
        inner.interactive = None;
        inner.interactive_since = None;
        let previous_foreground = inner.previous_foreground.take();

        let record = inner
            .windows
            .get(index)
            .ok_or_else(|| format!("交互窗口下标 {index} 不存在"))?;
        (
            record.label.clone(),
            record.hwnd,
            record.monitor,
            inner.worker,
            previous_foreground,
        )
    };

    let hwnd = hwnd as HWND;
    if wallpaper::is_window(hwnd) {
        let reattached = match worker {
            Some(worker) if wallpaper::is_window(worker as HWND) => {
                wallpaper::attach_to_worker(hwnd, &monitor, worker as HWND)
            }
            _ => false,
        };

        if !reattached {
            wallpaper::attach_desktop_fallback(hwnd, &monitor);
        }
    }

    if restore_focus {
        if let Some(foreground) = previous_foreground {
            let foreground = foreground as HWND;
            if foreground != hwnd && !wallpaper::restore_foreground(foreground) {
                eprintln!("[小鸭壁纸] 无法把焦点归还给退出前的窗口");
            }
        }
    }

    eprintln!(
        "[小鸭壁纸] 退出交互模式：显示器 {}（{label}）",
        monitor.index
    );

    eval_current_mode(app, &label);
    spawn_page_sync(app.clone(), label);
    crate::refresh_tray(app);
    Ok(())
}

/// 焦点切走（点击任务栏/其他应用）时退出交互模式。
pub fn on_focus_lost(app: &AppHandle, label: &str) {
    let index = {
        let Some(state) = app.try_state::<AppState>() else {
            return;
        };
        let Ok(inner) = state.0.lock() else {
            return;
        };

        let Some(index) = inner.interactive else {
            return;
        };
        let Some(record) = inner.windows.get(index) else {
            return;
        };
        if record.label != label {
            return;
        }

        // T-126：锁屏本身会让交互窗口失焦，必须允许退出；锁屏期间
        // 不应用进入交互时的焦点抖动/前台归属过滤，避免交互覆盖层
        // 保留到解锁。
        if !inner.session_locked {
            // 刚进入交互模式时的焦点抖动不算用户切走。
            if let Some(since) = inner.interactive_since {
                if since.elapsed() < FOCUS_GUARD {
                    return;
                }
            }

            // 前台窗口仍属于本窗口（例如焦点在 WebView2 子窗口）时不退出。
            if wallpaper::foreground_owns(record.hwnd as HWND) {
                return;
            }
        }

        index
    };

    if let Err(error) = exit(app, index, false) {
        eprintln!("[小鸭壁纸] 失焦退出交互模式失败：{error}");
    }
}

/// T-109：托盘「隐藏壁纸」/「显示壁纸」的切换入口。
pub fn toggle_hidden(app: &AppHandle) -> Result<(), String> {
    let hidden = {
        let state = app
            .try_state::<AppState>()
            .ok_or_else(|| "应用状态尚未初始化".to_string())?;
        let inner = state.0.lock().map_err(|_| "应用状态锁已损坏".to_string())?;
        inner.hidden
    };

    set_hidden(app, !hidden)
}

/// T-109：隐藏/显示全部壁纸窗口，并同步有效暂停状态。
///
/// 隐藏时若处于交互模式，先退出交互层再隐藏；状态先写入，
/// 这样退出过程中的页面同步已经读到 `hidden = true`，不会闪现播放。
/// 显示时用 `SW_SHOWNOACTIVATE`，不抢焦点、不改变 WorkerW 父子关系。
pub fn set_hidden(app: &AppHandle, hidden: bool) -> Result<(), String> {
    let interactive = {
        let state = app
            .try_state::<AppState>()
            .ok_or_else(|| "应用状态尚未初始化".to_string())?;
        let mut inner = state.0.lock().map_err(|_| "应用状态锁已损坏".to_string())?;

        if inner.hidden == hidden {
            return Ok(());
        }
        inner.hidden = hidden;
        inner.interactive
    };

    if hidden {
        if let Some(index) = interactive {
            // 先退出交互模式（重新挂回 WorkerW），再隐藏窗口。
            if let Err(error) = exit(app, index, true) {
                eprintln!("[小鸭壁纸] 隐藏前退出交互模式失败：{error}");
            }
        }
    }

    let hwnds: Vec<isize> = {
        let state = app
            .try_state::<AppState>()
            .ok_or_else(|| "应用状态尚未初始化".to_string())?;
        let inner = state.0.lock().map_err(|_| "应用状态锁已损坏".to_string())?;
        inner.windows.iter().map(|record| record.hwnd).collect()
    };

    for hwnd in &hwnds {
        set_window_visible(*hwnd as HWND, !hidden);
    }

    sync_pause(app);
    crate::refresh_tray(app);
    eprintln!(
        "[小鸭壁纸] 壁纸已{}（{} 块屏幕）",
        if hidden { "隐藏" } else { "显示" },
        hwnds.len()
    );
    Ok(())
}

/// T-142：锁屏状态转换的纯决策结果。
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
struct LockDecision {
    /// 暂停前需要退出的交互窗口。
    exit_index: Option<usize>,
    /// `interactive` 指向已不存在的窗口时，直接清空交互状态。
    clear_stale_interactive: bool,
    /// 是否需要向所有窗口同步暂停状态。
    sync_pause: bool,
}

/// T-142：根据锁屏信号与当前状态决定退出交互与暂停动作。
///
/// - `locked`：本次信号是否为锁屏；
/// - `interactive`：当前交互窗口下标；
/// - `changed`：`session_locked` 是否发生变化；
/// - `has_window`：该下标仍存在于窗口列表（可安全重挂载）。
///
/// 规则：
/// - 锁屏且存在有效交互窗口：先退出该窗口，再同步暂停；
/// - 重复锁屏（`changed = false`）但仍有交互窗口：同样退出，防止竞态残留；
/// - 锁屏但交互下标已失效：只清除状态并同步暂停；
/// - 解锁：不退出、不重新进入，仅在状态变化时同步暂停。
fn lock_decision(
    locked: bool,
    interactive: Option<usize>,
    changed: bool,
    has_window: bool,
) -> LockDecision {
    let exit_index = if locked && has_window {
        interactive
    } else {
        None
    };
    let clear_stale_interactive = locked && interactive.is_some() && !has_window;
    LockDecision {
        exit_index,
        clear_stale_interactive,
        sync_pause: changed || exit_index.is_some() || clear_stale_interactive,
    }
}

/// T-109/T-126/T-142：Windows 会话锁屏/解锁。
///
/// 锁屏只改变有效暂停，不改变托盘暂停意图；解锁后若托盘仍暂停
/// 或壁纸仍隐藏，则保持暂停。锁屏时若仍处于交互模式，先以
/// `restore_focus = false` 退出交互（不抢回焦点），再向页面下发硬暂停，
/// 保证锁屏期间是 wallpaper 而不是 60fps 的交互覆盖层；解锁不会
/// 自动回到交互模式。
pub fn set_session_locked(app: &AppHandle, locked: bool) {
    let (changed, decision) = {
        let Some(state) = app.try_state::<AppState>() else {
            return;
        };
        let Ok(mut inner) = state.0.lock() else {
            eprintln!("[小鸭壁纸] 应用状态锁已损坏，无法更新锁屏状态");
            return;
        };
        let changed = inner.session_locked != locked;
        if changed {
            inner.session_locked = locked;
        }
        let has_window = inner
            .interactive
            .and_then(|index| inner.windows.get(index))
            .is_some();
        // 先写入 session_locked 再退出交互：退出过程中的页面同步会
        // 读到 locked=true，直接落到 wallpaper + paused。
        (
            changed,
            lock_decision(locked, inner.interactive, changed, has_window),
        )
    };

    if !decision.sync_pause {
        // 重复锁屏/解锁且没有交互窗口：无需任何动作。
        return;
    }

    // T-142：交互下标已失效（窗口被移除等竞态）时直接清空状态，
    // 避免锁屏后残留一个无法退出的 interactive 记录。
    if decision.clear_stale_interactive {
        if let Some(state) = app.try_state::<AppState>() {
            if let Ok(mut inner) = state.0.lock() {
                inner.interactive = None;
                inner.interactive_since = None;
                inner.previous_foreground = None;
            }
        }
        eprintln!("[小鸭壁纸] 锁屏时交互窗口记录已失效，已清除交互状态");
    }

    // T-126：不持锁调用 exit。显式退出绕过 on_focus_lost 的
    // FOCUS_GUARD/foreground_owns 过滤，锁屏引起的失焦即使被过滤，
    // 也不会把交互覆盖层保留到解锁。
    if let Some(index) = decision.exit_index {
        eprintln!("[小鸭壁纸] 锁屏前退出交互模式（窗口下标 {index}）");
        if let Err(error) = exit(app, index, false) {
            eprintln!("[小鸭壁纸] 锁屏前退出交互模式失败：{error}");
        }
    }

    // T-136：退出后再次确认 interactive=None；若 enter 与锁屏竞态，
    // 在退出之后又提交了交互状态，这里再退出一次（仍不归还焦点）。
    if locked {
        if let Some(residual) = current_interactive(app) {
            eprintln!("[小鸭壁纸] 锁屏后仍检测到交互状态，再次退出（窗口下标 {residual}）");
            if let Err(error) = exit(app, residual, false) {
                eprintln!("[小鸭壁纸] 锁屏后再次退出交互模式失败：{error}");
            }
        }
    }

    if changed {
        eprintln!(
            "[小鸭壁纸] Windows 会话已{}，有效暂停 = {}",
            if locked { "锁屏" } else { "解锁" },
            if current_effective_paused(app) {
                "是"
            } else {
                "否"
            }
        );
    }
    sync_pause(app);
    crate::refresh_tray(app);
}

/// 当前交互窗口下标；状态缺失或锁损坏时按无交互处理。
fn current_interactive(app: &AppHandle) -> Option<usize> {
    app.try_state::<AppState>()
        .and_then(|state| state.0.lock().ok().and_then(|inner| inner.interactive))
}

/// 读取当前有效暂停状态；状态缺失时按“未暂停”处理。
fn current_effective_paused(app: &AppHandle) -> bool {
    let Some(state) = app.try_state::<AppState>() else {
        return false;
    };
    let Ok(inner) = state.0.lock() else {
        return false;
    };
    inner.effective_paused()
}

/// T-109：按“有效暂停”向所有窗口重新同步，供托盘/隐藏/锁屏变化调用。
///
/// T-124：页面暂停桥接在本模块完成；托盘只调用 [`sync_pause`] 等
/// 单向控制入口，不再由 tray 生成/执行页面脚本。
pub(crate) fn sync_pause(app: &AppHandle) {
    let paused = current_effective_paused(app);
    apply_paused(app, paused);
}

/// 向所有壁纸窗口同步页面暂停状态。
///
/// 同时更新 `window.__DUCK_DESKTOP__.paused`，保证仍在加载的页面
/// 在 installBridge 时能读到最新暂停值。
fn apply_paused(app: &AppHandle, paused: bool) {
    let labels: Vec<String> = {
        let Some(state) = app.try_state::<AppState>() else {
            return;
        };
        let Ok(inner) = state.0.lock() else {
            return;
        };
        inner
            .windows
            .iter()
            .map(|record| record.label.clone())
            .collect()
    };

    let flag = if paused { "true" } else { "false" };
    let script = format!(
        "(function(){{var p={flag};var s=window.__DUCK_DESKTOP__;\
         if(!s){{s=window.__DUCK_DESKTOP__={{mode:'wallpaper',paused:p}};}}\
         s.paused=p;\
         if(window.DuckHost&&typeof window.DuckHost.setPaused==='function'){{\
           window.DuckHost.setPaused(p);\
         }}}})();"
    );

    for label in labels {
        let Some(window) = app.get_webview_window(&label) else {
            continue;
        };
        if let Err(error) = window.eval(&script) {
            eprintln!("[小鸭壁纸] 无法同步暂停状态到 {label}：{error}");
        }
    }
}

/// 隐藏/显示单个原生窗口句柄；显示时验证 `WS_VISIBLE` 并兜底重设。
fn set_window_visible(hwnd: HWND, visible: bool) {
    if !wallpaper::is_window(hwnd) {
        return;
    }

    unsafe {
        if visible {
            ShowWindow(hwnd, SW_SHOWNOACTIVATE);
            if IsWindowVisible(hwnd) == 0 {
                // 部分环境下子窗口的 ShowWindow 会被忽略，用 SetWindowPos
                // 显式带上 SWP_SHOWWINDOW 作为兜底。
                SetWindowPos(
                    hwnd,
                    std::ptr::null_mut(),
                    0,
                    0,
                    0,
                    0,
                    SWP_NOMOVE | SWP_NOSIZE | SWP_NOZORDER | SWP_NOACTIVATE | SWP_SHOWWINDOW,
                );
            }
        } else {
            ShowWindow(hwnd, SW_HIDE);
        }
    }
}

/// 页面按 Esc 后调用的命令：找到当前交互窗口并退出。
///
/// 没有交互窗口时 [`exit_active`] 是 no-op，不会反向进入交互。
#[tauri::command]
pub fn exit_interactive(app: AppHandle) -> Result<(), String> {
    let handle = app.clone();
    app.run_on_main_thread(move || {
        if let Err(error) = exit_active(&handle) {
            eprintln!("[小鸭壁纸] 页面请求退出交互模式失败：{error}");
        }
    })
    .map_err(|error| error.to_string())
}

/// 根据当前状态把页面设置同步到窗口。
///
/// 只在页面记录的 mode 与目标不一致时调用 `DuckHost.apply`，
/// 因此延迟重试不会打断用户在交互模式中手动按空格产生的暂停。
fn eval_current_mode(app: &AppHandle, label: &str) {
    let (interactive, monitor_index, paused) = {
        let Some(state) = app.try_state::<AppState>() else {
            return;
        };
        let Ok(inner) = state.0.lock() else {
            return;
        };
        let Some(record) = inner.windows.iter().find(|record| record.label == label) else {
            return;
        };

        let interactive = inner
            .interactive
            .and_then(|index| inner.windows.get(index))
            .map(|active| active.label == label)
            .unwrap_or(false);

        (interactive, record.monitor.index, inner.effective_paused())
    };

    let mode = if interactive {
        "interactive"
    } else {
        "wallpaper"
    };
    let paused = if paused { "true" } else { "false" };

    let Some(window) = app.get_webview_window(label) else {
        return;
    };

    // 首次进入时页面可能仍在加载：先更新 __DUCK_DESKTOP__.mode，
    // 让 installBridge 在页面就绪时读到正确模式；已就绪则立即 apply。
    // 暂停值统一用 T-109 的有效暂停（托盘暂停/锁屏/隐藏），
    // 模式切换不会意外恢复播放。
    let script = format!(
        "(function(){{var want='{mode}';var s=window.__DUCK_DESKTOP__;\
         var already=!!s&&s.mode===want;\
         if(!s){{s=window.__DUCK_DESKTOP__={{mode:want,paused:{paused},monitorIndex:{monitor_index}}};}}\
         s.mode=want;s.paused={paused};\
         if(!already&&window.DuckHost&&typeof window.DuckHost.apply==='function'){{\
           window.DuckHost.apply({{mode:want,paused:{paused}}});\
         }}}})();",
        mode = mode,
        paused = paused,
        monitor_index = monitor_index
    );

    if let Err(error) = window.eval(script) {
        eprintln!("[小鸭壁纸] 无法同步页面模式 {mode} 到 {label}：{error}");
    }
}

/// 页面初始化脚本先于热键生效时，短延迟重试同步模式。
fn spawn_page_sync(app: AppHandle, label: String) {
    std::thread::spawn(move || {
        for delay in [250u64, 700, 1600] {
            std::thread::sleep(Duration::from_millis(delay));
            eval_current_mode(&app, &label);
        }
    });
}

#[cfg(test)]
mod tests {
    use super::{enter_interactive_denied, lock_decision, LockDecision};

    // T-142：锁屏时先退出有效交互窗口，再同步暂停。
    #[test]
    fn lock_decision_exits_interactive_before_pause_on_lock() {
        assert_eq!(
            lock_decision(true, Some(2), true, true),
            LockDecision {
                exit_index: Some(2),
                clear_stale_interactive: false,
                sync_pause: true,
            }
        );
    }

    // T-142：重复锁屏通知（changed=false）仍要退出残留的交互窗口。
    #[test]
    fn lock_decision_repeated_lock_still_exits_interactive() {
        assert_eq!(
            lock_decision(true, Some(1), false, true),
            LockDecision {
                exit_index: Some(1),
                clear_stale_interactive: false,
                sync_pause: true,
            }
        );
    }

    // T-142：交互下标已失效时清空状态并暂停，不调用 exit。
    #[test]
    fn lock_decision_clears_stale_interactive_without_window() {
        let decision = lock_decision(true, Some(0), true, false);
        assert_eq!(decision.exit_index, None);
        assert!(decision.clear_stale_interactive);
        assert!(decision.sync_pause);
    }

    // T-142：解锁不会退出或重新进入交互；状态未变化且无交互时不做任何事。
    #[test]
    fn lock_decision_unlock_never_exits_or_reenters() {
        assert_eq!(
            lock_decision(false, Some(0), true, true),
            LockDecision {
                exit_index: None,
                clear_stale_interactive: false,
                sync_pause: true,
            }
        );
        assert_eq!(
            lock_decision(false, None, false, false),
            LockDecision {
                exit_index: None,
                clear_stale_interactive: false,
                sync_pause: false,
            }
        );
    }

    // T-136：锁屏/隐藏/已有交互时拒绝进入，正常状态允许。
    #[test]
    fn enter_gate_rejects_locked_hidden_and_active_states() {
        assert_eq!(
            enter_interactive_denied(true, false, None),
            Some("Windows 会话已锁屏，不能进入交互模式")
        );
        assert_eq!(
            enter_interactive_denied(false, true, None),
            Some("壁纸已隐藏，请先在托盘中选择「显示壁纸」")
        );
        assert_eq!(
            enter_interactive_denied(false, false, Some(0)),
            Some("已经处于交互模式")
        );
        assert_eq!(enter_interactive_denied(false, false, None), None);
    }

    // T-136/T-142：enter 与锁屏竞态。进入前门禁通过，但在提交
    // interactive 前锁屏到达，同一门禁函数返回拒绝，因此不会提交。
    #[test]
    fn enter_race_rejects_commit_when_lock_arrives_between_checks() {
        assert_eq!(enter_interactive_denied(false, false, None), None);
        assert!(enter_interactive_denied(true, false, None).is_some());
    }
}
