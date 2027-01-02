use crate::models::ReminderHit;
use crate::AppState;
use std::time::Duration;
use tauri::{AppHandle, Emitter, Manager};
use tauri_plugin_notification::NotificationExt;

pub fn spawn(app: AppHandle) {
    std::thread::spawn(move || {
        std::thread::sleep(Duration::from_secs(4));
        // 启动时先检查一次：把过去 24 小时内错过且没提醒过的事件合并成一条通知
        let (missed, dnd) = {
            let Some(state) = app.try_state::<AppState>() else {
                return;
            };
            let Ok(mut store) = state.store.lock() else {
                return;
            };
            let missed = store.due_reminders();
            let dnd = in_dnd(
                &store.settings.dnd_start,
                &store.settings.dnd_end,
                chrono::Local::now().time(),
            );
            (missed, dnd)
        };
        if !missed.is_empty() {
            if !dnd {
                let title = format!("桌面日程 · 有 {} 个事件错过了提醒", missed.len());
                let body = summarize_missed(&missed);
                let _ = app.notification().builder().title(title).body(body).show();
            }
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
    let (hits, dnd) = {
        let Ok(mut store) = state.store.lock() else {
            return;
        };
        let hits = store.due_reminders();
        let dnd = in_dnd(
            &store.settings.dnd_start,
            &store.settings.dnd_end,
            chrono::Local::now().time(),
        );
        (hits, dnd)
    };
    if hits.is_empty() {
        return;
    }
    if !dnd {
        for hit in hits {
            let title = format!("桌面日程 · {}", hit.title);
            let _ = app.notification().builder().title(title).body(hit.body).show();
        }
    }
    let _ = crate::tray::rebuild(app);
    let _ = app.emit("reminders-fired", ());
    let _ = app.emit("events-changed", ());
}

/// 指定时间是否落在勿扰时段内（HH:MM–HH:MM，支持跨夜；任一端为空或起止相同视为未启用）。
pub fn in_dnd(start: &str, end: &str, now: chrono::NaiveTime) -> bool {
    let parse = |t: &str| chrono::NaiveTime::parse_from_str(t.trim(), "%H:%M").ok();
    let (Some(s), Some(e)) = (parse(start), parse(end)) else {
        return false;
    };
    if s == e {
        return false;
    }
    if s < e {
        now >= s && now < e
    } else {
        now >= s || now < e
    }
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
    fn dnd_window_crosses_midnight() {
        let t = |h: u32, m: u32| chrono::NaiveTime::from_hms_opt(h, m, 0).unwrap();
        // 22:00–08:00：23:30 与 07:00 在勿扰内，12:00 与 08:00 不在
        assert!(in_dnd("22:00", "08:00", t(23, 30)));
        assert!(in_dnd("22:00", "08:00", t(7, 0)));
        assert!(!in_dnd("22:00", "08:00", t(12, 0)));
        assert!(!in_dnd("22:00", "08:00", t(8, 0)));
        // 09:00–18:00 日间段
        assert!(in_dnd("09:00", "18:00", t(9, 0)));
        assert!(!in_dnd("09:00", "18:00", t(18, 0)));
        // 未配置或起止相同不生效
        assert!(!in_dnd("", "", t(23, 0)));
        assert!(!in_dnd("22:00", "22:00", t(22, 30)));
        assert!(!in_dnd("坏", "08:00", t(23, 0)));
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
