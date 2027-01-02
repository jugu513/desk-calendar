use crate::holidays;
use crate::ics;
use crate::models::*;
use crate::paths;
use crate::recurrence::{
    event_reminder_offsets, expand_event_dates, format_local_rfc3339, format_minutes, legacy_remind_from_offsets,
    normalize_time, occurrence_key, occurrence_start, parse_byday_token, parse_date, parse_time, remind_at,
    remind_offset_minutes, reminder_key,
};
use chrono::{DateTime, Local, NaiveDate, SecondsFormat};
use serde::de::DeserializeOwned;
use serde::Serialize;
use std::fs;
use std::io::{Read, Write};
use std::path::{Path, PathBuf};

fn normalize_hhmm_or_empty(raw: &str) -> String {
    let t = raw.trim();
    if t.is_empty() {
        return String::new();
    }
    let parts: Vec<&str> = t.split(':').collect();
    if parts.len() != 2 {
        return String::new();
    }
    let (Ok(h), Ok(m)) = (parts[0].parse::<u32>(), parts[1].parse::<u32>()) else {
        return String::new();
    };
    if h > 23 || m > 59 {
        return String::new();
    }
    format!("{h:02}:{m:02}")
}

pub fn now_str() -> String {
    Local::now().to_rfc3339_opts(SecondsFormat::Secs, false)
}

pub fn write_atomic(path: &Path, bytes: &[u8]) -> Result<(), String> {
    if let Some(parent) = path.parent() {
        fs::create_dir_all(parent).map_err(|e| format!("创建目录失败: {e}"))?;
    }
    let mut tmp = path.as_os_str().to_os_string();
    tmp.push(".tmp");
    let tmp = PathBuf::from(tmp);
    {
        let mut f = fs::File::create(&tmp).map_err(|e| format!("写入失败: {e}"))?;
        f.write_all(bytes).map_err(|e| format!("写入失败: {e}"))?;
        f.sync_all().ok();
    }
    fs::rename(&tmp, path).map_err(|e| {
        let _ = fs::remove_file(&tmp);
        format!("保存失败: {e}")
    })
}

fn write_json<T: Serialize>(path: &Path, value: &T) -> Result<(), String> {
    let data = serde_json::to_vec_pretty(value).map_err(|e| format!("序列化失败: {e}"))?;
    write_atomic(path, &data)
}

fn read_json<T: DeserializeOwned>(path: &Path) -> Option<T> {
    let data = fs::read(path).ok()?;
    match serde_json::from_slice(&data) {
        Ok(v) => Some(v),
        Err(_) => {
            let mut bak = path.as_os_str().to_os_string();
            bak.push(".corrupt");
            let _ = fs::rename(path, PathBuf::from(bak));
            None
        }
    }
}

pub fn dir_size(path: &Path) -> u64 {
    let Ok(meta) = fs::metadata(path) else {
        return 0;
    };
    if meta.is_file() {
        return meta.len();
    }
    let mut total = 0u64;
    if let Ok(rd) = fs::read_dir(path) {
        for entry in rd.flatten() {
            total += dir_size(&entry.path());
        }
    }
    total
}

fn copy_dir_all(src: &Path, dst: &Path) -> Result<(), String> {
    fs::create_dir_all(dst).map_err(|e| format!("创建目录失败: {e}"))?;
    let rd = fs::read_dir(src).map_err(|e| format!("读取目录失败: {e}"))?;
    for entry in rd.flatten() {
        let from = entry.path();
        let to = dst.join(entry.file_name());
        if from.is_dir() {
            copy_dir_all(&from, &to)?;
        } else {
            fs::copy(&from, &to).map_err(|e| format!("复制失败: {e}"))?;
        }
    }
    Ok(())
}

fn move_path(from: &Path, to: &Path) -> Result<(), String> {
    if !from.exists() {
        return Ok(());
    }
    if let Some(parent) = to.parent() {
        fs::create_dir_all(parent).map_err(|e| format!("创建目录失败: {e}"))?;
    }
    if fs::rename(from, to).is_ok() {
        return Ok(());
    }
    if from.is_dir() {
        copy_dir_all(from, to)?;
        fs::remove_dir_all(from).map_err(|e| format!("移动失败: {e}"))?;
    } else {
        fs::copy(from, to).map_err(|e| format!("移动失败: {e}"))?;
        fs::remove_file(from).map_err(|e| format!("移动失败: {e}"))?;
    }
    Ok(())
}

fn is_dir_empty(path: &Path) -> bool {
    match fs::read_dir(path) {
        Ok(mut rd) => rd.next().is_none(),
        Err(_) => true,
    }
}

fn valid_id(id: &str) -> bool {
    !id.is_empty()
        && id.len() <= 120
        && !id.contains('/')
        && !id.contains('\\')
        && !id.contains("..")
        && !id.contains(':')
        && !id.contains('*')
        && !id.contains('?')
        && !id.contains('"')
        && !id.contains('<')
        && !id.contains('>')
        && !id.contains('|')
        && !id.chars().any(|c| c.is_control())
}

pub fn notes_preview(notes: &str, max: usize) -> String {
    let flat: String = notes.split_whitespace().collect::<Vec<_>>().join(" ");
    if flat.chars().count() > max {
        let mut out: String = flat.chars().take(max).collect();
        out.push('…');
        out
    } else {
        flat
    }
}

/// 清洗 BYDAY：每周只留普通星期，每月 / 每年允许带序数（2TU、-1FR）。
fn clean_byday(days: &[String], repeat: &str) -> Vec<String> {
    if !matches!(repeat, "weekly" | "monthly" | "yearly") {
        return Vec::new();
    }
    let mut out: Vec<String> = Vec::new();
    for d in days {
        let code = d.trim().to_uppercase();
        let Some(parsed) = parse_byday_token(&code) else {
            continue;
        };
        if repeat == "weekly" && parsed.ordinal.is_some() {
            continue;
        }
        if !out.contains(&code) {
            out.push(code);
        }
    }
    out
}

/// 清洗日期列表（YYYY-MM-DD），去重排序。
fn clean_date_list(list: &[String]) -> Vec<String> {
    let mut dates: Vec<NaiveDate> = list.iter().filter_map(|s| parse_date(s).ok()).collect();
    dates.sort();
    dates.dedup();
    dates.into_iter().map(|d| d.format("%Y-%m-%d").to_string()).collect()
}

fn clean_reminders(reminders: &[u32], legacy_remind: &str) -> Vec<u32> {
    let mut out: Vec<u32> = reminders
        .iter()
        .copied()
        .filter(|m| *m <= MAX_REMINDER_MINUTES)
        .collect();
    if out.is_empty() {
        if let Some(off) = remind_offset_minutes(&valid_remind(legacy_remind)) {
            if off >= 0 && off <= MAX_REMINDER_MINUTES as i64 {
                out.push(off as u32);
            }
        }
    }
    out.sort_unstable();
    out.dedup();
    out
}

fn schedule_changed(a: &Event, b: &Event) -> bool {
    a.date != b.date
        || a.all_day != b.all_day
        || a.start_time != b.start_time
        || a.end_time != b.end_time
        || a.remind != b.remind
        || a.reminders != b.reminders
        || a.repeat != b.repeat
        || a.repeat_interval != b.repeat_interval
        || a.repeat_until != b.repeat_until
        || a.repeat_count != b.repeat_count
        || a.byday != b.byday
}

fn prune_reminded_keys(keys: &mut Vec<String>, today: NaiveDate) {
    let cutoff = today - chrono::Duration::days(30);
    keys.retain(|k| match k.get(..10).and_then(|d| NaiveDate::parse_from_str(d, "%Y-%m-%d").ok()) {
        Some(d) => d >= cutoff,
        None => false,
    });
    if keys.len() > 80 {
        let drain = keys.len() - 80;
        keys.drain(0..drain);
    }
}

