export const APP_NAME = "桌面日程";
export const APP_VERSION = "0.1.0";

export const GITHUB_REPO = "jugu513/desk-calendar";
export const RELEASES_API = `https://api.github.com/repos/${GITHUB_REPO}/releases/latest`;
export const RELEASES_PAGE = `https://github.com/${GITHUB_REPO}/releases`;

export const OTHER_WORKS: { name: string; url: string }[] = [
  { name: "便签贴", url: "https://github.com/jugu513/desk-notes" },
  { name: "北风 · 离线阅读器", url: "https://github.com/jugu513/beifeng-reader" },
  { name: "纸鸢 · 离线阅读器", url: "https://github.com/jugu513/Paper-Kites" },
  { name: "微信读书个人版", url: "https://github.com/jugu513/weread-personal" },
];

export const CHANGELOG: { version: string; date: string; items: string[] }[] = [
  {
    version: "0.1.0",
    date: "2027-01-01",
    items: [
      "桌面月历挂件：无边框、透明、置顶、可拖动缩放，记住位置和大小",
      "事件管理：标题、日期、时间、全天、备注、颜色、分类、提醒、重复",
      "重复事件可只改 / 只删某一次；支持多个提醒和错过提醒汇总",
      "事件分类：最多 12 个，按分类筛选，挂件和月历按分类颜色显示",
      "AI 智能增强：一句话解析成事件表单，默认内置免费模型，可换自己的接口",
      "AI 智能增强：输入一句话生成日程计划（DSL），经复核授权后确认执行，支持快速 / 标准 / 精准三档模式",
      "AI 智能增强：操作留痕与一键撤回（ai-history.json），严格选项选择与解析失败轮询重试",
      "农历、节气、节日显示，法定节假日从数据目录的 holidays.json 读取",
      "ICS 导入导出，支持 EXDATE、RDATE、带序数 BYDAY、时区和多个提醒",
      "托盘菜单、全局热键、开机自启、每日备份、导出导入、主题切换",
    ],
  },
];
