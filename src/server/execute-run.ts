import { mkdir, writeFile } from "node:fs/promises";
import path from "node:path";
import { artifactDir } from "@/lib/config";
import { logError, logInfo } from "@/lib/logger";
import { prisma } from "@/lib/prisma";
import { parseApiSpec, parseUiSpec } from "@/lib/validators";
import { runUiCase } from "@/runner/ui-runner";
import { Prisma } from "@/generated/prisma/client";
import { runApiCase } from "@/runner/api-runner";
import { executionGate, readEnvironmentVariables } from "@/server/execution-targets";
import { resolveRequestHeaders } from "@/server/headers";
import { recomputeRun } from "@/server/runs";

type Snapshot = {
  environment: { id: string; name: string; baseUrl: string; variables: Record<string, string> };
  cases: Array<{
    testCaseId: string;
    code: string;
    title: string;
    version: number;
    type: "API" | "MANUAL" | "UI";
    apiSpec: unknown;
    uiSpec?: unknown;
  }>;
};

const terminal = new Set(["PASSED", "FAILED", "SKIPPED", "CANCELLED"]);

export async function processTestRun(testRunId: string) {
  const run = await prisma.testRun.findUnique({ where: { id: testRunId } });
  if (!run) return;
  if (run.finishedAt && (run.status === "PASSED" || run.status === "FAILED" || run.status === "CANCELLED")) return;
  if (run.cancelRequested && run.status === "QUEUED") {
    await cancelRemaining(testRunId, run.testRequestId);
    return;
  }

  const startedAt = run.startedAt ?? new Date();
  await prisma.testRun.update({
    where: { id: testRunId },
    data: { status: "RUNNING", startedAt, errorMessage: null },
  });
  await prisma.caseResult.updateMany({
    where: { testRunId, status: "RUNNING" },
    data: { status: "QUEUED", startedAt: null },
  });

  const snapshot = run.caseSnapshot as Snapshot;
  const results = await prisma.caseResult.findMany({ where: { testRunId }, orderBy: { createdAt: "asc" } });
  const deadline = startedAt.getTime() + run.timeoutMs;

  for (const result of results) {
    if (terminal.has(result.status)) continue;
    const fresh = await prisma.testRun.findUnique({ where: { id: testRunId } });
    if (!fresh) return;
    if (fresh.cancelRequested) {
      await cancelRemaining(testRunId, fresh.testRequestId);
      return;
    }
    if (Date.now() > deadline) {
      await timeoutRemaining(testRunId, fresh.testRequestId);
      return;
    }
    await executeOne(result.id, snapshot, deadline - Date.now(), run);
  }
  await recomputeRun(testRunId);
  logInfo("测试执行完成", { testRunId });
}

async function executeUi(
  resultId: string,
  uiSpec: unknown,
  remainingMs: number,
  run: { id: string; source: "REQUEST" | "AUTOMATION" | "UI"; environmentId: string },
) {
  let parsed;
  try {
    parsed = parseUiSpec(uiSpec);
  } catch (error) {
    await finish(resultId, {
      status: "FAILED",
      errorMessage: error instanceof Error ? error.message : "UI 定义不合法",
      outputSummary: "",
      log: "UI 定义无法解析",
      durationMs: 0,
    });
    return;
  }
  const environment = await prisma.environment.findUnique({ where: { id: run.environmentId } });
  if (!environment) {
    await finish(resultId, { status: "FAILED", errorMessage: "测试环境不存在", outputSummary: "", log: "测试环境不存在", durationMs: 0 });
    return;
  }
  const names = Object.keys(await readEnvironmentVariables(environment));
  const gate = await executionGate(environment.baseUrl, environment.automationEnabled, names);
  if (!gate.ok) {
    await finish(resultId, { status: "FAILED", errorMessage: gate.reason, outputSummary: "", log: gate.reason, durationMs: 0 });
    return;
  }
  const variables = await readEnvironmentVariables(environment);
  const outcome = await runUiCase(parsed, { baseUrl: gate.baseUrl, variables }, {
    runId: run.id,
    resultId,
    timeoutMs: Math.max(1000, remainingMs),
    clearance: { kind: gate.kind, maxConcurrency: gate.maxConcurrency, minIntervalMs: gate.minIntervalMs },
    shouldCancel: async () => {
      const fresh = await prisma.testRun.findUnique({ where: { id: run.id }, select: { cancelRequested: true } });
      return Boolean(fresh?.cancelRequested);
    },
  });
  for (const file of outcome.files || []) {
    await prisma.artifact.create({
      data: {
        caseResultId: resultId,
        filename: file.filename,
        contentType: file.contentType,
        sizeBytes: file.sizeBytes,
        storagePath: file.storagePath,
      },
    });
  }
  const note = outcome.browser ? `\n${outcome.browser}` : "";
  await finish(resultId, { ...outcome, log: `${outcome.log}${note}` });
  logInfo("UI 用例执行结束", { testRunId: run.id, resultId, status: outcome.status, durationMs: outcome.durationMs, browser: outcome.browser });
}

