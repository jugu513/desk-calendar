use crate::AppState;
use std::time::Duration;
use tauri::{AppHandle, Emitter, Manager};
use tauri_plugin_notification::NotificationExt;

pub fn spawn(app: AppHandle) {
    std::thread::spawn(move || {
        std::thread::sleep(Duration::from_secs(4));
        loop {
            check_once(&app);
            std::thread::sleep(Duration::from_secs(15));
        }
    });
}

fn check_once(app: &AppHandle) {
    let Some(state) = app.try_state::<AppState>() else {
        return;
    };
    let hits = {
        let Ok(mut store) = state.store.lock() else {
            return;
        };
        store.due_reminders()
    };
    if hits.is_empty() {
        return;
    }
    for hit in hits {
        let title = format!("桌面日程 · {}", hit.title);
        let _ = app.notification().builder().title(title).body(hit.body).show();
    }
    let _ = crate::tray::rebuild(app);
    let _ = app.emit("reminders-fired", ());
    let _ = app.emit("events-changed", ());
}
