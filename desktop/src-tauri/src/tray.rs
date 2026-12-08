//! 系统托盘（T-107 最小托盘，T-108 完整菜单）。
//!
//! 壁纸窗口设置了 `WS_EX_TOOLWINDOW`，不会出现在任务栏/Alt+Tab；
//! 托盘是用户进入交互模式、暂停壁纸、切换热键、开关自启和退出的
//! 主要入口。菜单在每次状态变化后整体重建（`TrayIcon::set_menu`），
//! 勾选/文案始终反映 [`AppState`] 中的真实状态。

use std::time::Duration;

use tauri::image::Image;
use tauri::menu::{CheckMenuItem, IsMenuItem, Menu, MenuItem, PredefinedMenuItem, Submenu};
use tauri::tray::TrayIconBuilder;
use tauri::{AppHandle, Manager};

use crate::host;
use crate::hotkey::{self, Preset};
use crate::AppState;

/// 托盘 id 保持稳定，供 `tray_by_id` 刷新菜单。
pub const TRAY_ID: &str = "duck-wallpaper-tray";

const MENU_ENTER_INTERACTIVE: &str = "enter-interactive";
const MENU_EXIT_INTERACTIVE: &str = "exit-interactive";
const MENU_TOGGLE_HIDDEN: &str = "toggle-hidden";
const MENU_TOGGLE_PAUSE: &str = "toggle-pause";
const MENU_AUTOSTART: &str = "autostart";
const MENU_ABOUT: &str = "about";
const MENU_EXIT: &str = "exit";
const MENU_HOTKEY_PREFIX: &str = "hotkey:";
const MENU_HOTKEY_STATUS: &str = "hotkey-status";

/// 构建/刷新菜单所需的状态快照。
struct MenuState {
    interactive: bool,
    /// T-109：壁纸窗口当前是否被隐藏。
    hidden: bool,
    /// T-109：Windows 会话是否已锁屏。
    locked: bool,
    /// 托盘「暂停壁纸」的用户意图（不含锁屏/隐藏）。
    paused: bool,
    /// 有效暂停 = 托盘暂停 || 锁屏 || 已隐藏。
    effective_paused: bool,
    hotkey: Preset,
    /// T-115：全局热键是否真的注册成功；false 时不勾选任何组合。
    hotkey_registered: bool,
    autostart: bool,
    degraded: bool,
}

impl Default for MenuState {
    fn default() -> Self {
        Self {
            interactive: false,
            hidden: false,
            locked: false,
            paused: false,
            effective_paused: false,
            hotkey: Preset::default(),
            hotkey_registered: false,
            autostart: true,
            degraded: false,
        }
    }
}

fn snapshot(app: &AppHandle) -> MenuState {
    let Some(state) = app.try_state::<AppState>() else {
        return MenuState::default();
    };
    let Ok(inner) = state.0.lock() else {
        return MenuState::default();
    };
    MenuState {
        interactive: inner.interactive.is_some(),
        hidden: inner.hidden,
        locked: inner.session_locked,
        paused: inner.tray_paused,
        effective_paused: inner.effective_paused(),
        hotkey: inner.hotkey,
        hotkey_registered: inner.hotkey_registered,
        autostart: inner.autostart,
        degraded: inner.degraded,
    }
}

/// T-117：交互菜单项使用独立的进入/退出命令，不再共用一个 toggle id。
fn interactive_menu_entry(interactive: bool) -> (&'static str, &'static str) {
    if interactive {
        (MENU_EXIT_INTERACTIVE, "退出交互模式")
    } else {
        (MENU_ENTER_INTERACTIVE, "进入交互模式")
    }
}

/// T-115：热键子菜单标题直接暴露“未注册”状态。
fn hotkey_menu_title(registered: bool) -> &'static str {
    if registered {
        "热键切换"
    } else {
        "热键切换（未注册）"
    }
}

fn tooltip_for(state: &MenuState) -> &'static str {
    if state.degraded {
        "小鸭壁纸（降级模式）"
    } else if state.hidden {
        "小鸭壁纸（已隐藏）"
    } else if state.locked {
        "小鸭壁纸（已锁屏）"
    } else if state.effective_paused {
        "小鸭壁纸（已暂停）"
    } else {
        "小鸭壁纸"
    }
}

