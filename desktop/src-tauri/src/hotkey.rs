//! 热键预设模块（T-105 / T-108）。
//!
//! T-105 部分为纯逻辑：预设 id、展示文案、Tauri global-shortcut 加速器字符串。
//! T-108 增加运行时注册/切换：启动时按配置注册并在失败时回退默认，
//! 托盘菜单切换时先注册新组合、成功后再注销旧组合，失败时旧热键保持有效。

use std::str::FromStr;

use tauri::{AppHandle, Manager};
use tauri_plugin_global_shortcut::{GlobalShortcutExt, Shortcut};

use crate::tray;
use crate::AppState;

/// 可选的热键预设，固定顺序即循环顺序。
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Preset {
    CtrlAltD,
    CtrlAltS,
    CtrlShiftD,
    AltShiftD,
}

impl Preset {
    /// 全部预设，顺序用于循环、校验与托盘子菜单。
    const ALL: [Preset; 4] = [
        Self::CtrlAltD,
        Self::CtrlAltS,
        Self::CtrlShiftD,
        Self::AltShiftD,
    ];

    /// 全部预设（固定顺序）。
    pub fn all() -> &'static [Preset] {
        &Self::ALL
    }

    /// 稳定 id；未知 id 交由调用方决定回退。
    pub fn id(&self) -> &'static str {
        match self {
            Self::CtrlAltD => "ctrl-alt-d",
            Self::CtrlAltS => "ctrl-alt-s",
            Self::CtrlShiftD => "ctrl-shift-d",
            Self::AltShiftD => "alt-shift-d",
        }
    }

    /// 由 id 查找预设；非法 id 回退默认。
    pub fn from_id(id: &str) -> Preset {
        Self::ALL
            .iter()
            .copied()
            .find(|preset| preset.id() == id)
            .unwrap_or_default()
    }

    /// 按固定顺序返回下一个预设，最后一个回到第一个。
    pub fn cycle(&self) -> Preset {
        let index = Self::ALL
            .iter()
            .position(|preset| preset == self)
            .unwrap_or(0);
        Self::ALL[(index + 1) % Self::ALL.len()]
    }

    /// 合法 id 原样返回，非法 id 回退默认 id。
    pub fn validate(id: &str) -> &'static str {
        Self::from_id(id).id()
    }

    /// 面向用户展示的按键文案。
    pub fn label(&self) -> &'static str {
        match self {
            Self::CtrlAltD => "Ctrl+Alt+D",
            Self::CtrlAltS => "Ctrl+Alt+S",
            Self::CtrlShiftD => "Ctrl+Shift+D",
            Self::AltShiftD => "Alt+Shift+D",
        }
    }

    /// `global-hotkey` 解析器可接受的加速器字符串（修饰键不区分大小写，按键用 `Key` 前缀）。
    pub fn accelerator(&self) -> &'static str {
        match self {
            Self::CtrlAltD => "Ctrl+Alt+KeyD",
            Self::CtrlAltS => "Ctrl+Alt+KeyS",
            Self::CtrlShiftD => "Ctrl+Shift+KeyD",
            Self::AltShiftD => "Alt+Shift+KeyD",
        }
    }
}

impl Default for Preset {
    fn default() -> Self {
        Self::CtrlAltD
    }
}

/// 把预设解析成 `global-hotkey` 的 `Shortcut`。
fn shortcut_for(preset: Preset) -> Result<Shortcut, String> {
    Shortcut::from_str(preset.accelerator()).map_err(|error| {
        format!(
            "热键 {} 的加速器 {} 无法解析：{error}",
            preset.label(),
            preset.accelerator()
        )
    })
}

/// 启动时热键注册结果。
///
/// T-115：区分“配置请求的预设”与“实际注册成功的预设”。`registered`
/// 为 `None` 表示启动时没有任何全局热键可用（托盘仍可用）。
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct StartupRegistration {
    /// 配置中请求的预设。
    pub requested: Preset,
    /// 实际注册成功的预设；`None` 表示没有注册成功。
    pub registered: Option<Preset>,
}

