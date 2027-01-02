import { api, onEvent } from "./api";
import { APP_NAME, APP_VERSION, CHANGELOG, GITHUB_REPO, OTHER_WORKS, RELEASES_API, RELEASES_PAGE } from "./config";
import { applyAppTheme, colorVars, EVENT_COLORS } from "./theme";
import type { Category, DataUsage, HolidaysFile, Settings } from "./types";
import { $, AI_BASE_URL_ERROR, escapeHtml, formatBytes, iconSvg, modalConfirm, toast, validAiBaseUrl } from "./ui";
import { windowReady } from "./win";

type Tab = "general" | "appearance" | "categories" | "ai" | "data" | "about";

const TABS: Tab[] = ["general", "appearance", "categories", "ai", "data", "about"];

function isTab(v: string | null | undefined): v is Tab {
  return !!v && (TABS as string[]).includes(v);
}

function cloneCategories(list: Category[] | undefined): Category[] {
  return (list || []).map((c) => ({ name: c.name, color: c.color }));
}

function compareVersion(a: string, b: string): number {
  const pa = a.split(".").map((n) => parseInt(n, 10) || 0);
  const pb = b.split(".").map((n) => parseInt(n, 10) || 0);
  for (let i = 0; i < Math.max(pa.length, pb.length); i++) {
    const x = pa[i] || 0;
    const y = pb[i] || 0;
    if (x !== y) return x - y;
  }
  return 0;
}

function extractVersion(release: any): string | null {
  const candidates: string[] = [release?.tag_name, release?.name];
  if (Array.isArray(release?.assets)) {
    for (const a of release.assets) candidates.push(a?.name || "");
  }
  if (typeof release?.body === "string") candidates.push(release.body);
  for (const c of candidates) {
    const m = /(\d+\.\d+\.\d+)/.exec(c || "");
    if (m) return m[1];
  }
  return null;
}

