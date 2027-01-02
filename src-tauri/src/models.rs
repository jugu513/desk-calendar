use serde::{Deserialize, Serialize};
use std::collections::BTreeMap;

pub const DEFAULT_COLOR: &str = "orange";
pub const COLORS: [&str; 7] = ["orange", "yellow", "green", "blue", "purple", "pink", "gray"];
pub const DEFAULT_W: u32 = 340;
pub const DEFAULT_H: u32 = 440;
pub const DEFAULT_REMIND: &str = "none";
pub const DEFAULT_REPEAT: &str = "none";
pub const MAX_CATEGORIES: usize = 12;
pub const MAX_CATEGORY_NAME: usize = 20;
/// 单个提醒最多提前 7 天
pub const MAX_REMINDER_MINUTES: u32 = 7 * 1440;

fn default_version() -> u32 {
    1
}
fn default_true() -> bool {
    true
}
fn default_color() -> String {
    DEFAULT_COLOR.into()
}
fn default_scale() -> f64 {
    1.0
}
fn default_theme() -> String {
    "system".into()
}
fn default_hotkey_calendar() -> String {
    "Ctrl+Alt+C".into()
}
fn default_backup_keep() -> u32 {
    10
}
fn default_remind_sound() -> String {
    "beep".into()
}

fn default_remind() -> String {
    DEFAULT_REMIND.into()
}
fn default_repeat() -> String {
    DEFAULT_REPEAT.into()
}
fn default_interval() -> u32 {
    1
}
fn default_ai_mode() -> String {
    "standard".into()
}

/// 事件分类：名称 + 颜色（颜色用事件调色板的 key）
#[derive(Serialize, Deserialize, Clone, Debug, PartialEq)]
pub struct Category {
    #[serde(default)]
    pub name: String,
    #[serde(default = "default_color")]
    pub color: String,
}

pub fn default_categories() -> Vec<Category> {
    vec![
        Category { name: "工作".into(), color: "blue".into() },
        Category { name: "生活".into(), color: "green".into() },
        Category { name: "重要".into(), color: "pink".into() },
    ]
}

/// 智能增强设置：默认用内置免费模型（讯飞星火 lite），接口地址 / 模型 / 密钥留空就用内置。
#[derive(Serialize, Deserialize, Clone, Debug, PartialEq)]
pub struct AiSettings {
    #[serde(default = "default_true")]
    pub enabled: bool,
    #[serde(default)]
    pub base_url: String,
    #[serde(default)]
    pub model: String,
    #[serde(default)]
    pub api_key: String,
    /// fast / standard / precise
    #[serde(default = "default_ai_mode")]
    pub mode: String,
}

impl Default for AiSettings {
    fn default() -> Self {
        Self {
            enabled: true,
            base_url: String::new(),
            model: String::new(),
            api_key: String::new(),
            mode: default_ai_mode(),
        }
    }
}

/// 智能增强生成的日程计划（DSL）与复核结果
#[derive(Serialize, Deserialize, Clone, Debug, PartialEq)]
pub struct AiPlan {
    pub mode: String,
    pub plan: String,
    pub review: String,
    pub authorized: bool,
    pub rounds: u32,
    /// 严格选项选择的结果：create / update / move / delete
    #[serde(default)]
    pub choice: String,
}

/// 智能增强执行计划后的结果消息
#[derive(Serialize, Deserialize, Clone, Debug)]
pub struct AiApplyResult {
    #[serde(default)]
    pub messages: Vec<String>,
    /// 本次操作留痕的记录 id，可用于撤回
    #[serde(default)]
    pub history_id: String,
}

/// 智能增强操作留痕：一条执行记录，带撤回所需的快照数据
#[derive(Serialize, Deserialize, Clone, Debug, Default, PartialEq)]
pub struct AiHistoryEntry {
    #[serde(default)]
    pub id: String,
    #[serde(default)]
    pub at: String,
    #[serde(default)]
    pub instruction: String,
    #[serde(default)]
    pub mode: String,
    #[serde(default)]
    pub plan: String,
    #[serde(default)]
    pub review: String,
    #[serde(default)]
    pub authorized: bool,
    #[serde(default)]
    pub rounds: u32,
    #[serde(default)]
    pub choice: String,
    #[serde(default)]
    pub messages: Vec<String>,
    #[serde(default)]
    pub undoable: bool,
    #[serde(default)]
    pub undone: bool,
    #[serde(default)]
    pub undo_note: String,
    /// 撤回数据（内部 JSON 字符串：新建 ids、修改前 / 删除前事件快照）
    #[serde(default)]
    pub undo_data: String,
}

/// ai-history.json 的文件结构
#[derive(Serialize, Deserialize, Clone, Debug, Default)]
pub struct AiHistoryFile {
    #[serde(default = "default_version")]
    pub version: u32,
    #[serde(default)]
    pub entries: Vec<AiHistoryEntry>,
}