impl StartupRegistration {
    /// 托盘/关于中展示的实际预设：未注册时回退到请求的预设文案。
    pub fn actual(&self) -> Preset {
        self.registered.unwrap_or(self.requested)
    }

    /// 是否真的有一个全局热键注册成功。
    pub fn is_registered(&self) -> bool {
        self.registered.is_some()
    }

    /// 启动后需要向用户显示的提示；一切正常时返回 `None`。
    ///
    /// 纯逻辑（不依赖 Tauri），便于在 cargo test 中覆盖回退/全失败规则。
    pub fn notice(&self) -> Option<String> {
        match self.registered {
            Some(actual) if actual == self.requested => None,
            Some(actual) => Some(format!(
                "全局热键 {} 已被其他程序占用，已回退到默认的 {}。\n\n\
                 可在托盘菜单「热键切换」中改用其他组合。",
                self.requested.label(),
                actual.label()
            )),
            None if self.requested == Preset::default() => Some(format!(
                "全局热键 {} 注册失败，可能已被其他程序占用。\n\n\
                 当前没有可用的全局热键；仍可从托盘菜单进入/退出交互模式，\
                 也可在托盘「热键切换」中重试。",
                self.requested.label()
            )),
            None => Some(format!(
                "全局热键 {} 和默认的 {} 都注册失败，当前没有可用的全局热键。\n\n\
                 仍可从托盘菜单进入/退出交互模式，也可在托盘「热键切换」中重试。",
                self.requested.label(),
                Preset::default().label()
            )),
        }
    }
}

/// 启动时按配置注册热键，失败回退默认组合。
///
/// 返回请求的预设与实际注册结果。首选失败时回退默认；默认也失败时
/// `registered = None`，用户之后可在托盘菜单里重试。注册失败只记录
/// 日志，托盘「退出」始终可用。
pub fn register_startup(app: &AppHandle, preferred: Preset) -> StartupRegistration {
    match try_register(app, preferred) {
        Ok(()) => {
            eprintln!("[小鸭壁纸] 全局热键 {} 已注册", preferred.label());
            return StartupRegistration {
                requested: preferred,
                registered: Some(preferred),
            };
        }
        Err(error) => eprintln!(
            "[小鸭壁纸] 全局热键 {} 注册失败：{error}",
            preferred.label()
        ),
    }

    if preferred != Preset::default() {
        match try_register(app, Preset::default()) {
            Ok(()) => {
                eprintln!("[小鸭壁纸] 已回退到默认热键 {}", Preset::default().label());
                return StartupRegistration {
                    requested: preferred,
                    registered: Some(Preset::default()),
                };
            }
            Err(error) => eprintln!(
                "[小鸭壁纸] 默认热键 {} 也注册失败：{error}；当前无全局热键，托盘仍可用",
                Preset::default().label()
            ),
        }
    } else {
        eprintln!(
            "[小鸭壁纸] 默认热键 {} 注册失败；当前无全局热键，托盘仍可用",
            preferred.label()
        );
    }

    StartupRegistration {
        requested: preferred,
        registered: None,
    }
}

/// 尝试注册一个预设；返回可读的中文错误。
fn try_register(app: &AppHandle, preset: Preset) -> Result<(), String> {
    let shortcut = shortcut_for(preset)?;
    app.global_shortcut()
        .register(shortcut)
        .map_err(|error| error.to_string())
}