pub const MAX_AI_HISTORY: usize = 100;

pub struct Store {
    pub root_dir: PathBuf,
    pub data_dir: PathBuf,
    pub settings: Settings,
    pub events_file: EventFile,
    pub ai_history: Vec<AiHistoryEntry>,
}

impl Store {
    pub fn load() -> Store {
        let root = paths::root_dir();
        Self::load_at(root, None)
    }

    pub fn load_at(root_dir: PathBuf, data_dir_override: Option<PathBuf>) -> Store {
        let _ = fs::create_dir_all(&root_dir);
        let settings_path = root_dir.join("settings.json");
        let had_settings = settings_path.exists();
        let settings: Settings = read_json(&settings_path).unwrap_or_default();
        if !had_settings {
            let _ = write_json(&settings_path, &settings);
        }
        let data_dir = data_dir_override.unwrap_or_else(|| {
            let custom = settings.data_dir.trim();
            if custom.is_empty() {
                root_dir.clone()
            } else {
                PathBuf::from(custom)
            }
        });
        let _ = fs::create_dir_all(&data_dir);
        let _ = fs::create_dir_all(data_dir.join("backups"));
        let events_file: EventFile = read_json(&data_dir.join("events.json")).unwrap_or_default();
        let history_file: AiHistoryFile = read_json(&data_dir.join("ai-history.json")).unwrap_or_default();
        let mut ai_history = history_file.entries;
        ai_history.truncate(MAX_AI_HISTORY);
        let _ = holidays::ensure_holidays(&data_dir);
        Store {
            root_dir,
            data_dir,
            settings,
            events_file,
            ai_history,
        }
    }

    pub fn events_path(&self) -> PathBuf {
        self.data_dir.join("events.json")
    }

    pub fn ai_history_path(&self) -> PathBuf {
        self.data_dir.join("ai-history.json")
    }

    pub fn list_ai_history(&self) -> Vec<AiHistoryEntry> {
        self.ai_history.clone()
    }

    fn save_ai_history_file(&self) -> Result<(), String> {
        let file = AiHistoryFile {
            version: 1,
            entries: self.ai_history.clone(),
        };
        write_json(&self.ai_history_path(), &file)
    }

    pub fn add_ai_history(&mut self, entry: AiHistoryEntry) -> Result<(), String> {
        self.ai_history.insert(0, entry);
        self.ai_history.truncate(MAX_AI_HISTORY);
        self.save_ai_history_file()
    }

    pub fn mark_ai_history_undone(&mut self, id: &str, note: &str) -> Result<(), String> {
        let Some(item) = self.ai_history.iter_mut().find(|e| e.id == id) else {
            return Err("找不到这条操作记录".into());
        };
        item.undone = true;
        item.undo_note = note.to_string();
        self.save_ai_history_file()
    }

    /// 撤回时用：已存在则按 id 更新，不存在则按原 id 重新插入（保留原 id）。
    pub fn restore_event(&mut self, mut input: EventInput) -> Result<Event, String> {
        let want_id = input.id.clone().filter(|id| !id.trim().is_empty());
        if let Some(id) = want_id.as_deref() {
            if self.events_file.events.iter().any(|e| e.id == id) {
                return self.save_event(input);
            }
        }
        input.id = None;
        let mut saved = self.save_event(input)?;
        if let Some(id) = want_id {
            if valid_id(&id) && self.events_file.events.iter().all(|e| e.id != id) {
                if let Some(item) = self.events_file.events.iter_mut().find(|e| e.id == saved.id) {
                    item.id = id.clone();
                }
                saved.id = id;
                self.save_events_file()?;
            }
        }
        Ok(saved)
    }

    pub fn backups_dir(&self) -> PathBuf {
        self.data_dir.join("backups")
    }

    pub fn logs_dir(&self) -> PathBuf {
        self.root_dir.join("logs")
    }

    pub fn paths_info(&self) -> PathsInfo {
        paths::paths_info(&self.data_dir)
    }

    pub fn save_settings_file(&self) -> Result<(), String> {
        write_json(&self.root_dir.join("settings.json"), &self.settings)
    }

    pub fn save_events_file(&mut self) -> Result<(), String> {
        self.events_file.version = 1;
        write_json(&self.events_path(), &self.events_file)
    }

    fn new_event_id(&self) -> String {
        let base = format!("ev-{}", Local::now().format("%Y%m%d-%H%M%S"));
        if !self.events_file.events.iter().any(|e| e.id == base) {
            return base;
        }
        for i in 2..2000 {
            let cand = format!("{base}-{i}");
            if self.events_file.events.iter().all(|e| e.id != cand) {
                return cand;
            }
        }
        format!("{base}-{}", self.events_file.events.len() + 1)
    }

    pub fn list_events(&self) -> Vec<Event> {
        let mut out = self.events_file.events.clone();
        out.sort_by(|a, b| {
            a.date
                .cmp(&b.date)
                .then_with(|| a.start_time.cmp(&b.start_time))
                .then_with(|| a.title.cmp(&b.title))
        });
        out
    }

    pub fn get_event(&self, id: &str) -> Result<Event, String> {
        self.events_file
            .events
            .iter()
            .find(|e| e.id == id)
            .cloned()
            .ok_or_else(|| "事件不存在".to_string())
    }

    pub fn save_event(&mut self, input: EventInput) -> Result<Event, String> {
        let title = input.title.trim().to_string();
        if title.is_empty() {
            return Err("标题不能为空".into());
        }
        if title.chars().count() > 200 {
            return Err("标题太长（最多 200 字）".into());
        }
        let date = parse_date(&input.date)?;
        let all_day = input.all_day;
        let (start_time, end_time) = if all_day {
            (String::new(), String::new())
        } else {
            let start = normalize_time(&input.start_time);
            if start.is_empty() {
                return Err("请填开始时间".into());
            }
            let start_min = parse_time(&start).unwrap_or(9 * 60);
            let raw_end = input.end_time.trim();
            let end = if raw_end.is_empty() {
                format_minutes(start_min + 60)
            } else {
                let e = normalize_time(raw_end);
                if e.is_empty() {
                    return Err("结束时间格式应为 HH:MM".into());
                }
                let end_min = parse_time(&e).unwrap_or(0);
                if end_min == start_min {
                    format_minutes(start_min + 60)
                } else {
                    e
                }
            };
            (start, end)
        };
        let reminders = clean_reminders(&input.reminders, &input.remind);
        let remind = legacy_remind_from_offsets(&reminders);
        let repeat = valid_repeat(&input.repeat);
        let interval = input.repeat_interval.unwrap_or(1).clamp(1, 1000);
        let mut until = input
            .repeat_until
            .as_deref()
            .map(|s| s.trim().to_string())
            .filter(|s| !s.is_empty());
        if let Some(u) = until.clone() {
            let ud = parse_date(&u)?;
            if repeat == "none" {
                until = None;
            } else if ud < date {
                return Err("重复截止日期不能早于事件日期".into());
            } else {
                until = Some(ud.format("%Y-%m-%d").to_string());
            }
        }
        if repeat == "none" {
            until = None;
        }
        let count = if repeat == "none" { None } else { input.repeat_count.filter(|c| *c > 0) };
        let byday = clean_byday(&input.byday, &repeat);
        let exdates = if repeat == "none" { Vec::new() } else { clean_date_list(&input.exdates) };
        let rdates = clean_date_list(&input.rdates);
        let category = input.category.trim().to_string();
        if category.chars().count() > MAX_CATEGORY_NAME {
            return Err(format!("分类名称太长（最多 {MAX_CATEGORY_NAME} 字）"));
        }
        let color = valid_color(&input.color);
        let notes = input.notes.trim_end().to_string();
        let now = now_str();

        if let Some(id) = input.id.as_deref() {
            let existing = self
                .events_file
                .events
                .iter()
                .find(|e| e.id == id)
                .cloned()
                .ok_or_else(|| "事件不存在".to_string())?;
            let candidate = Event {
                id: existing.id.clone(),
                title,
                date: date.format("%Y-%m-%d").to_string(),
                all_day,
                start_time,
                end_time,
                notes,
                color,
                remind,
                repeat,
                repeat_interval: interval,
                repeat_until: until,
                repeat_count: count,
                byday,
                category,
                reminders,
                exdates,
                rdates,
                source_uid: existing.source_uid.clone(),
                reminded_keys: existing.reminded_keys.clone(),
                created_at: existing.created_at.clone(),
                updated_at: now,
            };
            let reset = schedule_changed(&existing, &candidate);
            let item = self
                .events_file
                .events
                .iter_mut()
                .find(|e| e.id == id)
                .ok_or_else(|| "事件不存在".to_string())?;
            *item = candidate;
            if reset {
                item.reminded_keys.clear();
            }
            if item.created_at.is_empty() {
                item.created_at = item.updated_at.clone();
            }
            let saved = item.clone();
            self.save_events_file()?;
            Ok(saved)
        } else {
            let id = self.new_event_id();
            let ev = Event {
                id,
                title,
                date: date.format("%Y-%m-%d").to_string(),
                all_day,
                start_time,
                end_time,
                notes,
                color,
                remind,
                repeat,
                repeat_interval: interval,
                repeat_until: until,
                repeat_count: count,
                byday,
                category,
                reminders,
                exdates,
                rdates,
                source_uid: String::new(),
                reminded_keys: Vec::new(),
                created_at: now.clone(),
                updated_at: now,
            };
            self.events_file.events.push(ev.clone());
            self.save_events_file()?;
            Ok(ev)
        }
    }

