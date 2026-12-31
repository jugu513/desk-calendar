import { getCurrentWindow } from "@tauri-apps/api/window";

export const isTauri = typeof window !== "undefined" && "__TAURI_INTERNALS__" in window;

export type ViewName = "widget" | "manager" | "settings";

export interface RouteInfo {
  view: ViewName;
  label: string;
}

export function getRoute(): RouteInfo {
  if (isTauri) {
    const label = getCurrentWindow().label;
    if (label === "calendar") return { view: "widget", label };
    if (label === "settings") return { view: "settings", label };
    return { view: "manager", label };
  }
  const p = new URLSearchParams(location.search);
  const raw = p.get("view") || "manager";
  const view: ViewName = raw === "widget" || raw === "settings" ? raw : "manager";
  return { view, label: view };
}
