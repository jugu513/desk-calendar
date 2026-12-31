use crate::models::title_short;
use crate::AppState;
use chrono::{Local, NaiveDate};
use tauri::menu::{Menu, MenuItem, PredefinedMenuItem, Submenu};
use tauri::tray::{MouseButton, MouseButtonState, TrayIconBuilder, TrayIconEvent};
use tauri::{AppHandle, Manager};

const ICON: &[u8] = include_bytes!("../icons/icon.png");

pub fn setup_tray(app: &AppHandle) -> tauri::Result<()> {
    let menu = build_menu(app)?;
    TrayIconBuilder::with_id("main")
        .icon(tauri::image::Image::from_bytes(ICON)?)
        .tooltip("桌面日程")
        .menu(&menu)
        .show_menu_on_left_click(false)
        .on_menu_event(|app, event| {
            handle_menu(app, event.id().as_ref());
        })
        .on_tray_icon_event(|tray, event| {
            let app = tray.app_handle();
            match event {
                TrayIconEvent::Click {
                    button: MouseButton::Left,
                    button_state: MouseButtonState::Up,
                    ..
                } => {
                    let _ = crate::commands::show_calendar_internal(app);
                }
                TrayIconEvent::DoubleClick {
                    button: MouseButton::Left,
                    ..
                } => {
                    let _ = crate::windows::create_manager_window(app, None);
                }
                _ => {}
            }
        })
        .build(app)?;
    Ok(())
}

pub fn rebuild(app: &AppHandle) -> Result<(), String> {
    let menu = build_menu(app).map_err(|e| e.to_string())?;
    if let Some(tray) = app.tray_by_id("main") {
        tray.set_menu(Some(menu)).map_err(|e| e.to_string())?;
    }
    Ok(())
}

fn build_menu(app: &AppHandle) -> tauri::Result<Menu<tauri::Wry>> {
    let today = Local::now().date_naive();
    let mut visible = true;
    let mut occurrences: Vec<crate::models::Occurrence> = Vec::new();
    if let Some(state) = app.try_state::<AppState>() {
        if let Ok(store) = state.store.lock() {
            visible = store.settings.calendar_visible;
            let from = today.format("%Y-%m-%d").to_string();
            let to = (today + chrono::Duration::days(7)).format("%Y-%m-%d").to_string();
            occurrences = store.occurrences_in_range(&from, &to).unwrap_or_default();
        }
    }

    let toggle_text = if visible { "隐藏日历挂件" } else { "显示日历挂件" };
    let toggle = MenuItem::with_id(app, "toggle_calendar", toggle_text, true, None::<&str>)?;
    let new_event = MenuItem::with_id(app, "new_event", "新建事件", true, None::<&str>)?;
    let manager = MenuItem::with_id(app, "manager", "打开管理", true, None::<&str>)?;
    let settings = MenuItem::with_id(app, "settings", "设置", true, None::<&str>)?;
    let about = MenuItem::with_id(app, "about", "关于", true, None::<&str>)?;
    let quit = MenuItem::with_id(app, "quit", "退出", true, None::<&str>)?;

    let mut occ_items: Vec<MenuItem<tauri::Wry>> = Vec::new();
    if occurrences.is_empty() {
        if let Ok(item) = MenuItem::with_id(app, "occ_none", "暂无事件", false, None::<&str>) {
            occ_items.push(item);
        }
    } else {
        for occ in occurrences.into_iter().take(15) {
            let date_short = NaiveDate::parse_from_str(&occ.date, "%Y-%m-%d")
                .map(|d| d.format("%m-%d").to_string())
                .unwrap_or_else(|_| occ.date.clone());
            let time = if occ.all_day { "全天".to_string() } else { occ.start_time.clone() };
            let label = title_short(&format!("{date_short} {time} {}", occ.title), 26);
            let id = format!("occ:{}:{}", occ.event_id, occ.date);
            if let Ok(item) = MenuItem::with_id(app, id, label, true, None::<&str>) {
                occ_items.push(item);
            }
        }
    }
    let occ_refs: Vec<&dyn tauri::menu::IsMenuItem<tauri::Wry>> =
        occ_items.iter().map(|i| i as &dyn tauri::menu::IsMenuItem<tauri::Wry>).collect();
    let occ_menu = Submenu::with_items(app, "今日与近期", true, &occ_refs)?;

    let sep1 = PredefinedMenuItem::separator(app)?;
    let sep2 = PredefinedMenuItem::separator(app)?;
    let sep3 = PredefinedMenuItem::separator(app)?;

    Menu::with_items(
        app,
        &[
            &toggle,
            &new_event,
            &sep1,
            &occ_menu,
            &manager,
            &sep2,
            &settings,
            &about,
            &sep3,
            &quit,
        ],
    )
}

fn handle_menu(app: &AppHandle, id: &str) {
    match id {
        "toggle_calendar" => {
            let _ = crate::commands::toggle_calendar_internal(app);
        }
        "new_event" => {
            let today = Local::now().date_naive().format("%Y-%m-%d").to_string();
            let action = serde_json::json!({ "type": "new-event", "date": today });
            let _ = crate::windows::create_manager_window(app, Some(action));
        }
        "manager" => {
            let _ = crate::windows::create_manager_window(app, None);
        }
        "settings" => {
            let _ = crate::windows::create_settings_window(app);
        }
        "about" => {
            let _ = crate::windows::open_settings_tab(app, "about");
        }
        "quit" => {
            crate::commands::quit_internal(app);
        }
        other => {
            if let Some(rest) = other.strip_prefix("occ:") {
                if let Some((event_id, date)) = rest.rsplit_once(':') {
                    let action = serde_json::json!({ "type": "edit-event", "id": event_id, "date": date });
                    let _ = crate::windows::create_manager_window(app, Some(action));
                }
            }
        }
    }
}