/// 构建完整托盘菜单。
fn build_menu(app: &AppHandle, state: &MenuState) -> tauri::Result<Menu<tauri::Wry>> {
    // T-117：进入与退出是不同 id/命令；交互中打开托盘导致失焦退出后，
    // 即使点到旧菜单项也不会把 toggle 解释成“重新进入”。
    let (interactive_id, interactive_label) = interactive_menu_entry(state.interactive);
    let interactive_item = MenuItem::with_id(
        app,
        interactive_id,
        interactive_label,
        // 隐藏时不提供交互入口：窗口不可见，无法正常聚焦/操作。
        !state.hidden,
        None::<&str>,
    )?;

    let hidden_item = MenuItem::with_id(
        app,
        MENU_TOGGLE_HIDDEN,
        if state.hidden {
            "显示壁纸"
        } else {
            "隐藏壁纸"
        },
        true,
        None::<&str>,
    )?;

    let pause_item = MenuItem::with_id(
        app,
        MENU_TOGGLE_PAUSE,
        if state.paused {
            "继续壁纸"
        } else {
            "暂停壁纸"
        },
        // 隐藏期间有效暂停恒为真，托盘暂停开关无可观察效果；
        // 保留禁用态，避免文案与实际状态混淆。
        !state.hidden,
        None::<&str>,
    )?;

    // T-115：未注册时不勾选任何组合，并在子菜单顶部显示禁用提示。
    let mut hotkey_items: Vec<Box<dyn IsMenuItem<tauri::Wry>>> =
        Vec::with_capacity(Preset::all().len() + 1);
    if !state.hotkey_registered {
        hotkey_items.push(Box::new(MenuItem::with_id(
            app,
            MENU_HOTKEY_STATUS,
            "当前没有可用的全局热键",
            false,
            None::<&str>,
        )?));
    }
    for preset in Preset::all() {
        hotkey_items.push(Box::new(CheckMenuItem::with_id(
            app,
            format!("{MENU_HOTKEY_PREFIX}{}", preset.id()),
            preset.label(),
            true,
            state.hotkey_registered && *preset == state.hotkey,
            None::<&str>,
        )?));
    }
    let hotkey_refs: Vec<&dyn IsMenuItem<tauri::Wry>> =
        hotkey_items.iter().map(|item| item.as_ref()).collect();
    let hotkey_menu = Submenu::with_items(
        app,
        hotkey_menu_title(state.hotkey_registered),
        true,
        &hotkey_refs,
    )?;

    let autostart_item = CheckMenuItem::with_id(
        app,
        MENU_AUTOSTART,
        "开机自启",
        true,
        state.autostart,
        None::<&str>,
    )?;
    let about_item = MenuItem::with_id(app, MENU_ABOUT, "关于", true, None::<&str>)?;
    let separator = PredefinedMenuItem::separator(app)?;
    let exit_item = MenuItem::with_id(app, MENU_EXIT, "退出", true, None::<&str>)?;

    let items: Vec<&dyn IsMenuItem<tauri::Wry>> = vec![
        &interactive_item,
        &hidden_item,
        &pause_item,
        &hotkey_menu,
        &autostart_item,
        &about_item,
        &separator,
        &exit_item,
    ];
    Menu::with_items(app, &items)
}

/// 创建托盘图标和完整菜单。
///
/// `fallback` 为 true 时 tooltip 会标出降级模式，方便用户知道
/// WorkerW 不可用。
pub fn create_tray(app: &AppHandle, fallback: bool) -> tauri::Result<()> {
    let state = snapshot(app);
    let menu = match build_menu(app, &state) {
        Ok(menu) => menu,
        Err(error) => {
            // 菜单构建失败也要保留退出入口，避免用户无法关闭壁纸。
            eprintln!("[小鸭壁纸] 构建托盘菜单失败：{error}，改用最小菜单");
            let exit_item = MenuItem::with_id(app, MENU_EXIT, "退出", true, None::<&str>)?;
            Menu::with_items(app, &[&exit_item])?
        }
    };

    let tooltip = if fallback {
        "小鸭壁纸（降级模式）"
    } else {
        tooltip_for(&state)
    };

    let mut builder = TrayIconBuilder::with_id(TRAY_ID)
        .menu(&menu)
        .tooltip(tooltip)
        .show_menu_on_left_click(true)
        .on_menu_event(|app, event| dispatch(app, event.id.as_ref()));

    // tauri-build 会把 icons/icon.ico 嵌入应用资源，正常情况下
    // default_window_icon 一定存在；再保留直接解码 ico 的兜底。
    if let Some(icon) = app.default_window_icon().cloned() {
        builder = builder.icon(icon);
    } else if let Ok(icon) = Image::from_bytes(include_bytes!("../icons/icon.ico")) {
        builder = builder.icon(icon);
    } else {
        eprintln!("[小鸭壁纸] 无法加载托盘图标，仍创建无图标托盘");
    }

    // TrayIcon 注册后由 Tauri 资源表持有，返回值可以安全丢弃。
    builder.build(app)?;
    Ok(())
}