async function executeOne(
  resultId: string,
  snapshot: Snapshot,
  remainingMs: number,
  run: { id: string; projectId: string; source: "REQUEST" | "AUTOMATION" | "UI"; environmentId: string },
) {
  const testRunId = run.id;
  const current = await prisma.caseResult.findUnique({ where: { id: resultId } });
  if (!current || terminal.has(current.status)) return;
  const specCase = snapshot.cases.find((item) => item.testCaseId === current.testCaseId);
  await prisma.caseResult.update({
    where: { id: resultId },
    data: { status: "RUNNING", startedAt: new Date(), attempt: { increment: 1 } },
  });
  if (!specCase) {
    await finish(resultId, {
      status: "FAILED",
      errorMessage: "用例快照缺失",
      outputSummary: "",
      log: "用例快照缺失",
      durationMs: 0,
    });
    return;
  }
  if (specCase.type === "UI") {
    await executeUi(resultId, specCase.uiSpec, remainingMs, run);
    return;
  }
  if (specCase.type === "MANUAL") {
    await finish(resultId, {
      status: "SKIPPED",
      outputSummary: "手工用例不自动执行，可在报告中记录人工结论",
      log: "手工用例已跳过自动执行",
      durationMs: 0,
    });
    return;
  }
  let parsed;
  try {
    parsed = parseApiSpec(specCase.apiSpec);
  } catch (error) {
    await finish(resultId, {
      status: "FAILED",
      errorMessage: error instanceof Error ? error.message : "接口定义不合法",
      outputSummary: "",
      log: "接口定义无法解析",
      durationMs: 0,
    });
    return;
  }
  try {
    const resolved = await resolveRequestHeaders(run.projectId, {
      environmentId: run.environmentId,
      headerProfileId: parsed.headerProfileId,
      headers: parsed.headers,
      omitHeaders: parsed.omitHeaders,
      authRef: parsed.authRef,
    });
    parsed = { ...parsed, headers: resolved.headers };
  } catch (error) {
    const message = error instanceof Error ? error.message : "请求头无法合并";
    await finish(resultId, { status: "FAILED", errorMessage: message, outputSummary: "", log: message, durationMs: 0 });
    return;
  }
  let baseUrl = snapshot.environment.baseUrl;
  let clearance: { kind: "LOCAL" | "SANDBOX" | "PRODUCTION"; maxConcurrency: number; minIntervalMs: number } | undefined;
  if (run.source === "AUTOMATION" || run.source === "UI") {
    const environment = await prisma.environment.findUnique({ where: { id: run.environmentId } });
    if (!environment) {
      await finish(resultId, { status: "FAILED", errorMessage: "测试环境不存在", outputSummary: "", log: "测试环境不存在", durationMs: 0 });
      return;
    }
    const names = Object.keys(await readEnvironmentVariables(environment));
    const gate = await executionGate(environment.baseUrl, environment.automationEnabled, names);
    if (!gate.ok) {
      await finish(resultId, { status: "FAILED", errorMessage: gate.reason, outputSummary: "", log: gate.reason, durationMs: 0 });
      return;
    }
    baseUrl = gate.baseUrl;
    clearance = { kind: gate.kind, maxConcurrency: gate.maxConcurrency, minIntervalMs: gate.minIntervalMs };
  }
  const environment = await prisma.environment.findUnique({ where: { id: run.environmentId } });
  const variables = environment
    ? await readEnvironmentVariables(environment)
    : {};
  const outcome = await runApiCase(parsed, {
    baseUrl,
    variables,
  }, {
    runId: testRunId,
    timeoutMs: Math.max(1000, remainingMs),
    clearance,
    shouldCancel: async () => {
      const fresh = await prisma.testRun.findUnique({ where: { id: testRunId }, select: { cancelRequested: true } });
      return Boolean(fresh?.cancelRequested);
    },
  });
  let artifactNote = "";
  if (outcome.responseBody) {
    try {
      await saveArtifact(resultId, testRunId, outcome.responseBody);
    } catch (error) {
      logError("保存响应附件失败", error, { resultId });
      artifactNote = "\n响应文件保存失败";
    }
  }
  await finish(resultId, { ...outcome, log: `${outcome.log}${artifactNote}`, responseMeta: outcome.responseMeta });
  logInfo("用例执行结束", { testRunId, resultId, status: outcome.status, durationMs: outcome.durationMs });
}

