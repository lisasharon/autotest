import { Prisma } from "@/generated/prisma/client";
import { z } from "zod";
import { ApiError } from "@/lib/errors";
import { intEnv } from "@/lib/config";
import { prisma, type AppUser } from "@/lib/prisma";
import { manualResultSchema } from "@/lib/validators";
import { requireProjectRole } from "@/server/access";
import { redactSpec, writeAudit } from "@/server/shared";

export async function createTestRun(user: AppUser, projectId: string, requestId: string, environmentId: string) {
  await requireProjectRole(user, projectId, "MEMBER");
  const request = await prisma.testRequest.findFirst({
    where: { id: requestId, projectId },
    include: {
      cases: { orderBy: { sortOrder: "asc" }, include: { testCase: true } },
    },
  });
  if (!request) throw new ApiError(404, "提测单不存在");
  if (request.status === "DRAFT") throw new ApiError(400, "请先提交提测单后再执行");
  if (request.status === "CANCELLED") throw new ApiError(400, "提测单已取消");
  if (request.cases.length === 0) throw new ApiError(400, "提测单没有关联用例");
  const environment = await prisma.environment.findFirst({ where: { id: environmentId, projectId } });
  if (!environment) throw new ApiError(404, "测试环境不存在");
  const active = await prisma.testRun.findFirst({
    where: { testRequestId: requestId, status: { in: ["QUEUED", "RUNNING"] } },
  });
  if (active) throw new ApiError(409, "该提测单已有进行中的执行");

  const snapshot = {
    environment: {
      id: environment.id,
      name: environment.name,
      baseUrl: environment.baseUrl,
      variables: {},
    },
    cases: request.cases.map((link) => ({
      testCaseId: link.testCase.id,
      code: link.testCase.code,
      title: link.testCase.title,
      version: link.testCase.version,
      type: link.testCase.type,
      apiSpec: link.testCase.apiSpec,
    })),
  };
  const timeoutMs = Math.min(Math.max(intEnv("RUN_DEFAULT_TIMEOUT_MS", 300000), 5000), 3_600_000);
  const run = await prisma.$transaction(async (tx) => {
    const created = await tx.testRun.create({
      data: {
        projectId,
        testRequestId: request.id,
        environmentId: environment.id,
        startedById: user.id,
        status: "QUEUED",
        timeoutMs,
        caseSnapshot: snapshot as Prisma.InputJsonValue,
        results: {
          create: snapshot.cases.map((item) => ({
            testCaseId: item.testCaseId,
            caseCode: item.code,
            title: item.title,
            caseType: item.type,
            caseVersion: item.version,
            status: "QUEUED",
          })),
        },
      },
    });
    await tx.testRequest.update({ where: { id: request.id }, data: { status: "IN_TESTING" } });
    return created;
  });
  await writeAudit({
    userId: user.id,
    action: "run.start",
    resource: `project:${projectId}`,
    detail: `发起执行 ${run.id}`,
  });
  return run;
}

export async function markRunEnqueueFailed(testRunId: string, message: string) {
  await prisma.testRun.update({
    where: { id: testRunId },
    data: { status: "FAILED", finishedAt: new Date(), errorMessage: message },
  });
  await prisma.caseResult.updateMany({
    where: { testRunId, status: "QUEUED" },
    data: { status: "FAILED", errorMessage: message, finishedAt: new Date() },
  });
}

