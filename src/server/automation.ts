import { rm } from "node:fs/promises";
import path from "node:path";
import { Prisma } from "@/generated/prisma/client";
import { ApiError } from "@/lib/errors";
import { artifactDir, intEnv } from "@/lib/config";
import { prisma, type AppUser } from "@/lib/prisma";
import { parseApiSpec, type ApiSpec } from "@/lib/validators";
import { requireProjectRole } from "@/server/access";
import { describeRerunCase } from "@/lib/rerun";
import { isSandboxWrite } from "@/lib/sandbox";
import { executionGate, readEnvironmentVariables } from "@/server/execution-targets";
import { accessibleProjectWhere } from "@/server/scope";
import { redactSpec, writeAudit } from "@/server/shared";

function summarizeSpec(apiSpec: unknown) {
  try {
    const spec = parseApiSpec(apiSpec);
    const path = (spec.path || "").trim();
    if (!path || /^[a-z][a-z0-9+.-]*:/i.test(path) || path.startsWith("//") || spec.url?.trim()) {
      return { error: spec.url?.trim() ? "用例写了完整 URL，接口自动化只使用环境地址加相对路径" : "接口路径必须是相对路径" };
    }
    return {
      method: spec.method,
      path,
      timeoutMs: spec.timeoutMs ?? intEnv("RUNNER_DEFAULT_TIMEOUT_MS", 10000),
      assertions: (spec.assertions || []).map(assertionLabel),
    };
  } catch (error) {
    return { error: error instanceof Error ? error.message : "接口定义不合法" };
  }
}

function assertionLabel(assertion: NonNullable<ApiSpec["assertions"]>[number]) {
  if (assertion.type === "status") return `状态码 ${assertion.expect}`;
  if (assertion.type === "jsonPath") return `JSON ${assertion.path}`;
  if (assertion.type === "header") return `响应头 ${assertion.name}`;
  if (assertion.type === "responseTime") return `响应时间不超过 ${assertion.maxMs} ms`;
  return "响应包含文本";
}

export async function listAutomationTasks(user: AppUser, query: { page: number; pageSize: number; skip: number }, source: "AUTOMATION" | "UI" = "AUTOMATION") {
  const where = { source, project: accessibleProjectWhere(user) };
  const [items, total] = await Promise.all([
    prisma.testRun.findMany({
      where,
      orderBy: { createdAt: "desc" },
      skip: query.skip,
      take: query.pageSize,
      include: {
        project: { select: { id: true, name: true, isSeed: true } },
        environment: { select: { id: true, name: true, baseUrl: true } },
        startedBy: { select: { name: true } },
        results: { select: { status: true } },
      },
    }),
    prisma.testRun.count({ where }),
  ]);
  return {
    items: items.map((item) => ({
      id: item.id,
      title: item.title,
      status: item.status,
      createdAt: item.createdAt,
      startedAt: item.startedAt,
      finishedAt: item.finishedAt,
      project: item.project,
      environment: { id: item.environment.id, name: item.environment.name },
      demo: item.project.isSeed || item.environment.baseUrl.includes("127.0.0.1"),
      startedBy: item.startedBy,
      counts: countResults(item.results),
    })),
    total,
    page: query.page,
    pageSize: query.pageSize,
  };
}

export async function automationCatalog(user: AppUser, projectId?: string, kind: "API" | "UI" = "API") {
  const projects = await prisma.project.findMany({
    where: accessibleProjectWhere(user),
    orderBy: { name: "asc" },
    select: { id: true, name: true, key: true },
  });
  const targetsEnabled = await prisma.allowedBaseUrl.count({ where: { enabled: true } });
  if (!projectId) return { projects, targetsEnabled, environments: [], cases: [] };
  await requireProjectRole(user, projectId, "MEMBER");
  const [environmentRows, cases] = await Promise.all([
    loadExecutionEnvironments(projectId),
    prisma.testCase.findMany({
      where: { projectId, type: kind, status: "ACTIVE" },
      orderBy: { code: "asc" },
      select: { id: true, code: true, title: true, module: true, apiSpec: true, uiSpec: true },
    }),
  ]);
  return {
    projects,
    targetsEnabled,
    environments: environmentRows,
    cases: cases.map((item) => {
      if (kind === "UI") {
        const spec = item.uiSpec && typeof item.uiSpec === "object" ? item.uiSpec as { path?: string; steps?: unknown[] } : null;
        const selectable = Boolean(spec?.path && Array.isArray(spec.steps) && spec.steps.length > 0);
        return {
          id: item.id,
          code: item.code,
          title: item.title,
          module: item.module,
          selectable,
          reason: selectable ? "" : "UI 步骤不完整",
          method: "UI",
          path: spec?.path || "",
          timeoutMs: null,
          assertions: selectable ? [`${spec?.steps?.length || 0} 个步骤`] : [],
        };
      }
      const summary = summarizeSpec(item.apiSpec);
      return {
        id: item.id,
        code: item.code,
        title: item.title,
        module: item.module,
        selectable: !("error" in summary),
        reason: "error" in summary ? summary.error : "",
        method: "error" in summary ? "" : summary.method,
        path: "error" in summary ? "" : summary.path,
        timeoutMs: "error" in summary ? null : summary.timeoutMs,
        assertions: "error" in summary ? [] : summary.assertions,
      };
    }),
  };
}

