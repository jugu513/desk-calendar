import { invoke } from "@tauri-apps/api/core";
import { listen, type UnlistenFn } from "@tauri-apps/api/event";
import { open as openDialog } from "@tauri-apps/plugin-dialog";
import { isTauri } from "./env";
import { mockInvoke, mockListen } from "./mock";
import type * as T from "./types";

export async function call<Res>(cmd: string, args?: Record<string, unknown>): Promise<Res> {
  if (isTauri) return invoke<Res>(cmd, args as Record<string, unknown>);
  return mockInvoke(cmd, args || {}) as Promise<Res>;
}

export function onEvent(name: string, cb: (payload: any) => void): Promise<UnlistenFn | (() => void)> {
  if (isTauri) return listen(name, (e) => cb(e.payload));
  return Promise.resolve(mockListen(name, cb));
}

function mockOpen(url: string, name: string, features: string): void {
  if (localStorage.getItem("deskcalendar-mock-no-popup") === "1") return;
  window.open(url, name, features);
}

export const api = {
  bootstrap: () => call<T.Bootstrap>("bootstrap"),
  listEvents: () => call<T.EventItem[]>("list_events"),
  getEvent: (id: string) => call<T.EventItem>("get_event", { id }),
  saveEvent: (input: T.EventInput) => call<T.EventItem>("save_event", { input }),
  deleteEvent: (id: string) => call<void>("delete_event", { id }),
  listOccurrences: (from: string, to: string) => call<T.Occurrence[]>("list_occurrences", { from, to }),
  searchEvents: (query: string) => call<T.EventItem[]>("search_events", { query }),
  getHolidays: () => call<T.HolidaysFile>("get_holidays"),
  saveHolidays: (file: T.HolidaysFile) => call<T.HolidaysFile>("save_holidays", { file }),
  toggleCalendar: () => call<boolean>("toggle_calendar"),
  showCalendar: () => call<boolean>("show_calendar"),
  hideCalendar: () => call<boolean>("hide_calendar"),
  setCalendarWindowState: (winState: T.WindowState) => call<void>("set_calendar_window_state", { winState }),
  getSettings: () => call<T.Settings>("get_settings"),
  saveSettings: (settings: T.Settings) => call<T.Settings>("save_settings", { settings }),
  getHotkeyErrors: () => call<string[]>("get_hotkey_errors"),
  setDataDir: (dir: string) => call<T.Settings>("set_data_dir", { dir }),
  dataUsage: () => call<T.DataUsage>("data_usage"),
  backupNow: () => call<string>("backup_now"),
  clearBackups: () => call<void>("clear_backups"),
  clearWebviewCache: () => call<number>("clear_webview_cache"),
  openFolder: (kind: string) => call<void>("open_folder", { kind }),
  exportData: () => call<string>("export_data"),
  exportIcs: () => call<string>("export_ics"),
  exportIcsEvent: (id: string) => call<string>("export_ics_event", { id }),
  parseHolidaysText: (text: string) => call<T.HolidaysFile>("parse_holidays_text", { text }),
  importPath: (path: string) => call<T.ImportResult>("import_path", { path }),
  openUrl: (url: string) => call<void>("open_url", { url }),
  openSettings: () => call<void>("open_settings"),
  async openManager(action?: T.ManagerAction): Promise<void> {
    if (!isTauri) {
      if (action) localStorage.setItem("deskcalendar-mock-action", JSON.stringify(action));
      mockOpen("/?view=manager", "manager", "width=1060,height=740");
      return;
    }
    await call<void>("open_manager", { action: action ?? null });
  },
  takeManagerAction: () => call<T.ManagerAction | null>("take_manager_action"),
  takeSettingsTab: () => call<string | null>("take_settings_tab"),
  parseEventNl: (text: string) => call<T.ParsedEvent>("parse_event_nl", { text }),
  aiPlanCalendar: (instruction: string) => call<T.AiPlan>("ai_plan_calendar", { instruction }),
  aiApplyCalendar: (instruction: string, plan: T.AiPlan) => call<T.AiApplyResult>("ai_apply_calendar", { instruction, plan }),
  aiHistoryList: () => call<T.AiHistoryEntry[]>("ai_history_list"),
  aiHistoryUndo: (id: string) => call<string>("ai_history_undo", { id }),
  quitApp: () => call<void>("quit_app"),
  uninstallApp: (deleteData: boolean) => call<void>("uninstall_app", { deleteData }),
  async pickImportPath(kind: "zip" | "ics" | "all" = "all"): Promise<string | null> {
    if (!isTauri) return null;
    const filters =
      kind === "zip"
        ? [
            { name: "备份文件", extensions: ["zip", "json"] },
            { name: "全部文件", extensions: ["*"] },
          ]
        : kind === "ics"
          ? [
              { name: "ICS 日历", extensions: ["ics"] },
              { name: "全部文件", extensions: ["*"] },
            ]
          : [
              { name: "备份或日历", extensions: ["zip", "ics", "json"] },
              { name: "全部文件", extensions: ["*"] },
            ];
    const picked = await openDialog({
      multiple: false,
      title: kind === "zip" ? "导入备份（zip / json）" : kind === "ics" ? "导入 ICS 日历" : "导入",
      filters,
    });
    return typeof picked === "string" ? picked : null;
  },
};
