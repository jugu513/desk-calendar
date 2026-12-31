use crate::models::{valid_repeat, AiPlan, AiSettings, ParsedEvent, MAX_REMINDER_MINUTES};
use crate::recurrence::{format_minutes, normalize_time, parse_date, parse_time};
use chrono::{DateTime, Datelike, Local};
use serde_json::json;

/// 内置免费模型：讯飞星火 lite，密钥与北风、微信读书个人版共用同一套配置（XOR 混淆）。
/// 只用于内置免费模型；用户可在设置里换成自己的接口地址、模型和密钥。
const BUILTIN_BASE: &str = "https://spark-api-open.xf-yun.com/v1";
const BUILTIN_MODEL: &str = "lite";
const BUILTIN_KEY_BYTES: [u8; 41] = [
    50, 4, 17, 55, 6, 87, 91, 84, 87, 93, 186, 129, 175, 177, 173, 195, 220, 204, 225, 215, 100, 5,
    22, 23, 14, 119, 127, 115, 68, 96, 187, 185, 130, 135, 144, 242, 230, 222, 242, 219, 2,
];

fn builtin_key() -> String {
    BUILTIN_KEY_BYTES
        .iter()
        .enumerate()
        .map(|(i, b)| (b ^ 0x5A ^ (((i * 13) & 255) as u8)) as char)
        .collect()
}

pub fn effective_base(ai: &AiSettings) -> String {
    let b = ai.base_url.trim().trim_end_matches('/');
    if b.is_empty() {
        BUILTIN_BASE.to_string()
    } else {
        b.to_string()
    }
}

pub fn effective_model(ai: &AiSettings) -> String {
    let m = ai.model.trim();
    if m.is_empty() {
        BUILTIN_MODEL.to_string()
    } else {
        m.to_string()
    }
}

pub fn effective_key(ai: &AiSettings) -> String {
    let k = ai.api_key.trim();
    if k.is_empty() {
        builtin_key()
    } else {
        k.to_string()
    }
}

#[allow(dead_code)]
pub fn is_builtin(ai: &AiSettings) -> bool {
    ai.base_url.trim().is_empty() && ai.api_key.trim().is_empty()
}

/// 规范化 AI 智能增强模式：fast / standard / precise，其余回退 standard。
pub fn valid_mode(m: &str) -> String {
    match m.trim() {
        "fast" => "fast".into(),
        "standard" => "standard".into(),
        "precise" => "precise".into(),
        _ => "standard".into(),
    }
}

/// 模式的中文名：快速 / 标准 / 精准
pub fn mode_label(m: &str) -> &'static str {
    match valid_mode(m).as_str() {
        "fast" => "快速",
        "precise" => "精准",
        _ => "标准",
    }
}

/// 纯文本对话：只用 system + user 两段文字，不传图片。
pub fn chat(ai: &AiSettings, system: &str, user: &str) -> Result<String, String> {
    if !ai.enabled {
        return Err("AI 智能增强未开启，请到 设置 → AI 智能增强 打开".into());
    }
    let base = effective_base(ai);
    let url = format!("{base}/chat/completions");
    let key = effective_key(ai);
    let model = effective_model(ai);
    let body = json!({
        "model": model,
        "messages": [
            {"role": "system", "content": system},
            {"role": "user", "content": user},
        ],
        "temperature": 0.2,
        "max_tokens": 400,
        "stream": false,
    });
    let agent = ureq::AgentBuilder::new()
        .timeout_connect(std::time::Duration::from_secs(10))
        .timeout(std::time::Duration::from_secs(90))
        .build();
    let resp = agent
        .post(&url)
        .set("Authorization", &format!("Bearer {key}"))
        .set("Content-Type", "application/json")
        .send_json(body);
    let resp = match resp {
        Ok(r) => r,
        Err(ureq::Error::Status(code, _)) => {
            return Err(match code {
                401 | 403 => "AI 智能增强密钥无效或没有权限，请到 设置 → AI 智能增强 检查".into(),
                404 => "AI 智能增强接口地址不对，找不到 chat/completions".into(),
                429 => "AI 智能增强请求太频繁，稍后再试".into(),
                500..=599 => "AI 智能增强服务暂时不可用，稍后再试".into(),
                _ => format!("AI 智能增强请求失败（HTTP {code}）"),
            })
        }
        Err(ureq::Error::Transport(t)) => return Err(format!("连不上 AI 智能增强服务：{t}")),
    };
    let value: serde_json::Value = resp.into_json().map_err(|e| format!("AI 智能增强返回格式不对: {e}"))?;
    if let Some(err) = value.get("error") {
        let msg = err
            .get("message")
            .and_then(|v| v.as_str())
            .unwrap_or("AI 智能增强返回错误");
        return Err(format!("AI 智能增强返回错误：{msg}"));
    }
    let text = value
        .get("choices")
        .and_then(|c| c.get(0))
        .and_then(|c| c.get("message"))
        .and_then(|m| m.get("content"))
        .and_then(|v| v.as_str())
        .map(|s| s.trim().to_string())
        .unwrap_or_default();
    if text.is_empty() {
        return Err("AI 智能增强没有返回内容，请换个说法再试".into());
    }
    Ok(text)
}

