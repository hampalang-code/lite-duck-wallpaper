//! 物理显示器枚举（Win32）。
//!
//! 壁纸窗口必须使用物理像素坐标，才能与 WorkerW 的桌面坐标系对齐，
//! 因此这里直接使用 `EnumDisplayMonitors` + `GetMonitorInfoW`，
//! 而不是 Tauri 的逻辑像素窗口尺寸 API。
//!
//! 返回的列表按虚拟桌面中的 (left, top) 排序，`index` 即页面注入的
//! `monitorIndex`，保证每次启动顺序稳定。

use std::mem::size_of;

use windows_sys::Win32::Foundation::{LPARAM, RECT, TRUE};
use windows_sys::Win32::Graphics::Gdi::{
    EnumDisplayMonitors, GetMonitorInfoW, HDC, HMONITOR, MONITORINFO,
};
use windows_sys::Win32::UI::WindowsAndMessaging::MONITORINFOF_PRIMARY;

/// 一块显示器的物理矩形。
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct MonitorRect {
    /// 排序后的从 0 开始的序号。
    pub index: usize,
    /// 是否主显示器。
    pub primary: bool,
    /// 显示器完整矩形（物理像素，虚拟桌面坐标）。
    pub left: i32,
    pub top: i32,
    pub right: i32,
    pub bottom: i32,
    /// 工作区矩形（扣除任务栏等 AppBar），供降级窗口参考。
    pub work_left: i32,
    pub work_top: i32,
    pub work_right: i32,
    pub work_bottom: i32,
}

impl MonitorRect {
    pub fn width(&self) -> i32 {
        self.right - self.left
    }

    pub fn height(&self) -> i32 {
        self.bottom - self.top
    }

    /// 工作区宽度（物理像素，已扣除任务栏）。
    pub fn work_width(&self) -> i32 {
        self.work_right - self.work_left
    }

    /// 工作区高度（物理像素，已扣除任务栏）。
    pub fn work_height(&self) -> i32 {
        self.work_bottom - self.work_top
    }

    /// 屏幕坐标是否落在显示器完整矩形内（右/下边界不包含）。
    pub fn contains(&self, x: i32, y: i32) -> bool {
        x >= self.left && x < self.right && y >= self.top && y < self.bottom
    }
}

/// 枚举当前虚拟桌面上的所有显示器。
///
/// 失败时返回空列表，由调用方决定单屏兜底策略。
pub fn enumerate_monitors() -> Vec<MonitorRect> {
    let mut monitors: Vec<MonitorRect> = Vec::new();
    let data = &mut monitors as *mut Vec<MonitorRect> as LPARAM;

    unsafe {
        EnumDisplayMonitors(
            std::ptr::null_mut(),
            std::ptr::null(),
            Some(enum_monitor),
            data,
        );
    }

    // 按物理位置排序，避免 EnumDisplayMonitors 顺序在不同会话下变化。
    monitors.sort_by_key(|monitor| (monitor.left, monitor.top));
    for (index, monitor) in monitors.iter_mut().enumerate() {
        monitor.index = index;
    }

    monitors
}

unsafe extern "system" fn enum_monitor(
    monitor: HMONITOR,
    _hdc: HDC,
    _clip: *mut RECT,
    data: LPARAM,
) -> i32 {
    let monitors = &mut *(data as *mut Vec<MonitorRect>);
    let mut info = MONITORINFO {
        cbSize: size_of::<MONITORINFO>() as u32,
        ..MONITORINFO::default()
    };

    if GetMonitorInfoW(monitor, &mut info) == TRUE {
        monitors.push(MonitorRect {
            index: 0,
            primary: info.dwFlags & MONITORINFOF_PRIMARY != 0,
            left: info.rcMonitor.left,
            top: info.rcMonitor.top,
            right: info.rcMonitor.right,
            bottom: info.rcMonitor.bottom,
            work_left: info.rcWork.left,
            work_top: info.rcWork.top,
            work_right: info.rcWork.right,
            work_bottom: info.rcWork.bottom,
        });
    }

    TRUE
}
