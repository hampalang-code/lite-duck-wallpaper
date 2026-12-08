//! 桌面配置模块（T-104）。
//!
//! 仅包含纯逻辑：默认值、JSON 序列化/反序列化、文件读写。
//! 不依赖 Tauri、Win32 或热键模块。

use serde::{Deserialize, Serialize};
use std::fs;
use std::io;
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::Mutex;

/// T-119：进程级保存锁。
///
/// 配置很小，所有 `save` 在这里串行化。调用方（托盘/热键/首次运行）
/// 还应把「读取最新 Inner -> 改字段 -> save」放在 `AppState` 锁内，
/// 双层保证不会用旧快照覆盖新字段。
static SAVE_LOCK: Mutex<()> = Mutex::new(());

/// T-119：临时文件名的进程内原子序号，避免并发保存共用同一个临时文件。
static TEMP_SEQ: AtomicU64 = AtomicU64::new(0);

/// 桌面端持久化配置。
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(default)]
pub struct DesktopConfig {
    pub version: u32,
    pub hotkey_preset: String,
    pub autostart: bool,
    pub first_run: bool,
}

impl DesktopConfig {
    /// 当前版本支持的默认配置。
    pub fn defaults() -> Self {
        Self {
            version: 1,
            hotkey_preset: "ctrl-alt-d".to_string(),
            autostart: true,
            first_run: true,
        }
    }

    /// 解析 JSON；解析失败、缺字段、版本不匹配时回退默认值。
    pub fn from_json_str(json: &str) -> Self {
        match serde_json::from_str::<Self>(json) {
            Ok(cfg) if cfg.version == 1 => cfg,
            _ => Self::defaults(),
        }
    }

    /// 输出稳定的 pretty JSON。
    pub fn to_json_string(&self) -> String {
        serde_json::to_string_pretty(self).expect("配置应可序列化为 JSON")
    }

    /// 从文件加载；文件缺失、读取失败或内容损坏时返回默认值。
    pub fn load(path: &Path) -> Self {
        fs::read_to_string(path)
            .map(|json| Self::from_json_str(&json))
            .unwrap_or_default()
    }

    /// 原子写入：先写同目录临时文件，再 rename 替换目标文件。
    ///
    /// T-119：进程级锁串行化所有保存，临时文件名包含 pid 与原子序号，
    /// 因此并发保存不会交错写同一个临时文件；失败时清理临时文件。
    pub fn save(&self, path: &Path) -> io::Result<()> {
        if let Some(parent) = path.parent() {
            if !parent.as_os_str().is_empty() {
                fs::create_dir_all(parent)?;
            }
        }

        let _guard = SAVE_LOCK
            .lock()
            .unwrap_or_else(|poisoned| poisoned.into_inner());

        let tmp_path = temp_path_for(path);
        let result =
            fs::write(&tmp_path, self.to_json_string()).and_then(|()| fs::rename(&tmp_path, path));
        if result.is_err() {
            let _ = fs::remove_file(&tmp_path);
        }
        result
    }
}

/// 与目标文件同目录的临时文件路径，保证 rename 在同一文件系统内。
///
/// 文件名格式 `.<name>.<pid>.<seq>.tmp`：pid 区分进程，原子序号区分
/// 同一进程内的并发保存线程。
fn temp_path_for(path: &Path) -> PathBuf {
    let name = path
        .file_name()
        .map(|n| n.to_string_lossy().into_owned())
        .unwrap_or_else(|| "config.json".to_string());
    let seq = TEMP_SEQ.fetch_add(1, Ordering::Relaxed);
    path.with_file_name(format!(".{name}.{}.{}.tmp", std::process::id(), seq))
}

