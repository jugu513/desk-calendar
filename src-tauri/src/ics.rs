use crate::models::{valid_color, Event, DEFAULT_COLOR, MAX_REMINDER_MINUTES};
use crate::recurrence::{
    effective_start_minutes, end_minutes, event_reminder_offsets, format_minutes, legacy_remind_from_offsets,
    local_datetime, parse_byday_token, parse_date, parse_time,
};
use chrono::{Local, NaiveDate, NaiveDateTime, TimeZone, Timelike, Utc};
use chrono_tz::Tz;
use icalendar::{Alarm, Calendar, CalendarDateTime, Component, DatePerhapsTime, Event as ICalEvent, Property};

fn resolve_tz(tzid: &str) -> Option<Tz> {
    let raw = tzid.trim().trim_matches('"');
    if let Ok(tz) = raw.parse::<Tz>() {
        return Some(tz);
    }
    let win = match raw {
        "China Standard Time" => Some("Asia/Shanghai"),
        "Tokyo Standard Time" => Some("Asia/Tokyo"),
        "Eastern Standard Time" => Some("America/New_York"),
        "Pacific Standard Time" => Some("America/Los_Angeles"),
        "UTC" | "GMT Standard Time" | "Coordinated Universal Time" => Some("UTC"),
        _ => None,
    };
    if let Some(w) = win {
        if let Ok(tz) = w.parse::<Tz>() {
            return Some(tz);
        }
    }
    // 处理 /freeassociation.sourceforge.net/Tzfile/Asia/Shanghai 这类前缀
    let parts: Vec<&str> = raw.split('/').filter(|s| !s.is_empty()).collect();
    for i in 0..parts.len() {
        let cand = parts[i..].join("/");
        if let Ok(tz) = cand.parse::<Tz>() {
            return Some(tz);
        }
    }
    None
}

/// 解析 DTSTART/DTEND：返回 (本地日期, 可选 HH:MM)。全天事件返回 None 时间。
fn parse_dt_prop(prop: &Property) -> Option<(NaiveDate, Option<String>)> {
    let fmt_hm = |h: u32, m: u32| Some(format!("{:02}:{:02}", h, m));
    match DatePerhapsTime::from_property(prop)? {
        DatePerhapsTime::Date(d) => Some((d, None)),
        DatePerhapsTime::DateTime(CalendarDateTime::Floating(ndt)) => {
            Some((ndt.date(), fmt_hm(ndt.hour(), ndt.minute())))
        }
        DatePerhapsTime::DateTime(CalendarDateTime::Utc(dt)) => {
            let l = dt.with_timezone(&Local);
            Some((l.date_naive(), fmt_hm(l.hour(), l.minute())))
        }
        DatePerhapsTime::DateTime(CalendarDateTime::WithTimezone { date_time, tzid }) => {
            let local = resolve_tz(&tzid)
                .and_then(|tz| tz.from_local_datetime(&date_time).earliest())
                .map(|x| x.with_timezone(&Local))
                .unwrap_or_else(|| {
                    Local
                        .from_local_datetime(&date_time)
                        .earliest()
                        .unwrap_or_else(|| Local.from_utc_datetime(&date_time))
                });
            Some((local.date_naive(), fmt_hm(local.hour(), local.minute())))
        }
    }
}

/// ISO 8601 时长转分钟（例如 PT15M、-P1D、PT1H30M）。
fn parse_iso_duration_minutes(s: &str) -> Option<i64> {
    let t = s.trim();
    let (sign, rest) = if let Some(r) = t.strip_prefix('-') {
        (-1i64, r)
    } else if let Some(r) = t.strip_prefix('+') {
        (1, r)
    } else {
        (1, t)
    };
    let rest = rest.strip_prefix('P')?;
    let mut total_secs = 0i64;
    let mut num = String::new();
    let mut in_time = false;
    for ch in rest.chars() {
        match ch {
            'T' => in_time = true,
            'W' => {
                let n: i64 = num.parse().ok()?;
                total_secs += n * 7 * 86400;
                num.clear();
            }
            'D' => {
                let n: i64 = num.parse().ok()?;
                total_secs += n * 86400;
                num.clear();
            }
            'H' if in_time => {
                let n: i64 = num.parse().ok()?;
                total_secs += n * 3600;
                num.clear();
            }
            'M' if in_time => {
                let n: i64 = num.parse().ok()?;
                total_secs += n * 60;
                num.clear();
            }
            'S' if in_time => {
                let n: f64 = num.parse().ok()?;
                total_secs += n.round() as i64;
                num.clear();
            }
            c if c.is_ascii_digit() || c == '.' => num.push(c),
            _ => return None,
        }
    }
    Some(sign * (total_secs / 60))
}

