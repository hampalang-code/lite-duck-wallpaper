//! Windows 会话通知（T-109）：锁屏自动暂停、解锁按用户意图恢复。
//!
//! 实现方式：
//! 1. 专用线程注册窗口类并创建一个不可见的顶层窗口
//!    （类名/标题固定为 [`WINDOW_CLASS`]，供验证脚本 `FindWindowW` 查找）；
//! 2. 调用 `WTSRegisterSessionNotification(..., NOTIFY_FOR_THIS_SESSION)`；
//! 3. 在 `GetMessageW` 消息循环里处理 `WM_WTSSESSION_CHANGE` 的
//!    `WTS_SESSION_LOCK` / `WTS_SESSION_UNLOCK`；
//! 4. 事件经 `std::sync::mpsc` 送给持有 `AppHandle` 的转发线程，
//!    再用 `app.run_on_main_thread` 更新 [`crate::AppState`] 并同步页面。
//!
//! 监听窗口不显示、带 `WS_EX_TOOLWINDOW`，不会进入任务栏/Alt+Tab。
//! 注册失败只记录日志：程序其余功能与合成消息验证仍可继续。

use std::sync::mpsc::{self, Sender};
use std::sync::OnceLock;

use tauri::AppHandle;
use windows_sys::Win32::Foundation::{HWND, LPARAM, LRESULT, WPARAM};
use windows_sys::Win32::System::LibraryLoader::GetModuleHandleW;
use windows_sys::Win32::System::RemoteDesktop::{
    WTSRegisterSessionNotification, WTSUnRegisterSessionNotification, NOTIFY_FOR_THIS_SESSION,
};
use windows_sys::Win32::UI::WindowsAndMessaging::{
    CreateWindowExW, DefWindowProcW, DestroyWindow, DispatchMessageW, GetMessageW, PostQuitMessage,
    RegisterClassW, TranslateMessage, UnregisterClassW, MSG, WM_DESTROY, WM_WTSSESSION_CHANGE,
    WNDCLASSW, WS_EX_TOOLWINDOW, WS_POPUP, WTS_SESSION_LOCK, WTS_SESSION_UNLOCK,
};

use crate::host;

/// 监听窗口的类名，同时也是窗口标题；验证脚本用 `FindWindowW` 精确定位。
pub const WINDOW_CLASS: &str = "DuckWallpaperSessionListener";

/// 监听窗口的标题。
pub const WINDOW_TITLE: &str = "DuckWallpaperSessionListener";

/// 会话监听只关心锁屏/解锁。
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
enum SessionEvent {
    Lock,
    Unlock,
}

/// 窗口过程与转发线程之间的通道。
///
/// 单实例插件保证一个进程内只会启动一次；`OnceLock` 让窗口过程
/// 无需依赖线程局部存储或窗口用户数据即可取到发送端。
static SESSION_TX: OnceLock<Sender<SessionEvent>> = OnceLock::new();

fn wide(value: &str) -> Vec<u16> {
    value.encode_utf16().chain(std::iter::once(0)).collect()
}

/// 启动会话通知监听。
///
/// 任何一步失败都只记录日志，不影响壁纸/托盘启动。
pub fn start(app: AppHandle) {
    let (tx, rx) = mpsc::channel::<SessionEvent>();
    if SESSION_TX.set(tx).is_err() {
        eprintln!("[小鸭壁纸] 会话通知监听已存在，忽略重复启动");
        return;
    }

    // 事件线程持有 AppHandle，把会话事件转发到 Tauri 主线程。
    std::thread::spawn(move || {
        for event in rx {
            let handle = app.clone();
            let scheduled = app.run_on_main_thread(move || {
                host::set_session_locked(&handle, event == SessionEvent::Lock);
            });
            if let Err(error) = scheduled {
                eprintln!("[小鸭壁纸] 无法把会话事件调度到主线程：{error}");
            }
        }
    });

    std::thread::spawn(listen);
}

/// 监听线程：创建隐藏窗口、注册 WTS 通知、运行消息循环。
fn listen() {
    unsafe {
        let instance = GetModuleHandleW(std::ptr::null());
        let class_name = wide(WINDOW_CLASS);
        let title = wide(WINDOW_TITLE);

        let wndclass = WNDCLASSW {
            style: 0,
            lpfnWndProc: Some(session_wndproc),
            cbClsExtra: 0,
            cbWndExtra: 0,
            hInstance: instance,
            hIcon: std::ptr::null_mut(),
            hCursor: std::ptr::null_mut(),
            hbrBackground: std::ptr::null_mut(),
            lpszMenuName: std::ptr::null(),
            lpszClassName: class_name.as_ptr(),
        };

        let atom = RegisterClassW(&wndclass);
        if atom == 0 {
            // 同一进程重复启动时类可能已存在；继续尝试创建窗口。
            eprintln!(
                "[小鸭壁纸] 会话监听窗口类注册失败：{}，仍尝试创建窗口",
                std::io::Error::last_os_error()
            );
        }

        let hwnd = CreateWindowExW(
            WS_EX_TOOLWINDOW,
            class_name.as_ptr(),
            title.as_ptr(),
            WS_POPUP,
            0,
            0,
            0,
            0,
            std::ptr::null_mut(),
            std::ptr::null_mut(),
            instance,
            std::ptr::null(),
        );

        if hwnd.is_null() {
            eprintln!(
                "[小鸭壁纸] 创建会话监听窗口失败：{}，锁屏自动暂停不可用",
                std::io::Error::last_os_error()
            );
            if atom != 0 {
                UnregisterClassW(class_name.as_ptr(), instance);
            }
            return;
        }

        if WTSRegisterSessionNotification(hwnd, NOTIFY_FOR_THIS_SESSION) == 0 {
            eprintln!(
                "[小鸭壁纸] WTSRegisterSessionNotification 失败：{}；真实锁屏通知可能不可用",
                std::io::Error::last_os_error()
            );
        } else {
            eprintln!("[小鸭壁纸] 已注册 Windows 会话通知（锁屏自动暂停）");
        }

        let mut msg = MSG::default();
        loop {
            let result = GetMessageW(&mut msg, std::ptr::null_mut(), 0, 0);
            if result == 0 {
                break; // WM_QUIT
            }
            if result == -1 {
                eprintln!(
                    "[小鸭壁纸] 会话监听消息循环出错：{}",
                    std::io::Error::last_os_error()
                );
                break;
            }
            TranslateMessage(&msg);
            DispatchMessageW(&msg);
        }

        WTSUnRegisterSessionNotification(hwnd);
        DestroyWindow(hwnd);
        if atom != 0 {
            UnregisterClassW(class_name.as_ptr(), instance);
        }
    }
}

unsafe extern "system" fn session_wndproc(
    hwnd: HWND,
    msg: u32,
    wparam: WPARAM,
    lparam: LPARAM,
) -> LRESULT {
    match msg {
        WM_WTSSESSION_CHANGE => {
            let event = match wparam as u32 {
                WTS_SESSION_LOCK => Some(SessionEvent::Lock),
                WTS_SESSION_UNLOCK => Some(SessionEvent::Unlock),
                _ => None,
            };
            if let Some(event) = event {
                if let Some(tx) = SESSION_TX.get() {
                    if tx.send(event).is_err() {
                        eprintln!("[小鸭壁纸] 会话事件接收端已关闭");
                    }
                }
            }
            0
        }
        WM_DESTROY => {
            PostQuitMessage(0);
            0
        }
        _ => DefWindowProcW(hwnd, msg, wparam, lparam),
    }
}
