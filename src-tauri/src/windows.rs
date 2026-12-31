use crate::models::{WindowState, DEFAULT_H, DEFAULT_W};
use crate::AppState;
use tauri::{AppHandle, Manager, PhysicalPosition, PhysicalSize, WebviewUrl, WebviewWindowBuilder};

const MIN_W: u32 = 260;
const MIN_H: u32 = 320;

fn monitor_info_at(app: &AppHandle, x: i32, y: i32) -> (String, f64) {
    let monitors = app.available_monitors().unwrap_or_default();
    for m in &monitors {
        let pos = m.position();
        let size = m.size();
        let inside = x >= pos.x
            && y >= pos.y
            && x < pos.x + size.width as i32
            && y < pos.y + size.height as i32;
        if inside {
            return (m.name().cloned().unwrap_or_default(), m.scale_factor());
        }
    }
    match app.primary_monitor().ok().flatten() {
        Some(m) => (m.name().cloned().unwrap_or_default(), m.scale_factor()),
        None => (String::new(), 1.0),
    }
}

/// 校验并夹取窗口位置。显示器不在了就回到主屏工作区。
pub fn clamp_rect(app: &AppHandle, state: Option<&WindowState>, default_w: u32, default_h: u32) -> (i32, i32, u32, u32) {
    let monitors = app.available_monitors().unwrap_or_default();
    let primary = app.primary_monitor().ok().flatten();

    let work_of = |m: &tauri::window::Monitor| -> (i32, i32, u32, u32) {
        let wa = m.work_area();
        (wa.position.x, wa.position.y, wa.size.width, wa.size.height)
    };

    let primary_wa = primary
        .as_ref()
        .map(work_of)
        .or_else(|| monitors.first().map(work_of))
        .unwrap_or((0, 0, 1920, 1040));

    let Some(st) = state else {
        let (px, py, pw, ph) = primary_wa;
        let w = default_w.clamp(MIN_W, pw.max(MIN_W));
        let h = default_h.clamp(MIN_H, ph.max(MIN_H));
        let x = px + pw.saturating_sub(w + 32) as i32;
        let y = py + 32;
        return (x, y, w, h);
    };

    let mut w = st.w.clamp(MIN_W, 4000);
    let mut h = st.h.clamp(MIN_H, 4000);

    let chosen = monitors
        .iter()
        .find(|m| m.name().map(|n| n == &st.monitor).unwrap_or(false))
        .or_else(|| {
            let cx = st.x + st.w as i32 / 2;
            let cy = st.y + st.h as i32 / 2;
            monitors.iter().find(|m| {
                let p = m.position();
                let s = m.size();
                cx >= p.x && cy >= p.y && cx < p.x + s.width as i32 && cy < p.y + s.height as i32
            })
        })
        .or(primary.as_ref())
        .or_else(|| monitors.first());

    let Some(mon) = chosen else {
        let (px, py, pw, ph) = primary_wa;
        w = w.min(pw.max(MIN_W));
        h = h.min(ph.max(MIN_H));
        let x = st.x.clamp(px, px + pw.saturating_sub(w) as i32);
        let y = st.y.clamp(py, py + ph.saturating_sub(h) as i32);
        return (x, y, w, h);
    };

    if st.scale > 0.0 {
        let cur = mon.scale_factor();
        if (cur - st.scale).abs() > 0.01 {
            let ratio = cur / st.scale;
            w = ((w as f64) * ratio).round() as u32;
            h = ((h as f64) * ratio).round() as u32;
        }
    }

    let (mx, my, mw, mh) = work_of(mon);
    w = w.clamp(MIN_W, mw.max(MIN_W));
    h = h.clamp(MIN_H, mh.max(MIN_H));
    let x = st.x.clamp(mx, mx + mw.saturating_sub(w) as i32);
    let y = st.y.clamp(my, my + mh.saturating_sub(h) as i32);
    (x, y, w, h)
}

