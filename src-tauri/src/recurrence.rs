use crate::models::Event;
use chrono::{DateTime, Datelike, Local, NaiveDate, NaiveDateTime, NaiveTime, TimeZone};

pub const WEEKDAY_CODES: [&str; 7] = ["MO", "TU", "WE", "TH", "FR", "SA", "SU"];

pub fn parse_date(s: &str) -> Result<NaiveDate, String> {
    NaiveDate::parse_from_str(s.trim(), "%Y-%m-%d").map_err(|_| "日期格式应为 YYYY-MM-DD".to_string())
}

pub fn parse_time(s: &str) -> Option<u32> {
    let t = s.trim();
    if t.is_empty() {
        return None;
    }
    let mut parts = t.split(':');
    let h: u32 = parts.next()?.trim().parse().ok()?;
    let m: u32 = parts.next()?.trim().parse().ok()?;
    if parts.next().is_some() || h > 23 || m > 59 {
        return None;
    }
    Some(h * 60 + m)
}

pub fn format_minutes(minutes: u32) -> String {
    let m = minutes % (24 * 60);
    format!("{:02}:{:02}", m / 60, m % 60)
}

pub fn normalize_time(s: &str) -> String {
    match parse_time(s) {
        Some(m) => format_minutes(m),
        None => String::new(),
    }
}

pub fn effective_start_minutes(ev: &Event) -> u32 {
    if ev.all_day {
        return 9 * 60;
    }
    parse_time(&ev.start_time).unwrap_or(9 * 60)
}

/// 结束时间换算成从当天 0 点起的分钟数；跨天时大于 1440。
pub fn end_minutes(ev: &Event) -> u32 {
    let start = effective_start_minutes(ev);
    if ev.all_day {
        return start + 60;
    }
    match parse_time(&ev.end_time) {
        Some(end) if end > start => end,
        Some(end) if end < start => end + 24 * 60,
        Some(_) => start + 60,
        None => start + 60,
    }
}

pub fn local_datetime(date: NaiveDate, minutes: u32) -> DateTime<Local> {
    let day_offset = (minutes / (24 * 60)) as i64;
    let m = minutes % (24 * 60);
    let d = date + chrono::Duration::days(day_offset);
    let naive = NaiveDateTime::new(d, NaiveTime::from_hms_opt(m / 60, m % 60, 0).unwrap());
    Local
        .from_local_datetime(&naive)
        .earliest()
        .unwrap_or_else(|| Local.from_utc_datetime(&naive))
}

pub fn occurrence_start(event: &Event, date: NaiveDate) -> DateTime<Local> {
    local_datetime(date, effective_start_minutes(event))
}

pub fn remind_offset_minutes(remind: &str) -> Option<i64> {
    match remind {
        "at" => Some(0),
        "5" => Some(5),
        "15" => Some(15),
        "30" => Some(30),
        "60" => Some(60),
        "1440" => Some(1440),
        _ => None,
    }
}

/// 事件实际生效的提醒列表（提前分钟数，升序去重）。reminders 为空时回退到旧的单个 remind 字段。
pub fn event_reminder_offsets(event: &Event) -> Vec<u32> {
    let mut out: Vec<u32> = event
        .reminders
        .iter()
        .copied()
        .filter(|m| *m <= crate::models::MAX_REMINDER_MINUTES)
        .collect();
    if out.is_empty() {
        if let Some(off) = remind_offset_minutes(&event.remind) {
            if off >= 0 && off <= crate::models::MAX_REMINDER_MINUTES as i64 {
                out.push(off as u32);
            }
        }
    }
    out.sort_unstable();
    out.dedup();
    out
}

/// 把提醒列表折算回旧的单个 remind 字段（取提前最多的一档，不匹配预设时取最近的一档）。
pub fn legacy_remind_from_offsets(offsets: &[u32]) -> String {
    let Some(&max) = offsets.iter().max() else {
        return "none".into();
    };
    let presets: [(u32, &str); 6] = [(0, "at"), (5, "5"), (15, "15"), (30, "30"), (60, "60"), (1440, "1440")];
    let mut best = presets[0];
    let mut best_diff = i64::MAX;
    for item in presets {
        let diff = (item.0 as i64 - max as i64).abs();
        if diff <= best_diff {
            best_diff = diff;
            best = item;
        }
    }
    best.1.to_string()
}

