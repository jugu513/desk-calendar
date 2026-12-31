import type * as T from "./types";
import { addDaysStr, localDateStr, occurrenceFromEvent, occurrencesForRange } from "./recurrence";
import { legacyRemindFromOffsets, remindOffsetFromLegacy } from "./ui";

const KEY = "deskcalendar-mock-v1";
const ACTION_KEY = "deskcalendar-mock-action";

interface MockState {
  events: T.EventItem[];
  settings: T.Settings;
  holidays: T.HolidaysFile;
}

const listeners = new Map<string, Set<(p: any) => void>>();

function emit(name: string, payload: any = null): void {
  listeners.get(name)?.forEach((cb) => {
    try {
      cb(payload);
    } catch (e) {
      console.error(e);
    }
  });
}

export function mockListen(name: string, cb: (p: any) => void): () => void {
  if (!listeners.has(name)) listeners.set(name, new Set());
  listeners.get(name)!.add(cb);
  return () => listeners.get(name)?.delete(cb);
}

function nowIso(): string {
  const d = new Date();
  const off = -d.getTimezoneOffset();
  const sign = off >= 0 ? "+" : "-";
  const pad = (n: number) => String(Math.floor(Math.abs(n))).padStart(2, "0");
  const local = new Date(d.getTime() - d.getTimezoneOffset() * 60000).toISOString().slice(0, 19);
  return `${local}${sign}${pad(off / 60)}:${pad(off % 60)}`;
}

function defaultCategories(): T.Category[] {
  return [
    { name: "工作", color: "blue" },
    { name: "生活", color: "green" },
    { name: "重要", color: "pink" },
  ];
}

function defaultAi(): T.AiSettings {
  return { enabled: true, base_url: "", model: "", api_key: "" };
}

function defaultSettings(): T.Settings {
  return {
    version: 1,
    theme: "system",
    autostart: true,
    hotkey_toggle_calendar: "Ctrl+Alt+C",
    data_dir: "",
    backup_keep: 10,
    last_backup: null,
    calendar_visible: true,
    calendar_window: null,
    categories: defaultCategories(),
    ai: defaultAi(),
  };
}

function sampleHolidays(): T.HolidaysFile {
  const days: Record<string, T.HolidayDay> = {};
  const items: [string, string][] = [
    ["2026-01-01", "元旦"],
    ["2026-02-16", "除夕"],
    ["2026-02-17", "春节"],
    ["2026-02-18", "春节"],
    ["2026-02-19", "春节"],
    ["2026-04-05", "清明"],
    ["2026-05-01", "劳动节"],
    ["2026-05-02", "劳动节"],
    ["2026-06-19", "端午"],
    ["2026-09-25", "中秋"],
    ["2026-10-01", "国庆"],
    ["2026-10-02", "国庆"],
    ["2026-10-03", "国庆"],
  ];
  for (const [date, name] of items) days[date] = { name, off: true };
  return { version: 1, note: "示例节假日数据", days };
}

function seedEvents(): T.EventItem[] {
  const today = localDateStr(new Date());
  const now = nowIso();
  const mk = (partial: Partial<T.EventItem> & { id: string; title: string; date: string }): T.EventItem => ({
    all_day: false,
    start_time: "09:00",
    end_time: "10:00",
    notes: "",
    color: "orange",
    remind: "none",
    repeat: "none",
    repeat_interval: 1,
    repeat_until: null,
    repeat_count: null,
    byday: [],
    category: "",
    reminders: [],
    exdates: [],
    rdates: [],
    reminded_keys: [],
    created_at: now,
    updated_at: now,
    ...partial,
  });
  return [
    mk({
      id: "ev-seed-1",
      title: "每周复盘",
      date: today,
      start_time: "16:00",
      end_time: "17:00",
      notes: "回顾本周进展，列下周计划",
      color: "green",
      remind: "15",
      repeat: "weekly",
      repeat_until: addDaysStr(today, 60),
      category: "工作",
    }),
    mk({
      id: "ev-seed-2",
      title: "交房租",
      date: today,
      all_day: true,
      start_time: "",
      end_time: "",
      notes: "转账给房东",
      color: "orange",
      remind: "at",
      repeat: "monthly",
      category: "生活",
    }),
    mk({
      id: "ev-seed-3",
      title: "项目评审",
      date: addDaysStr(today, 1),
      start_time: "14:00",
      end_time: "15:30",
      notes: "带上需求文档和原型",
      color: "blue",
      remind: "30",
      category: "工作",
    }),
    mk({
      id: "ev-seed-4",
      title: "健身",
      date: addDaysStr(today, 3),
      start_time: "19:00",
      end_time: "20:00",
      color: "purple",
      repeat: "weekly",
      category: "生活",
    }),
    mk({
      id: "ev-seed-5",
      title: "朋友生日",
      date: addDaysStr(today, 5),
      all_day: true,
      start_time: "",
      end_time: "",
      notes: "提前准备礼物",
      color: "pink",
      remind: "1440",
      repeat: "yearly",
      category: "重要",
    }),
    mk({
      id: "ev-seed-6",
      title: "月度总结",
      date: addDaysStr(today, 9),
      start_time: "10:00",
      end_time: "11:30",
      color: "yellow",
      remind: "60",
      category: "工作",
    }),
  ];
}

