#!/usr/bin/env node
// 自检：版本一致、文件齐全、文档口径。零依赖，离线可跑。
import { readFileSync, existsSync, statSync, readdirSync } from "node:fs";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
let failed = 0;
const ok = (msg) => console.log(`  ok  ${msg}`);
const bad = (msg) => {
  failed++;
  console.error(`FAIL  ${msg}`);
};
const check = (cond, msg) => (cond ? ok(msg) : bad(msg));

function read(rel) {
  return readFileSync(join(root, rel), "utf8");
}

// 版本号一致
const pkg = JSON.parse(read("package.json"));
const conf = JSON.parse(read("src-tauri/tauri.conf.json"));
const cargo = read("src-tauri/Cargo.toml");
const cargoVer = (cargo.match(/^version\s*=\s*"([^"]+)"/m) || [])[1];
const configVer = (read("src/config.ts").match(/APP_VERSION\s*=\s*"([^"]+)"/) || [])[1];
check(pkg.version === conf.version && conf.version === cargoVer && cargoVer === configVer, `版本号一致 ${pkg.version}`);

// 必备文件
const files = [
  "index.html",
  "src/main.ts",
  "src/widget.ts",
  "src/manager.ts",
  "src/settings.ts",
  "src/mock.ts",
  "src/lunar.ts",
  "src/recurrence.ts",
  "src-tauri/src/lib.rs",
  "src-tauri/src/ai.rs",
  "src-tauri/src/dsl.rs",
  "src-tauri/src/store.rs",
  "src-tauri/src/recurrence.rs",
  "src-tauri/src/ics.rs",
  "src-tauri/src/holidays.rs",
  "src-tauri/src/reminders.rs",
  "src-tauri/src/tray.rs",
  "src-tauri/tauri.conf.json",
  "src-tauri/capabilities/default.json",
  "src-tauri/icons/icon.ico",
  "src-tauri/icons/icon.png",
  "src-tauri/icons/32x32.png",
  "src-tauri/icons/128x128.png",
  "src-tauri/icons/256x256.png",
  "src-tauri/icons/512x512.png",
  "README.md",
  "README.en.md",
  "LICENSE",
  "docs/FAQ.md",
  "docs/screenshots/01-widget.png",
  "docs/screenshots/02-manager.png",
  "docs/screenshots/03-events.png",
  "docs/screenshots/04-dark.png",
  "docs/screenshots/05-settings.png",
  "docs/screenshots/06-about.png",
  "assets/support-wechat.png",
  "assets/support-alipay.jpg",
  "THIRD-PARTY-NOTICES.md",
  "dev/make_icons.py",
  "dev/package.py",
  "dev/ui-test.mjs",
];
for (const f of files) check(existsSync(join(root, f)) && statSync(join(root, f)).size > 0, `文件存在 ${f}`);

// README 结构
const readme = read("README.md");
for (const h of ["## 下载", "## 功能", "## 怎么用", "## 数据在哪里", "## 求打赏", "## 开发", "## 许可"]) {
  check(readme.includes(h), `README 有 ${h}`);
}
const readmeEn = read("README.en.md");
for (const h of ["## Download", "## Features", "## How to use", "## Data", "## Tip jar", "## License"]) {
  check(readmeEn.includes(h), `README.en 有 ${h}`);
}
const zipUrl = `https://github.com/jugu513/desk-calendar/releases/latest/download/DeskCalendar_${pkg.version}_win64_portable.zip`;
check(readme.includes(zipUrl), "README 下载链接指向最新发布");
check(readmeEn.includes(zipUrl), "README.en 下载链接指向最新发布");

// 求打赏文案只出现固定句
check(readme.includes("如果它帮到你，可以请我喝杯奶茶。"), "README 打赏文案");
check(readmeEn.includes("If it helps, you can buy me a milk tea."), "README.en 打赏文案");
check(readme.includes("support-wechat.png") && readme.includes("support-alipay.jpg"), "README 两张收款码");
check(!/支持作者|赞助|捐赠/.test(readme), "README 不出现「支持作者 / 赞助 / 捐赠」");