const WEEKDAYS: [&str; 7] = ["周一", "周二", "周三", "周四", "周五", "周六", "周日"];

/// 把当前本地日期、星期、时间放进系统提示，让 AI 能解析「明天」「下周三」这类说法。
pub fn event_system_prompt(now: DateTime<Local>) -> String {
    let weekday = WEEKDAYS[now.weekday().num_days_from_monday() as usize];
    format!(
        "你是日程解析助手。当前本地时间：{} {} {}。把用户的一句话解析成一个日程事件，只返回一行严格 JSON，不要解释，不要 Markdown 代码块。\nJSON 字段：\n- title：事件标题，简短中文\n- date：开始日期，格式 YYYY-MM-DD\n- start_time：开始时间，24 小时制 HH:MM\n- end_time：结束时间，24 小时制 HH:MM；没说时长就比开始时间晚 1 小时\n- all_day：是否全天，true 或 false；全天时 start_time 和 end_time 填空字符串\n- reminder_minutes：提前多少分钟提醒，数字；没说提醒填 null，事件开始时提醒填 0\n- recurrence：none、daily、weekly、monthly、yearly 之一\n用户没提到的信息按上面的默认规则补全，不要反问。",
        now.format("%Y-%m-%d"),
        weekday,
        now.format("%H:%M")
    )
}

fn strip_code_fence(raw: &str) -> String {
    let mut s = raw.trim();
    if let Some(rest) = s.strip_prefix("```") {
        // 去掉 ```json 或 ``` 这一行
        if let Some(nl) = rest.find('\n') {
            s = &rest[nl + 1..];
        } else {
            s = rest;
        }
    }
    if let Some(rest) = s.trim_end().strip_suffix("```") {
        s = rest;
    }
    s.trim().to_string()
}

fn normalize_parsed(mut p: ParsedEvent) -> Result<ParsedEvent, String> {
    p.title = p.title.trim().to_string();
    if p.title.is_empty() {
        return Err("AI 智能增强没识别出事件标题，请换个说法再试".into());
    }
    if p.title.chars().count() > 200 {
        p.title = p.title.chars().take(200).collect();
    }
    let d = parse_date(&p.date).map_err(|_| "AI 智能增强没识别出日期，请换个说法再试".to_string())?;
    p.date = d.format("%Y-%m-%d").to_string();
    if p.all_day {
        p.start_time.clear();
        p.end_time.clear();
    } else {
        let start = normalize_time(&p.start_time);
        let start = if start.is_empty() { "09:00".to_string() } else { start };
        let start_min = parse_time(&start).unwrap_or(9 * 60);
        let end = normalize_time(&p.end_time);
        p.end_time = if end.is_empty() || end == start {
            format_minutes(start_min + 60)
        } else {
            end
        };
        p.start_time = start;
    }
    p.reminder_minutes = match p.reminder_minutes {
        Some(m) if m >= 0 => Some((m.min(MAX_REMINDER_MINUTES as i64)) as i64),
        _ => None,
    };
    p.recurrence = valid_repeat(&p.recurrence);
    Ok(p)
}

