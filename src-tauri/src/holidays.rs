use crate::models::{HolidayDay, HolidaysFile};
use std::collections::BTreeMap;
use std::fs;
use std::path::Path;

pub const HOLIDAYS_FILE_NAME: &str = "holidays.json";

/// 内置示例：2026 年法定节假日（不含调休安排）。
/// 用户可在数据目录替换 holidays.json，格式见 docs/FAQ.md。
pub fn sample_holidays() -> HolidaysFile {
    let items = [
        ("2026-01-01", "元旦"),
        ("2026-02-16", "除夕"),
        ("2026-02-17", "春节"),
        ("2026-02-18", "春节"),
        ("2026-02-19", "春节"),
        ("2026-04-05", "清明"),
        ("2026-05-01", "劳动节"),
        ("2026-05-02", "劳动节"),
        ("2026-06-19", "端午"),
        ("2026-09-25", "中秋"),
        ("2026-10-01", "国庆"),
        ("2026-10-02", "国庆"),
        ("2026-10-03", "国庆"),
    ];
    let mut days = BTreeMap::new();
    for (date, name) in items {
        days.insert(
            date.to_string(),
            HolidayDay {
                name: name.to_string(),
                off: true,
            },
        );
    }
    HolidaysFile {
        version: 1,
        note: "内置 2026 年法定节假日（不含调休安排）。可自行增删或替换为其他年份，格式见 docs/FAQ.md。".into(),
        days,
    }
}

pub fn holidays_path(data_dir: &Path) -> std::path::PathBuf {
    data_dir.join(HOLIDAYS_FILE_NAME)
}

pub fn load_holidays(data_dir: &Path) -> HolidaysFile {
    let path = holidays_path(data_dir);
    match fs::read(&path).ok().and_then(|b| serde_json::from_slice::<HolidaysFile>(&b).ok()) {
        Some(h) => h,
        None => HolidaysFile::default(),
    }
}

/// 文件不存在时写入内置示例；存在但损坏时返回空表，不覆盖用户文件。
pub fn ensure_holidays(data_dir: &Path) -> HolidaysFile {
    let path = holidays_path(data_dir);
    if !path.is_file() {
        let sample = sample_holidays();
        if let Ok(data) = serde_json::to_vec_pretty(&sample) {
            let _ = crate::store::write_atomic(&path, &data);
        }
        return sample;
    }
    load_holidays(data_dir)
}

/// 校验并规范化节假日表（日期必须为 YYYY-MM-DD，最多 400 条，名称 20 字以内）。
pub fn normalize_holidays(input: &HolidaysFile) -> Result<HolidaysFile, String> {
    if input.days.len() > 400 {
        return Err("最多 400 条节假日".into());
    }
    let mut days = BTreeMap::new();
    for (k, v) in &input.days {
        let date = k.trim();
        if chrono::NaiveDate::parse_from_str(date, "%Y-%m-%d").is_err() {
            return Err(format!("日期格式不对：{date}"));
        }
        days.insert(
            date.to_string(),
            HolidayDay {
                name: v.name.trim().chars().take(20).collect(),
                off: v.off,
            },
        );
    }
    Ok(HolidaysFile {
        version: 1,
        note: input.note.trim().chars().take(200).collect(),
        days,
    })
}

/// 解析并校验节假日文本（JSON），不写盘；前端合并后再保存。
pub fn parse_holidays(text: &str) -> Result<HolidaysFile, String> {
    let parsed: HolidaysFile = serde_json::from_str(text.trim()).map_err(|_| "不是有效的节假日文件".to_string())?;
    normalize_holidays(&parsed)
}

/// 校验并保存节假日表（日期必须为 YYYY-MM-DD，最多 400 条，名称 20 字以内）。
pub fn save_holidays(data_dir: &Path, input: &HolidaysFile) -> Result<HolidaysFile, String> {
    let out = normalize_holidays(input)?;
    let data = serde_json::to_vec_pretty(&out).map_err(|e| e.to_string())?;
    crate::store::write_atomic(&holidays_path(data_dir), &data)?;
    Ok(out)
}

#[cfg(test)]
mod tests {
    use super::*;
    use tempfile::tempdir;

    #[test]
    fn release_sample_when_missing_and_read_back() {
        let dir = tempdir().unwrap();
        let h = ensure_holidays(dir.path());
        assert_eq!(h.days.len(), 13);
        assert_eq!(h.days.get("2026-02-17").unwrap().name, "春节");
        assert!(dir.path().join("holidays.json").is_file());
        // 用户替换后按文件内容读取
        let custom = r#"{"version":1,"note":"自定义","days":{"2027-01-01":{"name":"元旦","off":true},"2027-01-04":{"name":"调休上班","off":false}}}"#;
        fs::write(dir.path().join("holidays.json"), custom).unwrap();
        let h2 = load_holidays(dir.path());
        assert_eq!(h2.days.len(), 2);
        assert_eq!(h2.days.get("2027-01-01").unwrap().name, "元旦");
        assert!(!h2.days.get("2027-01-04").unwrap().off);
    }
    #[test]
    fn save_validates_and_persists() {
        let dir = tempdir().unwrap();
        let mut days = BTreeMap::new();
        days.insert("2027-01-01".into(), HolidayDay { name: "  元旦  ".into(), off: true });
        days.insert("2027-01-02".into(), HolidayDay { name: "补班".into(), off: false });
        let saved = save_holidays(dir.path(), &HolidaysFile { version: 1, note: " 备注 ".into(), days }).unwrap();
        assert_eq!(saved.days["2027-01-01"].name, "元旦");
        assert!(!saved.days["2027-01-02"].off);
        assert_eq!(saved.note, "备注");
        let reread = load_holidays(dir.path());
        assert_eq!(reread.days.len(), 2);

        let mut bad = BTreeMap::new();
        bad.insert("2027-13-40".into(), HolidayDay { name: "坏日期".into(), off: true });
        assert!(save_holidays(dir.path(), &HolidaysFile { version: 1, note: String::new(), days: bad }).is_err());
        // 校验失败不覆盖原文件
        assert_eq!(load_holidays(dir.path()).days.len(), 2);
    }

    #[test]
    fn parse_text_validates() {
        let ok = parse_holidays(r#"{"version":1,"note":"导入","days":{"2028-01-01":{"name":"  元旦 ","off":true}}}"#).unwrap();
        assert_eq!(ok.days["2028-01-01"].name, "元旦");
        assert!(parse_holidays("not json").is_err());
        assert!(parse_holidays(r#"{"days":{"bad-date":{"name":"x","off":true}}}"#).is_err());
    }
}
