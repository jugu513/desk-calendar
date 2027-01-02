import type * as T from "./types";
import { addDaysStr, localDateStr, occurrenceFromEvent, occurrencesForRange } from "./recurrence";
import { AI_BASE_URL_ERROR, legacyRemindFromOffsets, remindOffsetFromLegacy, validAiBaseUrl } from "./ui";

const KEY = "deskcalendar-mock-v1";
const ACTION_KEY = "deskcalendar-mock-action";
const BUILTIN_AI_BASE = "https://spark-api-open.xf-yun.com/v1";

interface MockState {
  events: T.EventItem[];
  settings: T.Settings;
  holidays: T.HolidaysFile;
  aiHistory: T.AiHistoryEntry[];
}

type MockUndoStep =
  | { kind: "create"; id: string }
  | { kind: "update"; before: T.EventItem }
  | { kind: "delete"; before: T.EventItem };

interface MockUndoData {
  created: string[];
  before: T.EventItem[];
  deleted: T.EventItem[];
  steps?: MockUndoStep[];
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
  return { enabled: true, base_url: "", model: "", api_key: "", mode: "standard" };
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
    templates: [],
    ai: defaultAi(),
    week_work_only: false,
    remind_sound: "beep",
    dnd_start: "",
    dnd_end: "",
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
    source_uid: "",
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
  return { events: seedEvents(), settings: defaultSettings(), holidays: sampleHolidays(), aiHistory: [] };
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
      parsed.aiHistory = Array.isArray(parsed.aiHistory) ? parsed.aiHistory : [];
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

function mockMode(m: unknown): "fast" | "standard" | "precise" {
  const s = String(m ?? "").trim();
  return s === "fast" || s === "precise" ? s : "standard";
}

function toMinutes(t: string): number | null {
  const m = /^(\d{1,2}):(\d{2})$/.exec((t || "").trim());
  if (!m) return null;
  const h = Number(m[1]);
  const mi = Number(m[2]);
  if (h > 23 || mi > 59) return null;
  return h * 60 + mi;
}

function fmtMinutes(n: number): string {
  const v = ((n % 1440) + 1440) % 1440;
  return `${pad2(Math.floor(v / 60))}:${pad2(v % 60)}`;
}

function dslQuote(s: string): string {
  return `"${s.replace(/\\/g, "\\\\").replace(/"/g, '\\"').replace(/\n/g, "\\n").replace(/\t/g, "\\t")}"`;
}

function mockChoice(instruction: string): "create" | "update" | "move" | "delete" {
  const text = instruction.trim();
  if (/取消|删除|删掉|去掉/.test(text)) return "delete";
  if (/移到|挪到|推迟|延期|改到/.test(text)) return "move";
  if (/修改|改一下|改名|改时间|调整|更新|改成|改/.test(text)) return "update";
  return "create";
}

function buildMockPlan(instruction: string, s: MockState): string {
  const text = instruction.trim();
  const today = localDateStr(new Date());
  let rest = text;
  const action = mockChoice(text);

  const dateOffsets: Record<string, number> = { 今天: 0, 明天: 1, 后天: 2, 大后天: 3 };
  const dateTokens: string[] = [];
  rest = rest.replace(/大后天|后天|明天|今天/g, (w) => {
    dateTokens.push(addDaysStr(today, dateOffsets[w] ?? 0));
    return " ";
  });
  const date = action === "move" && dateTokens.length ? dateTokens[dateTokens.length - 1] : dateTokens[0] || today;

  // 提醒先解析，避免把「提前15分钟」当成事件时长
  let remind = "none";
  const remMatch = /提前\s*(\d+)\s*(分钟|小时|钟头|天)/.exec(rest);
  if (remMatch) {
    const n = Number(remMatch[1]);
    const unit = remMatch[2];
    remind = String(unit === "分钟" ? n : unit === "天" ? n * 1440 : n * 60);
    rest = rest.replace(remMatch[0], " ");
  } else if (/不提醒/.test(rest)) {
    rest = rest.replace(/不提醒/g, " ");
  }

  const allDay = /全天|整天/.test(rest);
  if (allDay) rest = rest.replace(/全天|整天/g, " ");

  let durationMin = 60;
  const durH = /(\d+(?:\.\d+)?|半)\s*(小时|钟头)/.exec(rest);
  if (durH) {
    const hours = durH[1] === "半" ? 0.5 : Number(durH[1]);
    durationMin = Math.max(1, Math.round(hours * 60));
    rest = rest.replace(durH[0], " ");
  } else {
    const durM = /(\d+)\s*分钟/.exec(rest);
    if (durM) {
      durationMin = Math.max(1, Number(durM[1]));
      rest = rest.replace(durM[0], " ");
    }
  }

  let startTime = "";
  const tm = /(上午|早上|中午|下午|傍晚|晚上)?\s*(\d{1,2})\s*[点:：]\s*(半|\d{1,2})?/.exec(rest);
  if (tm) {
    let hour = Number(tm[2]);
    const min = tm[3] === "半" ? 30 : tm[3] ? Number(tm[3]) : 0;
    if (Number.isFinite(hour) && hour <= 23 && min <= 59) {
      const period = tm[1] || "";
      if ((period === "下午" || period === "傍晚" || period === "晚上" || period === "中午") && hour < 12) hour += 12;
      startTime = `${pad2(hour)}:${pad2(min)}`;
    }
    rest = rest.replace(tm[0], " ");
  }

  let repeat = "none";
  const repeatPairs: [RegExp, string][] = [
    [/每天|每日/, "daily"],
    [/每周|每星期/, "weekly"],
    [/每月/, "monthly"],
    [/每年/, "yearly"],
  ];
  for (const [re, val] of repeatPairs) {
    if (re.test(rest)) {
      repeat = val;
      rest = rest.replace(re, " ");
      break;
    }
  }

  let category = "";
  const catMatch = /(?:分类|类别)\s*[=:：]\s*"?([^"\s，,]+)"?/.exec(rest);
  if (catMatch) {
    category = catMatch[1];
    rest = rest.replace(catMatch[0], " ");
  } else {
    const known = (s.settings.categories || []).find((c) => c.name && rest.includes(c.name));
    if (known) category = known.name;
  }

  let title = rest
    .replace(/[，,。；;、.!！?？]+/g, " ")
    .replace(/帮我|请|一下|把|将|安排|新建|添加|创建|记一下|提醒我|我要把|我要|我有个|我有一个/g, " ")
    .replace(/取消|删除|删掉|去掉|修改|改一下|改名|改时间|调整|更新|改成|改到|移到|挪到|推迟|延期|提醒|改/g, " ")
    .replace(/\b(?:create|update|move|delete)\b/gi, " ")
    .replace(/(?:的)?(?:日程|事件)$/g, " ")
    .replace(/\s+/g, " ")
    .trim();
  title = title.replace(/^[的把到]+|[的把到]+$/g, "").trim();
  if (!title) {
    if (action === "create") title = "新日程";
    else throw new Error("没识别出要操作的日程标题");
  }

  if (action === "delete") {
    return `delete ${dslQuote(title)}${dateTokens.length ? ` date=${date}` : ""}`;
  }
  if (action === "move") {
    const start = startTime || "09:00";
    const end = fmtMinutes((toMinutes(start) ?? 540) + durationMin);
    return `move ${dslQuote(title)} date=${date} start=${start} end=${end}`;
  }
  if (action === "update") {
    const parts = [`update ${dslQuote(title)}`];
    if (dateTokens.length) parts.push(`date=${date}`);
    let changed = false;
    if (startTime) {
      parts.push(`start=${startTime}`);
      parts.push(`end=${fmtMinutes((toMinutes(startTime) ?? 540) + durationMin)}`);
      changed = true;
    }
    if (remind !== "none") {
      parts.push(`remind=${remind}`);
      changed = true;
    }
    if (repeat !== "none") {
      parts.push(`repeat=${repeat}`);
      changed = true;
    }
    if (category) {
      parts.push(`category=${dslQuote(category)}`);
      changed = true;
    }
    if (!changed) parts.push(`notes=${dslQuote(text)}`);
    return parts.join(" ");
  }
  if (allDay) {
    const parts = [`create ${dslQuote(title)} date=${date} all_day=true`, `remind=${remind}`, `repeat=${repeat}`];
    if (category) parts.push(`category=${dslQuote(category)}`);
    return parts.join(" ");
  }
  const start = startTime || "09:00";
  const end = fmtMinutes((toMinutes(start) ?? 540) + durationMin);
  const parts = [`create ${dslQuote(title)} date=${date} start=${start} end=${end}`, `remind=${remind}`, `repeat=${repeat}`];
  if (category) parts.push(`category=${dslQuote(category)}`);
  return parts.join(" ");
}

