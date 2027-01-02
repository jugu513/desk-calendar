// 离线快速添加：把「明天下午3点开会 1小时」这类一句话解析成日程草稿。
// 纯规则匹配，不调用任何模型，断网可用；认不出的片段留在标题里，交给用户在编辑框里改。
import type { ParsedEvent } from "./types";

const CN_NUM: Record<string, number> = { 零: 0, 一: 1, 二: 2, 两: 2, 三: 3, 四: 4, 五: 5, 六: 6, 七: 7, 八: 8, 九: 9, 十: 10, 十一: 11, 十二: 12 };
const WEEK_CN: Record<string, number> = { 一: 1, 二: 2, 三: 3, 四: 4, 五: 5, 六: 6, 日: 7, 天: 7 };

function pad(n: number): string {
  return String(n).padStart(2, "0");
}

function dstr(d: Date): string {
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}

function addDays(d: Date, n: number): Date {
  return new Date(d.getFullYear(), d.getMonth(), d.getDate() + n);
}

function cnToNum(s: string): number | null {
  if (/^\d+$/.test(s)) return Number(s);
  if (s in CN_NUM) return CN_NUM[s];
  const m = /^十([一二三四五六七八九])?$/.exec(s);
  if (m) return 10 + (m[1] ? CN_NUM[m[1]] : 0);
  return null;
}

function fmtMinutes(total: number): string {
  const m = ((total % 1440) + 1440) % 1440;
  return `${pad(Math.floor(m / 60))}:${pad(m % 60)}`;
}

export interface QuickParseResult extends ParsedEvent {
  /** 认出的字段名，用于界面提示 */
  matched: string[];
  /** 没认出日期 / 时间时为 true */
  guessedDate: boolean;
}

function nextWeekday(today: Date, target: number, forceNextWeek: boolean): Date {
  const cur = today.getDay() === 0 ? 7 : today.getDay();
  let delta = target - cur;
  if (forceNextWeek) delta += delta <= 0 ? 7 : 7;
  else if (delta < 0) delta += 7;
  return addDays(today, delta);
}

