import type { AgentFeedbackDecision, AgentProvider, KnowledgeKind } from "@/generated/prisma/client";
import { draftSystemPrompt } from "@/lib/agent/draft";
import { containsSecretMaterial, redactSecrets } from "@/lib/agent/redact";
import { ApiError } from "@/lib/errors";
import { prisma, type AppUser } from "@/lib/prisma";
import { requireProjectRole } from "@/server/access";
import { accessibleProjectWhere } from "@/server/scope";
import { writeAudit } from "@/server/shared";
import type { GeneratedCase } from "@/server/case-generator";

const decisions = new Set<AgentFeedbackDecision>(["ACCEPTED", "REVISED", "REJECTED"]);
const kinds = new Set<KnowledgeKind>(["TERM", "RULE", "CONVENTION", "BOUNDARY", "CASE_STYLE", "ENVIRONMENT", "LIMIT"]);

export type UsedKnowledge = { id: string; kind: KnowledgeKind; title: string; excerpt: string };

export async function publishedPrompt() {
  const row = await prisma.agentPromptVersion.findFirst({
    where: { status: "PUBLISHED" },
    orderBy: { version: "desc" },
  });
  if (!row) return { version: 0, body: draftSystemPrompt };
  return { version: row.version, body: row.body };
}

export async function activeKnowledgeForPrompt(projectId: string): Promise<UsedKnowledge[]> {
  const rows = await prisma.projectKnowledge.findMany({
    where: { projectId, status: "ACTIVE" },
    orderBy: { updatedAt: "desc" },
    take: 12,
    select: { id: true, kind: true, title: true, body: true },
  });
  return rows.map((item) => ({
    id: item.id,
    kind: item.kind,
    title: item.title.slice(0, 80),
    excerpt: redactSecrets(item.body).slice(0, 400),
  }));
}

export function knowledgePromptBlock(items: UsedKnowledge[]) {
  if (items.length === 0) return "已确认的项目知识：无。不要把本次材料写成长期规则。";
  const lines = items.map((item) => `- [${item.kind}] ${item.title}：${item.excerpt}`);
  return `已确认的项目知识（只适用于当前项目，不能当成其他项目的规则）：\n${lines.join("\n")}\n若知识与本次需求冲突，写入 questions，不要擅自覆盖需求。`;
}

export function knowledgeFromDraft(value: unknown): UsedKnowledge[] {
  if (!value || typeof value !== "object") return [];
  const rows = (value as { knowledge?: unknown }).knowledge;
  if (!Array.isArray(rows)) return [];
  return rows.flatMap((row) => {
    if (!row || typeof row !== "object") return [];
    const item = row as Record<string, unknown>;
    const kind = String(item.kind || "");
    if (!kinds.has(kind as KnowledgeKind)) return [];
    const title = redactSecrets(String(item.title || "")).slice(0, 80);
    if (!title) return [];
    return [{
      id: String(item.id || ""),
      kind: kind as KnowledgeKind,
      title,
      excerpt: redactSecrets(String(item.excerpt || "")).slice(0, 400),
    }];
  }).slice(0, 12);
}

export async function submitCaseFeedback(user: AppUser, taskId: string, input: unknown) {
  const body = record(input);
  const task = await prisma.agentTask.findFirst({
    where: { id: taskId, project: accessibleProjectWhere(user) },
  });
  if (!task) throw new ApiError(404, "Agent 任务不存在");
  await requireProjectRole(user, task.projectId, "MEMBER");
  if (task.status !== "AWAITING_CONFIRM" && task.status !== "DONE") {
    throw new ApiError(400, "草稿还没生成，不能提交反馈");
  }
  const cases = draftCaseList(task.draft);
  const caseIndex = Number(body.caseIndex);
  if (!Number.isInteger(caseIndex) || caseIndex < 0 || caseIndex >= cases.length) {
    throw new ApiError(400, "用例不存在");
  }
  const decision = String(body.decision || "") as AgentFeedbackDecision;
  if (!decisions.has(decision)) throw new ApiError(400, "请选择采纳、修改后采纳或退回");
  const reason = cleanText(body.reason, 1000);
  const revision = decision === "REVISED" ? revisionText(body.revision, cases[caseIndex]) : "";
  if (decision === "REJECTED" && reason.length < 2) throw new ApiError(400, "退回时请填写原因");
  if (decision === "REVISED" && !revision) throw new ApiError(400, "修改后采纳需要填写修改内容");
  const item = await prisma.agentCaseFeedback.upsert({
    where: { taskId_caseIndex: { taskId: task.id, caseIndex } },
    create: {
      projectId: task.projectId,
      taskId: task.id,
      caseIndex,
      caseTitle: cases[caseIndex]?.title || "未命名",
      decision,
      reason,
      revision,
      provider: task.provider,
      modelName: task.modelName,
      modelLabel: task.modelLabel,
      promptVersion: task.promptVersion,
      userId: user.id,
    },
    update: {
      caseTitle: cases[caseIndex]?.title || "未命名",
      decision,
      reason,
      revision,
      userId: user.id,
      provider: task.provider,
      modelName: task.modelName,
      modelLabel: task.modelLabel,
      promptVersion: task.promptVersion,
    },
  });
  await writeAudit({
    userId: user.id,
    action: "agent.feedback",
    resource: `agent:${task.id}`,
    detail: `用例 ${caseIndex + 1} ${decision}`,
  });
  return { item: presentFeedback(item) };
}