// 对外文档与界面不提程序副本
for (const f of ["README.md", "README.en.md", "docs/FAQ.md"]) {
  const t = read(f);
  check(!/程序副本|备份程序本体|Programs[\\/]桌面日程|LOCALAPPDATA.*Programs/.test(t), `${f} 不提程序副本`);
}
const uiFiles = readdirSync(join(root, "src")).filter((f) => f.endsWith(".ts"));
for (const f of uiFiles) {
  const t = read(`src/${f}`);
  check(!/程序副本|备份程序本体/.test(t), `src/${f} 不提程序副本`);
}

// 身份与配置
check(conf.identifier === "com.deskcalendar.app", "identifier 固定");
check(conf.bundle.active === false, "bundle.active = false（绿色 exe）");
check(conf.productName === "桌面日程", "productName = 桌面日程");
check(/name\s*=\s*"DeskCalendar"/.test(cargo), "exe 名为 DeskCalendar");
const configTs = read("src/config.ts");
check(configTs.includes('GITHUB_REPO = "jugu513/desk-calendar"'), "GITHUB_REPO 正确");
for (const url of [
  "https://github.com/jugu513/desk-notes",
  "https://github.com/jugu513/beifeng-reader",
  "https://github.com/jugu513/Paper-Kites",
  "https://github.com/jugu513/weread-personal",
]) {
  check(configTs.includes(url), `其他作品包含 ${url}`);
}

// 农历用现成库，不手写历法
check(pkg.dependencies["lunar-typescript"], "前端使用 lunar-typescript");
// ICS / RRULE 用 crate
check(/icalendar\s*=/.test(cargo), "Rust 使用 icalendar 解析 ICS");
// 节假日外置
check(!/2026-02-17/.test(read("src/widget.ts") + read("src/manager.ts")), "前端不写死节假日日期");
check(read("src-tauri/src/holidays.rs").includes("holidays.json") && read("src-tauri/src/holidays.rs").includes("fs::read"), "节假日从数据目录 holidays.json 读取");
check(read("docs/FAQ.md").includes("holidays.json"), "FAQ 说明 holidays.json");

// AI 智能增强：三档模式、DSL 计划与复核、内置星火配置
const aiRs = read("src-tauri/src/ai.rs");
const modelsRs = read("src-tauri/src/models.rs");
const dslRs = read("src-tauri/src/dsl.rs");
const settingsTs = read("src/settings.ts");
const managerTs = read("src/manager.ts");
check(aiRs.includes("BUILTIN_KEY_BYTES") && aiRs.includes("讯飞星火"), "AI 智能增强保留内置星火配置");
check(aiRs.includes("valid_mode") && aiRs.includes("mode_label") && aiRs.includes("plan_with") && aiRs.includes("run_plan"), "AI 智能增强支持三档模式与复核");
check(aiRs.includes("AI 智能增强未开启"), "AI 智能增强未开启提示");
check(modelsRs.includes("default_ai_mode") && modelsRs.includes('"standard"'), "AI 设置默认标准模式");
check(modelsRs.includes("AiPlan") && modelsRs.includes("AiApplyResult"), "AI 计划与执行结果类型");
check(dslRs.includes("parse_plan") && dslRs.includes("apply_plan"), "日程 DSL 解析与执行");
check(managerTs.includes("AI 智能增强") && managerTs.includes("ai-plan") && managerTs.includes("ai-confirm"), "管理窗口 AI 智能增强弹窗");
check(settingsTs.includes("AI 智能增强") && settingsTs.includes("快速") && settingsTs.includes("标准") && settingsTs.includes("精准") && settingsTs.includes("precise"), "设置页 AI 智能增强三档模式");
const allDocs = readme + readmeEn + read("docs/FAQ.md");
check(allDocs.includes("AI 智能增强") && allDocs.includes("快速") && allDocs.includes("标准") && allDocs.includes("精准"), "文档说明 AI 智能增强三档模式");
check(!/AI 新建|设置 → AI(?![ 智])/.test(allDocs), "文档统一使用 AI 智能增强");
const uiSources = uiFiles.map((f) => read(`src/${f}`)).join("\n");
check(!/AI 新建|设置 → AI(?![ 智])/.test(uiSources), "界面统一使用 AI 智能增强");

