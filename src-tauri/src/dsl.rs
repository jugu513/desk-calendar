use crate::models::{
    valid_color, Event, EventInput, DEFAULT_COLOR, MAX_CATEGORY_NAME, MAX_REMINDER_MINUTES,
};
use crate::recurrence::{event_reminder_offsets, format_minutes, parse_date, parse_time};
use crate::store::Store;
use serde::{Deserialize, Serialize};
use std::collections::BTreeMap;

/// 单条可撤回步骤：按执行顺序记录，撤回时逆序处理。
#[derive(Serialize, Deserialize, Clone, Debug)]
#[serde(tag = "kind", rename_all = "snake_case")]
pub enum UndoStep {
    Create { id: String },
    Update { before: EventInput },
    Delete { before: EventInput },
}

/// 撤回数据：本次新建事件 ids、被 update / move 的原事件快照、被删除的原事件快照；
/// 新增有序步骤 steps，旧字段保留用于反序列化兼容旧记录。
#[derive(Serialize, Deserialize, Clone, Debug, Default)]
pub struct UndoData {
    #[serde(default)]
    pub created: Vec<String>,
    #[serde(default)]
    pub before: Vec<EventInput>,
    #[serde(default)]
    pub deleted: Vec<EventInput>,
    #[serde(default)]
    pub steps: Vec<UndoStep>,
}

impl UndoData {
    pub fn is_empty(&self) -> bool {
        self.created.is_empty()
            && self.before.is_empty()
            && self.deleted.is_empty()
            && self.steps.is_empty()
    }

    /// 取有序撤回步骤；旧记录没有 steps 时按 created / before / deleted 转换。
    pub fn effective_steps(&self) -> Vec<UndoStep> {
        if !self.steps.is_empty() {
            return self.steps.clone();
        }
        let mut out = Vec::new();
        for id in &self.created {
            out.push(UndoStep::Create { id: id.clone() });
        }
        for before in &self.before {
            out.push(UndoStep::Update { before: before.clone() });
        }
        for before in &self.deleted {
            out.push(UndoStep::Delete { before: before.clone() });
        }
        out
    }
}

#[derive(Debug, Clone, PartialEq)]
pub struct CreateOp {
    pub title: String,
    pub date: String,
    pub all_day: bool,
    pub start: String,
    pub end: String,
    pub remind: Option<u32>,
    pub repeat: String,
    pub category: String,
    pub notes: String,
}

#[derive(Debug, Clone, PartialEq)]
pub struct UpdateOp {
    /// 用于匹配现有事件
    pub title: String,
    pub id: Option<String>,
    /// 用于限定匹配的日期
    pub date: Option<String>,
    pub new_title: Option<String>,
    pub start: Option<String>,
    pub end: Option<String>,
    pub all_day: Option<bool>,
    /// Some(None) = 不提醒；Some(Some(m)) = 提前 m 分钟
    pub remind: Option<Option<u32>>,
    pub repeat: Option<String>,
    pub category: Option<String>,
    pub notes: Option<String>,
}

#[derive(Debug, Clone, PartialEq)]
pub struct MoveOp {
    pub title: String,
    pub id: Option<String>,
    pub date: String,
    pub start: Option<String>,
    pub end: Option<String>,
}

#[derive(Debug, Clone, PartialEq)]
pub struct DeleteOp {
    pub title: String,
    pub id: Option<String>,
    pub date: Option<String>,
}

#[derive(Debug, Clone, PartialEq)]
pub enum DslOp {
    Create(CreateOp),
    Update(UpdateOp),
    Move(MoveOp),
    Delete(DeleteOp),
}

#[derive(Debug, Clone)]
enum Token {
    Pos(String),
    Kw(String, String),
}

fn parse_quoted(chars: &[char], start: usize, line_no: usize) -> Result<(String, usize), String> {
    let mut i = start + 1;
    let mut out = String::new();
    while i < chars.len() {
        let c = chars[i];
        if c == '"' {
            return Ok((out, i + 1));
        }
        if c == '\\' {
            i += 1;
            if i >= chars.len() {
                return Err(format!("第 {line_no} 行：引号没有闭合"));
            }
            match chars[i] {
                '"' => out.push('"'),
                '\\' => out.push('\\'),
                'n' => out.push('\n'),
                't' => out.push('\t'),
                other => {
                    out.push('\\');
                    out.push(other);
                }
            }
            i += 1;
        } else {
            out.push(c);
            i += 1;
        }
    }
    Err(format!("第 {line_no} 行：引号没有闭合"))
}

fn tokenize_line(line: &str, line_no: usize) -> Result<Vec<Token>, String> {
    let chars: Vec<char> = line.chars().collect();
    let mut i = 0;
    let mut tokens = Vec::new();
    while i < chars.len() {
        while i < chars.len() && chars[i].is_whitespace() {
            i += 1;
        }
        if i >= chars.len() {
            break;
        }
        if chars[i] == '"' {
            let (s, next) = parse_quoted(&chars, i, line_no)?;
            i = next;
            tokens.push(Token::Pos(s));
            continue;
        }
        let mut word = String::new();
        let mut saw_eq = false;
        while i < chars.len() && !chars[i].is_whitespace() {
            if chars[i] == '=' && !saw_eq {
                saw_eq = true;
                i += 1;
                break;
            }
            word.push(chars[i]);
            i += 1;
        }
        if saw_eq {
            if word.is_empty() {
                return Err(format!("第 {line_no} 行：参数名不能为空"));
            }
            if i < chars.len() && chars[i] == '"' {
                let (val, next) = parse_quoted(&chars, i, line_no)?;
                i = next;
                tokens.push(Token::Kw(word, val));
            } else {
                let mut val = String::new();
                while i < chars.len() && !chars[i].is_whitespace() {
                    val.push(chars[i]);
                    i += 1;
                }
                tokens.push(Token::Kw(word, val));
            }
        } else if !word.is_empty() {
            tokens.push(Token::Pos(word));
        }
    }
    Ok(tokens)
}