/// 切换到指定热键预设（托盘菜单调用）。
///
/// 顺序为「先注册新热键，成功后再注销旧热键」：
/// 新组合被其他程序占用时旧热键从未注销，天然完成回滚。
pub fn select(app: &AppHandle, preset: Preset) -> Result<(), String> {
    let current = {
        let state = app
            .try_state::<AppState>()
            .ok_or_else(|| "应用状态尚未初始化".to_string())?;
        let inner = state.0.lock().map_err(|_| "应用状态锁已损坏".to_string())?;
        inner.hotkey
    };

    let new_shortcut = shortcut_for(preset)?;
    let old_shortcut = shortcut_for(current).ok();
    let old_registered = old_shortcut
        .map(|shortcut| app.global_shortcut().is_registered(shortcut))
        .unwrap_or(false);

    // 已是当前热键且确实注册成功：只刷新托盘，避免重复注册。
    if preset == current && old_registered {
        if let Some(state) = app.try_state::<AppState>() {
            if let Ok(mut inner) = state.0.lock() {
                inner.hotkey = preset;
                inner.hotkey_registered = true;
            }
        }
        tray::refresh(app);
        return Ok(());
    }

    if let Err(error) = app.global_shortcut().register(new_shortcut) {
        let fallback = if old_registered {
            format!("已继续使用原热键 {}。", current.label())
        } else {
            "当前没有可用的全局热键，请稍后在托盘菜单中重试。".to_string()
        };
        let message = format!(
            "全局热键 {} 注册失败，可能已被其他程序占用。\n\n{fallback}",
            preset.label()
        );
        eprintln!("[小鸭壁纸] 热键切换失败：{error}；{fallback}");

        // T-115：失败时保留旧键，注册态以旧键当前是否仍有效为准。
        if let Some(state) = app.try_state::<AppState>() {
            if let Ok(mut inner) = state.0.lock() {
                inner.hotkey_registered = old_registered;
            }
        }

        tray::show_message("热键切换失败", &message);
        tray::refresh(app);
        return Err(message);
    }

    // 新热键已经生效，再注销旧组合；注销失败只记录，不影响新热键。
    if preset != current && old_registered {
        if let Some(old_shortcut) = old_shortcut {
            if let Err(error) = app.global_shortcut().unregister(old_shortcut) {
                eprintln!("[小鸭壁纸] 注销旧热键 {} 失败：{error}", current.label());
            }
        }
    }

    // T-119：在 AppState 锁内读取最新 Inner、更新字段并保存，避免与
    // 首次运行/托盘自启的后台保存并发覆盖。
    let save_result = {
        let state = app
            .try_state::<AppState>()
            .ok_or_else(|| "应用状态尚未初始化".to_string())?;
        let mut inner = state.0.lock().map_err(|_| "应用状态锁已损坏".to_string())?;
        inner.hotkey = preset;
        inner.hotkey_registered = true;
        inner.config.hotkey_preset = preset.id().to_string();
        inner.config.save(&inner.config_path)
    };
    if let Err(error) = save_result {
        eprintln!("[小鸭壁纸] 保存配置失败：{error}");
        tray::show_message(
            "配置保存失败",
            &format!(
                "热键已切换为 {}，但写入配置文件失败：{error}\n\n重启后可能恢复原热键。",
                preset.label()
            ),
        );
    }

    eprintln!("[小鸭壁纸] 全局热键已切换为 {}", preset.label());
    tray::refresh(app);
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn hotkey_preset_id_roundtrip_preserves_each_id() {
        let ids = ["ctrl-alt-d", "ctrl-alt-s", "ctrl-shift-d", "alt-shift-d"];
        assert!(ids.iter().all(|id| Preset::from_id(id).id() == *id));
    }

    #[test]
    fn hotkey_unknown_id_falls_back_to_default_preset() {
        assert_eq!(Preset::from_id("hyper-x").id(), "ctrl-alt-d");
    }

    #[test]
    fn hotkey_default_preset_is_ctrl_alt_d() {
        assert_eq!(Preset::default().id(), "ctrl-alt-d");
    }

    #[test]
    fn hotkey_cycle_visits_four_presets_and_wraps() {
        let mut preset = Preset::default();
        let visited: Vec<&str> = (0..5)
            .map(|_| {
                let id = preset.id();
                preset = preset.cycle();
                id
            })
            .collect();
        assert_eq!(
            visited,
            vec![
                "ctrl-alt-d",
                "ctrl-alt-s",
                "ctrl-shift-d",
                "alt-shift-d",
                "ctrl-alt-d"
            ]
        );
    }

    #[test]
    fn hotkey_all_exposes_four_presets_in_menu_order() {
        let ids: Vec<&str> = Preset::all().iter().map(|preset| preset.id()).collect();
        assert_eq!(
            ids,
            vec!["ctrl-alt-d", "ctrl-alt-s", "ctrl-shift-d", "alt-shift-d"]
        );
    }

    #[test]
    fn hotkey_validate_keeps_legal_id() {
        assert_eq!(Preset::validate("ctrl-shift-d"), "ctrl-shift-d");
    }

    #[test]
    fn hotkey_validate_illegal_id_falls_back() {
        assert_eq!(Preset::validate("nope+nope"), "ctrl-alt-d");
    }

    #[test]
    fn hotkey_labels_are_non_empty_and_unique() {
        let labels: Vec<&str> = ["ctrl-alt-d", "ctrl-alt-s", "ctrl-shift-d", "alt-shift-d"]
            .iter()
            .map(|id| Preset::from_id(id).label())
            .collect();
        let mut sorted = labels.clone();
        sorted.sort_unstable();
        sorted.dedup();
        assert!(labels.iter().all(|label| !label.is_empty()) && sorted.len() == labels.len());
    }

    #[test]
    fn hotkey_accelerators_are_non_empty_unique_and_key_prefixed() {
        let accelerators: Vec<&str> = ["ctrl-alt-d", "ctrl-alt-s", "ctrl-shift-d", "alt-shift-d"]
            .iter()
            .map(|id| Preset::from_id(id).accelerator())
            .collect();
        let mut sorted = accelerators.clone();
        sorted.sort_unstable();
        sorted.dedup();
        assert!(
            accelerators
                .iter()
                .all(|accelerator| !accelerator.is_empty() && accelerator.contains("+Key"))
                && sorted.len() == accelerators.len()
        );
    }

    // T-115：启动注册态与用户提示规则（纯逻辑）。

    #[test]
    fn startup_registration_success_has_no_notice() {
        let registration = StartupRegistration {
            requested: Preset::CtrlAltS,
            registered: Some(Preset::CtrlAltS),
        };
        assert!(registration.is_registered());
        assert_eq!(registration.actual(), Preset::CtrlAltS);
        assert_eq!(registration.notice(), None);
    }

    #[test]
    fn startup_registration_fallback_notice_names_requested_and_default() {
        let registration = StartupRegistration {
            requested: Preset::CtrlAltS,
            registered: Some(Preset::default()),
        };
        assert!(registration.is_registered());
        assert_eq!(registration.actual(), Preset::default());
        let notice = registration.notice().expect("回退时应提示用户");
        assert!(notice.contains("Ctrl+Alt+S"), "提示：{notice}");
        assert!(notice.contains("Ctrl+Alt+D"), "提示：{notice}");
        assert!(notice.contains("回退"), "提示：{notice}");
    }

    #[test]
    fn startup_registration_all_failed_keeps_requested_and_says_tray_available() {
        let registration = StartupRegistration {
            requested: Preset::CtrlShiftD,
            registered: None,
        };
        assert!(!registration.is_registered());
        assert_eq!(registration.actual(), Preset::CtrlShiftD);
        let notice = registration.notice().expect("全部失败时应提示用户");
        assert!(notice.contains("没有可用的全局热键"), "提示：{notice}");
        assert!(notice.contains("托盘"), "提示：{notice}");
        assert!(notice.contains("Ctrl+Shift+D"), "提示：{notice}");
    }

    #[test]
    fn startup_registration_default_failed_notice_does_not_duplicate_label() {
        let registration = StartupRegistration {
            requested: Preset::default(),
            registered: None,
        };
        assert!(!registration.is_registered());
        let notice = registration.notice().expect("默认键失败时应提示用户");
        assert!(notice.contains("托盘"), "提示：{notice}");
        assert_eq!(notice.matches("Ctrl+Alt+D").count(), 1, "提示：{notice}");
    }
}