    pub fn delete_event(&mut self, id: &str) -> Result<(), String> {
        let before = self.events_file.events.len();
        self.events_file.events.retain(|e| e.id != id);
        if self.events_file.events.len() == before {
            return Err("事件不存在".into());
        }
        self.save_events_file()
    }

    fn occurrence_from_event(event: &Event, date: NaiveDate) -> Occurrence {
        let reminders = event_reminder_offsets(event);
        let remind_at_str = remind_at(event, date).map(format_local_rfc3339);
        Occurrence {
            event_id: event.id.clone(),
            date: date.format("%Y-%m-%d").to_string(),
            start_time: if event.all_day { String::new() } else { normalize_time(&event.start_time) },
            end_time: if event.all_day { String::new() } else { normalize_time(&event.end_time) },
            all_day: event.all_day,
            title: event.title.clone(),
            notes: event.notes.clone(),
            color: event.color.clone(),
            category: event.category.clone(),
            remind: event.remind.clone(),
            reminders,
            repeat: event.repeat.clone(),
            recurring: event.repeat != "none",
            remind_at: remind_at_str,
        }
    }

    pub fn occurrences_in_range(&self, from: &str, to: &str) -> Result<Vec<Occurrence>, String> {
        let from_d = parse_date(from)?;
        let to_d = parse_date(to)?;
        if to_d < from_d {
            return Err("结束日期不能早于开始日期".into());
        }
        let mut out: Vec<Occurrence> = Vec::new();
        for ev in &self.events_file.events {
            for d in expand_event_dates(ev, from_d, to_d, 500) {
                out.push(Self::occurrence_from_event(ev, d));
            }
        }
        out.sort_by(|a, b| {
            a.date
                .cmp(&b.date)
                .then_with(|| a.start_time.cmp(&b.start_time))
                .then_with(|| a.title.cmp(&b.title))
        });
        Ok(out)
    }

    pub fn search_events(&self, query: &str) -> Vec<Event> {
        let q = query.trim().to_lowercase();
        let mut out: Vec<Event> = self
            .events_file
            .events
            .iter()
            .filter(|e| {
                q.is_empty()
                    || e.title.to_lowercase().contains(&q)
                    || e.notes.to_lowercase().contains(&q)
                    || e.date.contains(&q)
            })
            .cloned()
            .collect();
        out.sort_by(|a, b| b.date.cmp(&a.date).then_with(|| a.start_time.cmp(&b.start_time)));
        out
    }

    /// 到点且还没提醒过的提醒。每个事件的多个提醒分别按「发生时间 + 提前分钟」记键。
    pub fn due_reminders(&mut self) -> Vec<ReminderHit> {
        let now = Local::now();
        let today = now.date_naive();
        let from = today - chrono::Duration::days(1);
        let to = today + chrono::Duration::days(2);
        let mut hits: Vec<ReminderHit> = Vec::new();
        let mut changed = false;
        for ev in self.events_file.events.iter_mut() {
            let offsets = event_reminder_offsets(ev);
            if offsets.is_empty() {
                continue;
            }
            let legacy_off = remind_offset_minutes(&ev.remind).map(|v| v as u32);
            let dates = expand_event_dates(ev, from, to, 100);
            let mut fired: Vec<String> = Vec::new();
            for d in dates {
                let occ_key = occurrence_key(ev, d);
                let occ_start = occurrence_start(ev, d);
                if occ_start < now - chrono::Duration::hours(24) {
                    continue;
                }
                for &off in &offsets {
                    let key = reminder_key(ev, d, off);
                    if ev.reminded_keys.contains(&key) || fired.contains(&key) {
                        continue;
                    }
                    // 旧版本只记了不带提前分钟的发生键，兼容一下
                    if legacy_off == Some(off) && ev.reminded_keys.contains(&occ_key) {
                        continue;
                    }
                    let ra = occ_start - chrono::Duration::minutes(off as i64);
                    if ra > now {
                        continue;
                    }
                    let time = if ev.all_day {
                        "全天".to_string()
                    } else {
                        crate::recurrence::occurrence_time_label(ev)
                    };
                    let preview = notes_preview(&ev.notes, 80);
                    let body = if preview.is_empty() {
                        format!("{} {}", d.format("%m月%d日"), time)
                    } else {
                        format!("{} {} · {}", d.format("%m月%d日"), time, preview)
                    };
                    fired.push(key.clone());
                    hits.push(ReminderHit {
                        event_id: ev.id.clone(),
                        title: ev.title.clone(),
                        date: d.format("%Y-%m-%d").to_string(),
                        time,
                        body,
                        key,
                    });
                }
            }
            if !fired.is_empty() {
                ev.reminded_keys.extend(fired);
                changed = true;
            }
            let before = ev.reminded_keys.len();
            prune_reminded_keys(&mut ev.reminded_keys, today);
            if ev.reminded_keys.len() != before {
                changed = true;
            }
        }
        if changed {
            let _ = self.save_events_file();
        }
        hits.sort_by(|a, b| a.date.cmp(&b.date).then_with(|| a.time.cmp(&b.time)).then_with(|| a.key.cmp(&b.key)));
        hits
    }

    /// AI 接口地址安全校验：空或 https://；本机调试允许 http://localhost / http://127.0.0.1（可带端口和路径）。
    pub fn valid_ai_base_url(url: &str) -> bool {
        if url.is_empty() || url.starts_with("https://") {
            return true;
        }
        if let Some(rest) = url.strip_prefix("http://") {
            let host = rest.split(['/', ':']).next().unwrap_or("");
            return host == "localhost" || host == "127.0.0.1";
        }
        false
    }

