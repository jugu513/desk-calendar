export interface EventColorDef {
  key: string;
  name: string;
  light: { dot: string; soft: string; ink: string };
  dark: { dot: string; soft: string; ink: string };
}

export const EVENT_COLORS: EventColorDef[] = [
  {
    key: "orange",
    name: "松石",
    light: { dot: "#1f7f86", soft: "#d9eef0", ink: "#0d3b40" },
    dark: { dot: "#63c1c6", soft: "#1b383b", ink: "#d4f0f2" },
  },
  {
    key: "yellow",
    name: "橄榄",
    light: { dot: "#7f921f", soft: "#edf2d3", ink: "#363e0c" },
    dark: { dot: "#c2d466", soft: "#2e3417", ink: "#e6eec2" },
  },
  {
    key: "green",
    name: "豆绿",
    light: { dot: "#3f8a5a", soft: "#ddf0e4", ink: "#1b3e29" },
    dark: { dot: "#7cc48e", soft: "#223a2b", ink: "#d6efdb" },
  },
  {
    key: "blue",
    name: "雾蓝",
    light: { dot: "#3478c4", soft: "#dbe9fa", ink: "#17385c" },
    dark: { dot: "#6fb0ea", soft: "#1f3349", ink: "#d6e8fa" },
  },
  {
    key: "purple",
    name: "淡紫",
    light: { dot: "#7a63cf", soft: "#e8e2fa", ink: "#32245c" },
    dark: { dot: "#ab8eea", soft: "#2c2648", ink: "#e9dffb" },
  },
  {
    key: "pink",
    name: "樱粉",
    light: { dot: "#c85a86", soft: "#f9e0ea", ink: "#521f33" },
    dark: { dot: "#ee93ac", soft: "#402632", ink: "#fadfe6" },
  },
  {
    key: "gray",
    name: "灰白",
    light: { dot: "#6f7b84", soft: "#e9edf0", ink: "#2f363c" },
    dark: { dot: "#a5abb3", soft: "#2e353b", ink: "#e6e8ea" },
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