function readMockQuoted(line: string, start: number, lineNo: number): [string, number] {
  let i = start + 1;
  let out = "";
  while (i < line.length) {
    const c = line[i];
    if (c === '"') return [out, i + 1];
    if (c === "\\") {
      i++;
      if (i >= line.length) throw new Error(`第 ${lineNo} 行：引号没有闭合`);
      const n = line[i];
      if (n === '"') out += '"';
      else if (n === "\\") out += "\\";
      else if (n === "n") out += "\n";
      else if (n === "t") out += "\t";
      else out += "\\" + n;
      i++;
    } else {
      out += c;
      i++;
    }
  }
  throw new Error(`第 ${lineNo} 行：引号没有闭合`);
}

type MockDslToken = { kind: "pos"; value: string } | { kind: "kw"; key: string; value: string };

function tokenizeMockDsl(line: string, lineNo: number): MockDslToken[] {
  const tokens: MockDslToken[] = [];
  let i = 0;
  while (i < line.length) {
    while (i < line.length && /\s/.test(line[i])) i++;
    if (i >= line.length) break;
    if (line[i] === '"') {
      const [v, next] = readMockQuoted(line, i, lineNo);
      i = next;
      tokens.push({ kind: "pos", value: v });
      continue;
    }
    let word = "";
    let sawEq = false;
    while (i < line.length && !/\s/.test(line[i])) {
      if (line[i] === "=" && !sawEq) {
        sawEq = true;
        i++;
        break;
      }
      word += line[i];
      i++;
    }
    if (sawEq) {
      if (!word) throw new Error(`第 ${lineNo} 行：参数名不能为空`);
      if (i < line.length && line[i] === '"') {
        const [v, next] = readMockQuoted(line, i, lineNo);
        i = next;
        tokens.push({ kind: "kw", key: word, value: v });
      } else {
        let v = "";
        while (i < line.length && !/\s/.test(line[i])) {
          v += line[i];
          i++;
        }
        tokens.push({ kind: "kw", key: word, value: v });
      }
    } else if (word) {
      tokens.push({ kind: "pos", value: word });
    }
  }
  return tokens;
}