#[derive(Serialize, Deserialize, Clone, Debug, PartialEq)]
pub struct WindowState {
    pub x: i32,
    pub y: i32,
    pub w: u32,
    pub h: u32,
    #[serde(default)]
    pub monitor: String,
    #[serde(default = "default_scale")]
    pub scale: f64,
}

#[derive(Serialize, Deserialize, Clone, Debug, PartialEq)]
pub struct Event {
    pub id: String,
    pub title: String,
    /// 本地日期 YYYY-MM-DD
    pub date: String,
    #[serde(default)]
    pub all_day: bool,
    /// HH:MM；全天事件为空
    #[serde(default)]
    pub start_time: String,
    #[serde(default)]
    pub end_time: String,
    #[serde(default)]
    pub notes: String,
    #[serde(default = "default_color")]
    pub color: String,
    /// none / at / 5 / 15 / 30 / 60 / 1440
    #[serde(default = "default_remind")]
    pub remind: String,
    /// none / daily / weekly / monthly / yearly
    #[serde(default = "default_repeat")]
    pub repeat: String,
    #[serde(default = "default_interval")]
    pub repeat_interval: u32,
    /// 截止日期 YYYY-MM-DD
    #[serde(default)]
    pub repeat_until: Option<String>,
    #[serde(default)]
    pub repeat_count: Option<u32>,
    /// 周重复的星期（MO, TU, ...）；每月 / 每年可带序数（2TU、-1FR）
    #[serde(default)]
    pub byday: Vec<String>,
    /// 分类名称，空 = 未分类
    #[serde(default)]
    pub category: String,
    /// 多个提醒（提前分钟数，0 = 事件开始时）；为空时回退到旧的 remind 字段
    #[serde(default)]
    pub reminders: Vec<u32>,
    /// 重复例外日期 YYYY-MM-DD（跳过这些天）
    #[serde(default)]
    pub exdates: Vec<String>,
    /// 额外重复日期 YYYY-MM-DD（RDATE）
    #[serde(default)]
    pub rdates: Vec<String>,
    /// ICS 来源 UID，用于导入去重；手工事件为空
    #[serde(default)]
    pub source_uid: String,
    /// 已提醒过的发生时间键（date + T + time + @提前分钟）
    #[serde(default)]
    pub reminded_keys: Vec<String>,
    #[serde(default)]
    pub created_at: String,
    #[serde(default)]
    pub updated_at: String,
}

#[derive(Serialize, Deserialize, Clone, Debug, Default)]
pub struct EventFile {
    #[serde(default = "default_version")]
    pub version: u32,
    #[serde(default)]
    pub events: Vec<Event>,
}

#[derive(Serialize, Deserialize, Clone, Debug)]
pub struct EventInput {
    #[serde(default)]
    pub id: Option<String>,
    pub title: String,
    pub date: String,
    #[serde(default)]
    pub all_day: bool,
    #[serde(default)]
    pub start_time: String,
    #[serde(default)]
    pub end_time: String,
    #[serde(default)]
    pub notes: String,
    #[serde(default)]
    pub color: String,
    #[serde(default)]
    pub remind: String,
    #[serde(default)]
    pub repeat: String,
    #[serde(default)]
    pub repeat_interval: Option<u32>,
    #[serde(default)]
    pub repeat_until: Option<String>,
    #[serde(default)]
    pub repeat_count: Option<u32>,
    #[serde(default)]
    pub byday: Vec<String>,
    #[serde(default)]
    pub category: String,
    #[serde(default)]
    pub reminders: Vec<u32>,
    #[serde(default)]
    pub exdates: Vec<String>,
    #[serde(default)]
    pub rdates: Vec<String>,
}

#[derive(Serialize, Clone, Debug)]
pub struct Occurrence {
    pub event_id: String,
    pub date: String,
    pub start_time: String,
    pub end_time: String,
    pub all_day: bool,
    pub title: String,
    pub notes: String,
    pub color: String,
    pub category: String,
    pub remind: String,
    pub reminders: Vec<u32>,
    pub repeat: String,
    pub recurring: bool,
    pub remind_at: Option<String>,
}

#[derive(Serialize, Clone, Debug)]
pub struct ReminderHit {
    pub event_id: String,
    pub title: String,
    pub date: String,
    pub time: String,
    pub body: String,
    pub key: String,
}

/// 事件模板：新建时一键填入常用字段，日期取当前选的日期
#[derive(Serialize, Deserialize, Clone, Debug, Default, PartialEq)]
pub struct EventTemplate {
    #[serde(default)]
    pub name: String,
    #[serde(default)]
    pub title: String,
    #[serde(default)]
    pub all_day: bool,
    #[serde(default)]
    pub start_time: String,
    #[serde(default)]
    pub end_time: String,
    #[serde(default)]
    pub notes: String,
    #[serde(default)]
    pub color: String,
    #[serde(default)]
    pub remind: String,
    #[serde(default)]
    pub reminders: Vec<i64>,
    #[serde(default)]
    pub repeat: String,
    #[serde(default)]
    pub category: String,
}