/// 状态变化后刷新现有托盘对象；托盘不存在时补建一次。
///
/// T-135：Explorer 重启时**不销毁也不重建** TrayIcon。tray-icon 的
/// 隐藏窗口会接收 `TaskbarCreated` 并自动重新 `NIM_ADD`；这里只对
/// 现有对象 `set_visible(true)`（失败仅记录）并刷新菜单/tooltip。
/// 旧实现 remove→set_visible(false)→drop→3s/6s 重建会破坏
/// TaskbarCreated 自动恢复，并反复打印 `Error removing system tray icon`。
pub fn refresh(app: &AppHandle) {
    let state = snapshot(app);
    let Some(tray) = app.tray_by_id(TRAY_ID) else {
        // 托盘对象确实不存在（例如启动时创建失败）时补建一次；
        // 绝不删除/替换已有对象。
        match create_tray(app, state.degraded) {
            Ok(()) => eprintln!("[小鸭壁纸] 托盘对象缺失，已补建一次"),
            Err(error) => eprintln!("[小鸭壁纸] 托盘对象缺失且补建失败：{error}"),
        }
        return;
    };

    // T-135：先确保现有图标可见。Explorer 重启后若任务栏已就绪，
    // 这里会重新 NIM_ADD；失败只记录，tray-icon 仍会在下一次
    // TaskbarCreated 时自动恢复。
    if let Err(error) = tray.set_visible(true) {
        eprintln!("[小鸭壁纸] 托盘图标恢复可见失败（保留现有托盘对象）：{error}");
    }

    match build_menu(app, &state) {
        Ok(menu) => {
            if let Err(error) = tray.set_menu(Some(menu)) {
                eprintln!("[小鸭壁纸] 刷新托盘菜单失败：{error}");
            }
        }
        Err(error) => eprintln!("[小鸭壁纸] 构建托盘菜单失败：{error}"),
    }

    if let Err(error) = tray.set_tooltip(Some(tooltip_for(&state))) {
        eprintln!("[小鸭壁纸] 刷新托盘提示失败：{error}");
    }
}

fn dispatch(app: &AppHandle, id: &str) {
    match id {
        MENU_ENTER_INTERACTIVE => {
            if let Err(error) = host::enter_at_cursor(app) {
                eprintln!("[小鸭壁纸] 托盘进入交互模式失败：{error}");
            }
        }
        MENU_EXIT_INTERACTIVE => {
            // T-117：无交互时 no-op，绝不按 toggle 重新进入。
            if let Err(error) = host::exit_active(app) {
                eprintln!("[小鸭壁纸] 托盘退出交互模式失败：{error}");
            }
        }
        MENU_TOGGLE_HIDDEN => {
            if let Err(error) = host::toggle_hidden(app) {
                eprintln!("[小鸭壁纸] 托盘切换隐藏状态失败：{error}");
            }
        }
        MENU_TOGGLE_PAUSE => toggle_pause(app),
        MENU_AUTOSTART => toggle_autostart(app),
        MENU_ABOUT => show_about(app),
        MENU_EXIT => crate::shutdown(app),
        other if other.starts_with(MENU_HOTKEY_PREFIX) => {
            let preset = Preset::from_id(&other[MENU_HOTKEY_PREFIX.len()..]);
            if let Err(error) = hotkey::select(app, preset) {
                eprintln!("[小鸭壁纸] 托盘切换热键失败：{error}");
            }
        }
        _ => {}
    }
}

