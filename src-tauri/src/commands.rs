use crate::holidays;
use crate::install;
use crate::models::*;
use crate::paths;
use crate::state::AppState;
use crate::store::Store;
use crate::tray;
use crate::windows;
use std::path::Path;
use std::sync::atomic::Ordering;
use tauri::{AppHandle, Emitter, Manager, State};
use tauri_plugin_opener::OpenerExt;

fn lock_store<'a>(state: &'a State<'_, AppState>) -> Result<std::sync::MutexGuard<'a, Store>, String> {
    state.store.lock().map_err(|_| "数据被占用，请重试".to_string())
}

fn refresh_events(app: &AppHandle) {
    let _ = tray::rebuild(app);
    let _ = app.emit("events-changed", ());
}

#[tauri::command]
pub fn bootstrap(state: State<'_, AppState>) -> Result<Bootstrap, String> {
    let store = lock_store(&state)?;
    let holidays = holidays::ensure_holidays(&store.data_dir);
    Ok(Bootstrap {
        settings: store.settings.clone(),
        holidays,
        paths: store.paths_info(),
        version: env!("CARGO_PKG_VERSION").to_string(),
        event_count: store.events_file.events.len(),
    })
}

#[tauri::command]
pub fn list_events(state: State<'_, AppState>) -> Result<Vec<Event>, String> {
    let store = lock_store(&state)?;
    Ok(store.list_events())
}

#[tauri::command]
pub fn get_event(state: State<'_, AppState>, id: String) -> Result<Event, String> {
    let store = lock_store(&state)?;
    store.get_event(&id)
}

#[tauri::command]
pub fn save_event(app: AppHandle, state: State<'_, AppState>, input: EventInput) -> Result<Event, String> {
    let saved = {
        let mut store = lock_store(&state)?;
        store.save_event(input)?
    };
    refresh_events(&app);
    Ok(saved)
}

#[tauri::command]
pub fn delete_event(app: AppHandle, state: State<'_, AppState>, id: String) -> Result<(), String> {
    {
        let mut store = lock_store(&state)?;
        store.delete_event(&id)?;
    }
    refresh_events(&app);
    Ok(())
}

#[tauri::command]
pub fn list_occurrences(state: State<'_, AppState>, from: String, to: String) -> Result<Vec<Occurrence>, String> {
    let store = lock_store(&state)?;
    store.occurrences_in_range(&from, &to)
}

#[tauri::command]
pub fn search_events(state: State<'_, AppState>, query: String) -> Result<Vec<Event>, String> {
    let store = lock_store(&state)?;
    Ok(store.search_events(&query))
}

#[tauri::command]
pub fn get_holidays(app: AppHandle, state: State<'_, AppState>) -> Result<HolidaysFile, String> {
    let h = {
        let store = lock_store(&state)?;
        holidays::ensure_holidays(&store.data_dir)
    };
    let _ = app.emit("holidays-changed", &h);
    Ok(h)
}

pub fn show_calendar_internal(app: &AppHandle) -> Result<bool, String> {
    let state = app.state::<AppState>();
    windows::create_calendar_window(app)?;
    {
        let mut store = lock_store(&state)?;
        store.set_calendar_visible(true)?;
    }
    let _ = tray::rebuild(app);
    let _ = app.emit("calendar-visibility", true);
    Ok(true)
}

pub fn hide_calendar_internal(app: &AppHandle) -> Result<bool, String> {
    let state = app.state::<AppState>();
    windows::hide_calendar(app);
    {
        let mut store = lock_store(&state)?;
        store.set_calendar_visible(false)?;
    }
    let _ = tray::rebuild(app);
    let _ = app.emit("calendar-visibility", false);
    Ok(false)
}

pub fn toggle_calendar_internal(app: &AppHandle) -> Result<bool, String> {
    let state = app.state::<AppState>();
    let wanted = {
        let store = lock_store(&state)?;
        store.settings.calendar_visible
    };
    let actually_visible = app
        .get_webview_window("calendar")
        .and_then(|w| w.is_visible().ok())
        .unwrap_or(false);
    if wanted && actually_visible {
        hide_calendar_internal(app)
    } else {
        show_calendar_internal(app)
    }
}