/// 从 AI 返回的文本里截取 JSON（容错 Markdown 围栏和前后废话）。
pub fn parse_event_json(raw: &str) -> Result<ParsedEvent, String> {
    let cleaned = strip_code_fence(raw);
    let start = cleaned
        .find('{')
        .ok_or_else(|| "AI 智能增强返回的内容不是预期的格式，请换个说法再试".to_string())?;
    let end = cleaned
        .rfind('}')
        .ok_or_else(|| "AI 智能增强返回的内容不是预期的格式，请换个说法再试".to_string())?;
    if end < start {
        return Err("AI 智能增强返回的内容不是预期的格式，请换个说法再试".into());
    }
    let parsed: ParsedEvent = serde_json::from_str(&cleaned[start..=end])
        .map_err(|_| "AI 智能增强返回的内容不是预期的格式，请换个说法再试".to_string())?;
    normalize_parsed(parsed)
}

const REVIEW_SUFFIX: &str = "你现在只做审核，不要执行。检查计划是否满足用户需求、操作名与参数是否合法完整。没问题时第一行只输出：授权。第二行起用一句话说明。有问题时不要输出授权，直接输出修正后的完整 DSL（只含操作，不要解释）。";

/// 去掉 Markdown 围栏，只保留以 ASCII 小写操作名开头或 # 注释的行。
fn clean_plan(raw: &str) -> String {
    let stripped = strip_code_fence(raw);
    let mut lines: Vec<String> = Vec::new();
    for line in stripped.lines() {
        let t = line.trim();
        if t.is_empty() {
            continue;
        }
        if t.starts_with('#') {
            lines.push(t.to_string());
            continue;
        }
        if t.chars().next().map(|c| c.is_ascii_lowercase()).unwrap_or(false) {
            lines.push(t.to_string());
        }
    }
    lines.join("\n")
}

fn has_dsl_op(text: &str) -> bool {
    text.lines().any(|line| {
        let t = line.trim();
        if t.is_empty() || t.starts_with('#') {
            return false;
        }
        t.chars().next().map(|c| c.is_ascii_lowercase()).unwrap_or(false)
    })
}

fn strip_md_prefix(line: &str) -> String {
    line.trim()
        .trim_start_matches(|c: char| matches!(c, '#' | '*' | '>' | '-' | '+' | '`' | '~' | ' ' | '\t'))
        .trim()
        .to_string()
}

fn review_approved(first_line: &str) -> bool {
    let s = strip_md_prefix(first_line);
    if s.starts_with("授权") || s.starts_with("通过") {
        return true;
    }
    let up = s.to_uppercase();
    up.starts_with("APPROVED") || up.starts_with("OK")
}

enum ReviewOutcome {
    Approved(String),
    Revised(String),
    Comment(String),
}

fn parse_review(raw: &str) -> ReviewOutcome {
    let cleaned = strip_code_fence(raw);
    let lines: Vec<&str> = cleaned.lines().collect();
    let first = lines.first().map(|s| s.trim()).unwrap_or("");
    if review_approved(first) {
        let rest: Vec<&str> = lines.iter().skip(1).map(|l| l.trim()).filter(|l| !l.is_empty()).collect();
        let note = if rest.is_empty() {
            strip_md_prefix(first)
        } else {
            rest.join(" ")
        };
        return ReviewOutcome::Approved(note);
    }
    let dsl = clean_plan(&cleaned);
    if has_dsl_op(&dsl) {
        return ReviewOutcome::Revised(dsl);
    }
    let note = if cleaned.trim().is_empty() {
        "复核未给出说明".to_string()
    } else {
        cleaned.trim().to_string()
    };
    ReviewOutcome::Comment(note)
}