/// 暂停/继续所有壁纸窗口的动画，并刷新托盘文案。
///
/// T-109：托盘只翻转自身暂停意图，实际下发给页面的值由
/// [`crate::Inner::effective_paused`]（托盘 || 锁屏 || 隐藏）决定。
/// T-124：页面暂停脚本在 [`host::sync_pause`] 内执行，托盘不再持有
/// 页面桥接代码。
fn toggle_pause(app: &AppHandle) {
    let (paused, effective) = {
        let Some(state) = app.try_state::<AppState>() else {
            return;
        };
        let Ok(mut inner) = state.0.lock() else {
            eprintln!("[小鸭壁纸] 应用状态锁已损坏，无法切换暂停");
            return;
        };
        inner.tray_paused = !inner.tray_paused;
        (inner.tray_paused, inner.effective_paused())
    };

    host::sync_pause(app);
    eprintln!(
        "[小鸭壁纸] 托盘暂停{}（有效暂停：{}）",
        if paused { "开启" } else { "关闭" },
        if effective { "是" } else { "否" }
    );
    refresh(app);
}

/// 托盘勾选开关开机自启：成功后才更新状态与配置。
fn toggle_autostart(app: &AppHandle) {
    let current = {
        let Some(state) = app.try_state::<AppState>() else {
            return;
        };
        let Ok(inner) = state.0.lock() else {
            eprintln!("[小鸭壁纸] 应用状态锁已损坏，无法切换开机自启");
            return;
        };
        inner.autostart
    };

    let desired = !current;
    let result = if desired {
        crate::autostart_enable()
    } else {
        crate::autostart_disable()
    };

    if let Err(error) = result {
        eprintln!("[小鸭壁纸] 切换开机自启失败：{error}");
        show_message(
            "开机自启",
            &format!(
                "{}开机自启失败：{error}\n\n程序仍可正常使用，请稍后重试。",
                if desired { "启用" } else { "禁用" }
            ),
        );
        refresh(app);
        return;
    }

    // 以系统实际状态为准（例如任务管理器禁用等情况）。
    let enabled = match crate::autostart_is_enabled() {
        Ok(enabled) => enabled,
        Err(error) => {
            eprintln!("[小鸭壁纸] 无法读取开机自启状态：{error}");
            desired
        }
    };

    // T-119：读取最新 Inner、改字段与保存都在 AppState 锁内完成，
    // 避免与首次运行/热键切换的保存互相覆盖。
    let save_result = {
        let Some(state) = app.try_state::<AppState>() else {
            return;
        };
        let Ok(mut inner) = state.0.lock() else {
            eprintln!("[小鸭壁纸] 应用状态锁已损坏，无法保存开机自启");
            return;
        };
        inner.autostart = enabled;
        inner.config.autostart = enabled;
        inner.config.save(&inner.config_path)
    };
    if let Err(error) = save_result {
        eprintln!("[小鸭壁纸] 保存配置失败：{error}");
        show_message(
            "配置保存失败",
            &format!("开机自启已切换，但写入配置文件失败：{error}\n\n重启后可能恢复原设置。"),
        );
    }

    eprintln!(
        "[小鸭壁纸] 开机自启已{}",
        if enabled { "开启" } else { "关闭" }
    );
    refresh(app);
}

fn show_about(app: &AppHandle) {
    let (hotkey, registered) = current_hotkey(app);
    let hotkey_line = if registered {
        format!("热键：{} 进入/退出交互模式", hotkey.label())
    } else {
        format!(
            "热键：未注册（{} 注册失败），请使用托盘菜单进入/退出交互模式",
            hotkey.label()
        )
    };
    show_message(
        "关于小鸭壁纸",
        &format!(
            "小鸭壁纸 {}\n\n\
             场景：小鸭子的黄昏骑行\n\
             渲染：Three.js（MIT 许可证）\n\n\
             {hotkey_line}\n\
             托盘菜单：暂停/继续、隐藏/显示壁纸、热键切换、开机自启、关于、退出。",
            env!("CARGO_PKG_VERSION")
        ),
    );
}