    pub fn update_settings(&mut self, mut s: Settings) -> Result<Settings, String> {
        s.last_backup = self.settings.last_backup.clone();
        s.data_dir = self.settings.data_dir.clone();
        s.calendar_window = self.settings.calendar_window.clone();
        s.calendar_visible = self.settings.calendar_visible;
        s.theme = match s.theme.as_str() {
            "light" | "dark" | "system" => s.theme,
            _ => "system".into(),
        };
        s.backup_keep = s.backup_keep.clamp(1, 100);
        s.remind_sound = match s.remind_sound.as_str() {
            "beep" | "ding" | "chime" | "none" => s.remind_sound,
            _ => "beep".into(),
        };
        s.dnd_start = normalize_hhmm_or_empty(&s.dnd_start);
        s.dnd_end = normalize_hhmm_or_empty(&s.dnd_end);
        if s.dnd_start.is_empty() != s.dnd_end.is_empty() || s.dnd_start == s.dnd_end {
            s.dnd_start.clear();
            s.dnd_end.clear();
        }
        s.hotkey_toggle_calendar = s.hotkey_toggle_calendar.trim().to_string();
        if s.hotkey_toggle_calendar.is_empty() {
            return Err("热键不能为空".into());
        }
        let mut cats: Vec<Category> = Vec::new();
        for c in s.categories {
            let name = c.name.trim().to_string();
            if name.is_empty() {
                continue;
            }
            if name.chars().count() > MAX_CATEGORY_NAME {
                return Err(format!("分类名称太长（最多 {MAX_CATEGORY_NAME} 字）"));
            }
            if cats.iter().any(|x| x.name == name) {
                continue;
            }
            if cats.len() >= MAX_CATEGORIES {
                return Err(format!("分类最多 {MAX_CATEGORIES} 个"));
            }
            cats.push(Category { name, color: valid_color(&c.color) });
        }
        s.categories = cats;
        s.ai.base_url = s.ai.base_url.trim().trim_end_matches('/').to_string();
        if !s.ai.base_url.is_empty() && !Self::valid_ai_base_url(&s.ai.base_url) {
            return Err(
                "接口地址需使用 https://（本机调试可用 http://localhost 或 http://127.0.0.1）"
                    .into(),
            );
        }
        if s.ai.base_url.chars().count() > 300 {
            return Err("接口地址太长".into());
        }
        s.ai.model = s.ai.model.trim().to_string();
        if s.ai.model.chars().count() > 60 {
            return Err("模型名太长，最多 60 个字符".into());
        }
        s.ai.api_key = s.ai.api_key.trim().to_string();
        if s.ai.api_key.chars().count() > 200 {
            return Err("密钥太长".into());
        }
        s.ai.mode = crate::ai::valid_mode(&s.ai.mode);
        self.settings = s;
        self.save_settings_file()?;
        Ok(self.settings.clone())
    }

    /// 导出 / 备份用的设置副本：不带 AI 密钥。
    pub fn masked_settings(&self) -> Settings {
        let mut s = self.settings.clone();
        s.ai.api_key.clear();
        s
    }

    pub fn set_calendar_visible(&mut self, visible: bool) -> Result<(), String> {
        self.settings.calendar_visible = visible;
        self.save_settings_file()
    }

    pub fn set_calendar_window_state(&mut self, ws: WindowState) -> Result<(), String> {
        self.settings.calendar_window = Some(ws);
        self.save_settings_file()
    }

    pub fn set_data_dir(&mut self, new_dir: &str) -> Result<Settings, String> {
        let trimmed = new_dir.trim();
        let target = if trimmed.is_empty() {
            self.root_dir.clone()
        } else {
            PathBuf::from(trimmed)
        };
        if !target.is_absolute() {
            return Err("请填绝对路径".into());
        }
        if target == self.data_dir {
            return Ok(self.settings.clone());
        }
        fs::create_dir_all(&target).map_err(|e| format!("创建目录失败: {e}"))?;
        if target != self.root_dir && !is_dir_empty(&target) {
            return Err("目标文件夹不是空的，请选一个空文件夹".into());
        }
        let _ = self.save_events_file();
        for name in ["events.json", "ai-history.json", "holidays.json", "backups"] {
            move_path(&self.data_dir.join(name), &target.join(name))?;
        }
        self.data_dir = target.clone();
        let _ = holidays::ensure_holidays(&self.data_dir);
        self.settings.data_dir = if target == self.root_dir {
            String::new()
        } else {
            target.to_string_lossy().to_string()
        };
        self.save_settings_file()?;
        Ok(self.settings.clone())
    }

    fn zip_add_file<W: Write + std::io::Seek>(
        zw: &mut zip::ZipWriter<W>,
        name: &str,
        path: &Path,
    ) -> Result<(), String> {
        if !path.is_file() {
            return Ok(());
        }
        let data = fs::read(path).map_err(|e| format!("读取失败: {e}"))?;
        Self::zip_add_bytes(zw, name, &data)
    }

    fn zip_add_bytes<W: Write + std::io::Seek>(
        zw: &mut zip::ZipWriter<W>,
        name: &str,
        data: &[u8],
    ) -> Result<(), String> {
        let opts = zip::write::SimpleFileOptions::default()
            .compression_method(zip::CompressionMethod::Deflated);
        zw.start_file(name, opts).map_err(|e| format!("打包失败: {e}"))?;
        zw.write_all(data).map_err(|e| format!("打包失败: {e}"))?;
        Ok(())
    }

    fn zip_add_data<W: Write + std::io::Seek>(&self, zw: &mut zip::ZipWriter<W>) -> Result<(), String> {
        let events_json = serde_json::to_vec_pretty(&self.events_file).map_err(|e| format!("序列化失败: {e}"))?;
        Self::zip_add_bytes(zw, "events.json", &events_json)?;
        // 设置里带上分类和 AI 配置，但去掉密钥
        let settings_json =
            serde_json::to_vec_pretty(&self.masked_settings()).map_err(|e| format!("序列化失败: {e}"))?;
        Self::zip_add_bytes(zw, "settings.json", &settings_json)?;
        let holidays_path = holidays::holidays_path(&self.data_dir);
        if holidays_path.is_file() {
            Self::zip_add_file(zw, "holidays.json", &holidays_path)?;
        } else {
            let sample = holidays::sample_holidays();
            let data = serde_json::to_vec_pretty(&sample).map_err(|e| format!("序列化失败: {e}"))?;
            Self::zip_add_bytes(zw, "holidays.json", &data)?;
        }
        // 操作留痕不含密钥，随备份 / 导出一起带走
        let history = AiHistoryFile {
            version: 1,
            entries: self.ai_history.clone(),
        };
        let history_json =
            serde_json::to_vec_pretty(&history).map_err(|e| format!("序列化失败: {e}"))?;
        Self::zip_add_bytes(zw, "ai-history.json", &history_json)?;
        Ok(())
    }

    pub fn create_backup(&mut self) -> Result<PathBuf, String> {
        fs::create_dir_all(self.backups_dir()).map_err(|e| format!("创建备份目录失败: {e}"))?;
        let ts = Local::now().format("%Y%m%d-%H%M%S%3f").to_string();
        let mut path = self.backups_dir().join(format!("桌面日程-backup-{ts}.zip"));
        let mut n = 2;
        while path.exists() {
            path = self.backups_dir().join(format!("桌面日程-backup-{ts}-{n}.zip"));
            n += 1;
        }
        let tmp = self.backups_dir().join(format!(".backup-{ts}.tmp"));
        {
            let file = fs::File::create(&tmp).map_err(|e| format!("创建备份失败: {e}"))?;
            let mut zw = zip::ZipWriter::new(file);
            self.zip_add_data(&mut zw)?;
            zw.finish().map_err(|e| format!("打包失败: {e}"))?;
        }
        fs::rename(&tmp, &path).map_err(|e| format!("保存备份失败: {e}"))?;
        self.settings.last_backup = Some(now_str());
        self.save_settings_file()?;
        self.rotate_backups();
        Ok(path)
    }