fn kv_map(
    kvs: Vec<(String, String)>,
    allowed: &[&str],
    line_no: usize,
) -> Result<BTreeMap<String, String>, String> {
    let mut map = BTreeMap::new();
    for (k, v) in kvs {
        if !allowed.contains(&k.as_str()) {
            return Err(format!("第 {line_no} 行：不认识的参数「{k}」"));
        }
        if map.contains_key(&k) {
            return Err(format!("第 {line_no} 行：参数「{k}」重复"));
        }
        map.insert(k, v);
    }
    Ok(map)
}

fn clean_title(raw: &str, line_no: usize) -> Result<String, String> {
    let title = raw.trim().to_string();
    if title.is_empty() {
        return Err(format!("第 {line_no} 行：标题不能为空"));
    }
    if title.chars().count() > 200 {
        return Err(format!("第 {line_no} 行：标题太长（最多 200 字）"));
    }
    Ok(title)
}

fn parse_bool_arg(v: &str, field: &str, line_no: usize) -> Result<bool, String> {
    match v.trim() {
        "true" => Ok(true),
        "false" => Ok(false),
        _ => Err(format!("第 {line_no} 行：{field} 只能是 true 或 false")),
    }
}

fn parse_date_arg(v: &str, field: &str, line_no: usize) -> Result<String, String> {
    parse_date(v)
        .map(|d| d.format("%Y-%m-%d").to_string())
        .map_err(|_| format!("第 {line_no} 行：{field} 日期格式应为 YYYY-MM-DD"))
}

fn parse_time_arg(v: &str, field: &str, line_no: usize) -> Result<String, String> {
    parse_time(v)
        .map(format_minutes)
        .ok_or_else(|| format!("第 {line_no} 行：{field} 时间格式应为 HH:MM"))
}

fn parse_remind_arg(v: &str, line_no: usize) -> Result<Option<u32>, String> {
    let s = v.trim();
    if s == "none" {
        return Ok(None);
    }
    let n: u32 = s.parse().map_err(|_| {
        format!("第 {line_no} 行：remind 应为分钟数（0 到 {MAX_REMINDER_MINUTES}）或 none")
    })?;
    if n > MAX_REMINDER_MINUTES {
        return Err(format!(
            "第 {line_no} 行：提醒最多提前 {MAX_REMINDER_MINUTES} 分钟"
        ));
    }
    Ok(Some(n))
}

fn parse_repeat_arg(v: &str, line_no: usize) -> Result<String, String> {
    match v.trim() {
        "none" | "daily" | "weekly" | "monthly" | "yearly" => Ok(v.trim().to_string()),
        _ => Err(format!(
            "第 {line_no} 行：repeat 只能是 none / daily / weekly / monthly / yearly"
        )),
    }
}

fn parse_category_arg(v: &str, line_no: usize) -> Result<String, String> {
    let c = v.trim().to_string();
    if c.chars().count() > MAX_CATEGORY_NAME {
        return Err(format!(
            "第 {line_no} 行：分类名称太长（最多 {MAX_CATEGORY_NAME} 字）"
        ));
    }
    Ok(c)
}

fn parse_create(pos: Vec<String>, kvs: Vec<(String, String)>, line_no: usize) -> Result<CreateOp, String> {
    let allowed = ["date", "start", "end", "all_day", "remind", "repeat", "category", "notes"];
    if pos.len() != 1 {
        return Err(format!(
            "第 {line_no} 行：create 需要一个标题，例如 create \"开会\" date=2027-01-02"
        ));
    }
    let title = clean_title(&pos[0], line_no)?;
    let map = kv_map(kvs, &allowed, line_no)?;
    let date = map
        .get("date")
        .ok_or_else(|| format!("第 {line_no} 行：create 缺少 date 参数"))?;
    let date = parse_date_arg(date, "date", line_no)?;
    let all_day = match map.get("all_day") {
        Some(v) => parse_bool_arg(v, "all_day", line_no)?,
        None => false,
    };
    let (start, end) = if all_day {
        (String::new(), String::new())
    } else {
        let start = match map.get("start") {
            Some(v) => parse_time_arg(v, "start", line_no)?,
            None => "09:00".to_string(),
        };
        let start_min = parse_time(&start).unwrap_or(9 * 60);
        let end = match map.get("end") {
            Some(v) => parse_time_arg(v, "end", line_no)?,
            None => format_minutes(start_min + 60),
        };
        (start, end)
    };
    let remind = match map.get("remind") {
        Some(v) => parse_remind_arg(v, line_no)?,
        None => None,
    };
    let repeat = match map.get("repeat") {
        Some(v) => parse_repeat_arg(v, line_no)?,
        None => "none".to_string(),
    };
    let category = match map.get("category") {
        Some(v) => parse_category_arg(v, line_no)?,
        None => String::new(),
    };
    let notes = map.get("notes").cloned().unwrap_or_default();
    Ok(CreateOp {
        title,
        date,
        all_day,
        start,
        end,
        remind,
        repeat,
        category,
        notes,
    })
}