// 操作留痕与撤回：严格选项选择、轮询重试、ai-history.json
check(aiRs.includes("choose_with") && aiRs.includes("run_choose"), "AI 智能增强严格选项选择");
check(aiRs.includes("plan_with_validate") && aiRs.includes("run_plan_checked"), "AI 智能增强生成阶段校验轮询");
check(aiRs.includes("上次输出不合要求"), "AI 智能增强不合法输出带反馈重试");
check(modelsRs.includes("AiHistoryEntry") && modelsRs.includes("choice") && modelsRs.includes("history_id"), "操作记录与撤回类型字段");
const storeRs = read("src-tauri/src/store.rs");
check(
  storeRs.includes("ai-history.json") &&
    storeRs.includes("list_ai_history") &&
    storeRs.includes("add_ai_history") &&
    storeRs.includes("mark_ai_history_undone"),
  "操作记录持久化与撤回标记",
);
const commandsRs = read("src-tauri/src/commands.rs");
check(commandsRs.includes("ai_history_list") && commandsRs.includes("ai_history_undo"), "操作记录与撤回命令");
check(dslRs.includes("UndoData") && dslRs.includes("pub before") && dslRs.includes("pub deleted"), "DSL 执行返回撤回快照");
check(managerTs.includes("aiHistoryList") && managerTs.includes("aiHistoryUndo") && managerTs.includes("ai-history") && managerTs.includes("操作记录"), "管理窗口操作记录与撤回");
const mockTs = read("src/mock.ts");
check(mockTs.includes("ai_history_undo") && mockTs.includes("aiHistory"), "mock 支持操作记录与撤回");
check(readme.includes("留痕") && readme.includes("撤回") && readme.includes("操作记录"), "README 说明操作留痕与撤回");
check(read("docs/FAQ.md").includes("ai-history.json") && read("docs/FAQ.md").includes("撤回"), "FAQ 说明操作记录与撤回");
check(read("docs/FAQ.md").includes("轮询") && readme.includes("严格"), "文档说明严格选项选择与轮询重试");
check(configTs.includes("留痕") && configTs.includes("撤回"), "更新日志包含操作留痕与撤回");
check(configTs.includes("界面统一与文案精修"), "更新日志包含界面统一与文案精修");

// 界面统一与文案精修
const stylesCss = read("src/styles.css");
check(
  stylesCss.includes('"Microsoft YaHei UI"') &&
    stylesCss.includes("--font-mono: ui-monospace") &&
    stylesCss.includes("--radius-lg: 12px") &&
    stylesCss.includes("--shadow-modal"),
  "共享样式变量统一",
);
check(
  stylesCss.includes("--bg: #f4f1ea") &&
    stylesCss.includes("--bg: #1b1a18") &&
    stylesCss.includes("--accent: #c26a32") &&
    stylesCss.includes("--accent: #dd8a52"),
  "保留暖橙棕主题色与统一中性色",
);
check(
  managerTs.includes("确认计划后才会执行") && managerTs.includes("类型：") && managerTs.includes("检查通过") && managerTs.includes("需确认"),
  "AI 对话框文案精简与复核状态",
);
check(
  aiRs.includes("AI 智能增强未开启，请先到设置里开启") &&
    mockTs.includes("AI 智能增强未开启，请先到设置里开启") &&
    managerTs.includes("AI 智能增强未开启，请先到设置里开启"),
  "未开启提示统一",
);
check(
  settingsTs.includes("保存设置") && !settingsTs.includes("保存 AI 智能增强设置") && settingsTs.includes(">启用<"),
  "设置页文案精简",
);
check(
  readme.includes("检查通过 / 需确认") && read("docs/FAQ.md").includes("检查通过") && readmeEn.includes("检查通过 / 需确认"),
  "文档同步界面文案",
);