export async function createAutomationTask(user: AppUser, input: unknown) {
  const body = input && typeof input === "object" ? input as { projectId?: string; environmentId?: string; caseIds?: string[]; title?: string; sourceRunId?: string } : {};
  const projectId = body.projectId || "";
  const environmentId = body.environmentId || "";
  const caseIds = [...new Set(Array.isArray(body.caseIds) ? body.caseIds : [])];
  const sourceRunId = (body.sourceRunId || "").trim();
  const title = (body.title || "").trim() || "接口自动化任务";
  if (!projectId || !environmentId) throw new ApiError(400, "请选择项目和环境");
  if (title.length > 120) throw new ApiError(400, "任务名称过长");
  if (caseIds.length === 0) throw new ApiError(400, "请至少选择一条接口用例");
  if (caseIds.length > 50) throw new ApiError(400, "一次最多执行 50 条用例");
  await requireProjectRole(user, projectId, "MEMBER");
  if (sourceRunId) await assertRerunSubset(user, projectId, sourceRunId, caseIds);
  const environment = await prisma.environment.findFirst({ where: { id: environmentId, projectId } });
  if (!environment) throw new ApiError(404, "测试环境不存在");
  const variableNames = Object.keys(await readEnvironmentVariables(environment));
  const gate = await executionGate(environment.baseUrl, environment.automationEnabled, variableNames);
  if (!gate.ok) throw new ApiError(400, gate.reason);
  const cases = await prisma.testCase.findMany({
    where: { id: { in: caseIds }, projectId, type: "API", status: "ACTIVE" },
  });
  if (cases.length !== caseIds.length) throw new ApiError(400, await unavailableCaseMessage(projectId, caseIds, cases.map((item) => item.id)));
  const ordered = caseIds.map((id) => cases.find((item) => item.id === id)!);
  const planned = ordered.map((item) => {
    const summary = summarizeSpec(item.apiSpec);
    if ("error" in summary) throw new ApiError(400, `${item.code}：${summary.error}`);
    const spec = item.apiSpec && typeof item.apiSpec === "object" ? item.apiSpec as { authRef?: string; cleanup?: string } : {};
    assertSandboxWrite(gate.kind, item, summary.method, `${item.title} ${summary.path}`, spec);
    return { item, summary };
  });
  const snapshot = {
    specSource: "current-cases",
    sourceRunId: sourceRunId || null,
    environment: { id: environment.id, name: environment.name, baseUrl: gate.baseUrl, variables: {} },
    cases: planned.map(({ item }) => ({
      testCaseId: item.id,
      code: item.code,
      title: item.title,
      version: item.version,
      type: item.type,
      apiSpec: item.apiSpec,
    })),
  };
  const timeoutMs = Math.min(Math.max(intEnv("RUN_DEFAULT_TIMEOUT_MS", 300000), 5000), 3_600_000);
  const run = await prisma.testRun.create({
    data: {
      projectId,
      environmentId: environment.id,
      startedById: user.id,
      source: "AUTOMATION",
      title,
      sourceRunId: sourceRunId || null,
      status: "QUEUED",
      timeoutMs,
      caseSnapshot: snapshot as Prisma.InputJsonValue,
      results: {
        create: snapshot.cases.map((item) => ({
          testCaseId: item.testCaseId,
          caseCode: item.code,
          title: item.title,
          caseType: "API" as const,
          caseVersion: item.version,
          status: "QUEUED" as const,
        })),
      },
    },
  });
  await writeAudit({
    userId: user.id,
    action: "automation.start",
    resource: `project:${projectId}`,
    detail: sourceRunId ? `从任务 ${sourceRunId} 再次执行，新任务 ${run.id}` : `创建接口任务 ${run.id}`,
  });
  return { item: { id: run.id, status: run.status } };
}