fn parse_update(pos: Vec<String>, kvs: Vec<(String, String)>, line_no: usize) -> Result<UpdateOp, String> {
    let allowed = [
        "id", "date", "title", "start", "end", "all_day", "remind", "repeat", "category", "notes",
    ];
    if pos.len() > 1 {
        return Err(format!("第 {line_no} 行：update 只需要一个标题"));
    }
    let map = kv_map(kvs, &allowed, line_no)?;
    let title = match pos.first() {
        Some(t) => clean_title(t, line_no)?,
        None => String::new(),
    };
    let id = map
        .get("id")
        .map(|s| s.trim().to_string())
        .filter(|s| !s.is_empty());
    if title.is_empty() && id.is_none() {
        return Err(format!("第 {line_no} 行：update 需要标题或 id"));
    }
    let date = match map.get("date") {
        Some(v) => Some(parse_date_arg(v, "date", line_no)?),
        None => None,
    };
    let new_title = match map.get("title") {
        Some(v) => Some(clean_title(v, line_no)?),
        None => None,
    };
    let start = match map.get("start") {
        Some(v) => Some(parse_time_arg(v, "start", line_no)?),
        None => None,
    };
    let end = match map.get("end") {
        Some(v) => Some(parse_time_arg(v, "end", line_no)?),
        None => None,
    };
    let all_day = match map.get("all_day") {
        Some(v) => Some(parse_bool_arg(v, "all_day", line_no)?),
        None => None,
    };
    let remind = match map.get("remind") {
        Some(v) => Some(parse_remind_arg(v, line_no)?),
        None => None,
    };
    let repeat = match map.get("repeat") {
        Some(v) => Some(parse_repeat_arg(v, line_no)?),
        None => None,
    };
    let category = match map.get("category") {
        Some(v) => Some(parse_category_arg(v, line_no)?),
        None => None,
    };
    let notes = map.get("notes").cloned();
    if new_title.is_none()
        && start.is_none()
        && end.is_none()
        && all_day.is_none()
        && remind.is_none()
        && repeat.is_none()
        && category.is_none()
        && notes.is_none()
    {
        return Err(format!("第 {line_no} 行：update 没有要修改的字段"));
    }
    Ok(UpdateOp {
        title,
        id,
        date,
        new_title,
        start,
        end,
        all_day,
        remind,
        repeat,
        category,
        notes,
    })
}

fn parse_move(pos: Vec<String>, kvs: Vec<(String, String)>, line_no: usize) -> Result<MoveOp, String> {
    let allowed = ["date", "start", "end", "id"];
    if pos.len() != 1 {
        return Err(format!(
            "第 {line_no} 行：move 需要一个标题，例如 move \"开会\" date=2027-01-02"
        ));
    }
    let title = clean_title(&pos[0], line_no)?;
    let map = kv_map(kvs, &allowed, line_no)?;
    let date = map
        .get("date")
        .ok_or_else(|| format!("第 {line_no} 行：move 缺少 date 参数"))?;
    let date = parse_date_arg(date, "date", line_no)?;
    let id = map
        .get("id")
        .map(|s| s.trim().to_string())
        .filter(|s| !s.is_empty());
    let start = match map.get("start") {
        Some(v) => Some(parse_time_arg(v, "start", line_no)?),
        None => None,
    };
    let end = match map.get("end") {
        Some(v) => Some(parse_time_arg(v, "end", line_no)?),
        None => None,
    };
    Ok(MoveOp {
        title,
        id,
        date,
        start,
        end,
    })
}

fn parse_delete(pos: Vec<String>, kvs: Vec<(String, String)>, line_no: usize) -> Result<DeleteOp, String> {
    let allowed = ["date", "id"];
    if pos.len() != 1 {
        return Err(format!(
            "第 {line_no} 行：delete 需要一个标题，例如 delete \"开会\""
        ));
    }
    let title = clean_title(&pos[0], line_no)?;
    let map = kv_map(kvs, &allowed, line_no)?;
    let id = map
        .get("id")
        .map(|s| s.trim().to_string())
        .filter(|s| !s.is_empty());
    let date = match map.get("date") {
        Some(v) => Some(parse_date_arg(v, "date", line_no)?),
        None => None,
    };
    Ok(DeleteOp { title, id, date })
}

/// 解析日程 DSL 计划：每行一个操作，支持 # 注释、双引号字符串和 key=value 参数。
pub fn parse_plan(plan: &str) -> Result<Vec<DslOp>, String> {
    let mut ops = Vec::new();
    for (idx, raw_line) in plan.lines().enumerate() {
        let line_no = idx + 1;
        let line = raw_line.trim();
        if line.is_empty() || line.starts_with('#') || line.starts_with("```") {
            continue;
        }
        let tokens = tokenize_line(line, line_no)?;
        let Some(first) = tokens.first() else {
            continue;
        };
        let op_name = match first {
            Token::Pos(s) => s.clone(),
            Token::Kw(k, _) => {
                return Err(format!("第 {line_no} 行：缺少操作名，不能以参数「{k}」开头"));
            }
        };
        let mut pos = Vec::new();
        let mut kvs = Vec::new();
        for tok in tokens.into_iter().skip(1) {
            match tok {
                Token::Pos(s) => pos.push(s),
                Token::Kw(k, v) => kvs.push((k, v)),
            }
        }
        let op = match op_name.as_str() {
            "create" => DslOp::Create(parse_create(pos, kvs, line_no)?),
            "update" => DslOp::Update(parse_update(pos, kvs, line_no)?),
            "move" => DslOp::Move(parse_move(pos, kvs, line_no)?),
            "delete" => DslOp::Delete(parse_delete(pos, kvs, line_no)?),
            other => {
                return Err(format!(
                    "第 {line_no} 行：不认识的操作「{other}」，只支持 create / update / move / delete"
                ));
            }
        };
        ops.push(op);
    }
    if ops.is_empty() {
        return Err("计划里没有可执行的操作".into());
    }
    Ok(ops)
}

