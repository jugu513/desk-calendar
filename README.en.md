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
- Reminders: none / at start / 5, 15, 30, 60 minutes before / 1 day before, with Windows notifications
- Repeat: daily / weekly / monthly / yearly with interval and end date; weekly repeat can select multiple weekdays
- Manager window: large month view, selected-day list, today and next 7 days, search, create / edit / delete
- Lunar dates, solar terms and festivals in the calendar grid
- Chinese statutory holidays are read from `holidays.json` in the data folder and can be replaced
- Tray menu: toggle widget, new event, today and upcoming events, settings, quit
- Global hotkey: `Ctrl+Alt+C` shows / hides the widget by default, changeable in Settings
- Autostart via Startup folder shortcut (no registry), single instance, daily backup keeping 10 copies
- Zip export / import, ICS export / import (basic recurrence and alarms), movable data folder, storage usage, clear WebView cache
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
  settings.json     settings
  logs\             startup logs
```

Nothing leaves your machine. Change the data folder, back up, clear backups, clear WebView cache, export / import zip and ICS in Settings → Data. Uninstall removes shortcuts and program files, then asks whether to delete the data.

See [docs/FAQ.md](docs/FAQ.md) (Chinese) for `holidays.json` format and details.

## Known limits

- Editing or deleting a recurring event applies to the whole series.
- ICS import supports basic VEVENT fields and `FREQ` / `INTERVAL` / `BYDAY` / `COUNT` / `UNTIL`; `EXDATE`, `RDATE` and ordinal `BYDAY` are not supported.
- Reminders depend on Windows notifications.
- Windows only for now.

## Tip jar

If it helps, you can buy me a milk tea.

<img src="assets/support-wechat.png" alt="WeChat QR" width="220"> <img src="assets/support-alipay.jpg" alt="Alipay QR" width="220">

## License

MIT