pub fn reminder_key(event: &Event, date: NaiveDate, offset: u32) -> String {
    format!("{}@{}", occurrence_key(event, date), offset)
}

/// 取最早的一个提醒时间（提前最多的一档）。
pub fn remind_at(event: &Event, date: NaiveDate) -> Option<DateTime<Local>> {
    let offsets = event_reminder_offsets(event);
    let offset = *offsets.iter().max()?;
    Some(occurrence_start(event, date) - chrono::Duration::minutes(offset as i64))
}

pub fn occurrence_key(event: &Event, date: NaiveDate) -> String {
    let mins = effective_start_minutes(event);
    format!("{}T{}", date.format("%Y-%m-%d"), format_minutes(mins))
}

pub fn occurrence_time_label(event: &Event) -> String {
    if event.all_day {
        return String::new();
    }
    let s = parse_time(&event.start_time).map(format_minutes).unwrap_or_else(|| "09:00".into());
    match parse_time(&event.end_time) {
        Some(e) => format!("{}-{}", s, format_minutes(e)),
        None => s,
    }
}

fn days_in_month(year: i32, month: u32) -> u32 {
    let (ny, nm) = if month == 12 { (year + 1, 1) } else { (year, month + 1) };
    let first_next = NaiveDate::from_ymd_opt(ny, nm, 1).unwrap();
    (first_next - chrono::Duration::days(1)).day()
}

fn monday_of(d: NaiveDate) -> NaiveDate {
    d - chrono::Duration::days(d.weekday().num_days_from_monday() as i64)
}

/// BYDAY 里的一项：可选序数（2 = 第 2 个，-1 = 最后一个）+ 星期（0 = 周一 ... 6 = 周日）
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub struct ByDay {
    pub ordinal: Option<i32>,
    pub weekday: u32,
}

/// 解析 BYDAY 项：MO、2TU、-1FR、+3WE。
pub fn parse_byday_token(raw: &str) -> Option<ByDay> {
    let s = raw.trim().to_uppercase();
    if s.len() < 2 {
        return None;
    }
    let (num, code) = s.split_at(s.len() - 2);
    let weekday = WEEKDAY_CODES.iter().position(|c| *c == code)? as u32;
    let ordinal = if num.is_empty() {
        None
    } else {
        let n: i32 = num.parse().ok()?;
        if n == 0 || n.abs() > 5 {
            return None;
        }
        Some(n)
    };
    Some(ByDay { ordinal, weekday })
}

fn parse_byday(byday: &[String]) -> Vec<ByDay> {
    let mut out: Vec<ByDay> = Vec::new();
    for raw in byday {
        if let Some(b) = parse_byday_token(raw) {
            if !out.contains(&b) {
                out.push(b);
            }
        }
    }
    out
}

fn nth_weekday_of_month(d: NaiveDate, ordinal: i32, weekday: u32) -> bool {
    if d.weekday().num_days_from_monday() as u32 != weekday {
        return false;
    }
    let day = d.day() as i32;
    if ordinal > 0 {
        (day - 1) / 7 + 1 == ordinal
    } else {
        let dim = days_in_month(d.year(), d.month()) as i32;
        (dim - day) / 7 + 1 == -ordinal
    }
}

fn matches_byday(d: NaiveDate, byday: &[ByDay]) -> bool {
    byday.iter().any(|b| match b.ordinal {
        Some(n) => nth_weekday_of_month(d, n, b.weekday),
        None => d.weekday().num_days_from_monday() as u32 == b.weekday,
    })
}

