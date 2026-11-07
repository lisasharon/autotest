import { Prisma } from "@/generated/prisma/client";
import { explainDiscoveryGap, publicDiscoveryError } from "@/lib/discovery-report";
import { ApiError } from "@/lib/errors";
import { prisma, type AppUser } from "@/lib/prisma";
import { clampDiscovery, DISCOVERY_LIMITS } from "@/lib/task-limits";
import { runDiscovery, type DiscoveryRunResult } from "@/runner/discovery-runner";
import { requireProjectRole } from "@/server/access";
import { passiveTargetGate } from "@/server/execution-targets";
import { accessibleProjectWhere } from "@/server/scope";
import { writeAudit } from "@/server/shared";

export async function discoveryCatalog(user: AppUser) {
  const environments = await prisma.environment.findMany({
    where: { project: accessibleProjectWhere(user), automationEnabled: true },
    orderBy: { name: "asc" },
    select: { id: true, name: true, baseUrl: true, project: { select: { id: true, name: true, isSeed: true } } },
  });
  const items = [];
  for (const environment of environments) {
    const gate = await passiveTargetGate(environment.baseUrl, true);
    if (!gate.ok) continue;
    items.push({ id: environment.id, name: environment.name, baseUrl: environment.baseUrl, project: environment.project, demo: environment.project.isSeed || environment.baseUrl.includes("127.0.0.1") });
  }
  return { environments: items };
}

export async function listApprovedFindings(user: AppUser, projectId: string, environmentId: string) {
  if (!projectId || !environmentId) return { items: [] };
  await requireProjectRole(user, projectId, "MEMBER");
  const items = await prisma.discoveryFinding.findMany({
    where: { classification: "APPROVED_READ_ONLY", method: "GET", task: { projectId, environmentId } },
    select: { id: true, method: true, path: true, sourcePage: true },
    orderBy: { path: "asc" },
  });
  return { items };
}

export async function listDiscoveryTasks(user: AppUser) {
  const items = await prisma.discoveryTask.findMany({
    where: { project: accessibleProjectWhere(user) },
    orderBy: { createdAt: "desc" },
    take: 30,
    include: {
      project: { select: { id: true, name: true, key: true, isSeed: true } },
      environment: { select: { name: true, baseUrl: true } },
      startedBy: { select: { name: true } },
    },
  });
  return { items: items.map(presentTask) };
}

export async function createDiscoveryTask(user: AppUser, input: unknown) {
  const body = input && typeof input === "object" ? input as { projectId?: string; environmentId?: string; startPath?: string; maxPages?: number; maxDepth?: number; maxDurationMs?: number } : {};
  const projectId = body.projectId || "";
  const environmentId = body.environmentId || "";
  if (!projectId || !environmentId) throw new ApiError(400, "请选择项目和环境");
  await requireProjectRole(user, projectId, "MEMBER");
  const environment = await prisma.environment.findFirst({ where: { id: environmentId, projectId } });
  if (!environment) throw new ApiError(404, "测试环境不存在");
  const gate = await passiveTargetGate(environment.baseUrl, environment.automationEnabled);
  if (!gate.ok) throw new ApiError(400, gate.reason);
  const limits = clampDiscovery(body);
  const startPath = (body.startPath || "/").trim();
  if (!startPath.startsWith("/") || startPath.includes("://") || startPath.startsWith("//")) throw new ApiError(400, "起始路径必须是相对路径");
  const active = await prisma.discoveryTask.count({ where: { environmentId, status: { in: ["QUEUED", "RUNNING"] } } });
  if (active > 0) throw new ApiError(409, "这个环境已有进行中的发现任务");
  const task = await prisma.discoveryTask.create({
    data: {
      projectId,
      environmentId,
      startedById: user.id,
      startPath,
      ...limits,
      status: "QUEUED",
    },
  });
  await writeAudit({ userId: user.id, action: "discovery.start", resource: `project:${projectId}`, detail: `创建未登录发现任务 ${task.id}` });
  return { item: { id: task.id, status: task.status } };
}