fn event_to_input(ev: &Event) -> EventInput {
    EventInput {
        id: Some(ev.id.clone()),
        title: ev.title.clone(),
        date: ev.date.clone(),
        all_day: ev.all_day,
        start_time: ev.start_time.clone(),
        end_time: ev.end_time.clone(),
        notes: ev.notes.clone(),
        color: valid_color(&ev.color),
        remind: ev.remind.clone(),
        repeat: ev.repeat.clone(),
        repeat_interval: Some(ev.repeat_interval),
        repeat_until: ev.repeat_until.clone(),
        repeat_count: ev.repeat_count,
        byday: ev.byday.clone(),
        category: ev.category.clone(),
        reminders: event_reminder_offsets(ev),
        exdates: ev.exdates.clone(),
        rdates: ev.rdates.clone(),
    }
}

fn time_label(ev: &Event) -> String {
    if ev.all_day {
        "全天".to_string()
    } else if ev.end_time.is_empty() {
        ev.start_time.clone()
    } else {
        format!("{}-{}", ev.start_time, ev.end_time)
    }
}

fn candidate_label(ev: &Event) -> String {
    if ev.all_day {
        format!("{}（{} 全天）", ev.id, ev.date)
    } else if ev.start_time.is_empty() {
        format!("{}（{}）", ev.id, ev.date)
    } else {
        format!("{}（{} {}）", ev.id, ev.date, ev.start_time)
    }
}

fn find_event(
    store: &Store,
    title: &str,
    date: Option<&str>,
    id: Option<&str>,
) -> Result<Event, String> {
    if let Some(id) = id {
        return store
            .get_event(id)
            .map_err(|_| format!("找不到 id 为「{id}」的事件"));
    }
    let matches: Vec<Event> = store
        .list_events()
        .into_iter()
        .filter(|e| e.title == title && date.map(|d| e.date == d).unwrap_or(true))
        .collect();
    if matches.len() > 1 {
        let candidates = matches.iter().map(candidate_label).collect::<Vec<_>>().join("、");
        return Err(format!(
            "找到 {} 个标题为「{title}」的事件，请用 date= 或 id= 指定：{candidates}",
            matches.len()
        ));
    }
    match matches.into_iter().next() {
        Some(ev) => Ok(ev),
        None => Err(match date {
            Some(d) => format!("找不到标题为「{title}」（{d}）的事件"),
            None => format!("找不到标题为「{title}」的事件"),
        }),
    }
}

fn apply_op(store: &mut Store, op: &DslOp, undo: &mut UndoData) -> Result<String, String> {
    match op {
        DslOp::Create(c) => {
            let input = EventInput {
                id: None,
                title: c.title.clone(),
                date: c.date.clone(),
                all_day: c.all_day,
                start_time: if c.all_day { String::new() } else { c.start.clone() },
                end_time: if c.all_day { String::new() } else { c.end.clone() },
                notes: c.notes.clone(),
                color: DEFAULT_COLOR.to_string(),
                remind: "none".to_string(),
                repeat: c.repeat.clone(),
                repeat_interval: Some(1),
                repeat_until: None,
                repeat_count: None,
                byday: Vec::new(),
                category: c.category.clone(),
                reminders: c.remind.map(|m| vec![m]).unwrap_or_default(),
                exdates: Vec::new(),
                rdates: Vec::new(),
            };
            let saved = store.save_event(input)?;
            undo.created.push(saved.id.clone());
            undo.steps.push(UndoStep::Create { id: saved.id.clone() });
            Ok(format!(
                "已新建日程：{} {} {}",
                saved.title,
                saved.date,
                time_label(&saved)
            ))
        }
        DslOp::Update(u) => {
            let existing = find_event(store, &u.title, u.date.as_deref(), u.id.as_deref())?;
            let before = event_to_input(&existing);
            let mut input = event_to_input(&existing);
            if let Some(t) = &u.new_title {
                input.title = t.clone();
            }
            if let Some(ad) = u.all_day {
                input.all_day = ad;
                if ad {
                    input.start_time.clear();
                    input.end_time.clear();
                } else if input.start_time.trim().is_empty() {
                    input.start_time = "09:00".into();
                    input.end_time = "10:00".into();
                }
            }
            if let Some(s) = &u.start {
                input.start_time = s.clone();
            }
            if let Some(e) = &u.end {
                input.end_time = e.clone();
            }
            if let Some(remind) = &u.remind {
                input.remind = "none".into();
                match remind {
                    Some(m) => input.reminders = vec![*m],
                    None => input.reminders.clear(),
                }
            }
            if let Some(r) = &u.repeat {
                input.repeat = r.clone();
                if r == "none" {
                    input.repeat_interval = Some(1);
                    input.repeat_until = None;
                    input.repeat_count = None;
                    input.byday.clear();
                    input.exdates.clear();
                }
            }
            if let Some(c) = &u.category {
                input.category = c.clone();
            }
            if let Some(n) = &u.notes {
                input.notes = n.clone();
            }
            let saved = store.save_event(input)?;
            undo.before.push(before.clone());
            undo.steps.push(UndoStep::Update { before });
            Ok(format!(
                "已更新日程：{} {} {}",
                saved.title,
                saved.date,
                time_label(&saved)
            ))
        }
        DslOp::Move(m) => {
            let existing = find_event(store, &m.title, None, m.id.as_deref())?;
            let before = event_to_input(&existing);
            let mut input = event_to_input(&existing);
            input.date = m.date.clone();
            if m.start.is_some() || m.end.is_some() {
                if input.all_day {
                    input.all_day = false;
                    if input.start_time.trim().is_empty() {
                        input.start_time = "09:00".into();
                    }
                    if input.end_time.trim().is_empty() {
                        input.end_time = "10:00".into();
                    }
                }
                if let Some(s) = &m.start {
                    input.start_time = s.clone();
                }
                if let Some(e) = &m.end {
                    input.end_time = e.clone();
                }
            }
            let saved = store.save_event(input)?;
            undo.before.push(before.clone());
            undo.steps.push(UndoStep::Update { before });
            Ok(format!(
                "已移动日程：{} {} {}",
                saved.title,
                saved.date,
                time_label(&saved)
            ))
        }
        DslOp::Delete(d) => {
            let existing = find_event(store, &d.title, d.date.as_deref(), d.id.as_deref())?;
            let before = event_to_input(&existing);
            store.delete_event(&existing.id)?;
            undo.deleted.push(before.clone());
            undo.steps.push(UndoStep::Delete { before });
            Ok(format!("已删除日程：{} {}", existing.title, existing.date))
        }
    }
}