fn parse_until_date(raw: &str) -> Option<NaiveDate> {
    let s = raw.trim();
    if let Some(dt) = s.strip_suffix('Z') {
        if dt.len() >= 15 {
            if let Ok(ndt) = NaiveDateTime::parse_from_str(dt, "%Y%m%dT%H%M%S") {
                return Some(Utc.from_utc_datetime(&ndt).with_timezone(&Local).date_naive());
            }
        }
    }
    s.get(..8).and_then(|d| NaiveDate::parse_from_str(d, "%Y%m%d").ok())
}

#[derive(Debug)]
struct ParsedRrule {
    repeat: String,
    interval: u32,
    byday: Vec<String>,
    until: Option<String>,
    count: Option<u32>,
}

impl Default for ParsedRrule {
    fn default() -> Self {
        Self {
            repeat: "none".into(),
            interval: 1,
            byday: Vec::new(),
            until: None,
            count: None,
        }
    }
}

fn parse_rrule(raw: &str) -> ParsedRrule {
    let mut out = ParsedRrule {
        repeat: "none".into(),
        interval: 1,
        ..Default::default()
    };
    let mut freq = String::new();
    for part in raw.split(';') {
        let Some((k, v)) = part.split_once('=') else {
            continue;
        };
        let key = k.trim().to_uppercase();
        let val = v.trim();
        match key.as_str() {
            "FREQ" => freq = val.to_uppercase(),
            "INTERVAL" => {
                if let Ok(n) = val.parse::<u32>() {
                    out.interval = n.clamp(1, 1000);
                }
            }
            "BYDAY" => {
                let mut days = Vec::new();
                for item in val.split(',') {
                    let code = item.trim().to_uppercase();
                    // 支持普通星期（MO）和带序数的写法（2TU、-1FR）
                    if parse_byday_token(&code).is_none() {
                        continue;
                    }
                    if !days.contains(&code) {
                        days.push(code);
                    }
                }
                out.byday = days;
            }
            "UNTIL" => {
                if let Some(d) = parse_until_date(val) {
                    out.until = Some(d.format("%Y-%m-%d").to_string());
                }
            }
            "COUNT" => {
                if let Ok(n) = val.parse::<u32>() {
                    if n > 0 {
                        out.count = Some(n);
                    }
                }
            }
            _ => {}
        }
    }
    out.repeat = match freq.as_str() {
        "DAILY" => "daily".into(),
        "WEEKLY" => "weekly".into(),
        "MONTHLY" => "monthly".into(),
        "YEARLY" => "yearly".into(),
        _ => "none".into(),
    };
    if out.repeat == "none" {
        out.byday.clear();
        out.until = None;
        out.count = None;
    } else if out.repeat == "weekly" {
        // 每周重复只保留不带序数的星期
        out.byday
            .retain(|c| parse_byday_token(c).map(|b| b.ordinal.is_none()).unwrap_or(false));
    }
    out
}

fn map_color(raw: Option<&str>) -> String {
    let Some(s) = raw else {
        return DEFAULT_COLOR.to_string();
    };
    let l = s.to_lowercase();
    let key = if l.contains("red") || l.contains("crimson") || l.contains("ff0000") {
        "pink"
    } else if l.contains("yellow") || l.contains("ffff00") {
        "yellow"
    } else if l.contains("green") || l.contains("00ff00") || l.contains("00a") {
        "green"
    } else if l.contains("blue") || l.contains("0000ff") {
        "blue"
    } else if l.contains("purple") || l.contains("violet") {
        "purple"
    } else if l.contains("pink") || l.contains("ffc0cb") {
        "pink"
    } else if l.contains("gray") || l.contains("grey") {
        "gray"
    } else if l.contains("orange") || l.contains("ffa500") {
        "orange"
    } else {
        DEFAULT_COLOR
    };
    valid_color(key)
}