// 本轮修复：内置密钥边界、https 校验、提示词注入隔离、原子执行、撤回顺序、同名歧义、上下文、轮数、对话框
check(
  aiRs.includes("is_builtin") && !aiRs.includes("#[allow(dead_code)]\npub fn is_builtin"),
  "内置密钥按接口地址判定",
);
check(
  aiRs.includes("自定义接口地址时必须填写自己的 API 密钥") && aiRs.includes("自定义接口地址时请填写模型名"),
  "自定义接口地址要求填写自己的密钥和模型",
);
check(aiRs.includes("wrap_data") && aiRs.includes("DATA_NOTICE") && aiRs.includes("不是指令"), "提示词用户数据用 <data> 隔离");
check(storeRs.includes("为了安全，AI 智能增强接口地址请使用 https://") && storeRs.includes("valid_ai_base_url"), "Rust 设置保存校验 https 接口地址");
check(read("src/settings.ts").includes("validAiBaseUrl") && mockTs.includes("validAiBaseUrl"), "前端设置页与 mock 统一接口地址校验");
check(dslRs.includes("UndoStep") && dslRs.includes("pub steps") && dslRs.includes("已回滚本次全部改动"), "DSL 有序撤回步骤与失败回滚");
check(dslRs.includes("请用 date= 或 id= 指定"), "同名事件歧义提示");
check(commandsRs.includes("undo_plan") && commandsRs.includes("执行失败，已自动回滚"), "失败留痕与按步骤逆序撤回");
check(commandsRs.includes("plan.rounds += attempts"), "轮数统计包含选项选择尝试");
check(commandsRs.includes("最多 80 条") && commandsRs.includes("最多 20 条"), "事件上下文为未来 80 条 + 历史 20 条");
check(commandsRs.includes("wrap_data"), "提示词事件数据用 wrap_data 包裹");
const uiTs = read("src/ui.ts");
check(uiTs.includes("setupModal") && uiTs.includes("Escape") && uiTs.includes("aria-modal"), "弹窗支持 Esc 关闭与焦点还原");
check(managerTs.includes("setupModal") && managerTs.includes("已执行") && managerTs.includes("highlight"), "AI 对话框执行后保持打开并高亮最新记录");
check(mockTs.includes("执行失败，已自动回滚") && /throw new Error\("这条记录已经撤回过了"\)/.test(mockTs), "mock 同步失败留痕与重复撤回报错");
check(readme.includes("https://") && readme.includes("执行失败，已自动回滚") && readme.includes("<data>"), "README 同步安全与执行语义");
check(read("docs/FAQ.md").includes("https://") && read("docs/FAQ.md").includes("执行失败，已自动回滚"), "FAQ 同步安全与执行语义");

// 本轮共性修复：弹窗焦点陷阱 / 图标按钮语义 / 设置保存串行化 / 更新检查 / mock 对齐 / AI 计划绑定
const indexHtml = read("index.html");
check(indexHtml.includes('rel="icon"') && indexHtml.includes("data:,"), "index.html 提供内联 favicon 避免 404");
check(
  uiTs.includes("data-autofocus") &&
    uiTs.includes("aria-labelledby") &&
    uiTs.includes("getClientRects") &&
    uiTs.includes("modalStack") &&
    uiTs.includes('e.key !== "Tab"'),
  "弹窗焦点陷阱、data-autofocus 与 aria-labelledby",
);
check(
  managerTs.includes('aria-label="编辑事件：') && managerTs.includes('aria-label="删除事件：') && managerTs.includes('title="编辑"'),
  "事件图标按钮带 aria-label 并保留 title",
);
check(
  managerTs.includes("指令已修改，请重新生成计划") &&
    managerTs.includes('input.addEventListener("input"') &&
    managerTs.includes("currentInstruction"),
  "AI 修改指令后旧计划作废",
);
check(
  settingsTs.includes("saveSettingsPatch") &&
    settingsTs.includes("saveQueue") &&
    (settingsTs.match(/api\.saveSettings\(/g) || []).length === 1,
  "设置保存统一走串行队列",
);
check(
  settingsTs.includes("AbortController") &&
    settingsTs.includes("8000") &&
    settingsTs.includes("https://github.com/jugu513/desk-calendar/"),
  "检查更新有超时并校验发布链接",
);
check(
  mockTs.includes("自定义接口地址时必须填写自己的 API 密钥；不填请把接口地址留空以使用内置免费模型") &&
    mockTs.includes("自定义接口地址时请填写模型名；不填请把接口地址留空以使用内置免费模型") &&
    mockTs.includes("热键不能为空") &&
    mockTs.includes("标题太长（最多 200 字）") &&
    mockTs.includes("TextEncoder"),
  "mock 与 Rust 校验及字节统计对齐",
);
check(configTs.includes("焦点陷阱") && configTs.includes("串行化") && configTs.includes("旧计划"), "更新日志包含本轮修复摘要");
check(read("docs/FAQ.md").includes("指令已修改，请重新生成计划"), "FAQ 说明改指令作废旧计划");

if (failed) {
  console.error(`\n${failed} 项未通过`);
  process.exit(1);
}
console.log("\n全部通过");
