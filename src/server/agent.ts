import { access, readFile } from "node:fs/promises";
import path from "node:path";
import { Prisma } from "@/generated/prisma/client";
import type { AgentProvider, AgentTaskStatus } from "@/generated/prisma/client";
import { artifactDir } from "@/lib/config";
import { ApiError } from "@/lib/errors";
import { casesFromModelText } from "@/lib/agent/draft";
import { redactSecrets } from "@/lib/agent/redact";
import { normalizeToolNames, toolByName, type AgentToolName } from "@/lib/agent/tools";
import { assertModelEndpoint, modelSecret } from "@/lib/agent/catalog";
import { completeJson } from "@/lib/agent/providers";
import { prisma, type AppUser } from "@/lib/prisma";
import { inspectPage, resolveBrowserTarget } from "@/runner/agent-browser";
import { requireProjectRole } from "@/server/access";
import { findAgentModel } from "@/server/agent-models";
import { analyzeActivity, saveGeneratedCases, type GeneratedCase } from "@/server/case-generator";
import { readDesignSource } from "@/server/design-source";
import { createAutomationTask } from "@/server/automation";
import { passiveTargetGate } from "@/server/execution-targets";
import { accessibleProjectWhere } from "@/server/scope";
import { writeAudit } from "@/server/shared";
import { activeKnowledgeForPrompt, applyFeedbackToCases, feedbacksForTask, knowledgeFromDraft, knowledgePromptBlock, publishedPrompt } from "@/server/agent-learning";

type TaskRecord = {
  id: string;
  projectId: string;
  environmentId: string | null;
  title: string;
  prompt: string;
  provider: AgentProvider;
  modelName: string;
  modelLabel: string;
  baseUrl: string;
  tools: unknown;
  status: AgentTaskStatus;
  summary: string;
  questions: unknown;
  draft: unknown;
  savedCaseIds: unknown;
  errorMessage: string | null;
  createdAt: Date;
  updatedAt: Date;
};

export async function listAgentTasks(user: AppUser) {
  const items = await prisma.agentTask.findMany({
    where: { project: accessibleProjectWhere(user) },
    orderBy: { createdAt: "desc" },
    take: 30,
    include: {
      project: { select: { id: true, name: true } },
      environment: { select: { name: true } },
      createdBy: { select: { name: true } },
    },
  });
  return {
    items: items.map((item) => ({
      id: item.id,
      title: item.title,
      status: item.status,
      modelLabel: item.modelLabel,
      provider: item.provider,
      createdAt: item.createdAt,
      project: item.project,
      environmentName: item.environment?.name || "",
      createdBy: item.createdBy.name,
    })),
  };
}

export async function createAgentTask(user: AppUser, input: unknown) {
  const body = input && typeof input === "object" ? input as Record<string, unknown> : {};
  const projectId = String(body.projectId || "");
  await requireProjectRole(user, projectId, "MEMBER");
  const tools = normalizeToolNames(body.tools);
  if (!tools.includes("draft_cases")) throw new ApiError(400, "请勾选「生成用例草稿」");
  const model = await findAgentModel(String(body.modelId || ""));
  if (!model) throw new ApiError(400, "请选择模型");
  if (!model.configured) {
    throw new ApiError(400, `模型「${model.label}」还没有密钥。请在服务器环境变量 ${model.apiKeyEnv} 中设置，不要把密钥填进页面或数据库。`);
  }
  assertModelEndpoint(model.provider, model.baseUrl);
  const environmentId = String(body.environmentId || "");
  const environment = environmentId
    ? await prisma.environment.findFirst({ where: { id: environmentId, projectId } })
    : null;
  if (environmentId && !environment) throw new ApiError(404, "测试环境不存在");
  const prompt = redactSecrets(String(body.prompt || "").trim()).slice(0, 8000);
  const prototypeUrl = String(body.prototypeUrl || "").trim().slice(0, 1000);
  if (prompt.length < 4 && !prototypeUrl) throw new ApiError(400, "请填写测试需求，或提供原型图链接");
  const task = await prisma.agentTask.create({
    data: {
      projectId,
      environmentId: environment?.id || null,
      createdById: user.id,
      title: (prompt || "原型图").slice(0, 40),
      prompt,
      provider: model.provider,
      modelName: model.model,
      modelLabel: model.label,
      baseUrl: model.baseUrl,
      tools,
      status: "DRAFTING",
    },
  });
  try {
    await produceDraft(task, model, tools, prototypeUrl, environment?.name || "");
  } catch (error) {
    const message = redactSecrets(error instanceof Error ? error.message : "生成失败").slice(0, 500);
    await prisma.agentTask.update({ where: { id: task.id }, data: { status: "FAILED", errorMessage: message } });
    await addEvent(task.id, { kind: "ERROR", name: "生成失败", summary: message, status: "error" });
  }
  return getAgentTask(user, task.id);
}

