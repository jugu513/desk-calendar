# 桌面日程

放在桌面的月历挂件和事件管理工具，Windows 绿色 exe，解压双击就能用，不用安装。日历格子显示农历、节气和节日，事件保存在本机，断网也能用。

[English](README.en.md) · [Releases](https://github.com/jugu513/desk-calendar/releases)

![桌面日程管理窗口](docs/screenshots/02-manager.png)

## 下载

| 版本 | 文件 | 怎么用 |
|---|---|---|
| 最新版 | [DeskCalendar_0.1.0_win64_portable.zip](https://github.com/jugu513/desk-calendar/releases/latest/download/DeskCalendar_0.1.0_win64_portable.zip) | 解压，双击 `DeskCalendar.exe` |

系统要求：Windows 10 / 11。Win11 自带 WebView2，Win10 多数已有；缺失时会提示安装。

下载的 zip 带 Windows 下载标记时，右键 zip → 属性 → 解除锁定，再解压；首次运行若提示未知发布者，点「更多信息 → 仍要运行」。

## 功能

- 桌面月历挂件：无边框、透明、置顶，可拖动和缩放，记住位置和大小（支持多屏和高 DPI）
- 周一起始，可切月，今日高亮，有事件的日期打点；点日期在挂件下方看当天事件，双击日期新建事件
- 事件管理：标题、日期、开始 / 结束时间、全天、备注、7 种颜色
- 提醒：不提醒 / 事件开始时 / 提前 5、15、30、60 分钟 / 提前 1 天，可同时选多个提醒；到点弹 Windows 系统通知，启动时把过去 24 小时错过的提醒汇总成一条通知
- 重复：每天 / 每周 / 每月 / 每年，可设间隔、截止日期；每周重复可以多选星期；编辑或删除时可只改 / 只删这一次
- 事件分类：默认「工作 / 生活 / 重要」，最多 12 个，可增删改；事件按分类筛选，挂件打点和月历按分类颜色显示
- AI 智能增强：在管理窗口输入一句话（如「明天下午3点开会 1小时，提前15分钟提醒」），AI 智能增强生成日程计划（DSL），经复核授权后确认执行，可新建、修改、移动、删除事件。支持快速 / 标准 / 精准三档模式：快速一轮完成，标准生成后复核一轮（默认），精准多轮复核直到通过。默认用内置免费模型（讯飞星火 lite），和北风、微信读书个人版共用同一套配置，不用填密钥；也可在设置 → AI 智能增强换成自己的接口地址、模型和密钥。只做纯文本对话，不读图片
- 管理窗口：月历大视图、选中日事件列表、今天与未来 7 天、搜索、增删改
- 农历、节气、节日（春节、中秋等）显示在日历格子里
- 法定节假日从数据目录的 `holidays.json` 读取，可以自己替换成其他年份或加调休上班日
- 托盘菜单：切换挂件显示 / 隐藏、新建事件、今日与近期事件、设置、退出
- 全局热键：默认 `Ctrl+Alt+C` 显示 / 隐藏日历挂件，可在设置里改
- 开机自启（启动文件夹快捷方式，不写注册表）、单实例、每日自动备份保留 10 份
- 导出 / 导入 zip、导出 / 导入 ICS（支持 EXDATE、RDATE、带序数的 BYDAY、时区、多个提醒）、数据文件夹可改、占用统计、清理 WebView 缓存
- 主题：浅色 / 深色 / 跟随系统

| 挂件 | 事件列表 |
|---|---|
| ![挂件](docs/screenshots/01-widget.png) | ![事件列表](docs/screenshots/03-events.png) |

| 设置 | 深色主题 |
|---|---|
| ![设置](docs/screenshots/05-settings.png) | ![深色主题](docs/screenshots/04-dark.png) |

## 怎么用

1. 解压后双击 `DeskCalendar.exe`。第一次运行会在桌面、开始菜单放快捷方式，并在桌面右上角显示月历挂件。
2. 挂件顶部箭头切月，「今」回到今天；点日期在下方看当天事件，双击日期新建事件；右上角按钮可以打开管理窗口或隐藏挂件。拖标题栏移动，拖边缘缩放。
3. 托盘图标：左键显示挂件，双击打开管理窗口；右键菜单可以切换挂件显示 / 隐藏、新建事件、查看今日与近期事件、打开设置和退出。
4. 默认快捷键 `Ctrl+Alt+C` 显示 / 隐藏日历挂件，可在设置 → 通用里改。
5. 管理窗口分「日历」和「事件」两页：日历页看整月、选中日事件和今天与未来 7 天；事件页可以搜索、编辑、删除。

| 操作 | 位置 |
|---|---|
| 新建事件 | 挂件双击日期、管理窗口「新建事件」、托盘菜单 |
| AI 智能增强 | 管理窗口「AI 智能增强」，说一句话生成计划，复核授权后确认执行 |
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
  holidays.json     法定节假日，可替换
  backups\          每日自动备份 zip，保留最近 10 份
  settings.json     设置
  logs\             启动日志
```

- 数据只在本机，断网也能用。会联网的只有：关于页点「检查更新」请求 GitHub Releases API；用「AI 智能增强」时把输入的话、当前日期、分类和现有事件摘要发给 AI 接口（默认内置星火，可在设置 → AI 智能增强换成自己的）。AI 智能增强只做纯文本对话，不读图片；密钥只存在本机 `settings.json`，导出和备份里会去掉。
- 设置 → 数据 可以改数据文件夹，事件、节假日和备份会一起移动；把文件夹放进网盘就是同步。
- 设置 → 数据 可以立即备份、清理旧备份、清理 WebView 缓存、导出全部（zip）、导入备份（zip）、导出 ICS、导入 ICS。
- 设置 → 数据 → 卸载桌面日程：删除快捷方式和程序文件，然后询问是否同时删除事件、设置和备份。
- `holidays.json` 的格式和替换方法见 [docs/FAQ.md](docs/FAQ.md)。
- `settings.json` 保存设置和 AI 智能增强配置（接口、模型、密钥、模式），导出和备份时会去掉密钥。

## 已知限制

- 目前没有单独的农历生日字段；可以把生日建为每年重复的事件，日历格子会显示农历日期。
- 提醒依赖 Windows 系统通知，系统里关掉通知就不会弹。
- 目前只做 Windows。界面和 Rust 代码是跨平台的，但窗口、托盘、快捷方式、通知只在 Windows 上验证过。

更多见 [docs/FAQ.md](docs/FAQ.md)。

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
  src/store.rs      事件、设置、备份、导出导入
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
