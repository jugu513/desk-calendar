#!/usr/bin/env node
// 浏览器 mock 交互测试：先 npm run build，再跑本脚本。
import { spawn } from "node:child_process";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { mkdirSync, writeFileSync } from "node:fs";
import { chromium } from "playwright";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const SHOTS = join(ROOT, "docs", "screenshots");
mkdirSync(SHOTS, { recursive: true });
const PORT = 4173;
const BASE = `http://127.0.0.1:${PORT}`;

let failed = 0;
const pass = (m) => console.log(`  ok  ${m}`);
const fail = (m) => {
  failed++;
  console.error(`FAIL  ${m}`);
};
function check(cond, msg) {
  cond ? pass(msg) : fail(msg);
}

async function waitServer() {
  for (let i = 0; i < 60; i++) {
    try {
      const r = await fetch(BASE + "/");
      if (r.ok) return;
    } catch {
      /* retry */
    }
    await new Promise((r) => setTimeout(r, 250));
  }
  throw new Error("preview server not ready");
}

function localDate(offsetDays = 0) {
  const d = new Date();
  d.setDate(d.getDate() + offsetDays);
  const p = (n) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
}

const server = spawn(join(ROOT, "node_modules/.bin/vite"), ["preview", "--port", String(PORT), "--strictPort", "--host", "127.0.0.1"], {
  cwd: ROOT,
  stdio: "ignore",
});

