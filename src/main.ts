import "./styles.css";
import { getRoute } from "./env";
import { mountManager } from "./manager";
import { mountSettings } from "./settings";
import { mountWidget } from "./widget";

async function main() {
  const root = document.getElementById("app")!;
  const { view, label } = getRoute();
  document.documentElement.dataset.view = view;
  document.documentElement.classList.add(`view-${view}`);
  try {
    if (view === "widget") await mountWidget(root, label);
    else if (view === "settings") await mountSettings(root, label);
    else await mountManager(root, label);
  } catch (e) {
    console.error(e);
    root.innerHTML = `<div class="fatal">启动失败：${String(e)}</div>`;
  }
}

void main();