#[derive(Serialize, Deserialize, Clone, Debug)]
pub struct Settings {
    #[serde(default = "default_version")]
    pub version: u32,
    #[serde(default = "default_theme")]
    pub theme: String,
    #[serde(default = "default_true")]
    pub autostart: bool,
    #[serde(default = "default_hotkey_calendar")]
    pub hotkey_toggle_calendar: String,
    #[serde(default)]
    pub data_dir: String,
    #[serde(default = "default_backup_keep")]
    pub backup_keep: u32,
    #[serde(default)]
    pub last_backup: Option<String>,
    #[serde(default = "default_true")]
    pub calendar_visible: bool,
    #[serde(default)]
    pub calendar_window: Option<WindowState>,
    #[serde(default = "default_categories")]
    pub categories: Vec<Category>,
    #[serde(default)]
    pub templates: Vec<EventTemplate>,
    #[serde(default)]
    pub ai: AiSettings,
    /// 周视图只显示 8:00–22:00
    #[serde(default)]
    pub week_work_only: bool,
    /// 提醒提示音：beep / ding / chime / none
    #[serde(default = "default_remind_sound")]
    pub remind_sound: String,
    /// 勿扰时段（HH:MM），起止都非空且起止不同才生效
    #[serde(default)]
    pub dnd_start: String,
    #[serde(default)]
    pub dnd_end: String,
}

impl Default for Settings {
    fn default() -> Self {
        Self {
            version: 1,
            theme: default_theme(),
            autostart: true,
            hotkey_toggle_calendar: default_hotkey_calendar(),
            data_dir: String::new(),
            backup_keep: default_backup_keep(),
            last_backup: None,
            calendar_visible: true,
            calendar_window: None,
            categories: default_categories(),
            templates: Vec::new(),
            ai: AiSettings::default(),
            week_work_only: false,
            remind_sound: default_remind_sound(),
            dnd_start: String::new(),
            dnd_end: String::new(),
        }
    }
}

/// AI 自然语言新建事件解析结果
#[derive(Serialize, Deserialize, Clone, Debug, Default, PartialEq)]
pub struct ParsedEvent {
    #[serde(default)]
    pub title: String,
    #[serde(default)]
    pub date: String,
    #[serde(default)]
    pub start_time: String,
    #[serde(default)]
    pub end_time: String,
    #[serde(default)]
    pub all_day: bool,
    /// 提前多少分钟提醒；null 表示不提醒，0 表示事件开始时
    #[serde(default)]
    pub reminder_minutes: Option<i64>,
    #[serde(default)]
    pub recurrence: String,
}

#[derive(Serialize, Deserialize, Clone, Debug)]
pub struct HolidayDay {
    #[serde(default)]
    pub name: String,
    /// true 放假，false 调休上班
    #[serde(default = "default_true")]
    pub off: bool,
}

#[derive(Serialize, Deserialize, Clone, Debug, Default)]
pub struct HolidaysFile {
    #[serde(default = "default_version")]
    pub version: u32,
    #[serde(default)]
    pub note: String,
    #[serde(default)]
    pub days: BTreeMap<String, HolidayDay>,
}

#[derive(Serialize, Clone, Debug)]
pub struct PathsInfo {
    pub root_dir: String,
    pub data_dir: String,
    pub events_file: String,
    pub holidays_file: String,
    pub backups_dir: String,
    pub program_dir: String,
    pub webview_dir: String,
}

#[derive(Serialize, Clone, Debug)]
pub struct DataUsage {
    pub paths: PathsInfo,
    pub data_bytes: u64,
    pub events_bytes: u64,
    pub backups_bytes: u64,
    pub backup_count: usize,
    pub webview_bytes: u64,
    pub program_bytes: u64,
    pub event_count: usize,
}

#[derive(Serialize, Clone, Debug)]
pub struct Bootstrap {
    pub settings: Settings,
    pub holidays: HolidaysFile,
    pub paths: PathsInfo,
    pub version: String,
    pub event_count: usize,
}

#[derive(Serialize, Clone, Debug)]
pub struct ImportResult {
    pub imported: usize,
    pub skipped: usize,
}

pub fn valid_color(c: &str) -> String {
    if COLORS.contains(&c) {
        c.to_string()
    } else {
        DEFAULT_COLOR.to_string()
    }
}

pub fn valid_remind(r: &str) -> String {
    match r {
        "none" | "at" | "5" | "15" | "30" | "60" | "1440" => r.to_string(),
        _ => DEFAULT_REMIND.to_string(),
    }
}

pub fn valid_repeat(r: &str) -> String {
    match r {
        "none" | "daily" | "weekly" | "monthly" | "yearly" => r.to_string(),
        _ => DEFAULT_REPEAT.to_string(),
    }
}

pub fn title_short(s: &str, max: usize) -> String {
    let t: String = s.chars().take(max).collect();
    if s.chars().count() > max {
        format!("{t}…")
    } else {
        t
    }
}