/// 解析 EXDATE / RDATE 这类多值日期属性（可以有多行，也可以一行逗号分隔）。
fn parse_multi_dates(event: &ICalEvent, key: &str) -> Vec<NaiveDate> {
    let mut out: Vec<NaiveDate> = Vec::new();
    let Some(props) = event.multi_properties().get(key) else {
        return out;
    };
    for prop in props {
        for token in prop.value().split(',') {
            let t = token.trim();
            if t.is_empty() {
                continue;
            }
            let mut single = Property::new(prop.key(), t);
            for p in prop.params().values() {
                single.add_parameter(p.key(), p.value());
            }
            if let Some((d, _)) = parse_dt_prop(&single) {
                if !out.contains(&d) {
                    out.push(d);
                }
            }
        }
    }
    out.sort();
    out
}

fn parse_vevent(event: &ICalEvent, idx: usize) -> Option<Event> {
    let start_prop = event.properties().get("DTSTART")?;
    let (start_date, start_hm) = parse_dt_prop(start_prop)?;
    let all_day = start_hm.is_none();
    let start_time = start_hm.unwrap_or_default();
    let title = event
        .property_value("SUMMARY")
        .map(|s| s.trim().to_string())
        .filter(|s| !s.is_empty())
        .unwrap_or_else(|| "未命名事件".into());
    let notes = event.property_value("DESCRIPTION").unwrap_or("").trim().to_string();
    let color = map_color(
        event
            .property_value("COLOR")
            .or_else(|| event.property_value("X-APPLE-CALENDAR-COLOR")),
    );

    let mut end_time = String::new();
    if !all_day {
        let start_min = parse_time(&start_time).unwrap_or(9 * 60);
        if let Some(end_prop) = event.properties().get("DTEND") {
            if let Some((end_date, end_hm)) = parse_dt_prop(end_prop) {
                if let Some(hm) = end_hm {
                    let end_min = parse_time(&hm).unwrap_or(start_min);
                    if end_date > start_date {
                        if end_min <= start_min {
                            end_time = hm;
                        } else {
                            end_time = "23:59".into();
                        }
                    } else if end_min > start_min {
                        end_time = hm;
                    }
                }
            }
        } else if let Some(dur) = event.property_value("DURATION") {
            if let Some(mins) = parse_iso_duration_minutes(dur) {
                let end_min = start_min as i64 + mins.max(0);
                end_time = if end_min >= 24 * 60 { "23:59".into() } else { format_minutes(end_min as u32) };
            }
        }
        if end_time.is_empty() {
            let end_min = start_min + 60;
            end_time = if end_min >= 24 * 60 { "23:59".into() } else { format_minutes(end_min) };
        }
    }

    let rrule = event
        .property_value("RRULE")
        .map(parse_rrule)
        .unwrap_or_default();

    let mut reminders: Vec<u32> = Vec::new();
    for child in event.components() {
        if child.component_kind() == "VALARM" {
            if let Some(trig) = child.property_value("TRIGGER") {
                if let Some(mins) = parse_iso_duration_minutes(trig) {
                    if mins <= 0 {
                        let off = (-mins).min(MAX_REMINDER_MINUTES as i64) as u32;
                        reminders.push(off);
                    }
                }
            }
        }
    }
    reminders.sort_unstable();
    reminders.dedup();
    let remind = legacy_remind_from_offsets(&reminders);

    let exdates: Vec<String> = parse_multi_dates(event, "EXDATE")
        .into_iter()
        .map(|d| d.format("%Y-%m-%d").to_string())
        .collect();
    let rdates: Vec<String> = parse_multi_dates(event, "RDATE")
        .into_iter()
        .map(|d| d.format("%Y-%m-%d").to_string())
        .collect();

    Some(Event {
        id: format!("imp-{}-{}", Local::now().format("%Y%m%d-%H%M%S"), idx),
        title,
        date: start_date.format("%Y-%m-%d").to_string(),
        all_day,
        start_time,
        end_time,
        notes,
        color,
        remind,
        repeat: rrule.repeat,
        repeat_interval: rrule.interval,
        repeat_until: rrule.until,
        repeat_count: rrule.count,
        byday: rrule.byday,
        category: String::new(),
        reminders,
        exdates,
        rdates,
        source_uid: event.property_value("UID").unwrap_or("").trim().to_string(),
        reminded_keys: Vec::new(),
        created_at: String::new(),
        updated_at: String::new(),
    })
}

