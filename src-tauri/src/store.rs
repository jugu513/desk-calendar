use crate::holidays;
use crate::ics;
use crate::models::*;
use crate::paths;
use crate::recurrence::{
    expand_event_dates, format_local_rfc3339, format_minutes, normalize_time, occurrence_key, parse_date,
    parse_time, remind_at,
};
use chrono::{DateTime, Local, NaiveDate, SecondsFormat};
use serde::de::DeserializeOwned;
use serde::Serialize;
use std::fs;
use std::io::{Read, Write};
use std::path::{Path, PathBuf};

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

fn clean_byday(days: &[String]) -> Vec<String> {
    let mut out: Vec<String> = Vec::new();
    for d in days {
        let code = d.trim().to_uppercase();
        if matches!(code.as_str(), "MO" | "TU" | "WE" | "TH" | "FR" | "SA" | "SU") && !out.contains(&code) {
            out.push(code);
        }
    }
    out
}

fn schedule_changed(a: &Event, b: &Event) -> bool {
    a.date != b.date
        || a.all_day != b.all_day
        || a.start_time != b.start_time
        || a.end_time != b.end_time
        || a.remind != b.remind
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

pub struct Store {
    pub root_dir: PathBuf,
    pub data_dir: PathBuf,
    pub settings: Settings,
    pub events_file: EventFile,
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
        let _ = holidays::ensure_holidays(&data_dir);
        Store {
            root_dir,
            data_dir,
            settings,
            events_file,
        }
    }

    pub fn events_path(&self) -> PathBuf {
        self.data_dir.join("events.json")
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
            if !self.events_file.events.iter().all(|e| e.id != cand) {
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
        let remind = valid_remind(&input.remind);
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
        let byday = if repeat == "weekly" { clean_byday(&input.byday) } else { Vec::new() };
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
        let remind_at_str = if event.remind == "none" {
            None
        } else {
            remind_at(event, date).map(format_local_rfc3339)
        };
        Occurrence {
            event_id: event.id.clone(),
            date: date.format("%Y-%m-%d").to_string(),
            start_time: if event.all_day { String::new() } else { normalize_time(&event.start_time) },
            end_time: if event.all_day { String::new() } else { normalize_time(&event.end_time) },
            all_day: event.all_day,
            title: event.title.clone(),
            notes: event.notes.clone(),
            color: event.color.clone(),
            remind: event.remind.clone(),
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

    pub fn due_reminders(&mut self) -> Vec<ReminderHit> {
        let now = Local::now();
        let today = now.date_naive();
        let from = today - chrono::Duration::days(1);
        let to = today + chrono::Duration::days(2);
        let mut hits: Vec<ReminderHit> = Vec::new();
        let mut changed = false;
        for ev in self.events_file.events.iter_mut() {
            if ev.remind == "none" {
                continue;
            }
            let dates = expand_event_dates(ev, from, to, 100);
            let mut fired: Vec<String> = Vec::new();
            for d in dates {
                let key = occurrence_key(ev, d);
                if ev.reminded_keys.contains(&key) || fired.contains(&key) {
                    continue;
                }
                let Some(ra) = remind_at(ev, d) else {
                    continue;
                };
                if ra > now {
                    continue;
                }
                let occ_start = crate::recurrence::occurrence_start(ev, d);
                if occ_start < now - chrono::Duration::hours(24) {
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
        hits.sort_by(|a, b| a.date.cmp(&b.date).then_with(|| a.time.cmp(&b.time)));
        hits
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
        s.hotkey_toggle_calendar = s.hotkey_toggle_calendar.trim().to_string();
        if s.hotkey_toggle_calendar.is_empty() {
            return Err("热键不能为空".into());
        }
        self.settings = s;
        self.save_settings_file()?;
        Ok(self.settings.clone())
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
        for name in ["events.json", "holidays.json", "backups"] {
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
        let holidays_path = holidays::holidays_path(&self.data_dir);
        if holidays_path.is_file() {
            Self::zip_add_file(zw, "holidays.json", &holidays_path)?;
        } else {
            let sample = holidays::sample_holidays();
            let data = serde_json::to_vec_pretty(&sample).map_err(|e| format!("序列化失败: {e}"))?;
            Self::zip_add_bytes(zw, "holidays.json", &data)?;
        }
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
            Self::zip_add_file(&mut zw, "settings.json", &self.root_dir.join("settings.json"))?;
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
        ev.remind = valid_remind(&ev.remind);
        ev.repeat = valid_repeat(&ev.repeat);
        ev.repeat_interval = ev.repeat_interval.clamp(1, 1000);
        if ev.repeat == "none" {
            ev.repeat_until = None;
            ev.repeat_count = None;
            ev.byday.clear();
        } else if ev.repeat != "weekly" {
            ev.byday.clear();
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
        self.save_events_file()?;
        Ok(ImportResult { imported, skipped })
    }

    pub fn import_ics_content(&mut self, content: &str) -> Result<ImportResult, String> {
        let (events, skipped) = ics::parse_ics(content)?;
        let mut imported = 0usize;
        for ev in events {
            if self.import_event(ev) {
                imported += 1;
            }
        }
        self.save_events_file()?;
        Ok(ImportResult { imported, skipped })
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