/// 按当前模式生成日程计划并复核：
/// fast 只生成一轮；standard 生成后复核 1 轮；precise 生成后最多复核 3 轮，直到通过。
pub fn plan_with<F>(ai: &AiSettings, system: &str, user: &str, call: F) -> Result<AiPlan, String>
where
    F: Fn(&str, &str) -> Result<String, String>,
{
    if !ai.enabled {
        return Err("AI 智能增强未开启，请到 设置 → AI 智能增强 打开".into());
    }
    let mode = valid_mode(&ai.mode);
    let mut rounds: u32 = 1;
    let raw = call(system, user)?;
    let mut plan = clean_plan(&raw);
    if !has_dsl_op(&plan) {
        return Err("AI 智能增强没有返回可执行的计划，请换个说法再试".into());
    }
    if mode == "fast" {
        return Ok(AiPlan {
            mode,
            plan,
            review: "快速模式：直接生成，未做复核".into(),
            authorized: true,
            rounds,
        });
    }
    let max_reviews: u32 = if mode == "precise" { 3 } else { 1 };
    let review_system = format!("{system}\n{REVIEW_SUFFIX}");
    let mut review = String::new();
    let mut authorized = false;
    for _ in 0..max_reviews {
        rounds += 1;
        let review_user = format!("用户需求：{user}\n待检查计划：\n{plan}");
        let raw_review = call(&review_system, &review_user)?;
        match parse_review(&raw_review) {
            ReviewOutcome::Approved(note) => {
                authorized = true;
                review = note;
                break;
            }
            ReviewOutcome::Revised(new_plan) => {
                plan = new_plan;
                review = "复核提出修改，已更新计划".into();
            }
            ReviewOutcome::Comment(note) => {
                review = note;
                break;
            }
        }
    }
    if review.is_empty() {
        review = "复核未给出说明".into();
    }
    Ok(AiPlan {
        mode,
        plan,
        review,
        authorized,
        rounds,
    })
}

/// 用 chat 调 plan_with，真正请求 AI 智能增强。
pub fn run_plan(ai: &AiSettings, system: &str, user: &str) -> Result<AiPlan, String> {
    plan_with(ai, system, user, |s, u| chat(ai, s, u))
}

#[cfg(test)]
mod tests {
    use super::*;
    use chrono::TimeZone;

    #[test]
    fn builtin_key_decodes_to_non_empty() {
        let k = builtin_key();
        assert!(k.len() >= 30);
        assert!(!k.contains('\u{0}'));
    }

    #[test]
    fn effective_settings_fall_back_to_builtin() {
        let mut ai = AiSettings::default();
        assert_eq!(effective_base(&ai), "https://spark-api-open.xf-yun.com/v1");
        assert_eq!(effective_model(&ai), "lite");
        assert_eq!(effective_key(&ai), builtin_key());
        assert!(is_builtin(&ai));
        ai.base_url = " https://example.com/v1/ ".into();
        ai.model = " custom-model ".into();
        ai.api_key = " sk-test ".into();
        assert_eq!(effective_base(&ai), "https://example.com/v1");
        assert_eq!(effective_model(&ai), "custom-model");
        assert_eq!(effective_key(&ai), "sk-test");
        assert!(!is_builtin(&ai));
    }

    #[test]
    fn disabled_ai_returns_error() {
        let mut ai = AiSettings::default();
        ai.enabled = false;
        let err = chat(&ai, "s", "u").unwrap_err();
        assert!(err.contains("未开启"));
    }

    #[test]
    fn parses_json_with_fence_and_noise() {
        let raw = "```json\n{\"title\":\"开会\",\"date\":\"2026-12-31\",\"start_time\":\"15:00\",\"end_time\":\"\",\"all_day\":false,\"reminder_minutes\":15,\"recurrence\":\"none\"}\n```";
        let p = parse_event_json(raw).unwrap();
        assert_eq!(p.title, "开会");
        assert_eq!(p.date, "2026-12-31");
        assert_eq!(p.start_time, "15:00");
        assert_eq!(p.end_time, "16:00");
        assert_eq!(p.reminder_minutes, Some(15));
        assert_eq!(p.recurrence, "none");

        let noisy = "好的，结果如下：{\"title\":\"评审\",\"date\":\"2026-12-31\",\"all_day\":true,\"start_time\":\"10:00\",\"reminder_minutes\":null,\"recurrence\":\"weekly\"} 希望有帮助";
        let p2 = parse_event_json(noisy).unwrap();
        assert!(p2.all_day);
        assert_eq!(p2.start_time, "");
        assert_eq!(p2.reminder_minutes, None);
        assert_eq!(p2.recurrence, "weekly");
    }