#[tauri::command]
pub fn save_holidays(app: AppHandle, state: State<'_, AppState>, file: HolidaysFile) -> Result<HolidaysFile, String> {
    let saved = {
        let store = lock_store(&state)?;
        holidays::save_holidays(&store.data_dir, &file)?
    };
    let _ = app.emit("holidays-changed", &saved);
    Ok(saved)
}

#[tauri::command]
pub fn toggle_calendar(app: AppHandle) -> Result<bool, String> {
    toggle_calendar_internal(&app)
}

#[tauri::command]
pub fn show_calendar(app: AppHandle) -> Result<bool, String> {
    show_calendar_internal(&app)
}

#[tauri::command]
pub fn hide_calendar(app: AppHandle) -> Result<bool, String> {
    hide_calendar_internal(&app)
}

#[tauri::command]
pub fn set_calendar_window_state(state: State<'_, AppState>, win_state: WindowState) -> Result<(), String> {
    let mut store = lock_store(&state)?;
    store.set_calendar_window_state(win_state)
}

#[tauri::command]
pub fn get_settings(state: State<'_, AppState>) -> Result<Settings, String> {
    let store = lock_store(&state)?;
    Ok(store.settings.clone())
}

#[tauri::command]
pub fn save_settings(app: AppHandle, state: State<'_, AppState>, settings: Settings) -> Result<Settings, String> {
    let (saved, old) = {
        let mut store = lock_store(&state)?;
        let old = store.settings.clone();
        let saved = store.update_settings(settings)?;
        (saved, old)
    };
    if old.autostart != saved.autostart {
        let target = install::shortcut_target();
        if let Err(e) = install::refresh_startup_shortcut(saved.autostart, &target) {
            install::log_startup(&format!("更新启动快捷方式失败: {e}"));
        }
    }
    if old.hotkey_toggle_calendar != saved.hotkey_toggle_calendar {
        crate::register_hotkeys(&app, &saved);
    }
    let _ = tray::rebuild(&app);
    let _ = app.emit("settings-changed", &saved);
    Ok(saved)
}

#[tauri::command]
pub fn get_hotkey_errors(state: State<'_, AppState>) -> Vec<String> {
    state.hotkey_errors.lock().unwrap().clone()
}

#[tauri::command]
pub fn set_data_dir(app: AppHandle, state: State<'_, AppState>, dir: String) -> Result<Settings, String> {
    let saved = {
        let mut store = lock_store(&state)?;
        store.set_data_dir(&dir)?
    };
    refresh_events(&app);
    let _ = app.emit("settings-changed", &saved);
    Ok(saved)
}

#[tauri::command]
pub fn data_usage(state: State<'_, AppState>) -> Result<DataUsage, String> {
    let store = lock_store(&state)?;
    Ok(store.data_usage())
}

#[tauri::command]
pub fn backup_now(app: AppHandle, state: State<'_, AppState>) -> Result<String, String> {
    let path = {
        let mut store = lock_store(&state)?;
        store.create_backup()?
    };
    let _ = app.emit("data-changed", ());
    Ok(path.to_string_lossy().to_string())
}

#[tauri::command]
pub fn clear_backups(app: AppHandle, state: State<'_, AppState>) -> Result<(), String> {
    {
        let mut store = lock_store(&state)?;
        store.clear_backups()?;
    }
    let _ = app.emit("data-changed", ());
    Ok(())
}

#[tauri::command]
pub fn clear_webview_cache(state: State<'_, AppState>) -> Result<u64, String> {
    let _ = state;
    let root = paths::webview_dir();
    let mut freed = 0u64;
    fn walk(dir: &Path, depth: usize, freed: &mut u64) {
        if depth > 5 {
            return;
        }
        let Ok(rd) = std::fs::read_dir(dir) else {
            return;
        };
        for entry in rd.flatten() {
            let p = entry.path();
            let name = entry.file_name().to_string_lossy().to_string();
            if p.is_dir() {
                if matches!(name.as_str(), "Cache" | "Code Cache" | "GPUCache" | "CacheStorage" | "ShaderCache") {
                    *freed += crate::store::dir_size(&p);
                    let _ = std::fs::remove_dir_all(&p);
                } else {
                    walk(&p, depth + 1, freed);
                }
            }
        }
    }
    walk(&root, 0, &mut freed);
    Ok(freed)
}