export async function deleteCaseFeedback(user: AppUser, taskId: string, input: unknown) {
  const task = await prisma.agentTask.findFirst({
    where: { id: taskId, project: accessibleProjectWhere(user) },
  });
  if (!task) throw new ApiError(404, "Agent 任务不存在");
  await requireProjectRole(user, task.projectId, "MEMBER");
  const caseIndex = Number(record(input).caseIndex);
  if (!Number.isInteger(caseIndex) || caseIndex < 0) throw new ApiError(400, "用例不存在");
  const existing = await prisma.agentCaseFeedback.findUnique({
    where: { taskId_caseIndex: { taskId: task.id, caseIndex } },
  });
  if (!existing || existing.projectId !== task.projectId) throw new ApiError(404, "反馈不存在");
  await prisma.agentCaseFeedback.delete({ where: { id: existing.id } });
  await writeAudit({ userId: user.id, action: "agent.feedback.delete", resource: `agent:${task.id}`, detail: `删除用例 ${caseIndex + 1} 的反馈` });
  return { ok: true };
}

export async function feedbacksForTask(taskId: string) {
  const rows = await prisma.agentCaseFeedback.findMany({
    where: { taskId },
    orderBy: { caseIndex: "asc" },
    include: { user: { select: { name: true } } },
  });
  return rows.map((item) => ({ ...presentFeedback(item), userName: item.user.name }));
}

export function applyFeedbackToCases(cases: GeneratedCase[], feedbacks: Array<{ caseIndex: number; decision: AgentFeedbackDecision; revision: string }>, indexes: number[]) {
  const byIndex = new Map(feedbacks.map((item) => [item.caseIndex, item]));
  return indexes.map((index) => {
    const item = cases[index];
    if (!item) return null;
    const feedback = byIndex.get(index);
    if (feedback?.decision === "REJECTED") throw new ApiError(400, `「${item.title}」已退回，不能保存`);
    if (feedback?.decision === "REVISED") return mergeRevision(item, feedback.revision);
    return item;
  }).filter((item): item is GeneratedCase => Boolean(item));
}

export async function listProjectKnowledge(user: AppUser, projectId: string) {
  await requireProjectRole(user, projectId, "MEMBER");
  const items = await prisma.projectKnowledge.findMany({
    where: { projectId },
    orderBy: { updatedAt: "desc" },
    include: { createdBy: { select: { name: true } } },
  });
  return { items: items.map(presentKnowledge) };
}

export async function createProjectKnowledge(user: AppUser, projectId: string, input: unknown) {
  await requireProjectRole(user, projectId, "MEMBER");
  const body = record(input);
  const kind = String(body.kind || "") as KnowledgeKind;
  if (!kinds.has(kind)) throw new ApiError(400, "请选择知识类型");
  const title = cleanText(body.title, 80);
  const text = cleanText(body.body, 2000);
  if (title.length < 2 || text.length < 2) throw new ApiError(400, "请填写标题和内容");
  const status = body.status === "SUGGESTED" ? "SUGGESTED" : "ACTIVE";
  const item = await prisma.projectKnowledge.create({
    data: { projectId, kind, title, body: text, status, createdById: user.id },
    include: { createdBy: { select: { name: true } } },
  });
  await writeAudit({ userId: user.id, action: "knowledge.create", resource: `project:${projectId}`, detail: `${status} ${title}` });
  return { item: presentKnowledge(item) };
}