fn matches_rule(event: &Event, start: NaiveDate, d: NaiveDate, interval: i64) -> bool {
    let delta_days = (d - start).num_days();
    if delta_days < 0 {
        return false;
    }
    match event.repeat.as_str() {
        "daily" => delta_days % interval == 0,
        "weekly" => {
            let weeks = (monday_of(d) - monday_of(start)).num_days() / 7;
            if weeks < 0 || weeks % interval != 0 {
                return false;
            }
            let byday: Vec<ByDay> = parse_byday(&event.byday).into_iter().filter(|b| b.ordinal.is_none()).collect();
            let wd = d.weekday().num_days_from_monday() as u32;
            if byday.is_empty() {
                wd == start.weekday().num_days_from_monday() as u32
            } else {
                byday.iter().any(|b| b.weekday == wd)
            }
        }
        "monthly" => {
            let months = (d.year() as i64 - start.year() as i64) * 12 + (d.month() as i64 - start.month() as i64);
            if months < 0 || months % interval != 0 {
                return false;
            }
            let byday = parse_byday(&event.byday);
            if !byday.is_empty() {
                return matches_byday(d, &byday);
            }
            let target_day = start.day().min(days_in_month(d.year(), d.month()));
            d.day() == target_day
        }
        "yearly" => {
            let months = (d.year() as i64 - start.year() as i64) * 12 + (d.month() as i64 - start.month() as i64);
            if months < 0 || months % (12 * interval) != 0 {
                return false;
            }
            if d.month() != start.month() {
                return false;
            }
            let byday = parse_byday(&event.byday);
            if !byday.is_empty() {
                return matches_byday(d, &byday);
            }
            let target_day = start.day().min(days_in_month(d.year(), d.month()));
            d.day() == target_day
        }
        _ => false,
    }
}

fn date_set(list: &[String]) -> Vec<NaiveDate> {
    let mut out: Vec<NaiveDate> = list.iter().filter_map(|s| parse_date(s).ok()).collect();
    out.sort();
    out.dedup();
    out
}

/// 展开事件在 [from, to] 内的发生日期，最多 max 个。会跳过 exdates，并合并 rdates。
pub fn expand_event_dates(event: &Event, from: NaiveDate, to: NaiveDate, max: usize) -> Vec<NaiveDate> {
    if max == 0 || to < from {
        return Vec::new();
    }
    let Ok(start) = parse_date(&event.date) else {
        return Vec::new();
    };
    let exdates = date_set(&event.exdates);
    let rdates = date_set(&event.rdates);
    if event.repeat == "none" || event.repeat.is_empty() {
        let mut out: Vec<NaiveDate> = Vec::new();
        for d in std::iter::once(start).chain(rdates.into_iter()) {
            if d >= from && d <= to && !exdates.contains(&d) && !out.contains(&d) {
                out.push(d);
            }
        }
        out.sort();
        out.truncate(max);
        return out;
    }
    let until = event
        .repeat_until
        .as_deref()
        .and_then(|s| parse_date(s).ok());
    let mut end = to;
    if let Some(u) = until {
        if u < end {
            end = u;
        }
    }
    let interval = event.repeat_interval.max(1) as i64;
    let count_limit = match event.repeat_count {
        Some(0) => 1,
        Some(c) => c,
        None => u32::MAX,
    };
    let mut out: Vec<NaiveDate> = Vec::new();
    if start <= end {
        let mut idx: u32 = 0;
        let mut d = start;
        let mut guard = 0usize;
        while d <= end && guard < 200_000 {
            guard += 1;
            if matches_rule(event, start, d, interval) {
                idx += 1;
                if idx > count_limit {
                    break;
                }
                if d >= from && !exdates.contains(&d) {
                    out.push(d);
                    if out.len() >= max {
                        break;
                    }
                }
            }
            d += chrono::Duration::days(1);
        }
    }
    // RDATE 额外加入的日期，不受 RRULE 的 COUNT / UNTIL 限制，但同样跳过 EXDATE
    for d in rdates {
        if d >= from && d <= to && !exdates.contains(&d) && !out.contains(&d) {
            out.push(d);
        }
    }
    out.sort();
    out.dedup();
    out.truncate(max);
    out
}

pub fn format_local_rfc3339(dt: DateTime<Local>) -> String {
    dt.to_rfc3339_opts(chrono::SecondsFormat::Secs, false)
}