    fn backup_files(&self) -> Vec<PathBuf> {
        let mut files: Vec<PathBuf> = fs::read_dir(self.backups_dir())
            .map(|rd| {
                rd.flatten()
                    .map(|e| e.path())
                    .filter(|p| {
                        p.file_name()
                            .and_then(|n| n.to_str())
                            .map(|n| n.starts_with("桌面日程-backup-") && n.ends_with(".zip"))
                            .unwrap_or(false)
                    })
                    .collect()
            })
            .unwrap_or_default();
        files.sort();
        files.reverse();
        files
    }

    fn rotate_backups(&self) {
        let keep = self.settings.backup_keep.max(1) as usize;
        let files = self.backup_files();
        for old in files.into_iter().skip(keep) {
            let _ = fs::remove_file(old);
        }
    }

    pub fn backup_due(&self) -> bool {
        let Some(raw) = self.settings.last_backup.as_deref() else {
            return true;
        };
        let Ok(dt) = DateTime::parse_from_rfc3339(raw) else {
            return true;
        };
        (Local::now() - dt.with_timezone(&Local)).num_hours() >= 24
    }

    pub fn clear_backups(&mut self) -> Result<(), String> {
        for f in self.backup_files() {
            let _ = fs::remove_file(f);
        }
        self.settings.last_backup = None;
        self.save_settings_file()
    }

    pub fn export_zip(&self, dest: &Path) -> Result<PathBuf, String> {
        if let Some(parent) = dest.parent() {
            fs::create_dir_all(parent).map_err(|e| format!("创建目录失败: {e}"))?;
        }
        let tmp = dest.with_extension("zip.tmp");
        {
            let file = fs::File::create(&tmp).map_err(|e| format!("创建导出文件失败: {e}"))?;
            let mut zw = zip::ZipWriter::new(file);
            self.zip_add_data(&mut zw)?;
            let manifest = serde_json::json!({
                "app": "桌面日程",
                "version": 1,
                "exported_at": now_str()
            });
            Self::zip_add_bytes(&mut zw, "manifest.json", manifest.to_string().as_bytes())?;
            zw.finish().map_err(|e| format!("打包失败: {e}"))?;
        }
        fs::rename(&tmp, dest).map_err(|e| format!("保存导出文件失败: {e}"))?;
        Ok(dest.to_path_buf())
    }

    fn import_event(&mut self, mut ev: Event) -> bool {
        let Ok(d) = parse_date(&ev.date) else {
            return false;
        };
        ev.date = d.format("%Y-%m-%d").to_string();
        if ev.title.trim().is_empty() {
            ev.title = "未命名事件".into();
        }
        if ev.id.is_empty() || !valid_id(&ev.id) || self.events_file.events.iter().any(|e| e.id == ev.id) {
            ev.id = self.new_event_id();
        }
        ev.color = valid_color(&ev.color);
        ev.reminders = clean_reminders(&ev.reminders, &ev.remind);
        ev.remind = legacy_remind_from_offsets(&ev.reminders);
        ev.repeat = valid_repeat(&ev.repeat);
        ev.repeat_interval = ev.repeat_interval.clamp(1, 1000);
        ev.category = ev.category.trim().chars().take(MAX_CATEGORY_NAME).collect();
        ev.byday = clean_byday(&ev.byday, &ev.repeat);
        ev.exdates = if ev.repeat == "none" { Vec::new() } else { clean_date_list(&ev.exdates) };
        ev.rdates = clean_date_list(&ev.rdates);
        if ev.repeat == "none" {
            ev.repeat_until = None;
            ev.repeat_count = None;
        }
        if ev.all_day {
            ev.start_time.clear();
            ev.end_time.clear();
        } else {
            ev.start_time = normalize_time(&ev.start_time);
            if ev.start_time.is_empty() {
                ev.start_time = "09:00".into();
            }
            let start_min = parse_time(&ev.start_time).unwrap_or(9 * 60);
            ev.end_time = normalize_time(&ev.end_time);
            if ev.end_time.is_empty() {
                ev.end_time = format_minutes(start_min + 60);
            }
        }
        ev.reminded_keys.clear();
        let now = now_str();
        if ev.created_at.is_empty() {
            ev.created_at = now.clone();
        }
        ev.updated_at = now;
        self.events_file.events.push(ev);
        true
    }

    pub fn import_path(&mut self, path: &Path) -> Result<ImportResult, String> {
        if !path.exists() {
            return Err("文件不存在".into());
        }
        let ext = path.extension().and_then(|e| e.to_str()).unwrap_or("").to_lowercase();
        match ext.as_str() {
            "zip" => self.import_zip(path),
            "ics" => {
                let content = fs::read_to_string(path).map_err(|e| format!("读取失败: {e}"))?;
                self.import_ics_content(&content)
            }
            "json" => {
                let content = fs::read_to_string(path).map_err(|e| format!("读取失败: {e}"))?;
                let parsed: EventFile = serde_json::from_str(&content).map_err(|_| "不是有效的 events.json".to_string())?;
                let mut imported = 0usize;
                let mut skipped = 0usize;
                for ev in parsed.events {
                    if self.import_event(ev) {
                        imported += 1;
                    } else {
                        skipped += 1;
                    }
                }
                self.save_events_file()?;
                Ok(ImportResult { imported, skipped })
            }
            _ => Err("只支持 .zip 备份、.ics 日历或 events.json".into()),
        }
    }

    fn import_zip(&mut self, path: &Path) -> Result<ImportResult, String> {
        let file = fs::File::open(path).map_err(|e| format!("打开失败: {e}"))?;
        let mut archive = zip::ZipArchive::new(file).map_err(|e| format!("不是有效的 zip: {e}"))?;
        let mut events_json: Option<String> = None;
        let mut holidays_json: Option<Vec<u8>> = None;
        let mut settings_json: Option<Vec<u8>> = None;
        let mut history_json: Option<Vec<u8>> = None;
        for i in 0..archive.len() {
            let Ok(mut f) = archive.by_index(i) else {
                continue;
            };
            if f.is_dir() || f.size() > 20 * 1024 * 1024 {
                continue;
            }
            let Some(enclosed) = f.enclosed_name() else {
                continue;
            };
            let name = enclosed.to_string_lossy().replace('\\', "/");
            let base = name.trim_start_matches("./");
            if base == "events.json" {
                let mut s = String::new();
                if f.read_to_string(&mut s).is_ok() {
                    events_json = Some(s);
                }
            } else if base == "holidays.json" {
                let mut data = Vec::new();
                if f.read_to_end(&mut data).is_ok() {
                    holidays_json = Some(data);
                }
            } else if base == "settings.json" && f.size() <= 2 * 1024 * 1024 {
                let mut data = Vec::new();
                if f.read_to_end(&mut data).is_ok() {
                    settings_json = Some(data);
                }
            } else if base == "ai-history.json" && f.size() <= 5 * 1024 * 1024 {
                let mut data = Vec::new();
                if f.read_to_end(&mut data).is_ok() {
                    history_json = Some(data);
                }
            }
        }
        let Some(raw) = events_json else {
            return Err("zip 里没有 events.json".into());
        };
        let parsed: EventFile = serde_json::from_str(&raw).map_err(|_| "events.json 格式不对".to_string())?;
        let mut imported = 0usize;
        let mut skipped = 0usize;
        for ev in parsed.events {
            if self.import_event(ev) {
                imported += 1;
            } else {
                skipped += 1;
            }
        }
        if let Some(data) = holidays_json {
            if let Ok(hf) = serde_json::from_slice::<HolidaysFile>(&data) {
                let _ = write_json(&holidays::holidays_path(&self.data_dir), &hf);
            }
        }
        if let Some(data) = history_json {
            if let Ok(hf) = serde_json::from_slice::<AiHistoryFile>(&data) {
                let mut merged = self.ai_history.clone();
                for e in hf.entries {
                    if !e.id.trim().is_empty() && merged.iter().all(|x| x.id != e.id) {
                        merged.push(e);
                    }
                }
                merged.sort_by(|a, b| b.at.cmp(&a.at));
                merged.truncate(MAX_AI_HISTORY);
                self.ai_history = merged;
                let _ = self.save_ai_history_file();
            }
        }
        if let Some(data) = settings_json {
            if let Ok(value) = serde_json::from_slice::<serde_json::Value>(&data) {
                let has_categories = value.get("categories").is_some();
                let has_ai = value.get("ai").is_some();
                if let Ok(mut imported_settings) = serde_json::from_value::<Settings>(value) {
                    if !has_categories {
                        imported_settings.categories = self.settings.categories.clone();
                    }
                    if !has_ai {
                        imported_settings.ai = self.settings.ai.clone();
                    }
                    // 导出的设置不带 AI 密钥；导入时密钥为空就沿用本机已填的
                    if imported_settings.ai.api_key.trim().is_empty() {
                        imported_settings.ai.api_key = self.settings.ai.api_key.clone();
                    }
                    let _ = self.update_settings(imported_settings);
                }
            }
        }
        self.save_events_file()?;
        Ok(ImportResult { imported, skipped })
    }