interface MockDslOp {
  op: string;
  pos: string[];
  kv: Record<string, string>;
  lineNo: number;
}

function parseMockPlan(plan: string): MockDslOp[] {
  const ops: MockDslOp[] = [];
  const lines = plan.split(/\r?\n/);
  for (let idx = 0; idx < lines.length; idx++) {
    const raw = lines[idx].trim();
    const lineNo = idx + 1;
    if (!raw || raw.startsWith("#") || raw.startsWith("```")) continue;
    const tokens = tokenizeMockDsl(raw, lineNo);
    if (!tokens.length) continue;
    const first = tokens.shift()!;
    if (first.kind !== "pos") throw new Error(`第 ${lineNo} 行：缺少操作名`);
    if (!["create", "update", "move", "delete"].includes(first.value)) {
      throw new Error(`第 ${lineNo} 行：不认识的操作「${first.value}」`);
    }
    const pos: string[] = [];
    const kv: Record<string, string> = {};
    for (const t of tokens) {
      if (t.kind === "pos") pos.push(t.value);
      else {
        if (Object.prototype.hasOwnProperty.call(kv, t.key)) throw new Error(`第 ${lineNo} 行：参数「${t.key}」重复`);
        kv[t.key] = t.value;
      }
    }
    ops.push({ op: first.value, pos, kv, lineNo });
  }
  if (!ops.length) throw new Error("计划里没有可执行的操作");
  return ops;
}

function mockCandidateLabel(ev: T.EventItem): string {
  if (ev.all_day) return `${ev.id}（${ev.date} 全天）`;
  if (!ev.start_time) return `${ev.id}（${ev.date}）`;
  return `${ev.id}（${ev.date} ${ev.start_time}）`;
}