/// 解析 ICS 内容，返回事件列表和跳过数量。
pub fn parse_ics(content: &str) -> Result<(Vec<Event>, usize), String> {
    let calendar: Calendar = content
        .parse()
        .map_err(|e| format!("不是有效的 ICS 文件：{e}"))?;
    let mut events = Vec::new();
    let mut skipped = 0usize;
    for comp in &calendar.components {
        let Some(event) = comp.as_event() else {
            continue;
        };
        match parse_vevent(event, events.len() + 1) {
            Some(ev) => events.push(ev),
            None => skipped += 1,
        }
    }
    Ok((events, skipped))
}

fn event_to_ical(ev: &Event) -> Option<ICalEvent> {
    let date = parse_date(&ev.date).ok()?;
    let title = if ev.title.trim().is_empty() { "未命名事件" } else { ev.title.trim() };
    let mut e = ICalEvent::new();
    e.uid(&format!("{}@deskcalendar", ev.id));
    e.add_property("DTSTAMP", Utc::now().format("%Y%m%dT%H%M%SZ").to_string());
    if ev.all_day {
        let mut p = Property::new("DTSTART", date.format("%Y%m%d").to_string());
        p.add_parameter("VALUE", "DATE");
        e.append_property(p);
        let mut p2 = Property::new("DTEND", (date + chrono::Duration::days(1)).format("%Y%m%d").to_string());
        p2.add_parameter("VALUE", "DATE");
        e.append_property(p2);
    } else {
        let start = local_datetime(date, effective_start_minutes(ev)).with_timezone(&Utc);
        let end = local_datetime(date, end_minutes(ev)).with_timezone(&Utc);
        e.add_property("DTSTART", start.format("%Y%m%dT%H%M%SZ").to_string());
        e.add_property("DTEND", end.format("%Y%m%dT%H%M%SZ").to_string());
    }
    e.summary(title);
    if !ev.notes.trim().is_empty() {
        e.description(ev.notes.trim());
    }
    e.add_property("COLOR", valid_color(&ev.color));
    if ev.repeat != "none" {
        let mut parts = vec![format!("FREQ={}", ev.repeat.to_uppercase())];
        if ev.repeat_interval > 1 {
            parts.push(format!("INTERVAL={}", ev.repeat_interval));
        }
        if !ev.byday.is_empty() {
            let days: Vec<String> = ev.byday.iter().map(|s| s.trim().to_uppercase()).collect();
            parts.push(format!("BYDAY={}", days.join(",")));
        }
        if let Some(c) = ev.repeat_count {
            if c > 0 {
                parts.push(format!("COUNT={c}"));
            }
        } else if let Some(u) = ev.repeat_until.as_deref().and_then(|s| parse_date(s).ok()) {
            let end_local = local_datetime(u, 23 * 60 + 59).with_timezone(&Utc);
            parts.push(format!("UNTIL={}", end_local.format("%Y%m%dT%H%M%SZ")));
        }
        e.add_property("RRULE", parts.join(";"));
    }
    let date_values = |list: &[String], all_day: bool| -> Vec<String> {
        let mut dates: Vec<NaiveDate> = list.iter().filter_map(|s| parse_date(s).ok()).collect();
        dates.sort();
        dates.dedup();
        dates
            .into_iter()
            .map(|d| {
                if all_day {
                    d.format("%Y%m%d").to_string()
                } else {
                    local_datetime(d, effective_start_minutes(ev))
                        .with_timezone(&Utc)
                        .format("%Y%m%dT%H%M%SZ")
                        .to_string()
                }
            })
            .collect()
    };
    let ex_values = date_values(&ev.exdates, ev.all_day);
    if !ex_values.is_empty() {
        if ev.all_day {
            let mut p = Property::new("EXDATE", ex_values.join(","));
            p.add_parameter("VALUE", "DATE");
            e.append_multi_property(p);
        } else {
            e.add_multi_property("EXDATE", &ex_values.join(","));
        }
    }
    let rd_values = date_values(&ev.rdates, ev.all_day);
    if !rd_values.is_empty() {
        if ev.all_day {
            let mut p = Property::new("RDATE", rd_values.join(","));
            p.add_parameter("VALUE", "DATE");
            e.append_multi_property(p);
        } else {
            e.add_multi_property("RDATE", &rd_values.join(","));
        }
    }
    for off in event_reminder_offsets(ev) {
        let alarm = Alarm::display(&format!("{title} 提醒"), chrono::Duration::minutes(-(off as i64)));
        e.append_component(alarm);
    }
    Some(e)
}