pub fn create_calendar_window(app: &AppHandle) -> Result<(), String> {
    if let Some(win) = app.get_webview_window("calendar") {
        let _ = win.show();
        let _ = win.set_always_on_top(true);
        return Ok(());
    }
    let saved = {
        let state = app.state::<AppState>();
        let store = state.store.lock().map_err(|_| "数据被占用，请重试".to_string())?;
        store.settings.calendar_window.clone()
    };
    let (x, y, w, h) = clamp_rect(app, saved.as_ref(), DEFAULT_W, DEFAULT_H);
    let (monitor_name, scale) = monitor_info_at(app, x, y);
    let builder = WebviewWindowBuilder::new(app, "calendar", WebviewUrl::App("index.html".into()))
        .title("桌面日程")
        .inner_size(w as f64 / scale, h as f64 / scale)
        .position(x as f64 / scale, y as f64 / scale)
        .min_inner_size(MIN_W as f64, MIN_H as f64)
        .decorations(false)
        .transparent(true)
        .shadow(false)
        .skip_taskbar(true)
        .always_on_top(true)
        .resizable(true)
        .visible(false);
    #[cfg(windows)]
    let builder = builder.no_redirection_bitmap(true);
    let win = builder.build().map_err(|e| format!("创建日历窗口失败: {e}"))?;
    let _ = win.set_position(PhysicalPosition::new(x, y));
    let _ = win.set_size(PhysicalSize::new(w, h));
    if saved.is_none() {
        let ws = WindowState {
            x,
            y,
            w,
            h,
            monitor: monitor_name,
            scale,
        };
        if let Some(state) = app.try_state::<AppState>() {
            if let Ok(mut store) = state.store.lock() {
                let _ = store.set_calendar_window_state(ws);
            }
        }
    }
    Ok(())
}

pub fn create_manager_window(app: &AppHandle, action: Option<serde_json::Value>) -> Result<(), String> {
    if let Some(win) = app.get_webview_window("manager") {
        let _ = win.unminimize();
        let _ = win.show();
        let _ = win.set_focus();
        if let Some(action) = action {
            use tauri::Emitter;
            let _ = win.emit("manager-action", action);
        }
        return Ok(());
    }
    if let Some(ref action) = action {
        if let Some(state) = app.try_state::<AppState>() {
            *state.pending_manager_action.lock().unwrap() = Some(action.clone());
        }
    }
    let win = WebviewWindowBuilder::new(app, "manager", WebviewUrl::App("index.html".into()))
        .title("桌面日程 · 管理")
        .inner_size(1040.0, 700.0)
        .min_inner_size(880.0, 600.0)
        .resizable(true)
        .center()
        .build()
        .map_err(|e| format!("创建管理窗口失败: {e}"))?;
    let _ = win.set_focus();
    Ok(())
}

pub fn create_settings_window(app: &AppHandle) -> Result<(), String> {
    if let Some(win) = app.get_webview_window("settings") {
        let _ = win.unminimize();
        let _ = win.show();
        let _ = win.set_focus();
        return Ok(());
    }
    let win = WebviewWindowBuilder::new(app, "settings", WebviewUrl::App("index.html".into()))
        .title("桌面日程 · 设置")
        .inner_size(800.0, 640.0)
        .min_inner_size(720.0, 560.0)
        .resizable(true)
        .center()
        .build()
        .map_err(|e| format!("创建设置窗口失败: {e}"))?;
    let _ = win.set_focus();
    Ok(())
}

pub fn open_settings_tab(app: &AppHandle, tab: &str) -> Result<(), String> {
    if let Some(win) = app.get_webview_window("settings") {
        let _ = win.unminimize();
        let _ = win.show();
        let _ = win.set_focus();
        use tauri::Emitter;
        let _ = win.emit("switch-settings-tab", tab);
        return Ok(());
    }
    if let Some(state) = app.try_state::<AppState>() {
        *state.pending_settings_tab.lock().unwrap() = Some(tab.to_string());
    }
    create_settings_window(app)
}

pub fn hide_calendar(app: &AppHandle) {
    if let Some(win) = app.get_webview_window("calendar") {
        let _ = win.hide();
    }
}