export async function getAutomationTask(user: AppUser, taskId: string, source: "AUTOMATION" | "UI" = "AUTOMATION") {
  const run = await prisma.testRun.findFirst({
    where: { id: taskId, source, project: accessibleProjectWhere(user) },
    include: {
      project: { select: { id: true, name: true, key: true, isSeed: true } },
      environment: { select: { id: true, name: true, baseUrl: true } },
      sourceRun: { select: { id: true, title: true } },
      startedBy: { select: { name: true } },
      results: { orderBy: { createdAt: "asc" }, include: { artifacts: { select: { id: true, filename: true, contentType: true } } } },
    },
  });
  if (!run) throw new ApiError(404, "任务不存在");
  const counts = countResults(run.results);
  const elapsedMs = run.startedAt ? (run.finishedAt ?? new Date()).getTime() - run.startedAt.getTime() : 0;
  const snapshot = run.caseSnapshot as { cases?: unknown[] };
  return {
    item: {
      id: run.id,
      title: run.title,
      status: run.status,
      createdAt: run.createdAt,
      startedAt: run.startedAt,
      finishedAt: run.finishedAt,
      elapsedMs,
      errorMessage: run.errorMessage,
      jiraKey: run.jiraKey,
      jiraUrl: run.jiraUrl,
      jiraNote: run.jiraNote,
      demo: run.project.isSeed || run.environment.baseUrl.includes("127.0.0.1"),
      project: run.project,
      environment: { id: run.environment.id, name: run.environment.name, baseUrl: run.environment.baseUrl },
      sourceRun: run.sourceRun,
      startedBy: run.startedBy,
      counts,
      plan: Array.isArray(snapshot.cases)
        ? snapshot.cases.map((item) => {
            const row = item as Record<string, unknown>;
            const summary = summarizeSpec(row.apiSpec);
            return {
              code: row.code,
              title: row.title,
              method: "error" in summary ? "" : summary.method,
              path: "error" in summary ? "" : summary.path,
              assertions: "error" in summary ? [] : summary.assertions,
              apiSpec: redactSpec(row.apiSpec),
            };
          })
        : [],
      results: run.results.map((result) => ({
        id: result.id,
        caseCode: result.caseCode,
        title: result.title,
        status: result.status,
        statusCode: result.statusCode,
        durationMs: result.durationMs,
        errorMessage: result.errorMessage,
        assertions: result.assertions,
        outputSummary: result.outputSummary,
        responseMeta: result.responseMeta,
        hasBody: result.artifacts.length > 0,
        log: result.log,
        artifacts: result.artifacts,
      })),
    },
  };
}

export async function deleteAutomationTask(user: AppUser, taskId: string) {
  const run = await prisma.testRun.findFirst({
    where: { id: taskId, source: "AUTOMATION", project: accessibleProjectWhere(user) },
    select: { id: true, projectId: true, title: true, status: true },
  });
  if (!run) throw new ApiError(404, "任务不存在");
  await requireProjectRole(user, run.projectId, "MEMBER");
  if (run.status === "QUEUED" || run.status === "RUNNING") {
    throw new ApiError(409, "任务还在排队或执行，结束后才能删除");
  }
  const artifacts = await prisma.artifact.findMany({
    where: { caseResult: { testRunId: run.id } },
    select: { storagePath: true },
  });
  await prisma.testRun.delete({ where: { id: run.id } });
  await removeTaskFiles(run.id, artifacts.map((item) => item.storagePath));
  await writeAudit({
    userId: user.id,
    action: "automation.delete",
    resource: `project:${run.projectId}`,
    detail: `删除接口任务 ${run.title.slice(0, 80)}`,
  });
  return { ok: true };
}

async function removeTaskFiles(taskId: string, storagePaths: string[]) {
  const root = path.resolve(artifactDir());
  const relatives = new Set<string>([taskId]);
  for (const item of storagePaths) {
    const relative = item.replaceAll("\\", "/").replace(/^\/+/, "");
    if (relative && !relative.includes("..")) relatives.add(relative);
  }
  for (const relative of relatives) {
    const full = path.resolve(root, relative);
    if (full === root || !full.startsWith(`${root}${path.sep}`)) continue;
    await rm(full, { recursive: true, force: true }).catch(() => undefined);
  }
}

