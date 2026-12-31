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

if (failed) {
  console.error(`\n${failed} 项未通过`);
  process.exit(1);
}
console.log("\n全部通过");