    pub fn import_ics_content(&mut self, content: &str) -> Result<ImportResult, String> {
        let (events, skipped) = ics::parse_ics(content)?;
        let mut imported = 0usize;
        let mut skipped = skipped;
        let mut seen: Vec<String> = self
            .events_file
            .events
            .iter()
            .filter(|e| !e.source_uid.is_empty())
            .map(|e| e.source_uid.clone())
            .collect();
        for ev in events {
            if !ev.source_uid.is_empty() && seen.contains(&ev.source_uid) {
                skipped += 1;
                continue;
            }
            if !ev.source_uid.is_empty() {
                seen.push(ev.source_uid.clone());
            }
            if self.import_event(ev) {
                imported += 1;
            }
        }
        self.save_events_file()?;
        Ok(ImportResult { imported, skipped })
    }

    /// 导出单个事件为 ICS 文本（含重复规则与提醒）。
    pub fn export_ics_event(&self, id: &str) -> Result<String, String> {
        let ev = self
            .events_file
            .events
            .iter()
            .find(|e| e.id == id)
            .ok_or_else(|| "事件不存在".to_string())?;
        Ok(ics::export_ics(std::slice::from_ref(ev)))
    }

    pub fn export_ics_text(&self) -> String {
        ics::export_ics(&self.events_file.events)
    }

