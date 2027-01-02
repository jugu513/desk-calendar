mod ai;
mod commands;
mod dsl;
mod holidays;
mod ics;
mod install;
mod models;
mod paths;
mod recurrence;
mod reminders;
mod state;
mod store;
mod tray;
mod windows;

use models::Settings;
use state::AppState;
use store::Store;
use tauri::{AppHandle, Manager};

pub fn register_hotkeys(app: &AppHandle, settings: &Settings) {
    use tauri_plugin_global_shortcut::{GlobalShortcutExt, Shortcut};
    let state = app.state::<AppState>();
    let gs = app.global_shortcut();
    let _ = gs.unregister_all();
    let mut errors = Vec::new();
    let raw = settings.hotkey_toggle_calendar.trim();
    match raw.parse::<Shortcut>() {
        Ok(sc) => {
            if let Err(e) = gs.register(sc) {
                errors.push(format!("显示/隐藏日历 {raw} 注册失败：{e}"));
            }
        }
        Err(e) => errors.push(format!("显示/隐藏日历 {raw} 格式不对：{e}")),
    }
    *state.hotkey_errors.lock().unwrap() = errors;
}

fn handle_shortcut(app: &AppHandle, shortcut: &tauri_plugin_global_shortcut::Shortcut) {
    let raw = {
        let state = app.state::<AppState>();
        state
            .store
            .lock()
            .map(|s| s.settings.hotkey_toggle_calendar.clone())
            .unwrap_or_default()
    };
    let matched = raw
        .parse::<tauri_plugin_global_shortcut::Shortcut>()
        .map(|x| &x == shortcut)
        .unwrap_or(false);
    if matched {
        let _ = commands::toggle_calendar_internal(app);
    }
}

pub fn run() {
    #[cfg(windows)]
    {
        if install::maybe_relocate() {
            return;
        }
    }

    let store = Store::load();
    let autostart = store.settings.autostart;
    let calendar_visible = store.settings.calendar_visible;
    let state = AppState::new(store);

    tauri::Builder::default()
        .plugin(tauri_plugin_single_instance::init(|app, _args, _cwd| {
            let _ = commands::show_calendar_internal(app);
            let _ = windows::create_manager_window(app, None);
        }))
        .plugin(tauri_plugin_opener::init())
        .plugin(tauri_plugin_notification::init())
        .plugin(tauri_plugin_dialog::init())
        .plugin(
            tauri_plugin_global_shortcut::Builder::new()
                .with_handler(|app, shortcut, event| {
                    if event.state() == tauri_plugin_global_shortcut::ShortcutState::Pressed {
                        handle_shortcut(app, shortcut);
                    }
                })
                .build(),
        )
        .manage(state)
        .invoke_handler(tauri::generate_handler![
            commands::bootstrap,
            commands::list_events,
            commands::get_event,
            commands::save_event,
            commands::delete_event,
            commands::list_occurrences,
            commands::search_events,
            commands::get_holidays,
            commands::save_holidays,
            commands::toggle_calendar,
            commands::show_calendar,
            commands::hide_calendar,
            commands::set_calendar_window_state,
            commands::get_settings,
            commands::save_settings,
            commands::get_hotkey_errors,
            commands::set_data_dir,
            commands::data_usage,
            commands::backup_now,
            commands::clear_backups,
            commands::clear_webview_cache,
            commands::open_folder,
            commands::export_data,
            commands::export_ics,
            commands::export_ics_event,
            commands::parse_holidays_text,
            commands::import_path,
            commands::open_url,
            commands::open_settings,
            commands::open_manager,
            commands::take_manager_action,
            commands::take_settings_tab,
            commands::window_ready,
            commands::quit_app,
            commands::uninstall_app,
            commands::parse_event_nl,
            commands::ai_plan_calendar,
            commands::ai_apply_calendar,
            commands::ai_history_list,
            commands::ai_history_undo,
        ])
        .setup(move |app| {
            let handle = app.handle().clone();

            if let Err(e) = install::ensure_shortcuts(autostart) {
                install::log_startup(&format!("创建快捷方式失败: {e}"));
            }
            if let Err(e) = tray::setup_tray(&handle) {
                install::log_startup(&format!("创建托盘失败: {e}"));
            }
            let settings = {
                let state = handle.state::<AppState>();
                state
                    .store
                    .lock()
                    .map(|s| s.settings.clone())
                    .unwrap_or_default()
            };
            register_hotkeys(&handle, &settings);

            if calendar_visible {
                if let Err(e) = windows::create_calendar_window(&handle) {
                    install::log_startup(&format!("创建日历挂件失败: {e}"));
                }
            }

            reminders::spawn(handle.clone());

            let backup_handle = handle.clone();
            std::thread::spawn(move || {
                std::thread::sleep(std::time::Duration::from_secs(6));
                loop {
                    let state = backup_handle.state::<AppState>();
                    let due = state.store.lock().map(|s| s.backup_due()).unwrap_or(false);
                    if due {
                        let ok = state
                            .store
                            .lock()
                            .map(|mut s| s.create_backup().is_ok())
                            .unwrap_or(false);
                        if ok {
                            use tauri::Emitter;
                            let _ = backup_handle.emit("data-changed", ());
                        }
                    }
                    std::thread::sleep(std::time::Duration::from_secs(6 * 3600));
                }
            });

            Ok(())
        })
        .run(tauri::generate_context!())
        .expect("error while running tauri application");
}