function mockFindEvent(s: MockState, title: string, date?: string, id?: string): T.EventItem {
  if (id) {
    const ev = s.events.find((e) => e.id === id);
    if (!ev) throw new Error(`找不到 id 为「${id}」的事件`);
    return ev;
  }
  const matches = sortedEvents(s.events).filter((e) => e.title === title && (!date || e.date === date));
  if (!matches.length) {
    throw new Error(date ? `找不到标题为「${title}」（${date}）的事件` : `找不到标题为「${title}」的事件`);
  }
  if (matches.length > 1) {
    const candidates = matches.map(mockCandidateLabel).join("、");
    throw new Error(`找到 ${matches.length} 个标题为「${title}」的事件，请用 date= 或 id= 指定：${candidates}`);
  }
  return matches[0];
}

function mockTimeLabel(ev: T.EventItem): string {
  if (ev.all_day) return "全天";
  return ev.end_time ? `${ev.start_time}-${ev.end_time}` : ev.start_time;
}

function mockParseTimeArg(v: string, field: string, lineNo: number): string {
  const t = normTime(v);
  if (!t) throw new Error(`第 ${lineNo} 行：${field} 时间格式应为 HH:MM`);
  return t;
}

function mockParseRemindArg(v: string, lineNo: number): number | null {
  if (v === "none") return null;
  const n = Number(v);
  if (!Number.isInteger(n) || n < 0 || n > 7 * 1440) {
    throw new Error(`第 ${lineNo} 行：remind 应为分钟数（0 到 10080）或 none`);
  }
  return n;
}

function mockParseRepeatArg(v: string, lineNo: number): string {
  if (!REPEATS.includes(v)) throw new Error(`第 ${lineNo} 行：repeat 只能是 none / daily / weekly / monthly / yearly`);
  return v;
}