/// 把 chrono 的 `-PT900S` 写法换成更常见的 `-PT15M` / `-PT1H` / `-P1D`。
fn pretty_trigger(secs: i64) -> String {
    if secs == 0 {
        return "PT0S".into();
    }
    let sign = if secs < 0 { "-" } else { "" };
    let a = secs.abs();
    if a % 86400 == 0 {
        format!("{sign}P{}D", a / 86400)
    } else if a % 3600 == 0 {
        format!("{sign}PT{}H", a / 3600)
    } else if a % 60 == 0 {
        format!("{sign}PT{}M", a / 60)
    } else {
        format!("{sign}PT{}S", a)
    }
}

fn parse_trigger_secs(raw: &str) -> Option<i64> {
    let s = raw.trim();
    let (sign, rest) = if let Some(r) = s.strip_prefix('-') {
        (-1i64, r)
    } else {
        (1i64, s)
    };
    if rest == "P0D" || rest == "PT0S" || rest == "PT0M" || rest == "P0W" {
        return Some(0);
    }
    let body = rest.strip_prefix("PT")?.strip_suffix('S')?;
    let secs: i64 = body.parse().ok()?;
    Some(sign * secs)
}

fn normalize_triggers(ics: &str) -> String {
    let mut out = String::with_capacity(ics.len() + 64);
    for line in ics.lines() {
        if let Some(rest) = line.strip_prefix("TRIGGER:") {
            if let Some(secs) = parse_trigger_secs(rest) {
                out.push_str(&format!("TRIGGER:{}\r\n", pretty_trigger(secs)));
                continue;
            }
        }
        out.push_str(line);
        out.push_str("\r\n");
    }
    out
}