export async function deleteProjectKnowledge(user: AppUser, projectId: string, knowledgeId: string) {
  await requireProjectRole(user, projectId, "MEMBER");
  const existing = await prisma.projectKnowledge.findFirst({ where: { id: knowledgeId, projectId } });
  if (!existing) throw new ApiError(404, "知识不存在");
  await prisma.projectKnowledge.delete({ where: { id: existing.id } });
  await writeAudit({ userId: user.id, action: "knowledge.delete", resource: `project:${projectId}`, detail: existing.title.slice(0, 80) });
  return { ok: true };
}

export async function confirmProjectKnowledge(user: AppUser, projectId: string, knowledgeId: string) {
  await requireProjectRole(user, projectId, "MEMBER");
  const existing = await prisma.projectKnowledge.findFirst({ where: { id: knowledgeId, projectId } });
  if (!existing) throw new ApiError(404, "知识不存在");
  const item = await prisma.projectKnowledge.update({
    where: { id: existing.id },
    data: { status: "ACTIVE" },
    include: { createdBy: { select: { name: true } } },
  });
  await writeAudit({ userId: user.id, action: "knowledge.confirm", resource: `project:${projectId}`, detail: existing.title.slice(0, 80) });
  return { item: presentKnowledge(item) };
}

export async function projectLearningSummary(user: AppUser, projectId: string) {
  await requireProjectRole(user, projectId, "MEMBER");
  const [feedbacks, tasks, knowledge] = await Promise.all([
    prisma.agentCaseFeedback.groupBy({
      by: ["decision"],
      where: { projectId },
      _count: { _all: true },
    }),
    prisma.agentTask.findMany({
      where: { projectId },
      select: { savedCaseIds: true },
    }),
    prisma.projectKnowledge.count({ where: { projectId, status: "ACTIVE" } }),
  ]);
  const savedIds = [...new Set(tasks.flatMap((item) => stringList(item.savedCaseIds)))];
  const results = savedIds.length
    ? await prisma.caseResult.findMany({
      where: { testCaseId: { in: savedIds }, testRun: { projectId } },
      select: { testCaseId: true, status: true, errorMessage: true, createdAt: true },
      orderBy: { createdAt: "desc" },
    })
    : [];
  const latest = new Map<string, { status: string; errorMessage: string | null }>();
  for (const result of results) {
    if (!latest.has(result.testCaseId)) latest.set(result.testCaseId, result);
  }
  const executed = [...latest.values()];
  const reasons = await prisma.agentCaseFeedback.findMany({
    where: { projectId, decision: { in: ["REVISED", "REJECTED"] }, reason: { not: "" } },
    orderBy: { updatedAt: "desc" },
    take: 8,
    select: { id: true, taskId: true, caseIndex: true, reason: true, decision: true, caseTitle: true, updatedAt: true },
  });
  const count = (decision: AgentFeedbackDecision) => feedbacks.find((item) => item.decision === decision)?._count._all || 0;
  return {
    accepted: count("ACCEPTED"),
    revised: count("REVISED"),
    rejected: count("REJECTED"),
    knowledge,
    saved: savedIds.length,
    executed: executed.length,
    passed: executed.filter((item) => item.status === "PASSED").length,
    failed: executed.filter((item) => item.status === "FAILED").length,
    failures: executed.filter((item) => item.status === "FAILED" && item.errorMessage).slice(0, 8).map((item) => redactSecrets(item.errorMessage || "").slice(0, 200)),
    reasons: reasons.map((item) => ({
      id: item.id,
      taskId: item.taskId,
      caseIndex: item.caseIndex,
      decision: item.decision,
      caseTitle: item.caseTitle,
      reason: item.reason,
      updatedAt: item.updatedAt,
    })),
    note: "执行失败来自现有执行记录，不自动解释成模型错误，也不会因此调整权限或配置。",
  };
}