export function parseQuickAdd(text: string, now: Date = new Date()): QuickParseResult {
  const raw = (text || "").trim();
  let rest = raw;
  const matched: string[] = [];
  const today = new Date(now.getFullYear(), now.getMonth(), now.getDate());
  let date: Date | null = null;
  let weeklyFor: number | null = null;
  let recurrence = "none";
  let allDay = /(全天|整天|一天)/.test(rest);
  let startMin: number | null = null;
  let endMin: number | null = null;
  let durationMin: number | null = null;
  let reminder: number | null = null;

  const eat = (re: RegExp, fn: (m: RegExpMatchArray) => void, label?: string, global = false): void => {
    const g = global ? new RegExp(re.source, re.flags.includes("g") ? re.flags : re.flags + "g") : re;
    rest = rest.replace(g, (...args: any[]) => {
      const m = args.slice(0, -2) as unknown as RegExpMatchArray;
      fn(m);
      if (label && !matched.includes(label)) matched.push(label);
      return " ";
    });
  };

  // 提醒：不提醒 / 提前 15 分钟 / 提前 1 小时 / 提前 1 天
  eat(/(?:不提醒|不用提醒)/, () => { reminder = null; }, "不提醒");
  eat(/提前\s*(\d+|[一二两三四五六七八九十]+)\s*(分钟|分|小时|钟头|天)/, (m) => {
    const n = cnToNum(m[1]) ?? 0;
    const unit = m[2];
    reminder = unit === "天" ? n * 1440 : /小时|钟头/.test(unit) ? n * 60 : n;
  }, "提醒");
  eat(/提醒我?/, () => { if (reminder === null) reminder = 15; }, "提醒");

  // 重复
  const daily = /每天|每日/.test(rest);
  const weeklyM = /每(?:周|星期|礼拜)([一二三四五六日天])?/.exec(rest);
  const monthlyM = /每月\s*(\d+|[一二三四五六七八九十]+)\s*(?:号|日)/.exec(rest);
  const yearly = /每年/.test(rest);
  if (daily) {
    recurrence = "daily";
    matched.push("每天");
    rest = rest.replace(/每天|每日/, " ");
  } else if (weeklyM) {
    recurrence = "weekly";
    matched.push("每周");
    weeklyFor = weeklyM[1] ? WEEK_CN[weeklyM[1]] : null;
    rest = rest.replace(weeklyM[0], " ");
  } else if (monthlyM) {
    recurrence = "monthly";
    matched.push("每月");
    const dayN = Math.min(28, Math.max(1, cnToNum(monthlyM[1]) ?? 1));
    const base = new Date(today.getFullYear(), today.getMonth(), dayN);
    if (base < today) base.setMonth(base.getMonth() + 1);
    date = base;
    rest = rest.replace(monthlyM[0], " ");
  } else if (yearly) {
    recurrence = "yearly";
    matched.push("每年");
    rest = rest.replace(/每年/, " ");
  }

  // 日期：今天/明天/后天/大后天
  eat(/今天|今日/, () => { date = today; }, "今天");
  eat(/明天|明日/, () => { date = addDays(today, 1); }, "明天");
  eat(/大后天/, () => { date = addDays(today, 3); }, "大后天");
  eat(/后天/, () => { date = addDays(today, 2); }, "后天");
  // 下周X / 这周X / 周X
  eat(/(下|这)?(?:周|星期|礼拜)([一二三四五六日天])/, (m) => {
    const t = WEEK_CN[m[2]];
    if (!t) return;
    date = nextWeekday(today, t, m[1] === "下");
    matched.push(m[1] === "下" ? "下周" : "周几");
  }, "周几");
  // 5月1日 / 5月1号 / 2027-05-01 / 5/1
  eat(/(\d{4})[-/](\d{1,2})[-/](\d{1,2})/, (m) => {
    date = new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3]));
    matched.push("日期");
  }, "日期");
  eat(/(\d{1,2})月(\d{1,2})[日号]/, (m) => {
    const y = today.getFullYear();
    let d = new Date(y, Number(m[1]) - 1, Number(m[2]));
    if (d < today) d = new Date(y + 1, Number(m[1]) - 1, Number(m[2]));
    date = d;
    matched.push("日期");
  }, "日期");
  eat(/(\d{1,2})\/(\d{1,2})/, (m) => {
    const y = today.getFullYear();
    let d = new Date(y, Number(m[1]) - 1, Number(m[2]));
    if (d < today) d = new Date(y + 1, Number(m[1]) - 1, Number(m[2]));
    date = d;
    matched.push("日期");
  }, "日期");

  // 时间段：下午3点到5点 / 3-5点
  const range = /(上午|早上|中午|下午|晚上)?\s*(\d{1,2})(?:[:：](\d{2})|点(半|一刻|三刻|(\d{1,2})分?)?)?\s*(?:到|至|-|~|—)\s*(上午|早上|中午|下午|晚上)?\s*(\d{1,2})(?:[:：](\d{2})|点(半|一刻|三刻)?)?/.exec(rest);
  if (range) {
    const s = toMinutes(range[2], range[3], range[4], range[1]);
    const e = toMinutes(range[7], range[8], range[9], range[5] || range[1]);
    if (s !== null && e !== null) {
      startMin = s;
      endMin = e;
      matched.push("时间段");
      rest = rest.replace(range[0], " ");
    }
  }
  // 单点时间：下午3点半 / 15:30 / 3点（必须带冒号、点或上下午，避免吃掉标题里的数字）
  if (startMin === null) {
    const tm = /(上午|早上|清晨|中午|下午|傍晚|晚上|夜里)?\s*(\d{1,2})(?:[:：](\d{2})|点(半|一刻|三刻|(\d{1,2})分?)?)?/.exec(rest);
    if (tm && (tm[1] !== undefined || tm[3] !== undefined || /点/.test(tm[0] || ""))) {
      const v = toMinutes(tm[2], tm[3], tm[4] || tm[5], tm[1]);
      if (v !== null) {
        startMin = v;
        matched.push("时间");
        rest = rest.replace(tm[0], " ");
      }
    }
  }
  // 时长：1小时 / 半小时 / 45分钟 / 一个半小时（简化）
  eat(/(\d+(?:\.\d+)?)\s*个?半?\s*(小时|钟头|h)/, (m) => {
    durationMin = Math.round(Number(m[1]) * 60);
    matched.push("时长");
  }, "时长");
  eat(/(\d+)\s*分钟/, (m) => {
    durationMin = Number(m[1]);
    matched.push("时长");
  }, "时长");
  eat(/半\s*(?:个)?\s*小时/, () => { durationMin = 30; matched.push("时长"); }, "时长");

  // 标题：去掉多余标点和空白
  let title = rest
    .replace(/[，。,.!！?？、；;:：]/g, " ")
    .replace(/\s+/g, " ")
    .replace(/^(在|于|的)\s*/, "")
    .trim();
  if (!title) title = "新事件";

  if (!date) {
    if (weeklyFor) date = nextWeekday(today, weeklyFor, false);
    else date = recurrence === "none" ? today : today;
  }
  if (recurrence === "weekly" && weeklyFor) {
    date = nextWeekday(today, weeklyFor, false);
  }

  if (allDay) {
    startMin = null;
    endMin = null;
  }
  let start = startMin ?? 9 * 60;
  let end = endMin ?? (durationMin != null ? start + durationMin : start + 60);
  if (allDay) {
    start = 0;
    end = 0;
  } else if (end <= start) {
    end = start + 60;
  }

  matched.push("标题");
  return {
    title: title.slice(0, 200),
    date: dstr(date),
    start_time: allDay ? "" : fmtMinutes(start),
    end_time: allDay ? "" : fmtMinutes(end),
    all_day: allDay,
    reminder_minutes: reminder,
    recurrence,
    matched,
    guessedDate: !matched.some((x) => ["今天", "明天", "后天", "大后天", "周几", "下周", "日期"].includes(x)),
  };
}

function toMinutes(h: string, mm?: string, cnMin?: string, suffix?: string): number | null {
  let hour = Number(h);
  if (!Number.isFinite(hour) || hour > 24) return null;
  const cmin = (cnMin || "").replace(/[点分]/g, "");
  let minute = 0;
  if (mm) minute = Number(mm);
  else if (cmin) {
    if (cmin === "半") minute = 30;
    else if (cmin === "一刻") minute = 15;
    else if (cmin === "三刻") minute = 45;
    else minute = cnToNum(cmin) ?? 0;
  }
  if (!Number.isFinite(minute) || minute < 0 || minute > 59) minute = 0;
  if (suffix === "下午" || suffix === "傍晚" || suffix === "晚上") {
    if (hour < 12) hour += 12;
  } else if (suffix === "中午") {
    if (hour < 12) hour = 12;
  } else if (suffix === "夜里") {
    if (hour < 12) hour += 12;
  } else if (suffix === "上午" || suffix === "早上" || suffix === "清晨") {
    if (hour === 12) hour = 0;
  } else if (hour >= 1 && hour <= 6) {
    // 没写上下午：1–6 点按下午处理更符合日常说法（"3点开会"）
    hour += 12;
  }
  if (hour === 24) hour = 0;
  return hour * 60 + minute;
}