export async function getAgentTask(user: AppUser, taskId: string) {
  const task = await prisma.agentTask.findFirst({
    where: { id: taskId, project: accessibleProjectWhere(user) },
    include: {
      project: { select: { id: true, name: true, key: true } },
      environment: { select: { id: true, name: true, baseUrl: true, automationEnabled: true } },
      createdBy: { select: { name: true } },
      events: { orderBy: { createdAt: "asc" } },
    },
  });
  if (!task) throw new ApiError(404, "Agent 任务不存在");
  const savedIds = stringList(task.savedCaseIds);
  const savedCases = savedIds.length
    ? await prisma.testCase.findMany({
      where: { id: { in: savedIds }, projectId: task.projectId },
      select: { id: true, code: true, title: true, status: true, type: true },
    })
    : [];
  const plan = await executionPlan(task.environment, savedCases);
  return {
    item: {
      id: task.id,
      title: task.title,
      prompt: task.prompt,
      status: task.status,
      provider: task.provider,
      modelName: task.modelName,
      modelLabel: task.modelLabel,
      modelBaseUrl: task.baseUrl,
      tools: stringList(task.tools),
      summary: task.summary,
      questions: stringList(task.questions),
      cases: draftCases(task.draft),
      errorMessage: task.errorMessage,
      createdAt: task.createdAt,
      project: task.project,
      environment: task.environment ? { id: task.environment.id, name: task.environment.name, baseUrl: task.environment.baseUrl } : null,
      createdBy: task.createdBy.name,
      events: task.events.map((event) => ({
        id: event.id,
        kind: event.kind,
        name: event.name,
        summary: event.summary,
        status: event.status,
        durationMs: event.durationMs,
        createdAt: event.createdAt,
      })),
      savedCases,
      plan,
      hasScreenshot: await screenshotExists(task.id),
      promptVersion: task.promptVersion,
      knowledge: knowledgeFromDraft(task.draft),
      feedbacks: await feedbacksForTask(task.id),
    },
  };
}

export async function confirmAgentTask(user: AppUser, taskId: string, input: unknown) {
  const body = input && typeof input === "object" ? input as Record<string, unknown> : {};
  const action = String(body.action || "");
  const task = await prisma.agentTask.findFirst({ where: { id: taskId } });
  if (!task) throw new ApiError(404, "Agent 任务不存在");
  await requireProjectRole(user, task.projectId, "MEMBER");
  if (task.status !== "AWAITING_CONFIRM" && task.status !== "DONE") {
    throw new ApiError(400, "这次还没有可确认的草稿");
  }
  const allowed = new Set(stringList(task.tools));
  if (action === "save_cases") await confirmSave(user, task, body, allowed);
  else if (action === "browser_check") await confirmBrowser(task, body, allowed);
  else if (action === "create_api_task") await confirmRun(user, task, body, allowed);
  else throw new ApiError(400, "不支持的确认动作");
  return getAgentTask(user, task.id);
}

export async function readAgentScreenshot(user: AppUser, taskId: string) {
  const task = await prisma.agentTask.findFirst({ where: { id: taskId, project: accessibleProjectWhere(user) } });
  if (!task) throw new ApiError(404, "Agent 任务不存在");
  const file = screenshotPath(task.id);
  try {
    const data = await readFile(file);
    return new Response(new Uint8Array(data), { headers: { "Content-Type": "image/png", "Cache-Control": "private, no-store" } });
  } catch {
    throw new ApiError(404, "还没有截图");
  }
}