export async function listPromptAdmin(user: AppUser) {
  assertPlatformAdmin(user);
  const [versions, suggestions] = await Promise.all([
    prisma.agentPromptVersion.findMany({ orderBy: { version: "desc" }, include: { createdBy: { select: { name: true } } } }),
    prisma.agentPromptSuggestion.findMany({
      where: { status: "PENDING" },
      orderBy: { createdAt: "desc" },
      take: 20,
      include: { createdBy: { select: { name: true } }, project: { select: { name: true } } },
    }),
  ]);
  return {
    versions: versions.map((item) => ({
      id: item.id,
      version: item.version,
      body: item.body,
      note: item.note,
      status: item.status,
      publishedAt: item.publishedAt,
      createdAt: item.createdAt,
      createdBy: item.createdBy?.name || "系统",
    })),
    suggestions: suggestions.map((item) => ({
      id: item.id,
      baseVersion: item.baseVersion,
      body: item.body,
      note: item.note,
      status: item.status,
      createdAt: item.createdAt,
      createdBy: item.createdBy.name,
      projectName: item.project?.name || "",
    })),
  };
}

export async function publishPromptVersion(user: AppUser, input: unknown) {
  const admin = assertPlatformAdmin(user);
  const body = record(input);
  const text = cleanPrompt(body.body);
  const note = cleanText(body.note, 500);
  if (note.length < 2) throw new ApiError(400, "请填写变更说明");
  const suggestionId = String(body.suggestionId || "");
  const latest = await prisma.agentPromptVersion.aggregate({ _max: { version: true } });
  const version = (latest._max.version || 0) + 1;
  await prisma.$transaction(async (tx) => {
    await tx.agentPromptVersion.updateMany({ where: { status: "PUBLISHED" }, data: { status: "RETIRED" } });
    await tx.agentPromptVersion.create({
      data: { version, body: text, note, status: "PUBLISHED", createdById: admin.id, publishedAt: new Date() },
    });
    if (suggestionId) {
      await tx.agentPromptSuggestion.updateMany({ where: { id: suggestionId, status: "PENDING" }, data: { status: "APPLIED" } });
    }
  });
  await writeAudit({ userId: admin.id, action: "prompt.publish", resource: "agent:prompt", detail: `发布版本 ${version}` });
  return listPromptAdmin(admin);
}

export async function rollbackPromptVersion(user: AppUser, input: unknown) {
  const admin = assertPlatformAdmin(user);
  const id = String(record(input).id || "");
  const target = await prisma.agentPromptVersion.findUnique({ where: { id } });
  if (!target) throw new ApiError(404, "版本不存在");
  if (target.status === "PUBLISHED") throw new ApiError(400, "这个版本已经是当前版本");
  await prisma.$transaction(async (tx) => {
    await tx.agentPromptVersion.updateMany({ where: { status: "PUBLISHED" }, data: { status: "RETIRED" } });
    await tx.agentPromptVersion.update({ where: { id: target.id }, data: { status: "PUBLISHED", publishedAt: new Date() } });
  });
  await writeAudit({ userId: admin.id, action: "prompt.rollback", resource: "agent:prompt", detail: `回退到版本 ${target.version}` });
  return listPromptAdmin(admin);
}

export async function suggestPromptFromFeedback(user: AppUser) {
  const admin = assertPlatformAdmin(user);
  const current = await publishedPrompt();
  const rows = await prisma.agentCaseFeedback.findMany({
    where: { decision: { in: ["REVISED", "REJECTED"] }, reason: { not: "" } },
    orderBy: { updatedAt: "desc" },
    take: 30,
    select: { reason: true, decision: true, projectId: true },
  });
  const reasons = [...new Set(rows.map((item) => item.reason))].slice(0, 8);
  const note = reasons.length
    ? `根据 ${rows.length} 条退回或修改原因整理，尚未发布。\n${reasons.map((item) => `- ${item}`).join("\n")}`
    : "最近没有退回或修改原因。这条建议只是占位，尚未发布。";
  const extra = reasons.length
    ? `\n\n补充约定（待审核，来自人工反馈，尚未发布）：\n${reasons.map((item) => `- ${item}`).join("\n")}`
    : "";
  const item = await prisma.agentPromptSuggestion.create({
    data: {
      projectId: rows[0]?.projectId || null,
      baseVersion: current.version,
      body: `${current.body}${extra}`.slice(0, 8000),
      note: note.slice(0, 2000),
      status: "PENDING",
      createdById: admin.id,
    },
  });
  await writeAudit({ userId: admin.id, action: "prompt.suggest", resource: "agent:prompt", detail: `建议 ${item.id}` });
  return listPromptAdmin(admin);
}