async function finish(
  resultId: string,
  outcome: {
    status: "PASSED" | "FAILED" | "SKIPPED" | "CANCELLED" | "TIMEOUT";
    durationMs: number;
    statusCode?: number;
    assertions?: unknown;
    errorMessage?: string;
    outputSummary: string;
    log: string;
    responseMeta?: unknown;
  },
) {
  await prisma.caseResult.update({
    where: { id: resultId },
    data: {
      status: outcome.status,
      durationMs: outcome.durationMs,
      statusCode: outcome.statusCode ?? null,
      assertions: outcome.assertions === undefined ? undefined : (outcome.assertions as Prisma.InputJsonValue),
      errorMessage: outcome.errorMessage?.slice(0, 500) || null,
      outputSummary: outcome.outputSummary.slice(0, 2000),
      log: outcome.log.slice(0, 8000),
      responseMeta: outcome.responseMeta === undefined ? undefined : (outcome.responseMeta as Prisma.InputJsonValue),
      finishedAt: new Date(),
    },
  });
}

async function saveArtifact(resultId: string, testRunId: string, body: string) {
  const relative = path.join(testRunId, `${resultId}.txt`);
  const root = path.resolve(artifactDir());
  const full = path.resolve(root, relative);
  if (!full.startsWith(root + path.sep)) throw new Error("附件路径越界");
  await mkdir(path.dirname(full), { recursive: true });
  await writeFile(full, body, "utf8");
  await prisma.artifact.create({
    data: {
      caseResultId: resultId,
      filename: "response.txt",
      contentType: "text/plain; charset=utf-8",
      sizeBytes: Buffer.byteLength(body),
      storagePath: relative.split(path.sep).join("/"),
    },
  });
}

async function cancelRemaining(testRunId: string, requestId: string | null) {
  await prisma.caseResult.updateMany({
    where: { testRunId, status: { in: ["QUEUED", "RUNNING"] } },
    data: { status: "CANCELLED", finishedAt: new Date(), errorMessage: "执行已取消" },
  });
  await prisma.testRun.update({
    where: { id: testRunId },
    data: { status: "CANCELLED", finishedAt: new Date(), cancelRequested: true, errorMessage: "执行已取消" },
  });
  if (requestId) await prisma.testRequest.update({ where: { id: requestId }, data: { status: "SUBMITTED" } });
}

async function timeoutRemaining(testRunId: string, requestId: string | null) {
  await prisma.caseResult.updateMany({
    where: { testRunId, status: { in: ["QUEUED", "RUNNING"] } },
    data: { status: "TIMEOUT", finishedAt: new Date(), errorMessage: "运行总时间已到，用例未执行" },
  });
  await prisma.testRun.update({
    where: { id: testRunId },
    data: { status: "TIMEOUT", finishedAt: new Date(), errorMessage: "运行超时" },
  });
  if (requestId) await prisma.testRequest.update({ where: { id: requestId }, data: { status: "FAILED" } });
}

export async function failRunFromQueue(testRunId: string, message: string) {
  const run = await prisma.testRun.findUnique({ where: { id: testRunId } });
  if (!run || run.finishedAt) return;
  await prisma.caseResult.updateMany({
    where: { testRunId, status: { in: ["QUEUED", "RUNNING"] } },
    data: { status: "FAILED", finishedAt: new Date(), errorMessage: "执行器多次失败" },
  });
  await prisma.testRun.update({
    where: { id: testRunId },
    data: { status: "FAILED", finishedAt: new Date(), errorMessage: message.slice(0, 500) },
  });
  if (run.testRequestId) {
    await prisma.testRequest.update({ where: { id: run.testRequestId }, data: { status: "FAILED" } });
  }
}