async function produceDraft(
  task: TaskRecord,
  model: NonNullable<Awaited<ReturnType<typeof findAgentModel>>>,
  tools: AgentToolName[],
  prototypeUrl: string,
  environmentName: string,
) {
  const started = Date.now();
  await addEvent(task.id, {
    kind: "MODEL",
    name: model.label,
    summary: `${model.locationNote} ${model.toolCallNote}`,
    status: "ok",
  });
  const project = await prisma.project.findUnique({
    where: { id: task.projectId },
    include: { environments: { select: { name: true } }, _count: { select: { cases: true } } },
  });
  if (!project) throw new ApiError(404, "项目不存在");
  const knowledge = await activeKnowledgeForPrompt(task.projectId);
  const promptPack = await publishedPrompt();
  await addEvent(task.id, {
    kind: "TOOL",
    name: "检索项目知识",
    summary: knowledge.length
      ? `使用 ${knowledge.length} 条已确认知识：${knowledge.map((item) => item.title).join("、")}。待审核建议没有参与生成。`
      : "当前项目没有已确认的知识。网页、原型和模型输出不会自动写入长期知识。",
    status: "ok",
  });
  if (tools.includes("read_project")) {
    await addEvent(task.id, {
      kind: "TOOL",
      name: "读取项目说明",
      summary: `${project.name}（${project.key}）。说明：${redactSecrets(project.description).slice(0, 300) || "无"}。环境：${project.environments.map((item) => item.name).join("、") || "无"}。用例 ${project._count.cases} 条。`,
      status: "ok",
    });
  }
  let excerpt = "";
  if (prototypeUrl) {
    if (!tools.includes("read_design")) {
      await addEvent(task.id, { kind: "TOOL", name: "读取原型或说明链接", summary: "本次任务没有允许读取外部链接，已忽略该地址。", status: "skipped" });
    } else {
      try {
        const read = await readDesignSource(prototypeUrl);
        excerpt = read.ok ? redactSecrets(read.text).slice(0, 6000) : "";
        await addEvent(task.id, { kind: "TOOL", name: "读取原型或说明链接", summary: read.note || (read.ok ? "已读到正文" : "没有读到正文"), status: read.ok ? "ok" : "skipped" });
      } catch (error) {
        const message = error instanceof ApiError ? error.message : "无法读取";
        await addEvent(task.id, { kind: "TOOL", name: "读取原型或说明链接", summary: message, status: "error" });
      }
    }
  }
  if (tools.includes("query_reports")) {
    const runs = await prisma.testRun.findMany({
      where: { projectId: task.projectId },
      orderBy: { createdAt: "desc" },
      take: 5,
      include: { environment: { select: { name: true } }, results: { select: { status: true } } },
    });
    const summary = runs.length === 0
      ? "这个项目还没有执行报告。"
      : runs.map((run) => {
        const passed = run.results.filter((item) => item.status === "PASSED").length;
        const failed = run.results.filter((item) => item.status === "FAILED").length;
        return `${run.title || "执行报告"} / ${run.environment.name} / 通过 ${passed} / 失败 ${failed} / ${run.status}`;
      }).join("\n");
    await addEvent(task.id, { kind: "TOOL", name: "查询近期报告", summary, status: "ok" });
  }
  const draft = model.provider === "RULES"
    ? draftFromRules(task, prototypeUrl, excerpt, knowledge)
    : await draftFromModel(task, model, project.name, environmentName, excerpt, knowledge, promptPack.body);
  await prisma.agentTask.update({
    where: { id: task.id },
    data: {
      status: "AWAITING_CONFIRM",
      title: draft.title.slice(0, 80),
      summary: draft.summary,
      questions: draft.questions,
      promptVersion: promptPack.version,
      draft: { cases: draft.cases, knowledge } as Prisma.InputJsonValue,
    },
  });
  await addEvent(task.id, {
    kind: "NOTE",
    name: "草稿已生成",
    summary: draft.cases.length ? `生成 ${draft.cases.length} 条草稿，尚未写入用例库。` : "没有生成可保存的用例。请看待确认事项，本次没有编造用例。",
    status: "ok",
    durationMs: Date.now() - started,
  });
}