#[allow(dead_code)]
pub fn date_with_hour_minute(date: NaiveDate, hour: u32, minute: u32) -> Option<NaiveDateTime> {
    let t = NaiveTime::from_hms_opt(hour.min(23), minute.min(59), 0)?;
    Some(NaiveDateTime::new(date, t))
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::models::{Event, DEFAULT_COLOR};
    use chrono::Timelike;

    fn ev(date: &str, repeat: &str, interval: u32, until: Option<&str>) -> Event {
        Event {
            id: "e1".into(),
            title: "测试".into(),
            date: date.into(),
            all_day: true,
            start_time: String::new(),
            end_time: String::new(),
            notes: String::new(),
            color: DEFAULT_COLOR.into(),
            remind: "none".into(),
            repeat: repeat.into(),
            repeat_interval: interval,
            repeat_until: until.map(|s| s.to_string()),
            repeat_count: None,
            byday: Vec::new(),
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

    fn d(s: &str) -> NaiveDate {
        parse_date(s).unwrap()
    }

    #[test]
    fn single_event_in_range() {
        let e = ev("2026-12-31", "none", 1, None);
        assert_eq!(expand_event_dates(&e, d("2026-12-01"), d("2026-12-31"), 50), vec![d("2026-12-31")]);
        assert!(expand_event_dates(&e, d("2027-01-01"), d("2027-01-31"), 50).is_empty());
    }

    #[test]
    fn daily_with_interval_and_until() {
        let e = ev("2026-12-01", "daily", 2, Some("2026-12-07"));
        let got = expand_event_dates(&e, d("2026-12-01"), d("2026-12-31"), 50);
        assert_eq!(got, vec![d("2026-12-01"), d("2026-12-03"), d("2026-12-05"), d("2026-12-07")]);
    }

    #[test]
    fn weekly_single_and_byday() {
        let mut e = ev("2026-12-31", "weekly", 1, None); // 周四
        let got = expand_event_dates(&e, d("2026-12-01"), d("2027-01-31"), 50);
        assert_eq!(got, vec![d("2026-12-31"), d("2027-01-07"), d("2027-01-14"), d("2027-01-21"), d("2027-01-28")]);

        e.byday = vec!["MO".into(), "WE".into()];
        let got = expand_event_dates(&e, d("2026-12-28"), d("2027-01-10"), 50);
        // 2026-12-31 是周四，第一个符合 BYDAY 的是下一周的周一 2027-01-04
        assert_eq!(got, vec![d("2027-01-04"), d("2027-01-06")]);
    }

    #[test]
    fn weekly_interval_two() {
        let e = ev("2026-12-31", "weekly", 2, None);
        let got = expand_event_dates(&e, d("2026-12-01"), d("2027-02-01"), 50);
        assert_eq!(got, vec![d("2026-12-31"), d("2027-01-14"), d("2027-01-28")]);
    }

    #[test]
    fn monthly_clamps_to_month_end() {
        let e = ev("2026-01-31", "monthly", 1, Some("2026-04-30"));
        let got = expand_event_dates(&e, d("2026-01-01"), d("2026-12-31"), 50);
        assert_eq!(got, vec![d("2026-01-31"), d("2026-02-28"), d("2026-03-31"), d("2026-04-30")]);
    }

    #[test]
    fn yearly_and_count() {
        let mut e = ev("2024-02-29", "yearly", 1, None);
        let got = expand_event_dates(&e, d("2024-01-01"), d("2028-12-31"), 50);
        assert_eq!(got, vec![d("2024-02-29"), d("2025-02-28"), d("2026-02-28"), d("2027-02-28"), d("2028-02-29")]);

        e = ev("2026-12-01", "daily", 1, None);
        e.repeat_count = Some(3);
        let got = expand_event_dates(&e, d("2026-12-01"), d("2026-12-31"), 50);
        assert_eq!(got, vec![d("2026-12-01"), d("2026-12-02"), d("2026-12-03")]);
    }

    #[test]
    fn time_helpers_and_remind() {
        assert_eq!(parse_time("9:05"), Some(545));
        assert_eq!(parse_time("24:00"), None);
        assert_eq!(format_minutes(545), "09:05");
        let mut e = ev("2026-12-31", "none", 1, None);
        e.all_day = false;
        e.start_time = "22:00".into();
        e.end_time = "02:00".into();
        assert_eq!(effective_start_minutes(&e), 22 * 60);
        assert_eq!(end_minutes(&e), 26 * 60);
        e.all_day = true;
        assert_eq!(effective_start_minutes(&e), 9 * 60);
        e.remind = "15".into();
        let dt = remind_at(&e, d("2026-12-31")).unwrap();
        assert_eq!(dt.hour(), 8);
        assert_eq!(dt.minute(), 45);
        assert_eq!(occurrence_key(&e, d("2026-12-31")), "2026-12-31T09:00");
    }

    #[test]
    fn exdates_skip_single_occurrence() {
        let mut e = ev("2026-12-01", "daily", 1, Some("2026-12-05"));
        e.exdates = vec!["2026-12-03".into()];
        let got = expand_event_dates(&e, d("2026-12-01"), d("2026-12-10"), 50);
        assert_eq!(
            got,
            vec![d("2026-12-01"), d("2026-12-02"), d("2026-12-04"), d("2026-12-05")]
        );
        // 单次事件也可以被 exdate 排除
        let mut single = ev("2026-12-01", "none", 1, None);
        single.exdates = vec!["2026-12-01".into()];
        assert!(expand_event_dates(&single, d("2026-12-01"), d("2026-12-31"), 50).is_empty());
    }

    #[test]
    fn rdates_add_extra_dates() {
        let mut e = ev("2026-12-01", "weekly", 1, Some("2026-12-15"));
        e.rdates = vec!["2026-12-10".into(), "2026-12-20".into()];
        let got = expand_event_dates(&e, d("2026-12-01"), d("2026-12-31"), 50);
        assert_eq!(
            got,
            vec![
                d("2026-12-01"),
                d("2026-12-08"),
                d("2026-12-10"),
                d("2026-12-15"),
                d("2026-12-20")
            ]
        );
        // RDATE 也受 EXDATE 排除
        e.exdates = vec!["2026-12-10".into()];
        let got = expand_event_dates(&e, d("2026-12-01"), d("2026-12-31"), 50);
        assert!(!got.contains(&d("2026-12-10")));
        // 无重复规则的事件也能用 RDATE 追加日期
        let mut single = ev("2026-12-01", "none", 1, None);
        single.rdates = vec!["2026-12-05".into()];
        assert_eq!(
            expand_event_dates(&single, d("2026-12-01"), d("2026-12-31"), 50),
            vec![d("2026-12-01"), d("2026-12-05")]
        );
    }

    #[test]
    fn ordinal_byday_monthly_and_yearly() {
        // 2026-01-01 是周四；每月第 2 个周二
        let mut e = ev("2026-01-01", "monthly", 1, Some("2026-03-31"));
        e.byday = vec!["2TU".into()];
        let got = expand_event_dates(&e, d("2026-01-01"), d("2026-03-31"), 50);
        assert_eq!(got, vec![d("2026-01-13"), d("2026-02-10"), d("2026-03-10")]);

        // 每月最后一个周五
        let mut last = ev("2026-01-01", "monthly", 1, Some("2026-03-31"));
        last.byday = vec!["-1FR".into()];
        let got = expand_event_dates(&last, d("2026-01-01"), d("2026-03-31"), 50);
        assert_eq!(got, vec![d("2026-01-30"), d("2026-02-27"), d("2026-03-27")]);

        // 每年 11 月的第 4 个周四（起始月按事件日期所在月份）
        let mut yearly = ev("2026-11-01", "yearly", 1, None);
        yearly.byday = vec!["4TH".into()];
        let got = expand_event_dates(&yearly, d("2026-01-01"), d("2027-12-31"), 50);
        assert_eq!(got, vec![d("2026-11-26"), d("2027-11-25")]);
    }

    #[test]
    fn multiple_reminders_and_legacy_fallback() {
        let mut e = ev("2026-12-31", "none", 1, None);
        e.remind = "none".into();
        e.reminders = vec![1440, 15, 15];
        assert_eq!(event_reminder_offsets(&e), vec![15, 1440]);
        // 最早的提醒时间：提前 1 天
        let dt = remind_at(&e, d("2026-12-31")).unwrap();
        assert_eq!(dt.hour(), 9);
        assert_eq!(dt.minute(), 0);
        assert_eq!(dt.day(), 30);
        assert_eq!(reminder_key(&e, d("2026-12-31"), 15), "2026-12-31T09:00@15");
        // 旧数据只有 remind 字段时也能生效
        let mut old = ev("2026-12-31", "none", 1, None);
        old.remind = "15".into();
        assert_eq!(event_reminder_offsets(&old), vec![15]);
        assert_eq!(legacy_remind_from_offsets(&[15, 1440]), "1440");
        assert_eq!(legacy_remind_from_offsets(&[]), "none");
        assert_eq!(legacy_remind_from_offsets(&[10]), "15");
    }
}