#[tauri::command]
pub fn open_folder(app: AppHandle, state: State<'_, AppState>, kind: String) -> Result<(), String> {
    let store = lock_store(&state)?;
    let path = match kind.as_str() {
        "data" => store.data_dir.clone(),
        "backups" => store.backups_dir(),
        "logs" => store.logs_dir(),
        "webview" => paths::webview_dir(),
        "documents" => paths::documents_dir(),
        _ => store.data_dir.clone(),
    };
    drop(store);
    std::fs::create_dir_all(&path).ok();
    app.opener()
        .open_path(path.to_string_lossy().to_string(), None::<&str>)
        .map_err(|e| format!("打开文件夹失败: {e}"))
}

#[tauri::command]
pub fn export_data(state: State<'_, AppState>) -> Result<String, String> {
    let store = lock_store(&state)?;
    let ts = chrono::Local::now().format("%Y%m%d-%H%M%S");
    let dest = paths::documents_dir().join(format!("桌面日程-导出-{ts}.zip"));
    let path = store.export_zip(&dest)?;
    Ok(path.to_string_lossy().to_string())
}

#[tauri::command]
pub fn export_ics_event(state: State<'_, AppState>, id: String) -> Result<String, String> {
    let store = lock_store(&state)?;
    store.export_ics_event(&id)
}

#[tauri::command]
pub fn parse_holidays_text(text: String) -> Result<HolidaysFile, String> {
    crate::holidays::parse_holidays(&text)
}

#[tauri::command]
pub fn export_ics(state: State<'_, AppState>) -> Result<String, String> {
    let store = lock_store(&state)?;
    let text = store.export_ics_text();
    let ts = chrono::Local::now().format("%Y%m%d-%H%M%S");
    let dest = paths::documents_dir().join(format!("桌面日程-{ts}.ics"));
    crate::store::write_atomic(&dest, text.as_bytes())?;
    Ok(dest.to_string_lossy().to_string())
}

#[tauri::command]
pub fn import_path(app: AppHandle, state: State<'_, AppState>, path: String) -> Result<ImportResult, String> {
    let result = {
        let mut store = lock_store(&state)?;
        store.import_path(Path::new(&path))?
    };
    refresh_events(&app);
    let _ = app.emit("data-changed", ());
    Ok(result)
}

#[tauri::command]
pub fn open_url(app: AppHandle, url: String) -> Result<(), String> {
    let u = url.trim();
    if !(u.starts_with("https://") || u.starts_with("http://")) {
        return Err("只支持打开 http/https 链接".into());
    }
    app.opener()
        .open_url(u.to_string(), None::<&str>)
        .map_err(|e| format!("打开链接失败: {e}"))
}

pub fn quit_internal(app: &AppHandle) {
    let state = app.state::<AppState>();
    state.quitting.store(true, Ordering::SeqCst);
    let _ = app.emit("flush-save", ());
    std::thread::sleep(std::time::Duration::from_millis(300));
    app.exit(0);
}

#[tauri::command]
pub fn quit_app(app: AppHandle) {
    quit_internal(&app);
}

#[tauri::command]
pub fn open_settings(app: AppHandle) -> Result<(), String> {
    windows::create_settings_window(&app)
}

#[tauri::command]
pub fn open_manager(app: AppHandle, action: Option<serde_json::Value>) -> Result<(), String> {
    windows::create_manager_window(&app, action)
}

#[tauri::command]
pub fn take_manager_action(state: State<'_, AppState>) -> Option<serde_json::Value> {
    state.pending_manager_action.lock().unwrap().take()
}

#[tauri::command]
pub fn take_settings_tab(state: State<'_, AppState>) -> Option<String> {
    state.pending_settings_tab.lock().unwrap().take()
}