    #[test]
    fn bad_json_returns_chinese_error() {
        assert!(parse_event_json("不知道").unwrap_err().contains("不是预期的格式"));
        assert!(parse_event_json("{\"title\":\"\",\"date\":\"2026-12-31\"}")
            .unwrap_err()
            .contains("标题"));
        assert!(parse_event_json("{\"title\":\"开会\",\"date\":\"明天\"}")
            .unwrap_err()
            .contains("日期"));
    }

    #[test]
    fn prompt_contains_current_date_and_weekday() {
        let now = Local
            .with_ymd_and_hms(2027, 1, 1, 9, 30, 0)
            .single()
            .unwrap();
        let prompt = event_system_prompt(now);
        assert!(prompt.contains("2027-01-01"));
        assert!(prompt.contains("周五"));
        assert!(prompt.contains("09:30"));
    }

    #[test]
    fn mode_validation_and_labels() {
        assert_eq!(valid_mode("fast"), "fast");
        assert_eq!(valid_mode(" standard "), "standard");
        assert_eq!(valid_mode("precise"), "precise");
        assert_eq!(valid_mode("turbo"), "standard");
        assert_eq!(valid_mode(""), "standard");
        assert_eq!(mode_label("fast"), "快速");
        assert_eq!(mode_label("standard"), "标准");
        assert_eq!(mode_label("precise"), "精准");
        assert_eq!(mode_label("unknown"), "标准");
    }

    #[test]
    fn fast_mode_one_round_and_authorized() {
        let mut ai = AiSettings::default();
        ai.mode = "fast".into();
        let calls = std::cell::Cell::new(0u32);
        let plan = plan_with(&ai, "sys", "明天开会", |_s, _u| {
            calls.set(calls.get() + 1);
            Ok("```dsl\ncreate \"开会\" date=2027-01-02 start=15:00 end=16:00\n```".into())
        })
        .unwrap();
        assert_eq!(calls.get(), 1);
        assert_eq!(plan.rounds, 1);
        assert_eq!(plan.mode, "fast");
        assert!(plan.authorized);
        assert_eq!(plan.review, "快速模式：直接生成，未做复核");
        assert!(plan.plan.contains("create \"开会\""));
        assert!(!plan.plan.contains("```"));
    }

    #[test]
    fn standard_mode_generates_and_reviews_once() {
        let mut ai = AiSettings::default();
        ai.mode = "standard".into();
        let calls = std::cell::Cell::new(0u32);
        let plan = plan_with(&ai, "sys", "明天下午3点开会", |_s, u| {
            let n = calls.get() + 1;
            calls.set(n);
            if n == 1 {
                Ok("create \"开会\" date=2027-01-02 start=15:00 end=16:00".into())
            } else {
                assert!(u.contains("用户需求：明天下午3点开会"));
                assert!(u.contains("待检查计划"));
                Ok("授权\n计划满足需求，参数完整。".into())
            }
        })
        .unwrap();
        assert_eq!(calls.get(), 2);
        assert_eq!(plan.rounds, 2);
        assert_eq!(plan.mode, "standard");
        assert!(plan.authorized);
        assert!(plan.review.contains("参数完整"));
    }

    #[test]
    fn review_revision_replaces_plan_and_precise_loops_until_approved() {
        let mut ai = AiSettings::default();
        ai.mode = "precise".into();
        let calls = std::cell::Cell::new(0u32);
        let plan = plan_with(&ai, "sys", "明天下午3点开会", |_s, _u| {
            let n = calls.get() + 1;
            calls.set(n);
            match n {
                1 => Ok("create \"开会\" date=2027-01-02 start=15:00".into()),
                2 => Ok("create \"开会\" date=2027-01-02 start=15:00 end=16:00 remind=15".into()),
                3 => Ok("**授权**\n已补全结束时间和提醒。".into()),
                _ => panic!("不应再调用"),
            }
        })
        .unwrap();
        assert_eq!(calls.get(), 3);
        assert_eq!(plan.rounds, 3);
        assert!(plan.authorized);
        assert!(plan.plan.contains("remind=15"));
        assert!(plan.review.contains("已补全"));
    }

