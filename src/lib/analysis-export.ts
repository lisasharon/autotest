export type AnalysisRole = "运营" | "代理" | "会员" | "系统" | "通用";

export type AnalysisCase = {
  title: string;
  module?: string;
  priority?: string;
  precondition?: string;
  steps?: string;
  expectedResult?: string;
  attention: string;
  role: AnalysisRole;
  focus: boolean;
  originKey?: string;
  sourceType?: string;
  sourceUrl?: string;
  evidence?: string;
  confirmStatus?: string;
  confirmGap?: string;
};

export type AnalysisActivity = {
  title: string;
  summary: string;
  basedOnSource?: boolean;
  points: Array<{ level: "重点" | "注意" | "待确认"; role: AnalysisRole; text: string }>;
  menus: Array<{ menu: string; address: string; note: string }>;
  questions?: string[];
  cases: AnalysisCase[];
};

export type AnalysisSource = { label: string; url: string; ok: boolean; note: string; text?: string };

export type AnalysisPayload = {
  name?: string;
  description?: string;
  prototypeUrls?: string[];
  uiUrls?: string[];
  sources?: AnalysisSource[];
  activities: AnalysisActivity[];
};

export type CaseRow = {
  no: string;
  activity: string;
  focus: string;
  role: string;
  priority: string;
  confirmStatus: string;
  sourceType: string;
  evidence: string;
  precondition: string;
  steps: string;
  expected: string;
};

export function caseRows(activities: AnalysisActivity[]): CaseRow[] {
  const rows: CaseRow[] = [];
  activities.forEach((activity) => {
    activity.cases.forEach((item) => {
      rows.push({
        no: `TC-${String(rows.length + 1).padStart(3, "0")}`,
        activity: activity.title,
        focus: item.focus ? "重点" : "",
        role: item.role,
        priority: item.priority || "",
        confirmStatus: item.confirmStatus || "",
        sourceType: item.sourceType || "",
        evidence: item.evidence || "",
        precondition: item.precondition || `使用${item.role}角色。`,
        steps: item.steps || "",
        expected: item.expectedResult || item.attention,
      });
    });
  });
  return rows;
}

export function analysisMarkdown(payload: AnalysisPayload) {
  const parts = payload.activities.map((activity, index) => {
    const points = activity.points.map((point) => `- ${point.level} / ${point.role}：${point.text}`).join("\n");
    const menus = activity.menus.length
      ? ["| 菜单路径 | 地址 | 说明 |", "| --- | --- | --- |", ...activity.menus.map((menu) => `| ${menu.menu} | ${menu.address || "待确认"} | ${menu.note} |`)].join("\n")
      : "说明里没有菜单路径和地址。";
    const questions = (activity.questions || []).map((item) => `- ${item}`).join("\n");
    return [`## ${index + 1} ${activity.title}`, "", activity.basedOnSource === false ? "本次没有依据来源正文。" : "", activity.summary, "", "### 需要注意的地方", points || "- 无", "", "### 待确认问题", questions || "- 无", "", "### 相关菜单与位置", menus].join("\n");
  });
  const links = [
    ...(payload.prototypeUrls || []).map((url) => `- 原型图：${url}`),
    ...(payload.uiUrls || []).map((url) => `- UI 图：${url}`),
  ];
  return [`# ${payload.name || payload.activities[0]?.title || "活动分析"}`, "", links.join("\n"), "", parts.join("\n\n")].join("\n").trim() + "\n";
}

export function casesCsv(payload: AnalysisPayload) {
  const header = ["编号", "活动", "重点", "角色", "优先级", "信息状态", "来源", "依据", "前置条件", "测试步骤", "预期结果"];
  const lines = caseRows(payload.activities).map((row) => [row.no, row.activity, row.focus, row.role, row.priority, row.confirmStatus, row.sourceType, row.evidence, row.precondition, row.steps, row.expected].map(csvCell).join(","));
  return `\uFEFF${[header.join(","), ...lines].join("\n")}\n`;
}

export function downloadText(filename: string, text: string, type: string) {
  const blob = new Blob([text], { type });
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = filename;
  link.click();
  URL.revokeObjectURL(url);
}

function csvCell(value: string) {
  const text = value.replace(/\r?\n/g, " ");
  if (/[",]/.test(text)) return `"${text.replace(/"/g, '""')}"`;
  return text;
}
