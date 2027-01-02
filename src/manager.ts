import { api, onEvent } from "./api";
import { lunarFullLabel, lunarInfo, type LunarKind } from "./lunar";
import { parseQuickAdd } from "./quickadd";
import { addDaysStr, expandEventDates, localDateStr, parseDateStr, weekdayIndexMon, WEEKDAY_CODES } from "./recurrence";
import { applyAppTheme, colorVars, eventColorKey, EVENT_COLORS } from "./theme";
import type { AiHistoryEntry, AiPlan, EventInput, EventItem, EventTemplate, HolidaysFile, ManagerAction, Occurrence, ParsedEvent, Settings } from "./types";
import {
  $,
  escapeHtml,
  eventReminders,
  iconSvg,
  legacyRemindFromOffsets,
  modalPrompt,
  monthDayLabel,
  nearestRemindPreset,
  REMIND_PRESETS,
  reminderLabel,
  remindersLabel,
  repeatLabel,
  REPEAT_LABELS,
  setupModal,
  toast,
  toastAction,
  weekdayName,
} from "./ui";
import { modalConfirm } from "./ui";
import { windowReady } from "./win";
import { playIfAllowed } from "./sound";

type Tab = "calendar" | "events";

function gridStartOf(year: number, month: number): Date {
  const first = new Date(year, month, 1);
  const offset = (first.getDay() + 6) % 7;
  return new Date(year, month, 1 - offset);
}

function weekStartOf(date: string): string {
  return addDaysStr(date, -weekdayIndexMon(date));
}

/** 转义并把查询词包成 <mark> */
function highlightMatch(text: string, q: string): string {
  const src = text || "";
  const needle = (q || "").trim().toLowerCase();
  if (!needle) return escapeHtml(src);
  const lower = src.toLowerCase();
  let out = "";
  let i = 0;
  while (i < src.length) {
    const idx = lower.indexOf(needle, i);
    if (idx < 0) {
      out += escapeHtml(src.slice(i));
      break;
    }
    out += escapeHtml(src.slice(i, idx)) + "<mark>" + escapeHtml(src.slice(idx, idx + needle.length)) + "</mark>";
    i = idx + needle.length;
  }
  return out;
}