/// 按已执行步骤逆序回滚，保证执行失败时数据与执行前一致。
fn rollback_steps(store: &mut Store, steps: &[UndoStep]) {
    for step in steps.iter().rev() {
        match step {
            UndoStep::Create { id } => {
                if store.get_event(id).is_ok() {
                    let _ = store.delete_event(id);
                }
            }
            UndoStep::Update { before } | UndoStep::Delete { before } => {
                let _ = store.restore_event(before.clone());
            }
        }
    }
}

/// 解析并逐条执行计划，返回（中文结果消息, 撤回数据）；任一条失败会回滚本次全部改动。
pub fn apply_plan(store: &mut Store, plan: &str) -> Result<(Vec<String>, UndoData), String> {
    let ops = parse_plan(plan)?;
    let mut messages = Vec::new();
    let mut undo = UndoData::default();
    for (i, op) in ops.iter().enumerate() {
        match apply_op(store, op, &mut undo) {
            Ok(msg) => messages.push(msg),
            Err(e) => {
                rollback_steps(store, &undo.steps);
                return Err(format!(
                    "第 {} 条操作失败，已回滚本次全部改动：{e}",
                    i + 1
                ));
            }
        }
    }
    Ok((messages, undo))
}

/// 按撤回数据逆序撤回：Create 存在则删除，Update / Delete 用快照还原。返回撤回项数。
pub fn undo_plan(store: &mut Store, undo: &UndoData) -> Result<usize, String> {
    let steps = undo.effective_steps();
    let mut count = 0usize;
    for step in steps.iter().rev() {
        match step {
            UndoStep::Create { id } => {
                if store.get_event(id).is_ok() {
                    store.delete_event(id)?;
                    count += 1;
                }
            }
            UndoStep::Update { before } | UndoStep::Delete { before } => {
                store.restore_event(before.clone())?;
                count += 1;
            }
        }
    }
    Ok(count)
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::models::Settings;
    use tempfile::tempdir;

    fn new_store() -> (tempfile::TempDir, Store) {
        let dir = tempdir().unwrap();
        let root = dir.path().to_path_buf();
        let store = Store::load_at(root, Some(dir.path().to_path_buf()));
        (dir, store)
    }

    #[test]
    fn parses_create_defaults_and_escapes() {
        let plan = "# 注释\ncreate \"开会\" date=2027-01-02\n\ncreate \"带 \\\"引号\\\" 和\\n换行\" date=2027-01-03 start=14:30 all_day=true remind=0 repeat=weekly category=\"工作\" notes=\"第一行\\t第二行\"";
        let ops = parse_plan(plan).unwrap();
        assert_eq!(ops.len(), 2);
        match &ops[0] {
            DslOp::Create(c) => {
                assert_eq!(c.title, "开会");
                assert_eq!(c.date, "2027-01-02");
                assert!(!c.all_day);
                assert_eq!(c.start, "09:00");
                assert_eq!(c.end, "10:00");
                assert_eq!(c.remind, None);
                assert_eq!(c.repeat, "none");
                assert_eq!(c.category, "");
            }
            _ => panic!("应为 create"),
        }
        match &ops[1] {
            DslOp::Create(c) => {
                assert_eq!(c.title, "带 \"引号\" 和\n换行");
                assert!(c.all_day);
                assert_eq!(c.start, "");
                assert_eq!(c.end, "");
                assert_eq!(c.remind, Some(0));
                assert_eq!(c.repeat, "weekly");
                assert_eq!(c.category, "工作");
                assert_eq!(c.notes, "第一行\t第二行");
            }
            _ => panic!("应为 create"),
        }

        let start_only = parse_plan("create \"午休\" date=2027-01-04 start=12:30").unwrap();
        match &start_only[0] {
            DslOp::Create(c) => {
                assert_eq!(c.start, "12:30");
                assert_eq!(c.end, "13:30");
            }
            _ => panic!("应为 create"),
        }
    }

    #[test]
    fn parses_update_move_delete() {
        let ops = parse_plan(
            "update \"开会\" date=2027-01-02 title=\"新开会\" start=10:00 end=11:30 all_day=false remind=none repeat=none category=\"生活\" notes=\"备注\"\nmove \"开会\" date=2027-01-05 start=09:00 end=10:00\ndelete \"开会\" date=2027-01-05",
        )
        .unwrap();
        assert_eq!(ops.len(), 3);
        match &ops[0] {
            DslOp::Update(u) => {
                assert_eq!(u.title, "开会");
                assert_eq!(u.date.as_deref(), Some("2027-01-02"));
                assert_eq!(u.new_title.as_deref(), Some("新开会"));
                assert_eq!(u.start.as_deref(), Some("10:00"));
                assert_eq!(u.end.as_deref(), Some("11:30"));
                assert_eq!(u.all_day, Some(false));
                assert_eq!(u.remind, Some(None));
                assert_eq!(u.repeat.as_deref(), Some("none"));
                assert_eq!(u.category.as_deref(), Some("生活"));
                assert_eq!(u.notes.as_deref(), Some("备注"));
            }
            _ => panic!("应为 update"),
        }
        match &ops[1] {
            DslOp::Move(m) => {
                assert_eq!(m.title, "开会");
                assert_eq!(m.date, "2027-01-05");
                assert_eq!(m.start.as_deref(), Some("09:00"));
                assert_eq!(m.end.as_deref(), Some("10:00"));
            }
            _ => panic!("应为 move"),
        }
        match &ops[2] {
            DslOp::Delete(d) => {
                assert_eq!(d.title, "开会");
                assert_eq!(d.date.as_deref(), Some("2027-01-05"));
            }
            _ => panic!("应为 delete"),
        }
    }

    #[test]
    fn parse_errors_have_line_numbers_in_chinese() {
        let cases = [
            ("create \"开会\" date=2027-01-02\nfoo \"x\"", "第 2 行：不认识的操作"),
            ("create \"开会\" date=2027-01-02\ncreate \"x\" date=2027-13-40", "第 2 行：date 日期格式"),
            ("create \"开会\" date=2027-01-02\ncreate \"x\" date=2027-01-02 start=25:00", "第 2 行：start 时间格式"),
            ("create \"开会\" date=2027-01-02\ncreate \"x\" date=2027-01-02 repeat=hourly", "第 2 行：repeat"),
            ("create \"开会\" date=2027-01-02\ncreate \"x\" date=2027-01-02 remind=99999", "第 2 行：提醒最多提前"),
            ("create \"开会\" date=2027-01-02\ncreate \"x\" date=2027-01-02 foo=1", "第 2 行：不认识的参数「foo」"),
            ("create \"开会\" date=2027-01-02\ncreate \"x\" date=2027-01-02 all_day=yes", "第 2 行：all_day 只能是 true 或 false"),
            ("create \"开会\" date=2027-01-02\ncreate \"未闭合 date=2027-01-02", "第 2 行：引号没有闭合"),
            ("create \"开会\" date=2027-01-02\ncreate date=2027-01-02", "第 2 行：create 需要一个标题"),
            ("create \"开会\" date=2027-01-02\nupdate \"开会\"", "第 2 行：update 没有要修改的字段"),
            ("create \"开会\" date=2027-01-02\nmove \"开会\"", "第 2 行：move 缺少 date 参数"),
            ("", "计划里没有可执行的操作"),
        ];
        for (plan, expect) in cases {
            let err = parse_plan(plan).unwrap_err();
            assert!(err.contains(expect), "plan={plan:?} err={err}");
        }
    }

    #[test]
    fn applies_create_update_move_delete() {
        let (_dir, mut store) = new_store();
        let plan = "create \"开会\" date=2027-01-02 start=15:00 end=16:00 remind=15 repeat=weekly category=\"工作\" notes=\"带材料\"\nupdate \"开会\" date=2027-01-02 title=\"项目开会\" start=10:00 end=11:00 remind=none repeat=none category=\"生活\" notes=\"改备注\"\nmove \"项目开会\" date=2027-01-03 start=14:00 end=15:00\ndelete \"项目开会\" date=2027-01-03";
        let (messages, undo) = apply_plan(&mut store, plan).unwrap();
        assert_eq!(messages.len(), 4);
        assert_eq!(messages[0], "已新建日程：开会 2027-01-02 15:00-16:00");
        assert!(messages[1].starts_with("已更新日程：项目开会"));
        assert!(messages[2].starts_with("已移动日程：项目开会 2027-01-03"));
        assert_eq!(messages[3], "已删除日程：项目开会 2027-01-03");
        assert!(store.list_events().is_empty());
        assert_eq!(undo.created.len(), 1);
        assert_eq!(undo.before.len(), 2);
        assert_eq!(undo.deleted.len(), 1);
        assert_eq!(undo.before[0].title, "开会");
        assert_eq!(undo.deleted[0].title, "项目开会");
        assert_eq!(undo.deleted[0].date, "2027-01-03");
    }

    #[test]
    fn execute_fields_and_reminder_compat() {
        let (_dir, mut store) = new_store();
        let (msgs, undo) = apply_plan(
            &mut store,
            "create \"体检\" date=2027-02-01 all_day=true remind=0\ncreate \"周会\" date=2027-02-02 start=09:00 end=10:00 remind=30 repeat=daily category=\"工作\"",
        )
        .unwrap();
        assert_eq!(undo.created.len(), 2);
        assert!(undo.before.is_empty() && undo.deleted.is_empty());
        assert_eq!(msgs[0], "已新建日程：体检 2027-02-01 全天");
        let events = store.list_events();
        assert_eq!(events.len(), 2);
        let checkup = events.iter().find(|e| e.title == "体检").unwrap();
        assert!(checkup.all_day);
        assert_eq!(checkup.start_time, "");
        assert_eq!(checkup.end_time, "");
        assert_eq!(checkup.reminders, vec![0]);
        assert_eq!(checkup.remind, "at");
        let weekly = events.iter().find(|e| e.title == "周会").unwrap();
        assert_eq!(weekly.reminders, vec![30]);
        assert_eq!(weekly.remind, "30");
        assert_eq!(weekly.repeat, "daily");
        assert_eq!(weekly.category, "工作");

        // 只改给出的字段，其余保留
        apply_plan(&mut store, "update \"周会\" notes=\"只改备注\"").unwrap();
        let updated = store.list_events().into_iter().find(|e| e.title == "周会").unwrap();
        assert_eq!(updated.notes, "只改备注");
        assert_eq!(updated.reminders, vec![30]);
        assert_eq!(updated.repeat, "daily");
        assert_eq!(updated.category, "工作");

        // 提醒改成 none 时清空 reminders
        apply_plan(&mut store, "update \"周会\" remind=none").unwrap();
        let updated = store.list_events().into_iter().find(|e| e.title == "周会").unwrap();
        assert!(updated.reminders.is_empty());
        assert_eq!(updated.remind, "none");
    }

    #[test]
    fn missing_title_returns_chinese_error() {
        let (_dir, mut store) = new_store();
        let err = apply_plan(&mut store, "delete \"不存在\"").unwrap_err();
        assert!(err.contains("找不到标题为「不存在」的事件"), "err={err}");
        let err = apply_plan(&mut store, "move \"不存在\" date=2027-01-02").unwrap_err();
        assert!(err.contains("找不到标题为「不存在」的事件"));
        let err = apply_plan(&mut store, "update \"不存在\" notes=\"x\"").unwrap_err();
        assert!(err.contains("找不到标题为「不存在」的事件"));
    }

    #[test]
    fn update_by_id_and_all_day_toggle() {
        let (_dir, mut store) = new_store();
        let saved = store
            .save_event(EventInput {
                id: None,
                title: "旧事件".into(),
                date: "2027-03-01".into(),
                all_day: true,
                start_time: String::new(),
                end_time: String::new(),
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
            })
            .unwrap();
        let plan = format!("update \"旧事件\" id={} all_day=false start=08:00 end=09:00", saved.id);
        let (msgs, undo) = apply_plan(&mut store, &plan).unwrap();
        assert_eq!(msgs[0], "已更新日程：旧事件 2027-03-01 08:00-09:00");
        assert_eq!(undo.before.len(), 1);
        assert!(undo.before[0].all_day);
        let ev = store.get_event(&saved.id).unwrap();
        assert!(!ev.all_day);
        assert_eq!(ev.start_time, "08:00");
        assert_eq!(ev.end_time, "09:00");
    }

    #[test]
    fn settings_mode_survives_update() {
        let (_dir, mut store) = new_store();
        let mut s = Settings::default();
        s.ai.mode = "precise".into();
        let saved = store.update_settings(s).unwrap();
        assert_eq!(saved.ai.mode, "precise");
    }

    fn make_event(store: &mut Store, title: &str, date: &str, notes: &str) -> Event {
        store
            .save_event(EventInput {
                id: None,
                title: title.into(),
                date: date.into(),
                all_day: false,
                start_time: "09:00".into(),
                end_time: "10:00".into(),
                notes: notes.into(),
                color: "orange".into(),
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
            })
            .unwrap()
    }

    fn event_ids_and_titles(store: &Store) -> Vec<(String, String, String, String)> {
        store
            .list_events()
            .into_iter()
            .map(|e| (e.id, e.title, e.date, e.notes))
            .collect()
    }

    #[test]
    fn apply_plan_rolls_back_all_changes_on_failure() {
        let (_dir, mut store) = new_store();
        let existing = make_event(&mut store, "已有事件", "2027-01-02", "原备注");
        let before = event_ids_and_titles(&store);

        let err = apply_plan(
            &mut store,
            "create \"新事件\" date=2027-01-03 start=15:00 end=16:00\ndelete \"不存在\"",
        )
        .unwrap_err();
        assert!(
            err.starts_with("第 2 条操作失败，已回滚本次全部改动："),
            "err={err}"
        );
        assert_eq!(event_ids_and_titles(&store), before, "失败后数据应与执行前一致");
        assert!(store.get_event(&existing.id).is_ok());

        // 先 update 再失败，也要把 update 还原
        let err = apply_plan(
            &mut store,
            "update \"已有事件\" notes=\"改过\" start=11:00\ndelete \"不存在\"",
        )
        .unwrap_err();
        assert!(err.starts_with("第 2 条操作失败，已回滚本次全部改动："), "err={err}");
        let ev = store.get_event(&existing.id).unwrap();
        assert_eq!(ev.notes, "原备注");
        assert_eq!(ev.start_time, "09:00");

        // 先 delete 再失败，要恢复被删事件
        let err = apply_plan(&mut store, "delete \"已有事件\"\ndelete \"不存在\"").unwrap_err();
        assert!(err.starts_with("第 2 条操作失败，已回滚本次全部改动："), "err={err}");
        assert_eq!(event_ids_and_titles(&store), before);
    }

    #[test]
    fn apply_plan_records_ordered_steps() {
        let (_dir, mut store) = new_store();
        let (_, undo) = apply_plan(
            &mut store,
            "create \"开会\" date=2027-01-02 start=15:00 end=16:00\nupdate \"开会\" date=2027-01-02 title=\"项目开会\"\nmove \"项目开会\" date=2027-01-03\ndelete \"项目开会\" date=2027-01-03",
        )
        .unwrap();
        assert_eq!(undo.steps.len(), 4);
        match &undo.steps[0] {
            UndoStep::Create { id } => assert!(!id.is_empty()),
            _ => panic!("第 1 步应为 Create"),
        }
        match &undo.steps[1] {
            UndoStep::Update { before } => {
                assert_eq!(before.title, "开会");
                assert_eq!(before.date, "2027-01-02");
            }
            _ => panic!("第 2 步应为 Update"),
        }
        match &undo.steps[2] {
            UndoStep::Update { before } => {
                assert_eq!(before.title, "项目开会");
                assert_eq!(before.date, "2027-01-02");
            }
            _ => panic!("第 3 步应为 Update（move）"),
        }
        match &undo.steps[3] {
            UndoStep::Delete { before } => {
                assert_eq!(before.title, "项目开会");
                assert_eq!(before.date, "2027-01-03");
            }
            _ => panic!("第 4 步应为 Delete"),
        }
        // 旧字段仍保留
        assert_eq!(undo.created.len(), 1);
        assert_eq!(undo.before.len(), 2);
        assert_eq!(undo.deleted.len(), 1);
        assert!(!undo.is_empty());
        // 序列化 / 反序列化往返
        let json = serde_json::to_string(&undo).unwrap();
        let back: UndoData = serde_json::from_str(&json).unwrap();
        assert_eq!(back.steps.len(), 4);
        assert!(!back.is_empty());
    }

    #[test]
    fn find_event_ambiguous_title_lists_candidates_and_accepts_date_or_id() {
        let (_dir, mut store) = new_store();
        let ev1 = make_event(&mut store, "开会", "2027-01-02", "");
        let ev2 = make_event(&mut store, "开会", "2027-01-03", "");

        let err = apply_plan(&mut store, "update \"开会\" notes=\"x\"").unwrap_err();
        assert!(
            err.contains("找到 2 个标题为「开会」的事件，请用 date= 或 id= 指定："),
            "err={err}"
        );
        assert!(err.contains(&format!("{}（2027-01-02 09:00）", ev1.id)), "err={err}");
        assert!(err.contains(&format!("{}（2027-01-03 09:00）", ev2.id)), "err={err}");

        let err = apply_plan(&mut store, "delete \"开会\"").unwrap_err();
        assert!(err.contains("找到 2 个标题为「开会」的事件"), "err={err}");

        // 指定 date 后唯一，可正常执行
        apply_plan(&mut store, "update \"开会\" date=2027-01-03 notes=\"第二天\"").unwrap();
        assert_eq!(store.get_event(&ev2.id).unwrap().notes, "第二天");
        assert_eq!(store.get_event(&ev1.id).unwrap().notes, "");
        // 指定 id 也可执行
        apply_plan(&mut store, &format!("delete \"开会\" id={}", ev1.id)).unwrap();
        assert!(store.get_event(&ev1.id).is_err());
    }

    #[test]
    fn undo_reverses_update_then_delete() {
        let (_dir, mut store) = new_store();
        let ev = make_event(&mut store, "顺序测试", "2027-01-02", "原备注");
        let before = event_ids_and_titles(&store);
        let (_, undo) = apply_plan(
            &mut store,
            "update \"顺序测试\" notes=\"改过\" start=11:00\ndelete \"顺序测试\"",
        )
        .unwrap();
        assert!(store.list_events().is_empty());
        let count = undo_plan(&mut store, &undo).unwrap();
        assert_eq!(count, 2);
        assert_eq!(event_ids_and_titles(&store), before);
        let restored = store.get_event(&ev.id).unwrap();
        assert_eq!(restored.notes, "原备注");
        assert_eq!(restored.start_time, "09:00");
    }

    #[test]
    fn undo_reverses_delete_then_create_same_title() {
        let (_dir, mut store) = new_store();
        let ev = make_event(&mut store, "同名测试", "2027-01-02", "原来");
        let before = event_ids_and_titles(&store);
        let (_, undo) = apply_plan(
            &mut store,
            "delete \"同名测试\"\ncreate \"同名测试\" date=2027-01-03 notes=\"新的\"",
        )
        .unwrap();
        let after_apply = store.list_events();
        assert_eq!(after_apply.len(), 1);
        assert_eq!(after_apply[0].date, "2027-01-03");
        assert_eq!(after_apply[0].notes, "新的");

        let count = undo_plan(&mut store, &undo).unwrap();
        assert_eq!(count, 2);
        assert_eq!(event_ids_and_titles(&store), before);
        let restored = store.get_event(&ev.id).unwrap();
        assert_eq!(restored.date, "2027-01-02");
        assert_eq!(restored.notes, "原来");
    }

    #[test]
    fn legacy_undo_data_without_steps_can_still_be_undone() {
        let (_dir, mut store) = new_store();
        let ev = make_event(&mut store, "旧格式", "2027-01-02", "原");
        let mut before_input = event_to_input(&ev);
        before_input.notes = "改前".into();
        // 旧记录格式：只有 created / before / deleted，没有 steps
        let legacy = serde_json::json!({
            "created": [],
            "before": [before_input],
            "deleted": [],
        });
        let undo: UndoData = serde_json::from_value(legacy).unwrap();
        assert!(undo.steps.is_empty());
        assert!(!undo.is_empty());

        // 模拟事件已被改过，撤回旧格式快照后还原
        let mut changed = event_to_input(&ev);
        changed.notes = "改后".into();
        store.save_event(changed).unwrap();
        let count = undo_plan(&mut store, &undo).unwrap();
        assert_eq!(count, 1);
        assert_eq!(store.get_event(&ev.id).unwrap().notes, "改前");

        // 旧格式的 created + deleted 也兼容
        let created_ev = make_event(&mut store, "新建旧", "2027-01-05", "");
        let deleted_ev = make_event(&mut store, "删除旧", "2027-01-06", "快照");
        let deleted_snap = event_to_input(&deleted_ev);
        store.delete_event(&deleted_ev.id).unwrap();
        let legacy2 = serde_json::json!({
            "created": [created_ev.id],
            "deleted": [deleted_snap],
        });
        let undo2: UndoData = serde_json::from_value(legacy2).unwrap();
        let count2 = undo_plan(&mut store, &undo2).unwrap();
        assert_eq!(count2, 2);
        assert!(store.get_event(&created_ev.id).is_err());
        assert!(store.get_event(&deleted_ev.id).is_ok());
    }
}
