import { api, onEvent } from "./api";
import { lunarFullLabel, lunarInfo, type LunarKind } from "./lunar";
import { addDaysStr, localDateStr, parseDateStr, weekdayIndexMon, WEEKDAY_CODES } from "./recurrence";
import { applyAppTheme, colorVars, EVENT_COLORS } from "./theme";
import type { EventInput, EventItem, HolidaysFile, ManagerAction, Occurrence, Settings } from "./types";
import {
  $,
  escapeHtml,
  iconSvg,
  monthDayLabel,
  REMIND_LABELS,
  repeatLabel,
  REPEAT_LABELS,
  toast,
  weekdayName,
} from "./ui";
import { modalConfirm } from "./ui";
import { windowReady } from "./win";

type Tab = "calendar" | "events";

function gridStartOf(year: number, month: number): Date {
  const first = new Date(year, month, 1);
  const offset = (first.getDay() + 6) % 7;
  return new Date(year, month, 1 - offset);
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
  let monthOcc: Occurrence[] = [];
  let upcoming: Occurrence[] = [];

  root.innerHTML = `
    <div class="app-shell">
      <aside class="sidebar">
        <div class="brand"><span class="brand-mark">${iconSvg("calendar", 18)}</span><span>桌面日程</span></div>
        <nav class="nav">
          <button class="nav-item" data-tab="calendar">${iconSvg("calendar", 15)}<span>日历</span></button>
          <button class="nav-item" data-tab="events">${iconSvg("list", 15)}<span>事件</span></button>
        </nav>
        <div class="side-foot">
          <button class="btn btn-primary btn-block" data-act="new-event">${iconSvg("plus", 14)} 新建事件</button>
          <button class="btn btn-block" data-act="show-widget">${iconSvg("calendar", 14)} 显示日历挂件</button>
          <button class="btn btn-block" data-act="settings">${iconSvg("gear", 14)} 设置</button>
        </div>
      </aside>
      <main class="main"><div class="content" id="content"></div></main>
    </div>`;

  const content = $("#content", root);

  function setTab(t: Tab): void {
    tab = t;
    render();
  }

  async function loadCalendarData(): Promise<void> {
    const start = gridStartOf(calMonth.getFullYear(), calMonth.getMonth());
    const from = localDateStr(start);
    const to = addDaysStr(from, 41);
    try {
      monthOcc = await api.listOccurrences(from, to);
    } catch {
      monthOcc = [];
    }
    const today = localDateStr(new Date());
    try {
      upcoming = await api.listOccurrences(today, addDaysStr(today, 7));
    } catch {
      upcoming = [];
    }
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
    const selOccs = monthOcc.filter((o) => o.date === selectedDate);
    const selDateObj = parseDateStr(selectedDate);
    const lunarText = lunarFullLabel(selDateObj.getFullYear(), selDateObj.getMonth() + 1, selDateObj.getDate());
    const dayHtml = selOccs.length
      ? selOccs
          .map((o) => {
            const c = colorVars(o.color, theme);
            const time = o.all_day ? "全天" : `${o.start_time}${o.end_time ? " - " + o.end_time : ""}`;
            const badges: string[] = [];
            if (o.repeat && o.repeat !== "none") badges.push(`<span class="pill">${iconSvg("repeat", 11)} ${escapeHtml(repeatLabel({ repeat: o.repeat, repeat_interval: 1 }))}</span>`);
            if (o.remind && o.remind !== "none") badges.push(`<span class="pill muted">${iconSvg("bell", 11)} ${escapeHtml(REMIND_LABELS[o.remind] || o.remind)}</span>`);
            return `<article class="day-item" data-id="${escapeHtml(o.event_id)}">
              <span class="ev-dot" style="background:${c.dot}"></span>
              <div class="day-main">
                <div class="day-title"><strong>${escapeHtml(o.title)}</strong></div>
                <div class="day-meta"><span>${escapeHtml(time)}</span>${badges.join("")}</div>
                ${o.notes ? `<div class="day-notes">${escapeHtml(o.notes)}</div>` : ""}
              </div>
              <div class="ev-actions">
                <button class="icon-btn" data-act="edit" data-id="${escapeHtml(o.event_id)}" title="编辑">${iconSvg("edit", 14)}</button>
                <button class="icon-btn danger" data-act="del" data-id="${escapeHtml(o.event_id)}" title="删除">${iconSvg("trash", 14)}</button>
              </div>
            </article>`;
          })
          .join("")
      : `<div class="muted-line">这一天没有事件。</div>`;
    return `
      <div class="side-head">
        <div>
          <h3>${monthDayLabel(selectedDate)} ${weekdayName(selectedDate)}</h3>
          <span class="side-sub">${escapeHtml(lunarText)}</span>
        </div>
        <button class="btn btn-sm btn-primary" data-act="new-on-date">${iconSvg("plus", 12)} 新建</button>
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

  function renderCalendar(): void {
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
          const c = colorVars(o.color, theme);
          const time = o.all_day ? "" : o.start_time + " ";
          return `<span class="cal-ev" style="background:${c.soft};color:${c.ink}"><i style="background:${c.dot}"></i>${escapeHtml(time + o.title)}</span>`;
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
                  const c = colorVars(o.color, theme);
                  return `<button class="up-item" data-act="edit" data-id="${escapeHtml(o.event_id)}">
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
        <div><h1>日历</h1><p class="sub">点日期查看当天，双击日期新建事件</p></div>
        <div class="toolbar">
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

  function eventListHtml(): string {
    const list = query.trim() ? searchResults : events;
    if (!list.length) {
      return `<div class="empty"><div class="empty-title">${query.trim() ? "没有找到事件" : "还没有事件"}</div><div class="empty-sub">${query.trim() ? "换个关键词试试。" : "点右上角「新建事件」，或者在日历上双击某一天。"}</div></div>`;
    }
    return list
      .map((ev) => {
        const c = colorVars(ev.color, settings!.theme);
        const time = ev.all_day ? "全天" : `${ev.start_time}${ev.end_time ? " - " + ev.end_time : ""}`;
        const badges: string[] = [];
        if (ev.repeat !== "none") badges.push(`<span class="pill">${iconSvg("repeat", 11)} ${escapeHtml(repeatLabel(ev))}</span>`);
        if (ev.remind !== "none") badges.push(`<span class="pill muted">${iconSvg("bell", 11)} ${escapeHtml(REMIND_LABELS[ev.remind] || ev.remind)}</span>`);
        return `<article class="ev-item" data-id="${escapeHtml(ev.id)}">
          <span class="ev-dot" style="background:${c.dot}"></span>
          <div class="ev-main">
            <div class="ev-head"><strong>${escapeHtml(ev.title)}</strong>${badges.join("")}</div>
            <div class="ev-sub">${ev.date} ${weekdayName(ev.date)} · ${escapeHtml(time)}</div>
            ${ev.notes ? `<div class="ev-notes">${escapeHtml(ev.notes)}</div>` : ""}
          </div>
          <div class="ev-actions">
            <button class="icon-btn" data-act="edit" data-id="${escapeHtml(ev.id)}" title="编辑">${iconSvg("edit", 14)}</button>
            <button class="icon-btn danger" data-act="del" data-id="${escapeHtml(ev.id)}" title="删除">${iconSvg("trash", 14)}</button>
          </div>
        </article>`;
      })
      .join("");
  }

  function renderEvents(): void {
    const count = query.trim() ? searchResults.length : events.length;
    content.innerHTML = `
      <header class="topbar">
        <div><h1>事件</h1><p class="sub">${query.trim() ? `找到 ${count} 个事件` : `共 ${count} 个事件，全部保存在本机`}</p></div>
        <div class="toolbar">
          <div class="search-box">${iconSvg("search", 14)}<input type="search" id="event-search" placeholder="搜索标题、备注、日期" value="${escapeHtml(query)}" /></div>
          <button class="btn btn-primary" data-act="new-event">${iconSvg("plus", 14)} 新建事件</button>
        </div>
      </header>
      <div class="ev-list" id="ev-list">${eventListHtml()}</div>`;
  }

  function updateEventList(): void {
    const box = document.getElementById("ev-list");
    if (!box) return;
    box.innerHTML = eventListHtml();
    const sub = root.querySelector(".topbar .sub");
    if (sub) {
      const count = query.trim() ? searchResults.length : events.length;
      sub.textContent = query.trim() ? `找到 ${count} 个事件` : `共 ${count} 个事件，全部保存在本机`;
    }
  }

  function openEditor(existing?: EventItem, presetDate?: string): void {
    const theme = settings?.theme || "system";
    const date = existing?.date || presetDate || selectedDate || localDateStr(new Date());
    const allDay = existing?.all_day ?? false;
    let pickedColor = existing?.color || "orange";
    const repeat = existing?.repeat || "none";
    const defaultWeekday = WEEKDAY_CODES[weekdayIndexMon(date)];
    let pickedByday = new Set<string>(existing?.byday && existing.byday.length ? existing.byday : [defaultWeekday]);

    const wrap = document.createElement("div");
    wrap.className = "modal-mask";
    wrap.innerHTML = `
      <div class="modal-box modal-form ev-modal" role="dialog" aria-modal="true">
        <h3>${existing ? "编辑事件" : "新建事件"}</h3>
        <label>标题<input type="text" class="in-title" maxlength="200" placeholder="例如：项目评审" value="${escapeHtml(existing?.title || "")}" /></label>
        <div class="form-row-2">
          <label>日期<input type="date" class="in-date" value="${date}" /></label>
          <label class="check inline"><input type="checkbox" class="in-allday" ${allDay ? "checked" : ""} /> 全天</label>
        </div>
        <div class="form-row-2 time-row ${allDay ? "hidden" : ""}">
          <label>开始时间<input type="time" class="in-start" value="${existing?.start_time || "09:00"}" /></label>
          <label>结束时间<input type="time" class="in-end" value="${existing?.end_time || "10:00"}" /></label>
        </div>
        <div class="field-row"><span>颜色</span><div class="swatches">${EVENT_COLORS.map(
          (c) => `<button type="button" class="swatch ${c.key === pickedColor ? "on" : ""}" data-color="${c.key}" title="${c.name}" style="background:${colorVars(c.key, theme).dot}"></button>`,
        ).join("")}</div></div>
        <div class="form-row-2">
          <label>提醒<select class="in-remind">${Object.entries(REMIND_LABELS)
            .map(([k, v]) => `<option value="${k}" ${(existing?.remind || "none") === k ? "selected" : ""}>${v}</option>`)
            .join("")}</select></label>
          <label>重复<select class="in-repeat">${Object.entries(REPEAT_LABELS)
            .map(([k, v]) => `<option value="${k}" ${repeat === k ? "selected" : ""}>${v}</option>`)
            .join("")}</select></label>
        </div>
        <div class="repeat-box ${repeat === "none" ? "hidden" : ""}">
          <div class="form-row-2">
            <label>重复间隔<input type="number" class="in-interval" min="1" max="999" value="${existing?.repeat_interval || 1}" /></label>
            <label>截止日期（可空）<input type="date" class="in-until" value="${existing?.repeat_until || ""}" /></label>
          </div>
          <div class="byday-row ${repeat === "weekly" ? "" : "hidden"}">
            <span>每周</span>
            <div class="wd-chips">${WEEKDAY_CODES.map(
              (code, i) => `<button type="button" class="wd-chip ${pickedByday.has(code) ? "on" : ""}" data-byday="${code}">${["一", "二", "三", "四", "五", "六", "日"][i]}</button>`,
            ).join("")}</div>
          </div>
        </div>
        <label>备注<textarea class="in-notes" rows="3" placeholder="可空">${escapeHtml(existing?.notes || "")}</textarea></label>
        <div class="modal-actions">
          <button class="btn" data-v="cancel">取消</button>
          <button class="btn btn-primary" data-v="save">保存</button>
        </div>
      </div>`;
    document.body.appendChild(wrap);

    const q = <T extends HTMLElement>(sel: string) => wrap.querySelector(sel) as T;
    const close = () => wrap.remove();

    wrap.addEventListener("click", (e) => {
      const t = e.target as HTMLElement;
      if (t === wrap || t.dataset.v === "cancel") {
        close();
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
        return;
      }
      if (t.dataset.v === "save") {
        const titleVal = q<HTMLInputElement>(".in-title").value.trim();
        const dateVal = q<HTMLInputElement>(".in-date").value;
        const allDayVal = q<HTMLInputElement>(".in-allday").checked;
        const startVal = q<HTMLInputElement>(".in-start").value;
        const endVal = q<HTMLInputElement>(".in-end").value;
        const remindVal = q<HTMLSelectElement>(".in-remind").value;
        const repeatVal = q<HTMLSelectElement>(".in-repeat").value;
        const intervalVal = Number(q<HTMLInputElement>(".in-interval").value) || 1;
        const untilVal = q<HTMLInputElement>(".in-until").value;
        const notesVal = q<HTMLTextAreaElement>(".in-notes").value;
        if (!titleVal) {
          toast("标题不能为空");
          q<HTMLInputElement>(".in-title").focus();
          return;
        }
        if (!dateVal) {
          toast("请选日期");
          return;
        }
        if (!allDayVal && !startVal) {
          toast("请填开始时间");
          return;
        }
        if (repeatVal !== "none" && untilVal && untilVal < dateVal) {
          toast("重复截止日期不能早于事件日期");
          return;
        }
        const input: EventInput = {
          id: existing?.id || null,
          title: titleVal,
          date: dateVal,
          all_day: allDayVal,
          start_time: allDayVal ? "" : startVal,
          end_time: allDayVal ? "" : endVal,
          notes: notesVal,
          color: pickedColor,
          remind: remindVal,
          repeat: repeatVal,
          repeat_interval: repeatVal === "none" ? 1 : intervalVal,
          repeat_until: repeatVal === "none" ? null : untilVal || null,
          repeat_count: null,
          byday: repeatVal === "weekly" ? Array.from(pickedByday) : [],
        };
        void api
          .saveEvent(input)
          .then(async () => {
            close();
            toast(existing ? "已保存" : "已新建事件");
            selectedDate = dateVal;
            calMonth = new Date(Number(dateVal.slice(0, 4)), Number(dateVal.slice(5, 7)) - 1, 1);
            await refresh();
          })
          .catch((err) => toast(String(err)));
      }
    });

    wrap.addEventListener("change", (e) => {
      const t = e.target as HTMLElement;
      if (t.classList.contains("in-allday")) {
        const checked = (t as HTMLInputElement).checked;
        wrap.querySelector(".time-row")?.classList.toggle("hidden", checked);
      }
      if (t.classList.contains("in-repeat")) {
        const v = (t as HTMLSelectElement).value;
        wrap.querySelector(".repeat-box")?.classList.toggle("hidden", v === "none");
        wrap.querySelector(".byday-row")?.classList.toggle("hidden", v !== "weekly");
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
      }
    });

    setTimeout(() => q<HTMLInputElement>(".in-title").focus(), 30);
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
        selectedDate = ev.date;
        calMonth = new Date(Number(ev.date.slice(0, 4)), Number(ev.date.slice(5, 7)) - 1, 1);
        await loadCalendarData();
        render();
        openEditor(ev);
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
    const actEl = t.closest("[data-act]") as HTMLElement | null;
    const act = actEl?.dataset.act;
    const id = actEl?.dataset.id || (t.closest("[data-id]") as HTMLElement | null)?.dataset.id || "";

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
    if (act === "new-on-date") {
      openEditor(undefined, selectedDate);
      return;
    }
    if (act === "edit" && id) {
      const ev = events.find((x) => x.id === id);
      if (ev) openEditor(ev);
      return;
    }
    if (act === "del" && id) {
      const ev = events.find((x) => x.id === id);
      void (async () => {
        const ok = await modalConfirm({
          title: "删除事件",
          message: ev ? `删除「${ev.title}」？重复事件会一起删除。` : "删除后不可恢复。",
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
    if (act === "prev-month") {
      calMonth = new Date(calMonth.getFullYear(), calMonth.getMonth() - 1, 1);
      selectedDate = localDateStr(new Date(calMonth.getFullYear(), calMonth.getMonth(), 1));
      void loadCalendarData().then(render);
      return;
    }
    if (act === "next-month") {
      calMonth = new Date(calMonth.getFullYear(), calMonth.getMonth() + 1, 1);
      selectedDate = localDateStr(new Date(calMonth.getFullYear(), calMonth.getMonth(), 1));
      void loadCalendarData().then(render);
      return;
    }
    if (act === "today") {
      const now = new Date();
      calMonth = new Date(now.getFullYear(), now.getMonth(), 1);
      selectedDate = localDateStr(now);
      void loadCalendarData().then(render);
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

  root.addEventListener("input", (e) => {
    const t = e.target as HTMLElement;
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

  await onEvent("events-changed", () => void refresh());
  await onEvent("reminders-fired", () => void refresh());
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

  const boot = await api.bootstrap();
  settings = boot.settings;
  holidays = boot.holidays;
  applyAppTheme(settings.theme);
  events = await api.listEvents();
  await loadCalendarData();
  render();
  const pending = await api.takeManagerAction();
  if (pending) await handleAction(pending);
  await windowReady(label);
}
