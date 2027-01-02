export const APP_NAME = "桌面日程";
export const APP_VERSION = "0.1.2";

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
    version: "0.1.2",
    date: "2027-01-08",
    items: [
      "编辑事件填了内容再按 Esc / 取消，会先问一次再放弃，不怕手滑丢内容",
      "界面细节打磨",
    ],
  },
  {
    version: "0.1.2",
    date: "2027-01-02",
    items: [
      "事件页新增离线快速添加：输入「明天下午3点开会 1小时，提前15分钟」实时解析，确认后打开编辑框",
      "快速添加纯规则解析，不调用模型、不联网，认不出的日期会提示",
      "保存事件时检测同一时间重叠的事件，列出冲突后再次确认才保存",
      "挂件悬停日期显示当天事件浮层（最多 3 条，超出提示还有几个），点击进入管理窗口",
    ],
  },
  {
    version: "0.1.0",
    date: "2027-01-01",
    items: [
      "修复：弹窗支持 Tab / Shift+Tab 焦点陷阱并自动补充 aria-labelledby，事件编辑 / 删除图标按钮补充可读标签",
      "修复：设置保存串行化，连续修改主题、热键、分类或 AI 设置不会互相覆盖；检查更新增加 8 秒超时并校验发布链接",
      "修复：智能增强修改指令后自动作废旧计划，需重新生成才能确认执行；执行成功后清空旧计划",
      "修复：浏览器预览 mock 补齐自定义接口密钥 / 模型校验与字节统计，补 favicon 消除 404",
      "修复打包版打开后提示无法访问 localhost 的问题（发布构建启用内嵌前端资源）",
      "界面统一与文案精修：统一字体栈、字号层级、圆角、控件高度、弹窗、设置页、AI 面板与操作记录样式，去掉多余装饰和生硬文案",
      "桌面月历挂件：无边框、透明、置顶、可拖动缩放，记住位置和大小",
      "事件管理：标题、日期、时间、全天、备注、颜色、分类、提醒、重复",
      "重复事件可只改 / 只删某一次；支持多个提醒和错过提醒汇总",
      "事件分类：最多 12 个，按分类筛选，挂件和月历按分类颜色显示",
      "智能增强：一句话解析成事件表单，默认内置免费模型，可换自己的接口",
      "智能增强：输入一句话生成日程计划（DSL），经复核授权后确认执行，支持快速 / 标准 / 精准三档模式",
      "智能增强：操作留痕与一键撤回（ai-history.json），严格选项选择与解析失败轮询重试",
      "智能增强：内置密钥只用于内置接口地址，自定义接口地址必须填写自己的 API 密钥和模型名；接口地址强制 https://（本机调试可用 http://localhost 或 http://127.0.0.1）",
      "智能增强：提示词用 <data> 隔离用户数据并转义结束标签，事件标题 / 备注 / 分类等只作为待处理内容，防止数据注入指令",
      "智能增强：计划执行改为原子执行，任一条失败自动回滚本次全部改动并留下失败说明；撤回按步骤逆序还原，同名事件歧义会列出候选并提示用 date= 或 id= 指定",
      "智能增强：轮数统计包含严格选项选择的尝试次数；事件上下文改为未来最多 80 条 + 最近历史 20 条；执行成功后保持对话框打开并高亮最新记录；弹窗支持 Esc 关闭与焦点还原",
      "智能增强：重复撤回给出明确错误提示；设置保存统一校验接口地址、模型名和密钥长度",
      "农历、节气、节日显示，法定节假日从数据目录的 holidays.json 读取",
      "ICS 导入导出，支持 EXDATE、RDATE、带序数 BYDAY、时区和多个提醒",
      "托盘菜单、全局热键、开机自启、每日备份、导出导入、主题切换",
    ],
  },
];