let browser;
try {
  await waitServer();
  browser = await chromium.launch();
  const ctx = await browser.newContext({ viewport: { width: 1100, height: 760 } });
  const errors = [];
  const attach = (page, name) => {
    page.on("pageerror", (e) => errors.push(`${name}: ${e.message}`));
    page.on("console", (m) => {
      if (m.type() === "error") errors.push(`${name} console: ${m.text()}`);
    });
  };

  // 0. 关闭 mock 弹窗，避免测试中打开新页面
  const page = await ctx.newPage();
  attach(page, "manager");
  await page.goto(`${BASE}/?view=manager`);
  await page.evaluate(() => {
    localStorage.removeItem("deskcalendar-mock-v1");
    localStorage.setItem("deskcalendar-mock-no-popup", "1");
    localStorage.removeItem("deskcalendar-mock-action");
  });
  await page.reload();
  await page.waitForSelector(".cal-grid");

  // 共享样式统一：字体栈、按钮高度、卡片圆角
  const baseStyles = await page.evaluate(() => {
    const cs = (sel) => {
      const el = document.querySelector(sel);
      return el ? getComputedStyle(el) : null;
    };
    const body = cs("body");
    const btn = cs(".toolbar .btn");
    const card = cs(".cal-card");
    return {
      font: body ? body.fontFamily : "",
      btnHeight: btn ? btn.height : "",
      btnRadius: btn ? btn.borderRadius : "",
      cardRadius: card ? card.borderRadius : "",
    };
  });
  check(baseStyles.font.includes("Microsoft YaHei UI"), "统一字体栈");
  check(baseStyles.btnHeight === "32px" && baseStyles.btnRadius === "6px", "按钮统一高度与圆角");
  check(baseStyles.cardRadius === "6px", "卡片圆角统一");

  // 1. 管理窗口：月历、选中日事件、未来 7 天、农历
  check((await page.locator(".cal-grid .cal-cell").count()) === 42, "管理窗口渲染 6x7 月历格子");
  check((await page.locator(".cal-cell.today").count()) === 1, "今日高亮");
  check((await page.locator(".day-list .day-item").count()) >= 2, "选中日显示今日事件");
  const editIcon = page.locator('.day-list .icon-btn[data-act="edit"]').first();
  const delIcon = page.locator('.day-list .icon-btn[data-act="del"]').first();
  const editAria = await editIcon.getAttribute("aria-label");
  const delAria = await delIcon.getAttribute("aria-label");
  check(!!editAria && editAria.includes("编辑事件：") && editAria.includes("（") && (await editIcon.getAttribute("title")) === "编辑", "事件编辑图标按钮带标题 / 日期 aria-label 并保留 title");
  check(!!delAria && delAria.includes("删除事件：") && delAria.includes("（") && (await delIcon.getAttribute("title")) === "删除", "事件删除图标按钮带标题 / 日期 aria-label 并保留 title");
  check((await page.locator(".cal-lunar").allTextContents()).some((t) => t.trim().length > 0), "月历格子显示农历 / 节气 / 节日");
  check((await page.locator(".up-item").count()) >= 3, "今天与未来 7 天列表有事件");
  check((await page.locator(".cal-ev").count()) >= 1, "月历格子显示事件");
  await page.evaluate(() => document.getElementById("app-toast")?.remove());
  await page.screenshot({ path: join(SHOTS, "02-manager.png") });

  // 0.1.1 周视图
  await page.click('[data-act="view-week"]');
  await page.waitForSelector(".wk-body");
  check((await page.locator(".wk-col").count()) === 7, "周视图 7 列");
  check((await page.locator(".wk-cell").count()) === 168, "周视图 24 小时格");
  const wkToday = await page.locator(".wk-day.today").getAttribute("data-date");
  await page.click(`.wk-cell[data-date="${wkToday}"][data-hour="10"]`);
  await page.waitForSelector(".modal-form");
  check((await page.locator(".in-start").inputValue()) === "10:00", "周视图点击时间格预填开始时间");
  await page.click('.modal-form [data-v="cancel"]');
  await page.waitForSelector(".modal-form", { state: "detached" });
  // 0.1.1 周视图工作时间范围
  await page.click('[data-act="toggle-work"]');
  await page.waitForSelector('.wk-cell[data-hour="8"]');
  check((await page.locator(".wk-cell").count()) === 98, "周视图工作时间 14 小时 × 7 列");
  check((await page.locator('.wk-cell[data-hour="7"]').count()) === 0 && (await page.locator('.wk-cell[data-hour="22"]').count()) === 0, "只在 8:00–22:00 显示时间格");
  check((await page.evaluate(() => JSON.parse(localStorage.getItem("deskcalendar-mock-v1")).settings.week_work_only)) === true, "工作时间开关写入设置");
  await page.click('[data-act="toggle-work"]');
  await page.waitForSelector('.wk-cell[data-hour="0"]');
  check((await page.locator(".wk-cell").count()) === 168, "切回全天 24 小时");

  // 0.1.1 年视图与打印
  await page.click('[data-act="view-year"]');
  await page.waitForSelector(".ym-months");
  check((await page.locator(".ym-month").count()) === 12, "年视图 12 个月");
  check((await page.locator(".ym-day.has-ev").count()) >= 1, "年视图标记有事件的日子");
  const ymToday = await page.locator(".ym-day.today").getAttribute("data-date");
  await page.click(`.ym-day[data-date="${ymToday}"]`);
  await page.waitForSelector(".cal-grid");
  check((await page.locator(".cal-cell.selected").getAttribute("data-date")) === ymToday, "年视图点日期回到月视图并选中该日");
  await page.evaluate(() => {
    window.__printed = 0;
    window.print = () => {
      window.__printed += 1;
    };
  });
  await page.click('[data-act="print-cal"]');
  check((await page.evaluate(() => window.__printed)) === 1, "打印按钮调起打印");

  await page.click('[data-act="view-week"]');
  await page.waitForSelector(".wk-body");
  await page.click('[data-act="view-month"]');
  await page.waitForSelector(".cal-grid");

  // 管理窗口双击日期新建事件
  await page.dblclick(`.cal-cell[data-date="${localDate(2)}"]`);
  await page.waitForSelector(".modal-form");
  check((await page.locator(".in-date").inputValue()) === localDate(2), "管理窗口双击日期新建事件并预填日期");
  check((await page.locator(".modal-form").evaluate((el) => getComputedStyle(el).borderRadius)) === "8px", "弹窗圆角统一为 8px");
  const evDialog = page.locator(".ev-modal");
  const evLabelledBy = await evDialog.getAttribute("aria-labelledby");
  const evHeadingId = await evDialog.locator("h3").getAttribute("id");
  check(!!evLabelledBy && evLabelledBy === evHeadingId && evHeadingId.startsWith("modal-title-"), "编辑事件弹窗自动补充 aria-labelledby");
  check(await page.evaluate(() => document.activeElement && document.activeElement.classList.contains("in-title")), "弹窗优先聚焦 data-autofocus 元素");
  // 有改动时取消需要确认；无改动时直接关闭
  await page.fill(".in-title", "改一下又不想存");
  await page.click('.modal-form [data-v="cancel"]');
  await page.waitForSelector(".modal-box:not(.ev-modal)");
  check(((await page.locator(".modal-box:not(.ev-modal)").textContent()) || "").includes("内容还没保存"), "有改动时取消弹出放弃确认");
  await page.click(".modal-box:not(.ev-modal) [data-v='1']");
  await page.waitForSelector(".modal-form", { state: "detached" });
  check(true, "确认放弃后弹窗关闭");
  // 无改动时取消直接关闭（重新打开，不填内容）
  await page.dblclick(`.cal-cell[data-date="${localDate(2)}"]`);
  await page.waitForSelector(".modal-form");
  await page.click('.modal-form [data-v="cancel"]');
  await page.waitForSelector(".modal-form", { state: "detached" });
  check(true, "无改动时取消直接关闭");

  // 2. 新建事件（含全天切换、颜色、提醒、每周重复、备注）
  await page.click('[data-act="new-event"]');
  await page.waitForSelector(".modal-form");
  await page.fill(".in-title", "自动测试事件");
  await page.fill(".in-start", "08:15");
  await page.fill(".in-end", "09:15");
  await page.click('.swatch[data-color="green"]');
  await page.check('.in-remind[value="15"]');
  await page.selectOption(".in-repeat", "weekly");
  await page.waitForTimeout(100);
  check(await page.locator(".byday-row").isVisible(), "选择每周后出现星期选择");
  await page.fill(".in-interval", "2");
  await page.fill(".in-until", localDate(30));
  await page.fill(".in-notes", "自动测试备注");
  await page.screenshot({ path: join(SHOTS, "06-editor.png") });
  await page.click('.modal-form [data-v="save"]');
  await page.waitForSelector(".modal-form", { state: "detached" });
  await page.waitForTimeout(300);
  const created = await page.evaluate(() => JSON.parse(localStorage.getItem("deskcalendar-mock-v1")).events.find((e) => e.title === "自动测试事件"));
  check(!!created, "新建事件写入本地数据");
  check(created && created.repeat === "weekly" && created.repeat_interval === 2 && created.remind === "15" && created.color === "green", "新建事件保存重复 / 提醒 / 颜色");
  check(created && created.notes === "自动测试备注", "新建事件保存备注");
  check((await page.locator(".day-list").textContent()).includes("自动测试事件"), "选中日列表出现新事件");

  // 编辑事件
  const newId = created?.id;
  await page.click(`.day-list [data-act="edit"][data-id="${newId}"]`);
  await page.waitForSelector(".modal-form");
  await page.fill(".in-title", "自动测试事件（改）");
  await page.click('.modal-form [data-v="save"]');
  await page.waitForSelector(".modal-form", { state: "detached" });
  await page.waitForTimeout(300);
  check((await page.locator(".day-list").textContent()).includes("自动测试事件（改）"), "编辑事件后列表更新");

  // 删除事件（重复事件先选范围）
  await page.click(`.day-list [data-act="del"][data-id="${newId}"]`);
  await page.waitForSelector('.modal-box [data-v="series"]');
  await page.click('.modal-box [data-v="series"]');
  await page.waitForTimeout(350);
  const deleted = await page.evaluate((id) => !JSON.parse(localStorage.getItem("deskcalendar-mock-v1")).events.some((e) => e.id === id), newId);
  check(deleted, "删除事件后本地数据移除");

  // 3. 日历页切换月份、点日期查看
  await page.click('[data-act="today"]');
  await page.waitForTimeout(250);
  const monthBefore = await page.locator(".cal-month").textContent();
  await page.click('[data-act="next-month"]');
  await page.waitForTimeout(200);
  check((await page.locator(".cal-month").textContent()) !== monthBefore, "切换到下个月");
  await page.click('[data-act="today"]');
  await page.waitForTimeout(200);
  check((await page.locator(".cal-month").textContent()) === monthBefore, "回到本月");
  await page.click(`.cal-cell[data-date="${localDate(1)}"]`);
  await page.waitForTimeout(200);
  check((await page.locator(".day-list").textContent()).includes("项目评审"), "点击日期查看当天事件");

  // 4. 事件页：列表、搜索
  await page.click('.nav-item[data-tab="events"]');
  await page.waitForSelector(".ev-item");
  const allCount = await page.locator(".ev-item").count();
  check(allCount >= 6, `事件页列出全部事件（${allCount}）`);
  await page.evaluate(() => document.activeElement && document.activeElement.blur && document.activeElement.blur());
  await page.keyboard.press("Control+f");
  check(await page.evaluate(() => document.activeElement?.id === "event-search"), "Ctrl+F 聚焦搜索框");
  await page.fill("#event-search", "房东");
  await page.waitForTimeout(450);
  check((await page.locator(".ev-item").count()) === 1, "搜索命中备注");
  check(((await page.locator(".ev-notes mark").first().textContent()) || "") === "房东", "备注命中高亮");
  await page.fill("#event-search", "评审");
  await page.waitForTimeout(450);
  check((await page.locator(".ev-item").count()) === 1, "搜索命中 1 个事件");
  check((await page.locator(".ev-item strong").first().textContent()) === "项目评审", "搜索结果正确");
  check((await page.locator(".ev-group").count()) === 1, "搜索结果按日期分组");
  check(((await page.locator(".ev-item strong mark").first().textContent()) || "") === "评审", "标题命中高亮");
  await page.evaluate(() => document.getElementById("app-toast")?.remove());
  await page.screenshot({ path: join(SHOTS, "03-events.png") });
  await page.fill("#event-search", "");
  await page.waitForTimeout(450);
  check((await page.locator(".ev-item").count()) === allCount, "清空搜索恢复全部事件");

  // 0.1.1 单事件导出 .ics
  const icsDlPromise = page.waitForEvent("download");
  await page.locator('.ev-item .icon-btn[data-act="export-ics"]').first().click();
  const icsDl = await icsDlPromise;
  check(icsDl.suggestedFilename().endsWith(".ics"), "事件行可导出单个 .ics");
  await page.waitForTimeout(200);

  // 分类筛选
  check((await page.locator(".ev-filters .filter-chip").count()) >= 4, "事件页显示分类筛选");
  await page.click('.filter-chip[data-cat="工作"]');
  await page.waitForTimeout(200);
  check((await page.locator(".ev-item").count()) === 3, "按「工作」分类筛选出 3 个事件");
  await page.click('.filter-chip[data-cat="__none__"]');
  await page.waitForTimeout(200);
  check((await page.locator(".ev-item").count()) === 0, "按「未分类」筛选没有事件");
  await page.click('.filter-chip[data-cat=""]');
  await page.waitForTimeout(200);
  check((await page.locator(".ev-item").count()) === allCount, "切回「全部」分类");

  // 智能增强：严格选型 → 生成计划 → 复核授权 → 确认执行 → 操作记录 → 撤回
  const aiOffMsg = await page.evaluate(async () => {
    const key = "deskcalendar-mock-v1";
    const raw = JSON.parse(localStorage.getItem(key));
    const prev = raw.settings.ai.enabled;
    raw.settings.ai.enabled = false;
    localStorage.setItem(key, JSON.stringify(raw));
    let msg = "";
    try {
      await window.__deskMockInvoke("ai_plan_calendar", { instruction: "明天开会" });
    } catch (e) {
      msg = String(e && e.message ? e.message : e);
    } finally {
      const after = JSON.parse(localStorage.getItem(key));
      after.settings.ai.enabled = prev;
      localStorage.setItem(key, JSON.stringify(after));
    }
    return msg;
  });
  check(aiOffMsg.includes("智能增强未开启，请先到设置里开启"), "未开启提示文案统一");
  await page.click('[data-act="ai-new"]');
  await page.waitForSelector(".ai-modal");
  check((await page.locator(".ai-modal").getAttribute("role")) === "dialog" && (await page.locator(".ai-modal").getAttribute("aria-modal")) === "true", "智能增强弹窗带 dialog / aria-modal 属性");
  await page.keyboard.press("Escape");
  await page.waitForSelector(".ai-modal", { state: "detached" });
  check((await page.locator(".ai-modal").count()) === 0, "智能增强弹窗按 Escape 关闭");
  await page.click('[data-act="ai-new"]');
  await page.waitForSelector(".ai-modal");
  check((await page.locator(".ai-modal h3").textContent()).includes("智能增强"), "智能增强弹窗标题");
  check((await page.locator(".ai-modal").textContent()).includes("标准"), "智能增强弹窗显示当前模式");
  check((await page.locator(".ai-modal").evaluate((el) => Math.round(el.getBoundingClientRect().width))) === 520, "AI 弹窗宽度 520px");
  check((await page.locator(".ai-history-empty").textContent()).includes("还没有操作记录"), "空操作记录提示简短");
  const aiLabelledBy = await page.locator(".ai-modal").getAttribute("aria-labelledby");
  const aiHeadingId = await page.locator(".ai-modal h3").getAttribute("id");
  check(!!aiLabelledBy && aiLabelledBy === aiHeadingId && aiHeadingId.startsWith("modal-title-"), "智能增强弹窗自动补充 aria-labelledby");
  check(await page.evaluate(() => document.activeElement && document.activeElement.classList.contains("in-ai-text")), "AI 弹窗优先聚焦 data-autofocus 输入框");
  let tabTrapped = true;
  for (let i = 0; i < 15; i++) {
    await page.keyboard.press("Tab");
    const inside = await page.evaluate(() => !!document.activeElement?.closest(".ai-modal"));
    if (!inside) {
      tabTrapped = false;
      break;
    }
  }
  check(tabTrapped, "Tab 焦点在弹窗内循环");
  let shiftTabTrapped = true;
  for (let i = 0; i < 10; i++) {
    await page.keyboard.press("Shift+Tab");
    const inside = await page.evaluate(() => !!document.activeElement?.closest(".ai-modal"));
    if (!inside) {
      shiftTabTrapped = false;
      break;
    }
  }
  check(shiftTabTrapped, "Shift+Tab 焦点在弹窗内循环");
  await page.evaluate(() => document.activeElement && document.activeElement.blur());
  await page.keyboard.press("Tab");
  check(await page.evaluate(() => !!document.activeElement?.closest(".ai-modal")), "焦点逃逸到 body 后 Tab 回到弹窗内");
  await page.fill(".in-ai-text", "明天下午3点开会 1小时，提前15分钟提醒");
  await page.click('.ai-modal [data-v="go"]');
  await page.waitForSelector(".ai-plan:not(.hidden)");
  const planText = await page.locator(".ai-plan").textContent();
  const planStyle = await page.locator(".ai-plan").evaluate((el) => {
    const cs = getComputedStyle(el);
    return { radius: cs.borderRadius, bg: cs.backgroundColor, overflow: cs.overflowY, maxHeight: cs.maxHeight };
  });
  check(
    planStyle.radius === "6px" && planStyle.bg === "rgb(231, 237, 235)" && planStyle.overflow === "auto" && planStyle.maxHeight === "200px",
    "AI 计划区样式统一",
  );
  check(planText.includes("create"), "智能增强生成 DSL 计划");
  check(planText.includes("开会") && planText.includes(localDate(1)) && planText.includes("15:00") && planText.includes("16:00"), "智能增强计划包含标题 / 日期 / 时间");
  check(planText.includes("remind=15"), "智能增强计划包含提醒");
  const choiceText = await page.locator(".ai-choice").textContent();
  check(choiceText.includes("类型：新建事件") && choiceText.includes("3 轮"), "智能增强显示类型与含选择尝试的总轮数");
  const reviewText = await page.locator(".ai-review").textContent();
  check(reviewText.includes("检查通过") || reviewText.includes("需确认"), "智能增强显示复核结果");
  await page.click(".ai-confirm");
  await page.waitForTimeout(500);
  check(await page.locator(".ai-modal").isVisible(), "智能增强执行成功后对话框保持打开");
  check((await page.locator(".ai-history-item").first().textContent()).includes("开会"), "执行成功后最新操作记录出现在对话框中");
  check(((await page.locator(".ai-history-item").first().getAttribute("class")) || "").includes("highlight"), "执行成功后最新操作记录高亮");
  const histStyle = await page.locator(".ai-history-item").first().evaluate((el) => {
    const cs = getComputedStyle(el);
    return { radius: cs.borderRadius, paddingTop: cs.paddingTop, paddingLeft: cs.paddingLeft, fontSize: cs.fontSize };
  });
  check(
    histStyle.radius === "6px" && histStyle.paddingTop === "10px" && histStyle.paddingLeft === "12px",
    "操作记录行样式统一",
  );
  await page.keyboard.press("Escape");
  await page.waitForSelector(".ai-modal", { state: "detached" });
  await page.waitForTimeout(200);
  const aiEvent = await page.evaluate(() => JSON.parse(localStorage.getItem("deskcalendar-mock-v1")).events.find((e) => e.title === "开会"));
  check(!!aiEvent && aiEvent.date === localDate(1) && aiEvent.start_time === "15:00" && aiEvent.end_time === "16:00", "智能增强确认执行写入事件");
  check(!!aiEvent && Array.isArray(aiEvent.reminders) && aiEvent.reminders.includes(15), "智能增强确认执行保存提醒");
  check((await page.locator(".ev-item").allTextContents()).some((t) => t.includes("开会")), "智能增强执行后事件列表出现新事件");

  // 操作记录出现，点击撤回后新建事件被移除
  await page.click('[data-act="ai-new"]');
  await page.waitForSelector(".ai-modal");
  await page.waitForSelector(".ai-history-item");
  const histText = await page.locator(".ai-history").textContent();
  check(histText.includes("开会") && histText.includes("可撤回"), "操作记录显示可撤回记录");
  check((await page.locator(".ai-history-item .ai-undo").count()) >= 1, "操作记录显示撤回按钮");
  const aiEventId = aiEvent?.id;
  await page.locator(".ai-history-item .ai-undo").first().click();
  await page.waitForTimeout(500);
  const aiEventLeft = await page.evaluate(
    (id) => JSON.parse(localStorage.getItem("deskcalendar-mock-v1")).events.some((e) => e.id === id),
    aiEventId,
  );
  check(!aiEventLeft, "撤回后新建事件被移除");
  check((await page.locator(".ai-history").textContent()).includes("已撤回"), "撤回后操作记录标记已撤回");
  check((await page.locator(".ai-history-item .ai-undo").count()) === 0, "已撤回记录不再显示撤回按钮");
  await page.click('.ai-modal [data-v="cancel"]');
  await page.waitForSelector(".ai-modal", { state: "detached" });
  check(!(await page.locator(".ev-list").textContent()).includes("开会"), "撤回后事件列表不再显示该事件");

  // 移动类需求严格选型，撤回后还原移动前的事件
  await page.click('[data-act="ai-new"]');
  await page.waitForSelector(".ai-modal");
  await page.fill(".in-ai-text", "把明天的项目评审推迟到后天下午4点");
  await page.click('.ai-modal [data-v="go"]');
  await page.waitForSelector(".ai-plan:not(.hidden)");
  const movePlan = await page.locator(".ai-plan").textContent();
  check(movePlan.includes("move"), "智能增强移动类需求生成 move 计划");
  check((await page.locator(".ai-choice").textContent()).includes("类型：移动日期/时间"), "智能增强移动类需求严格选型");
  await page.click(".ai-confirm");
  await page.waitForTimeout(500);
  check(await page.locator(".ai-modal").isVisible(), "智能增强移动执行成功后对话框保持打开");
  await page.keyboard.press("Escape");
  await page.waitForSelector(".ai-modal", { state: "detached" });
  await page.waitForTimeout(200);
  const movedEv = await page.evaluate(() => JSON.parse(localStorage.getItem("deskcalendar-mock-v1")).events.find((e) => e.title === "项目评审"));
  check(!!movedEv && movedEv.date === localDate(2) && movedEv.start_time === "16:00", "智能增强移动事件生效");
  await page.click('[data-act="ai-new"]');
  await page.waitForSelector(".ai-modal");
  await page.waitForSelector(".ai-history-item");
  await page.locator(".ai-history-item .ai-undo").first().click();
  await page.waitForTimeout(500);
  const restoredEv = await page.evaluate(() => JSON.parse(localStorage.getItem("deskcalendar-mock-v1")).events.find((e) => e.title === "项目评审"));
  check(!!restoredEv && restoredEv.date === localDate(1) && restoredEv.start_time === "14:00", "撤回后还原移动前的事件");
  await page.click('.ai-modal [data-v="cancel"]');
  await page.waitForSelector(".ai-modal", { state: "detached" });

  // 智能增强：生成计划后修改指令，旧计划作废且不能确认执行
  await page.click('[data-act="ai-new"]');
  await page.waitForSelector(".ai-modal");
  await page.fill(".in-ai-text", "明天下午3点开会 1小时，提前15分钟提醒");
  await page.click('.ai-modal [data-v="go"]');
  await page.waitForSelector(".ai-plan:not(.hidden)");
  check(await page.locator(".ai-confirm").isVisible(), "生成计划后显示确认执行按钮");
  await page.fill(".in-ai-text", "后天上午9点体检 2小时，提前1天提醒");
  await page.waitForTimeout(100);
  check(await page.locator(".ai-plan").isHidden(), "修改指令后隐藏旧计划");
  check(await page.locator(".ai-confirm").isHidden(), "修改指令后隐藏确认执行按钮");
  check((await page.locator('.ai-modal [data-v="go"]').textContent()).trim() === "生成计划", "修改指令后生成按钮恢复为生成计划");
  check((await page.locator(".ai-err").textContent()).includes("指令已修改，请重新生成计划"), "修改指令后提示重新生成计划");
  const beforeInvalidCount = await page.evaluate(() => JSON.parse(localStorage.getItem("deskcalendar-mock-v1")).events.length);
  await page.locator(".ai-confirm").evaluate((el) => el.click());
  await page.waitForTimeout(300);
  const afterInvalidCount = await page.evaluate(() => JSON.parse(localStorage.getItem("deskcalendar-mock-v1")).events.length);
  check(afterInvalidCount === beforeInvalidCount, "旧计划作废后无法确认执行");
  await page.click(".ai-example >> nth=0");
  await page.waitForTimeout(200);
  const afterExampleCount = await page.evaluate(() => JSON.parse(localStorage.getItem("deskcalendar-mock-v1")).events.length);
  check(afterExampleCount === beforeInvalidCount, "示例按钮只填输入框不触发执行");
  await page.keyboard.press("Escape");
  await page.waitForSelector(".ai-modal", { state: "detached" });

  // 智能增强关键路径：失败回滚、失败留痕、撤回顺序、重复撤回报错、保存设置校验
  const failResult = await page.evaluate(async () => {
    const invoke = window.__deskMockInvoke;
    if (typeof invoke !== "function") return { ok: false, err: "mockInvoke hook missing" };
    const state = () => JSON.parse(localStorage.getItem("deskcalendar-mock-v1"));
    await invoke("save_event", {
      input: {
        title: "回滚测试",
        date: "2027-02-01",
        all_day: false,
        start_time: "09:00",
        end_time: "10:00",
        notes: "原",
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
      },
    });
    const beforeEvents = JSON.stringify(state().events);
    let failMsg = "";
    try {
      await invoke("ai_apply_calendar", {
        instruction: "失败回滚测试",
        plan: {
          mode: "standard",
          plan: 'create "回滚新事件" date=2027-02-02\nupdate "不存在" notes="x"',
          review: "",
          authorized: true,
          rounds: 2,
          choice: "create",
        },
      });
    } catch (e) {
      failMsg = String(e && e.message ? e.message : e);
    }
    const st = state();
    const rec = st.aiHistory[0];
    return {
      failMsg,
      rollbackOk: JSON.stringify(st.events) === beforeEvents && !st.events.some((e) => e.title === "回滚新事件"),
      recordOk:
        !!rec &&
        rec.undoable === false &&
        rec.undone === false &&
        rec.undo_note === "执行失败，已自动回滚" &&
        rec.messages[0].includes("第 2 条操作失败，已回滚本次全部改动") &&
        rec.instruction === "失败回滚测试" &&
        rec.choice === "create",
    };
  });
  check(failResult.rollbackOk, "mock 计划执行失败后回滚本次全部改动");
  check((failResult.failMsg || "").includes("第 2 条操作失败，已回滚本次全部改动"), "mock 失败返回回滚错误信息");
  check(failResult.recordOk, "mock 执行失败也写入不可撤回的失败记录");

  await page.click('[data-act="ai-new"]');
  await page.waitForSelector(".ai-modal");
  await page.waitForSelector(".ai-history-item");
  const failHist = page.locator(".ai-history-item").first();
  check((await failHist.textContent()).includes("执行失败，已自动回滚"), "操作记录显示失败回滚说明");
  check((await failHist.locator(".ai-history-badge").textContent()).trim() === "不可撤回", "失败记录显示为不可撤回");
  check((await failHist.locator(".ai-undo").count()) === 0, "失败记录不显示撤回按钮");
  await page.keyboard.press("Escape");
  await page.waitForSelector(".ai-modal", { state: "detached" });

  const undoResult = await page.evaluate(async () => {
    const invoke = window.__deskMockInvoke;
    const state = () => JSON.parse(localStorage.getItem("deskcalendar-mock-v1"));
    const mk = (title, date, notes) =>
      invoke("save_event", {
        input: {
          title,
          date,
          all_day: false,
          start_time: "09:00",
          end_time: "10:00",
          notes,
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
        },
      });
    const plan = { mode: "standard", review: "", authorized: true, rounds: 3, choice: "update" };
    // 先 update 再 delete，撤回后恢复执行前
    const ev1 = await mk("顺序测试", "2027-02-03", "原备注");
    const res1 = await invoke("ai_apply_calendar", {
      instruction: "顺序测试",
      plan: { ...plan, plan: 'update "顺序测试" notes="改过"\ndelete "顺序测试"' },
    });
    const afterApply1 = state().events.find((e) => e.id === ev1.id);
    const undoMsg1 = await invoke("ai_history_undo", { id: res1.history_id });
    const restored1 = state().events.find((e) => e.id === ev1.id);
    // 重复撤回返回错误
    let dupMsg = "";
    try {
      await invoke("ai_history_undo", { id: res1.history_id });
    } catch (e) {
      dupMsg = String(e && e.message ? e.message : e);
    }
    // 先 delete 再 create 同名，撤回后恢复原事件并移除新事件
    const ev2 = await mk("同名测试", "2027-02-04", "原来");
    const res2 = await invoke("ai_apply_calendar", {
      instruction: "同名测试",
      plan: { ...plan, plan: 'delete "同名测试"\ncreate "同名测试" date=2027-02-05 notes="新的"' },
    });
    const undoMsg2 = await invoke("ai_history_undo", { id: res2.history_id });
    const sameName = state().events.filter((e) => e.title === "同名测试");
    // 保存设置校验
    let baseErr = "";
    const cur = state().settings;
    try {
      await invoke("save_settings", { settings: { ...cur, ai: { ...cur.ai, base_url: "http://example.com/v1" } } });
    } catch (e) {
      baseErr = String(e && e.message ? e.message : e);
    }
    let localOk = false;
    try {
      const saved = await invoke("save_settings", {
        settings: {
          ...cur,
          ai: { ...cur.ai, base_url: "http://localhost:8080/v1", model: "my-model", api_key: "sk-test" },
        },
      });
      localOk = saved.ai.base_url === "http://localhost:8080/v1";
    } catch {
      localOk = false;
    }
    let missingKeyErr = "";
    let missingModelErr = "";
    let emptyHotkeyErr = "";
    try {
      await invoke("save_settings", {
        settings: {
          ...cur,
          ai: { ...cur.ai, base_url: "https://api.example.com/v1", model: "my-model", api_key: "" },
        },
      });
    } catch (e) {
      missingKeyErr = String(e && e.message ? e.message : e);
    }
    try {
      await invoke("save_settings", {
        settings: {
          ...cur,
          ai: { ...cur.ai, base_url: "https://api.example.com/v1", model: "", api_key: "sk-test" },
        },
      });
    } catch (e) {
      missingModelErr = String(e && e.message ? e.message : e);
    }
    try {
      await invoke("save_settings", {
        settings: { ...cur, hotkey_toggle_calendar: "   " },
      });
    } catch (e) {
      emptyHotkeyErr = String(e && e.message ? e.message : e);
    }
    await invoke("save_settings", {
      settings: { ...cur, ai: { ...cur.ai, base_url: "", model: "", api_key: "", mode: "standard" } },
    });
    return {
      applyRemoved: !afterApply1,
      undoMsg1,
      restored1: !!restored1 && restored1.notes === "原备注",
      dupMsg,
      undoMsg2,
      restored2:
        sameName.length === 1 &&
        sameName[0].id === ev2.id &&
        sameName[0].date === "2027-02-04" &&
        sameName[0].notes === "原来",
      baseErr,
      localOk,
      missingKeyErr,
      missingModelErr,
      emptyHotkeyErr,
    };
  });
  check(undoResult.applyRemoved && undoResult.undoMsg1.includes("已撤回 2 项操作") && undoResult.restored1, "撤回按逆序还原先 update 再 delete 的事件");
  check(undoResult.undoMsg2.includes("已撤回 2 项操作") && undoResult.restored2, "撤回按逆序还原先 delete 再 create 同名的事件");
  check(undoResult.dupMsg === "这条记录已经撤回过了", "重复撤回返回明确错误提示");
  check(undoResult.baseErr.includes("接口地址需使用 https://"), "mock 保存设置拒绝 http://example.com");
  check(undoResult.localOk, "mock 保存设置允许 http://localhost");
  check(
    undoResult.missingKeyErr === "自定义接口地址时必须填写自己的 API 密钥（使用内置模型请留空地址）",
    "mock 自定义接口缺密钥报错与 Rust 一致",
  );
  check(
    undoResult.missingModelErr === "自定义接口地址时请填写模型名（使用内置模型请留空地址）",
    "mock 自定义接口缺模型报错与 Rust 一致",
  );
  check(undoResult.emptyHotkeyErr === "热键不能为空", "mock 空热键报错与 Rust 一致");

  // 5. 挂件窗口
  const wctx = await browser.newContext({ viewport: { width: 340, height: 440 } });
  const widget = await wctx.newPage();
  attach(widget, "widget");
  await widget.goto(`${BASE}/?view=widget`);
  await widget.waitForSelector(".widget-grid .wcell");
  await widget.evaluate(() => localStorage.setItem("deskcalendar-mock-no-popup", "1"));
  check((await widget.locator(".widget-grid .wcell").count()) === 42, "挂件渲染 6x7 月历");
  check((await widget.locator(".wcell.today").count()) === 1, "挂件今日高亮");
  check((await widget.locator(".wd-list .w-occ").count()) >= 2, "挂件下方显示当天事件");
  check((await widget.locator(".w-dot").count()) >= 1, "有事件的日期打点");
  check((await widget.locator(".resize-handle").count()) === 8, "挂件带 8 个缩放手柄");
  const wMonth = await widget.locator(".w-month").textContent();
  await widget.click('[data-act="next"]');
  await widget.waitForTimeout(200);
  check((await widget.locator(".w-month").textContent()) !== wMonth, "挂件切月");
  await widget.click('[data-act="today"]');
  await widget.waitForTimeout(200);
  check((await widget.locator(".w-month").textContent()) === wMonth, "挂件回到今天");

  // 双击日期新建事件：mock 记录 action
  await widget.dblclick(`.wcell[data-date="${localDate(0)}"]`);
  await widget.waitForTimeout(200);
  const action = await widget.evaluate(() => JSON.parse(localStorage.getItem("deskcalendar-mock-action") || "null"));
  check(action && action.type === "new-event" && action.date === localDate(0), "挂件双击日期触发新建事件");

  // 截图（浅色 + 冷纸底色）
  await widget.evaluate(() => {
    document.body.style.background = "#e3e8e6";
  });
  await widget.screenshot({ path: join(SHOTS, "01-widget.png") });
  await widget.close();
  await wctx.close();

  // 5.5 重复事件单次例外：只改这一次 / 只删这一次
  await page.click('.nav-item[data-tab="calendar"]');
  await page.waitForSelector(".cal-grid");
  await page.click('.cal-cell[data-date="' + localDate(0) + '"]');
  await page.waitForTimeout(200);
  await page.locator(".day-item", { hasText: "每周复盘" }).locator('[data-act="edit"]').click();
  await page.waitForSelector(".ev-modal");
  check((await page.locator(".ev-modal .in-scope").count()) === 2, "编辑重复事件出现单次 / 系列选择");
  await page.check('.ev-modal .in-scope[value="single"]');
  await page.fill(".ev-modal .in-title", "每周复盘（这次）");
  await page.click('.ev-modal [data-v="save"]');
  await page.waitForSelector(".ev-modal", { state: "detached" });
  await page.waitForTimeout(350);
  const afterSingle = await page.evaluate(() => JSON.parse(localStorage.getItem("deskcalendar-mock-v1")).events);
  const series = afterSingle.find((e) => e.title === "每周复盘");
  const override = afterSingle.find((e) => e.title === "每周复盘（这次）");
  check(!!series && (series.exdates || []).includes(localDate(0)), "只改这一次：系列里排除该日期");
  check(!!override && override.date === localDate(0) && override.repeat === "none", "只改这一次：新建一次性事件");
  check((await page.locator(".day-list").textContent()).includes("每周复盘（这次）"), "选中日列表显示修改后的事件");

  await page.locator(".day-item", { hasText: "交房租" }).locator('[data-act="del"]').click();
  await page.waitForSelector('.modal-box [data-v="single"]');
  check((await page.locator('.modal-box [data-v="series"]').count()) === 1, "删除重复事件提供只删这一次 / 删整个系列");
  await page.click('.modal-box [data-v="single"]');
  await page.waitForTimeout(350);
  const afterDelete = await page.evaluate(() => JSON.parse(localStorage.getItem("deskcalendar-mock-v1")).events);
  const rent = afterDelete.find((e) => e.title === "交房租");
  check(!!rent && (rent.exdates || []).includes(localDate(0)), "只删这一次：往系列 exdates 加该日期");
  check(!(await page.locator(".day-list").textContent()).includes("交房租"), "选中日列表不再显示被删的那一次");

  // 6. 设置窗口
  const settings = await ctx.newPage();
  attach(settings, "settings");
  await settings.goto(`${BASE}/?view=settings`);
  await settings.waitForSelector(".settings-shell");
  await settings.evaluate(() => localStorage.removeItem("deskcalendar-mock-action"));
  check(await settings.locator(".sw-autostart").isChecked(), "默认开启开机自启");
  await settings.fill("#hol-new-date", "2027-05-01");
  await settings.fill("#hol-new-name", "劳动节");
  await settings.selectOption("#hol-new-off", "1");
  await settings.click("#hol-add-btn");
  await settings.waitForTimeout(350);
  const holAfter = await settings.evaluate(() => JSON.parse(localStorage.getItem("deskcalendar-mock-v1")).holidays);
  check(holAfter.days["2027-05-01"]?.name === "劳动节" && holAfter.days["2027-05-01"].off === true, "节假日编辑器新增");
  await settings.selectOption('.hol-row[data-hol-date="2027-05-01"] .hol-off', "0");
  await settings.waitForTimeout(350);
  const holEdit = await settings.evaluate(() => JSON.parse(localStorage.getItem("deskcalendar-mock-v1")).holidays);
  check(holEdit.days["2027-05-01"]?.off === false, "节假日编辑器标记调班");
  await settings.click('[data-hol-del="2027-05-01"]');
  await settings.waitForTimeout(350);
  const holDel = await settings.evaluate(() => JSON.parse(localStorage.getItem("deskcalendar-mock-v1")).holidays);
  check(!holDel.days["2027-05-01"], "节假日编辑器删除");

  // 0.1.1 节假日导出与导入
  const holDlPromise = settings.waitForEvent("download");
  await settings.click('[data-act="export-holidays"]');
  const holDl = await holDlPromise;
  check(holDl.suggestedFilename() === "holidays.json", "导出节假日 JSON");
  const tmpHol = "/tmp/deskcalendar-holidays-test.json";
  writeFileSync(tmpHol, JSON.stringify({ version: 1, note: "导入测试", days: { "2028-01-01": { name: "元旦", off: true } } }));
  await settings.setInputFiles("#hol-import-file", tmpHol);
  await settings.waitForTimeout(450);
  const holImported = await settings.evaluate(() => JSON.parse(localStorage.getItem("deskcalendar-mock-v1")).holidays);
  check(holImported.days["2028-01-01"]?.name === "元旦", "导入节假日文件并合并");
  writeFileSync(tmpHol, "{not json");
  await settings.setInputFiles("#hol-import-file", tmpHol);
  await settings.waitForTimeout(350);
  check(((await settings.locator("#app-toast").textContent()) || "").includes("不是有效的节假日文件"), "导入非法节假日文件报错");

  // 0.1.1 提醒提示音与勿扰时段
  await settings.selectOption("#set-remind-sound", "chime");
  await settings.waitForTimeout(350);
  check(
    (await settings.evaluate(() => JSON.parse(localStorage.getItem("deskcalendar-mock-v1")).settings.remind_sound)) === "chime",
    "提醒提示音写入设置",
  );
  const setTime = (sel, val) =>
    settings.locator(sel).evaluate((el, v) => {
      el.value = v;
      el.dispatchEvent(new Event("change", { bubbles: true }));
    }, val);
  await settings.locator("#set-dnd-start").evaluate((el) => (el.value = "22:00"));
  await setTime("#set-dnd-end", "08:00");
  await settings.waitForTimeout(400);
  const dndSaved = await settings.evaluate(() => JSON.parse(localStorage.getItem("deskcalendar-mock-v1")).settings);
  check(dndSaved.dnd_start === "22:00" && dndSaved.dnd_end === "08:00", "勿扰时段写入设置");
  await setTime("#set-dnd-end", "");
  await settings.waitForTimeout(400);
  const dndCleared = await settings.evaluate(() => JSON.parse(localStorage.getItem("deskcalendar-mock-v1")).settings);
  check(dndCleared.dnd_start === "" && dndCleared.dnd_end === "", "勿扰时段只填一端会清空");
  await settings.click(".switch");
  await settings.waitForTimeout(200);
  const autostartOff = await settings.evaluate(() => JSON.parse(localStorage.getItem("deskcalendar-mock-v1")).settings.autostart);
  check(autostartOff === false, "关闭开机自启写入设置");
  await settings.click(".switch");
  await settings.waitForTimeout(200);

  await settings.fill(".in-hotkey", "Ctrl+Alt+K");
  await settings.click('[data-act="save-hotkey"]');
  await settings.waitForTimeout(300);
  const hotkey = await settings.evaluate(() => JSON.parse(localStorage.getItem("deskcalendar-mock-v1")).settings.hotkey_toggle_calendar);
  check(hotkey === "Ctrl+Alt+K", "修改全局热键");
  await settings.fill(".in-hotkey", "   ");
  await settings.click('[data-act="save-hotkey"]');
  await settings.waitForTimeout(150);
  check((await settings.locator("#app-toast").textContent()).includes("热键不能为空"), "设置页空热键提示");
  check(
    (await settings.evaluate(() => JSON.parse(localStorage.getItem("deskcalendar-mock-v1")).settings.hotkey_toggle_calendar)) === "Ctrl+Alt+K",
    "空热键不覆盖原热键",
  );
  await settings.fill(".in-hotkey", "Ctrl+Alt+K");
  await settings.evaluate(() => document.getElementById("app-toast")?.remove());
  await settings.screenshot({ path: join(SHOTS, "05-settings.png") });

  await settings.click('.tab[data-tab="appearance"]');
  await settings.waitForSelector(".theme-grid");
  await settings.click('[data-theme="dark"]');
  await settings.waitForTimeout(250);
  check((await settings.evaluate(() => document.documentElement.dataset.theme)) === "dark", "切换深色主题");
  await settings.evaluate(() => document.getElementById("app-toast")?.remove());
  await settings.screenshot({ path: join(SHOTS, "04-dark.png") });
  await settings.click('[data-theme="light"]');
  await settings.waitForTimeout(250);
  check((await settings.evaluate(() => document.documentElement.dataset.theme)) === "light", "切换浅色主题");

  await settings.click('.tab[data-tab="ai"]');
  await settings.waitForSelector(".mode-grid");
  check((await settings.locator('.tab[data-tab="ai"]').textContent()).includes("智能增强"), "设置页签为 智能增强");
  check((await settings.locator(".card h2").first().textContent()).includes("智能增强"), "设置页标题为 智能增强");
  check((await settings.locator('[data-act="save-ai"]').textContent()).trim() === "保存设置", "设置页保存按钮文案精简");
  check((await settings.locator(".row-title").first().textContent()).trim() === "启用", "设置页启用开关文案精简");
  check((await settings.locator(".mode-opt").count()) === 3, "智能增强提供三档模式");
  await settings.click('.mode-opt[data-mode="precise"]');
  await settings.click('[data-act="save-ai"]');
  await settings.waitForTimeout(300);
  check((await settings.evaluate(() => JSON.parse(localStorage.getItem("deskcalendar-mock-v1")).settings.ai.mode)) === "precise", "智能增强切换到精准模式并保存");
  await settings.click('.mode-opt[data-mode="standard"]');
  await settings.click('[data-act="save-ai"]');
  await settings.waitForTimeout(300);
  check((await settings.evaluate(() => JSON.parse(localStorage.getItem("deskcalendar-mock-v1")).settings.ai.mode)) === "standard", "智能增强切回标准模式");

  await settings.fill("#ai-base", "http://example.com/v1");
  await settings.click('[data-act="save-ai"]');
  await settings.waitForTimeout(250);
  check((await settings.locator("#app-toast").textContent()).includes("接口地址需使用 https://"), "设置页拒绝 http://example.com 接口地址");
  check((await settings.evaluate(() => JSON.parse(localStorage.getItem("deskcalendar-mock-v1")).settings.ai.base_url)) === "", "非法接口地址不会保存");
  await settings.fill("#ai-base", "http://localhost:8080/v1");
  await settings.fill("#ai-model", "my-model");
  await settings.fill("#ai-key", "sk-test");
  await settings.click('[data-act="save-ai"]');
  await settings.waitForTimeout(250);
  check((await settings.evaluate(() => JSON.parse(localStorage.getItem("deskcalendar-mock-v1")).settings.ai.base_url)) === "http://localhost:8080/v1", "设置页允许 http://localhost 接口地址");
  await settings.fill("#ai-base", "https://api.example.com/v1");
  await settings.fill("#ai-key", "");
  await settings.click('[data-act="save-ai"]');
  await settings.waitForTimeout(250);
  check((await settings.locator("#app-toast").textContent()).includes("自定义接口地址时必须填写自己的 API 密钥"), "设置页拒绝自定义接口缺密钥");
  await settings.fill("#ai-key", "sk-test");
  await settings.fill("#ai-model", "");
  await settings.click('[data-act="save-ai"]');
  await settings.waitForTimeout(250);
  check((await settings.locator("#app-toast").textContent()).includes("自定义接口地址时请填写模型名"), "设置页拒绝自定义接口缺模型");
  check(
    (await settings.evaluate(() => JSON.parse(localStorage.getItem("deskcalendar-mock-v1")).settings.ai.base_url)) === "http://localhost:8080/v1",
    "自定义接口校验失败不覆盖已保存设置",
  );
  await settings.fill("#ai-base", "");
  await settings.fill("#ai-model", "");
  await settings.fill("#ai-key", "");
  await settings.click('[data-act="save-ai"]');
  await settings.waitForTimeout(250);
  check((await settings.evaluate(() => JSON.parse(localStorage.getItem("deskcalendar-mock-v1")).settings.ai.base_url)) === "", "清空接口地址恢复内置模型");

  await settings.click('.tab[data-tab="data"]');
  await settings.waitForSelector(".stat-grid");
  await settings.waitForTimeout(250);
  const evCount = await settings.evaluate(() => JSON.parse(localStorage.getItem("deskcalendar-mock-v1")).events.length);
  check((await settings.locator("#st-events").textContent()).includes(String(evCount)), "数据页显示事件数");
  check((await settings.locator(".path-text").first().textContent()).includes("桌面日程"), "数据页显示数据路径");
  await settings.click('[data-act="backup-now"]');
  await settings.waitForTimeout(250);
  check(await settings.evaluate(() => !!JSON.parse(localStorage.getItem("deskcalendar-mock-v1")).settings.last_backup), "立即备份更新备份时间");
  await settings.click('[data-act="clear-backups"]');
  await settings.waitForSelector('.modal-box [data-v="1"]');
  await settings.click('.modal-box [data-v="1"]');
  await settings.waitForTimeout(300);
  check(await settings.evaluate(() => !JSON.parse(localStorage.getItem("deskcalendar-mock-v1")).settings.last_backup), "清理备份");

  await settings.click('.tab[data-tab="about"]');
  await settings.waitForSelector(".support-row img");
  await settings
    .waitForFunction(
      () => Array.from(document.querySelectorAll(".support-row img")).every((i) => i.complete && i.naturalWidth > 0),
      { timeout: 5000 },
    )
    .catch(() => {});
  const imgOk = await settings.evaluate(() => Array.from(document.querySelectorAll(".support-row img")).every((i) => i.complete && i.naturalWidth > 0));
  check(imgOk, "关于页收款码加载");
  check((await settings.locator(".log-item").count()) >= 1, "关于页更新日志");
  check((await settings.locator(".works-list").textContent()).includes("便签贴"), "关于页列出其他作品");
  check((await settings.locator(".card-text").allTextContents()).some((t) => t.includes("如果它帮到你，可以请我喝杯奶茶。")), "关于页打赏文案");
  await settings.evaluate(() => document.getElementById("app-toast")?.remove());
  await settings.screenshot({ path: join(SHOTS, "06-about.png"), fullPage: true });

  // 7. 控制台错误
  check(errors.length === 0, `页面无报错${errors.length ? "：" + errors.slice(0, 5).join(" | ") : ""}`);
} catch (e) {
  fail(String(e && e.stack ? e.stack : e));
} finally {
  if (browser) await browser.close();
  server.kill();
}

console.log(failed ? `\n${failed} 项未通过` : "\n全部通过");
process.exit(failed ? 1 : 0);