    #[test]
    fn precise_stops_after_three_reviews_when_not_approved() {
        let mut ai = AiSettings::default();
        ai.mode = "precise".into();
        let calls = std::cell::Cell::new(0u32);
        let plan = plan_with(&ai, "sys", "开会", |_s, _u| {
            let n = calls.get() + 1;
            calls.set(n);
            if n == 1 {
                Ok("create \"开会\" date=2027-01-02".into())
            } else {
                Ok("create \"开会\" date=2027-01-02 notes=\"第几轮\"".into())
            }
        })
        .unwrap();
        assert_eq!(calls.get(), 4);
        assert_eq!(plan.rounds, 4);
        assert!(!plan.authorized);
        assert!(plan.plan.contains("notes="));
    }

    #[test]
    fn standard_review_revision_keeps_plan_but_not_authorized() {
        let mut ai = AiSettings::default();
        ai.mode = "standard".into();
        let calls = std::cell::Cell::new(0u32);
        let plan = plan_with(&ai, "sys", "明天开会", |_s, _u| {
            let n = calls.get() + 1;
            calls.set(n);
            if n == 1 {
                Ok("create \"开会\" date=2027-01-02".into())
            } else {
                Ok("create \"开会\" date=2027-01-02 start=10:00".into())
            }
        })
        .unwrap();
        assert_eq!(calls.get(), 2);
        assert_eq!(plan.rounds, 2);
        assert!(!plan.authorized);
        assert!(plan.plan.contains("start=10:00"));
    }

    #[test]
    fn review_comment_keeps_original_plan() {
        let mut ai = AiSettings::default();
        ai.mode = "standard".into();
        let calls = std::cell::Cell::new(0u32);
        let plan = plan_with(&ai, "sys", "开会", |_s, _u| {
            let n = calls.get() + 1;
            calls.set(n);
            if n == 1 {
                Ok("create \"开会\" date=2027-01-02".into())
            } else {
                Ok("计划不太完整，请补充结束时间。".into())
            }
        })
        .unwrap();
        assert_eq!(plan.rounds, 2);
        assert!(!plan.authorized);
        assert_eq!(plan.plan, "create \"开会\" date=2027-01-02");
        assert!(plan.review.contains("不太完整"));
    }

    #[test]
    fn disabled_plan_returns_enhancement_error() {
        let mut ai = AiSettings::default();
        ai.enabled = false;
        let err = plan_with(&ai, "sys", "开会", |_s, _u| panic!("未开启不应调用")).unwrap_err();
        assert_eq!(err, "AI 智能增强未开启，请到 设置 → AI 智能增强 打开");
        assert!(err.contains("未开启"));
    }

    #[test]
    fn plan_cleaning_and_review_boundaries() {
        let raw = "好的，计划如下：\n```\n# 注释\ncreate \"开会\" date=2027-01-02\n说明文字\nDELETE \"x\"\n```";
        assert_eq!(clean_plan(raw), "# 注释\ncreate \"开会\" date=2027-01-02");

        let cases = [
            ("授权", true),
            ("**授权**\n说明", true),
            ("- 通过：没问题", true),
            ("APPROVED\nok", true),
            ("OK，可以", true),
            ("  授权\n", true),
            ("不授权\n需要修改", false),
            ("create \"开会\" date=2027-01-02", false),
            ("", false),
        ];
        for (line, expect) in cases {
            assert_eq!(review_approved(line.lines().next().unwrap_or("")), expect, "line={line}");
        }

        match parse_review("**授权**\n第一行说明\n第二行说明") {
            ReviewOutcome::Approved(note) => assert!(note.contains("第一行说明")),
            _ => panic!("应视为授权"),
        }
        match parse_review("create \"开会\" date=2027-01-02\ncreate \"评审\" date=2027-01-03") {
            ReviewOutcome::Revised(p) => assert!(p.contains("评审")),
            _ => panic!("应视为修正计划"),
        }
        match parse_review("这段计划有问题") {
            ReviewOutcome::Comment(note) => assert!(note.contains("有问题")),
            _ => panic!("应视为复核说明"),
        }
    }

    #[test]
    fn run_plan_disabled_uses_chat_error() {
        let mut ai = AiSettings::default();
        ai.enabled = false;
        let err = run_plan(&ai, "sys", "user").unwrap_err();
        assert_eq!(err, "AI 智能增强未开启，请到 设置 → AI 智能增强 打开");
    }
}