function applyMockPlan(s: MockState, plan: string, undo: MockUndoData): string[] {
  const ops = parseMockPlan(plan);
  if (!Array.isArray(undo.steps)) undo.steps = [];
  const backupEvents = s.events.map((e) => ({ ...e }));
  const messages: string[] = [];
  for (let idx = 0; idx < ops.length; idx++) {
    const op = ops[idx];
    try {
      const kv = op.kv;
      const now = nowIso();
      if (op.op === "create") {
        const title = String(op.pos[0] || "").trim();
        if (!title) throw new Error(`第 ${op.lineNo} 行：create 需要一个标题`);
        if (Array.from(title).length > 200) throw new Error(`第 ${op.lineNo} 行：标题太长（最多 200 字）`);
        const date = String(kv.date || "").trim();
        if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) throw new Error(`第 ${op.lineNo} 行：create 缺少 date 参数`);
        let allDay = false;
        if (kv.all_day !== undefined) {
          if (kv.all_day === "true") allDay = true;
          else if (kv.all_day === "false") allDay = false;
          else throw new Error(`第 ${op.lineNo} 行：all_day 只能是 true 或 false`);
        }
        let start = "";
        let end = "";
        if (!allDay) {
          start = kv.start !== undefined ? mockParseTimeArg(kv.start, "start", op.lineNo) : "09:00";
          if (kv.end !== undefined) end = mockParseTimeArg(kv.end, "end", op.lineNo);
          else end = addHour(start);
          if (end === start) end = addHour(start);
        }
        let reminders: number[] = [];
        if (kv.remind !== undefined) {
          const n = mockParseRemindArg(kv.remind, op.lineNo);
          if (n != null) reminders = [n];
        }
        const repeat = kv.repeat !== undefined ? mockParseRepeatArg(kv.repeat, op.lineNo) : "none";
        const ev: T.EventItem = {
          id: `ev-${Date.now()}-${Math.floor(Math.random() * 1000)}`,
          title,
          date,
          all_day: allDay,
          start_time: start,
          end_time: end,
          notes: String(kv.notes || "").trimEnd(),
          color: "orange",
          remind: legacyRemindFromOffsets(reminders),
          repeat,
          repeat_interval: 1,
          repeat_until: null,
          repeat_count: null,
          byday: [],
          category: cleanCategory(kv.category || ""),
          reminders,
          exdates: [],
          rdates: [],
          source_uid: "",
          reminded_keys: [],
          created_at: now,
          updated_at: now,
        };
        s.events.push(ev);
        undo.created.push(ev.id);
        undo.steps!.push({ kind: "create", id: ev.id });
        messages.push(`已新建日程：${ev.title} ${ev.date} ${mockTimeLabel(ev)}`);
        continue;
      }
      if (op.op === "update") {
        const matchTitle = String(op.pos[0] || "").trim();
        const existing = mockFindEvent(s, matchTitle, kv.date, kv.id);
        const before = { ...existing };
        const next: T.EventItem = { ...existing };
        if (kv.title !== undefined) {
          const t = kv.title.trim();
          if (!t) throw new Error(`第 ${op.lineNo} 行：标题不能为空`);
          if (Array.from(t).length > 200) throw new Error(`第 ${op.lineNo} 行：标题太长（最多 200 字）`);
          next.title = t;
        }
        if (kv.all_day !== undefined) {
          if (kv.all_day === "true") next.all_day = true;
          else if (kv.all_day === "false") {
            next.all_day = false;
            if (!next.start_time) {
              next.start_time = "09:00";
              next.end_time = "10:00";
            }
          } else throw new Error(`第 ${op.lineNo} 行：all_day 只能是 true 或 false`);
        }
        if (kv.start !== undefined) next.start_time = mockParseTimeArg(kv.start, "start", op.lineNo);
        if (kv.end !== undefined) next.end_time = mockParseTimeArg(kv.end, "end", op.lineNo);
        if (kv.remind !== undefined) {
          const n = mockParseRemindArg(kv.remind, op.lineNo);
          next.reminders = n == null ? [] : [n];
          next.remind = legacyRemindFromOffsets(next.reminders);
        }
        if (kv.repeat !== undefined) {
          next.repeat = mockParseRepeatArg(kv.repeat, op.lineNo);
          if (next.repeat === "none") {
            next.repeat_interval = 1;
            next.repeat_until = null;
            next.repeat_count = null;
            next.byday = [];
            next.exdates = [];
          }
        }
        if (kv.category !== undefined) next.category = cleanCategory(kv.category);
        if (kv.notes !== undefined) next.notes = String(kv.notes).trimEnd();
        if (next.all_day) {
          next.start_time = "";
          next.end_time = "";
        } else {
          if (!next.start_time) next.start_time = "09:00";
          if (!next.end_time || next.end_time === next.start_time) next.end_time = addHour(next.start_time);
        }
        next.updated_at = now;
        if (scheduleChanged(existing, next)) next.reminded_keys = [];
        s.events[s.events.findIndex((e) => e.id === existing.id)] = next;
        undo.before.push(before);
        undo.steps!.push({ kind: "update", before });
        messages.push(`已更新日程：${next.title} ${next.date} ${mockTimeLabel(next)}`);
        continue;
      }
      if (op.op === "move") {
        const matchTitle = String(op.pos[0] || "").trim();
        const date = String(kv.date || "").trim();
        if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) throw new Error(`第 ${op.lineNo} 行：move 缺少 date 参数`);
        const existing = mockFindEvent(s, matchTitle, undefined, kv.id);
        const before = { ...existing };
        const next: T.EventItem = { ...existing, date };
        if (kv.start !== undefined || kv.end !== undefined) {
          if (next.all_day) {
            next.all_day = false;
            if (!next.start_time) next.start_time = "09:00";
            if (!next.end_time) next.end_time = "10:00";
          }
          if (kv.start !== undefined) next.start_time = mockParseTimeArg(kv.start, "start", op.lineNo);
          if (kv.end !== undefined) next.end_time = mockParseTimeArg(kv.end, "end", op.lineNo);
        }
        if (!next.all_day) {
          if (!next.start_time) next.start_time = "09:00";
          if (!next.end_time || next.end_time === next.start_time) next.end_time = addHour(next.start_time);
        }
        next.updated_at = now;
        if (scheduleChanged(existing, next)) next.reminded_keys = [];
        s.events[s.events.findIndex((e) => e.id === existing.id)] = next;
        undo.before.push(before);
        undo.steps!.push({ kind: "update", before });
        messages.push(`已移动日程：${next.title} ${next.date} ${mockTimeLabel(next)}`);
        continue;
      }
      const matchTitle = String(op.pos[0] || "").trim();
      const existing = mockFindEvent(s, matchTitle, kv.date, kv.id);
      const before = { ...existing };
      s.events = s.events.filter((e) => e.id !== existing.id);
      undo.deleted.push(before);
      undo.steps!.push({ kind: "delete", before });
      messages.push(`已删除日程：${existing.title} ${existing.date}`);
    } catch (e) {
      s.events = backupEvents;
      const msg = e instanceof Error ? e.message : String(e);
      throw new Error(`第 ${idx + 1} 条操作失败，已回滚本次全部改动：${msg}`);
    }
  }
  return messages;
}

