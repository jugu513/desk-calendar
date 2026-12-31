#!/usr/bin/env node
// 浏览器 mock 交互测试：先 npm run build，再跑本脚本。
import { spawn } from "node:child_process";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { mkdirSync } from "node:fs";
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

  // 1. 管理窗口：月历、选中日事件、未来 7 天、农历
  check((await page.locator(".cal-grid .cal-cell").count()) === 42, "管理窗口渲染 6x7 月历格子");
  check((await page.locator(".cal-cell.today").count()) === 1, "今日高亮");
  check((await page.locator(".day-list .day-item").count()) >= 2, "选中日显示今日事件");
  check((await page.locator(".cal-lunar").allTextContents()).some((t) => t.trim().length > 0), "月历格子显示农历 / 节气 / 节日");
  check((await page.locator(".up-item").count()) >= 3, "今天与未来 7 天列表有事件");
  check((await page.locator(".cal-ev").count()) >= 1, "月历格子显示事件");
  await page.evaluate(() => document.getElementById("app-toast")?.remove());
  await page.screenshot({ path: join(SHOTS, "02-manager.png") });

  // 管理窗口双击日期新建事件
  await page.dblclick(`.cal-cell[data-date="${localDate(2)}"]`);
  await page.waitForSelector(".modal-form");
  check((await page.locator(".in-date").inputValue()) === localDate(2), "管理窗口双击日期新建事件并预填日期");
  await page.click('.modal-form [data-v="cancel"]');
  await page.waitForSelector(".modal-form", { state: "detached" });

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
  await page.fill("#event-search", "评审");
  await page.waitForTimeout(450);
  check((await page.locator(".ev-item").count()) === 1, "搜索命中 1 个事件");
  check((await page.locator(".ev-item strong").first().textContent()) === "项目评审", "搜索结果正确");
  await page.evaluate(() => document.getElementById("app-toast")?.remove());
  await page.screenshot({ path: join(SHOTS, "03-events.png") });
  await page.fill("#event-search", "");
  await page.waitForTimeout(450);
  check((await page.locator(".ev-item").count()) === allCount, "清空搜索恢复全部事件");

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

  // AI 智能增强：严格选型 → 生成计划 → 复核授权 → 确认执行 → 操作记录 → 撤回
  await page.click('[data-act="ai-new"]');
  await page.waitForSelector(".ai-modal");
  check((await page.locator(".ai-modal h3").textContent()).includes("AI 智能增强"), "AI 智能增强弹窗标题");
  check((await page.locator(".ai-modal").textContent()).includes("标准"), "AI 智能增强弹窗显示当前模式");
  await page.fill(".in-ai-text", "明天下午3点开会 1小时，提前15分钟提醒");
  await page.click('.ai-modal [data-v="go"]');
  await page.waitForSelector(".ai-plan:not(.hidden)");
  const planText = await page.locator(".ai-plan").textContent();
  check(planText.includes("create"), "AI 智能增强生成 DSL 计划");
  check(planText.includes("开会") && planText.includes(localDate(1)) && planText.includes("15:00") && planText.includes("16:00"), "AI 智能增强计划包含标题 / 日期 / 时间");
  check(planText.includes("remind=15"), "AI 智能增强计划包含提醒");
  const choiceText = await page.locator(".ai-choice").textContent();
  check(choiceText.includes("AI 判定：新建事件") && /共 \d+ 轮/.test(choiceText), "AI 智能增强显示判定与轮数");
  const reviewText = await page.locator(".ai-review").textContent();
  check(reviewText.includes("已授权") || reviewText.includes("待确认"), "AI 智能增强显示复核结果");
  await page.click(".ai-confirm");
  await page.waitForSelector(".ai-modal", { state: "detached" });
  await page.waitForTimeout(400);
  const aiEvent = await page.evaluate(() => JSON.parse(localStorage.getItem("deskcalendar-mock-v1")).events.find((e) => e.title === "开会"));
  check(!!aiEvent && aiEvent.date === localDate(1) && aiEvent.start_time === "15:00" && aiEvent.end_time === "16:00", "AI 智能增强确认执行写入事件");
  check(!!aiEvent && Array.isArray(aiEvent.reminders) && aiEvent.reminders.includes(15), "AI 智能增强确认执行保存提醒");
  check((await page.locator(".ev-item").allTextContents()).some((t) => t.includes("开会")), "AI 智能增强执行后事件列表出现新事件");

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
  check(movePlan.includes("move"), "AI 智能增强移动类需求生成 move 计划");
  check((await page.locator(".ai-choice").textContent()).includes("AI 判定：移动日期/时间"), "AI 智能增强移动类需求严格选型");
  await page.click(".ai-confirm");
  await page.waitForSelector(".ai-modal", { state: "detached" });
  await page.waitForTimeout(400);
  const movedEv = await page.evaluate(() => JSON.parse(localStorage.getItem("deskcalendar-mock-v1")).events.find((e) => e.title === "项目评审"));
  check(!!movedEv && movedEv.date === localDate(2) && movedEv.start_time === "16:00", "AI 智能增强移动事件生效");
  await page.click('[data-act="ai-new"]');
  await page.waitForSelector(".ai-modal");
  await page.waitForSelector(".ai-history-item");
  await page.locator(".ai-history-item .ai-undo").first().click();
  await page.waitForTimeout(500);
  const restoredEv = await page.evaluate(() => JSON.parse(localStorage.getItem("deskcalendar-mock-v1")).events.find((e) => e.title === "项目评审"));
  check(!!restoredEv && restoredEv.date === localDate(1) && restoredEv.start_time === "14:00", "撤回后还原移动前的事件");
  await page.click('.ai-modal [data-v="cancel"]');
  await page.waitForSelector(".ai-modal", { state: "detached" });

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

  // 截图（浅色 + 暖纸底色）
  await widget.evaluate(() => {
    document.body.style.background = "#e9e2d4";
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
  check((await settings.locator('.tab[data-tab="ai"]').textContent()).includes("AI 智能增强"), "设置页签为 AI 智能增强");
  check((await settings.locator(".card h2").first().textContent()).includes("AI 智能增强"), "设置页标题为 AI 智能增强");
  check((await settings.locator(".mode-opt").count()) === 3, "AI 智能增强提供三档模式");
  await settings.click('.mode-opt[data-mode="precise"]');
  await settings.click('[data-act="save-ai"]');
  await settings.waitForTimeout(300);
  check((await settings.evaluate(() => JSON.parse(localStorage.getItem("deskcalendar-mock-v1")).settings.ai.mode)) === "precise", "AI 智能增强切换到精准模式并保存");
  await settings.click('.mode-opt[data-mode="standard"]');
  await settings.click('[data-act="save-ai"]');
  await settings.waitForTimeout(300);
  check((await settings.evaluate(() => JSON.parse(localStorage.getItem("deskcalendar-mock-v1")).settings.ai.mode)) === "standard", "AI 智能增强切回标准模式");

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