export async function dismissPromptSuggestion(user: AppUser, input: unknown) {
  const admin = assertPlatformAdmin(user);
  const id = String(record(input).id || "");
  const existing = await prisma.agentPromptSuggestion.findUnique({ where: { id } });
  if (!existing) throw new ApiError(404, "建议不存在");
  await prisma.agentPromptSuggestion.update({ where: { id }, data: { status: "DISMISSED" } });
  await writeAudit({ userId: admin.id, action: "prompt.dismiss", resource: "agent:prompt", detail: `忽略建议 ${id}` });
  return listPromptAdmin(admin);
}

function assertPlatformAdmin(user: AppUser) {
  if (user.platformRole !== "PLATFORM_ADMIN") throw new ApiError(403, "需要平台管理员权限");
  return user;
}

function presentFeedback(item: {
  id: string;
  caseIndex: number;
  caseTitle: string;
  decision: AgentFeedbackDecision;
  reason: string;
  revision: string;
  provider: AgentProvider;
  modelName: string;
  modelLabel: string;
  promptVersion: number;
  createdAt: Date;
  updatedAt: Date;
}) {
  return {
    id: item.id,
    caseIndex: item.caseIndex,
    caseTitle: item.caseTitle,
    decision: item.decision,
    reason: item.reason,
    revision: item.revision,
    provider: item.provider,
    modelName: item.modelName,
    modelLabel: item.modelLabel,
    promptVersion: item.promptVersion,
    createdAt: item.createdAt,
    updatedAt: item.updatedAt,
  };
}

function presentKnowledge(item: {
  id: string;
  kind: KnowledgeKind;
  title: string;
  body: string;
  status: "ACTIVE" | "SUGGESTED";
  createdAt: Date;
  updatedAt: Date;
  createdBy: { name: string };
}) {
  return {
    id: item.id,
    kind: item.kind,
    title: item.title,
    body: item.body,
    status: item.status,
    createdAt: item.createdAt,
    updatedAt: item.updatedAt,
    createdBy: item.createdBy.name,
  };
}

function mergeRevision(item: GeneratedCase, raw: string): GeneratedCase {
  let parsed: Record<string, unknown> = {};
  try {
    const value = JSON.parse(raw) as unknown;
    if (value && typeof value === "object") parsed = value as Record<string, unknown>;
  } catch {
    return item;
  }
  const title = cleanText(parsed.title, 200) || item.title;
  return {
    ...item,
    title,
    steps: cleanText(parsed.steps, 4000) || item.steps,
    expectedResult: cleanText(parsed.expectedResult, 2000) || item.expectedResult,
    precondition: cleanText(parsed.precondition, 2000) || item.precondition,
    confirmStatus: "已确认",
    evidence: "用户修改后采纳的内容，仅用于本次保存。",
  };
}

function revisionText(value: unknown, fallback: { title?: string } | undefined) {
  const source = value && typeof value === "object" ? value as Record<string, unknown> : {};
  const title = cleanText(source.title || fallback?.title, 200);
  const steps = cleanText(source.steps, 4000);
  const expectedResult = cleanText(source.expectedResult, 2000);
  const precondition = cleanText(source.precondition, 2000);
  if (!steps && !expectedResult && !precondition) return "";
  return JSON.stringify({ title, steps, expectedResult, precondition });
}

function cleanPrompt(value: unknown) {
  const text = cleanText(value, 8000);
  if (text.length < 20) throw new ApiError(400, "提示词过短");
  return text;
}

function cleanText(value: unknown, max: number) {
  const text = redactSecrets(String(value || "").trim()).slice(0, max);
  if (containsSecretMaterial(String(value || ""))) throw new ApiError(400, "内容里不能包含密钥、密码或 Token");
  return text;
}

function draftCaseList(value: unknown) {
  if (!value || typeof value !== "object") return [];
  const cases = (value as { cases?: unknown }).cases;
  if (!Array.isArray(cases)) return [];
  return cases.map((item) => {
    const row = item && typeof item === "object" ? item as Record<string, unknown> : {};
    return { title: String(row.title || "").slice(0, 200) };
  });
}

function record(value: unknown) {
  return value && typeof value === "object" ? value as Record<string, unknown> : {};
}

function stringList(value: unknown) {
  return Array.isArray(value) ? value.map((item) => String(item || "")).filter(Boolean) : [];
}
