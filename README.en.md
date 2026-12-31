# DeskCalendar

A desktop month calendar widget and event manager for Windows. Portable exe, no installer. The calendar grid shows lunar dates, solar terms and festivals; events are stored locally and work offline.

[中文](README.md) · [Releases](https://github.com/jugu513/desk-calendar/releases)

![Manager](docs/screenshots/02-manager.png)

## Download

| Version | File | How |
|---|---|---|
| Latest | [DeskCalendar_0.1.0_win64_portable.zip](https://github.com/jugu513/desk-calendar/releases/latest/download/DeskCalendar_0.1.0_win64_portable.zip) | Unzip, double-click `DeskCalendar.exe` |

Requires Windows 10 / 11 with WebView2 (built into Windows 11, present on most Windows 10).

## Features

- Desktop month calendar widget: borderless, transparent, always on top; drag and resize; remembers position and size (multi-monitor and high DPI aware)
- Weeks start on Monday; switch months; today highlighted; dots on days with events; click a date to see that day below, double-click a date to create an event
- Events: title, date, start / end time, all-day, notes, 7 colors
- Reminders: none / at start / 5, 15, 30, 60 minutes before / 1 day before; multiple reminders per event; Windows notifications, plus one summary notification for reminders missed in the last 24 hours at startup
- Repeat: daily / weekly / monthly / yearly with interval and end date; weekly repeat can select multiple weekdays; edit or delete a single occurrence or the whole series
- Categories: default Work / Life / Important, up to 12, editable; filter events by category, category colors on widget dots and month cells
- AI 智能增强 (AI enhancement): describe it in one sentence (e.g. "明天下午3点开会 1小时，提前15分钟提醒") and AI 智能增强 generates a DSL plan, reviews it, and executes it after you confirm; it can create, update, move and delete events. Three modes: Fast / Standard / Precise (快速 / 标准 / 精准) — Fast completes in one round, Standard generates then reviews once (default), Precise reviews in multiple rounds until approved. Uses the built-in free model (iFlytek Spark lite) shared with Beifeng Reader and WeRead Personal; you can fill in your own base URL / model / key in Settings → AI 智能增强. Text-only, no images
- Manager window: large month view, selected-day list, today and next 7 days, search, create / edit / delete
- Lunar dates, solar terms and festivals in the calendar grid
- Chinese statutory holidays are read from `holidays.json` in the data folder and can be replaced
- Tray menu: toggle widget, new event, today and upcoming events, settings, quit
- Global hotkey: `Ctrl+Alt+C` shows / hides the widget by default, changeable in Settings
- Autostart via Startup folder shortcut (no registry), single instance, daily backup keeping 10 copies
- Zip export / import, ICS export / import (EXDATE, RDATE, ordinal BYDAY, timezones, multiple alarms), movable data folder, storage usage, clear WebView cache
- Light / dark / system theme

| Widget | Events |
|---|---|
| ![Widget](docs/screenshots/01-widget.png) | ![Events](docs/screenshots/03-events.png) |

## How to use

1. Unzip and run `DeskCalendar.exe`. First run creates desktop and Start Menu shortcuts and shows the calendar widget in the top-right corner.
2. Widget: arrows switch months, the small button returns to today; click a date to see its events below; double-click a date to create an event; drag the header to move and edges to resize.
3. Tray: left-click shows the widget, double-click opens the manager; right-click for toggle, new event, today and upcoming events, settings and quit.
4. Default hotkey `Ctrl+Alt+C` toggles the widget. Change it in Settings → General.
5. The manager has two tabs: Calendar (month view, selected day, today and next 7 days) and Events (search, edit, delete).

## Data

Default folder: `C:\Users\<user>\AppData\Roaming\桌面日程\`:

```text
桌面日程\
  events.json       events
  holidays.json     statutory holidays (replaceable)
  backups\          daily backup zips, keep the latest 10
  settings.json     settings (including AI endpoint / model / key; key stripped from exports)
  logs\             startup logs
```

Data stays on your machine and works offline. Network is used only by "check for updates" on the About page and by "AI 智能增强", which sends your sentence, current date, categories and a summary of existing events to the AI endpoint (built-in Spark by default or your own). AI 智能增强 is text-only (no images); the key stays in local `settings.json` and is stripped from exports and backups. Change the data folder, back up, clear backups, clear WebView cache, export / import zip and ICS in Settings → Data. Uninstall removes shortcuts and program files, then asks whether to delete the data.

See [docs/FAQ.md](docs/FAQ.md) (Chinese) for `holidays.json` format and details.

## Known limits

- No separate lunar birthday field yet; create a yearly event instead.
- Reminders depend on Windows notifications.
- Windows only for now.

## Tip jar

If it helps, you can buy me a milk tea.

<img src="assets/support-wechat.png" alt="WeChat QR" width="220"> <img src="assets/support-alipay.jpg" alt="Alipay QR" width="220">

## License

MIT
