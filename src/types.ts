export interface WindowState {
  x: number;
  y: number;
  w: number;
  h: number;
  monitor: string;
  scale: number;
}

export interface EventItem {
  id: string;
  title: string;
  date: string;
  all_day: boolean;
  start_time: string;
  end_time: string;
  notes: string;
  color: string;
  remind: string;
  repeat: string;
  repeat_interval: number;
  repeat_until: string | null;
  repeat_count: number | null;
  byday: string[];
  category: string;
  reminders: number[];
  exdates: string[];
  rdates: string[];
  source_uid: string;
  reminded_keys: string[];
  created_at: string;
  updated_at: string;
}

export interface EventInput {
  id?: string | null;
  title: string;
  date: string;
  all_day: boolean;
  start_time: string;
  end_time: string;
  notes: string;
  color: string;
  remind: string;
  repeat: string;
  repeat_interval?: number | null;
  repeat_until?: string | null;
  repeat_count?: number | null;
  byday?: string[];
  category?: string;
  reminders?: number[];
  exdates?: string[];
  rdates?: string[];
}

export interface Occurrence {
  event_id: string;
  date: string;
  start_time: string;
  end_time: string;
  all_day: boolean;
  title: string;
  notes: string;
  color: string;
  category: string;
  remind: string;
  reminders: number[];
  repeat: string;
  recurring: boolean;
  remind_at: string | null;
}

export interface Category {
  name: string;
  color: string;
}

export interface AiSettings {
  enabled: boolean;
  base_url: string;
  model: string;
  api_key: string;
  mode: string;
}

export interface AiPlan {
  mode: string;
  plan: string;
  review: string;
  authorized: boolean;
  rounds: number;
  choice: string;
}

export interface AiApplyResult {
  messages: string[];
  history_id: string;
}

export interface AiHistoryEntry {
  id: string;
  at: string;
  instruction: string;
  mode: string;
  plan: string;
  review: string;
  authorized: boolean;
  rounds: number;
  choice: string;
  messages: string[];
  undoable: boolean;
  undone: boolean;
  undo_note: string;
  undo_data: string;
}

export interface ParsedEvent {
  title: string;
  date: string;
  start_time: string;
  end_time: string;
  all_day: boolean;
  reminder_minutes: number | null;
  recurrence: string;
}

export interface EventTemplate {
  name: string;
  title: string;
  all_day: boolean;
  start_time: string;
  end_time: string;
  notes: string;
  color: string;
  remind: string;
  reminders: number[];
  repeat: string;
  category: string;
}

export interface Settings {
  version: number;
  theme: "light" | "dark" | "system";
  autostart: boolean;
  hotkey_toggle_calendar: string;
  data_dir: string;
  backup_keep: number;
  last_backup: string | null;
  calendar_visible: boolean;
  calendar_window: WindowState | null;
  categories: Category[];
  templates: EventTemplate[];
  ai: AiSettings;
  week_work_only: boolean;
  remind_sound: string;
  dnd_start: string;
  dnd_end: string;
}

export interface HolidayDay {
  name: string;
  off: boolean;
}

export interface HolidaysFile {
  version: number;
  note: string;
  days: Record<string, HolidayDay>;
}

export interface PathsInfo {
  root_dir: string;
  data_dir: string;
  events_file: string;
  holidays_file: string;
  backups_dir: string;
  program_dir: string;
  webview_dir: string;
}

export interface DataUsage {
  paths: PathsInfo;
  data_bytes: number;
  events_bytes: number;
  backups_bytes: number;
  backup_count: number;
  webview_bytes: number;
  program_bytes: number;
  event_count: number;
}

export interface Bootstrap {
  settings: Settings;
  holidays: HolidaysFile;
  paths: PathsInfo;
  version: string;
  event_count: number;
}

export interface ImportResult {
  imported: number;
  skipped: number;
}

export interface ManagerAction {
  type: "new-event" | "edit-event" | "open-tab";
  date?: string;
  id?: string;
  tab?: string;
}