function draftFromRules(task: TaskRecord, prototypeUrl: string, excerpt: string, knowledge: Awaited<ReturnType<typeof activeKnowledgeForPrompt>>) {
  const activities = analyzeActivity({
    name: task.prompt.split(/\n/)[0]?.slice(0, 40),
    description: task.prompt,
    extracts: prototypeUrl ? [{ label: "原型图", url: prototypeUrl, ok: Boolean(excerpt), text: excerpt, note: excerpt ? "" : "没有可用正文" }] : [],
  });
  const cases = activities.flatMap((item) => item.cases).slice(0, 20).map((item, index) => stamp(item, task.id, index));
  return {
    title: activities[0]?.title || task.title,
    summary: [activities.map((item) => item.summary).filter(Boolean).join("\n"), knowledgePromptBlock(knowledge)].filter(Boolean).join("\n").slice(0, 2000),
    questions: activities.flatMap((item) => item.questions).slice(0, 30),
    cases,
  };
}

async function draftFromModel(
  task: TaskRecord,
  model: NonNullable<Awaited<ReturnType<typeof findAgentModel>>>,
  projectName: string,
  environmentName: string,
  excerpt: string,
  knowledge: Awaited<ReturnType<typeof activeKnowledgeForPrompt>>,
  systemPrompt: string,
) {
  const secret = modelSecret(model);
  if (!secret && model.provider !== "OLLAMA") throw new ApiError(400, "模型密钥不可用");
  const started = Date.now();
  const result = await completeJson({
    provider: model.provider === "RULES" ? "OPENAI" : model.provider,
    model: model.model,
    baseUrl: model.baseUrl,
    apiKey: secret,
    system: systemPrompt,
    user: `项目：${projectName}\n环境：${environmentName || "未选择"}\n\n${knowledgePromptBlock(knowledge)}\n\n需求：\n${task.prompt}\n\n补充材料：\n${excerpt || "无"}`,
  });
  await addEvent(task.id, { kind: "MODEL", name: "模型返回", summary: result.note, status: "ok", durationMs: Date.now() - started });
  let parsed: ReturnType<typeof casesFromModelText>;
  try {
    parsed = casesFromModelText(result.text, task.id);
  } catch (error) {
    throw new ApiError(502, error instanceof Error ? error.message : "模型没有返回可解析的用例 JSON");
  }
  return { title: task.title, ...parsed };
}

function stamp(item: GeneratedCase, taskId: string, index: number): GeneratedCase {
  return { ...item, originKey: `agent:${taskId}:${index}`.slice(0, 160), confirmStatus: "待确认" };
}

async function confirmSave(user: AppUser, task: TaskRecord, body: Record<string, unknown>, allowed: Set<string>) {
  requireTool(allowed, "save_cases");
  const cases = draftCases(task.draft);
  const indexes = numberList(body.caseIndexes);
  const feedbacks = await prisma.agentCaseFeedback.findMany({
    where: { taskId: task.id },
    select: { caseIndex: true, decision: true, revision: true },
  });
  const selected = applyFeedbackToCases(cases, feedbacks, indexes);
  if (selected.length === 0) throw new ApiError(400, "请至少勾选一条草稿");
  const saved = await saveGeneratedCases(user, task.projectId, selected);
  const ids = [...new Set([...stringList(task.savedCaseIds), ...saved.items.map((item) => item.id)])];
  await prisma.agentTask.update({
    where: { id: task.id },
    data: { status: "DONE", savedCaseIds: ids },
  });
  await addEvent(task.id, {
    kind: "CONFIRM",
    name: "保存用例",
    summary: `已写入 ${saved.items.length} 条草稿：${saved.items.map((item) => item.code).join("、")}。状态为草稿，没有自动执行。`,
    status: "ok",
  });
  await writeAudit({ userId: user.id, action: "agent.save_cases", resource: `agent:${task.id}`, detail: `保存 ${saved.items.length} 条草稿` });
}

async function confirmBrowser(task: TaskRecord, body: Record<string, unknown>, allowed: Set<string>) {
  requireTool(allowed, "browser_check");
  if (!task.environmentId) throw new ApiError(400, "请先选择测试环境");
  const environment = await prisma.environment.findFirst({ where: { id: task.environmentId, projectId: task.projectId } });
  if (!environment) throw new ApiError(404, "测试环境不存在");
  const gate = await passiveTargetGate(environment.baseUrl, environment.automationEnabled);
  if (!gate.ok) throw new ApiError(400, gate.reason);
  const url = resolveBrowserTarget(gate.baseUrl, String(body.path || "/"));
  const started = Date.now();
  const result = await inspectPage({ url, taskId: task.id });
  const summary = result.redirected
    ? "页面跳转到了其他站点，已停止，没有保存截图。"
    : `已打开所选环境页面。标题：${result.title || "无"}。控制台错误 ${result.errors.length} 条。${result.errors.slice(0, 3).join("；")}`;
  await addEvent(task.id, { kind: "TOOL", name: "浏览器只读检查", summary: redactSecrets(summary), status: result.redirected ? "error" : "ok", durationMs: Date.now() - started });
}