export async function processDiscoveryTask(taskId: string) {
  const task = await prisma.discoveryTask.findUnique({ where: { id: taskId }, include: { environment: true, project: { select: { isSeed: true } } } });
  if (!task || task.finishedAt) return;
  if (task.cancelRequested) {
    await finishDiscovery(taskId, { status: "CANCELLED", phase: "任务结束", errorMessage: "用户停止", emptyReason: "用户停止" });
    return;
  }
  const others = await prisma.discoveryTask.count({ where: { status: "RUNNING", id: { not: taskId } } });
  if (others > 0) {
    await finishDiscovery(taskId, { status: "FAILED", phase: "环境校验", errorMessage: "同时只允许一个发现任务", emptyReason: "环境校验失败" });
    return;
  }
  const gate = await passiveTargetGate(task.environment.baseUrl, task.environment.automationEnabled);
  if (!gate.ok) {
    await finishDiscovery(taskId, { status: "FAILED", phase: "环境校验", errorMessage: gate.reason, emptyReason: "环境校验失败" });
    return;
  }
  await prisma.discoveryTask.update({ where: { id: taskId }, data: { status: "RUNNING", startedAt: new Date() } });
  let outcome: Awaited<ReturnType<typeof runDiscovery>>;
  try {
    outcome = await runDiscovery({
    baseUrl: gate.baseUrl,
    startPath: task.startPath,
    maxPages: task.maxPages,
    maxDepth: task.maxDepth,
    maxDurationMs: task.maxDurationMs,
    gapMs: DISCOVERY_LIMITS.gapMs,
    shouldCancel: async () => Boolean((await prisma.discoveryTask.findUnique({ where: { id: taskId }, select: { cancelRequested: true } }))?.cancelRequested),
  });
  } catch {
    await finishDiscovery(taskId, { status: "FAILED", phase: "浏览器启动", errorMessage: "浏览器启动失败", emptyReason: "浏览器启动失败" });
    return;
  }
  try {
    if (outcome.pages.length > 0) await prisma.discoveryPage.createMany({ data: outcome.pages.map((page) => ({ taskId, ...page })) });
    if (outcome.findings.length > 0) {
      await prisma.discoveryFinding.createMany({
        data: outcome.findings.map((finding) => ({
          taskId,
          method: finding.method,
          path: finding.path,
          queryNames: finding.queryNames,
          sourcePage: finding.sourcePage,
          requestType: finding.requestType,
          contentType: finding.contentType.slice(0, 120),
          statusCode: finding.statusCode,
          responseContentType: finding.responseContentType.slice(0, 120),
          durationMs: finding.durationMs,
          schemaSummary: finding.schemaSummary as Prisma.InputJsonValue,
          classification: finding.classification,
          hostNote: finding.hostNote,
          firstSeenAt: finding.seenAt,
          lastSeenAt: finding.seenAt,
        })),
        skipDuplicates: true,
      });
    }
  } catch {
    await finishDiscovery(taskId, {
      status: "FAILED",
      phase: "报告保存",
      errorMessage: "报告保存失败",
      emptyReason: "报告保存失败",
      pagesVisited: outcome.pages.filter((page) => page.visited).length,
      pagesSkipped: outcome.pages.filter((page) => !page.visited).length,
    });
    return;
  }
  const pagesVisited = outcome.pages.filter((page) => page.visited).length;
  const pagesSkipped = outcome.pages.filter((page) => !page.visited).length;
  const summary = discoverySummary(task, gate.baseUrl, outcome, pagesVisited, pagesSkipped);
  await prisma.discoveryTask.update({
    where: { id: taskId },
    data: {
      status: outcome.status,
      finishedAt: new Date(),
      pagesVisited,
      pagesSkipped,
      requestCount: outcome.displayed,
      summary: summary as Prisma.InputJsonValue,
      errorMessage: outcome.errorMessage || null,
    },
  });
}

