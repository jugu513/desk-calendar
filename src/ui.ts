export const AI_BASE_URL_ERROR =
  "接口地址需使用 https://（本机调试可用 http://localhost 或 http://127.0.0.1）";

/// AI 接口地址安全校验：空或 https://；本机调试允许 http://localhost / http://127.0.0.1（可带端口和路径）。
export function validAiBaseUrl(raw: string): boolean {
  const url = String(raw || "").trim();
  if (!url || url.startsWith("https://")) return true;
  return /^http:\/\/(localhost|127\.0\.0\.1)(?:[:/]|$)/.test(url);
}

export function escapeHtml(s: string): string {
  return String(s ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

export function $(sel: string, root: ParentNode = document): HTMLElement {
  const el = root.querySelector(sel);
  if (!el) throw new Error(`missing element: ${sel}`);
  return el as HTMLElement;
}

export function $all(sel: string, root: ParentNode = document): HTMLElement[] {
  return Array.from(root.querySelectorAll(sel)) as HTMLElement[];
}

export function debounce<A extends unknown[]>(fn: (...args: A) => void, ms: number): (...args: A) => void {
  let timer: number | undefined;
  return (...args: A) => {
    if (timer) window.clearTimeout(timer);
    timer = window.setTimeout(() => fn(...args), ms);
  };
}

let toastTimer: number | undefined;
export function toast(message: string, ms = 2400): void {
  let node = document.getElementById("app-toast");
  if (!node) {
    node = document.createElement("div");
    node.id = "app-toast";
    document.body.appendChild(node);
  }
  node.textContent = message;
  node.classList.add("show");
  if (toastTimer) window.clearTimeout(toastTimer);
  toastTimer = window.setTimeout(() => node?.classList.remove("show"), ms);
}

/** 带一个操作按钮的提示条（如「已移到 03-05 · 撤销」） */
export function toastAction(message: string, actionLabel: string, onAction: () => void, ms = 6000): void {
  let node = document.getElementById("app-toast");
  if (!node) {
    node = document.createElement("div");
    node.id = "app-toast";
    document.body.appendChild(node);
  }
  node.className = "has-action";
  node.innerHTML = "";
  const span = document.createElement("span");
  span.textContent = message;
  const btn = document.createElement("button");
  btn.type = "button";
  btn.className = "toast-act";
  btn.textContent = actionLabel;
  btn.addEventListener("click", () => {
    node?.classList.remove("show");
    onAction();
  });
  node.append(span, btn);
  if (toastTimer) window.clearTimeout(toastTimer);
  void node.offsetWidth;
  node.classList.add("show");
  toastTimer = window.setTimeout(() => {
    node?.classList.remove("show");
    while (node?.firstChild) node.removeChild(node.firstChild);
    node?.classList.remove("has-action");
  }, ms);
}

export interface ModalOptions {
  initialFocus?: HTMLElement | null;
  onClose?: () => void;
  /// 用户按 Esc 时先询问；返回 false 则不关闭（程序式调用 close() 不受影响）
  confirmClose?: () => Promise<boolean> | boolean;
}

const MODAL_FOCUSABLE =
  'a[href], area[href], button:not([disabled]), input:not([disabled]):not([type="hidden"]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"]), [contenteditable="true"]';

interface ModalEntry {
  wrap: HTMLElement;
  close: () => void;
}

const modalStack: ModalEntry[] = [];
let modalHeadingSeq = 0;

function isFocusableVisible(el: HTMLElement | null): el is HTMLElement {
  if (!el || !el.isConnected) return false;
  if (el.hasAttribute("disabled")) return false;
  if (el.tabIndex < 0) return false;
  if (el.getAttribute("aria-hidden") === "true") return false;
  return el.getClientRects().length > 0;
}

function visibleFocusables(wrap: HTMLElement): HTMLElement[] {
  return Array.from(wrap.querySelectorAll<HTMLElement>(MODAL_FOCUSABLE)).filter(isFocusableVisible);
}

/// 给缺少 aria-label / aria-labelledby 的对话框补上指向标题的 aria-labelledby。
function ensureDialogLabels(wrap: HTMLElement): void {
  const dialogs = new Set<HTMLElement>();
  if (wrap.matches('.modal-box[role="dialog"], [role="dialog"]')) dialogs.add(wrap);
  wrap.querySelectorAll<HTMLElement>('.modal-box[role="dialog"], [role="dialog"]').forEach((el) => dialogs.add(el));
  for (const dialog of dialogs) {
    if (dialog.hasAttribute("aria-label") || dialog.hasAttribute("aria-labelledby")) continue;
    const heading = dialog.querySelector<HTMLElement>("h2, h3");
    if (!heading) continue;
    if (!heading.id || (document.getElementById(heading.id) && document.getElementById(heading.id) !== heading)) {
      let id = "";
      do {
        id = `modal-title-${++modalHeadingSeq}`;
      } while (document.getElementById(id));
      heading.id = id;
    }
    dialog.setAttribute("aria-labelledby", heading.id);
  }
}

/// 通用模态弹窗辅助：Esc 关闭（仅最上层）、Tab / Shift+Tab 焦点陷阱、打开时优先聚焦
/// [data-autofocus] / 首个可聚焦元素、自动补 aria-labelledby、关闭时移除监听并还原焦点。
/// 返回关闭函数；调用方应统一通过它关闭弹窗。
export function setupModal(wrap: HTMLElement, opts: ModalOptions = {}): () => void {
  const prev = document.activeElement as HTMLElement | null;
  let closed = false;
  const entry: ModalEntry = { wrap, close: () => {} };
  const close = () => {
    if (closed) return;
    closed = true;
    const idx = modalStack.indexOf(entry);
    if (idx >= 0) modalStack.splice(idx, 1);
    document.removeEventListener("keydown", onKey, true);
    if (wrap.isConnected) wrap.remove();
    if (opts.onClose) opts.onClose();
    if (prev && prev.isConnected && typeof prev.focus === "function") prev.focus();
  };
  entry.close = close;
  const requestClose = async () => {
    if (opts.confirmClose && !(await opts.confirmClose())) return;
    close();
  };
  modalStack.push(entry);
  const onKey = (e: KeyboardEvent) => {
    if (modalStack[modalStack.length - 1] !== entry) return;
    if (e.key === "Escape") {
      e.preventDefault();
      e.stopPropagation();
      void requestClose();
      return;
    }
    if (e.key !== "Tab") return;
    const focusables = visibleFocusables(wrap);
    if (!focusables.length) {
      e.preventDefault();
      const box = wrap.querySelector<HTMLElement>(".modal-box");
      if (box) {
        if (box.tabIndex < 0) box.tabIndex = -1;
        box.focus();
      }
      return;
    }
    const active = document.activeElement as HTMLElement | null;
    const idx = active ? focusables.indexOf(active) : -1;
    const first = focusables[0];
    const last = focusables[focusables.length - 1];
    if (idx === -1) {
      e.preventDefault();
      (e.shiftKey ? last : first).focus();
      return;
    }
    if (e.shiftKey && active === first) {
      e.preventDefault();
      last.focus();
    } else if (!e.shiftKey && active === last) {
      e.preventDefault();
      first.focus();
    }
  };
  document.addEventListener("keydown", onKey, true);
  ensureDialogLabels(wrap);
  let target: HTMLElement | null = opts.initialFocus && isFocusableVisible(opts.initialFocus) ? opts.initialFocus : null;
  if (!target) {
    const auto = wrap.querySelector<HTMLElement>("[data-autofocus]");
    if (isFocusableVisible(auto)) target = auto;
  }
  if (!target) {
    const focusables = visibleFocusables(wrap);
    target = focusables[0] || null;
  }
  if (!target) {
    target = wrap.querySelector<HTMLElement>(".modal-box");
    if (target) target.tabIndex = -1;
  }
  if (target) target.focus();
  return close;
}

export function modalConfirm(opts: { title: string; message: string; confirmText?: string; cancelText?: string; danger?: boolean }): Promise<boolean> {
  return new Promise((resolve) => {
    const wrap = document.createElement("div");
    wrap.className = "modal-mask";
    wrap.innerHTML = `
      <div class="modal-box" role="dialog" aria-modal="true">
        <h3>${escapeHtml(opts.title)}</h3>
        <p>${escapeHtml(opts.message)}</p>
        <div class="modal-actions">
          <button class="btn" data-v="0">${escapeHtml(opts.cancelText || "取消")}</button>
          <button class="btn ${opts.danger ? "btn-danger" : "btn-primary"}" data-v="1">${escapeHtml(opts.confirmText || "确定")}</button>
        </div>
      </div>`;
    document.body.appendChild(wrap);
    let settled = false;
    const confirmBtn = wrap.querySelector('[data-v="1"]') as HTMLElement | null;
    const close = setupModal(wrap, {
      initialFocus: confirmBtn,
      onClose: () => {
        if (!settled) resolve(false);
      },
    });
    const done = (v: boolean) => {
      if (settled) return;
      settled = true;
      close();
      resolve(v);
    };
    wrap.addEventListener("click", (e) => {
      const t = e.target as HTMLElement;
      if (t === wrap) done(false);
      const v = t.closest("[data-v]")?.getAttribute("data-v");
      if (v === "0") done(false);
      if (v === "1") done(true);
    });
  });
}

export function modalPrompt(opts: { title: string; value?: string; placeholder?: string; confirmText?: string }): Promise<string | null> {
  return new Promise((resolve) => {
    const wrap = document.createElement("div");
    wrap.className = "modal-mask";
    wrap.innerHTML = `
      <div class="modal-box" role="dialog" aria-modal="true">
        <h3>${escapeHtml(opts.title)}</h3>
        <input class="modal-input" type="text" value="${escapeHtml(opts.value || "")}" placeholder="${escapeHtml(opts.placeholder || "")}" />
        <div class="modal-actions">
          <button class="btn" data-v="0">取消</button>
          <button class="btn btn-primary" data-v="1">${escapeHtml(opts.confirmText || "确定")}</button>
        </div>
      </div>`;
    document.body.appendChild(wrap);
    const input = wrap.querySelector("input") as HTMLInputElement;
    let resolved = false;
    const done = (v: string | null) => {
      if (resolved) return;
      resolved = true;
      close();
      resolve(v);
    };
    const close = setupModal(wrap, { initialFocus: input });
    wrap.addEventListener("click", (e) => {
      const t = e.target as HTMLElement;
      if (t === wrap) done(null);
      const v = t.closest("[data-v]")?.getAttribute("data-v");
      if (v === "0") done(null);
      if (v === "1") done(input.value);
    });
    input.addEventListener("keydown", (e) => {
      if (e.key === "Enter") {
        e.preventDefault();
        done(input.value);
      }
    });
    input.select();
  });
}

export function formatBytes(n: number): string {
  if (n < 1024) return `${n} B`;
  if (n < 1024 * 1024) return `${(n / 1024).toFixed(1)} KB`;
  if (n < 1024 * 1024 * 1024) return `${(n / 1024 / 1024).toFixed(1)} MB`;
  return `${(n / 1024 / 1024 / 1024).toFixed(2)} GB`;
}

export function formatDateTime(iso: string | null | undefined): string {
  if (!iso) return "";
  const d = new Date(iso);
  if (isNaN(d.getTime())) return iso;
  const p = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())} ${p(d.getHours())}:${p(d.getMinutes())}`;
}

export const REMIND_LABELS: Record<string, string> = {
  none: "不提醒",
  at: "事件开始时",
  "5": "提前 5 分钟",
  "15": "提前 15 分钟",
  "30": "提前 30 分钟",
  "60": "提前 1 小时",
  "1440": "提前 1 天",
};

export const REMIND_PRESETS: number[] = [0, 5, 15, 30, 60, 1440];

export function remindOffsetFromLegacy(remind: string): number | null {
  switch (remind) {
    case "at":
      return 0;
    case "5":
      return 5;
    case "15":
      return 15;
    case "30":
      return 30;
    case "60":
      return 60;
    case "1440":
      return 1440;
    default:
      return null;
  }
}

export function eventReminders(ev: { remind: string; reminders?: number[] }): number[] {
  const list = (ev.reminders || [])
    .filter((m) => Number.isFinite(m) && m >= 0)
    .map((m) => Math.round(m))
    .filter((m) => m <= 7 * 1440);
  if (!list.length) {
    const off = remindOffsetFromLegacy(ev.remind);
    if (off != null) list.push(off);
  }
  return Array.from(new Set(list)).sort((a, b) => a - b);
}

export function reminderLabel(minutes: number): string {
  const m = Math.round(minutes);
  if (m <= 0) return "事件开始时";
  if (m === 1440) return "提前 1 天";
  if (m % 1440 === 0) return `提前 ${m / 1440} 天`;
  if (m % 60 === 0) return `提前 ${m / 60} 小时`;
  return `提前 ${m} 分钟`;
}

export function remindersLabel(ev: { remind: string; reminders?: number[] }): string {
  const list = eventReminders(ev);
  return list.length ? list.map(reminderLabel).join("、") : "";
}

export function nearestRemindPreset(minutes: number): number {
  let best = REMIND_PRESETS[0];
  let diff = Number.POSITIVE_INFINITY;
  for (const p of REMIND_PRESETS) {
    const d = Math.abs(p - minutes);
    if (d < diff) {
      diff = d;
      best = p;
    }
  }
  return best;
}

export function legacyRemindFromOffsets(offsets: number[]): string {
  if (!offsets.length) return "none";
  const max = Math.max(...offsets);
  const preset = nearestRemindPreset(max);
  return preset === 0 ? "at" : String(preset);
}

export const REPEAT_LABELS: Record<string, string> = {
  none: "不重复",
  daily: "每天",
  weekly: "每周",
  monthly: "每月",
  yearly: "每年",
};

export function repeatLabel(ev: { repeat: string; repeat_interval: number; repeat_until?: string | null }): string {
  if (!ev.repeat || ev.repeat === "none") return "";
  const unit = ev.repeat === "daily" ? "天" : ev.repeat === "weekly" ? "周" : ev.repeat === "monthly" ? "个月" : "年";
  const n = Math.max(1, ev.repeat_interval || 1);
  let text = n > 1 ? `每 ${n} ${unit}` : REPEAT_LABELS[ev.repeat] || "";
  if (ev.repeat_until) text += `，至 ${ev.repeat_until}`;
  return text;
}

export function iconSvg(name: string, size = 16): string {
  const paths: Record<string, string> = {
    calendar: '<rect x="2" y="3" width="12" height="11" rx="1.6"/><path d="M2 6.5h12M5.5 1.8v2.4M10.5 1.8v2.4"/>',
    list: '<path d="M5 4h9M5 8h9M5 12h9"/><circle cx="2.4" cy="4" r=".8"/><circle cx="2.4" cy="8" r=".8"/><circle cx="2.4" cy="12" r=".8"/>',
    plus: '<path d="M8 3v10M3 8h10"/>',
    search: '<circle cx="7" cy="7" r="4.5"/><path d="M10.5 10.5L14 14"/>',
    gear: '<circle cx="8" cy="8" r="2.2"/><path d="M8 1.5v2M8 12.5v2M1.5 8h2M12.5 8h2M3.4 3.4l1.4 1.4M11.2 11.2l1.4 1.4M12.6 3.4l-1.4 1.4M4.8 11.2l-1.4 1.4"/>',
    trash: '<path d="M2.5 4.5h11M6 4.5V2.8h4v1.7M4 4.5l.7 9h6.6l.7-9"/>',
    edit: '<path d="M11.5 2.5l2 2L5 13H3v-2l8.5-8.5Z"/>',
    close: '<path d="M3.5 3.5l9 9M12.5 3.5l-9 9"/>',
    left: '<path d="M10 3L5 8l5 5"/>',
    right: '<path d="M6 3l5 5-5 5"/>',
    print: '<path d="M4.5 6V2.5h7V6M4.5 11.5h-2V6.5h11v5h-2"/><rect x="5" y="10" width="6" height="3.5"/>',
    download: '<path d="M8 2.5v7M5 6.8L8 9.8l3-3M3 12.5h10"/>',
    bell: '<path d="M4 11.5V7a4 4 0 018 0v4.5l1.2 1.5H2.8L4 11.5Z"/><path d="M6.6 13.5a1.6 1.6 0 002.8 0"/>',
    repeat: '<path d="M3 6.5A3 3 0 016 3.5h7M11 1.5l2 2-2 2M13 9.5a3 3 0 01-3 3H3M5 14.5l-2-2 2-2"/>',
    folder: '<path d="M1.8 4.2h4.4l1.2 1.5h6.8v7.5H1.8V4.2Z"/>',
    clock: '<circle cx="8" cy="8" r="6"/><path d="M8 4.5V8l2.5 1.5"/>',
    external: '<path d="M9 2.5h4.5V7M13.5 2.5L7 9M11 9.5v3.5H3V5h3.5"/>',
    ai: '<path d="M8 1.8l1.7 4.1 4.5.4-3.4 2.9 1 4.4L8 11.3l-3.8 2.3 1-4.4L1.8 6.3l4.5-.4L8 1.8Z"/>',
  };
  return `<svg class="ic" width="${size}" height="${size}" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.3" stroke-linecap="round" stroke-linejoin="round">${paths[name] || ""}</svg>`;
}

export function weekdayName(dateStr: string): string {
  const [y, m, d] = dateStr.split("-").map(Number);
  const idx = (new Date(y, m - 1, d).getDay() + 6) % 7;
  return ["周一", "周二", "周三", "周四", "周五", "周六", "周日"][idx];
}

export function monthDayLabel(dateStr: string): string {
  const [, m, d] = dateStr.split("-").map(Number);
  return `${m} 月 ${d} 日`;
}

export function shortMonthDay(dateStr: string): string {
  const [, m, d] = dateStr.split("-").map(Number);
  return `${m}/${d}`;
}