export async function previewAutomationRerun(user: AppUser, taskId: string) {
  const run = await prisma.testRun.findFirst({
    where: { id: taskId, source: "AUTOMATION", project: accessibleProjectWhere(user) },
    include: {
      project: { select: { id: true, name: true } },
      results: { orderBy: { createdAt: "asc" }, select: { testCaseId: true, caseCode: true, title: true, status: true, caseVersion: true } },
    },
  });
  if (!run) throw new ApiError(404, "任务不存在");
  await requireProjectRole(user, run.projectId, "MEMBER");
  const snapshotCases = snapshotRows(run.caseSnapshot);
  const ids = [...new Set(run.results.map((item) => item.testCaseId))];
  const live = await prisma.testCase.findMany({ where: { id: { in: ids }, projectId: run.projectId } });
  const liveMap = new Map(live.map((item) => [item.id, item]));
  const environments = await loadExecutionEnvironments(run.projectId);
  const cases = run.results.map((result) => {
    const snap = snapshotCases.find((item) => item.testCaseId === result.testCaseId);
    const current = liveMap.get(result.testCaseId) || null;
    const summary = current ? summarizeSpec(current.apiSpec) : null;
    const state = describeRerunCase({
      snapshotVersion: snap?.version ?? result.caseVersion,
      current: current ? { status: current.status, type: current.type, version: current.version } : null,
      specError: summary && "error" in summary ? summary.error : null,
    });
    return {
      id: result.testCaseId,
      code: current?.code || result.caseCode,
      title: current?.title || result.title,
      previousStatus: result.status,
      snapshotVersion: snap?.version ?? result.caseVersion,
      currentVersion: current?.version ?? null,
      ...state,
    };
  });
  const title = run.title.includes("再次执行") ? run.title : `${run.title}（再次执行）`;
  return {
    source: {
      id: run.id,
      title: run.title,
      project: run.project,
      environmentId: run.environmentId,
    },
    title: title.slice(0, 120),
    environments,
    cases,
    failedCount: cases.filter((item) => item.previousStatus === "FAILED").length,
  };
}

async function loadExecutionEnvironments(projectId: string) {
  const environments = await prisma.environment.findMany({ where: { projectId }, orderBy: { name: "asc" } });
  const rows = [];
  for (const item of environments) {
    const names = Object.keys(await readEnvironmentVariables(item).catch(() => ({})));
    const gate = await executionGate(item.baseUrl, item.automationEnabled, names);
    rows.push({
      id: item.id,
      name: item.name,
      baseUrl: item.baseUrl,
      automationEnabled: item.automationEnabled,
      runnable: gate.ok,
      reason: gate.ok ? "" : gate.reason,
    });
  }
  return rows;
}

async function assertRerunSubset(user: AppUser, projectId: string, sourceRunId: string, caseIds: string[]) {
  const source = await prisma.testRun.findFirst({
    where: { id: sourceRunId, source: "AUTOMATION", projectId, project: accessibleProjectWhere(user) },
    select: { results: { select: { testCaseId: true } } },
  });
  if (!source) throw new ApiError(404, "来源任务不存在");
  const allowed = new Set(source.results.map((item) => item.testCaseId));
  if (caseIds.some((id) => !allowed.has(id))) throw new ApiError(400, "只能重跑来源任务中的用例");
}

async function unavailableCaseMessage(projectId: string, requested: string[], foundIds: string[]) {
  const found = new Set(foundIds);
  const missing = requested.filter((id) => !found.has(id));
  const rows = await prisma.testCase.findMany({
    where: { id: { in: missing } },
    select: { id: true, code: true, status: true, type: true, version: true, projectId: true, apiSpec: true },
  });
  const messages = missing.map((id) => {
    const row = rows.find((item) => item.id === id);
    if (!row || row.projectId !== projectId) return "有用例已删除或不属于该项目";
    const summary = summarizeSpec(row.apiSpec);
    const state = describeRerunCase({
      snapshotVersion: row.version,
      current: { status: row.status, type: row.type, version: row.version },
      specError: "error" in summary ? summary.error : null,
    });
    return `${row.code}：${state.reason || "不能执行"}`;
  });
  return messages[0] || "只能执行本项目中有效的接口用例";
}

function snapshotRows(snapshot: unknown) {
  const cases = snapshot && typeof snapshot === "object" && Array.isArray((snapshot as { cases?: unknown[] }).cases)
    ? (snapshot as { cases: unknown[] }).cases
    : [];
  return cases.map((item) => {
    const row = item && typeof item === "object" ? item as { testCaseId?: string; version?: number } : {};
    return { testCaseId: row.testCaseId || "", version: Number(row.version || 0) };
  });
}

