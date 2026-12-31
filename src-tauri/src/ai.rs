use crate::models::{valid_repeat, AiSettings, ParsedEvent, MAX_REMINDER_MINUTES};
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

/// 纯文本对话：只用 system + user 两段文字，不传图片。
pub fn chat(ai: &AiSettings, system: &str, user: &str) -> Result<String, String> {
    if !ai.enabled {
        return Err("AI 功能未开启，请到 设置 → AI 打开".into());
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
                401 | 403 => "AI 密钥无效或没有权限，请到 设置 → AI 检查".into(),
                404 => "AI 接口地址不对，找不到 chat/completions".into(),
                429 => "AI 请求太频繁，稍后再试".into(),
                500..=599 => "AI 服务暂时不可用，稍后再试".into(),
                _ => format!("AI 请求失败（HTTP {code}）"),
            })
        }
        Err(ureq::Error::Transport(t)) => return Err(format!("连不上 AI 服务：{t}")),
    };
    let value: serde_json::Value = resp.into_json().map_err(|e| format!("AI 返回格式不对: {e}"))?;
    if let Some(err) = value.get("error") {
        let msg = err
            .get("message")
            .and_then(|v| v.as_str())
            .unwrap_or("AI 返回错误");
        return Err(format!("AI 返回错误：{msg}"));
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
        return Err("AI 没有返回内容，请换个说法再试".into());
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
        return Err("AI 没识别出事件标题，请换个说法再试".into());
    }
    if p.title.chars().count() > 200 {
        p.title = p.title.chars().take(200).collect();
    }
    let d = parse_date(&p.date).map_err(|_| "AI 没识别出日期，请换个说法再试".to_string())?;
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
        .ok_or_else(|| "AI 返回的内容不是预期的格式，请换个说法再试".to_string())?;
    let end = cleaned
        .rfind('}')
        .ok_or_else(|| "AI 返回的内容不是预期的格式，请换个说法再试".to_string())?;
    if end < start {
        return Err("AI 返回的内容不是预期的格式，请换个说法再试".into());
    }
    let parsed: ParsedEvent = serde_json::from_str(&cleaned[start..=end])
        .map_err(|_| "AI 返回的内容不是预期的格式，请换个说法再试".to_string())?;
    normalize_parsed(parsed)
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
}