#[tauri::command]
pub fn window_ready(app: AppHandle, label: String) {
    if let Some(win) = app.get_webview_window(&label) {
        let _ = win.show();
        let state = app.state::<AppState>();
        let mut focus = state.focus_on_ready.lock().unwrap();
        if focus.as_deref() == Some(label.as_str()) {
            let _ = win.set_focus();
            *focus = None;
        }
    }
}

#[tauri::command]
pub async fn parse_event_nl(state: State<'_, AppState>, text: String) -> Result<ParsedEvent, String> {
    let text = text.trim().to_string();
    if text.is_empty() {
        return Err("先输入一句话，例如：明天下午3点开会 1小时，提前15分钟提醒".into());
    }
    if text.chars().count() > 500 {
        return Err("这句话太长了，最多 500 字".into());
    }
    let ai = {
        let store = lock_store(&state)?;
        store.settings.ai.clone()
    };
    let system = crate::ai::event_system_prompt(chrono::Local::now());
    let user = crate::ai::wrap_data(&text);
    let raw = tauri::async_runtime::spawn_blocking(move || crate::ai::chat(&ai, &system, &user))
        .await
        .map_err(|e| format!("AI 调用失败: {e}"))??;
    crate::ai::parse_event_json(&raw)
}

const PLAN_WEEKDAYS: [&str; 7] = ["周一", "周二", "周三", "周四", "周五", "周六", "周日"];

fn build_plan_system_prompt(
    now: chrono::DateTime<chrono::Local>,
    categories: &[String],
    future_events: &str,
    history_events: &str,
) -> String {
    use chrono::Datelike;
    let weekday = PLAN_WEEKDAYS[now.weekday().num_days_from_monday() as usize];
    let cats = if categories.is_empty() {
        crate::ai::wrap_data("（暂无分类）")
    } else {
        crate::ai::wrap_data(&categories.join("、"))
    };
    let future = if future_events.trim().is_empty() {
        crate::ai::wrap_data("（暂无事件）")
    } else {
        crate::ai::wrap_data(future_events)
    };
    let history = if history_events.trim().is_empty() {
        crate::ai::wrap_data("（暂无历史事件）")
    } else {
        crate::ai::wrap_data(history_events)
    };
    format!(
        "你是桌面日程的 智能增强日程规划助手。当前本地时间：{} {} {}。\n\
{}\n\
请把用户需求转成日程操作计划，只输出 DSL 操作，每行一个操作，不要解释，不要 Markdown 代码块。\n\
DSL 语法：每行 `op 位置参数 \"带空格\" key=value key=\"值\"`，字符串用双引号，支持 \\\" \\\\ \\n \\t 转义，# 开头为注释。\n\
日程 DSL 规格：\n\
1. create \"标题\" date=YYYY-MM-DD start=HH:MM end=HH:MM all_day=true|false remind=分钟数|none repeat=none|daily|weekly|monthly|yearly category=\"分类\" notes=\"备注\"\n\
   除标题和 date 外都可省略；省略时 all_day=false、start=09:00、end=start+60 分钟、remind=none、repeat=none；all_day=true 时清空时间；remind=0 表示事件开始时提醒。\n\
2. update \"标题\" [date=YYYY-MM-DD] [title=\"新标题\"] [start=HH:MM] [end=HH:MM] [all_day=true|false] [remind=分钟数|none] [repeat=...] [category=\"分类\"] [notes=\"备注\"]\n\
   按标题匹配现有事件，date= 用于限定日期，id= 可直接指定事件；只改给出的字段。\n\
3. move \"标题\" date=YYYY-MM-DD [start=HH:MM] [end=HH:MM] [id=事件id]\n\
   按标题匹配后改日期 / 时间，同名多条时用 id= 指定。\n\
4. delete \"标题\" [date=YYYY-MM-DD] [id=事件id]\n\
   按标题匹配后删除整条事件，同名多条时用 date= 或 id= 指定。\n\
已有分类：\n{cats}\n\
未来事件（date >= 今天，最多 80 条，按日期升序；id / 标题 / 日期 / 时间 / 分类 / 重复）：\n{future}\n\
最近历史事件（date < 今天，最多 20 条，按日期降序；id / 标题 / 日期 / 时间 / 分类 / 重复）：\n{history}\n\
要求：只输出 DSL 操作，每行一个操作，不要输出解释、编号或 Markdown 代码块；日期用 YYYY-MM-DD，时间用 24 小时制 HH:MM。",
        now.format("%Y-%m-%d"),
        weekday,
        now.format("%H:%M"),
        crate::ai::DATA_NOTICE,
    )
}