export async function mountManager(root: HTMLElement, label: string): Promise<void> {
  let settings: Settings | null = null;
  let holidays: HolidaysFile = { version: 1, note: "", days: {} };
  let events: EventItem[] = [];
  let searchResults: EventItem[] = [];
  let query = "";
  let tab: Tab = "calendar";
  let calMonth = new Date(new Date().getFullYear(), new Date().getMonth(), 1);
  let selectedDate = localDateStr(new Date());
  let calView: "month" | "week" | "year" = "month";
  let weekStart = weekStartOf(localDateStr(new Date()));
  let monthOcc: Occurrence[] = [];
  let weekOcc: Occurrence[] = [];
  let yearOcc: Occurrence[] = [];
  let upcoming: Occurrence[] = [];
  let categoryFilter = "";
  let aiHistory: AiHistoryEntry[] = [];

  root.innerHTML = `
    <div class="app-shell">
      <aside class="sidebar">
        <div class="brand"><span class="brand-mark">${iconSvg("calendar", 18)}</span><span>桌面日程</span></div>
        <nav class="nav">
          <button class="nav-item" data-tab="calendar">${iconSvg("calendar", 15)}<span>日历</span></button>
          <button class="nav-item" data-tab="events">${iconSvg("list", 15)}<span>事件</span></button>
        </nav>
        <div class="side-foot">
          <button class="btn btn-block" data-act="new-event">${iconSvg("plus", 14)} 新建事件</button>
          <button class="btn btn-block" data-act="ai-new">${iconSvg("ai", 14)} 智能增强</button>
          <button class="btn btn-block" data-act="show-widget">${iconSvg("calendar", 14)} 显示日历挂件</button>
          <button class="btn btn-block" data-act="settings">${iconSvg("gear", 14)} 设置</button>
        </div>
      </aside>
      <main class="main"><div class="content" id="content"></div></main>
    </div>`;

  const content = $("#content", root);

  function categories(): Settings["categories"] {
    return settings?.categories || [];
  }

  function knownCategory(name: string): string {
    return categories().some((c) => c.name === name) ? name : "";
  }

  function matchesCategoryFilter(ev: { category?: string }): boolean {
    if (!categoryFilter) return true;
    const cat = knownCategory(ev.category || "");
    if (categoryFilter === "__none__") return !cat;
    return cat === categoryFilter;
  }

  function eventToInput(ev: EventItem): EventInput {
    return {
      id: ev.id,
      title: ev.title,
      date: ev.date,
      all_day: ev.all_day,
      start_time: ev.start_time,
      end_time: ev.end_time,
      notes: ev.notes,
      color: ev.color,
      remind: ev.remind,
      reminders: eventReminders(ev),
      repeat: ev.repeat,
      repeat_interval: ev.repeat_interval,
      repeat_until: ev.repeat_until,
      repeat_count: ev.repeat_count,
      byday: ev.byday || [],
      category: ev.category || "",
      exdates: ev.exdates || [],
      rdates: ev.rdates || [],
    };
  }

  function setTab(t: Tab): void {
    tab = t;
    render();
  }

  async function loadCalendarData(): Promise<void> {
    const today = localDateStr(new Date());
    if (calView === "week") {
      try {
        weekOcc = await api.listOccurrences(weekStart, addDaysStr(weekStart, 6));
      } catch {
        weekOcc = [];
      }
    } else if (calView === "year") {
      const y = calMonth.getFullYear();
      try {
        yearOcc = await api.listOccurrences(`${y}-01-01`, `${y}-12-31`);
      } catch {
        yearOcc = [];
      }
    } else {
      const start = gridStartOf(calMonth.getFullYear(), calMonth.getMonth());
      const from = localDateStr(start);
      const to = addDaysStr(from, 41);
      try {
        monthOcc = await api.listOccurrences(from, to);
      } catch {
        monthOcc = [];
      }
    }
    try {
      upcoming = await api.listOccurrences(today, addDaysStr(today, 7));
    } catch {
      upcoming = [];
    }
  }

  async function loadAiHistory(): Promise<void> {
    try {
      aiHistory = await api.aiHistoryList();
    } catch {
      aiHistory = [];
    }
  }

  function aiChoiceLabel(choice: string): string {
    if (choice === "create") return "新建事件";
    if (choice === "update") return "修改事件";
    if (choice === "move") return "移动日期/时间";
    if (choice === "delete") return "删除事件";
    return "日程操作";
  }

  async function refresh(): Promise<void> {
    events = await api.listEvents();
    holidays = await api.getHolidays().catch(() => holidays);
    await loadCalendarData();
    if (query.trim()) {
      searchResults = await api.searchEvents(query);
    } else {
      searchResults = [];
    }
    render();
  }

  function dayLabel(date: string): { text: string; kind: LunarKind | "holiday" | "workday" } {
    const hol = holidays.days[date];
    if (hol) {
      return { text: hol.off ? hol.name : `${hol.name}班`, kind: hol.off ? "holiday" : "workday" };
    }
    const [y, m, d] = date.split("-").map(Number);
    const info = lunarInfo(y, m, d);
    return { text: info.text, kind: info.kind };
  }

  function occByDate(list: Occurrence[]): Record<string, Occurrence[]> {
    const map: Record<string, Occurrence[]> = {};
    for (const o of list) (map[o.date] = map[o.date] || []).push(o);
    return map;
  }

  function render(): void {
    if (!settings) return;
    applyAppTheme(settings.theme);
    root.querySelectorAll(".nav-item").forEach((el) => {
      el.classList.toggle("active", (el as HTMLElement).dataset.tab === tab);
    });
    if (tab === "calendar") renderCalendar();
    else renderEvents();
  }

  function dayCardHtml(theme: string): string {
    const selOccs = (calView === "week" ? weekOcc : monthOcc).filter((o) => o.date === selectedDate);
    const selDateObj = parseDateStr(selectedDate);
    const lunarText = lunarFullLabel(selDateObj.getFullYear(), selDateObj.getMonth() + 1, selDateObj.getDate());
    const dayHtml = selOccs.length
      ? selOccs
          .map((o) => {
            const c = colorVars(eventColorKey(o, categories()), theme);
            const time = o.all_day ? "全天" : `${o.start_time}${o.end_time ? " - " + o.end_time : ""}`;
            const badges: string[] = [];
            if (o.repeat && o.repeat !== "none") badges.push(`<span class="pill">${iconSvg("repeat", 11)} ${escapeHtml(repeatLabel({ repeat: o.repeat, repeat_interval: 1 }))}</span>`);
            const rl = remindersLabel(o);
            if (rl) badges.push(`<span class="pill muted">${iconSvg("bell", 11)} ${escapeHtml(rl)}</span>`);
            const cat = knownCategory(o.category || "");
            if (cat) badges.push(`<span class="pill muted">${escapeHtml(cat)}</span>`);
            return `<article class="day-item" data-id="${escapeHtml(o.event_id)}">
              <span class="ev-dot" style="background:${c.dot}"></span>
              <div class="day-main">
                <div class="day-title"><strong>${escapeHtml(o.title)}</strong></div>
                <div class="day-meta"><span>${escapeHtml(time)}</span>${badges.join("")}</div>
                ${o.notes ? `<div class="day-notes">${escapeHtml(o.notes)}</div>` : ""}
              </div>
              <div class="ev-actions">
                <button class="icon-btn" data-act="edit" data-id="${escapeHtml(o.event_id)}" data-date="${escapeHtml(o.date)}" title="编辑" aria-label="编辑事件：${escapeHtml(o.title)}（${escapeHtml(o.date)}）">${iconSvg("edit", 14)}</button>
                <button class="icon-btn danger" data-act="del" data-id="${escapeHtml(o.event_id)}" data-date="${escapeHtml(o.date)}" title="删除" aria-label="删除事件：${escapeHtml(o.title)}（${escapeHtml(o.date)}）">${iconSvg("trash", 14)}</button>
              </div>
            </article>`;
          })
          .join("")
      : `<div class="muted-line">这一天没有安排</div>`;
    return `
      <div class="side-head">
        <div>
          <h3>${monthDayLabel(selectedDate)} ${weekdayName(selectedDate)}</h3>
          <span class="side-sub">${escapeHtml(lunarText)}</span>
        </div>
        <button class="btn btn-sm" data-act="new-on-date">${iconSvg("plus", 12)} 新建</button>
      </div>
      <div class="day-list">${dayHtml}</div>`;
  }

  function selectDate(date: string): void {
    selectedDate = date;
    content.querySelectorAll(".cal-cell").forEach((el) => {
      el.classList.toggle("selected", (el as HTMLElement).dataset.date === date);
    });
    const card = document.getElementById("day-card");
    if (card && settings) card.innerHTML = dayCardHtml(settings.theme);
  }

  function renderWeek(): void {
    const theme = settings!.theme;
    const todayStr = localDateStr(new Date());
    const days = Array.from({ length: 7 }, (_, i) => addDaysStr(weekStart, i));
    const map = occByDate(weekOcc);
    const pad2 = (n: number) => String(n).padStart(2, "0");
    const toMin = (t: string) => {
      const [h, m] = (t || "00:00").split(":").map(Number);
      return Math.max(0, (h || 0) * 60 + (m || 0));
    };
    const head = days
      .map((d) => {
        const lbl = dayLabel(d);
        return `<button class="wk-day ${d === todayStr ? "today" : ""} ${d === selectedDate ? "selected" : ""}" data-date="${d}">
          <span class="wk-dow">${weekdayName(d)}</span><b class="wk-num">${Number(d.slice(8))}</b><span class="wk-lunar ${lbl.kind}">${escapeHtml(lbl.text)}</span>
        </button>`;
      })
      .join("");
    const allDay = days
      .map((d) => {
        const items = (map[d] || [])
          .filter((o) => o.all_day)
          .map((o) => {
            const c = colorVars(eventColorKey(o, categories()), theme);
            return `<button class="wk-ev wk-ev-allday" data-act="edit" data-id="${escapeHtml(o.event_id)}" data-date="${escapeHtml(o.date)}" title="${escapeHtml(o.title)}" style="background:${c.soft};color:${c.ink}">${escapeHtml(o.title)}</button>`;
          })
          .join("");
        return `<div class="wk-allday-col" data-date="${d}">${items}</div>`;
      })
      .join("");
    const workOnly = Boolean(settings?.week_work_only);
    const hStart = workOnly ? 8 : 0;
    const hEnd = workOnly ? 22 : 24;
    const hours = Array.from({ length: hEnd - hStart }, (_, i) => hStart + i);
    const cols = days
      .map((d) => {
        const items = (map[d] || [])
          .filter((o) => !o.all_day)
          .sort((a, b) => toMin(a.start_time) - toMin(b.start_time));
        const ends: number[] = [];
        const blocks = items
          .map((o) => {
            const sh = toMin(o.start_time);
            const eh = Math.max(sh + 30, toMin(o.end_time || o.start_time) + (o.end_time ? 0 : 60));
            let lane = ends.findIndex((e) => e <= sh);
            if (lane < 0) {
              lane = ends.length;
              ends.push(eh);
            } else {
              ends[lane] = eh;
            }
            if (eh <= hStart * 60 || sh >= hEnd * 60) return "";
            const total = Math.max(1, ends.length);
            const clampSh = Math.max(sh, hStart * 60);
            const clampEh = Math.min(eh, hEnd * 60);
            const top = (clampSh - hStart * 60) * 0.8;
            const height = Math.max(22, (clampEh - clampSh) * 0.8 - 2);
            const c = colorVars(eventColorKey(o, categories()), theme);
            const style = `top:${top}px;height:${height}px;left:calc(${(lane / total) * 100}% + 2px);width:calc(${100 / total}% - 4px);background:${c.soft};color:${c.ink};border-left-color:${c.dot}`;
            return `<button class="wk-ev" data-act="edit" data-id="${escapeHtml(o.event_id)}" data-date="${escapeHtml(o.date)}" style="${style}" title="${escapeHtml(`${o.start_time} ${o.title}`)}">
              <span class="wk-ev-time">${escapeHtml(o.start_time)}</span><span class="wk-ev-title">${escapeHtml(o.title)}</span>
            </button>`;
          })
          .join("");
        return `<div class="wk-col" data-date="${d}">
          ${hours.map((h) => `<div class="wk-cell" data-date="${d}" data-hour="${h}"></div>`).join("")}
          ${blocks}
        </div>`;
      })
      .join("");
    const upcomingGroups: { date: string; items: Occurrence[] }[] = [];
    for (const o of upcoming) {
      const last = upcomingGroups[upcomingGroups.length - 1];
      if (last && last.date === o.date) last.items.push(o);
      else upcomingGroups.push({ date: o.date, items: [o] });
    }
    const upcomingHtml = upcomingGroups.length
      ? upcomingGroups
          .map((g) => {
            const label = g.date === todayStr ? "今天" : g.date === addDaysStr(todayStr, 1) ? "明天" : `${monthDayLabel(g.date)} ${weekdayName(g.date)}`;
            return `<div class="up-group">
              <div class="up-date">${escapeHtml(label)}</div>
              ${g.items
                .map((o) => {
                  const c = colorVars(eventColorKey(o, categories()), theme);
                  return `<button class="up-item" data-act="edit" data-id="${escapeHtml(o.event_id)}" data-date="${escapeHtml(o.date)}">
                    <span class="occ-dot" style="background:${c.dot}"></span>
                    <span class="up-time">${escapeHtml(o.all_day ? "全天" : o.start_time)}</span>
                    <span class="up-title">${escapeHtml(o.title)}</span>
                  </button>`;
                })
                .join("")}
            </div>`;
          })
          .join("")
      : `<div class="muted-line">未来 7 天没有安排。</div>`;

    content.innerHTML = `
      <header class="topbar">
        <div><h1>日历</h1><p class="sub">点击时间格新建事件</p></div>
        <div class="toolbar">
          ${viewSegHtml()}
          <button class="btn ${settings?.week_work_only ? "on" : ""}" data-act="toggle-work">${settings?.week_work_only ? "8–22 时" : "全天"}</button>
          <button class="btn" data-act="prev-month">‹ 上周</button>
          <button class="btn" data-act="today">本周</button>
          <button class="btn" data-act="next-month">下周 ›</button>
          <button class="btn btn-primary" data-act="new-event">${iconSvg("plus", 14)} 新建事件</button>
        </div>
      </header>
      <div class="cal-wrap cal-wrap-week">
        <div class="cal-card wk-card">
          <div class="cal-month">${monthDayLabel(weekStart)} - ${monthDayLabel(addDaysStr(weekStart, 6))}</div>
          <div class="wk-head"><div class="wk-gutter"></div>${head}</div>
          <div class="wk-allday"><div class="wk-gutter">全天</div>${allDay}</div>
          <div class="wk-scroll" id="wk-scroll">
            <div class="wk-body">
              <div class="wk-times">${hours.map((h) => `<div class="wk-time">${pad2(h)}:00</div>`).join("")}</div>
              ${cols}
            </div>
          </div>
        </div>
        <div class="cal-side">
          <section class="side-card" id="day-card">${dayCardHtml(theme)}</section>
          <section class="side-card">
            <div class="side-head"><h3>今天与未来 7 天 <span class="count">${upcoming.length}</span></h3></div>
            <div class="upcoming-list">${upcomingHtml}</div>
          </section>
        </div>
      </div>`;
    if (days.includes(todayStr)) {
      requestAnimationFrame(() => {
        const sc = document.getElementById("wk-scroll");
        if (sc) sc.scrollTop = Math.max(0, (new Date().getHours() - hStart - 2) * 48);
      });
    }
  }

  function viewSegHtml(): string {
    return `<div class="view-seg" role="group" aria-label="视图">
            <button class="btn ${calView === "month" ? "on" : ""}" data-act="view-month">月</button>
            <button class="btn ${calView === "week" ? "on" : ""}" data-act="view-week">周</button>
            <button class="btn ${calView === "year" ? "on" : ""}" data-act="view-year">年</button>
          </div>`;
  }

  function renderYear(): void {
    const year = calMonth.getFullYear();
    const todayStr = localDateStr(new Date());
    const map = occByDate(yearOcc);
    const pad2 = (n: number) => String(n).padStart(2, "0");
    const months = Array.from({ length: 12 }, (_, m) => {
      const lead = (new Date(year, m, 1).getDay() + 6) % 7;
      const daysIn = new Date(year, m + 1, 0).getDate();
      let cells = "";
      for (let i = 0; i < lead; i++) cells += `<span class="ym-blank"></span>`;
      for (let d = 1; d <= daysIn; d++) {
        const key = `${year}-${pad2(m + 1)}-${pad2(d)}`;
        const occs = map[key] || [];
        const hol = holidays.days[key];
        const cls = [
          "ym-day",
          key === todayStr ? "today" : "",
          hol ? (hol.off ? "hol" : "workday") : "",
          occs.length ? "has-ev" : "",
          key === selectedDate ? "selected" : "",
        ]
          .filter(Boolean)
          .join(" ");
        cells += `<button class="${cls}" data-date="${key}" title="${escapeHtml(occs.length ? `${key} · ${occs.length} 项` : key)}">${d}</button>`;
      }
      return `<div class="ym-month">
          <button class="ym-head" data-month="${m}">${m + 1} 月</button>
          <div class="ym-week">${["一", "二", "三", "四", "五", "六", "日"].map((w) => `<span>${w}</span>`).join("")}</div>
          <div class="ym-grid">${cells}</div>
        </div>`;
    }).join("");
    content.innerHTML = `
      <header class="topbar">
        <div><h1>日历</h1><p class="sub">点日期回到月视图</p></div>
        <div class="toolbar">
          ${viewSegHtml()}
          <button class="btn" data-act="prev-month">‹ 上年</button>
          <button class="btn" data-act="today">今年</button>
          <button class="btn" data-act="next-month">下年 ›</button>
          <button class="btn" data-act="print-cal">打印</button>
          <button class="btn btn-primary" data-act="new-event">${iconSvg("plus", 14)} 新建事件</button>
        </div>
      </header>
      <div class="ym-wrap">
        <div class="cal-month">${year} 年</div>
        <div class="ym-months">${months}</div>
      </div>`;
  }

  function renderCalendar(): void {
    if (calView === "week") {
      renderWeek();
      return;
    }
    if (calView === "year") {
      renderYear();
      return;
    }
    const theme = settings!.theme;
    const year = calMonth.getFullYear();
    const month = calMonth.getMonth();
    const todayStr = localDateStr(new Date());
    const map = occByDate(monthOcc);
    const start = gridStartOf(year, month);

    let cellsHtml = "";
    for (let i = 0; i < 42; i++) {
      const d = new Date(start.getFullYear(), start.getMonth(), start.getDate() + i);
      const key = localDateStr(d);
      const inMonth = d.getMonth() === month && d.getFullYear() === year;
      const weekend = weekdayIndexMon(key) >= 5;
      const lbl = dayLabel(key);
      const occs = map[key] || [];
      const evHtml = occs
        .slice(0, 2)
        .map((o) => {
          const c = colorVars(eventColorKey(o, categories()), theme);
          const time = o.all_day ? "" : o.start_time + " ";
          return `<span class="cal-ev" draggable="false" data-id="${escapeHtml(o.event_id)}" data-date="${escapeHtml(o.date)}" title="拖动改期" style="color:${c.ink}"><i style="background:${c.dot}"></i>${escapeHtml(time + o.title)}</span>`;
        })
        .join("");
      const more = occs.length > 2 ? `<span class="cal-more">还有 ${occs.length - 2} 项</span>` : "";
      const cls = [
        "cal-cell",
        inMonth ? "" : "out",
        weekend ? "weekend" : "",
        key === todayStr ? "today" : "",
        key === selectedDate ? "selected" : "",
      ]
        .filter(Boolean)
        .join(" ");
      cellsHtml += `<button class="${cls}" data-date="${key}">
        <span class="cal-cell-top"><span class="cal-num">${d.getDate()}</span><span class="cal-lunar ${lbl.kind}">${escapeHtml(lbl.text)}</span></span>
        <span class="cal-events">${evHtml}${more}</span>
      </button>`;
    }

    const groups: { date: string; items: Occurrence[] }[] = [];
    for (const o of upcoming) {
      const last = groups[groups.length - 1];
      if (last && last.date === o.date) last.items.push(o);
      else groups.push({ date: o.date, items: [o] });
    }
    const upcomingHtml = groups.length
      ? groups
          .map((g) => {
            const label =
              g.date === todayStr
                ? "今天"
                : g.date === addDaysStr(todayStr, 1)
                  ? "明天"
                  : `${monthDayLabel(g.date)} ${weekdayName(g.date)}`;
            return `<div class="up-group">
              <div class="up-date">${escapeHtml(label)}</div>
              ${g.items
                .map((o) => {
                  const c = colorVars(eventColorKey(o, categories()), theme);
                  return `<button class="up-item" data-act="edit" data-id="${escapeHtml(o.event_id)}" data-date="${escapeHtml(o.date)}">
                    <span class="occ-dot" style="background:${c.dot}"></span>
                    <span class="up-time">${escapeHtml(o.all_day ? "全天" : o.start_time)}</span>
                    <span class="up-title">${escapeHtml(o.title)}</span>
                  </button>`;
                })
                .join("")}
            </div>`;
          })
          .join("")
      : `<div class="muted-line">未来 7 天没有安排。</div>`;

    content.innerHTML = `
      <header class="topbar">
        <div><h1>日历</h1><p class="sub">双击日期新建事件</p></div>
        <div class="toolbar">
          ${viewSegHtml()}
          <button class="btn" data-act="print-cal">打印</button>
          <button class="btn" data-act="prev-month">‹ 上月</button>
          <button class="btn" data-act="today">今天</button>
          <button class="btn" data-act="next-month">下月 ›</button>
          <button class="btn btn-primary" data-act="new-event">${iconSvg("plus", 14)} 新建事件</button>
        </div>
      </header>
      <div class="cal-wrap">
        <div class="cal-card">
          <div class="cal-month">${year} 年 ${month + 1} 月</div>
          <div class="cal-week">${["一", "二", "三", "四", "五", "六", "日"].map((w) => `<span>${w}</span>`).join("")}</div>
          <div class="cal-grid">${cellsHtml}</div>
        </div>
        <div class="cal-side">
          <section class="side-card" id="day-card">${dayCardHtml(theme)}</section>
          <section class="side-card">
            <div class="side-head"><h3>今天与未来 7 天 <span class="count">${upcoming.length}</span></h3></div>
            <div class="upcoming-list">${upcomingHtml}</div>
          </section>
        </div>
      </div>`;
  }

  function visibleEvents(): EventItem[] {
    const base = query.trim() ? searchResults : events;
    return base.filter((ev) => matchesCategoryFilter(ev));
  }

  function eventListHtml(): string {
    const list = visibleEvents();
    if (!list.length) {
      return `<div class="empty"><div class="empty-title">${query.trim() || categoryFilter ? "没有找到事件" : "还没有事件"}</div><div class="empty-sub">${query.trim() || categoryFilter ? "换个关键词或分类试试。" : "点「新建事件」或双击日期"}</div></div>`;
    }
    const q = query.trim();
    const theme = settings!.theme;
    const evHtml = (ev: EventItem): string => {
      const c = colorVars(eventColorKey(ev, categories()), theme);
      const time = ev.all_day ? "全天" : `${ev.start_time}${ev.end_time ? " - " + ev.end_time : ""}`;
      const badges: string[] = [];
      const cat = knownCategory(ev.category || "");
      if (cat) badges.push(`<span class="pill muted"><i class="pill-dot" style="background:${c.dot}"></i>${escapeHtml(cat)}</span>`);
      if (ev.repeat !== "none") badges.push(`<span class="pill">${iconSvg("repeat", 11)} ${escapeHtml(repeatLabel(ev))}</span>`);
      const rl = remindersLabel(ev);
      if (rl) badges.push(`<span class="pill muted">${iconSvg("bell", 11)} ${escapeHtml(rl)}</span>`);
      return `<article class="ev-item" data-id="${escapeHtml(ev.id)}">
          <span class="ev-dot" style="background:${c.dot}"></span>
          <div class="ev-main">
            <div class="ev-head"><strong>${highlightMatch(ev.title, q)}</strong>${badges.join("")}</div>
            <div class="ev-sub">${ev.date} ${weekdayName(ev.date)} · ${escapeHtml(time)}</div>
            ${ev.notes ? `<div class="ev-notes">${highlightMatch(ev.notes, q)}</div>` : ""}
          </div>
          <div class="ev-actions">
            <button class="icon-btn" data-act="export-ics" data-id="${escapeHtml(ev.id)}" title="导出 .ics" aria-label="导出 ICS：${escapeHtml(ev.title)}">${iconSvg("download", 14)}</button>
            <button class="icon-btn" data-act="edit" data-id="${escapeHtml(ev.id)}" data-date="${escapeHtml(ev.date)}" title="编辑" aria-label="编辑事件：${escapeHtml(ev.title)}（${escapeHtml(ev.date)}）">${iconSvg("edit", 14)}</button>
            <button class="icon-btn danger" data-act="del" data-id="${escapeHtml(ev.id)}" data-date="${escapeHtml(ev.date)}" title="删除" aria-label="删除事件：${escapeHtml(ev.title)}（${escapeHtml(ev.date)}）">${iconSvg("trash", 14)}</button>
          </div>
        </article>`;
    };
    if (!q) return list.map(evHtml).join("");
    const groups: { date: string; items: EventItem[] }[] = [];
    for (const ev of list) {
      const last = groups[groups.length - 1];
      if (last && last.date === ev.date) last.items.push(ev);
      else groups.push({ date: ev.date, items: [ev] });
    }
    return groups
      .map((g) => `<section class="ev-group"><div class="ev-group-head">${escapeHtml(g.date)} ${weekdayName(g.date)}<span class="count">${g.items.length}</span></div>${g.items.map(evHtml).join("")}</section>`)
      .join("");
  }

  function filterChipsHtml(): string {
    const theme = settings!.theme;
    const chips: string[] = [
      `<button class="filter-chip ${categoryFilter === "" ? "on" : ""}" data-cat="">全部</button>`,
      `<button class="filter-chip ${categoryFilter === "__none__" ? "on" : ""}" data-cat="__none__">未分类</button>`,
    ];
    for (const c of categories()) {
      chips.push(
        `<button class="filter-chip ${categoryFilter === c.name ? "on" : ""}" data-cat="${escapeHtml(c.name)}"><i style="background:${colorVars(c.color, theme).dot}"></i>${escapeHtml(c.name)}</button>`,
      );
    }
    return chips.join("");
  }

  function eventListSubtitle(): string {
    const count = visibleEvents().length;
    if (query.trim()) return `找到 ${count} 个事件`;
    if (categoryFilter === "__none__") return `未分类 ${count} 个事件`;
    if (categoryFilter) return `「${categoryFilter}」分类 ${count} 个事件`;
    return `共 ${count} 个事件`;
  }

  function renderEvents(): void {
    content.innerHTML = `
      <header class="topbar">
        <div><h1>事件</h1><p class="sub">${escapeHtml(eventListSubtitle())}</p></div>
        <div class="toolbar">
          <div class="search-box">${iconSvg("search", 14)}<input type="search" id="event-search" placeholder="搜索标题、备注、日期" value="${escapeHtml(query)}" /></div>
          <button class="btn btn-primary" data-act="new-event">${iconSvg("plus", 14)} 新建事件</button>
        </div>
      </header>
      <div class="quickadd">
        <input type="text" id="qa-input" maxlength="200" autocomplete="off" placeholder="快速添加：明天下午3点开会 1小时，提前15分钟" aria-label="快速添加事件" />
        <button class="btn" id="qa-go">解析</button>
      </div>
      <div class="qa-hint" id="qa-hint" aria-live="polite"></div>
      <div class="ev-filters">${filterChipsHtml()}</div>
      <div class="ev-list" id="ev-list">${eventListHtml()}</div>`;
  }

  function updateEventList(): void {
    const box = document.getElementById("ev-list");
    if (!box) return;
    box.innerHTML = eventListHtml();
    const sub = root.querySelector(".topbar .sub");
    if (sub) sub.textContent = eventListSubtitle();
  }

  function qaSummary(p: ParsedEvent): string {
    const d = parseDateStr(p.date);
    const wd = weekdayName(p.date);
    const dateTxt = `${d.getMonth() + 1}月${d.getDate()}日 ${wd}`;
    if (p.all_day) return `${dateTxt} · 全天 · ${p.title}`;
    const rep = p.recurrence !== "none" ? ` · ${REPEAT_LABELS[p.recurrence] || p.recurrence}` : "";
    const rem = p.reminder_minutes != null ? ` · 提前 ${p.reminder_minutes} 分钟提醒` : "";
    return `${dateTxt} ${p.start_time}–${p.end_time} · ${p.title}${rep}${rem}`;
  }

  function updateQaHint(): void {
    const input = document.getElementById("qa-input") as HTMLInputElement | null;
    const hint = document.getElementById("qa-hint");
    if (!input || !hint) return;
    const text = input.value.trim();
    if (!text) {
      hint.textContent = "";
      return;
    }
    const p = parseQuickAdd(text);
    hint.textContent = `${qaSummary(p)}${p.guessedDate ? "（没认出日期，默认今天）" : ""}`;
  }

  function runQuickAdd(): void {
    const input = document.getElementById("qa-input") as HTMLInputElement | null;
    if (!input) return;
    const text = input.value.trim();
    if (!text) {
      input.focus();
      return;
    }
    const p = parseQuickAdd(text);
    input.value = "";
    const hint = document.getElementById("qa-hint");
    if (hint) hint.textContent = "";
    openEditor(undefined, p.date, p);
  }

  function conflictNames(date: string, start: string, end: string, allDay: boolean, excludeId?: string): string[] {
    if (allDay || !start || !end) return [];
    const s = start;
    const e = end > start ? end : start;
    return events
      .filter((ev) => ev.id !== excludeId && ev.date === date && !ev.all_day && ev.start_time && ev.end_time && ev.start_time < e && s < ev.end_time)
      .slice(0, 3)
      .map((ev) => `${ev.title} ${ev.start_time}–${ev.end_time}`);
  }

  function openEditor(existing?: EventItem, occurrenceDate?: string, preset?: ParsedEvent): void {
    const theme = settings?.theme || "system";
    const date = existing
      ? occurrenceDate || existing.date
      : preset?.date || occurrenceDate || selectedDate || localDateStr(new Date());
    const allDay = existing ? existing.all_day : Boolean(preset?.all_day);
    let pickedColor = existing?.color || "orange";
    const repeat = existing?.repeat || (preset && REPEAT_LABELS[preset.recurrence] ? preset.recurrence : "none");
    const defaultWeekday = WEEKDAY_CODES[weekdayIndexMon(date)];
    let pickedByday = new Set<string>(existing?.byday && existing.byday.length ? existing.byday : [defaultWeekday]);
    const pickedCategory = existing ? knownCategory(existing.category || "") : "";
    const pickedReminders = new Set<number>(
      existing
        ? eventReminders(existing)
        : preset && preset.reminder_minutes != null
          ? [nearestRemindPreset(preset.reminder_minutes)]
          : [],
    );
    const tplReminders = (settings?.templates || []).flatMap((t) => t.reminders || []);
    const remindOptions = Array.from(new Set([...REMIND_PRESETS, ...Array.from(pickedReminders), ...tplReminders])).sort((a, b) => a - b);
    const isRecurringEdit = Boolean(existing && existing.repeat !== "none");
    const scopeDate = occurrenceDate || existing?.date || date;
    const initTitle = existing?.title || preset?.title || "";
    const initStart = existing?.start_time || preset?.start_time || "09:00";
    const initEnd = existing?.end_time || preset?.end_time || "10:00";
    const initNotes = existing?.notes || "";
    const initInterval = existing?.repeat_interval || 1;
    const initUntil = existing?.repeat_until || "";

    const wrap = document.createElement("div");
    wrap.className = "modal-mask";
    wrap.innerHTML = `
      <div class="modal-box modal-form ev-modal" role="dialog" aria-modal="true">
        <h3>${existing ? "编辑事件" : "新建事件"}</h3>
        <div class="tpl-row">
          <select class="in-template" aria-label="事件模板"><option value="">用模板…</option>${(settings?.templates || [])
            .map((t, i) => `<option value="${i}">${escapeHtml(t.name)}</option>`)
            .join("")}</select>
          <button type="button" class="btn btn-sm" data-tpl="save">存为模板</button>
          <button type="button" class="btn btn-sm" data-tpl="del">删模板</button>
        </div>
        ${
          isRecurringEdit
            ? `<div class="scope-box">
                <div class="scope-title">这是重复事件，改哪一次？</div>
                <div class="scope-opts">
                  <label class="check inline"><input type="radio" name="edit-scope" class="in-scope" value="series" checked /> 改整个系列</label>
                  <label class="check inline"><input type="radio" name="edit-scope" class="in-scope" value="single" /> 只改这一次（${escapeHtml(scopeDate)}）</label>
                </div>
                <div class="row-desc">「只改这一次」会把 ${escapeHtml(scopeDate)} 从系列里排除，再另建一条单独的事件。</div>
              </div>`
            : ""
        }
        <label>标题<input type="text" class="in-title" data-autofocus maxlength="200" placeholder="例如：项目评审" value="${escapeHtml(initTitle)}" /></label>
        <div class="form-row-2">
          <label>日期<input type="date" class="in-date" value="${date}" /></label>
          <label class="check inline"><input type="checkbox" class="in-allday" ${allDay ? "checked" : ""} /> 全天</label>
        </div>
        <div class="form-row-2 time-row ${allDay ? "hidden" : ""}">
          <label>开始时间<input type="time" class="in-start" value="${initStart}" /></label>
          <label>结束时间<input type="time" class="in-end" value="${initEnd}" /></label>
        </div>
        <div class="field-row"><span>颜色</span><div class="swatches">${EVENT_COLORS.map(
          (c) => `<button type="button" class="swatch ${c.key === pickedColor ? "on" : ""}" data-color="${c.key}" title="${c.name}" style="background:${colorVars(c.key, theme).dot}"></button>`,
        ).join("")}</div></div>
        <div class="form-row-2">
          <label>分类<select class="in-category">
            <option value="">未分类</option>
            ${categories()
              .map((c) => `<option value="${escapeHtml(c.name)}" ${pickedCategory === c.name ? "selected" : ""}>${escapeHtml(c.name)}</option>`)
              .join("")}
          </select></label>
          <label>重复<select class="in-repeat">${Object.entries(REPEAT_LABELS)
            .map(([k, v]) => `<option value="${k}" ${repeat === k ? "selected" : ""}>${v}</option>`)
            .join("")}</select></label>
        </div>
        <div class="field-row remind-field"><span>提醒</span><div class="remind-checks">${remindOptions
          .map(
            (m) =>
              `<label class="remind-check"><input type="checkbox" class="in-remind" value="${m}" ${pickedReminders.has(m) ? "checked" : ""} /> ${escapeHtml(reminderLabel(m))}</label>`,
          )
          .join("")}</div></div>
        <div class="repeat-box ${repeat === "none" ? "hidden" : ""}">
          <div class="form-row-2">
            <label>重复间隔<input type="number" class="in-interval" min="1" max="999" value="${initInterval}" /></label>
            <label>截止日期（可空）<input type="date" class="in-until" value="${initUntil}" /></label>
          </div>
          <div class="byday-row ${repeat === "weekly" ? "" : "hidden"}">
            <span>每周</span>
            <div class="wd-chips">${WEEKDAY_CODES.map(
              (code, i) => `<button type="button" class="wd-chip ${pickedByday.has(code) ? "on" : ""}" data-byday="${code}">${["一", "二", "三", "四", "五", "六", "日"][i]}</button>`,
            ).join("")}</div>
          </div>
          <div class="repeat-preview" aria-live="polite"></div>
        </div>
        <label>备注<textarea class="in-notes" rows="3" placeholder="可空">${escapeHtml(initNotes)}</textarea></label>
        <div class="conflict-box hidden" role="status"></div>
        <div class="modal-actions">
          <button class="btn" data-v="cancel">取消</button>
          <button class="btn btn-primary" data-v="save">保存</button>
        </div>
      </div>`;
    document.body.appendChild(wrap);

    const q = <T extends HTMLElement>(sel: string) => wrap.querySelector(sel) as T;
    // 有改动时，Esc / 点遮罩 / 取消先确认，避免误触丢内容
    const isDirty = (): boolean => {
      const title = q<HTMLInputElement>(".in-title").value;
      const d = q<HTMLInputElement>(".in-date").value;
      const st = q<HTMLInputElement>(".in-start").value;
      const en = q<HTMLInputElement>(".in-end").value;
      const notesEl = wrap.querySelector(".in-notes") as HTMLTextAreaElement | null;
      return (
        title !== initTitle ||
        d !== date ||
        (q<HTMLInputElement>(".in-allday").checked ? true : false) !== allDay ||
        st !== initStart ||
        en !== initEnd ||
        (notesEl ? notesEl.value : "") !== initNotes
      );
    };
    const confirmDiscard = async (): Promise<boolean> => {
      if (!isDirty()) return true;
      return modalConfirm({ title: existing ? "放弃修改" : "放弃新建", message: "内容还没保存，确定放弃吗？", confirmText: "放弃" });
    };
    const close = setupModal(wrap, { confirmClose: confirmDiscard });

    function updateRepeatPreview(): void {
      const box = wrap.querySelector(".repeat-preview") as HTMLElement | null;
      if (!box) return;
      const repeat = q<HTMLSelectElement>(".in-repeat").value;
      if (repeat === "none") {
        box.textContent = "";
        return;
      }
      const date = q<HTMLInputElement>(".in-date").value;
      const until = q<HTMLInputElement>(".in-until").value || null;
      if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) {
        box.textContent = "";
        return;
      }
      const ev: EventItem = {
        id: "",
        title: "",
        date,
        all_day: false,
        start_time: "",
        end_time: "",
        notes: "",
        color: "orange",
        remind: "",
        repeat,
        repeat_interval: Number(q<HTMLInputElement>(".in-interval").value) || 1,
        repeat_until: until,
        repeat_count: null,
        byday: Array.from(pickedByday),
        category: "",
        reminders: [],
        exdates: [],
        rdates: [],
        source_uid: "",
        reminded_keys: [],
        created_at: "",
        updated_at: "",
      };
      const dates = expandEventDates(ev, date, addDaysStr(until && until < addDaysStr(date, 800) ? until : addDaysStr(date, 800), 0), 6);
      box.textContent = dates.length ? `接下来：${dates.slice(0, 5).join("、")}${dates.length > 5 ? "…" : ""}` : "没有符合重复规则的日期，请检查设置";
    }
    updateRepeatPreview();

    wrap.addEventListener("click", (e) => {
      const t = e.target as HTMLElement;
      if (t === wrap || t.dataset.v === "cancel") {
        void (async () => {
          if (await confirmDiscard()) close();
        })();
        return;
      }
      const sw = t.closest("[data-color]") as HTMLElement | null;
      if (sw) {
        pickedColor = sw.dataset.color || "orange";
        wrap.querySelectorAll(".swatch").forEach((x) => x.classList.toggle("on", x === sw));
        return;
      }
      const dayChip = t.closest("[data-byday]") as HTMLElement | null;
      if (dayChip) {
        const code = dayChip.dataset.byday || "";
        if (pickedByday.has(code)) {
          if (pickedByday.size > 1) {
            pickedByday.delete(code);
            dayChip.classList.remove("on");
          }
        } else {
          pickedByday.add(code);
          dayChip.classList.add("on");
        }
        updateRepeatPreview();
        return;
      }
      const tplBtn = t.closest("[data-tpl]") as HTMLElement | null;
      if (tplBtn && settings) {
        const sel = wrap.querySelector(".in-template") as HTMLSelectElement | null;
        if (tplBtn.dataset.tpl === "save") {
          void (async () => {
            const tpls = [...(settings!.templates || [])];
            if (tpls.length >= 30) {
              toast("模板最多 30 个");
              return;
            }
            const name = await modalPrompt({ title: "存为模板", placeholder: "名称，如：周会", confirmText: "保存" });
            if (!name || !name.trim()) return;
            const tpl: EventTemplate = {
              name: name.trim().slice(0, 20),
              title: q<HTMLInputElement>(".in-title").value.trim(),
              all_day: q<HTMLInputElement>(".in-allday").checked,
              start_time: q<HTMLInputElement>(".in-start").value,
              end_time: q<HTMLInputElement>(".in-end").value,
              notes: q<HTMLTextAreaElement>(".in-notes").value,
              color: pickedColor,
              remind: legacyRemindFromOffsets(Array.from(pickedReminders).sort((a, b) => a - b)),
              reminders: Array.from(pickedReminders).sort((a, b) => a - b),
              repeat: q<HTMLSelectElement>(".in-repeat").value,
              category: q<HTMLSelectElement>(".in-category").value,
            };
            const idx = tpls.findIndex((x) => x.name === tpl.name);
            if (idx >= 0) tpls[idx] = tpl;
            else tpls.push(tpl);
            try {
              settings = await api.saveSettings({ ...settings!, templates: tpls });
              if (sel) sel.innerHTML = `<option value="">用模板…</option>${tpls.map((x, i) => `<option value="${i}">${escapeHtml(x.name)}</option>`).join("")}`;
              toast("已存为模板");
            } catch (err) {
              toast(String(err));
            }
          })();
          return;
        }
        if (tplBtn.dataset.tpl === "del") {
          if (!sel || !sel.value) {
            toast("先选一个模板");
            return;
          }
          const idx = Number(sel.value);
          const tpls = settings.templates || [];
          if (!tpls[idx]) return;
          const name = tpls[idx].name;
          const next = tpls.filter((_, i) => i !== idx);
          void api
            .saveSettings({ ...settings, templates: next })
            .then((saved) => {
              settings = saved;
              sel.innerHTML = `<option value="">用模板…</option>${next.map((x, i) => `<option value="${i}">${escapeHtml(x.name)}</option>`).join("")}`;
              sel.value = "";
              toast(`已删除模板「${name}」`);
            })
            .catch((err) => toast(String(err)));
          return;
        }
      }
      if (t.dataset.v === "save") {
        const titleInput = q<HTMLInputElement>(".in-title").value.trim();
        const dateInput = q<HTMLInputElement>(".in-date").value;
        const allDayInput = q<HTMLInputElement>(".in-allday").checked;
        const startInput = q<HTMLInputElement>(".in-start").value;
        const endInput = q<HTMLInputElement>(".in-end").value;
        const repeatInput = q<HTMLSelectElement>(".in-repeat").value;
        const intervalInput = Number(q<HTMLInputElement>(".in-interval").value) || 1;
        const untilInput = q<HTMLInputElement>(".in-until").value;
        const notesInput = q<HTMLTextAreaElement>(".in-notes").value;
        const categoryInput = q<HTMLSelectElement>(".in-category").value;
        const remindersInput = Array.from(pickedReminders).sort((a, b) => a - b);
        const scopeInput = (wrap.querySelector("input.in-scope:checked") as HTMLInputElement | null)?.value || "series";
        if (!titleInput) {
          toast("标题不能为空");
          q<HTMLInputElement>(".in-title").focus();
          return;
        }
        if (!dateInput) {
          toast("请选日期");
          return;
        }
        if (!allDayInput && !startInput) {
          toast("请填开始时间");
          return;
        }
        if (repeatInput !== "none" && untilInput && untilInput < dateInput) {
          toast("重复截止日期不能早于事件日期");
          return;
        }
        if (!wrap.dataset.conflictOk) {
          const conflicts = conflictNames(dateInput, startInput, endInput, allDayInput, existing?.id);
          const box = wrap.querySelector(".conflict-box") as HTMLElement | null;
          if (conflicts.length && box) {
            wrap.dataset.conflictOk = "1";
            box.innerHTML = `<b>与 ${conflicts.length} 个事件时间重叠</b><span>${conflicts.map(escapeHtml).join("；")}</span><span class="conflict-tip">再点一次「保存」仍然保存</span>`;
            box.classList.remove("hidden");
            return;
          }
        }
        const bydayInput =
          repeatInput === "weekly"
            ? Array.from(pickedByday)
            : existing && existing.repeat === repeatInput
              ? existing.byday || []
              : [];
        const legacyRemind = legacyRemindFromOffsets(remindersInput);

        if (isRecurringEdit && existing && scopeInput === "single") {
          const seriesInput: EventInput = {
            ...eventToInput(existing),
            exdates: Array.from(new Set([...(existing.exdates || []), scopeDate])).sort(),
          };
          const singleInput: EventInput = {
            id: null,
            title: titleInput,
            date: dateInput || scopeDate,
            all_day: allDayInput,
            start_time: allDayInput ? "" : startInput,
            end_time: allDayInput ? "" : endInput,
            notes: notesInput,
            color: pickedColor,
            remind: legacyRemind,
            reminders: remindersInput,
            repeat: "none",
            repeat_interval: 1,
            repeat_until: null,
            repeat_count: null,
            byday: [],
            category: categoryInput,
            exdates: [],
            rdates: [],
          };
          void (async () => {
            try {
              await api.saveEvent(seriesInput);
              await api.saveEvent(singleInput);
              close();
              toast("已修改这一次");
              selectedDate = singleInput.date;
              calMonth = new Date(Number(singleInput.date.slice(0, 4)), Number(singleInput.date.slice(5, 7)) - 1, 1);
              await refresh();
            } catch (err) {
              toast(String(err));
            }
          })();
          return;
        }

        let saveDate = dateInput;
        if (isRecurringEdit && existing && occurrenceDate && dateInput === occurrenceDate) {
          saveDate = existing.date;
        }
        const input: EventInput = {
          id: existing?.id || null,
          title: titleInput,
          date: saveDate,
          all_day: allDayInput,
          start_time: allDayInput ? "" : startInput,
          end_time: allDayInput ? "" : endInput,
          notes: notesInput,
          color: pickedColor,
          remind: legacyRemind,
          reminders: remindersInput,
          repeat: repeatInput,
          repeat_interval: repeatInput === "none" ? 1 : intervalInput,
          repeat_until: repeatInput === "none" ? null : untilInput || null,
          repeat_count: null,
          byday: bydayInput,
          category: categoryInput,
          exdates: existing && existing.repeat !== "none" ? existing.exdates || [] : [],
          rdates: existing ? existing.rdates || [] : [],
        };
        void api
          .saveEvent(input)
          .then(async () => {
            close();
            toast(existing ? "已保存" : "已新建事件");
            selectedDate = saveDate;
            calMonth = new Date(Number(saveDate.slice(0, 4)), Number(saveDate.slice(5, 7)) - 1, 1);
            await refresh();
          })
          .catch((err) => toast(String(err)));
      }
    });

    wrap.addEventListener("change", (e) => {
      const t = e.target as HTMLElement;
      wrap.dataset.conflictOk = "";
      wrap.querySelector(".conflict-box")?.classList.add("hidden");
      if (t.classList.contains("in-template")) {
        const sel = t as HTMLSelectElement;
        const idx = Number(sel.value);
        const tpl = sel.value ? (settings?.templates || [])[idx] : undefined;
        if (!tpl) return;
        q<HTMLInputElement>(".in-title").value = tpl.title || "";
        q<HTMLInputElement>(".in-allday").checked = Boolean(tpl.all_day);
        wrap.querySelector(".time-row")?.classList.toggle("hidden", Boolean(tpl.all_day));
        q<HTMLInputElement>(".in-start").value = tpl.start_time || "09:00";
        q<HTMLInputElement>(".in-end").value = tpl.end_time || "10:00";
        q<HTMLTextAreaElement>(".in-notes").value = tpl.notes || "";
        if (tpl.color) {
          pickedColor = tpl.color;
          wrap.querySelectorAll(".swatch").forEach((x) => x.classList.toggle("on", (x as HTMLElement).dataset.color === pickedColor));
        }
        q<HTMLSelectElement>(".in-category").value = tpl.category || "";
        const rep = tpl.repeat || "none";
        q<HTMLSelectElement>(".in-repeat").value = rep;
        wrap.querySelector(".repeat-box")?.classList.toggle("hidden", rep === "none");
        wrap.querySelector(".byday-row")?.classList.toggle("hidden", rep !== "weekly");
        pickedReminders.clear();
        const rem = Array.isArray(tpl.reminders) ? tpl.reminders : [];
        wrap.querySelectorAll(".in-remind").forEach((el) => {
          const cb = el as HTMLInputElement;
          const v = Number(cb.value);
          cb.checked = rem.includes(v);
          if (rem.includes(v)) pickedReminders.add(v);
        });
        updateRepeatPreview();
        return;
      }
      if (t.classList.contains("in-allday")) {
        const checked = (t as HTMLInputElement).checked;
        wrap.querySelector(".time-row")?.classList.toggle("hidden", checked);
      }
      if (t.classList.contains("in-remind")) {
        const cb = t as HTMLInputElement;
        const v = Number(cb.value);
        if (cb.checked) pickedReminders.add(v);
        else pickedReminders.delete(v);
      }
      if (t.classList.contains("in-repeat")) {
        const v = (t as HTMLSelectElement).value;
        wrap.querySelector(".repeat-box")?.classList.toggle("hidden", v === "none");
        wrap.querySelector(".byday-row")?.classList.toggle("hidden", v !== "weekly");
        updateRepeatPreview();
      }
      if (t.classList.contains("in-interval") || t.classList.contains("in-until")) {
        updateRepeatPreview();
      }
      if (t.classList.contains("in-date")) {
        const d = (t as HTMLInputElement).value;
        if (d) {
          const wd = WEEKDAY_CODES[weekdayIndexMon(d)];
          if (pickedByday.size <= 1) {
            pickedByday = new Set([wd]);
            wrap.querySelectorAll(".wd-chip").forEach((x) => x.classList.toggle("on", (x as HTMLElement).dataset.byday === wd));
          }
        }
        updateRepeatPreview();
      }
    });

  }

  function openAiDialog(): void {
    const mode = settings?.ai?.mode || "standard";
    const modeName = mode === "fast" ? "快速" : mode === "precise" ? "精准" : "标准";
    const modeDesc = mode === "fast" ? "一轮完成" : mode === "precise" ? "多轮复核直到通过" : "生成后复核一轮";
    const examples = [
      "明天下午3点开会 1小时，提前15分钟提醒",
      "后天上午9点体检 2小时，提前1天提醒",
      "把明天的项目评审推迟到后天下午4点",
    ];
    const wrap = document.createElement("div");
    wrap.className = "modal-mask";
    wrap.innerHTML = `
      <div class="modal-box modal-form ai-modal" role="dialog" aria-modal="true">
        <h3>智能增强</h3>
        <div class="ai-mode">当前模式：<strong>${modeName}</strong><span class="ai-mode-desc">${modeDesc}</span></div>
        <p class="ai-tip">例如：明天下午3点开会 1小时，提前15分钟提醒。确认后执行。</p>
        <label>怎么安排<input type="text" class="in-ai-text" data-autofocus maxlength="500" placeholder="明天下午3点开会 1小时，提前15分钟提醒" /></label>
        <div class="ai-examples">${examples.map((ex) => `<button type="button" class="ai-example" data-example="${escapeHtml(ex)}">${escapeHtml(ex)}</button>`).join("")}</div>
        <div class="ai-err hidden"></div>
        <div class="ai-plan hidden"><div class="ai-sec-title">日程计划</div><div class="ai-choice hidden"></div><pre></pre></div>
        <div class="ai-review hidden"><div class="ai-sec-title">复核</div><div class="ai-review-body"></div></div>
        <div class="ai-history-box">
          <div class="ai-sec-title">操作记录</div>
          <div class="ai-history"></div>
        </div>
        <div class="modal-actions">
          <button class="btn" data-v="cancel">取消</button>
          <button class="btn btn-primary" data-v="go">生成计划</button>
          <button class="btn btn-primary ai-confirm hidden" data-v="apply">确认执行</button>
        </div>
      </div>`;
    document.body.appendChild(wrap);
    const input = wrap.querySelector(".in-ai-text") as HTMLInputElement;
    const errEl = wrap.querySelector(".ai-err") as HTMLElement;
    const goBtn = wrap.querySelector('[data-v="go"]') as HTMLButtonElement;
    const confirmBtn = wrap.querySelector(".ai-confirm") as HTMLButtonElement;
    const planBox = wrap.querySelector(".ai-plan") as HTMLElement;
    const planPre = wrap.querySelector(".ai-plan pre") as HTMLElement;
    const choiceEl = wrap.querySelector(".ai-choice") as HTMLElement;
    const reviewBox = wrap.querySelector(".ai-review") as HTMLElement;
    const reviewBody = wrap.querySelector(".ai-review-body") as HTMLElement;
    const historyBox = wrap.querySelector(".ai-history") as HTMLElement;
    const close = setupModal(wrap);
    const alive = () => wrap.isConnected;
    let currentPlan: AiPlan | null = null;
    let currentInstruction = "";
    let busy = false;
    let generating = false;
    let undoBusy = false;
    const showErr = (msg: string) => {
      errEl.textContent = msg;
      errEl.classList.remove("hidden");
    };
    const clearErr = () => errEl.classList.add("hidden");
    const resetPlanView = () => {
      planBox.classList.add("hidden");
      planPre.textContent = "";
      choiceEl.classList.add("hidden");
      choiceEl.textContent = "";
      reviewBox.classList.add("hidden");
      reviewBody.innerHTML = "";
      confirmBtn.classList.add("hidden");
      confirmBtn.disabled = false;
      confirmBtn.textContent = "确认执行";
      if (!busy && !generating) {
        goBtn.disabled = false;
        goBtn.textContent = "生成计划";
      }
    };
    const invalidatePlan = (msg?: string) => {
      const had = currentPlan !== null || currentInstruction !== "";
      currentPlan = null;
      currentInstruction = "";
      resetPlanView();
      if (had && msg) showErr(msg);
    };
    const renderHistory = () => {
      const list = aiHistory.slice(0, 10);
      if (!list.length) {
        historyBox.innerHTML = `<div class="ai-history-empty">还没有操作记录。</div>`;
        return;
      }
      historyBox.innerHTML = list
        .map((h) => {
          const modeName = h.mode === "fast" ? "快速" : h.mode === "precise" ? "精准" : "标准";
          const canUndo = !h.undone && h.undoable;
          const status = h.undone ? "已撤回" : canUndo ? "可撤回" : "不可撤回";
          const msg = h.messages && h.messages.length ? h.messages.join("；") : h.review || "";
          const note = (h.undone || !h.undoable) && h.undo_note ? ` · ${escapeHtml(h.undo_note)}` : "";
          return `<div class="ai-history-item" data-hid="${escapeHtml(h.id)}">
            <div class="ai-history-head">
              <span class="ai-history-time">${escapeHtml(h.at)}</span>
              <span class="ai-history-mode">${escapeHtml(modeName)}</span>
              <span class="ai-history-badge ${h.undone ? "undone" : canUndo ? "ok" : "muted"}">${status}</span>
              ${canUndo ? `<button type="button" class="btn btn-sm ai-undo" data-undo="${escapeHtml(h.id)}">撤回</button>` : ""}
            </div>
            <div class="ai-history-inst">${escapeHtml(h.instruction || "（无指令）")}</div>
            <div class="ai-history-msg">${escapeHtml(msg)}${note}</div>
          </div>`;
        })
        .join("");
    };
    void loadAiHistory().then(renderHistory);
    const submit = () => {
      if (generating) return;
      const text = input.value.trim();
      if (!text) {
        showErr("请输入指令，例如：明天下午3点开会 1小时");
        return;
      }
      if (settings && settings.ai && settings.ai.enabled === false) {
        showErr("智能增强未开启，请先到设置里开启");
        return;
      }
      clearErr();
      generating = true;
      currentPlan = null;
      currentInstruction = text;
      planBox.classList.add("hidden");
      planPre.textContent = "";
      choiceEl.classList.add("hidden");
      choiceEl.textContent = "";
      reviewBox.classList.add("hidden");
      reviewBody.innerHTML = "";
      confirmBtn.classList.add("hidden");
      goBtn.disabled = true;
      goBtn.textContent = "生成中…";
      void api
        .aiPlanCalendar(text)
        .then((res) => {
          if (!alive()) return;
          generating = false;
          if (input.value.trim() !== text) {
            invalidatePlan("指令已修改，请重新生成计划");
            return;
          }
          currentPlan = res;
          currentInstruction = text;
          goBtn.disabled = false;
          goBtn.textContent = "重新生成";
          planPre.textContent = res.plan;
          choiceEl.textContent = `类型：${aiChoiceLabel(res.choice)} · ${res.rounds} 轮`;
          choiceEl.classList.remove("hidden");
          planBox.classList.remove("hidden");
          reviewBody.innerHTML = `<span class="ai-badge ${res.authorized ? "ok" : "warn"}">${res.authorized ? "检查通过" : "需确认"}</span><span class="ai-review-text">${escapeHtml(res.review || "")}</span>`;
          reviewBox.classList.remove("hidden");
          confirmBtn.disabled = false;
          confirmBtn.textContent = "确认执行";
          confirmBtn.classList.remove("hidden");
        })
        .catch((err) => {
          if (!alive()) return;
          generating = false;
          currentPlan = null;
          currentInstruction = "";
          goBtn.disabled = false;
          goBtn.textContent = "生成计划";
          showErr(String(err));
        });
    };
    const apply = () => {
      if (!currentPlan || busy || generating) return;
      const text = input.value.trim();
      if (!currentInstruction || text !== currentInstruction) {
        invalidatePlan("指令已修改，请重新生成计划");
        return;
      }
      busy = true;
      confirmBtn.disabled = true;
      confirmBtn.textContent = "执行中…";
      void api
        .aiApplyCalendar(currentInstruction, currentPlan)
        .then(async (res) => {
          if (!alive()) return;
          const msg = res.messages && res.messages.length ? res.messages[0] : "已执行";
          toast(msg);
          await refresh();
          await loadAiHistory();
          if (!alive()) return;
          busy = false;
          currentPlan = null;
          currentInstruction = "";
          resetPlanView();
          clearErr();
          renderHistory();
          const latest = historyBox.querySelector(".ai-history-item") as HTMLElement | null;
          if (latest) {
            latest.scrollIntoView({ block: "nearest" });
            latest.classList.add("highlight");
            window.setTimeout(() => latest.classList.remove("highlight"), 1500);
          }
        })
        .catch((err) => {
          if (!alive()) return;
          busy = false;
          confirmBtn.disabled = false;
          confirmBtn.textContent = "确认执行";
          showErr(String(err));
        });
    };
    input.addEventListener("input", () => {
      if (currentPlan) invalidatePlan("指令已修改，请重新生成计划");
    });
    wrap.addEventListener("click", (e) => {
      const t = e.target as HTMLElement;
      if (t === wrap || t.dataset.v === "cancel") {
        close();
        return;
      }
      const ex = t.closest("[data-example]") as HTMLElement | null;
      if (ex) {
        const next = ex.dataset.example || "";
        const changed = input.value !== next;
        input.value = next;
        if (changed && currentPlan) invalidatePlan("指令已修改，请重新生成计划");
        else clearErr();
        input.focus();
        return;
      }
      const undoBtn = t.closest("[data-undo]") as HTMLElement | null;
      if (undoBtn) {
        const hid = undoBtn.dataset.undo || "";
        if (hid && !undoBusy) {
          undoBusy = true;
          void api
            .aiHistoryUndo(hid)
            .then(async (msg) => {
              if (!alive()) return;
              undoBusy = false;
              toast(msg || "已撤回");
              await refresh();
              await loadAiHistory();
              if (!alive()) return;
              renderHistory();
            })
            .catch((err) => {
              if (!alive()) return;
              undoBusy = false;
              showErr(String(err));
            });
        }
        return;
      }
      if (t.dataset.v === "go") submit();
      if (t.closest(".ai-confirm") || t.dataset.v === "apply") apply();
    });
    wrap.addEventListener("keydown", (e) => {
      if ((e as KeyboardEvent).key === "Enter" && (e.target as HTMLElement) === input) {
        e.preventDefault();
        submit();
      }
    });
  }

  function chooseDeleteScope(title: string, date: string): Promise<"single" | "series" | null> {
    return new Promise((resolve) => {
      const wrap = document.createElement("div");
      wrap.className = "modal-mask";
      wrap.innerHTML = `
        <div class="modal-box" role="dialog" aria-modal="true">
          <h3>删除重复事件</h3>
          <p>「${escapeHtml(title)}」是重复事件。只删 ${escapeHtml(date)} 这一次，还是删掉整个系列？</p>
          <div class="modal-actions">
            <button class="btn" data-v="cancel">取消</button>
            <button class="btn" data-v="single">只删这一次</button>
            <button class="btn btn-danger" data-v="series">删整个系列</button>
          </div>
        </div>`;
      document.body.appendChild(wrap);
      let settled = false;
      const close = setupModal(wrap, {
        onClose: () => {
          if (!settled) resolve(null);
        },
      });
      const done = (v: "single" | "series" | null) => {
        if (settled) return;
        settled = true;
        close();
        resolve(v);
      };
      wrap.addEventListener("click", (e) => {
        const t = e.target as HTMLElement;
        if (t === wrap) {
          done(null);
          return;
        }
        const v = t.closest("[data-v]")?.getAttribute("data-v");
        if (v === "cancel") done(null);
        if (v === "single") done("single");
        if (v === "series") done("series");
      });
    });
  }

  async function handleAction(action: ManagerAction): Promise<void> {
    if (!action) return;
    if (action.type === "new-event") {
      const date = action.date || selectedDate;
      selectedDate = date;
      calMonth = new Date(Number(date.slice(0, 4)), Number(date.slice(5, 7)) - 1, 1);
      await loadCalendarData();
      tab = "calendar";
      render();
      openEditor(undefined, date);
      return;
    }
    if (action.type === "edit-event" && action.id) {
      let ev = events.find((e) => e.id === action.id);
      if (!ev) {
        ev = await api.getEvent(action.id).catch(() => undefined);
      }
      if (ev) {
        const occDate = action.date && /^\d{4}-\d{2}-\d{2}$/.test(action.date) ? action.date : ev.date;
        selectedDate = occDate;
        calMonth = new Date(Number(occDate.slice(0, 4)), Number(occDate.slice(5, 7)) - 1, 1);
        await loadCalendarData();
        render();
        openEditor(ev, occDate);
      }
      return;
    }
    if (action.type === "open-tab") {
      if (action.date) {
        selectedDate = action.date;
        calMonth = new Date(Number(action.date.slice(0, 4)), Number(action.date.slice(5, 7)) - 1, 1);
        await loadCalendarData();
      }
      tab = action.tab === "events" ? "events" : "calendar";
      render();
    }
  }

  root.addEventListener("click", (e) => {
    const t = e.target as HTMLElement;
    const nav = t.closest(".nav-item") as HTMLElement | null;
    if (nav?.dataset.tab) {
      setTab(nav.dataset.tab as Tab);
      return;
    }
    const chip = t.closest(".filter-chip[data-cat]") as HTMLElement | null;
    if (chip) {
      categoryFilter = chip.dataset.cat || "";
      render();
      return;
    }
    if (t.closest("#qa-go")) {
      runQuickAdd();
      return;
    }
    const actEl = t.closest("[data-act]") as HTMLElement | null;
    const act = actEl?.dataset.act;
    const id = actEl?.dataset.id || (t.closest("[data-id]") as HTMLElement | null)?.dataset.id || "";
    const occDate = actEl?.dataset.date || "";

    if (act === "settings") {
      void api.openSettings();
      return;
    }
    if (act === "show-widget") {
      void api.showCalendar().then(() => toast("已显示日历挂件")).catch((err) => toast(String(err)));
      return;
    }
    if (act === "new-event") {
      openEditor(undefined, selectedDate);
      return;
    }
    if (act === "ai-new") {
      openAiDialog();
      return;
    }
    if (act === "new-on-date") {
      openEditor(undefined, selectedDate);
      return;
    }
    if (act === "edit" && id) {
      const ev = events.find((x) => x.id === id);
      if (ev) openEditor(ev, occDate || undefined);
      return;
    }
    if (act === "del" && id) {
      const ev = events.find((x) => x.id === id);
      void (async () => {
        if (ev && ev.repeat !== "none") {
          const deleteDate = occDate || ev.date;
          const choice = await chooseDeleteScope(ev.title, deleteDate);
          if (!choice) return;
          try {
            if (choice === "single") {
              await api.saveEvent({
                ...eventToInput(ev),
                exdates: Array.from(new Set([...(ev.exdates || []), deleteDate])).sort(),
              });
              toast("已删除这一次");
            } else {
              await api.deleteEvent(id);
              toast("已删除整个系列");
            }
            await refresh();
          } catch (err) {
            toast(String(err));
          }
          return;
        }
        const ok = await modalConfirm({
          title: "删除事件",
          message: ev ? `删除「${ev.title}」？` : "删除后不可恢复。",
          confirmText: "删除",
          danger: true,
        });
        if (!ok) return;
        try {
          await api.deleteEvent(id);
          toast("已删除");
          await refresh();
        } catch (err) {
          toast(String(err));
        }
      })();
      return;
    }
    if (act === "view-month" || act === "view-week" || act === "view-year") {
      const next = act === "view-week" ? "week" : act === "view-year" ? "year" : "month";
      if (next !== calView) {
        calView = next;
        if (calView === "week") weekStart = weekStartOf(selectedDate);
        void loadCalendarData().then(render);
      }
      return;
    }
    if (act === "toggle-work" && settings) {
      void api
        .saveSettings({ ...settings, week_work_only: !settings.week_work_only })
        .then((s) => {
          settings = s;
          render();
        })
        .catch((err) => toast(String(err)));
      return;
    }
    if (act === "print-cal") {
      window.print();
      return;
    }
    if (act === "export-ics" && id) {
      void (async () => {
        try {
          const text = await api.exportIcsEvent(id);
          const ev = events.find((x) => x.id === id);
          const blob = new Blob([text], { type: "text/calendar;charset=utf-8" });
          const a = document.createElement("a");
          a.href = URL.createObjectURL(blob);
          a.download = `${(ev?.title || id).replace(/[\\/:*?"<>|]/g, "_")}.ics`;
          document.body.appendChild(a);
          a.click();
          a.remove();
          window.setTimeout(() => URL.revokeObjectURL(a.href), 1000);
          toast("已导出此事件");
        } catch (err) {
          toast(String(err));
        }
      })();
      return;
    }
    if (act === "prev-month") {
      if (calView === "year") {
        calMonth = new Date(calMonth.getFullYear() - 1, 0, 1);
        void loadCalendarData().then(render);
      } else if (calView === "week") {
        weekStart = addDaysStr(weekStart, -7);
        selectedDate = weekStart;
        void loadCalendarData().then(render);
      } else {
        calMonth = new Date(calMonth.getFullYear(), calMonth.getMonth() - 1, 1);
        selectedDate = localDateStr(new Date(calMonth.getFullYear(), calMonth.getMonth(), 1));
        void loadCalendarData().then(render);
      }
      return;
    }
    if (act === "next-month") {
      if (calView === "year") {
        calMonth = new Date(calMonth.getFullYear() + 1, 0, 1);
        void loadCalendarData().then(render);
      } else if (calView === "week") {
        weekStart = addDaysStr(weekStart, 7);
        selectedDate = weekStart;
        void loadCalendarData().then(render);
      } else {
        calMonth = new Date(calMonth.getFullYear(), calMonth.getMonth() + 1, 1);
        selectedDate = localDateStr(new Date(calMonth.getFullYear(), calMonth.getMonth(), 1));
        void loadCalendarData().then(render);
      }
      return;
    }
    if (act === "today") {
      const now = new Date();
      calMonth = new Date(now.getFullYear(), now.getMonth(), 1);
      selectedDate = localDateStr(now);
      weekStart = weekStartOf(selectedDate);
      void loadCalendarData().then(render);
      return;
    }
    const ymDay = t.closest(".ym-day[data-date]") as HTMLElement | null;
    if (ymDay?.dataset.date && !act) {
      const date = ymDay.dataset.date;
      selectedDate = date;
      const parts = date.split("-").map(Number);
      calMonth = new Date(parts[0], parts[1] - 1, 1);
      calView = "month";
      void loadCalendarData().then(render);
      return;
    }
    const weekCell = t.closest(".wk-cell[data-date]") as HTMLElement | null;
    if (weekCell?.dataset.date && !act) {
      const date = weekCell.dataset.date;
      const h = Number(weekCell.dataset.hour) || 0;
      openEditor(undefined, date, {
        title: "",
        date,
        start_time: `${String(h).padStart(2, "0")}:00`,
        end_time: `${String(Math.min(23, h + 1)).padStart(2, "0")}:${h + 1 > 23 ? "59" : "00"}`,
        all_day: false,
        reminder_minutes: null,
        recurrence: "none",
      });
      return;
    }
    const wkDay = t.closest(".wk-day[data-date]") as HTMLElement | null;
    if (wkDay?.dataset.date && !act) {
      selectDate(wkDay.dataset.date);
      return;
    }
    const cell = t.closest(".cal-cell[data-date]") as HTMLElement | null;
    if (cell?.dataset.date && !act) {
      selectDate(cell.dataset.date);
      return;
    }
  });

  root.addEventListener("dblclick", (e) => {
    const t = e.target as HTMLElement;
    if (t.closest("[data-act]")) return;
    const cell = t.closest(".cal-cell[data-date]") as HTMLElement | null;
    if (cell?.dataset.date) {
      selectDate(cell.dataset.date);
      openEditor(undefined, selectedDate);
    }
  });

  root.addEventListener("keydown", (e) => {
    const t = e.target as HTMLElement;
    if (t.id === "qa-input" && e.key === "Enter") {
      e.preventDefault();
      runQuickAdd();
    }
  });

  root.addEventListener("input", (e) => {
    const t = e.target as HTMLElement;
    if (t.id === "qa-input") {
      window.clearTimeout((t as any)._qaTimer);
      (t as any)._qaTimer = window.setTimeout(updateQaHint, 120);
    }
    if (t.id === "event-search") {
      query = (t as HTMLInputElement).value;
      window.clearTimeout((t as any)._timer);
      (t as any)._timer = window.setTimeout(async () => {
        try {
          searchResults = query.trim() ? await api.searchEvents(query) : [];
        } catch {
          searchResults = [];
        }
        updateEventList();
      }, 180);
    }
  });

  let lastMove: { id: string; from: string } | null = null;

  async function moveEvent(id: string, newDate: string): Promise<void> {
    try {
      const ev = await api.getEvent(id);
      if (!ev || ev.date === newDate) return;
      if (ev.repeat !== "none") {
        const ok = await modalConfirm({ title: "移动重复事件", message: `「${ev.title}」是重复事件，整个系列会改到 ${newDate}。`, confirmText: "移动" });
        if (!ok) return;
      }
      const from = ev.date;
      await api.saveEvent({ ...eventToInput(ev), date: newDate });
      lastMove = { id, from };
      selectedDate = newDate;
      await refresh();
      toastAction(`已移到 ${newDate}`, "撤销", () => void undoMove());
    } catch (err) {
      toast(String(err));
    }
  }

  async function undoMove(): Promise<void> {
    if (!lastMove) return;
    const { id, from } = lastMove;
    lastMove = null;
    try {
      const ev = await api.getEvent(id);
      await api.saveEvent({ ...eventToInput(ev), date: from });
      await refresh();
      toast("已撤销");
    } catch (err) {
      toast(String(err));
    }
  }

  let drag: { id: string; from: string; x: number; y: number; active: boolean } | null = null;
  root.addEventListener("pointerdown", (e) => {
    const evEl = (e.target as HTMLElement).closest(".cal-ev") as HTMLElement | null;
    if (!evEl || e.button !== 0 || !evEl.dataset.id) return;
    drag = { id: evEl.dataset.id, from: evEl.dataset.date || "", x: e.clientX, y: e.clientY, active: false };
  });
  window.addEventListener("pointermove", (e) => {
    if (!drag) return;
    if (!drag.active) {
      if (Math.abs(e.clientX - drag.x) < 6 && Math.abs(e.clientY - drag.y) < 6) return;
      drag.active = true;
      document.body.classList.add("dragging-event");
    }
    const el = document.elementFromPoint(e.clientX, e.clientY) as HTMLElement | null;
    const cell = el?.closest(".cal-cell[data-date]") as HTMLElement | null;
    root.querySelectorAll(".cal-cell.drop-target").forEach((x) => x.classList.remove("drop-target"));
    if (cell && cell.dataset.date !== drag.from) cell.classList.add("drop-target");
  });
  window.addEventListener("pointerup", (e) => {
    if (!drag) return;
    const d = drag;
    drag = null;
    document.body.classList.remove("dragging-event");
    root.querySelectorAll(".cal-cell.drop-target").forEach((x) => x.classList.remove("drop-target"));
    if (!d.active) return;
    const el = document.elementFromPoint(e.clientX, e.clientY) as HTMLElement | null;
    const cell = el?.closest(".cal-cell[data-date]") as HTMLElement | null;
    const target = cell?.dataset.date || "";
    if (target && target !== d.from) void moveEvent(d.id, target);
  });

  await onEvent("events-changed", () => void refresh());
  await onEvent("reminders-fired", () => {
    if (settings) playIfAllowed(settings.remind_sound || "beep", settings.dnd_start || "", settings.dnd_end || "");
    void refresh();
  });
  await onEvent("data-changed", () => void refresh());
  await onEvent("holidays-changed", (h: HolidaysFile) => {
    holidays = h;
    render();
  });
  await onEvent("settings-changed", (s: Settings) => {
    settings = s;
    render();
  });
  await onEvent("manager-action", (action: ManagerAction) => void handleAction(action));

  document.addEventListener("keydown", (e) => {
    if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "f") {
      e.preventDefault();
      if (tab !== "events") {
        tab = "events";
        render();
      }
      const input = document.getElementById("event-search") as HTMLInputElement | null;
      input?.focus();
      input?.select();
    }
  });

  const boot = await api.bootstrap();
  settings = boot.settings;
  holidays = boot.holidays;
  applyAppTheme(settings.theme);
  events = await api.listEvents();
  await loadAiHistory();
  await loadCalendarData();
  render();
  const pending = await api.takeManagerAction();
  if (pending) await handleAction(pending);
  await windowReady(label);
}
