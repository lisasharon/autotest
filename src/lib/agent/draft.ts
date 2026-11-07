import type { GeneratedCase } from "@/server/case-generator";
import { redactSecrets } from "@/lib/agent/redact";

const methods = new Set(["GET", "POST", "PUT", "PATCH", "DELETE", "HEAD"]);
const priorities = new Set(["P0", "P1", "P2", "P3"]);

export function extractJson(text: string): unknown {
  const trimmed = text.trim().replace(/^```(?:json)?\s*/i, "").replace(/\s*```$/, "").trim();
  try {
    return JSON.parse(trimmed);
  } catch {
    const start = trimmed.indexOf("{");
    const end = trimmed.lastIndexOf("}");
    if (start >= 0 && end > start) return JSON.parse(trimmed.slice(start, end + 1));
    throw new Error("不是 JSON");
  }
}

export function casesFromModelText(text: string, taskId: string) {
  let parsed: unknown;
  try {
    parsed = extractJson(text);
  } catch {
    throw new Error("模型没有返回可解析的 JSON，这次没有编造用例");
  }
  const record = parsed && typeof parsed === "object" ? parsed as Record<string, unknown> : {};
  const summary = redactSecrets(String(record.summary || "")).slice(0, 2000);
  const questions = stringList(record.questions);
  const rows = Array.isArray(record.cases) ? record.cases.slice(0, 20) : [];
  const cases: GeneratedCase[] = [];
  rows.forEach((row, index) => {
    const built = oneCase(row, taskId, index);
    if (typeof built === "string") questions.push(built);
    else {
      cases.push(built);
      if (built.confirmGap) questions.push(`${built.title}：${built.confirmGap}`);
    }
  });
  return { summary, questions: questions.slice(0, 30), cases };
}

function oneCase(row: unknown, taskId: string, index: number): GeneratedCase | string {
  if (!row || typeof row !== "object") return `第 ${index + 1} 条不是对象，已跳过`;
  const item = row as Record<string, unknown>;
  const title = clean(item.title, 200);
  if (!title) return `第 ${index + 1} 条没有标题，已跳过`;
  const method = String(item.method || "").toUpperCase();
  const path = clean(item.path, 300);
  const relative = path.startsWith("/") && !path.startsWith("//") && !path.includes("://");
  const wantsApi = String(item.type || "").toUpperCase() === "API" || Boolean(method || path);
  const type = wantsApi && relative && methods.has(method || "GET") ? "API" : "MANUAL";
  const priority = priorities.has(String(item.priority)) ? String(item.priority) as GeneratedCase["priority"] : "P2";
  const gap = wantsApi && type === "MANUAL" ? "模型给出的接口路径不是相对路径，已改成手工用例，不保存该地址。" : "";
  return {
    ruleKey: "agent_draft",
    ruleName: "Agent 草稿",
    title,
    module: clean(item.module, 100),
    type,
    priority,
    precondition: clean(item.precondition, 2000),
    steps: redactSecrets(clean(item.steps, 4000)),
    expectedResult: clean(item.expectedResult, 2000),
    attention: redactSecrets(clean(item.attention, 1000)),
    role: "通用",
    focus: true,
    status: "DRAFT",
    apiSpec: type === "API" ? {
      method: (method || "GET") as "GET",
      path,
      assertions: [{ type: "status" as const, expect: 200 }],
    } : null,
    originKey: `agent:${taskId}:${index}`.slice(0, 160),
    sourceType: "活动说明",
    sourceUrl: "",
    evidence: clean(item.evidence, 500) || "来自本次 Agent 草稿，尚未人工确认。",
    confirmStatus: "待确认",
    confirmGap: gap,
  };
}

function clean(value: unknown, max: number) {
  return String(value || "").replace(/\s+/g, " ").trim().slice(0, max);
}

function stringList(value: unknown) {
  if (!Array.isArray(value)) return [];
  return value.map((item) => redactSecrets(String(item || "")).slice(0, 300)).filter(Boolean);
}

export const draftSystemPrompt = [
  "你是测试设计助手，只输出一个 JSON 对象，不要输出 Markdown。",
  "字段为 summary、questions、cases。",
  "cases 每项包含 title、module、type、priority、precondition、steps、expectedResult、attention。",
  "type 只能是 API 或 MANUAL。API 还必须给出 method 和以 / 开头的相对 path，不能写完整网址。",
  "不要编造接口地址、账号、密码、Token 或生产环境操作。",
  "信息不足时把问题写入 questions，不要用猜测填成已确认事实。",
].join("");