export async function mountSettings(root: HTMLElement, label: string): Promise<void> {
  let settings: Settings | null = null;
  let tab: Tab = "general";
  let usage: DataUsage | null = null;
  let hotkeyErrors: string[] = [];
  let catDraft: Category[] = [];
  let aiModeDraft: "fast" | "standard" | "precise" = "standard";
  let holidaysFile: HolidaysFile = { version: 1, note: "", days: {} };

  function readHolidayRows(): HolidaysFile {
    const days: HolidaysFile["days"] = {};
    body.querySelectorAll<HTMLElement>(".hol-row").forEach((row) => {
      const date = row.dataset.holDate || "";
      if (!date) return;
      days[date] = {
        name: ((row.querySelector(".hol-name") as HTMLInputElement)?.value || "").trim(),
        off: (row.querySelector(".hol-off") as HTMLSelectElement)?.value !== "0",
      };
    });
    return { version: 1, note: holidaysFile.note || "", days };
  }

  async function persistHolidays(next: HolidaysFile): Promise<void> {
    try {
      holidaysFile = await api.saveHolidays(next);
      toast("节假日已保存");
      render();
    } catch (e) {
      toast(String(e));
    }
  }

  function exportHolidaysFile(): void {
    const blob = new Blob([JSON.stringify(holidaysFile, null, 2)], { type: "application/json;charset=utf-8" });
    const a = document.createElement("a");
    a.href = URL.createObjectURL(blob);
    a.download = "holidays.json";
    document.body.appendChild(a);
    a.click();
    a.remove();
    window.setTimeout(() => URL.revokeObjectURL(a.href), 1000);
    toast("已导出节假日");
  }

  async function importHolidaysFile(input: HTMLInputElement): Promise<void> {
    const file = input.files && input.files[0];
    input.value = "";
    if (!file) return;
    try {
      const text = await file.text();
      const parsed = await api.parseHolidaysText(text);
      const count = Object.keys(parsed.days || {}).length;
      const merged: HolidaysFile = {
        version: 1,
        note: parsed.note || holidaysFile.note,
        days: { ...holidaysFile.days, ...parsed.days },
      };
      const saved = await api.saveHolidays(merged);
      holidaysFile = saved;
      toast(`已导入 ${count} 条节假日`);
      render();
    } catch (err) {
      toast(String(err));
    }
  }

  function holidaysCardHtml(): string {
    const entries = Object.entries(holidaysFile.days || {}).sort((a, b) => a[0].localeCompare(b[0]));
    const years = Array.from(new Set(entries.map(([d]) => d.slice(0, 4)))).sort();
    const thisYear = String(new Date().getFullYear());
    const missing = !years.includes(thisYear);
    const rows = entries.length
      ? entries
          .map(
            ([date, day]) => `<div class="hol-row" data-hol-date="${escapeHtml(date)}">
            <span class="hol-date">${escapeHtml(date)}</span>
            <input class="hol-name" maxlength="20" placeholder="名称" value="${escapeHtml(day.name || "")}" aria-label="${escapeHtml(date)} 名称" />
            <select class="hol-off" aria-label="${escapeHtml(date)} 休或班">
              <option value="1" ${day.off ? "selected" : ""}>休</option>
              <option value="0" ${!day.off ? "selected" : ""}>班</option>
            </select>
            <button class="btn btn-sm btn-ghost" data-hol-del="${escapeHtml(date)}">删除</button>
          </div>`,
          )
          .join("")
      : `<div class="card-text">还没有节假日数据。</div>`;
    return `<section class="card" id="holidays-card">
        <h2>节假日与调休</h2>
        <p class="card-text">已加载：${years.length ? escapeHtml(years.join("、")) : "无"}${missing ? `；未加载 ${thisYear} 年节假日` : ""}。改动立即生效。</p>
        <div class="hol-list" id="hol-list">${rows}</div>
        <div class="hol-actions">
          <button class="btn btn-sm" data-act="export-holidays">导出</button>
          <button class="btn btn-sm" data-act="import-holidays">导入</button>
          <input type="file" id="hol-import-file" accept=".json,application/json" hidden />
        </div>
        <div class="hol-add">
          <input type="date" id="hol-new-date" aria-label="新增日期" />
          <input id="hol-new-name" maxlength="20" placeholder="名称（可空）" aria-label="新增名称" />
          <select id="hol-new-off" aria-label="新增休或班"><option value="1">休</option><option value="0">班</option></select>
          <button class="btn btn-sm" id="hol-add-btn">添加</button>
        </div>
      </section>`;
  }

  root.innerHTML = `
    <div class="settings-shell">
      <header class="settings-head">
        <div class="brand"><span class="brand-mark">${iconSvg("calendar", 18)}</span><span>${APP_NAME}</span><span class="ver">v${APP_VERSION}</span></div>
        <nav class="tabs">
          <button class="tab" data-tab="general">通用</button>
          <button class="tab" data-tab="appearance">外观</button>
          <button class="tab" data-tab="categories">分类</button>
          <button class="tab" data-tab="ai">智能增强</button>
          <button class="tab" data-tab="data">数据</button>
          <button class="tab" data-tab="about">关于</button>
        </nav>
      </header>
      <div class="settings-body" id="settings-body"></div>
    </div>`;
  const body = $("#settings-body", root);

  let saveQueue: Promise<unknown> = Promise.resolve();
  /// 设置保存串行化：按顺序执行，每次基于最新 settings 合并，失败不影响后续保存。
  function saveSettingsPatch(patch: Partial<Settings>): Promise<Settings> {
    const run = saveQueue.then(async () => {
      if (!settings) throw new Error("设置尚未加载");
      const saved = await api.saveSettings({ ...settings, ...patch });
      settings = saved;
      return saved;
    });
    saveQueue = run.then(
      () => undefined,
      () => undefined,
    );
    return run;
  }

  function render(): void {
    if (!settings) return;
    applyAppTheme(settings.theme);
    root.querySelectorAll(".tab").forEach((el) => el.classList.toggle("active", (el as HTMLElement).dataset.tab === tab));
    if (tab === "general") renderGeneral();
    else if (tab === "appearance") renderAppearance();
    else if (tab === "categories") renderCategories();
    else if (tab === "ai") renderAi();
    else if (tab === "data") renderData();
    else renderAbout();
  }

  function renderCategories(): void {
    const s = settings!;
    body.innerHTML = `
      <section class="card">
        <h2>事件分类</h2>
        <p class="card-text">最多 12 个分类。删除或改名后，原事件变为未分类。</p>
        <div class="cat-list">
          ${
            catDraft.length
              ? catDraft
                  .map(
                    (c, i) => `<div class="cat-row" data-idx="${i}">
                      <i class="cat-dot" style="background:${colorVars(c.color, s.theme).dot}"></i>
                      <input type="text" class="cat-name" data-idx="${i}" maxlength="20" placeholder="分类名称" value="${escapeHtml(c.name)}" />
                      <select class="cat-color" data-idx="${i}">
                        ${EVENT_COLORS.map((ec) => `<option value="${ec.key}" ${ec.key === c.color ? "selected" : ""}>${ec.name}</option>`).join("")}
                      </select>
                      <button class="btn btn-sm btn-ghost" data-act="del-cat" data-idx="${i}">删除</button>
                    </div>`,
                  )
                  .join("")
              : `<div class="muted-line">还没有分类</div>`
          }
        </div>
        <div class="btn-row">
          <button class="btn" data-act="add-cat" ${catDraft.length >= 12 ? "disabled" : ""}>添加分类</button>
          <button class="btn" data-act="save-cats">保存分类</button>
        </div>
      </section>`;
  }

  function renderAi(): void {
    const ai = settings!.ai || { enabled: true, base_url: "", model: "", api_key: "", mode: "standard" };
    const mode = ai.mode === "fast" || ai.mode === "precise" ? ai.mode : "standard";
    aiModeDraft = mode;
    const modes: [string, string, string][] = [
      ["fast", "快速", "一轮完成"],
      ["standard", "标准", "生成后复核一轮（默认）"],
      ["precise", "精准", "多轮复核直到通过"],
    ];
    body.innerHTML = `
      <section class="card">
        <h2>智能增强</h2>
        <p class="card-text">留空使用内置模型（讯飞星火 lite），或填写自己的 OpenAI 兼容接口。</p>
        <div class="row">
          <div class="row-main"><div class="row-title">启用</div><div class="row-desc">关闭后入口不可用</div></div>
          <label class="switch"><input type="checkbox" id="ai-enabled" ${ai.enabled ? "checked" : ""} /><span></span></label>
        </div>
        <div class="ai-mode-block">
          <div class="row-title">模式</div>
          <div class="mode-grid" id="ai-modes">
            ${modes
              .map(
                ([key, name, desc]) => `<button type="button" class="mode-opt ${mode === key ? "on" : ""}" data-mode="${key}">
                  <strong>${name}</strong><span>${desc}</span>
                </button>`,
              )
              .join("")}
          </div>
        </div>
        <div class="ai-form">
          <label>接口地址<input type="text" id="ai-base" placeholder="留空使用内置地址" value="${escapeHtml(ai.base_url)}" /></label>
          <label>模型<input type="text" id="ai-model" placeholder="留空使用内置模型" value="${escapeHtml(ai.model)}" /></label>
          <label>密钥<input type="password" id="ai-key" placeholder="留空使用内置密钥" value="${escapeHtml(ai.api_key)}" /></label>
        </div>
        <p class="card-text">只发送文字。密钥存于本机 settings.json，备份与导出不含密钥。</p>
        <div class="btn-row"><button class="btn" data-act="save-ai">保存设置</button></div>
      </section>`;
  }

  function renderGeneral(): void {
    const s = settings!;
    body.innerHTML = `
      <section class="card">
        <h2>启动与快捷键</h2>
        <div class="row">
          <div class="row-main"><div class="row-title">开机自启</div><div class="row-desc">在启动文件夹创建快捷方式，不写注册表。</div></div>
          <label class="switch"><input type="checkbox" class="sw-autostart" ${s.autostart ? "checked" : ""} /><span></span></label>
        </div>
        <div class="row">
          <div class="row-main">
            <div class="row-title">显示 / 隐藏日历挂件</div>
            <div class="row-desc">例如 Ctrl+Alt+C</div>
            ${hotkeyErrors.length ? `<div class="err-line">${hotkeyErrors.map(escapeHtml).join("<br>")}</div>` : ""}
          </div>
          <div class="row-side">
            <input type="text" class="in-hotkey" value="${escapeHtml(s.hotkey_toggle_calendar)}" placeholder="Ctrl+Alt+C" />
            <button class="btn" data-act="save-hotkey">保存热键</button>
          </div>
        </div>
      </section>
      <section class="card">
        <h2>日历挂件</h2>
        <p class="card-text">拖动移动，拖边缘缩放，位置和大小自动记住。双击日期新建事件。</p>
        <div class="btn-row">
          <button class="btn" data-act="show-widget">${iconSvg("calendar", 14)} 显示日历挂件</button>
          <button class="btn" data-act="hide-widget">隐藏日历挂件</button>
        </div>
      </section>
      <section class="card" id="remind-card">
        <h2>提醒</h2>
        <div class="row">
          <div class="row-main"><div class="row-title">提示音</div><div class="row-desc">事件到点时在挂件与管理窗口播放</div></div>
          <select id="set-remind-sound" aria-label="提醒提示音">
            <option value="beep" ${s.remind_sound === "beep" ? "selected" : ""}>两声短音</option>
            <option value="ding" ${s.remind_sound === "ding" ? "selected" : ""}>轻叮</option>
            <option value="chime" ${s.remind_sound === "chime" ? "selected" : ""}>三连音</option>
            <option value="none" ${s.remind_sound === "none" ? "selected" : ""}>静音</option>
          </select>
        </div>
        <div class="row">
          <div class="row-main"><div class="row-title">勿扰时段</div><div class="row-desc">这段时间不弹通知、不响提示音；两端都留空即关闭</div></div>
          <div class="row-side dnd-side">
            <input type="time" id="set-dnd-start" value="${escapeHtml(s.dnd_start || "")}" aria-label="勿扰开始" />
            <span>—</span>
            <input type="time" id="set-dnd-end" value="${escapeHtml(s.dnd_end || "")}" aria-label="勿扰结束" />
          </div>
        </div>
      </section>
      ${holidaysCardHtml()}
      <section class="card">
        <h2>托盘</h2>
        <p class="card-text">左键显示挂件，双击打开管理。右键可切换显示、新建事件、打开设置。</p>
      </section>`;
  }

  function renderAppearance(): void {
    const s = settings!;
    const themes: [string, string, string][] = [
      ["light", "浅色", "白色"],
      ["dark", "深色", "暗色"],
      ["system", "跟随系统", "随 Windows"],
    ];
    body.innerHTML = `
      <section class="card">
        <h2>主题</h2>
        <div class="theme-grid">
          ${themes
            .map(
              ([key, name, desc]) => `<button class="theme-opt ${s.theme === key ? "on" : ""}" data-theme="${key}">
                <strong>${name}</strong><span>${desc}</span>
              </button>`,
            )
            .join("")}
        </div>
      </section>
      <section class="card">
        <h2>事件颜色</h2>
                <div class="color-list">
          ${EVENT_COLORS.map(
            (c) => `<span class="color-chip"><i style="background:${colorVars(c.key, s.theme).dot}"></i>${c.name}</span>`,
          ).join("")}
        </div>
      </section>`;
  }

  function renderData(): void {
    const s = settings!;
    body.innerHTML = `
      <section class="card">
        <h2>占用情况</h2>
        <div class="stat-grid" id="stat-grid">
          <div class="stat"><span>事件数</span><strong id="st-events">—</strong></div>
          <div class="stat"><span>数据文件夹</span><strong id="st-data">—</strong></div>
          <div class="stat"><span>备份</span><strong id="st-backups">—</strong></div>
          <div class="stat"><span>WebView 缓存</span><strong id="st-webview">—</strong></div>
          <div class="stat"><span>程序目录</span><strong id="st-program">—</strong></div>
        </div>
      </section>
      <section class="card">
        <h2>文件夹</h2>
        <div class="path-row"><div><div class="row-title">数据文件夹</div><div class="path-text">${escapeHtml(usage?.paths.data_dir || s.data_dir || "默认（%APPDATA%\\桌面日程）")}</div></div><button class="btn btn-sm" data-act="open-data">打开</button></div>
        <div class="path-row"><div><div class="row-title">备份文件夹</div><div class="path-text">${escapeHtml(usage?.paths.backups_dir || "数据文件夹\\backups")}</div></div><button class="btn btn-sm" data-act="open-backups">打开</button></div>
        <div class="path-row"><div><div class="row-title">节假日文件</div><div class="path-text">${escapeHtml(usage?.paths.holidays_file || "数据文件夹\\holidays.json")}</div><div class="row-desc">从 holidays.json 读取，可自行替换</div></div><button class="btn btn-sm" data-act="reload-holidays">重新读取</button></div>
      </section>
      <section class="card">
        <h2>备份与迁移</h2>
        <p class="card-text">每天自动备份，保留最近 10 份。导出 zip 含事件和节假日；导入为追加。</p>
        <div class="btn-row">
          <button class="btn" data-act="backup-now">备份</button>
          <button class="btn" data-act="export-zip">导出全部（zip）</button>
          <button class="btn" data-act="import-zip">导入备份（zip）</button>
          <button class="btn" data-act="export-ics">导出 ICS</button>
          <button class="btn" data-act="import-ics">导入 ICS</button>
        </div>
        <div class="btn-row">
          <button class="btn btn-ghost" data-act="clear-backups">清理旧备份</button>
          <button class="btn btn-ghost" data-act="clear-webview">清理 WebView 缓存</button>
        </div>
      </section>
      <section class="card">
        <h2>数据文件夹位置</h2>
        <p class="card-text">默认 %APPDATA%\\桌面日程，可改到其他文件夹。</p>
        <div class="row">
          <div class="row-main"><input type="text" class="in-datadir" value="${escapeHtml(s.data_dir)}" placeholder="留空恢复默认位置" /></div>
          <div class="row-side"><button class="btn" data-act="apply-datadir">应用</button></div>
        </div>
      </section>
      <section class="card danger-zone">
        <h2>卸载</h2>
        <p class="card-text">删除快捷方式和程序文件，之后可选择是否删除数据。</p>
        <div class="btn-row"><button class="btn btn-danger" data-act="uninstall">卸载桌面日程</button></div>
      </section>`;
    void refreshUsage();
  }

  async function refreshUsage(): Promise<void> {
    try {
      usage = await api.dataUsage();
    } catch {
      return;
    }
    const set = (id: string, text: string) => {
      const el = document.getElementById(id);
      if (el) el.textContent = text;
    };
    if (!usage) return;
    set("st-events", `${usage.event_count} 个`);
    set("st-data", formatBytes(usage.data_bytes));
    set("st-backups", `${usage.backup_count} 个 · ${formatBytes(usage.backups_bytes)}`);
    set("st-webview", formatBytes(usage.webview_bytes));
    set("st-program", formatBytes(usage.program_bytes));
    const pathTexts = body.querySelectorAll(".path-text");
    if (pathTexts[0]) pathTexts[0].textContent = usage.paths.data_dir;
    if (pathTexts[1]) pathTexts[1].textContent = usage.paths.backups_dir;
    if (pathTexts[2]) pathTexts[2].textContent = usage.paths.holidays_file;
  }

  function renderAbout(): void {
    body.innerHTML = `
      <section class="card about-head">
        <div class="about-logo">${iconSvg("calendar", 28)}</div>
        <div>
          <h2>${APP_NAME} <span class="ver">v${APP_VERSION}</span></h2>
          <p class="card-text">桌面日历挂件和事件管理。数据保存在本机。</p>
        </div>
      </section>
      <section class="card">
        <h2>检查更新</h2>
        <div class="row">
          <div class="row-main"><div class="row-title">当前版本 v${APP_VERSION}</div><div class="row-desc" id="update-result">从 GitHub 检查最新发布</div></div>
          <div class="row-side">
            <button class="btn" data-act="check-update">检查更新</button>
            <button class="btn" data-act="open-releases">打开发布页</button>
          </div>
        </div>
      </section>
      <section class="card">
        <h2>更新日志</h2>
        ${CHANGELOG.map(
          (c) => `<div class="log-item"><div class="log-head"><strong>v${escapeHtml(c.version)}</strong><span>${escapeHtml(c.date)}</span></div><ul>${c.items.map((i) => `<li>${escapeHtml(i)}</li>`).join("")}</ul></div>`,
        ).join("")}
      </section>
      <section class="card">
        <h2>求打赏</h2>
        <p class="card-text">如果它帮到你，可以请我喝杯奶茶。</p>
        <div class="support-row">
          <figure><img src="/support-wechat.png" alt="微信收款码" /><figcaption>微信</figcaption></figure>
          <figure><img src="/support-alipay.jpg" alt="支付宝收款码" /><figcaption>支付宝</figcaption></figure>
        </div>
      </section>
      <section class="card">
        <h2>其他作品</h2>
        <div class="works-list">
          ${OTHER_WORKS.map(
            (w) => `<button class="work-item" data-url="${escapeHtml(w.url)}"><span>${escapeHtml(w.name)}</span><span class="work-url">${escapeHtml(w.url.replace("https://", ""))}</span></button>`,
          ).join("")}
        </div>
      </section>
      <section class="card">
        <h2>许可</h2>
        <p class="card-text">MIT License。源码在 GitHub：<button class="link-btn" data-url="https://github.com/${GITHUB_REPO}">${GITHUB_REPO}</button></p>
      </section>`;
  }

  root.addEventListener("click", (e) => {
    const t = e.target as HTMLElement;
    const holDel = t.closest("[data-hol-del]") as HTMLElement | null;
    if (holDel?.dataset.holDel) {
      const next = readHolidayRows();
      delete next.days[holDel.dataset.holDel];
      void persistHolidays(next);
      return;
    }
    if (t.closest('[data-act="export-holidays"]')) {
      exportHolidaysFile();
      return;
    }
    if (t.closest('[data-act="import-holidays"]')) {
      (document.getElementById("hol-import-file") as HTMLInputElement | null)?.click();
      return;
    }
    if (t.id === "hol-add-btn") {
      const date = (document.getElementById("hol-new-date") as HTMLInputElement)?.value || "";
      if (!date) {
        toast("请选择日期");
        return;
      }
      const next = readHolidayRows();
      next.days[date] = {
        name: ((document.getElementById("hol-new-name") as HTMLInputElement)?.value || "").trim(),
        off: (document.getElementById("hol-new-off") as HTMLSelectElement)?.value !== "0",
      };
      void persistHolidays(next);
      return;
    }
    const tabBtn = t.closest(".tab") as HTMLElement | null;
    if (tabBtn?.dataset.tab) {
      const next = tabBtn.dataset.tab;
      if (isTab(next)) {
        tab = next;
        if (tab === "categories") catDraft = cloneCategories(settings?.categories);
        render();
        return;
      }
    }
    const themeBtn = t.closest(".theme-opt[data-theme]") as HTMLElement | null;
    if (themeBtn && settings) {
      const theme = themeBtn.dataset.theme as Settings["theme"];
      void saveSettingsPatch({ theme })
        .then((saved) => {
          applyAppTheme(saved.theme);
          render();
        })
        .catch((err) => toast(String(err)));
      return;
    }
    const modeBtn = t.closest(".mode-opt[data-mode]") as HTMLElement | null;
    if (modeBtn) {
      const m = modeBtn.dataset.mode;
      aiModeDraft = m === "fast" || m === "precise" ? m : "standard";
      body.querySelectorAll(".mode-opt").forEach((el) => el.classList.toggle("on", el === modeBtn));
      return;
    }
    const actEl = t.closest("[data-act]") as HTMLElement | null;
    const act = actEl?.dataset.act;
    if (!act || !settings) {
      const urlBtn = t.closest("[data-url]") as HTMLElement | null;
      if (urlBtn?.dataset.url) void api.openUrl(urlBtn.dataset.url).catch((err) => toast(String(err)));
      return;
    }
    switch (act) {
      case "save-hotkey": {
        const val = (body.querySelector(".in-hotkey") as HTMLInputElement).value.trim();
        if (!val) {
          toast("热键不能为空");
          return;
        }
        void saveSettingsPatch({ hotkey_toggle_calendar: val })
          .then(async () => {
            hotkeyErrors = await api.getHotkeyErrors().catch(() => []);
            render();
            toast(hotkeyErrors.length ? "热键格式或注册有问题，请看下方提示" : "热键已保存");
          })
          .catch((err) => toast(String(err)));
        break;
      }
      case "add-cat": {
        if (catDraft.length >= 12) {
          toast("分类最多 12 个");
          return;
        }
        const used = new Set(catDraft.map((c) => c.color));
        const pick = EVENT_COLORS.find((c) => !used.has(c.key))?.key || EVENT_COLORS[catDraft.length % EVENT_COLORS.length].key;
        catDraft.push({ name: "", color: pick });
        renderCategories();
        break;
      }
      case "del-cat": {
        const idx = Number(actEl?.dataset.idx);
        if (Number.isInteger(idx) && idx >= 0 && idx < catDraft.length) {
          catDraft.splice(idx, 1);
          renderCategories();
        }
        break;
      }
      case "save-cats": {
        const cleaned: Category[] = [];
        for (const c of catDraft) {
          const name = c.name.trim();
          if (!name) {
            toast("分类名称不能为空");
            return;
          }
          if (name.length > 20) {
            toast("分类名称太长（最多 20 字）");
            return;
          }
          if (cleaned.some((x) => x.name === name)) {
            toast(`分类名称重复：${name}`);
            return;
          }
          cleaned.push({ name, color: c.color });
        }
        void saveSettingsPatch({ categories: cleaned })
          .then((saved) => {
            catDraft = cloneCategories(saved.categories);
            render();
            toast("分类已保存");
          })
          .catch((err) => toast(String(err)));
        break;
      }
      case "save-ai": {
        const enabled = (body.querySelector("#ai-enabled") as HTMLInputElement)?.checked ?? true;
        const base_url = (body.querySelector("#ai-base") as HTMLInputElement)?.value.trim() || "";
        const model = (body.querySelector("#ai-model") as HTMLInputElement)?.value.trim() || "";
        const api_key = (body.querySelector("#ai-key") as HTMLInputElement)?.value.trim() || "";
        if (base_url && !validAiBaseUrl(base_url)) {
          toast(AI_BASE_URL_ERROR);
          return;
        }
        if (Array.from(model).length > 60) {
          toast("模型名太长，最多 60 个字符");
          return;
        }
        if (Array.from(api_key).length > 200) {
          toast("密钥太长");
          return;
        }
        void saveSettingsPatch({ ai: { enabled, base_url, model, api_key, mode: aiModeDraft } })
          .then(() => {
            render();
            toast("设置已保存");
          })
          .catch((err) => toast(String(err)));
        break;
      }
      case "show-widget":
        void api.showCalendar().then(() => toast("已显示日历挂件")).catch((err) => toast(String(err)));
        break;
      case "hide-widget":
        void api.hideCalendar().then(() => toast("已隐藏日历挂件")).catch((err) => toast(String(err)));
        break;
      case "open-data":
        void api.openFolder("data").catch((err) => toast(String(err)));
        break;
      case "open-backups":
        void api.openFolder("backups").catch((err) => toast(String(err)));
        break;
      case "reload-holidays":
        void api
          .getHolidays()
          .then((h) => {
            toast(`已读取 ${Object.keys(h.days).length} 天节假日数据`);
          })
          .catch((err) => toast(String(err)));
        break;
      case "backup-now":
        void api
          .backupNow()
          .then((p) => {
            toast(`已备份：${p}`);
            void refreshUsage();
          })
          .catch((err) => toast(String(err)));
        break;
      case "export-zip":
        void api
          .exportData()
          .then((p) => toast(`已导出到：${p}`))
          .catch((err) => toast(String(err)));
        break;
      case "import-zip":
        void (async () => {
          const path = await api.pickImportPath("zip");
          if (!path) return;
          try {
            const res = await api.importPath(path);
            toast(`已导入 ${res.imported} 个事件${res.skipped ? `，跳过 ${res.skipped} 个` : ""}`);
            void refreshUsage();
          } catch (err) {
            toast(String(err));
          }
        })();
        break;
      case "export-ics":
        void api
          .exportIcs()
          .then((p) => toast(`已导出 ICS：${p}`))
          .catch((err) => toast(String(err)));
        break;
      case "import-ics":
        void (async () => {
          const path = await api.pickImportPath("ics");
          if (!path) return;
          try {
            const res = await api.importPath(path);
            toast(`已导入 ${res.imported} 个事件${res.skipped ? `，跳过 ${res.skipped} 个` : ""}`);
            void refreshUsage();
          } catch (err) {
            toast(String(err));
          }
        })();
        break;
      case "clear-backups":
        void (async () => {
          const ok = await modalConfirm({ title: "清理旧备份", message: "删除 backups 文件夹里的所有备份 zip？", confirmText: "清理", danger: true });
          if (!ok) return;
          try {
            await api.clearBackups();
            toast("已清理备份");
            void refreshUsage();
          } catch (err) {
            toast(String(err));
          }
        })();
        break;
      case "clear-webview":
        void (async () => {
          const ok = await modalConfirm({ title: "清理 WebView 缓存", message: "清理 WebView 的缓存文件，不影响事件和设置。", confirmText: "清理" });
          if (!ok) return;
          try {
            const freed = await api.clearWebviewCache();
            toast(freed > 0 ? `已清理 ${formatBytes(freed)}` : "没有需要清理的缓存");
            void refreshUsage();
          } catch (err) {
            toast(String(err));
          }
        })();
        break;
      case "apply-datadir": {
        const val = (body.querySelector(".in-datadir") as HTMLInputElement).value.trim();
        void api
          .setDataDir(val)
          .then((saved) => {
            settings = saved;
            toast("数据文件夹已更新");
            render();
          })
          .catch((err) => toast(String(err)));
        break;
      }
      case "uninstall":
        void (async () => {
          const ok = await modalConfirm({
            title: "卸载桌面日程",
            message: "会删除桌面和开始菜单的快捷方式，并删除程序文件。确定继续？",
            confirmText: "继续卸载",
            danger: true,
          });
          if (!ok) return;
          const deleteData = await modalConfirm({
            title: "删除数据？",
            message: "是否同时删除全部事件、设置、备份和节假日数据？选「取消」只删除程序，保留数据。",
            confirmText: "同时删除数据",
            cancelText: "保留数据",
            danger: true,
          });
          try {
            await api.uninstallApp(deleteData);
            toast("已开始卸载");
          } catch (err) {
            toast(String(err));
          }
        })();
        break;
      case "check-update":
        void (async () => {
          const el = document.getElementById("update-result");
          if (el) el.textContent = "正在检查…";
          const controller = new AbortController();
          const timer = window.setTimeout(() => controller.abort(), 8000);
          try {
            const res = await fetch(RELEASES_API, {
              headers: { Accept: "application/vnd.github+json" },
              signal: controller.signal,
            });
            if (!res.ok) throw new Error(`HTTP ${res.status}`);
            const data = await res.json();
            const latest = extractVersion(data);
            const htmlUrl = typeof data?.html_url === "string" ? data.html_url : "";
            const releaseUrl = htmlUrl.startsWith("https://github.com/jugu513/desk-calendar/") ? htmlUrl : RELEASES_PAGE;
            if (!el) return;
            const link = `<button class="link-btn" data-url="${escapeHtml(releaseUrl)}">打开发布页</button>`;
            if (!latest) {
              el.innerHTML = `有新版本发布。${link}`;
            } else if (compareVersion(latest, APP_VERSION) > 0) {
              el.innerHTML = `发现新版本 v${escapeHtml(latest)}。${link}`;
            } else {
              el.textContent = `已是最新版本（v${APP_VERSION}）。`;
            }
          } catch (err) {
            if (el) {
              const msg = (err as Error)?.name === "AbortError" ? "请求超时（8 秒）" : String(err);
              el.textContent = `检查更新失败：${msg}。可以打开发布页手动查看。`;
            }
          } finally {
            window.clearTimeout(timer);
          }
        })();
        break;
      case "open-releases":
        void api.openUrl(RELEASES_PAGE).catch((err) => toast(String(err)));
        break;
      default:
        break;
    }
  });

  body.addEventListener("change", (e) => {
    const t = e.target as HTMLElement;
    if (t.matches(".hol-name, .hol-off")) {
      void persistHolidays(readHolidayRows());
      return;
    }
    if (t.id === "hol-import-file") {
      void importHolidaysFile(t as HTMLInputElement);
      return;
    }
    if (t.id === "set-remind-sound") {
      void saveSettingsPatch({ remind_sound: (t as HTMLSelectElement).value })
        .then(() => toast("已保存"))
        .catch((err) => toast(String(err)));
      return;
    }
    if (t.id === "set-dnd-start" || t.id === "set-dnd-end") {
      const start = (document.getElementById("set-dnd-start") as HTMLInputElement)?.value || "";
      const end = (document.getElementById("set-dnd-end") as HTMLInputElement)?.value || "";
      void saveSettingsPatch({ dnd_start: start, dnd_end: end })
        .then((saved) => {
          if (start || end) {
            if (!saved.dnd_start || !saved.dnd_end) toast("勿扰时段需要起止都填，且不能相同");
            else toast("已保存");
          }
          render();
        })
        .catch((err) => toast(String(err)));
      return;
    }
    if (t.classList.contains("sw-autostart") && settings) {
      const checked = (t as HTMLInputElement).checked;
      void saveSettingsPatch({ autostart: checked })
        .then(() => {
          toast(checked ? "已开启开机自启" : "已关闭开机自启");
        })
        .catch((err) => {
          (t as HTMLInputElement).checked = !checked;
          toast(String(err));
        });
    }
  });

  body.addEventListener("input", (e) => {
    const t = e.target as HTMLElement;
    if (t.classList.contains("cat-name")) {
      const idx = Number((t as HTMLInputElement).dataset.idx);
      if (Number.isInteger(idx) && idx >= 0 && idx < catDraft.length) {
        catDraft[idx].name = (t as HTMLInputElement).value;
      }
    }
  });

  body.addEventListener("change", (e) => {
    const t = e.target as HTMLElement;
    if (t.classList.contains("cat-color")) {
      const idx = Number((t as HTMLSelectElement).dataset.idx);
      if (Number.isInteger(idx) && idx >= 0 && idx < catDraft.length) {
        catDraft[idx].color = (t as HTMLSelectElement).value;
        renderCategories();
      }
    }
  });

  await onEvent("settings-changed", (s: Settings) => {
    settings = s;
    if (tab === "categories") catDraft = cloneCategories(s.categories);
    render();
  });
  await onEvent("switch-settings-tab", (t: Tab) => {
    if (isTab(t)) {
      tab = t;
      if (tab === "categories" && settings) catDraft = cloneCategories(settings.categories);
      render();
    }
  });
  await onEvent("data-changed", () => {
    if (tab === "data") void refreshUsage();
  });
  await onEvent("holidays-changed", (h: HolidaysFile) => {
    if (h && h.days) holidaysFile = h;
  });

  const boot = await api.bootstrap();
  settings = boot.settings;
  holidaysFile = boot.holidays && boot.holidays.days ? boot.holidays : holidaysFile;
  catDraft = cloneCategories(settings.categories);
  hotkeyErrors = await api.getHotkeyErrors().catch(() => []);
  const pendingTab = await api.takeSettingsTab().catch(() => null);
  if (isTab(pendingTab)) {
    tab = pendingTab;
    if (tab === "categories") catDraft = cloneCategories(settings.categories);
  }
  applyAppTheme(settings.theme);
  render();
  await windowReady(label);
}