function seedState(): MockState {
  return { events: seedEvents(), settings: defaultSettings(), holidays: sampleHolidays() };
}

function load(): MockState {
  try {
    const raw = localStorage.getItem(KEY);
    if (raw) {
      const parsed = JSON.parse(raw) as MockState;
      const defs = defaultSettings();
      parsed.settings = { ...defs, ...parsed.settings };
      parsed.settings.ai = { ...defs.ai, ...(parsed.settings.ai || {}) };
      parsed.settings.categories = Array.isArray(parsed.settings.categories) ? parsed.settings.categories : defs.categories;
      parsed.holidays = parsed.holidays && parsed.holidays.days ? parsed.holidays : sampleHolidays();
      parsed.events = (parsed.events || []).map((e) => ({
        ...e,
        category: e.category || "",
        reminders: Array.isArray(e.reminders) ? e.reminders : [],
        exdates: Array.isArray(e.exdates) ? e.exdates : [],
        rdates: Array.isArray(e.rdates) ? e.rdates : [],
      }));
      return parsed;
    }
  } catch {
    /* ignore */
  }
  const s = seedState();
  save(s);
  return s;
}

function save(s: MockState): void {
  localStorage.setItem(KEY, JSON.stringify(s));
}

function mockPaths(): T.PathsInfo {
  return {
    root_dir: "%APPDATA%\\桌面日程",
    data_dir: "%APPDATA%\\桌面日程",
    events_file: "%APPDATA%\\桌面日程\\events.json",
    holidays_file: "%APPDATA%\\桌面日程\\holidays.json",
    backups_dir: "%APPDATA%\\桌面日程\\backups",
    program_dir: "%LOCALAPPDATA%\\Programs\\桌面日程",
    webview_dir: "%LOCALAPPDATA%\\com.deskcalendar.app",
  };
}

const COLORS = ["orange", "yellow", "green", "blue", "purple", "pink", "gray"];
const REMINDS = ["none", "at", "5", "15", "30", "60", "1440"];
const REPEATS = ["none", "daily", "weekly", "monthly", "yearly"];

function validColor(c: string): string {
  return COLORS.includes(c) ? c : "orange";
}

function pad2(n: number): string {
  return String(n).padStart(2, "0");
}

function normTime(raw: string): string {
  const m = /^(\d{1,2}):(\d{2})$/.exec((raw || "").trim());
  if (!m) return "";
  const h = Number(m[1]);
  const mi = Number(m[2]);
  if (h > 23 || mi > 59) return "";
  return `${pad2(h)}:${pad2(mi)}`;
}

function addHour(time: string): string {
  const [h, m] = time.split(":").map(Number);
  return `${pad2((h + 1) % 24)}:${pad2(m)}`;
}