async function finishDiscovery(taskId: string, input: {
  status: "FAILED" | "CANCELLED" | "TIMEOUT";
  phase: string;
  errorMessage: string;
  emptyReason: string;
  pagesVisited?: number;
  pagesSkipped?: number;
}) {
  await prisma.discoveryTask.update({
    where: { id: taskId },
    data: {
      status: input.status,
      finishedAt: new Date(),
      pagesVisited: input.pagesVisited ?? 0,
      pagesSkipped: input.pagesSkipped ?? 0,
      errorMessage: input.errorMessage,
      summary: {
        phase: input.phase,
        emptyReason: input.emptyReason,
        notice: input.errorMessage,
        pagesVisited: input.pagesVisited ?? 0,
        pagesSkipped: input.pagesSkipped ?? 0,
        requests: 0,
        observedTotal: 0,
        staticFiltered: 0,
        displayed: 0,
        fetchCount: 0,
      },
    },
  });
}

function discoverySummary(task: { project: { isSeed: boolean }; startPath: string; maxPages: number; maxDepth: number; maxDurationMs: number }, baseUrl: string, outcome: DiscoveryRunResult, pagesVisited: number, pagesSkipped: number) {
  const byMethod: Record<string, number> = {};
  const byType: Record<string, number> = {};
  const byStatus: Record<string, number> = {};
  for (const finding of outcome.findings) {
    byMethod[finding.method] = (byMethod[finding.method] || 0) + 1;
    byType[finding.requestType || "其他"] = (byType[finding.requestType || "其他"] || 0) + 1;
    const status = finding.statusCode == null ? "未收到响应" : String(finding.statusCode);
    byStatus[status] = (byStatus[status] || 0) + 1;
  }
  const host = (() => {
    try {
      return new URL(baseUrl).hostname;
    } catch {
      return "";
    }
  })();
  return {
    demo: task.project.isSeed || baseUrl.includes("127.0.0.1") || baseUrl.includes("localhost"),
    startPath: task.startPath,
    phase: outcome.phase,
    emptyReason: outcome.emptyReason,
    limits: { maxPages: task.maxPages, maxDepth: task.maxDepth, maxDurationMs: task.maxDurationMs, concurrency: 1 },
    pagesVisited,
    pagesSkipped,
    requests: outcome.displayed,
    observedTotal: outcome.observedTotal,
    staticFiltered: outcome.staticFiltered,
    displayed: outcome.displayed,
    fetchCount: outcome.fetchCount,
    listenerReady: outcome.listenerReady,
    byMethod,
    byType,
    byStatus,
    byHost: { [host || "目标站点"]: outcome.displayed },
    externalHosts: outcome.externalHosts.map((item) => ({ host: item, note: "待管理员确认，未自动访问" })),
    omitted: outcome.omitted,
    notice: outcome.limitNote || "发现结果来自 Worker 中未登录浏览器对目标环境的被动观察，不是当前平台页面的请求，也不是完整 API 文档。",
  };
}

export async function getDiscoveryTask(user: AppUser, taskId: string) {
  const task = await prisma.discoveryTask.findFirst({
    where: { id: taskId, project: accessibleProjectWhere(user) },
    include: {
      project: { select: { id: true, name: true, key: true, isSeed: true } },
      environment: { select: { id: true, name: true, baseUrl: true } },
      startedBy: { select: { name: true } },
      pages: { orderBy: { createdAt: "asc" } },
      findings: { orderBy: { createdAt: "asc" } },
    },
  });
  if (!task) throw new ApiError(404, "发现任务不存在");
  return { item: { ...presentTask(task), pages: task.pages, findings: task.findings } };
}

export async function cancelDiscoveryTask(user: AppUser, taskId: string) {
  const task = await prisma.discoveryTask.findFirst({ where: { id: taskId, project: accessibleProjectWhere(user) } });
  if (!task) throw new ApiError(404, "发现任务不存在");
  await requireProjectRole(user, task.projectId, "MEMBER");
  await prisma.discoveryTask.update({ where: { id: taskId }, data: { cancelRequested: true } });
  return { item: { id: taskId, cancelRequested: true } };
}