async function confirmRun(user: AppUser, task: TaskRecord, body: Record<string, unknown>, allowed: Set<string>) {
  requireTool(allowed, "create_api_task");
  if (!task.environmentId) throw new ApiError(400, "请先选择测试环境");
  const saved = await prisma.testCase.findMany({
    where: { id: { in: stringList(task.savedCaseIds) }, projectId: task.projectId },
    select: { id: true, code: true, status: true, type: true },
  });
  const active = saved.filter((item) => item.type === "API" && item.status === "ACTIVE");
  const requested = stringList(body.caseIds);
  const caseIds = (requested.length ? active.filter((item) => requested.includes(item.id)) : active).map((item) => item.id);
  if (caseIds.length === 0) {
    const codes = saved.map((item) => `${item.code}(${item.status})`).join("、") || "无";
    throw new ApiError(400, `没有可执行的已启用接口用例。当前相关用例：${codes}。请先在用例库启用，Agent 不会自动启用，也不会自动执行。`);
  }
  const created = await createAutomationTask(user, {
    projectId: task.projectId,
    environmentId: task.environmentId,
    caseIds,
    title: `Agent：${task.title}`.slice(0, 120),
  });
  await addEvent(task.id, {
    kind: "CONFIRM",
    name: "创建接口执行任务",
    summary: `已创建接口任务 ${created.item.id}，状态 ${created.item.status}。报告见接口自动化。`,
    status: "ok",
  });
  await writeAudit({ userId: user.id, action: "agent.create_run", resource: `agent:${task.id}`, detail: `创建接口任务 ${created.item.id}` });
}

async function executionPlan(
  environment: { name: string; baseUrl: string; automationEnabled: boolean } | null,
  savedCases: Array<{ id: string; code: string; title: string; status: string; type: string }>,
) {
  const active = savedCases.filter((item) => item.type === "API" && item.status === "ACTIVE");
  const inactive = savedCases.filter((item) => !(item.type === "API" && item.status === "ACTIVE"));
  if (!environment) {
    return { blockedReason: "未选择环境，不能打开页面或创建执行任务。", active, inactive };
  }
  const gate = await passiveTargetGate(environment.baseUrl, environment.automationEnabled);
  return { blockedReason: gate.ok ? "" : gate.reason, active, inactive };
}

function requireTool(allowed: Set<string>, name: AgentToolName) {
  if (!allowed.has(name)) throw new ApiError(400, `本次任务没有允许「${toolByName(name)?.label || name}」`);
}

async function addEvent(taskId: string, event: { kind: string; name: string; summary: string; status: string; durationMs?: number }) {
  await prisma.agentEvent.create({
    data: {
      taskId,
      kind: event.kind,
      name: event.name.slice(0, 80),
      summary: redactSecrets(event.summary).slice(0, 4000),
      status: event.status,
      durationMs: event.durationMs,
    },
  });
}

function draftCases(value: unknown): GeneratedCase[] {
  if (!value || typeof value !== "object") return [];
  const cases = (value as { cases?: unknown }).cases;
  return Array.isArray(cases) ? cases as GeneratedCase[] : [];
}

function stringList(value: unknown) {
  return Array.isArray(value) ? value.map((item) => String(item || "")).filter(Boolean) : [];
}

function numberList(value: unknown) {
  if (!Array.isArray(value)) return [];
  return value.map((item) => Number(item)).filter((item) => Number.isInteger(item) && item >= 0).slice(0, 30);
}

function screenshotPath(taskId: string) {
  const dir = path.resolve(artifactDir(), "agent");
  const file = path.resolve(dir, `agent-${taskId}.png`);
  if (!file.startsWith(`${dir}${path.sep}`)) throw new ApiError(400, "截图路径无效");
  return file;
}

async function screenshotExists(taskId: string) {
  try {
    await access(screenshotPath(taskId));
    return true;
  } catch {
    return false;
  }
}
