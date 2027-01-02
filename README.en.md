<div align="center">

# DeskCalendar

**A desktop month calendar widget and event manager for Windows**

Portable exe, no installer. The calendar grid shows lunar dates, solar terms and festivals; events stay on your machine and work offline. The built-in Smart Enhancement turns one sentence into a schedule plan, and every operation is logged so you can undo it.

[![Latest Release](https://img.shields.io/github/v/release/jugu513/desk-calendar?style=flat-square&label=Latest%20Release)](https://github.com/jugu513/desk-calendar/releases)
[![Platform](https://img.shields.io/badge/Platform-Windows-0078D6?style=flat-square&logo=windows&logoColor=white)](https://github.com/jugu513/desk-calendar/releases)
[![License](https://img.shields.io/badge/License-MIT-2ea44f?style=flat-square)](LICENSE)

[Download](#download) · [Features](#features) · [How to use](#how-to-use) · [Data](#data) · [中文](README.md)

</div>

## Preview

| Widget | Manager |
|---|---|
| ![Widget](docs/screenshots/01-widget.png) | ![Manager](docs/screenshots/02-manager.png) |

| Events | Editor |
|---|---|
| ![Events](docs/screenshots/03-events.png) | ![Editor](docs/screenshots/06-editor.png) |

| Settings | Dark theme |
|---|---|
| ![Settings](docs/screenshots/05-settings.png) | ![Dark theme](docs/screenshots/04-dark.png) |

## Download

| Version | File | How |
|---|---|---|
| Latest 0.1.2 | [DeskCalendar_0.1.2_win64_portable.zip](https://github.com/jugu513/desk-calendar/releases/latest/download/DeskCalendar_0.1.2_win64_portable.zip) | Unzip, double-click `DeskCalendar.exe` |

> [!TIP]
> Verify the download with `Get-FileHash .\DeskCalendar_0.1.2_win64_portable.zip -Algorithm SHA256` against `SHA256SUMS.txt` on the release page.

> [!NOTE]
> Requires Windows 10 / 11 with WebView2 (built into Windows 11, present on most Windows 10). If the zip carries a Windows download mark, right-click → Properties → Unblock before unzipping.

## What's new in 0.1.1

- The editor asks before discarding unsaved changes (Esc / cancel)
- Week view "work hours only" toggle (8–22 / all day)
- ICS import merges by `UID`; export a single event as `.ics`
- Holiday data import / export; selectable reminder sounds with a do-not-disturb window
- "Next 5 occurrences" preview; search covers notes, results grouped by date with highlights
- UI polish

## Features

| Area | Highlights |
|---|---|
| Desktop widget | Borderless, transparent, always on top; drag and resize; remembers position and size (multi-monitor and high DPI aware); weeks start on Monday; switch months; today highlighted; dots on days with events |
| Events | Title, date, start / end time, all-day, notes, 7 colors; click a date to see that day, double-click a date to create an event; manager window with month view, selected day, today and next 7 days, search, create / edit / delete |
| Reminders | None / at start / 5, 15, 30, 60 minutes before / 1 day before; multiple reminders per event; Windows notifications, plus one summary notification for reminders missed in the last 24 hours at startup; reminder sounds are selectable (two beeps / chime / triple / mute), with a do-not-disturb window (overnight supported) |
| Repeat | Daily / weekly / monthly / yearly with interval and end date; weekly repeat can select multiple weekdays; edit or delete a single occurrence or the whole series; a "next 5 occurrences" preview in the editor |
| Categories | Default Work / Life / Important, up to 12, editable; filter events by category, category colors on widget dots and month cells |
| Smart Enhancement | Describe it in one sentence and Smart Enhancement generates a DSL plan, reviews it, and executes it after you confirm; it can create, update, move and delete events. A strict choice step picks one of create / update / move / delete first, and invalid output is retried with feedback (Fast 2, Standard 3, Precise 4 generation attempts; Fast / Standard / Precise = 快速 / 标准 / 精准), and the reported round count includes the choice attempts. Plan execution is atomic: any failing operation rolls back every change from that run and leaves a failure note; ambiguous event titles list candidates and ask for `date=` or `id=`. Every execution is logged in the history list and can be undone in reverse step order (new events removed, updated / moved / deleted events restored from snapshots; stored in `ai-history.json`, up to 100 entries). After a successful run the dialog stays open, clears the old plan and highlights the latest record; editing the instruction after generating a plan invalidates the old plan, so you must regenerate before confirming; dialogs support Esc close, Tab / Shift+Tab focus trapping, focus restoration and screen-reader labels. Uses the built-in free model (iFlytek Spark lite) shared with Beifeng Reader and WeRead Personal; you can fill in your own base URL / model / key in Settings → Smart Enhancement — custom base URLs must use `https://` (local debugging may use `http://localhost` or `http://127.0.0.1`) and require your own key and model name. User data such as event titles, notes and categories is wrapped in `<data>` with closing tags escaped and marked as data, not instructions. Text-only, no images |
| Lunar & holidays | Lunar dates, solar terms and festivals in the calendar grid; Chinese statutory holidays are read from `holidays.json` in the data folder and can be replaced |
| Tray & hotkey | Tray menu: toggle widget, new event, today and upcoming events, settings, quit; global hotkey `Ctrl+Alt+C` shows / hides the widget by default, changeable in Settings |
| Import / export | Zip export / import, ICS export / import (EXDATE, RDATE, ordinal BYDAY, timezones, multiple alarms), movable data folder, storage usage, clear WebView cache; ICS import merges by `UID`, single events can be exported |
| Backup & theme | Autostart via Startup folder shortcut (no registry), single instance, daily backup keeping 10 copies; light / dark / system theme |

## How to use

1. Unzip and run `DeskCalendar.exe`. First run creates desktop and Start Menu shortcuts and shows the calendar widget in the top-right corner.
2. Widget: arrows switch months, the small button returns to today; click a date to see its events below; double-click a date to create an event; drag the header to move and edges to resize.
3. Tray: left-click shows the widget, double-click opens the manager; right-click for toggle, new event, today and upcoming events, settings and quit.
4. Default hotkey `Ctrl+Alt+C` toggles the widget. Change it in Settings → General.
5. The manager has two tabs: Calendar (month view, selected day, today and next 7 days) and Events (search, edit, delete).
6. For Smart Enhancement, open it from the manager sidebar, describe the schedule, review the plan (the dialog shows the detected type and round count, and the review status as 检查通过 / 需确认), confirm it, then undo any operation from the "操作记录" (history) list inside the dialog.

## Data

Default folder: `C:\Users\<user>\AppData\Roaming\桌面日程\`:

```text
桌面日程\
  events.json       events
  ai-history.json   Smart Enhancement operation history and undo snapshots (up to 100)
  holidays.json     statutory holidays (replaceable)
  backups\          daily backup zips, keep the latest 10
  settings.json     settings (including AI endpoint / model / key; key stripped from exports)
  logs\             startup logs
```

Data stays on your machine and works offline. Network is used only by "check for updates" on the About page and by "Smart Enhancement", which sends your sentence, current date, categories and a summary of existing events (up to 80 future events and 20 recent past events) to the AI endpoint (built-in Spark by default or your own). Smart Enhancement is text-only (no images); the key stays in local `settings.json` and is stripped from exports and backups. Backups and exports include `ai-history.json` (no key) and importing them keeps existing history intact. Change the data folder, back up, clear backups, clear WebView cache, export / import zip and ICS in Settings → Data. Uninstall removes shortcuts and program files, then asks whether to delete the data.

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
