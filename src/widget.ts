import { api, onEvent } from "./api";
import { playIfAllowed } from "./sound";
import { isTauri } from "./env";
import { lunarFullLabel, lunarInfo, type LunarKind } from "./lunar";
import { localDateStr, weekdayIndexMon } from "./recurrence";
import { applyAppTheme, colorVars, eventColorKey } from "./theme";
import type { HolidaysFile, Occurrence, Settings } from "./types";
import { $, debounce, escapeHtml, iconSvg, monthDayLabel, weekdayName } from "./ui";
import { currentRect, onMoved, onResized, startResize, toWindowState, windowReady, type ResizeDir } from "./win";

interface CellInfo {
  date: string;
  day: number;
  inMonth: boolean;
  weekend: boolean;
}

function gridStartOf(year: number, month: number): Date {
  const first = new Date(year, month, 1);
  const offset = (first.getDay() + 6) % 7;
  return new Date(year, month, 1 - offset);
}

export async function mountWidget(root: HTMLElement, label: string): Promise<void> {
  let settings: Settings | null = null;
  let holidays: HolidaysFile = { version: 1, note: "", days: {} };
  let occurrences: Occurrence[] = [];
  let viewDate = new Date(new Date().getFullYear(), new Date().getMonth(), 1);
  let selectedDate = localDateStr(new Date());

  root.innerHTML = `
    <div class="widget-shell">
      <div class="widget-card">
        <header class="widget-head" data-tauri-drag-region>
          <button class="wbtn" data-act="prev" title="上个月">${iconSvg("left", 14)}</button>
          <div class="widget-title" data-tauri-drag-region>
            <span class="w-month"></span>
          </div>
          <button class="wbtn" data-act="next" title="下个月">${iconSvg("right", 14)}</button>
          <button class="wbtn w-today-btn" data-act="today" title="回到今天">今</button>
          <button class="wbtn" data-act="manager" title="打开管理">${iconSvg("calendar", 14)}</button>
          <button class="wbtn" data-act="hide" title="隐藏日历">${iconSvg("close", 13)}</button>
        </header>
        <div class="widget-week">${["一", "二", "三", "四", "五", "六", "日"].map((w) => `<span>${w}</span>`).join("")}</div>
        <div class="widget-grid"></div>
        <footer class="widget-day"></footer>
      </div>
      <div class="w-tip hidden" role="tooltip"></div>
      <div class="resize-handle rh-n" data-resize="North"></div>
      <div class="resize-handle rh-s" data-resize="South"></div>
      <div class="resize-handle rh-w" data-resize="West"></div>
      <div class="resize-handle rh-e" data-resize="East"></div>
      <div class="resize-handle rh-nw" data-resize="NorthWest"></div>
      <div class="resize-handle rh-ne" data-resize="NorthEast"></div>
      <div class="resize-handle rh-sw" data-resize="SouthWest"></div>
      <div class="resize-handle rh-se" data-resize="SouthEast"></div>
      <div class="mock-hidden-mask hidden">
        <div>日历挂件已隐藏（浏览器预览）</div>
        <button class="btn btn-primary btn-sm" data-act="show-preview">重新显示</button>
      </div>
    </div>`;

  const monthEl = $(".w-month", root);
  const gridEl = $(".widget-grid", root);
  const dayEl = $(".widget-day", root);
  const maskEl = $(".mock-hidden-mask", root);
  const tipEl = $(".w-tip", root);

  function cells(): CellInfo[] {
    const year = viewDate.getFullYear();
    const month = viewDate.getMonth();
    const start = gridStartOf(year, month);
    const out: CellInfo[] = [];
    for (let i = 0; i < 42; i++) {
      const d = new Date(start.getFullYear(), start.getMonth(), start.getDate() + i);
      const key = localDateStr(d);
      out.push({
        date: key,
        day: d.getDate(),
        inMonth: d.getMonth() === month && d.getFullYear() === year,
        weekend: weekdayIndexMon(key) >= 5,
      });
    }
    return out;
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

  function occByDate(): Record<string, Occurrence[]> {
    const map: Record<string, Occurrence[]> = {};
    for (const o of occurrences) {
      (map[o.date] = map[o.date] || []).push(o);
    }
    return map;
  }

  function renderDayPanel(): void {
    if (!settings) return;
    const sel = selectedDate;
    const map = occByDate();
    const selOccs = map[sel] || [];
    const selDateObj = new Date(Number(sel.slice(0, 4)), Number(sel.slice(5, 7)) - 1, Number(sel.slice(8, 10)));
    const lunarText = lunarFullLabel(selDateObj.getFullYear(), selDateObj.getMonth() + 1, selDateObj.getDate());
    const items = selOccs.length
      ? selOccs
          .map((o) => {
            const col = colorVars(eventColorKey(o, settings!.categories || []), settings!.theme);
            const time = o.all_day ? "全天" : o.start_time;
            return `<button class="w-occ" data-event="${escapeHtml(o.event_id)}" data-date="${o.date}" title="${escapeHtml(o.title)}">
              <span class="occ-dot" style="background:${col.dot}"></span>
              <span class="occ-time">${escapeHtml(time)}</span>
              <span class="occ-title">${escapeHtml(o.title)}</span>
            </button>`;
          })
          .join("")
      : `<div class="w-empty">这一天没有事件，双击日期新建。</div>`;
    dayEl.innerHTML = `
      <div class="wd-head">
        <div class="wd-date">${monthDayLabel(sel)} ${weekdayName(sel)}<span class="wd-lunar">${escapeHtml(lunarText)}</span></div>
        <button class="w-add" data-act="new-on-date" title="在这一天新建事件">${iconSvg("plus", 12)} 新建</button>
      </div>
      <div class="wd-list">${items}</div>`;
  }

  function render(): void {
    if (!settings) return;
    applyAppTheme(settings.theme);
    const year = viewDate.getFullYear();
    const month = viewDate.getMonth();
    const todayStr = localDateStr(new Date());
    monthEl.textContent = `${year} 年 ${month + 1} 月`;
    const map = occByDate();
    const list = cells();
    hideTip();
    gridEl.innerHTML = list
      .map((c) => {
        const lbl = dayLabel(c.date);
        const occs = map[c.date] || [];
        const colors: string[] = [];
        for (const o of occs) {
          const key = eventColorKey(o, settings!.categories || []);
          if (!colors.includes(key) && colors.length < 3) colors.push(key);
        }
        const dots = colors
          .map((col) => `<span class="w-dot" style="background:${colorVars(col, settings!.theme).dot}"></span>`)
          .join("");
        const cls = [
          "wcell",
          c.inMonth ? "" : "out",
          c.weekend ? "weekend" : "",
          c.date === todayStr ? "today" : "",
          c.date === selectedDate ? "selected" : "",
        ]
          .filter(Boolean)
          .join(" ");
        return `<button class="${cls}" data-date="${c.date}">
          <span class="w-num">${c.day}</span>
          <span class="w-lunar ${lbl.kind}">${escapeHtml(lbl.text)}</span>
          <span class="w-dots">${dots}</span>
        </button>`;
      })
      .join("");
    renderDayPanel();
  }

  function showTip(cell: HTMLElement): void {
    if (!settings) return;
    const date = cell.dataset.date || "";
    const occs = occByDate()[date] || [];
    const d = new Date(Number(date.slice(0, 4)), Number(date.slice(5, 7)) - 1, Number(date.slice(8, 10)));
    const lunar = lunarFullLabel(d.getFullYear(), d.getMonth() + 1, d.getDate());
    const head = `${d.getMonth() + 1}月${d.getDate()}日 ${weekdayName(date)}<span class="w-tip-lunar">${escapeHtml(lunar)}</span>`;
    const rows = occs.length
      ? occs.slice(0, 3).map((o) => {
          const col = colorVars(eventColorKey(o, settings!.categories || []), settings!.theme);
          return `<div class="w-tip-row"><i style="background:${col.dot}"></i><span class="w-tip-time">${o.all_day ? "全天" : escapeHtml(o.start_time)}</span><span class="w-tip-title">${escapeHtml(o.title)}</span></div>`;
        })
        .join("")
      : `<div class="w-tip-empty">这一天没有安排</div>`;
    const more = occs.length > 3 ? `<div class="w-tip-more">还有 ${occs.length - 3} 个</div>` : "";
    tipEl.innerHTML = `<div class="w-tip-head">${head}</div>${rows}${more}`;
    tipEl.classList.remove("hidden");
    const r = cell.getBoundingClientRect();
    const tw = tipEl.offsetWidth;
    const th = tipEl.offsetHeight;
    let left = r.left + r.width / 2 - tw / 2;
    left = Math.max(6, Math.min(window.innerWidth - tw - 6, left));
    let top = r.bottom + 6;
    if (top + th > window.innerHeight - 6) top = Math.max(6, r.top - th - 6);
    tipEl.style.left = `${Math.round(left)}px`;
    tipEl.style.top = `${Math.round(top)}px`;
  }

  function hideTip(): void {
    tipEl.classList.add("hidden");
  }

  gridEl.addEventListener("mouseover", (e) => {
    const cell = (e.target as HTMLElement).closest(".wcell") as HTMLElement | null;
    if (cell) showTip(cell);
  });
  gridEl.addEventListener("mouseout", (e) => {
    const cell = (e.target as HTMLElement).closest(".wcell") as HTMLElement | null;
    if (cell) hideTip();
  });
  gridEl.addEventListener("focusin", (e) => {
    const cell = (e.target as HTMLElement).closest(".wcell") as HTMLElement | null;
    if (cell) showTip(cell);
  });
  gridEl.addEventListener("focusout", hideTip);

  function selectDate(date: string): void {
    selectedDate = date;
    gridEl.querySelectorAll(".wcell").forEach((el) => {
      el.classList.toggle("selected", (el as HTMLElement).dataset.date === date);
    });
    renderDayPanel();
  }

  async function loadOccurrences(): Promise<void> {
    const list = cells();
    const from = list[0].date;
    const to = list[list.length - 1].date;
    try {
      occurrences = await api.listOccurrences(from, to);
    } catch {
      occurrences = [];
    }
  }

  async function reload(): Promise<void> {
    await loadOccurrences();
    render();
  }

  root.addEventListener("click", (e) => {
    const t = e.target as HTMLElement;
    const actEl = t.closest("[data-act]") as HTMLElement | null;
    const act = actEl?.dataset.act;
    if (act === "prev") {
      viewDate = new Date(viewDate.getFullYear(), viewDate.getMonth() - 1, 1);
      selectedDate = localDateStr(new Date(viewDate.getFullYear(), viewDate.getMonth(), 1));
      void reload();
      return;
    }
    if (act === "next") {
      viewDate = new Date(viewDate.getFullYear(), viewDate.getMonth() + 1, 1);
      selectedDate = localDateStr(new Date(viewDate.getFullYear(), viewDate.getMonth(), 1));
      void reload();
      return;
    }
    if (act === "today") {
      const now = new Date();
      viewDate = new Date(now.getFullYear(), now.getMonth(), 1);
      selectedDate = localDateStr(now);
      void reload();
      return;
    }
    if (act === "manager") {
      void api.openManager({ type: "open-tab", tab: "calendar", date: selectedDate });
      return;
    }
    if (act === "hide") {
      void api.hideCalendar();
      return;
    }
    if (act === "show-preview") {
      void api.showCalendar();
      return;
    }
    if (act === "new-on-date") {
      void api.openManager({ type: "new-event", date: selectedDate });
      return;
    }
    const occBtn = t.closest("[data-event]") as HTMLElement | null;
    if (occBtn?.dataset.event) {
      void api.openManager({ type: "edit-event", id: occBtn.dataset.event, date: occBtn.dataset.date || selectedDate });
      return;
    }
    const cell = t.closest(".wcell[data-date]") as HTMLElement | null;
    if (cell?.dataset.date) {
      selectDate(cell.dataset.date);
    }
  });

  root.addEventListener("pointerdown", (e) => {
    const h = (e.target as HTMLElement).closest("[data-resize]") as HTMLElement | null;
    if (!h?.dataset.resize) return;
    e.preventDefault();
    void startResize(h.dataset.resize as ResizeDir);
  });

  root.addEventListener("dblclick", (e) => {
    const t = e.target as HTMLElement;
    if (t.closest("[data-event]") || t.closest("[data-act]")) return;
    const cell = t.closest(".wcell[data-date]") as HTMLElement | null;
    if (cell?.dataset.date) {
      selectDate(cell.dataset.date);
      void api.openManager({ type: "new-event", date: selectedDate });
    }
  });

  const saveState = debounce(async () => {
    const rect = await currentRect();
    if (!rect) return;
    await api.setCalendarWindowState(toWindowState(rect)).catch(() => {});
  }, 350);
  await onMoved(() => void saveState());
  await onResized(() => void saveState());

  await onEvent("events-changed", () => void reload());
  await onEvent("reminders-fired", () => {
    if (settings) playIfAllowed(settings.remind_sound || "beep", settings.dnd_start || "", settings.dnd_end || "");
    void reload();
  });
  await onEvent("settings-changed", (s: Settings) => {
    settings = s;
    render();
  });
  await onEvent("calendar-visibility", (visible: boolean) => {
    if (!isTauri) maskEl.classList.toggle("hidden", Boolean(visible));
  });
  await onEvent("holidays-changed", (h: HolidaysFile) => {
    holidays = h;
    render();
  });

  const boot = await api.bootstrap();
  settings = boot.settings;
  holidays = boot.holidays;
  await loadOccurrences();
  render();
  await windowReady(label);
}