    pub fn data_usage(&self) -> DataUsage {
        let backups = self.backup_files();
        DataUsage {
            paths: self.paths_info(),
            data_bytes: dir_size(&self.data_dir),
            events_bytes: dir_size(&self.events_path()),
            backups_bytes: dir_size(&self.backups_dir()),
            backup_count: backups.len(),
            webview_bytes: dir_size(&paths::webview_dir()),
            program_bytes: dir_size(&paths::program_dir()),
            event_count: self.events_file.events.len(),
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use tempfile::tempdir;

    fn new_store() -> (tempfile::TempDir, Store) {
        let dir = tempdir().unwrap();
        let root = dir.path().to_path_buf();
        let store = Store::load_at(root, Some(dir.path().to_path_buf()));
        (dir, store)
    }

    fn input(title: &str, date: &str) -> EventInput {
        EventInput {
            id: None,
            title: title.into(),
            date: date.into(),
            all_day: false,
            start_time: "09:00".into(),
            end_time: "10:00".into(),
            notes: String::new(),
            color: "blue".into(),
            remind: "none".into(),
            repeat: "none".into(),
            repeat_interval: None,
            repeat_until: None,
            repeat_count: None,
            byday: Vec::new(),
            category: String::new(),
            reminders: Vec::new(),
            exdates: Vec::new(),
            rdates: Vec::new(),
        }
    }

    #[test]
    fn event_crud_and_validation() {
        let (_dir, mut store) = new_store();
        let ev = store.save_event(input("周会", "2026-12-31")).unwrap();
        assert_eq!(ev.title, "周会");
        assert_eq!(ev.start_time, "09:00");
        assert_eq!(store.list_events().len(), 1);

        let mut bad = input("", "2026-12-31");
        bad.id = Some(ev.id.clone());
        assert!(store.save_event(bad).is_err());
        let mut bad2 = input("x", "2026-13-40");
        bad2.start_time = "09:00".into();
        assert!(store.save_event(bad2).is_err());

        let mut upd = input("周会（改）", "2026-12-31");
        upd.id = Some(ev.id.clone());
        upd.notes = "带会议链接".into();
        let saved = store.save_event(upd).unwrap();
        assert_eq!(saved.title, "周会（改）");
        assert_eq!(saved.id, ev.id);

        // 全天事件清空时间
        let mut allday = input("元旦", "2027-01-01");
        allday.all_day = true;
        let allday = store.save_event(allday).unwrap();
        assert!(allday.start_time.is_empty() && allday.end_time.is_empty());

        // 结束时间缺省补 1 小时
        let mut t = input("午休", "2027-01-02");
        t.end_time = String::new();
        let t = store.save_event(t).unwrap();
        assert_eq!(t.end_time, "10:00");

        store.delete_event(&ev.id).unwrap();
        assert!(store.delete_event(&ev.id).is_err());
        assert_eq!(store.list_events().len(), 2);
    }

    #[test]
    fn occurrences_and_search() {
        let (_dir, mut store) = new_store();
        let mut ev = input("每周复盘", "2026-12-31");
        ev.repeat = "weekly".into();
        ev.repeat_interval = Some(1);
        ev.repeat_until = Some("2027-01-31".into());
        store.save_event(ev).unwrap();
        let mut single = input("元旦聚餐", "2027-01-01");
        single.notes = "带上相机".into();
        store.save_event(single).unwrap();

        let occ = store.occurrences_in_range("2026-12-28", "2027-01-10").unwrap();
        assert_eq!(occ.iter().filter(|o| o.title == "每周复盘").count(), 2);
        assert!(occ.iter().any(|o| o.date == "2027-01-01" && o.title == "元旦聚餐"));
        assert!(occ.iter().all(|o| o.event_id != ""));
        assert!(store.search_events("相机").len() == 1);
        assert!(store.search_events("复盘").len() == 1);
        assert!(store.search_events("").len() == 2);
    }

    #[test]
    fn reminders_fire_once_and_reset_on_change() {
        let (_dir, mut store) = new_store();
        let now = Local::now();
        let today = now.date_naive();
        let mut ev = input("交电费", &today.format("%Y-%m-%d").to_string());
        ev.all_day = true;
        ev.remind = "at".into();
        let saved = store.save_event(ev).unwrap();
        let hits = store.due_reminders();
        // 若当前时间早于 09:00 则尚未到期
        if now.time() < chrono::NaiveTime::from_hms_opt(9, 0, 0).unwrap() {
            assert!(hits.is_empty());
        } else {
            assert_eq!(hits.len(), 1);
            assert_eq!(hits[0].title, "交电费");
            assert!(store.due_reminders().is_empty());
        }
        // 改时间重置提醒
        let mut upd = input("交电费", &(today + chrono::Duration::days(1)).format("%Y-%m-%d").to_string());
        upd.id = Some(saved.id.clone());
        upd.all_day = true;
        upd.remind = "at".into();
        let updated = store.save_event(upd).unwrap();
        assert!(updated.reminded_keys.is_empty());
        assert!(store.get_event(&saved.id).unwrap().reminded_keys.is_empty());
    }

    #[test]
    fn ics_uid_dedupe_and_single_export() {
        let (_dir, mut store) = new_store();
        let ics = "BEGIN:VCALENDAR\r\nVERSION:2.0\r\nBEGIN:VEVENT\r\nUID:meet-1@example.com\r\nDTSTART:20270105T090000Z\r\nDTEND:20270105T100000Z\r\nSUMMARY:周会\r\nEND:VEVENT\r\nEND:VCALENDAR\r\n";
        let first = store.import_ics_content(ics).unwrap();
        assert_eq!(first.imported, 1);
        assert_eq!(first.skipped, 0);
        // 同一 UID 再次导入应跳过
        let second = store.import_ics_content(ics).unwrap();
        assert_eq!(second.imported, 0);
        assert_eq!(second.skipped, 1);
        assert_eq!(store.events_file.events.len(), 1);
        assert_eq!(store.events_file.events[0].source_uid, "meet-1@example.com");

        let id = store.events_file.events[0].id.clone();
        let one = store.export_ics_event(&id).unwrap();
        assert!(one.contains("BEGIN:VEVENT"));
        assert!(one.contains("SUMMARY:周会"));
        assert!(store.export_ics_event("nope").is_err());
    }

    #[test]
    fn settings_dnd_and_work_hours_normalized() {
        let (_dir, mut store) = new_store();
        let saved = store
            .update_settings(Settings {
                week_work_only: true,
                remind_sound: "chime".into(),
                dnd_start: " 22:5 ".into(),
                dnd_end: "8:00".into(),
                ..Default::default()
            })
            .unwrap();
        assert!(saved.week_work_only);
        assert_eq!(saved.remind_sound, "chime");
        // 起止相同或非法时清空
        let cleared = store
            .update_settings(Settings { dnd_start: "22:00".into(), dnd_end: "22:00".into(), ..saved.clone() })
            .unwrap();
        assert!(cleared.dnd_start.is_empty() && cleared.dnd_end.is_empty());
        let fallback = store
            .update_settings(Settings { remind_sound: "weird".into(), ..cleared.clone() })
            .unwrap();
        assert_eq!(fallback.remind_sound, "beep");
    }

    #[test]
    fn backup_rotation_and_export_import() {
        let (dir, mut store) = new_store();
        let mut ev = input("备份测试", "2026-12-31");
        ev.notes = "内容".into();
        store.save_event(ev).unwrap();
        store.update_settings(Settings { backup_keep: 2, ..Default::default() }).unwrap();
        let p1 = store.create_backup().unwrap();
        std::thread::sleep(std::time::Duration::from_millis(5));
        let p2 = store.create_backup().unwrap();
        std::thread::sleep(std::time::Duration::from_millis(5));
        let p3 = store.create_backup().unwrap();
        assert!(!p1.exists());
        assert!(p2.exists() && p3.exists());
        assert_eq!(store.backup_files().len(), 2);

        let export = dir.path().join("export.zip");
        store.export_zip(&export).unwrap();
        let dir2 = tempdir().unwrap();
        let mut store2 = Store::load_at(dir2.path().to_path_buf(), Some(dir2.path().to_path_buf()));
        let res = store2.import_path(&export).unwrap();
        assert_eq!(res.imported, 1);
        assert_eq!(store2.list_events()[0].title, "备份测试");
        assert_eq!(store2.list_events()[0].notes, "内容");

        store2.clear_backups().unwrap();
        assert_eq!(store2.backup_files().len(), 0);
    }

    #[test]
    fn ics_import_export_roundtrip() {
        let (_dir, mut store) = new_store();
        let mut ev = input("项目评审", "2026-12-31");
        ev.notes = "带材料\n二楼会议室".into();
        ev.repeat = "weekly".into();
        ev.repeat_until = Some("2027-02-28".into());
        ev.remind = "15".into();
        ev.color = "green".into();
        store.save_event(ev).unwrap();
        let text = store.export_ics_text();
        assert!(text.contains("BEGIN:VEVENT"));
        assert!(text.contains("RRULE:FREQ=WEEKLY"));
        assert!(text.contains("BEGIN:VALARM"));

        let dir2 = tempdir().unwrap();
        let mut store2 = Store::load_at(dir2.path().to_path_buf(), Some(dir2.path().to_path_buf()));
        let res = store2.import_ics_content(&text).unwrap();
        assert_eq!(res.imported, 1);
        assert_eq!(res.skipped, 0);
        let e = &store2.list_events()[0];
        assert_eq!(e.title, "项目评审");
        assert_eq!(e.notes, "带材料\n二楼会议室");
        assert_eq!(e.repeat, "weekly");
        assert_eq!(e.remind, "15");
        assert_eq!(e.color, "green");
        // 导入后事件可见
        let occ = store2.occurrences_in_range("2026-12-28", "2027-01-10").unwrap();
        assert_eq!(occ.len(), 2);
    }

    #[test]
    fn exdate_exception_and_single_override() {
        let (_dir, mut store) = new_store();
        let mut series = input("每周复盘", "2026-12-31");
        series.repeat = "weekly".into();
        series.repeat_until = Some("2027-01-31".into());
        let saved = store.save_event(series).unwrap();
        // 只删这一次：把 2027-01-07 加进 exdates
        let mut upd = input("每周复盘", "2026-12-31");
        upd.id = Some(saved.id.clone());
        upd.repeat = "weekly".into();
        upd.repeat_until = Some("2027-01-31".into());
        upd.exdates = vec!["2027-01-07".into()];
        let updated = store.save_event(upd).unwrap();
        assert_eq!(updated.exdates, vec!["2027-01-07"]);
        let occ = store.occurrences_in_range("2026-12-28", "2027-01-20").unwrap();
        let dates: Vec<String> = occ.iter().map(|o| o.date.clone()).collect();
        assert_eq!(dates, vec!["2026-12-31", "2027-01-14"]);
        // 只改这一次：另建一条 2027-01-07 的一次性事件
        let mut single = input("每周复盘（改期）", "2027-01-07");
        single.start_time = "15:00".into();
        single.end_time = "16:00".into();
        store.save_event(single).unwrap();
        let occ = store.occurrences_in_range("2026-12-28", "2027-01-20").unwrap();
        let day7: Vec<&Occurrence> = occ.iter().filter(|o| o.date == "2027-01-07").collect();
        assert_eq!(day7.len(), 1);
        assert_eq!(day7[0].title, "每周复盘（改期）");
        assert!(!day7[0].recurring);
    }

    #[test]
    fn multiple_reminders_fire_per_offset() {
        let (_dir, mut store) = new_store();
        let now = Local::now();
        let today = now.date_naive();
        let mut ev = input("交材料", &today.format("%Y-%m-%d").to_string());
        ev.all_day = true;
        ev.remind = "none".into();
        ev.reminders = vec![0, 15, 30, 15];
        let saved = store.save_event(ev).unwrap();
        assert_eq!(saved.reminders, vec![0, 15, 30]);
        assert_eq!(saved.remind, "30");
        let start = crate::recurrence::local_datetime(today, 9 * 60);
        let expected = [0u32, 15, 30]
            .iter()
            .filter(|off| start - chrono::Duration::minutes(**off as i64) <= now)
            .count();
        let hits = store.due_reminders();
        assert_eq!(hits.len(), expected);
        assert!(hits.iter().all(|h| h.key.contains('@')));
        // 已经提醒过的不会重复弹
        assert!(store.due_reminders().is_empty());
        // 旧的单提醒数据（只有 remind 字段）依然生效
        let mut old = input("旧提醒", &today.format("%Y-%m-%d").to_string());
        old.all_day = true;
        old.remind = "at".into();
        store.save_event(old).unwrap();
        let hits2 = store.due_reminders();
        if now.time() >= chrono::NaiveTime::from_hms_opt(9, 0, 0).unwrap() {
            assert_eq!(hits2.len(), 1);
        }
    }

    #[test]
    fn categories_ai_settings_and_masked_export() {
        let (dir, mut store) = new_store();
        let mut s = Settings::default();
        s.categories = vec![
            Category { name: " 工作 ".into(), color: "blue".into() },
            Category { name: "工作".into(), color: "green".into() },
            Category { name: "".into(), color: "pink".into() },
            Category { name: "生活".into(), color: "not-a-color".into() },
        ];
        s.ai.base_url = " https://example.com/v1/ ".into();
        s.ai.model = " custom ".into();
        s.ai.api_key = "sk-secret-key".into();
        s.ai.mode = "precise".into();
        let saved = store.update_settings(s).unwrap();
        assert_eq!(saved.categories.len(), 2);
        assert_eq!(saved.categories[0].name, "工作");
        assert_eq!(saved.categories[0].color, "blue");
        assert_eq!(saved.categories[1].color, "orange");
        assert_eq!(saved.ai.base_url, "https://example.com/v1");
        assert_eq!(saved.ai.model, "custom");
        assert_eq!(saved.ai.mode, "precise");
        // 非法模式回退标准
        let mut bad_mode = Settings::default();
        bad_mode.ai.mode = "turbo".into();
        assert_eq!(store.update_settings(bad_mode).unwrap().ai.mode, "standard");
        // 恢复导出用的设置
        store.update_settings(Settings { ai: saved.ai.clone(), ..Default::default() }).unwrap();

        // 校验
        let mut bad = Settings { ai: AiSettings { base_url: "ftp://x".into(), ..Default::default() }, ..Default::default() };
        assert!(store.update_settings(bad.clone()).is_err());
        let err = store
            .update_settings(Settings {
                ai: AiSettings { base_url: "http://example.com/v1".into(), ..Default::default() },
                ..Default::default()
            })
            .unwrap_err();
        assert!(err.contains("接口地址需使用 https://"), "err={err}");
        // 本机调试允许 http://localhost 和 http://127.0.0.1（可带端口 / 路径）
        for ok_url in [
            "http://localhost",
            "http://localhost:8080/v1",
            "http://127.0.0.1:11434/v1",
            "https://example.com/v1",
            "",
        ] {
            assert!(Store::valid_ai_base_url(ok_url), "url={ok_url}");
            let saved = store
                .update_settings(Settings {
                    ai: AiSettings { base_url: ok_url.into(), ..Default::default() },
                    ..Default::default()
                })
                .unwrap();
            assert_eq!(saved.ai.base_url, ok_url.trim_end_matches('/'));
        }
        for bad_url in ["http://example.com", "http://localhost.evil.com/v1", "http://127.0.0.1.evil.com", "ftp://x"] {
            assert!(!Store::valid_ai_base_url(bad_url), "url={bad_url}");
        }
        bad.ai = AiSettings { base_url: "https://ok".into(), model: "m".repeat(61), ..Default::default() };
        assert!(store.update_settings(bad).is_err());
        let err = store
            .update_settings(Settings {
                ai: AiSettings { base_url: "https://ok".into(), api_key: "k".repeat(201), ..Default::default() },
                ..Default::default()
            })
            .unwrap_err();
        assert!(err.contains("密钥太长"), "err={err}");
        store.update_settings(Settings { ai: saved.ai.clone(), ..Default::default() }).unwrap();
        let mut too_many = Settings::default();
        too_many.categories = (0..13).map(|i| Category { name: format!("分类{i}"), color: "blue".into() }).collect();
        assert!(store.update_settings(too_many).is_err());

        // 事件分类保存
        let mut ev = input("带分类", "2026-12-31");
        ev.category = "工作".into();
        let saved_ev = store.save_event(ev).unwrap();
        assert_eq!(saved_ev.category, "工作");

        // 备份和导出都不带 AI 密钥，但带上分类
        let backup = store.create_backup().unwrap();
        let export = dir.path().join("export.zip");
        store.export_zip(&export).unwrap();
        for path in [&backup, &export] {
            let file = fs::File::open(path).unwrap();
            let mut archive = zip::ZipArchive::new(file).unwrap();
            let mut raw = String::new();
            archive.by_name("settings.json").unwrap().read_to_string(&mut raw).unwrap();
            assert!(!raw.contains("sk-secret-key"), "导出不应包含密钥");
            assert!(raw.contains("工作"));
            assert!(raw.contains("example.com/v1"));
            assert!(raw.contains("\"mode\": \"precise\""), "导出应保留模式");
        }

        // 导入：密钥为空沿用本机密钥；分类一起导入
        let dir2 = tempdir().unwrap();
        let mut store2 = Store::load_at(dir2.path().to_path_buf(), Some(dir2.path().to_path_buf()));
        store2.update_settings(Settings { ai: AiSettings { api_key: "local-key".into(), ..Default::default() }, ..Default::default() }).unwrap();
        store2.import_path(&export).unwrap();
        assert_eq!(store2.settings.ai.api_key, "local-key");
        assert_eq!(store2.settings.categories[0].name, "工作");
        assert_eq!(store2.settings.ai.base_url, "https://example.com/v1");
        assert_eq!(store2.list_events()[0].category, "工作");
    }

    #[test]
    fn ai_history_persists_caps_and_restores_events() {
        let (dir, mut store) = new_store();
        for i in 0..105 {
            store
                .add_ai_history(AiHistoryEntry {
                    id: format!("h-{i}"),
                    at: format!("2027-01-01 00:00:{i:02}"),
                    instruction: "x".into(),
                    ..Default::default()
                })
                .unwrap();
        }
        let list = store.list_ai_history();
        assert_eq!(list.len(), MAX_AI_HISTORY);
        assert_eq!(list[0].id, "h-104");
        assert!(store.ai_history_path().is_file());
        store.mark_ai_history_undone("h-104", "已撤回 1 项操作").unwrap();
        assert!(store.mark_ai_history_undone("missing", "x").is_err());

        let reloaded = Store::load_at(dir.path().to_path_buf(), Some(dir.path().to_path_buf()));
        let entry = reloaded.list_ai_history().into_iter().find(|e| e.id == "h-104").unwrap();
        assert!(entry.undone);
        assert_eq!(entry.undo_note, "已撤回 1 项操作");

        // 导出包含 ai-history.json（不带密钥）
        let export = dir.path().join("export.zip");
        store.export_zip(&export).unwrap();
        let file = fs::File::open(&export).unwrap();
        let mut archive = zip::ZipArchive::new(file).unwrap();
        assert!(archive.by_name("ai-history.json").is_ok());

        // 还原删除前的事件，保留原 id
        let ev = store.save_event(input("撤回测试", "2027-01-05")).unwrap();
        let snap = EventInput {
            id: Some(ev.id.clone()),
            title: ev.title.clone(),
            date: ev.date.clone(),
            all_day: false,
            start_time: ev.start_time.clone(),
            end_time: ev.end_time.clone(),
            notes: ev.notes.clone(),
            color: ev.color.clone(),
            remind: ev.remind.clone(),
            repeat: ev.repeat.clone(),
            repeat_interval: Some(ev.repeat_interval),
            repeat_until: None,
            repeat_count: None,
            byday: Vec::new(),
            category: String::new(),
            reminders: Vec::new(),
            exdates: Vec::new(),
            rdates: Vec::new(),
        };
        store.delete_event(&ev.id).unwrap();
        let restored = store.restore_event(snap).unwrap();
        assert_eq!(restored.id, ev.id);
        assert!(store.get_event(&ev.id).is_ok());
    }

    #[test]
    fn data_dir_move_and_usage() {
        let (dir, mut store) = new_store();
        store.save_event(input("移动测试", "2026-12-31")).unwrap();
        let target = dir.path().join("new-data");
        let s = store.set_data_dir(&target.to_string_lossy()).unwrap();
        assert_eq!(s.data_dir, target.to_string_lossy());
        assert!(target.join("events.json").is_file());
        assert!(target.join("holidays.json").is_file());
        assert_eq!(store.list_events().len(), 1);
        let usage = store.data_usage();
        assert_eq!(usage.event_count, 1);
        assert!(usage.data_bytes > 0);
    }
}