export async function updateRunJira(user: AppUser, projectId: string, runId: string, input: unknown) {
  await requireProjectRole(user, projectId, "MEMBER");
  const data = z.object({
    jiraKey: z.string().trim().max(40).optional().default(""),
    jiraUrl: z.string().trim().max(500).optional().default(""),
    jiraNote: z.string().trim().max(300).optional().default(""),
  }).parse(input);
  if (data.jiraUrl && !/^https?:\/\//.test(data.jiraUrl)) throw new ApiError(400, "Jira 链接需要以 http:// 或 https:// 开头");
  const existing = await prisma.testRun.findFirst({ where: { id: runId, projectId }, select: { id: true } });
  if (!existing) throw new ApiError(404, "执行记录不存在");
  const item = await prisma.testRun.update({
    where: { id: runId },
    data: data,
    select: { id: true, jiraKey: true, jiraUrl: true, jiraNote: true },
  });
  await writeAudit({ userId: user.id, action: "run.jira", resource: `project:${projectId}`, detail: data.jiraKey || "清空 Jira 引用" });
  return { item };
}

export async function getRun(user: AppUser, projectId: string, runId: string) {
  await requireProjectRole(user, projectId, "MEMBER");
  const run = await prisma.testRun.findFirst({
    where: { id: runId, projectId },
    include: {
      results: { orderBy: { createdAt: "asc" }, include: { artifacts: true } },
      environment: { select: { id: true, name: true, baseUrl: true } },
      startedBy: { select: { id: true, name: true, email: true } },
      testRequest: { select: { id: true, code: true, title: true, version: true } },
    },
  });
  if (!run) throw new ApiError(404, "执行记录不存在");
  const progress = {
    total: run.results.length,
    queued: run.results.filter((item) => item.status === "QUEUED").length,
    running: run.results.filter((item) => item.status === "RUNNING").length,
    passed: run.results.filter((item) => item.status === "PASSED").length,
    failed: run.results.filter((item) => item.status === "FAILED").length,
    skipped: run.results.filter((item) => item.status === "SKIPPED").length,
    cancelled: run.results.filter((item) => item.status === "CANCELLED").length,
  };
  const snapshot = run.caseSnapshot as { environment?: { variables?: unknown }; cases?: unknown[] };
  return {
    item: {
      ...run,
      caseSnapshot: {
        environment: {
          id: (snapshot.environment as { id?: string } | undefined)?.id,
          name: (snapshot.environment as { name?: string } | undefined)?.name,
          baseUrl: (snapshot.environment as { baseUrl?: string } | undefined)?.baseUrl,
        },
        cases: Array.isArray(snapshot.cases)
          ? snapshot.cases.map((item) => {
              const row = item as Record<string, unknown>;
              return { ...row, apiSpec: redactSpec(row.apiSpec) };
            })
          : [],
      },
    },
    progress,
  };
}

export async function cancelRun(user: AppUser, projectId: string, runId: string) {
  await requireProjectRole(user, projectId, "MEMBER");
  const run = await prisma.testRun.findFirst({ where: { id: runId, projectId } });
  if (!run) throw new ApiError(404, "执行记录不存在");
  if (run.status === "PASSED" || run.status === "FAILED" || run.status === "CANCELLED") {
    throw new ApiError(400, "该执行已经结束");
  }
  await prisma.testRun.update({ where: { id: runId }, data: { cancelRequested: true } });
  if (run.status === "QUEUED") {
    await prisma.$transaction(async (tx) => {
      await tx.caseResult.updateMany({
        where: { testRunId: runId, status: { in: ["QUEUED", "RUNNING"] } },
        data: { status: "CANCELLED", finishedAt: new Date(), errorMessage: "执行已取消" },
      });
      await tx.testRun.update({
        where: { id: runId },
        data: { status: "CANCELLED", finishedAt: new Date(), errorMessage: "执行已取消" },
      });
      if (run.testRequestId) {
        await tx.testRequest.update({ where: { id: run.testRequestId }, data: { status: "SUBMITTED" } });
      }
    });
  }
  await writeAudit({
    userId: user.id,
    action: "run.cancel",
    resource: `project:${projectId}`,
    detail: `取消执行 ${runId}`,
  });
  return getRun(user, projectId, runId);
}

export async function recordManualResult(
  user: AppUser,
  projectId: string,
  runId: string,
  resultId: string,
  input: unknown,
) {
  await requireProjectRole(user, projectId, "MEMBER");
  const data = manualResultSchema.parse(input);
  const result = await prisma.caseResult.findFirst({
    where: { id: resultId, testRunId: runId, testRun: { projectId } },
  });
  if (!result) throw new ApiError(404, "用例结果不存在");
  if (result.caseType !== "MANUAL") throw new ApiError(400, "只有手工用例可以记录人工结论");
  if (result.status === "QUEUED" || result.status === "RUNNING") throw new ApiError(400, "用例尚未结束");
  await prisma.caseResult.update({
    where: { id: result.id },
    data: {
      status: data.status,
      errorMessage: data.status === "FAILED" ? data.note : null,
      outputSummary: data.note,
      finishedAt: result.finishedAt ?? new Date(),
    },
  });
  await recomputeRun(runId);
  return getRun(user, projectId, runId);
}

export async function recomputeRun(testRunId: string) {
  const results = await prisma.caseResult.findMany({ where: { testRunId } });
  const run = await prisma.testRun.findUnique({ where: { id: testRunId } });
  if (!run || results.length === 0) return;
  if (results.some((item) => item.status === "QUEUED" || item.status === "RUNNING")) return;

  const failed = results.some((item) => item.status === "FAILED");
  const timedOut = results.some((item) => item.status === "TIMEOUT");
  const skipped = results.some((item) => item.status === "SKIPPED");
  const allCancelled = results.every((item) => item.status === "CANCELLED");
  if (!failed && !allCancelled && skipped) {
    await prisma.testRun.update({
      where: { id: testRunId },
      data: { status: "RUNNING", finishedAt: run.finishedAt ?? new Date(), errorMessage: null },
    });
    if (run.testRequestId) {
      await prisma.testRequest.update({
        where: { id: run.testRequestId },
        data: { status: "IN_TESTING" },
      });
    }
    return;
  }

  const status = allCancelled ? "CANCELLED" : failed ? "FAILED" : timedOut ? "TIMEOUT" : "PASSED";
  await prisma.testRun.update({
    where: { id: testRunId },
    data: {
      status,
      finishedAt: run.finishedAt ?? new Date(),
      errorMessage: status === "FAILED" ? run.errorMessage || "存在失败用例" : status === "TIMEOUT" ? "运行超时" : status === "CANCELLED" ? "执行已取消" : null,
    },
  });
  if (run.testRequestId) {
    const requestStatus = status === "CANCELLED" ? "SUBMITTED" : status === "TIMEOUT" || status === "FAILED" ? "FAILED" : "PASSED";
    await prisma.testRequest.update({
      where: { id: run.testRequestId },
      data: { status: requestStatus },
    });
  }
}

export async function getArtifactForUser(user: AppUser, projectId: string, runId: string, resultId: string, artifactId: string) {
  await requireProjectRole(user, projectId, "MEMBER");
  const artifact = await prisma.artifact.findFirst({
    where: { id: artifactId, caseResultId: resultId, caseResult: { testRunId: runId, testRun: { projectId } } },
  });
  if (!artifact) throw new ApiError(404, "附件不存在");
  return artifact;
}
