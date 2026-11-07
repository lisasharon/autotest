export type AgentToolName =
  | "read_project"
  | "read_design"
  | "query_reports"
  | "draft_cases"
  | "save_cases"
  | "browser_check"
  | "create_api_task";

export type AgentTool = {
  name: AgentToolName;
  label: string;
  effect: "read" | "confirm";
  description: string;
};

export const agentTools: AgentTool[] = [
  {
    name: "read_project",
    label: "读取项目说明",
    effect: "read",
    description: "读取项目名称、说明、环境名称和用例数量。不读取密钥，也不读取服务器磁盘。",
  },
  {
    name: "read_design",
    label: "读取原型或说明链接",
    effect: "read",
    description: "沿用现有原型读取。读不到正文时只记录原因，不编造页面内容。",
  },
  {
    name: "query_reports",
    label: "查询近期报告",
    effect: "read",
    description: "查看本项目最近的执行报告摘要，不包含响应正文。",
  },
  {
    name: "draft_cases",
    label: "生成用例草稿",
    effect: "read",
    description: "只生成草稿，不写入用例库。",
  },
  {
    name: "save_cases",
    label: "保存用例",
    effect: "confirm",
    description: "把勾选的草稿写入当前项目用例库。必须由用户确认后才执行。",
  },
  {
    name: "browser_check",
    label: "浏览器只读检查",
    effect: "confirm",
    description: "由本机 Playwright 打开所选环境里的页面，收集标题、控制台错误和截图。不登录、不提交表单。必须由用户确认。",
  },
  {
    name: "create_api_task",
    label: "创建接口执行任务",
    effect: "confirm",
    description: "调用现有接口自动化。只接受已经启用的接口用例，生产环境仍由现有门禁拒绝。必须由用户确认。",
  },
];

const byName = new Map(agentTools.map((tool) => [tool.name, tool]));

export function toolByName(name: string) {
  return byName.get(name as AgentToolName) || null;
}

export function normalizeToolNames(values: unknown) {
  if (!Array.isArray(values)) return [];
  const names: AgentToolName[] = [];
  for (const value of values) {
    const tool = toolByName(String(value));
    if (!tool) continue;
    if (!names.includes(tool.name)) names.push(tool.name);
  }
  return names;
}

export function toolNeedsConfirm(name: string) {
  return toolByName(name)?.effect === "confirm";
}