function mockLocalStamp(d: Date): string {
  return `${localDateStr(d)} ${pad2(d.getHours())}:${pad2(d.getMinutes())}:${pad2(d.getSeconds())}`;
}

export async function mockInvoke(cmd: string, args: Record<string, any>): Promise<any> {
  const s = load();
  switch (cmd) {
    case "bootstrap":
      return {
        settings: s.settings,
        holidays: s.holidays,
        paths: mockPaths(),
        version: "0.1.2",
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
      if (Array.from(title).length > 200) throw new Error("标题太长（最多 200 字）");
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
      const category = String(inp.category ?? "").trim();
      if (Array.from(category).length > 20) throw new Error("分类名称太长（最多 20 字）");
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
        source_uid: "",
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
    case "save_holidays": {
      const f = args.file && typeof args.file === "object" ? args.file : {};
      const rawDays = f.days && typeof f.days === "object" ? f.days : {};
      const keys = Object.keys(rawDays);
      if (keys.length > 400) throw new Error("最多 400 条节假日");
      const days: Record<string, { name: string; off: boolean }> = {};
      for (const k of keys) {
        const date = String(k).trim();
        const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(date);
        const dt = m ? new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3])) : null;
        if (!m || !dt || dt.getFullYear() !== Number(m[1]) || dt.getMonth() !== Number(m[2]) - 1 || dt.getDate() !== Number(m[3])) {
          throw new Error(`日期格式不对：${date}`);
        }
        const src = rawDays[k] || {};
        days[date] = { name: Array.from(String(src.name || "").trim()).slice(0, 20).join(""), off: src.off !== false };
      }
      s.holidays = { version: 1, note: Array.from(String(f.note || "").trim()).slice(0, 200).join(""), days };
      save(s);
      emit("holidays-changed", s.holidays);
      return s.holidays;
    }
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
        if (Array.from(name).length > 20) throw new Error("分类名称太长（最多 20 字）");
        if (cats.some((x) => x.name === name)) continue;
        if (cats.length >= 12) throw new Error("分类最多 12 个");
        cats.push({ name, color: validColor(String(c?.color || "orange")) });
      }
      incoming.categories = cats;
      incoming.week_work_only = Boolean(incoming.week_work_only);
      incoming.remind_sound = ["beep", "ding", "chime", "none"].includes(String(incoming.remind_sound)) ? String(incoming.remind_sound) : "beep";
      const hhmm = (raw: unknown): string => {
        const m = /^(\d{1,2}):(\d{2})$/.exec(String(raw ?? "").trim());
        if (!m) return "";
        const h = Number(m[1]);
        const mi = Number(m[2]);
        return h <= 23 && mi <= 59 ? `${String(h).padStart(2, "0")}:${String(mi).padStart(2, "0")}` : "";
      };
      incoming.dnd_start = hhmm(incoming.dnd_start);
      incoming.dnd_end = hhmm(incoming.dnd_end);
      if (!incoming.dnd_start || !incoming.dnd_end || incoming.dnd_start === incoming.dnd_end) {
        incoming.dnd_start = "";
        incoming.dnd_end = "";
      }
      const ai = { ...defaultAi(), ...(incoming.ai || {}) };
      ai.enabled = ai.enabled !== false;
      ai.base_url = String(ai.base_url || "").trim().replace(/\/+$/, "");
      if (ai.base_url && !validAiBaseUrl(ai.base_url)) throw new Error(AI_BASE_URL_ERROR);
      if (Array.from(ai.base_url).length > 300) throw new Error("接口地址太长");
      ai.model = String(ai.model || "").trim();
      if (Array.from(ai.model).length > 60) throw new Error("模型名太长，最多 60 个字符");
      ai.api_key = String(ai.api_key || "").trim();
      if (Array.from(ai.api_key).length > 200) throw new Error("密钥太长");
      if (ai.base_url && ai.base_url !== BUILTIN_AI_BASE) {
        if (!ai.api_key) {
          throw new Error("自定义接口地址时必须填写自己的 API 密钥（使用内置模型请留空地址）");
        }
        if (!ai.model) {
          throw new Error("自定义接口地址时请填写模型名（使用内置模型请留空地址）");
        }
      }
      ai.mode = mockMode(ai.mode);
      incoming.ai = ai;
      s.settings = incoming;
      save(s);
      emit("settings-changed", s.settings);
      return s.settings;
    }
    case "parse_event_nl": {
      const text = String(args.text || "").trim();
      if (!text) throw new Error("先输入一句话，例如：明天下午3点开会 1小时，提前15分钟提醒");
      if (Array.from(text).length > 500) throw new Error("这句话太长了，最多 500 字");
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
    case "ai_plan_calendar": {
      const instruction = String(args.instruction || "").trim();
      if (!instruction) throw new Error("输入一句话，例如：明天下午3点开会 1小时，提前15分钟提醒");
      if (Array.from(instruction).length > 500) throw new Error("这句话太长了，最多 500 字");
      const ai = s.settings.ai || defaultAi();
      if (ai.enabled === false) throw new Error("智能增强未开启，请先到设置里开启");
      const mode = mockMode(ai.mode);
      const plan = buildMockPlan(instruction, s);
      const choice = mockChoice(instruction);
      const review =
        mode === "fast"
          ? "快速模式：直接生成，未做复核"
          : mode === "precise"
            ? "精准模式：多轮检查通过"
            : "标准模式：检查通过";
      return {
        mode,
        plan,
        review,
        authorized: true,
        rounds: (mode === "fast" ? 1 : mode === "precise" ? 3 : 2) + 1,
        choice,
      } satisfies T.AiPlan;
    }
    case "ai_apply_calendar": {
      const instruction = String(args.instruction || "").trim();
      const rawPlan = args.plan;
      const planObj: T.AiPlan | null =
        rawPlan && typeof rawPlan === "object"
          ? (rawPlan as T.AiPlan)
          : typeof rawPlan === "string"
            ? { mode: mockMode(s.settings.ai?.mode), plan: rawPlan, review: "", authorized: true, rounds: 1, choice: "" }
            : null;
      const planText = String(planObj?.plan || "").trim();
      if (!planText) throw new Error("没有可执行的计划");
      const undo: MockUndoData = { created: [], before: [], deleted: [], steps: [] };
      const now = new Date();
      const baseEntry = {
        at: mockLocalStamp(now),
        instruction: Array.from(instruction).slice(0, 500).join(""),
        mode: String(planObj?.mode || mockMode(s.settings.ai?.mode)),
        plan: planText,
        review: String(planObj?.review || ""),
        authorized: Boolean(planObj?.authorized),
        rounds: Number(planObj?.rounds) || 1,
        choice: String(planObj?.choice || mockChoice(instruction)),
      };
      let messages: string[];
      try {
        messages = applyMockPlan(s, planText, undo);
      } catch (e) {
        const msg = e instanceof Error ? e.message : String(e);
        const failEntry: T.AiHistoryEntry = {
          id: `h-${now.getTime()}`,
          ...baseEntry,
          messages: [msg],
          undoable: false,
          undone: false,
          undo_note: "执行失败，已自动回滚",
          undo_data: JSON.stringify({ created: [], before: [], deleted: [], steps: [] }),
        };
        s.aiHistory = [failEntry, ...(s.aiHistory || [])].slice(0, 100);
        save(s);
        throw new Error(msg);
      }
      const id = `h-${now.getTime()}`;
      const entry: T.AiHistoryEntry = {
        id,
        ...baseEntry,
        messages,
        undoable: (undo.steps?.length || 0) > 0,
        undone: false,
        undo_note: "",
        undo_data: JSON.stringify(undo),
      };
      s.aiHistory = [entry, ...(s.aiHistory || [])].slice(0, 100);
      save(s);
      emit("events-changed");
      return { messages, history_id: id } satisfies T.AiApplyResult;
    }
    case "ai_history_list":
      return [...(s.aiHistory || [])].slice(0, 100);
    case "ai_history_undo": {
      const id = String(args.id || "");
      const list = s.aiHistory || [];
      const entry = list.find((e) => e.id === id);
      if (!entry) throw new Error("找不到这条操作记录");
      if (entry.undone) throw new Error("这条记录已经撤回过了");
      if (!entry.undoable) throw new Error("这条记录不支持撤回");
      let undo: MockUndoData;
      try {
        undo = JSON.parse(entry.undo_data || "{}") as MockUndoData;
      } catch {
        throw new Error("这条记录的撤回数据已损坏");
      }
      const steps: MockUndoStep[] =
        Array.isArray(undo.steps) && undo.steps.length
          ? undo.steps
          : [
              ...(Array.isArray(undo.created) ? undo.created : []).map((cid) => ({ kind: "create" as const, id: cid })),
              ...(Array.isArray(undo.before) ? undo.before : []).map((snap) => ({ kind: "update" as const, before: snap })),
              ...(Array.isArray(undo.deleted) ? undo.deleted : []).map((snap) => ({ kind: "delete" as const, before: snap })),
            ];
      let count = 0;
      for (let i = steps.length - 1; i >= 0; i--) {
        const step = steps[i];
        if (step.kind === "create") {
          const beforeLen = s.events.length;
          s.events = s.events.filter((e) => e.id !== step.id);
          if (s.events.length !== beforeLen) count++;
        } else {
          const snap = step.before;
          if (!snap || !snap.id) continue;
          const idx = s.events.findIndex((e) => e.id === snap.id);
          if (idx >= 0) s.events[idx] = { ...snap };
          else s.events.push({ ...snap });
          count++;
        }
      }
      const msg = `已撤回 ${count} 项操作`;
      entry.undone = true;
      entry.undo_note = msg;
      s.aiHistory = list;
      save(s);
      emit("events-changed");
      return msg;
    }
    case "get_hotkey_errors":
      return [];
    case "set_data_dir":
      throw new Error("浏览器预览不支持修改数据目录");
    case "data_usage": {
      const encoder = new TextEncoder();
      const eventsBytes = encoder.encode(JSON.stringify(s.events)).length;
      const holidaysBytes = encoder.encode(JSON.stringify(s.holidays)).length;
      return {
        paths: mockPaths(),
        data_bytes: eventsBytes + holidaysBytes,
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
    case "export_ics_event": {
      const ev = s.events.find((e) => e.id === args.id);
      if (!ev) throw new Error("事件不存在");
      const d = ev.date.replace(/-/g, "");
      const start = ev.all_day ? `DTSTART;VALUE=DATE:${d}` : `DTSTART:${d}T${ev.start_time.replace(":", "")}00`;
      return [
        "BEGIN:VCALENDAR",
        "VERSION:2.0",
        "PRODID:-//deskcalendar//mock//CN",
        "BEGIN:VEVENT",
        `UID:${ev.source_uid || `${ev.id}@deskcalendar`}`,
        start,
        `SUMMARY:${ev.title}`,
        "END:VEVENT",
        "END:VCALENDAR",
        "",
      ].join("\r\n");
    }
    case "parse_holidays_text": {
      let parsed: any;
      try {
        parsed = JSON.parse(String(args.text || ""));
      } catch {
        throw new Error("不是有效的节假日文件");
      }
      const rawDays = parsed && typeof parsed.days === "object" && parsed.days ? parsed.days : null;
      if (!rawDays) throw new Error("不是有效的节假日文件");
      const keys = Object.keys(rawDays);
      if (keys.length > 400) throw new Error("最多 400 条节假日");
      const days: Record<string, { name: string; off: boolean }> = {};
      for (const k of keys) {
        const date = String(k).trim();
        const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(date);
        const dt = m ? new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3])) : null;
        if (!m || !dt || dt.getFullYear() !== Number(m[1]) || dt.getMonth() !== Number(m[2]) - 1 || dt.getDate() !== Number(m[3])) {
          throw new Error(`日期格式不对：${date}`);
        }
        const src = rawDays[k] || {};
        days[date] = { name: Array.from(String(src.name || "").trim()).slice(0, 20).join(""), off: src.off !== false };
      }
      return { version: 1, note: Array.from(String(parsed.note || "").trim()).slice(0, 200).join(""), days };
    }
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

// 浏览器预览 / 自动化测试直接调用 mock 命令的入口（仅非 Tauri 环境暴露）
if (typeof window !== "undefined" && !("__TAURI_INTERNALS__" in window)) {
  (window as unknown as { __deskMockInvoke?: typeof mockInvoke }).__deskMockInvoke = mockInvoke;
}

export { occurrenceFromEvent };