function scheduleChanged(a: T.EventItem, b: T.EventItem): boolean {
  return (
    a.date !== b.date ||
    a.all_day !== b.all_day ||
    a.start_time !== b.start_time ||
    a.end_time !== b.end_time ||
    a.remind !== b.remind ||
    JSON.stringify(a.reminders || []) !== JSON.stringify(b.reminders || []) ||
    a.repeat !== b.repeat ||
    a.repeat_interval !== b.repeat_interval ||
    (a.repeat_until || "") !== (b.repeat_until || "") ||
    a.repeat_count !== b.repeat_count ||
    JSON.stringify(a.byday) !== JSON.stringify(b.byday)
  );
}

const BYDAY_RE = /^([+-]?[1-5])?(MO|TU|WE|TH|FR|SA|SU)$/;

function cleanByday(list: unknown, repeat: string): string[] {
  if (!["weekly", "monthly", "yearly"].includes(repeat)) return [];
  const out: string[] = [];
  for (const raw of Array.isArray(list) ? list : []) {
    const code = String(raw).trim().toUpperCase();
    const m = BYDAY_RE.exec(code);
    if (!m) continue;
    if (repeat === "weekly" && m[1]) continue;
    if (!out.includes(code)) out.push(code);
  }
  return out;
}

function cleanDateList(list: unknown): string[] {
  const arr = (Array.isArray(list) ? list : []).map((x) => String(x).trim()).filter((x) => /^\d{4}-\d{2}-\d{2}$/.test(x));
  return Array.from(new Set(arr)).sort();
}

function cleanReminders(list: unknown, legacyRemind: string): number[] {
  const arr = (Array.isArray(list) ? list : [])
    .map((x) => Math.round(Number(x)))
    .filter((x) => Number.isFinite(x) && x >= 0 && x <= 7 * 1440);
  if (!arr.length) {
    const off = remindOffsetFromLegacy(legacyRemind);
    if (off != null) arr.push(off);
  }
  return Array.from(new Set(arr)).sort((a, b) => a - b);
}

function cleanCategory(raw: unknown): string {
  return String(raw ?? "").trim().slice(0, 20);
}

function sortedEvents(events: T.EventItem[]): T.EventItem[] {
  return [...events].sort((a, b) => a.date.localeCompare(b.date) || a.start_time.localeCompare(b.start_time) || a.title.localeCompare(b.title, "zh"));
}