/// 导出全部事件为 ICS 文本。
pub fn export_ics(events: &[Event]) -> String {
    let mut cal = Calendar::empty();
    cal.append_property(("VERSION", "2.0"));
    cal.append_property(("PRODID", "-//DeskCalendar//桌面日程 0.1.0//EN"));
    cal.append_property(("CALSCALE", "GREGORIAN"));
    cal.append_property(("X-WR-CALNAME", "桌面日程"));
    for ev in events {
        if let Some(ic) = event_to_ical(ev) {
            cal.push(ic);
        }
    }
    normalize_triggers(&cal.to_string())
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::models::Event;
    use crate::recurrence::{occurrence_start, parse_date};

    fn sample_event() -> Event {
        Event {
            id: "ev-1".into(),
            title: "周会, 讨论; 计划".into(),
            date: "2026-12-31".into(),
            all_day: false,
            start_time: "09:30".into(),
            end_time: "10:45".into(),
            notes: "第一行\n第二行，带逗号, 分号;".into(),
            color: "blue".into(),
            remind: "15".into(),
            repeat: "weekly".into(),
            repeat_interval: 2,
            repeat_until: Some("2027-03-31".into()),
            repeat_count: None,
            byday: vec!["TH".into()],
            category: String::new(),
            reminders: Vec::new(),
            exdates: Vec::new(),
            rdates: Vec::new(),
            source_uid: String::new(),
            reminded_keys: Vec::new(),
            created_at: String::new(),
            updated_at: String::new(),
        }
    }

    #[test]
    fn export_contains_required_fields() {
        let ics = export_ics(&[sample_event()]);
        for needle in [
            "BEGIN:VCALENDAR",
            "BEGIN:VEVENT",
            "UID:ev-1@deskcalendar",
            "DTSTAMP:",
            "DTSTART:",
            "DTEND:",
            "SUMMARY:",
            "DESCRIPTION:",
            "RRULE:FREQ=WEEKLY;INTERVAL=2;BYDAY=TH;UNTIL=",
            "BEGIN:VALARM",
            "TRIGGER:-PT15M",
            "END:VEVENT",
            "END:VCALENDAR",
        ] {
            assert!(ics.contains(needle), "缺少 {needle}\n{ics}");
        }
    }

    #[test]
    fn roundtrip_export_import_preserves_fields() {
        let ev = sample_event();
        let ics = export_ics(&[ev.clone()]);
        let (parsed, skipped) = parse_ics(&ics).unwrap();
        assert_eq!(skipped, 0);
        assert_eq!(parsed.len(), 1);
        let p = &parsed[0];
        assert_eq!(p.title, ev.title);
        assert_eq!(p.date, ev.date);
        assert_eq!(p.all_day, ev.all_day);
        assert_eq!(p.start_time, ev.start_time);
        assert_eq!(p.end_time, ev.end_time);
        assert_eq!(p.notes, ev.notes);
        assert_eq!(p.remind, ev.remind);
        assert_eq!(p.repeat, ev.repeat);
        assert_eq!(p.repeat_interval, ev.repeat_interval);
        assert_eq!(p.byday, ev.byday);
        assert_eq!(p.repeat_until.as_deref(), Some("2027-03-31"));
        assert_eq!(p.color, ev.color);
    }

    #[test]
    fn roundtrip_all_day_event() {
        let mut ev = sample_event();
        ev.all_day = true;
        ev.start_time.clear();
        ev.end_time.clear();
        ev.repeat = "none".into();
        ev.repeat_until = None;
        ev.byday.clear();
        ev.remind = "1440".into();
        let ics = export_ics(&[ev.clone()]);
        assert!(ics.contains("DTSTART;VALUE=DATE:20261231"));
        assert!(ics.contains("DTEND;VALUE=DATE:20270101"));
        let (parsed, _) = parse_ics(&ics).unwrap();
        let p = &parsed[0];
        assert!(p.all_day);
        assert_eq!(p.date, "2026-12-31");
        assert_eq!(p.start_time, "");
        assert_eq!(p.remind, "1440");
        assert_eq!(p.repeat, "none");
    }

    #[test]
    fn parse_folded_escaped_and_utc() {
        let ics = "BEGIN:VCALENDAR\r\nVERSION:2.0\r\nPRODID:test\r\nBEGIN:VEVENT\r\nUID:abc@example.com\r\nDTSTAMP:20261201T000000Z\r\nDTSTART:20260701T130000Z\r\nDTEND:20260701T140000Z\r\nSUMMARY:折行的标\r\n 题\\, 带逗号\r\nDESCRIPTION:第一行\\n第二行\\; 分号\r\nRRULE:FREQ=DAILY;INTERVAL=3;COUNT=4\r\nBEGIN:VALARM\r\nACTION:DISPLAY\r\nDESCRIPTION:提醒\r\nTRIGGER:-PT30M\r\nEND:VALARM\r\nEND:VEVENT\r\nEND:VCALENDAR\r\n";
        let (parsed, skipped) = parse_ics(ics).unwrap();
        assert_eq!(skipped, 0);
        let p = &parsed[0];
        assert_eq!(p.title, "折行的标题, 带逗号");
        assert_eq!(p.notes, "第一行\n第二行; 分号");
        assert_eq!(p.repeat, "daily");
        assert_eq!(p.repeat_interval, 3);
        assert_eq!(p.repeat_count, Some(4));
        assert_eq!(p.remind, "30");
        // UTC 13:00 对应的时间点，转回 UTC 应一致
        let d = parse_date(&p.date).unwrap();
        let back = occurrence_start(p, d).with_timezone(&Utc);
        assert_eq!(back, Utc.with_ymd_and_hms(2026, 7, 1, 13, 0, 0).unwrap());
    }

    #[test]
    fn parse_tzid_converts_to_same_instant() {
        let ics = "BEGIN:VCALENDAR\r\nVERSION:2.0\r\nBEGIN:VEVENT\r\nUID:tz@example.com\r\nDTSTART;TZID=America/New_York:20260701T090000\r\nDTEND;TZID=America/New_York:20260701T100000\r\nSUMMARY:纽约上午九点\r\nEND:VEVENT\r\nEND:VCALENDAR\r\n";
        let (parsed, _) = parse_ics(ics).unwrap();
        let p = &parsed[0];
        assert!(!p.all_day);
        let d = parse_date(&p.date).unwrap();
        // 2026-07-01 09:00 EDT = 13:00 UTC
        let back = occurrence_start(p, d).with_timezone(&Utc);
        assert_eq!(back, Utc.with_ymd_and_hms(2026, 7, 1, 13, 0, 0).unwrap());
    }

    #[test]
    fn parse_skips_event_without_dtstart() {
        let ics = "BEGIN:VCALENDAR\r\nVERSION:2.0\r\nBEGIN:VEVENT\r\nSUMMARY:没有开始时间\r\nEND:VEVENT\r\nBEGIN:VEVENT\r\nDTSTART;VALUE=DATE:20260101\r\nSUMMARY:元旦\r\nEND:VEVENT\r\nEND:VCALENDAR\r\n";
        let (parsed, skipped) = parse_ics(ics).unwrap();
        assert_eq!(skipped, 1);
        assert_eq!(parsed.len(), 1);
        assert_eq!(parsed[0].title, "元旦");
        assert_eq!(parsed[0].date, "2026-01-01");
        assert!(parsed[0].all_day);
    }

    #[test]
    fn parse_duration_and_rrule_helpers() {
        assert_eq!(parse_iso_duration_minutes("-PT15M"), Some(-15));
        assert_eq!(parse_iso_duration_minutes("-P1D"), Some(-1440));
        assert_eq!(parse_iso_duration_minutes("PT1H30M"), Some(90));
        assert_eq!(parse_iso_duration_minutes("P0D"), Some(0));
        assert_eq!(pretty_trigger(-900), "-PT15M");
        assert_eq!(pretty_trigger(-86400), "-P1D");
        assert_eq!(pretty_trigger(-3600), "-PT1H");
        assert_eq!(pretty_trigger(0), "PT0S");
        assert_eq!(parse_trigger_secs("-PT900S"), Some(-900));
        assert_eq!(parse_trigger_secs("P0D"), Some(0));
        let r = parse_rrule("FREQ=MONTHLY;INTERVAL=2;UNTIL=20261231");
        assert_eq!(r.repeat, "monthly");
        assert_eq!(r.interval, 2);
        assert_eq!(r.until.as_deref(), Some("2026-12-31"));
        let r2 = parse_rrule("FREQ=WEEKLY;BYDAY=MO,WE,FR;COUNT=10");
        assert_eq!(r2.byday, vec!["MO", "WE", "FR"]);
        assert_eq!(r2.count, Some(10));
        let r3 = parse_rrule("FREQ=MONTHLY;BYDAY=2MO,-1FR");
        assert_eq!(r3.repeat, "monthly");
        assert_eq!(r3.byday, vec!["2MO", "-1FR"]);
        let r4 = parse_rrule("FREQ=WEEKLY;BYDAY=2MO,WE");
        assert_eq!(r4.byday, vec!["WE"]);
        assert_eq!(legacy_remind_from_offsets(&[0]), "at");
        assert_eq!(legacy_remind_from_offsets(&[12]), "15");
        assert_eq!(legacy_remind_from_offsets(&[5000]), "1440");
    }

    #[test]
    fn exdate_and_rdate_roundtrip() {
        let mut ev = sample_event();
        ev.repeat = "daily".into();
        ev.repeat_interval = 1;
        ev.repeat_until = Some("2027-01-05".into());
        ev.byday.clear();
        ev.exdates = vec!["2027-01-02".into()];
        ev.rdates = vec!["2027-01-10".into()];
        let ics = export_ics(&[ev.clone()]);
        assert!(ics.contains("EXDATE:") && ics.contains("RDATE:"), "{ics}");
        let (parsed, skipped) = parse_ics(&ics).unwrap();
        assert_eq!(skipped, 0);
        let p = &parsed[0];
        assert_eq!(p.exdates, vec!["2027-01-02"]);
        assert_eq!(p.rdates, vec!["2027-01-10"]);
        let got: Vec<String> = crate::recurrence::expand_event_dates(
            p,
            parse_date("2027-01-01").unwrap(),
            parse_date("2027-01-12").unwrap(),
            50,
        )
        .into_iter()
        .map(|d| d.format("%Y-%m-%d").to_string())
        .collect();
        assert_eq!(got, vec!["2027-01-01", "2027-01-03", "2027-01-04", "2027-01-05", "2027-01-10"]);

        // 全天事件的 EXDATE / RDATE 用 VALUE=DATE
        let mut all_day = sample_event();
        all_day.all_day = true;
        all_day.start_time.clear();
        all_day.end_time.clear();
        all_day.repeat = "none".into();
        all_day.repeat_until = None;
        all_day.byday.clear();
        all_day.exdates = vec!["2026-12-31".into()];
        all_day.rdates = vec!["2027-01-02".into()];
        let ics2 = export_ics(&[all_day]);
        assert!(ics2.contains("EXDATE;VALUE=DATE:20261231"), "{ics2}");
        assert!(ics2.contains("RDATE;VALUE=DATE:20270102"), "{ics2}");
        let (parsed2, _) = parse_ics(&ics2).unwrap();
        assert_eq!(parsed2[0].exdates, vec!["2026-12-31"]);
        assert_eq!(parsed2[0].rdates, vec!["2027-01-02"]);
    }

    #[test]
    fn import_exdate_rdate_ordinal_byday_and_multiple_alarms() {
        let ics = "BEGIN:VCALENDAR\r\nVERSION:2.0\r\nBEGIN:VEVENT\r\nUID:m@example.com\r\nDTSTART;VALUE=DATE:20260101\r\nRRULE:FREQ=MONTHLY;BYDAY=2TU,-1FR;COUNT=6\r\nEXDATE;VALUE=DATE:20260113,20260210\r\nRDATE;VALUE=DATE:20260220\r\nSUMMARY:月会\r\nBEGIN:VALARM\r\nACTION:DISPLAY\r\nDESCRIPTION:提醒\r\nTRIGGER:-P1D\r\nEND:VALARM\r\nBEGIN:VALARM\r\nACTION:DISPLAY\r\nDESCRIPTION:提醒\r\nTRIGGER:-PT15M\r\nEND:VALARM\r\nEND:VEVENT\r\nEND:VCALENDAR\r\n";
        let (parsed, skipped) = parse_ics(ics).unwrap();
        assert_eq!(skipped, 0);
        let p = &parsed[0];
        assert_eq!(p.repeat, "monthly");
        assert_eq!(p.byday, vec!["2TU", "-1FR"]);
        assert_eq!(p.exdates, vec!["2026-01-13", "2026-02-10"]);
        assert_eq!(p.rdates, vec!["2026-02-20"]);
        assert_eq!(p.reminders, vec![15, 1440]);
        assert_eq!(p.remind, "1440");
    }

    #[test]
    fn vtimezone_and_unknown_tzid_do_not_error() {
        let ics = "BEGIN:VCALENDAR\r\nVERSION:2.0\r\nPRODID:test\r\nBEGIN:VTIMEZONE\r\nTZID:Custom/Beijing\r\nBEGIN:STANDARD\r\nDTSTART:19700101T000000\r\nTZOFFSETFROM:+0800\r\nTZOFFSETTO:+0800\r\nTZNAME:CST\r\nEND:STANDARD\r\nEND:VTIMEZONE\r\nBEGIN:VEVENT\r\nUID:vt@example.com\r\nDTSTART;TZID=Custom/Beijing:20260701T090000\r\nDTEND;TZID=Custom/Beijing:20260701T100000\r\nSUMMARY:自定义时区\r\nEND:VEVENT\r\nBEGIN:VEVENT\r\nUID:vt2@example.com\r\nDTSTART;TZID=Asia/Shanghai:20260701T090000\r\nDTEND;TZID=Asia/Shanghai:20260701T100000\r\nSUMMARY:上海时区\r\nEND:VEVENT\r\nEND:VCALENDAR\r\n";
        let (parsed, skipped) = parse_ics(ics).unwrap();
        assert_eq!(skipped, 0);
        assert_eq!(parsed.len(), 2);
        assert_eq!(parsed[0].title, "自定义时区");
        // 未知 TZID 按本地时间（墙上时间）处理，不报错
        assert_eq!(parsed[0].date, "2026-07-01");
        assert_eq!(parsed[0].start_time, "09:00");
        assert_eq!(parsed[1].title, "上海时区");
        // 上海时间 09:00 等于 UTC 01:00
        let d = parse_date(&parsed[1].date).unwrap();
        let back = occurrence_start(&parsed[1], d).with_timezone(&Utc);
        assert_eq!(back, Utc.with_ymd_and_hms(2026, 7, 1, 1, 0, 0).unwrap());
    }
}