impl Default for DesktopConfig {
    fn default() -> Self {
        Self::defaults()
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn config_defaults_match_spec() {
        let cfg = DesktopConfig::default();
        assert_eq!(
            (
                cfg.version,
                cfg.hotkey_preset.as_str(),
                cfg.autostart,
                cfg.first_run
            ),
            (1, "ctrl-alt-d", true, true)
        );
    }

    #[test]
    fn config_json_roundtrip_preserves_fields() {
        let cfg = DesktopConfig {
            version: 1,
            hotkey_preset: "ctrl-shift-space".to_string(),
            autostart: false,
            first_run: false,
        };
        assert_eq!(DesktopConfig::from_json_str(&cfg.to_json_string()), cfg);
    }

    #[test]
    fn config_damaged_json_falls_back_to_defaults() {
        assert_eq!(
            DesktopConfig::from_json_str(r#"{"version": 1, "hotkey_preset": "#),
            DesktopConfig::default()
        );
    }

    #[test]
    fn config_missing_fields_use_defaults() {
        assert_eq!(
            DesktopConfig::from_json_str(r#"{"version": 1, "hotkey_preset": "alt-space"}"#),
            DesktopConfig {
                version: 1,
                hotkey_preset: "alt-space".to_string(),
                autostart: true,
                first_run: true,
            }
        );
    }

    #[test]
    fn config_unsupported_version_falls_back_to_defaults() {
        assert_eq!(
            DesktopConfig::from_json_str(
                r#"{"version": 2, "hotkey_preset": "alt-space", "autostart": false, "first_run": false}"#
            ),
            DesktopConfig::default()
        );
    }

    #[test]
    fn config_save_then_load_roundtrip_matches() {
        let dir = temp_test_dir("roundtrip");
        let path = dir.join("config.json");
        let cfg = DesktopConfig {
            version: 1,
            hotkey_preset: "ctrl-alt-x".to_string(),
            autostart: false,
            first_run: false,
        };
        cfg.save(&path).expect("save 应成功");
        let loaded = DesktopConfig::load(&path);
        let _ = std::fs::remove_dir_all(&dir);
        assert_eq!(loaded, cfg);
    }

    #[test]
    fn config_save_leaves_no_temp_file() {
        let dir = temp_test_dir("no-temp");
        let path = dir.join("config.json");
        DesktopConfig::default().save(&path).expect("save 应成功");
        let mut names: Vec<String> = std::fs::read_dir(&dir)
            .expect("临时测试目录应可读")
            .map(|entry| {
                entry
                    .expect("目录项应可读")
                    .file_name()
                    .to_string_lossy()
                    .into_owned()
            })
            .collect();
        names.sort();
        let _ = std::fs::remove_dir_all(&dir);
        assert_eq!(names, vec![String::from("config.json")]);
    }

    #[test]
    fn config_unknown_json_fields_are_ignored() {
        assert_eq!(
            DesktopConfig::from_json_str(
                r#"{"version": 1, "hotkey_preset": "alt-space", "autostart": false, "first_run": false, "future_field": {"nested": 42}}"#
            ),
            DesktopConfig {
                version: 1,
                hotkey_preset: "alt-space".to_string(),
                autostart: false,
                first_run: false,
            }
        );
    }

    #[test]
    fn config_first_run_defaults_true_and_roundtrips_false() {
        assert!(DesktopConfig::default().first_run);
        let cfg = DesktopConfig {
            first_run: false,
            ..DesktopConfig::default()
        };
        assert_eq!(DesktopConfig::from_json_str(&cfg.to_json_string()), cfg);
    }

    #[test]
    fn config_load_missing_file_returns_defaults() {
        let dir = temp_test_dir("load-missing");
        let loaded = DesktopConfig::load(&dir.join("absent.json"));
        let _ = std::fs::remove_dir_all(&dir);
        assert_eq!(loaded, DesktopConfig::default());
    }

    #[test]
    fn config_load_corrupted_file_returns_defaults() {
        let dir = temp_test_dir("load-corrupted");
        let path = dir.join("config.json");
        std::fs::write(&path, "not a json document").expect("测试文件应可写入");
        let loaded = DesktopConfig::load(&path);
        let _ = std::fs::remove_dir_all(&dir);
        assert_eq!(loaded, DesktopConfig::default());
    }

    #[test]
    fn config_save_failure_returns_io_error() {
        let dir = temp_test_dir("save-error");
        let blocker = dir.join("blocker");
        std::fs::write(&blocker, "not a directory").expect("测试文件应可写入");
        let result = DesktopConfig::default().save(&blocker.join("config.json"));
        let _ = std::fs::remove_dir_all(&dir);
        assert!(result.is_err());
    }

    // T-119：并发保存与唯一临时文件。

    #[test]
    fn config_temp_paths_are_unique_and_include_pid() {
        let path = std::env::temp_dir().join("duck-config-unique.json");
        let first = temp_path_for(&path);
        let second = temp_path_for(&path);
        assert_ne!(first, second, "每次保存应使用不同临时文件名");

        let name = first
            .file_name()
            .expect("临时文件应有文件名")
            .to_string_lossy()
            .into_owned();
        assert!(
            name.starts_with(".duck-config-unique.json."),
            "临时文件名：{name}"
        );
        assert!(
            name.contains(&std::process::id().to_string()),
            "临时文件名应包含 pid：{name}"
        );
        assert!(name.ends_with(".tmp"), "临时文件名：{name}");
    }

    #[test]
    fn config_concurrent_saves_keep_one_complete_config_without_temp_files() {
        let dir = temp_test_dir("concurrent");
        let path = dir.join("config.json");
        let workers: Vec<_> = (0..8)
            .map(|index| {
                let path = path.clone();
                std::thread::spawn(move || {
                    let cfg = DesktopConfig {
                        version: 1,
                        hotkey_preset: format!("preset-{index}"),
                        autostart: index % 2 == 0,
                        first_run: index % 3 == 0,
                    };
                    cfg.save(&path).expect("并发保存应成功");
                })
            })
            .collect();
        for worker in workers {
            worker.join().expect("保存线程不应 panic");
        }

        let loaded = DesktopConfig::load(&path);
        let index: usize = loaded
            .hotkey_preset
            .strip_prefix("preset-")
            .expect("最终配置应来自某一次完整写入")
            .parse()
            .expect("预设序号应为数字");
        assert!(index < 8);
        assert_eq!(loaded.version, 1);
        assert_eq!(loaded.autostart, index % 2 == 0);
        assert_eq!(loaded.first_run, index % 3 == 0);

        let mut names: Vec<String> = std::fs::read_dir(&dir)
            .expect("临时测试目录应可读")
            .map(|entry| {
                entry
                    .expect("目录项应可读")
                    .file_name()
                    .to_string_lossy()
                    .into_owned()
            })
            .collect();
        names.sort();
        let _ = std::fs::remove_dir_all(&dir);
        assert_eq!(names, vec![String::from("config.json")]);
    }

    #[test]
    fn config_save_rename_failure_cleans_temp_file() {
        let dir = temp_test_dir("rename-failure");
        let path = dir.join("config.json");
        std::fs::create_dir(&path).expect("用目录占住目标路径");
        let result = DesktopConfig::default().save(&path);
        assert!(result.is_err());

        let mut names: Vec<String> = std::fs::read_dir(&dir)
            .expect("临时测试目录应可读")
            .map(|entry| {
                entry
                    .expect("目录项应可读")
                    .file_name()
                    .to_string_lossy()
                    .into_owned()
            })
            .collect();
        names.sort();
        let _ = std::fs::remove_dir_all(&dir);
        assert_eq!(names, vec![String::from("config.json")]);
    }

    /// 在系统临时目录下创建唯一目录，供 save/load 测试使用。
    fn temp_test_dir(tag: &str) -> PathBuf {
        let nanos = std::time::SystemTime::now()
            .duration_since(std::time::UNIX_EPOCH)
            .expect("系统时间应晚于 UNIX_EPOCH")
            .as_nanos();
        let dir = std::env::temp_dir().join(format!(
            "duck-wallpaper-config-{tag}-{}-{nanos}",
            std::process::id()
        ));
        std::fs::create_dir_all(&dir).expect("临时测试目录应可创建");
        dir
    }
}