#[tauri::command]
pub async fn ai_plan_calendar(state: State<'_, AppState>, instruction: String) -> Result<AiPlan, String> {
    let instruction = instruction.trim().to_string();
    if instruction.is_empty() {
        return Err("先描述要安排的日程，例如：明天下午3点开会 1小时，提前15分钟提醒".into());
    }
    if instruction.chars().count() > 500 {
        return Err("这句话太长了，最多 500 字".into());
    }
    let (ai, system) = {
        let store = lock_store(&state)?;
        let ai = store.settings.ai.clone();
        let categories: Vec<String> = store.settings.categories.iter().map(|c| c.name.clone()).collect();
        let now = chrono::Local::now();
        let today = now.format("%Y-%m-%d").to_string();
        let all_events = store.list_events();
        let format_event = |ev: &Event| {
            let time = if ev.all_day {
                "全天".to_string()
            } else {
                format!("{}-{}", ev.start_time, ev.end_time)
            };
            let category = if ev.category.trim().is_empty() {
                "未分类"
            } else {
                ev.category.trim()
            };
            format!(
                "- id={} | {} | {} {} | 分类={} | 重复={}",
                ev.id, ev.title, ev.date, time, category, ev.repeat
            )
        };
        let future_lines: Vec<String> = all_events
            .iter()
            .filter(|ev| ev.date.as_str() >= today.as_str())
            .take(80)
            .map(format_event)
            .collect();
        let mut history_events: Vec<&Event> = all_events
            .iter()
            .filter(|ev| ev.date.as_str() < today.as_str())
            .collect();
        history_events.sort_by(|a, b| {
            b.date
                .cmp(&a.date)
                .then_with(|| b.start_time.cmp(&a.start_time))
                .then_with(|| a.title.cmp(&b.title))
        });
        let history_lines: Vec<String> = history_events.into_iter().take(20).map(format_event).collect();
        let system = build_plan_system_prompt(
            now,
            &categories,
            &future_lines.join("\n"),
            &history_lines.join("\n"),
        );
        (ai, system)
    };
    let plan = tauri::async_runtime::spawn_blocking(move || -> Result<AiPlan, String> {
        // 先严格选型：只允许 create / update / move / delete 之一
        let options = [
            ("create", "新建事件"),
            ("update", "修改事件"),
            ("move", "移动日期/时间"),
            ("delete", "删除事件"),
        ];
        let instruction_data = crate::ai::wrap_data(&instruction);
        let question = format!(
            "用户需求：\n{instruction_data}\n请判断这条需求属于哪一类日程操作。"
        );
        let (choice, attempts) = crate::ai::run_choose(&ai, &question, &options)?;
        let system = format!(
            "{system}\n本次只允许使用 {choice} 操作：计划里只能出现 {choice} 开头的操作，不要使用其他操作。"
        );
        let allowed_op = choice.clone();
        let mut plan = crate::ai::run_plan_checked(&ai, &system, &instruction_data, |p| {
            let ops = crate::dsl::parse_plan(p)?;
            for op in &ops {
                let ok = match (allowed_op.as_str(), op) {
                    ("create", crate::dsl::DslOp::Create(_)) => true,
                    ("update", crate::dsl::DslOp::Update(_)) => true,
                    ("move", crate::dsl::DslOp::Move(_)) => true,
                    ("delete", crate::dsl::DslOp::Delete(_)) => true,
                    _ => false,
                };
                if !ok {
                    return Err(format!("本次只允许使用 {allowed_op} 操作"));
                }
            }
            Ok(())
        })?;
        plan.choice = choice;
        plan.rounds += attempts;
        Ok(plan)
    })
    .await
    .map_err(|e| format!("智能增强调用失败: {e}"))??;
    Ok(plan)
}