export async function mockInvoke(cmd: string, args: Record<string, any>): Promise<any> {
  const s = load();
  switch (cmd) {
    case "bootstrap":
      return {
        settings: s.settings,
        holidays: s.holidays,
        paths: mockPaths(),
        version: "0.1.0",
        event_count: s.events.length,
      } satisfies T.Bootstrap;
    case "list_events":
      return sortedEvents(s.events);
    case "get_event": {
      const ev = s.events.find((e) => e.id === args.id);
      if (!ev) throw new Error("事件不存在");
      return ev;
    }
    case "save_event": {
      const inp: T.EventInput = args.input || ({} as T.EventInput);
      const title = String(inp.title || "").trim();
      if (!title) throw new Error("标题不能为空");
      if (!/^\d{4}-\d{2}-\d{2}$/.test(String(inp.date || ""))) throw new Error("日期格式应为 YYYY-MM-DD");
      const allDay = Boolean(inp.all_day);
      let start = "";
      let end = "";
      if (!allDay) {
        start = normTime(inp.start_time);
        if (!start) throw new Error("请填开始时间");
        const rawEnd = (inp.end_time || "").trim();
        end = rawEnd ? normTime(rawEnd) : "";
        if (rawEnd && !end) throw new Error("结束时间格式应为 HH:MM");
        if (!end || end === start) end = addHour(start);
      }
      const legacyRemind = REMINDS.includes(inp.remind) ? inp.remind : "none";
      const reminders = cleanReminders(inp.reminders, legacyRemind);
      const remind = legacyRemindFromOffsets(reminders);
      const repeat = REPEATS.includes(inp.repeat) ? inp.repeat : "none";
      const interval = Math.min(1000, Math.max(1, Number(inp.repeat_interval) || 1));
      let until = inp.repeat_until ? String(inp.repeat_until).trim() : "";
      if (repeat === "none") until = "";
      else if (until && until < String(inp.date)) throw new Error("重复截止日期不能早于事件日期");
      const byday = cleanByday(inp.byday, repeat);
      const exdates = repeat === "none" ? [] : cleanDateList(inp.exdates);
      const rdates = cleanDateList(inp.rdates);
      const category = cleanCategory(inp.category);
      const color = validColor(inp.color || "orange");
      const notes = String(inp.notes || "").trimEnd();
      const now = nowIso();
      if (inp.id) {
        const idx = s.events.findIndex((e) => e.id === inp.id);
        if (idx < 0) throw new Error("事件不存在");
        const old = s.events[idx];
        const next: T.EventItem = {
          ...old,
          title,
          date: inp.date,
          all_day: allDay,
          start_time: start,
          end_time: end,
          notes,
          color,
          remind,
          reminders,
          repeat,
          repeat_interval: interval,
          repeat_until: until || null,
          repeat_count: repeat === "none" ? null : inp.repeat_count && inp.repeat_count > 0 ? inp.repeat_count : null,
          byday,
          category,
          exdates,
          rdates,
          updated_at: now,
        };
        if (scheduleChanged(old, next)) next.reminded_keys = [];
        s.events[idx] = next;
        save(s);
        emit("events-changed");
        return next;
      }
      const ev: T.EventItem = {
        id: `ev-${Date.now()}-${Math.floor(Math.random() * 1000)}`,
        title,
        date: inp.date,
        all_day: allDay,
        start_time: start,
        end_time: end,
        notes,
        color,
        remind,
        reminders,
        repeat,
        repeat_interval: interval,
        repeat_until: until || null,
        repeat_count: repeat === "none" ? null : inp.repeat_count && inp.repeat_count > 0 ? inp.repeat_count : null,
        byday,
        category,
        exdates,
        rdates,
        reminded_keys: [],
        created_at: now,
        updated_at: now,
      };
      s.events.push(ev);
      save(s);
      emit("events-changed");
      return ev;
    }
    case "delete_event": {
      const before = s.events.length;
      s.events = s.events.filter((e) => e.id !== args.id);
      if (s.events.length === before) throw new Error("事件不存在");
      save(s);
      emit("events-changed");
      return null;
    }
    case "list_occurrences":
      return occurrencesForRange(s.events, String(args.from), String(args.to));
    case "search_events": {
      const q = String(args.query || "").trim().toLowerCase();
      return [...s.events]
        .filter((e) => !q || e.title.toLowerCase().includes(q) || e.notes.toLowerCase().includes(q) || e.date.includes(q))
        .sort((a, b) => b.date.localeCompare(a.date) || a.start_time.localeCompare(b.start_time));
    }
    case "get_holidays":
      return s.holidays;
    case "toggle_calendar": {
      s.settings.calendar_visible = !s.settings.calendar_visible;
      save(s);
      emit("calendar-visibility", s.settings.calendar_visible);
      emit("settings-changed", s.settings);
      return s.settings.calendar_visible;
    }
    case "show_calendar":
      s.settings.calendar_visible = true;
      save(s);
      emit("calendar-visibility", true);
      emit("settings-changed", s.settings);
      return true;
    case "hide_calendar":
      s.settings.calendar_visible = false;
      save(s);
      emit("calendar-visibility", false);
      emit("settings-changed", s.settings);
      return false;
    case "set_calendar_window_state":
      s.settings.calendar_window = args.winState || null;
      save(s);
      return null;
    case "get_settings":
      return s.settings;
    case "save_settings": {
      const old = s.settings;
      const incoming: T.Settings = { ...old, ...args.settings };
      if (!String(incoming.hotkey_toggle_calendar || "").trim()) throw new Error("热键不能为空");
      incoming.hotkey_toggle_calendar = incoming.hotkey_toggle_calendar.trim();
      incoming.data_dir = old.data_dir;
      incoming.last_backup = old.last_backup;
      incoming.calendar_window = old.calendar_window;
      incoming.calendar_visible = old.calendar_visible;
      incoming.backup_keep = Math.min(100, Math.max(1, incoming.backup_keep || 10));
      if (!["light", "dark", "system"].includes(incoming.theme)) incoming.theme = "system";
      const cats: T.Category[] = [];
      for (const c of incoming.categories || []) {
        const name = String(c?.name || "").trim();
        if (!name) continue;
        if (name.length > 20) throw new Error("分类名称太长（最多 20 字）");
        if (cats.some((x) => x.name === name)) continue;
        if (cats.length >= 12) throw new Error("分类最多 12 个");
        cats.push({ name, color: validColor(String(c?.color || "orange")) });
      }
      incoming.categories = cats;
      const ai = { ...defaultAi(), ...(incoming.ai || {}) };
      ai.enabled = ai.enabled !== false;
      ai.base_url = String(ai.base_url || "").trim().replace(/\/+$/, "");
      if (ai.base_url && !/^https?:\/\//.test(ai.base_url)) throw new Error("AI 接口地址要以 http:// 或 https:// 开头");
      if (ai.base_url.length > 300) throw new Error("AI 接口地址太长");
      ai.model = String(ai.model || "").trim();
      if (ai.model.length > 60) throw new Error("AI 模型名太长，最多 60 个字符");
      ai.api_key = String(ai.api_key || "").trim();
      if (ai.api_key.length > 200) throw new Error("AI 密钥太长");
      incoming.ai = ai;
      s.settings = incoming;
      save(s);
      emit("settings-changed", s.settings);
      return s.settings;
    }
    case "parse_event_nl": {
      const text = String(args.text || "").trim();
      if (!text) throw new Error("先输入一句话，例如：明天下午3点开会 1小时，提前15分钟提醒");
      if (text.length > 500) throw new Error("这句话太长了，最多 500 字");
      const today = localDateStr(new Date());
      const result: T.ParsedEvent = {
        title: text.includes("评审") ? "项目评审" : "开会",
        date: text.includes("今天") ? today : addDaysStr(today, 1),
        start_time: "15:00",
        end_time: "16:00",
        all_day: false,
        reminder_minutes: text.includes("不提醒") ? null : 15,
        recurrence: text.includes("每天") ? "daily" : "none",
      };
      return result;
    }
    case "get_hotkey_errors":
      return [];
    case "set_data_dir":
      throw new Error("浏览器预览不支持修改数据目录");
    case "data_usage": {
      const eventsBytes = JSON.stringify(s.events).length;
      return {
        paths: mockPaths(),
        data_bytes: eventsBytes + JSON.stringify(s.holidays).length,
        events_bytes: eventsBytes,
        backups_bytes: s.settings.last_backup ? 1024 : 0,
        backup_count: s.settings.last_backup ? 1 : 0,
        webview_bytes: 0,
        program_bytes: 0,
        event_count: s.events.length,
      } satisfies T.DataUsage;
    }
    case "backup_now":
      s.settings.last_backup = nowIso();
      save(s);
      emit("data-changed");
      return "（浏览器预览）备份已完成";
    case "clear_backups":
      s.settings.last_backup = null;
      save(s);
      emit("data-changed");
      return null;
    case "clear_webview_cache":
      return 0;
    case "open_folder":
      return null;
    case "export_data":
      return "桌面日程-导出.zip";
    case "export_ics":
      return "桌面日程-导出.ics";
    case "import_path":
      return { imported: 0, skipped: 0 } satisfies T.ImportResult;
    case "open_url":
      if (localStorage.getItem("deskcalendar-mock-no-popup") !== "1") window.open(args.url, "_blank", "noopener");
      return null;
    case "open_settings":
      if (localStorage.getItem("deskcalendar-mock-no-popup") !== "1") {
        window.open("/?view=settings", "settings", "width=820,height=700");
      }
      return null;
    case "open_manager":
      if (args.action) localStorage.setItem(ACTION_KEY, JSON.stringify(args.action));
      if (localStorage.getItem("deskcalendar-mock-no-popup") !== "1") {
        window.open("/?view=manager", "manager", "width=1060,height=740");
      }
      return null;
    case "take_manager_action": {
      const raw = localStorage.getItem(ACTION_KEY);
      if (!raw) return null;
      localStorage.removeItem(ACTION_KEY);
      try {
        return JSON.parse(raw);
      } catch {
        return null;
      }
    }
    case "take_settings_tab":
      return null;
    case "window_ready":
    case "quit_app":
    case "uninstall_app":
      return null;
    default:
      throw new Error(`mock 未实现命令：${cmd}`);
  }
}

export { occurrenceFromEvent };