/// T-110/T-111/T-115：启动提示统一入口。
///
/// - 首次运行 + 降级 + 热键回退/失败：合并成一个中文对话框，只弹一次；
/// - 仅首次运行：显示欢迎提示；
/// - 仅降级或热键异常（非首次运行）：显示对应说明。
///
/// 提示在后台线程阻塞等待用户关闭，关闭后把 `first_run = false`
/// 写回配置，不阻塞 Tauri 启动与托盘事件。热键异常与首次运行/降级
/// 合并到同一次提示，避免连续弹框导致用户看不到其中一条。
pub fn notify_startup(app: &AppHandle, degraded: bool, registration: hotkey::StartupRegistration) {
    let first_run = match app.try_state::<AppState>() {
        Some(state) => match state.0.lock() {
            Ok(inner) => inner.config.first_run,
            Err(_) => {
                eprintln!("[小鸭壁纸] 应用状态锁已损坏，跳过启动提示");
                false
            }
        },
        None => false,
    };
    let hotkey_notice = registration.notice();
    eprintln!(
        "[小鸭壁纸] 启动提示检查：first_run={first_run} degraded={degraded} hotkey_notice={}",
        hotkey_notice.is_some()
    );
    if !first_run && !degraded && hotkey_notice.is_none() {
        return;
    }

    let handle = app.clone();
    std::thread::spawn(move || {
        let (hotkey, hotkey_registered) = current_hotkey(&handle);

        if first_run {
            let mut text = if hotkey_registered {
                format!(
                    "小鸭壁纸已在桌面运行。\n\n\
                     按 {} 进入交互模式；交互中按 Esc 或再次按热键返回桌面。\n\
                     托盘菜单可暂停/继续、隐藏/显示壁纸，也可以退出程序。\n\n\
                     此提示只在首次运行时显示。",
                    hotkey.label()
                )
            } else {
                "小鸭壁纸已在桌面运行。\n\n\
                 当前没有可用的全局热键，请从托盘菜单进入/退出交互模式。\n\
                 托盘菜单可暂停/继续、隐藏/显示壁纸，也可以退出程序。\n\n\
                 此提示只在首次运行时显示。"
                    .to_string()
            };
            if degraded {
                text.push_str(
                    "\n\n注意：未找到或无法挂载 Windows 壁纸层（WorkerW），\
                     已降级为普通桌面层窗口。\n壁纸可能无法位于桌面图标之后，\
                     或无法覆盖全部显示器；托盘、热键等其余功能不受影响。",
                );
            }
            if let Some(notice) = &hotkey_notice {
                text.push_str("\n\n");
                text.push_str(notice);
            }
            eprintln!("[小鸭壁纸] 准备显示首次运行提示（{} 字符）", text.len());
            message_box("欢迎使用小鸭壁纸", &text);
            eprintln!("[小鸭壁纸] 首次运行提示已关闭");
            finish_first_run(&handle);
            return;
        }

        let mut sections: Vec<String> = Vec::new();
        if degraded {
            sections.push(
                "未找到或无法挂载 Windows 壁纸层（WorkerW），\
                 已降级为普通桌面层窗口。\n\n\
                 壁纸可能无法位于桌面图标之后，或无法覆盖全部显示器；\
                 托盘、热键等其余功能仍可正常使用。"
                    .to_string(),
            );
        }
        if let Some(notice) = hotkey_notice {
            sections.push(notice);
        }
        if !sections.is_empty() {
            eprintln!("[小鸭壁纸] 准备显示启动提示（{} 段）", sections.len());
            message_box("小鸭壁纸", &sections.join("\n\n"));
            eprintln!("[小鸭壁纸] 启动提示已关闭");
        }
    });
}

/// 当前热键预设与真实注册态；状态缺失时按默认预设、未注册处理。
fn current_hotkey(app: &AppHandle) -> (Preset, bool) {
    app.try_state::<AppState>()
        .and_then(|state| {
            state
                .0
                .lock()
                .ok()
                .map(|inner| (inner.hotkey, inner.hotkey_registered))
        })
        .unwrap_or((Preset::default(), false))
}