function assertSandboxWrite(
  kind: string | undefined,
  item: { code: string; precondition: string; expectedResult: string },
  method: string,
  text: string,
  spec: { authRef?: string; accountRef?: string; cleanup?: string },
) {
  if (!isSandboxWrite({ method, text })) return;
  if (kind !== "SANDBOX") throw new ApiError(400, `${item.code} 的写操作只能在管理员启用且已备齐的沙箱环境执行`);
  if (!item.precondition.trim() || !item.expectedResult.trim() || !spec.cleanup?.trim()) {
    throw new ApiError(400, `${item.code} 的沙箱写操作需要前置条件、预期状态变化和清理方式`);
  }
  if (!spec.authRef && !spec.accountRef) throw new ApiError(400, `${item.code} 的沙箱写操作必须引用专用测试账号变量`);
}

function countResults(results: Array<{ status: string }>) {
  return {
    total: results.length,
    passed: results.filter((item) => item.status === "PASSED").length,
    failed: results.filter((item) => item.status === "FAILED").length,
    skipped: results.filter((item) => item.status === "SKIPPED").length,
    pending: results.filter((item) => item.status === "QUEUED" || item.status === "RUNNING").length,
    cancelled: results.filter((item) => item.status === "CANCELLED").length,
    timeout: results.filter((item) => item.status === "TIMEOUT").length,
  };
}

export async function createUiTask(user: AppUser, input: unknown) {
  const body = input && typeof input === "object" ? input as { projectId?: string; environmentId?: string; caseIds?: string[]; title?: string } : {};
  const projectId = body.projectId || "";
  const environmentId = body.environmentId || "";
  const caseIds = [...new Set(Array.isArray(body.caseIds) ? body.caseIds : [])];
  const title = (body.title || "").trim() || "UI 冒烟";
  if (!projectId || !environmentId) throw new ApiError(400, "请选择项目和环境");
  if (caseIds.length === 0 || caseIds.length > 10) throw new ApiError(400, "一次最多执行 10 条 UI 用例");
  await requireProjectRole(user, projectId, "MEMBER");
  const environment = await prisma.environment.findFirst({ where: { id: environmentId, projectId } });
  if (!environment) throw new ApiError(404, "测试环境不存在");
  const variableNames = Object.keys(await readEnvironmentVariables(environment));
  const gate = await executionGate(environment.baseUrl, environment.automationEnabled, variableNames);
  if (!gate.ok) throw new ApiError(400, gate.reason);
  const cases = await prisma.testCase.findMany({ where: { id: { in: caseIds }, projectId, type: "UI", status: "ACTIVE" } });
  if (cases.length !== caseIds.length) throw new ApiError(400, "只能执行本项目中有效的 UI 用例");
  for (const item of cases) {
    const spec = item.uiSpec && typeof item.uiSpec === "object" ? item.uiSpec as { path?: string; accountRef?: string; cleanup?: string } : {};
    assertSandboxWrite(gate.kind, item, "GET", `${item.title} ${spec.path || ""}`, spec);
  }
  const snapshot = {
    environment: { id: environment.id, name: environment.name, baseUrl: gate.baseUrl, variables: {} },
    cases: cases.map((item) => ({
      testCaseId: item.id,
      code: item.code,
      title: item.title,
      version: item.version,
      type: "UI" as const,
      apiSpec: null,
      uiSpec: item.uiSpec,
    })),
  };
  const run = await prisma.testRun.create({
    data: {
      projectId,
      environmentId: environment.id,
      startedById: user.id,
      source: "UI",
      title,
      status: "QUEUED",
      timeoutMs: Math.min(Math.max(intEnv("RUN_DEFAULT_TIMEOUT_MS", 300000), 5000), 600000),
      caseSnapshot: snapshot as Prisma.InputJsonValue,
      results: {
        create: snapshot.cases.map((item) => ({
          testCaseId: item.testCaseId,
          caseCode: item.code,
          title: item.title,
          caseType: "UI" as const,
          caseVersion: item.version,
          status: "QUEUED" as const,
        })),
      },
    },
  });
  await writeAudit({ userId: user.id, action: "ui.start", resource: `project:${projectId}`, detail: `创建 UI 任务 ${run.id}` });
  return { item: { id: run.id, status: run.status } };
}
