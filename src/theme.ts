export interface EventColorDef {
  key: string;
  name: string;
  light: { dot: string; soft: string; ink: string };
  dark: { dot: string; soft: string; ink: string };
}

export const EVENT_COLORS: EventColorDef[] = [
  {
    key: "orange",
    name: "暖橙",
    light: { dot: "#c96a2e", soft: "#fbe9dc", ink: "#6b3412" },
    dark: { dot: "#e8965a", soft: "#4a3022", ink: "#f6d9c2" },
  },
  {
    key: "yellow",
    name: "姜黄",
    light: { dot: "#b98a12", soft: "#fbf0c8", ink: "#5a4508" },
    dark: { dot: "#e6c35c", soft: "#443a1c", ink: "#f5e9bd" },
  },
  {
    key: "green",
    name: "豆绿",
    light: { dot: "#4a9a5e", soft: "#dff2e2", ink: "#1f4a2a" },
    dark: { dot: "#7cc48e", soft: "#253a2b", ink: "#d6efdb" },
  },
  {
    key: "blue",
    name: "雾蓝",
    light: { dot: "#3f86c9", soft: "#dcebfa", ink: "#1b3d5e" },
    dark: { dot: "#6fb0ea", soft: "#22374b", ink: "#d6e8fa" },
  },
  {
    key: "purple",
    name: "淡紫",
    light: { dot: "#8a63d2", soft: "#ebe2fb", ink: "#3a2860" },
    dark: { dot: "#ab8bea", soft: "#33294a", ink: "#e9dffb" },
  },
  {
    key: "pink",
    name: "樱粉",
    light: { dot: "#d96a8a", soft: "#fbe1e8", ink: "#5c2436" },
    dark: { dot: "#ee93ac", soft: "#472b34", ink: "#fadfe6" },
  },
  {
    key: "gray",
    name: "灰白",
    light: { dot: "#7b8087", soft: "#ecece9", ink: "#3a3d41" },
    dark: { dot: "#a5abb3", soft: "#34373b", ink: "#e6e8ea" },
  },
];

export function eventColor(key: string): EventColorDef {
  return EVENT_COLORS.find((c) => c.key === key) || EVENT_COLORS[0];
}

export function resolvedTheme(theme: string): "light" | "dark" {
  if (theme === "light" || theme === "dark") return theme;
  return window.matchMedia && window.matchMedia("(prefers-color-scheme: dark)").matches ? "dark" : "light";
}

export function applyAppTheme(theme: string): void {
  document.documentElement.dataset.theme = resolvedTheme(theme);
}

export function colorVars(key: string, theme: string): { dot: string; soft: string; ink: string } {
  const def = eventColor(key);
  return resolvedTheme(theme) === "dark" ? def.dark : def.light;
}

/** 事件有有效分类时用分类颜色，否则用事件自己的颜色 */
export function eventColorKey(ev: { color: string; category?: string }, categories: { name: string; color: string }[]): string {
  const cat = ev.category ? categories.find((c) => c.name === ev.category) : undefined;
  return cat ? cat.color : ev.color;
}
