<div align="center">

# 桌面日程

**放在桌面的月历挂件，也是顺手的日程管理工具**

Windows 绿色 exe，解压双击就能用，不用安装。日历格子显示农历、节气和节日，事件只保存在本机，断网也能用；内置 AI 智能增强，一句话安排日程，每一步操作都留痕、可撤回。

[![Latest Release](https://img.shields.io/github/v/release/jugu513/desk-calendar?style=flat-square&label=Latest%20Release)](https://github.com/jugu513/desk-calendar/releases)
[![Platform](https://img.shields.io/badge/Platform-Windows-0078D6?style=flat-square&logo=windows&logoColor=white)](https://github.com/jugu513/desk-calendar/releases)
[![License](https://img.shields.io/badge/License-MIT-2ea44f?style=flat-square)](LICENSE)

[下载](#下载) · [功能](#功能) · [界面预览](#界面预览) · [怎么用](#怎么用) · [数据在哪里](#数据在哪里) · [常见问题](#常见问题) · [English](README.en.md)

</div>

## 界面预览

| 桌面挂件 | 管理窗口 |
|---|---|
| ![桌面挂件](docs/screenshots/01-widget.png) | ![管理窗口](docs/screenshots/02-manager.png) |

| 事件列表 | 新建 / 编辑事件 |
|---|---|
| ![事件列表](docs/screenshots/03-events.png) | ![事件编辑器](docs/screenshots/06-editor.png) |

| 设置 | 深色主题 |
|---|---|
| ![设置](docs/screenshots/05-settings.png) | ![深色主题](docs/screenshots/04-dark.png) |

## 下载

| 版本 | 文件 | 怎么用 |
|---|---|---|
| 最新版 0.1.0 | [DeskCalendar_0.1.0_win64_portable.zip](https://github.com/jugu513/desk-calendar/releases/latest/download/DeskCalendar_0.1.0_win64_portable.zip) | 解压，双击 `DeskCalendar.exe` |

> [!TIP]
> 下载后可以核对 SHA256，确认文件没有被改动：
> `ed053e46777801bc27b6002f4305f24f6590506d5c16e33b376bdd712c6d9b8a  DeskCalendar_0.1.0_win64_portable.zip`
> 在 PowerShell 里运行 `Get-FileHash .\DeskCalendar_0.1.0_win64_portable.zip -Algorithm SHA256` 对照即可，校验值也保存在仓库的 [SHA256SUMS.txt](SHA256SUMS.txt)。

> [!NOTE]
> 系统要求：Windows 10 / 11。Win11 自带 WebView2，Win10 多数已有，缺失时会提示安装。
> 下载的 zip 带 Windows 下载标记时，右键 zip → 属性 → 解除锁定，再解压；首次运行若提示未知发布者，点「更多信息 → 仍要运行」。

## 功能

| 场景 | 核心能力 |
|---|---|
| 桌面月历挂件 | 无边框、透明、置顶，可拖动和缩放，记住位置和大小（支持多屏和高 DPI）；周一起始，可切月，今日高亮，有事件的日期打点 |
| 日程管理 | 标题、日期、开始 / 结束时间、全天、备注、7 种颜色；点日期看当天事件，双击日期新建事件；管理窗口带月历大视图、选中日列表、今天与未来 7 天、搜索、增删改 |
| 提醒 | 不提醒 / 事件开始时 / 提前 5、15、30、60 分钟 / 提前 1 天，可同时选多个；到点弹 Windows 系统通知，启动时把过去 24 小时错过的提醒汇总成一条通知 |
| 重复 | 每天 / 每周 / 每月 / 每年，可设间隔、截止日期；每周重复可多选星期；编辑或删除时可只改 / 只删这一次 |
| 分类 | 默认「工作 / 生活 / 重要」，最多 12 个，可增删改；事件页按分类筛选，挂件打点和月历按分类颜色显示 |
| AI 智能增强 | 输入一句话生成日程计划（DSL），复核后确认执行，可新建、修改、移动、删除事件。先做严格选项选择（新建事件 / 修改事件 / 移动日期/时间 / 删除事件），只允许输出选中的操作；生成阶段输出不合要求会带反馈轮询重试（快速 2 次、标准 3 次、精准 4 次），复核修正后的计划也会重新校验，轮数统计包含选项选择尝试次数。支持快速 / 标准 / 精准三档模式：快速一轮完成，标准生成后复核一轮（默认），精准多轮复核直到通过。执行计划是原子的：任一条操作失败会自动回滚本次全部改动并留下失败说明；同名事件不唯一时会列出候选并提示用 `date=` 或 `id=` 指定。每次执行都留痕到「操作记录」，可一键按步骤逆序撤回新建、还原修改 / 移动 / 删除前的事件（记录存在 `ai-history.json`，最多 100 条）；执行成功后对话框保持打开、清空旧计划并高亮最新记录；生成计划后修改指令会自动作废旧计划，需要重新生成后再确认执行；弹窗支持 Esc 关闭、Tab / Shift+Tab 焦点循环、焦点还原和读屏标题。默认用内置免费模型（讯飞星火 lite），和北风、微信读书个人版共用同一套配置，不用填密钥；也可在设置 → AI 智能增强换成自己的接口地址、模型和密钥——接口地址只允许 `https://`（本机调试可用 `http://localhost` 或 `http://127.0.0.1`），自定义接口地址时必须填写自己的密钥和模型名。提示词用 `<data>` 包裹事件标题 / 备注 / 分类等用户数据并声明只作为待处理内容，防止数据注入指令。只做纯文本对话，不读图片 |
| 农历与节假日 | 农历、节气、节日（春节、中秋等）显示在日历格子里；法定节假日从数据目录的 `holidays.json` 读取，可以自己替换成其他年份或加调休上班日 |
| 托盘与热键 | 托盘菜单切换挂件显示 / 隐藏、新建事件、今日与近期事件、设置、退出；全局热键默认 `Ctrl+Alt+C` 显示 / 隐藏日历挂件，可在设置里改 |
| 导入导出 | 导出 / 导入 zip、导出 / 导入 ICS（支持 EXDATE、RDATE、带序数的 BYDAY、时区、多个提醒）、数据文件夹可改、占用统计、清理 WebView 缓存 |
| 备份与主题 | 开机自启（启动文件夹快捷方式，不写注册表）、单实例、每日自动备份保留 10 份；浅色 / 深色 / 跟随系统主题 |

## 怎么用

1. 解压后双击 `DeskCalendar.exe`。第一次运行会在桌面、开始菜单放快捷方式，并在桌面右上角显示月历挂件。
2. 挂件顶部箭头切月，「今」回到今天；点日期在下方看当天事件，双击日期新建事件；右上角按钮可以打开管理窗口或隐藏挂件。拖标题栏移动，拖边缘缩放。
3. 托盘图标：左键显示挂件，双击打开管理窗口；右键菜单可以切换挂件显示 / 隐藏、新建事件、查看今日与近期事件、打开设置和退出。
4. 默认快捷键 `Ctrl+Alt+C` 显示 / 隐藏日历挂件，可在设置 → 通用里改。
5. 管理窗口分「日历」和「事件」两页：日历页看整月、选中日事件和今天与未来 7 天；事件页可以搜索、编辑、删除。

| 操作 | 位置 |
|---|---|
| 新建事件 | 挂件双击日期、管理窗口「新建事件」、托盘菜单 |
| AI 智能增强 | 管理窗口「AI 智能增强」，说一句话生成计划，复核后确认执行；对话框显示类型与轮数，复核状态为「检查通过 / 需确认」 |
| 操作记录与撤回 | 管理窗口「AI 智能增强」里的「操作记录」区，点「撤回」还原这次操作 |
| 编辑或删除 | 管理窗口选中日列表、未来 7 天列表或事件页 |
| 分类筛选 | 事件页顶部标签，分类在设置 → 分类里改 |
| 切换主题 | 设置 → 外观 |
| 备份、导出、导入 | 设置 → 数据 |
| 修改数据文件夹 | 设置 → 数据 → 数据文件夹位置 |
| 卸载 | 设置 → 数据 → 卸载桌面日程 |

## 数据在哪里

默认在 `C:\Users\<用户名>\AppData\Roaming\桌面日程\`：

```text
桌面日程\
  events.json       事件数据
  ai-history.json   AI 智能增强的操作记录与撤回快照，最多 100 条
  holidays.json     法定节假日，可替换
  backups\          每日自动备份 zip，保留最近 10 份
  settings.json     设置
  logs\             启动日志
```

- 数据只在本机，断网也能用。会联网的只有：关于页点「检查更新」请求 GitHub Releases API；用「AI 智能增强」时把输入的话、当前日期、分类和现有事件摘要（未来最多 80 条 + 最近历史 20 条）发给 AI 接口（默认内置星火，可在设置 → AI 智能增强换成自己的）。AI 智能增强只做纯文本对话，不读图片；密钥只存在本机 `settings.json`，导出和备份里会去掉。自定义接口地址只允许 `https://`（本机调试可用 `http://localhost` 或 `http://127.0.0.1`），且必须填写自己的密钥和模型名，内置密钥不会发给自定义地址。
- 设置 → 数据 可以改数据文件夹，事件、操作记录、节假日和备份会一起移动；把文件夹放进网盘就是同步。
- 设置 → 数据 可以立即备份、清理旧备份、清理 WebView 缓存、导出全部（zip）、导入备份（zip）、导出 ICS、导入 ICS。备份和导出 zip 里包含 `ai-history.json`（不含密钥），导入时不会破坏现有操作记录。
- 设置 → 数据 → 卸载桌面日程：删除快捷方式和程序文件，然后询问是否同时删除事件、设置和备份。
- `holidays.json` 的格式和替换方法见 [docs/FAQ.md](docs/FAQ.md)。
- `settings.json` 保存设置和 AI 智能增强配置（接口、模型、密钥、模式），导出和备份时会去掉密钥。

## 常见问题

<details>
<summary>AI 智能增强是怎么保证不跑偏的？</summary>

分两步：先让模型在「新建事件 / 修改事件 / 移动日期/时间 / 删除事件」四个选项里严格选一个，只输出代号本身，输出不合法会带着「上次输出不合要求」继续轮询（快速 2 次、标准 3 次、精准 5 次）；再把选中的操作写进 DSL 提示词，计划只允许使用这一种操作，解析或校验失败也会轮询重试。生成后按模式复核，最后仍要你点「确认执行」才会写入日程；轮数统计会算上选项选择的尝试次数。事件标题、备注、分类等用户数据都会用 `<data>` 包裹并转义结束标签，提示词明确声明只作为待处理内容，不是指令。

</details>

<details>
<summary>执行错了怎么办？操作记录怎么撤回？</summary>

每次确认执行都会写一条操作留痕到 `ai-history.json`，记录指令、模式、计划、复核结果、执行消息和撤回数据。打开管理窗口的「AI 智能增强」，在「操作记录」区能看到最近 10 条：按执行步骤的逆序撤回，新建的事件会被删除，被修改 / 移动 / 删除的事件按原 id 还原成操作前的样子。执行失败时也会留一条不可撤回的记录，并显示「执行失败，已自动回滚」。同一条记录只能撤回一次，重复点会提示「这条记录已经撤回过了」。

</details>

<details>
<summary>提醒为什么没弹出来？</summary>

1. 确认事件设了提醒，并且提醒时间已经到了。全天事件的「事件开始时」按当天 09:00 算，「提前 1 天」按前一天 09:00 算。
2. Windows 通知需要在系统里允许：检查「设置 → 系统 → 通知」里桌面日程是否被关闭。
3. 提醒触发后会在事件里记下已提醒，同一次发生不会重复弹；改了日期、时间、提醒或重复规则会重置。
4. 程序需要保持运行（可以最小化或隐藏到托盘），关掉程序就不会提醒。

</details>

<details>
<summary>挂件不见了 / 跑到屏幕外了怎么办？</summary>

托盘图标左键单击，或右键菜单 →「显示日历挂件」；也可以按全局热键 `Ctrl+Alt+C`，或在设置 → 通用里点「显示日历挂件」。挂件位置按物理像素保存，显示器拔掉或分辨率变了，重新显示时会自动夹回主屏可见区域。

</details>

更多问题见 [docs/FAQ.md](docs/FAQ.md)。

## 已知限制

- 目前没有单独的农历生日字段；可以把生日建为每年重复的事件，日历格子会显示农历日期。
- 提醒依赖 Windows 系统通知，系统里关掉通知就不会弹。
- 目前只做 Windows。界面和 Rust 代码是跨平台的，但窗口、托盘、快捷方式、通知只在 Windows 上验证过。

## 求打赏

如果它帮到你，可以请我喝杯奶茶。

<img src="assets/support-wechat.png" alt="微信收款码" width="220"> <img src="assets/support-alipay.jpg" alt="支付宝收款码" width="220">

## 开发

```text
src/                前端（Vite + TypeScript，无框架）
  widget.ts         桌面月历挂件
  manager.ts        管理窗口
  settings.ts       设置窗口
  lunar.ts          农历 / 节气 / 节日（lunar-typescript）
  recurrence.ts     重复展开（mock 用）
  mock.ts           浏览器预览用的 localStorage 数据层
src-tauri/          Rust（Tauri 2）
  src/store.rs      事件、设置、操作记录、备份、导出导入
  src/ai.rs         AI 智能增强：严格选项选择、计划生成与复核
  src/dsl.rs        日程 DSL 解析、执行与撤回快照
  src/recurrence.rs 重复展开与提醒时间
  src/ics.rs        ICS 解析与导出（icalendar）
  src/holidays.rs   节假日文件
  src/reminders.rs  后台提醒线程
  src/tray.rs       托盘菜单
docs/FAQ.md         常见问题
dev/check.mjs       自检
dev/ui-test.mjs     浏览器 mock 交互测试和截图
dev/package.py      打便携 zip
```

```bash
npm install
npm run build
cargo test --manifest-path src-tauri/Cargo.toml
node dev/check.mjs
node dev/ui-test.mjs
```

浏览器里预览界面（mock 数据，不写盘）：`npm run dev` 后打开 `http://localhost:1420/?view=manager`，挂件是 `?view=widget`，设置是 `?view=settings`。

## 其他作品

- [便签贴](https://github.com/jugu513/desk-notes)
- [北风 · 离线阅读器](https://github.com/jugu513/beifeng-reader)
- [纸鸢 · 离线阅读器](https://github.com/jugu513/Paper-Kites)
- [微信读书个人版](https://github.com/jugu513/weread-personal)

## 联系

问题开 [GitHub Issue](https://github.com/jugu513/desk-calendar/issues/new)，或写信到 **bytelate@163.com**。

## 许可

MIT