export async function exportDiscovery(user: AppUser, taskId: string, format: string) {
  const data = await getDiscoveryTask(user, taskId);
  const rows = data.item.findings.map((finding) => ({
    method: finding.method,
    path: finding.path,
    queryNames: finding.queryNames,
    sourcePage: finding.sourcePage,
    statusCode: finding.statusCode,
    classification: finding.classification,
    hostNote: finding.hostNote,
  }));
  if (format === "csv") {
    const header = ["method", "path", "queryNames", "sourcePage", "statusCode", "classification", "hostNote"];
    const body = [header.join(","), ...rows.map((row) => header.map((key) => csv(row[key as keyof typeof row])).join(","))].join("\n");
    return { contentType: "text/csv; charset=utf-8", filename: "discovery.csv", body };
  }
  return {
    contentType: "application/json; charset=utf-8",
    filename: "discovery.json",
    body: JSON.stringify({ notice: "脱敏导出。不包含参数值、请求头、响应体或个人财务数据。", findings: rows }, null, 2),
  };
}

function csv(value: unknown) {
  const text = Array.isArray(value) ? value.join("|") : String(value ?? "");
  return `"${text.replace(/"/g, '""').slice(0, 300)}"`;
}

export async function approveFinding(user: AppUser, findingId: string) {
  const finding = await prisma.discoveryFinding.findUnique({ where: { id: findingId }, include: { task: true } });
  if (!finding) throw new ApiError(404, "接口记录不存在");
  await requireProjectRole(user, finding.task.projectId, "PROJECT_ADMIN");
  if (finding.classification !== "OBSERVED_READ_CANDIDATE" || !["GET", "HEAD"].includes(finding.method)) {
    throw new ApiError(400, "只有页面加载中观察到的 GET/HEAD 候选，才能由管理员确认为只读");
  }
  const item = await prisma.discoveryFinding.update({ where: { id: findingId }, data: { classification: "APPROVED_READ_ONLY", hostNote: "管理员确认可做未登录只读检查" } });
  await writeAudit({ userId: user.id, action: "discovery.approve", resource: `project:${finding.task.projectId}`, detail: `确认只读 ${item.method} ${item.path}` });
  return { item: { id: item.id, classification: item.classification } };
}

function presentTask(task: {
  id: string;
  status: string;
  startPath: string;
  createdAt: Date;
  pagesVisited: number;
  pagesSkipped: number;
  requestCount: number;
  summary: unknown;
  errorMessage?: string | null;
  project: { id: string; name: string; key?: string; isSeed: boolean };
  environment: { id?: string; name: string; baseUrl: string };
  startedBy: { name: string };
}) {
  const stored = task.summary && typeof task.summary === "object" ? task.summary as Record<string, unknown> : {};
  const gap = explainDiscoveryGap({
    status: task.status,
    errorMessage: task.errorMessage,
    summary: stored,
    pagesVisited: task.pagesVisited,
    requestCount: task.requestCount,
  });
  const summary = {
    ...stored,
    phase: gap.phase || stored.phase || "",
    emptyReason: gap.emptyReason || stored.emptyReason || "",
    notice: gap.notice || stored.notice || "",
    pagesVisited: stored.pagesVisited ?? task.pagesVisited,
    pagesSkipped: stored.pagesSkipped ?? task.pagesSkipped,
    requests: stored.requests ?? task.requestCount,
    observedTotal: stored.observedTotal ?? task.requestCount,
    staticFiltered: stored.staticFiltered ?? 0,
    displayed: stored.displayed ?? task.requestCount,
    fetchCount: stored.fetchCount ?? null,
  };
  const loopback = task.environment.baseUrl.includes("127.0.0.1") || task.environment.baseUrl.includes("localhost");
  return {
    id: task.id,
    status: task.status,
    startPath: task.startPath,
    createdAt: task.createdAt,
    pagesVisited: task.pagesVisited,
    pagesSkipped: task.pagesSkipped,
    requestCount: task.requestCount,
    errorMessage: publicDiscoveryError(task.errorMessage),
    summary,
    demo: Boolean(stored.demo || task.project.isSeed || loopback),
    project: task.project,
    environment: { id: task.environment.id || "", name: task.environment.name },
    startedBy: task.startedBy,
  };
}
