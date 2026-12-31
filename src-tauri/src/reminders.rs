use crate::models::ReminderHit;
use crate::AppState;
use std::time::Duration;
use tauri::{AppHandle, Emitter, Manager};
use tauri_plugin_notification::NotificationExt;

pub fn spawn(app: AppHandle) {
    std::thread::spawn(move || {
        std::thread::sleep(Duration::from_secs(4));
        // 启动时先检查一次：把过去 24 小时内错过且没提醒过的事件合并成一条通知
        let missed = {
            let Some(state) = app.try_state::<AppState>() else {
                return;
            };
            let Ok(mut store) = state.store.lock() else {
                return;
            };
            store.due_reminders()
        };
        if !missed.is_empty() {
            let title = format!("桌面日程 · 有 {} 个事件错过了提醒", missed.len());
            let body = summarize_missed(&missed);
            let _ = app.notification().builder().title(title).body(body).show();
            let _ = crate::tray::rebuild(&app);
            let _ = app.emit("reminders-fired", ());
            let _ = app.emit("events-changed", ());
        }
        loop {
            std::thread::sleep(Duration::from_secs(15));
            check_once(&app);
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

/// 把错过的提醒汇总成一段简短文字，最多列 5 条。
pub fn summarize_missed(hits: &[ReminderHit]) -> String {
    let mut parts: Vec<String> = Vec::new();
    for hit in hits.iter().take(5) {
        let date = chrono::NaiveDate::parse_from_str(&hit.date, "%Y-%m-%d")
            .map(|d| d.format("%m月%d日").to_string())
            .unwrap_or_else(|_| hit.date.clone());
        parts.push(format!("{} {} {}", date, hit.time, hit.title));
    }
    if hits.len() > 5 {
        parts.push(format!("等 {} 个", hits.len()));
    }
    parts.join("；")
}

#[cfg(test)]
mod tests {
    use super::*;

    fn hit(date: &str, time: &str, title: &str) -> ReminderHit {
        ReminderHit {
            event_id: "e1".into(),
            title: title.into(),
            date: date.into(),
            time: time.into(),
            body: String::new(),
            key: format!("{date}T{time}@15"),
        }
    }

    #[test]
    fn summarize_missed_lists_up_to_five() {
        let hits = vec![
            hit("2026-12-31", "09:00-10:00", "周会"),
            hit("2026-12-31", "全天", "交房租"),
        ];
        let text = summarize_missed(&hits);
        assert_eq!(text, "12月31日 09:00-10:00 周会；12月31日 全天 交房租");

        let many: Vec<ReminderHit> = (0..7).map(|i| hit("2026-12-31", "09:00", &format!("事件{i}"))).collect();
        let text = summarize_missed(&many);
        assert!(text.contains("等 7 个"));
        assert_eq!(text.matches("事件").count(), 5);
    }
}