#[tauri::command]
pub fn ai_apply_calendar(
    app: AppHandle,
    state: State<'_, AppState>,
    instruction: String,
    plan: AiPlan,
) -> Result<AiApplyResult, String> {
    if plan.plan.trim().is_empty() {
        return Err("没有可执行的计划".into());
    }
    let instruction_short: String = instruction.trim().chars().take(500).collect();
    let (messages, history_id) = {
        let mut store = lock_store(&state)?;
        let (messages, undo) = match crate::dsl::apply_plan(&mut store, &plan.plan) {
            Ok(v) => v,
            Err(e) => {
                let now = chrono::Local::now();
                let id = format!("h-{}", now.timestamp_millis());
                let entry = AiHistoryEntry {
                    id: id.clone(),
                    at: now.format("%Y-%m-%d %H:%M:%S").to_string(),
                    instruction: instruction_short,
                    mode: plan.mode.clone(),
                    plan: plan.plan.clone(),
                    review: plan.review.clone(),
                    authorized: plan.authorized,
                    rounds: plan.rounds,
                    choice: plan.choice.clone(),
                    messages: vec![e.clone()],
                    undoable: false,
                    undone: false,
                    undo_note: "执行失败，已自动回滚".into(),
                    undo_data: serde_json::to_string(&crate::dsl::UndoData::default()).unwrap_or_default(),
                };
                store.add_ai_history(entry)?;
                return Err(e);
            }
        };
        let undo_data = serde_json::to_string(&undo).map_err(|e| format!("保存撤回数据失败: {e}"))?;
        let now = chrono::Local::now();
        let id = format!("h-{}", now.timestamp_millis());
        let entry = AiHistoryEntry {
            id: id.clone(),
            at: now.format("%Y-%m-%d %H:%M:%S").to_string(),
            instruction: instruction_short,
            mode: plan.mode.clone(),
            plan: plan.plan.clone(),
            review: plan.review.clone(),
            authorized: plan.authorized,
            rounds: plan.rounds,
            choice: plan.choice.clone(),
            messages: messages.clone(),
            undoable: !undo.is_empty(),
            undone: false,
            undo_note: String::new(),
            undo_data,
        };
        store.add_ai_history(entry)?;
        (messages, id)
    };
    refresh_events(&app);
    Ok(AiApplyResult { messages, history_id })
}

#[tauri::command]
pub fn ai_history_list(state: State<'_, AppState>) -> Result<Vec<AiHistoryEntry>, String> {
    let store = lock_store(&state)?;
    Ok(store.list_ai_history())
}

#[tauri::command]
pub fn ai_history_undo(app: AppHandle, state: State<'_, AppState>, id: String) -> Result<String, String> {
    let message = {
        let mut store = lock_store(&state)?;
        let entry = store
            .list_ai_history()
            .into_iter()
            .find(|e| e.id == id)
            .ok_or_else(|| "找不到这条操作记录".to_string())?;
        if entry.undone {
            return Err("这条记录已经撤回过了".into());
        }
        if !entry.undoable {
            return Err("这条记录不支持撤回".into());
        }
        let undo: crate::dsl::UndoData =
            serde_json::from_str(&entry.undo_data).map_err(|_| "这条记录的撤回数据已损坏".to_string())?;
        let count = crate::dsl::undo_plan(&mut store, &undo)?;
        let msg = format!("已撤回 {count} 项操作");
        store.mark_ai_history_undone(&id, &msg)?;
        msg
    };
    refresh_events(&app);
    Ok(message)
}

#[tauri::command]
pub fn uninstall_app(app: AppHandle, state: State<'_, AppState>, delete_data: bool) -> Result<(), String> {
    let data_dir = {
        let store = lock_store(&state)?;
        store.data_dir.clone()
    };
    install::uninstall(delete_data, &data_dir)?;
    state.quitting.store(true, Ordering::SeqCst);
    app.exit(0);
    Ok(())
}