/// 首次运行提示关闭后保存 `first_run = false`。
///
/// 只有原子保存成功才把内存状态标记为已完成；保存失败记录中文
/// 日志并保留 `first_run = true`，下次启动会再次提示。
/// T-119：读取最新 Inner、改字段与保存都在 AppState 锁内完成，
/// 避免与托盘/热键的并发保存互相覆盖。
fn finish_first_run(app: &AppHandle) {
    let Some(state) = app.try_state::<AppState>() else {
        return;
    };
    let Ok(mut inner) = state.0.lock() else {
        eprintln!("[小鸭壁纸] 应用状态锁已损坏，无法保存首次运行状态");
        return;
    };
    if !inner.config.first_run {
        return;
    }

    let mut config = inner.config.clone();
    config.first_run = false;
    match config.save(&inner.config_path) {
        Ok(()) => {
            inner.config.first_run = false;
            eprintln!("[小鸭壁纸] 首次运行提示已关闭，first_run=false 已保存");
        }
        Err(error) => {
            eprintln!("[小鸭壁纸] 保存首次运行状态失败：{error}；下次启动将再次显示提示");
        }
    }
}

/// 中文 MessageBox，阻塞调用线程直到用户关闭对话框。
fn message_box(title: &str, text: &str) {
    use windows_sys::Win32::UI::WindowsAndMessaging::{
        MessageBoxW, MB_ICONINFORMATION, MB_OK, MB_SETFOREGROUND, MB_TOPMOST,
    };

    let text: Vec<u16> = text.encode_utf16().chain(std::iter::once(0)).collect();
    let title: Vec<u16> = title.encode_utf16().chain(std::iter::once(0)).collect();

    unsafe {
        let result = MessageBoxW(
            std::ptr::null_mut(),
            text.as_ptr(),
            title.as_ptr(),
            MB_OK | MB_ICONINFORMATION | MB_SETFOREGROUND | MB_TOPMOST,
        );
        eprintln!(
            "[小鸭壁纸] MessageBoxW 返回 {result}，last_error={}",
            std::io::Error::last_os_error()
        );
    }
}

/// 中文 MessageBox；在后台线程弹出，避免阻塞 Tauri 主线程。
pub fn show_message(title: &str, text: &str) {
    let title = title.to_string();
    let text = text.to_string();
    std::thread::spawn(move || message_box(&title, &text));
}

/// 第二个实例被单实例插件拦下时给已有实例一个不抢焦点的提示：
/// 短暂修改托盘 tooltip，随后恢复真实状态。
pub fn notify_second_instance(app: &AppHandle) {
    eprintln!("[小鸭壁纸] 检测到第二个实例；已有实例继续运行，未创建新壁纸/热键");
    let Some(tray) = app.tray_by_id(TRAY_ID) else {
        return;
    };
    if let Err(error) = tray.set_tooltip(Some("小鸭壁纸（已在运行）")) {
        eprintln!("[小鸭壁纸] 更新托盘提示失败：{error}");
    }

    let handle = app.clone();
    std::thread::spawn(move || {
        std::thread::sleep(Duration::from_millis(2500));
        refresh(&handle);
    });
}

#[cfg(test)]
mod tests {
    use super::*;

    // T-117：进入/退出必须使用不同 id 与文案，避免 toggle 语义。
    #[test]
    fn tray_interactive_menu_uses_distinct_enter_and_exit_commands() {
        let (enter_id, enter_label) = interactive_menu_entry(false);
        let (exit_id, exit_label) = interactive_menu_entry(true);

        assert_eq!(enter_id, MENU_ENTER_INTERACTIVE);
        assert_eq!(exit_id, MENU_EXIT_INTERACTIVE);
        assert_ne!(enter_id, exit_id, "进入/退出不能共用同一菜单 id");
        assert_ne!(enter_label, exit_label);
        assert_eq!(enter_label, "进入交互模式");
        assert_eq!(exit_label, "退出交互模式");
    }

    // T-115：托盘菜单标题直接暴露“未注册”，勾选逻辑以注册态为准。
    #[test]
    fn tray_hotkey_title_marks_unregistered_state() {
        assert_eq!(hotkey_menu_title(true), "热键切换");
        assert_eq!(hotkey_menu_title(false), "热键切换（未注册）");
        assert_ne!(hotkey_menu_title(true), hotkey_menu_title(false));
    }
}
