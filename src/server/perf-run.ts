import { execFile, spawn } from "node:child_process";
import { access, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { Prisma } from "@/generated/prisma/client";
import { ApiError } from "@/lib/errors";
import { prisma, type AppUser } from "@/lib/prisma";
import { clampPerfPlan, PERF_CAPS, type PerfKindName } from "@/lib/task-limits";
import { assertUrlShape } from "@/runner/ssrf";
import { requireProjectRole } from "@/server/access";
import { passiveTargetGate } from "@/server/execution-targets";
import { accessibleProjectWhere } from "@/server/scope";
import { writeAudit } from "@/server/shared";

const SCRIPT_VERSION = "k6-mvp-1";

export async function listPerfTasks(user: AppUser) {
  const items = await prisma.perfTask.findMany({
    where: { project: accessibleProjectWhere(user) },
    orderBy: { createdAt: "desc" },
    take: 30,
    include: {
      project: { select: { id: true, name: true, isSeed: true } },
      environment: { select: { name: true, baseUrl: true } },
      startedBy: { select: { name: true } },
    },
  });
  return { items: items.map(present), caps: PERF_CAPS };
}

export async function createPerfPlan(user: AppUser, input: unknown) {
  const body = input && typeof input === "object" ? input as { projectId?: string; environmentId?: string; findingId?: string; kind?: string; vus?: number; durationSec?: number; rps?: number; errorRate?: number } : {};
  const kind = body.kind;
  if (kind !== "SMOKE" && kind !== "BASELINE" && kind !== "LOAD") throw new ApiError(400, "只支持 Smoke、Baseline 和 Load。不提供 Stress、Spike 或 Soak。");
  const projectId = body.projectId || "";
  const environmentId = body.environmentId || "";
  if (!projectId || !environmentId || !body.findingId) throw new ApiError(400, "请选择环境和管理员已确认的接口");
  await requireProjectRole(user, projectId, "PROJECT_ADMIN");
  const environment = await prisma.environment.findFirst({ where: { id: environmentId, projectId } });
  if (!environment) throw new ApiError(404, "测试环境不存在");
  const gate = await passiveTargetGate(environment.baseUrl, environment.automationEnabled);
  if (!gate.ok) throw new ApiError(400, gate.reason);
  const finding = await prisma.discoveryFinding.findFirst({ where: { id: body.findingId, task: { projectId, environmentId } } });
  if (!finding || finding.classification !== "APPROVED_READ_ONLY" || finding.method !== "GET") {
    throw new ApiError(400, "性能任务只能使用管理员确认过的精确 GET 接口");
  }
  const plan = clampPerfPlan(kind, body);
  const errorRate = Number.isFinite(Number(body.errorRate)) ? Math.min(1, Math.max(0.01, Number(body.errorRate))) : null;
  const task = await prisma.perfTask.create({
    data: {
      projectId,
      environmentId,
      startedById: user.id,
      kind,
      phase: "PLAN",
      targetPath: finding.path,
      scriptVersion: SCRIPT_VERSION,
      plan: { ...plan, errorRate, findingId: finding.id, preview: true } as Prisma.InputJsonValue,
    },
  });
  return { item: present({ ...task, project: { id: projectId, name: "", isSeed: false }, environment: { name: environment.name, baseUrl: gate.baseUrl }, startedBy: { name: user.name } }) };
}

export async function startPerfTask(user: AppUser, taskId: string, input: unknown) {
  const body = input && typeof input === "object" ? input as { confirm?: boolean } : {};
  if (body.confirm !== true) throw new ApiError(400, "请先确认目标域名、场景、最大负载和持续时间");
  const task = await prisma.perfTask.findFirst({ where: { id: taskId, project: accessibleProjectWhere(user) }, include: { environment: true } });
  if (!task) throw new ApiError(404, "性能任务不存在");
  await requireProjectRole(user, task.projectId, "PROJECT_ADMIN");
  if (task.phase !== "PLAN") throw new ApiError(400, "这个计划已经启动");
  const gate = await passiveTargetGate(task.environment.baseUrl, task.environment.automationEnabled);
  if (!gate.ok) throw new ApiError(400, gate.reason);
  const busy = await prisma.perfTask.count({ where: { environmentId: task.environmentId, phase: { in: ["QUEUED", "RUNNING"] } } });
  if (busy > 0) throw new ApiError(409, "这个环境已有进行中的性能任务");
  await prisma.perfTask.update({ where: { id: taskId }, data: { phase: "QUEUED" } });
  await writeAudit({ userId: user.id, action: "perf.start", resource: `project:${task.projectId}`, detail: `发起 ${task.kind} ${task.targetPath}` });
  return { item: { id: taskId, phase: "QUEUED" } };
}

export async function cancelPerfTask(user: AppUser, taskId: string) {
  const task = await prisma.perfTask.findFirst({ where: { id: taskId, project: accessibleProjectWhere(user) } });
  if (!task) throw new ApiError(404, "性能任务不存在");
  await requireProjectRole(user, task.projectId, "PROJECT_ADMIN");
  if (task.phase === "PLAN") {
    await prisma.perfTask.update({ where: { id: taskId }, data: { phase: "CANCELLED", stopReason: "用户停止", finishedAt: new Date() } });
  } else {
    await prisma.perfTask.update({ where: { id: taskId }, data: { cancelRequested: true } });
  }
  return { item: { id: taskId, cancelRequested: true } };
}

export async function getPerfTask(user: AppUser, taskId: string) {
  const task = await prisma.perfTask.findFirst({
    where: { id: taskId, project: accessibleProjectWhere(user) },
    include: {
      project: { select: { id: true, name: true, isSeed: true } },
      environment: { select: { name: true, baseUrl: true } },
      startedBy: { select: { name: true } },
    },
  });
  if (!task) throw new ApiError(404, "性能任务不存在");
  return { item: present(task), caps: PERF_CAPS };
}

export async function processPerfTask(taskId: string) {
  const task = await prisma.perfTask.findUnique({ where: { id: taskId }, include: { environment: true, project: { select: { isSeed: true } }, startedBy: { select: { name: true } } } });
  if (!task || task.finishedAt || task.phase === "PLAN") return;
  if (task.cancelRequested) {
    await prisma.perfTask.update({ where: { id: taskId }, data: { phase: "CANCELLED", stopReason: "用户停止", finishedAt: new Date() } });
    return;
  }
  const gate = await passiveTargetGate(task.environment.baseUrl, task.environment.automationEnabled);
  if (!gate.ok) {
    await finish(taskId, "FAILED", gate.reason, "环境校验失败", null);
    return;
  }
  const plan = task.plan as { vus?: number; durationSec?: number; rps?: number; stages?: Array<{ seconds: number; target: number }>; errorRate?: number | null };
  const clamped = clampPerfPlan(task.kind, { vus: plan.vus, durationSec: plan.durationSec, rps: plan.rps });
  const target = new URL(task.targetPath.replace(/^\//, ""), `${gate.baseUrl}/`);
  if (target.origin !== new URL(gate.baseUrl).origin) {
    await finish(taskId, "FAILED", "目标不在本站 origin", "地址校验失败", null);
    return;
  }
  assertUrlShape(target.toString());
  const bin = await k6Bin();
  if (!bin) {
    await finish(taskId, "FAILED", "未安装 k6，没有生成性能数据", "未安装 k6", null);
    return;
  }
  const busy = await prisma.perfTask.count({ where: { environmentId: task.environmentId, phase: "RUNNING", id: { not: taskId } } });
  if (busy > 0) {
    await finish(taskId, "FAILED", "这个环境已有进行中的性能任务", "环境互斥", null);
    return;
  }
  await prisma.perfTask.update({ where: { id: taskId }, data: { phase: "RUNNING", startedAt: new Date() } });
  const dir = await mkdtemp(path.join(tmpdir(), "autotest-k6-"));
  const script = path.join(dir, "script.js");
  const summaryFile = path.join(dir, "summary.json");
  await writeFile(script, k6Script(clamped.stages, plan.errorRate ?? null));
  const child = spawn(bin, ["run", "--summary-trend-stats", "avg,min,med,max,p(90),p(95),p(99)", "--summary-export", summaryFile, script], {
    shell: false,
    env: {
      PATH: process.env.PATH || "",
      HOME: process.env.HOME || "",
      NODE_ENV: process.env.NODE_ENV,
      TARGET_URL: target.toString(),
      K6_NO_USAGE_REPORT: "true",
    },
  });
  const started = Date.now();
  const deadline = clamped.durationSec * 1000 + 20_000;
  let stop = "";
  const timer = setInterval(() => {
    void prisma.perfTask.findUnique({ where: { id: taskId }, select: { cancelRequested: true } }).then((current) => {
      if (current?.cancelRequested) {
        stop = "用户停止";
        child.kill("SIGTERM");
      }
    }).catch(() => undefined);
    if (Date.now() - started > deadline) {
      stop = "任务超时";
      child.kill("SIGTERM");
    }
  }, 500);
  const exitCode = await new Promise<number>((resolve) => {
    child.on("error", () => resolve(1));
    child.on("close", (code) => resolve(code ?? 1));
  });
  clearInterval(timer);
  let raw: unknown = null;
  try {
    raw = JSON.parse(await readFile(summaryFile, "utf8"));
  } catch {
    raw = null;
  }
  await rm(dir, { recursive: true, force: true });
  const stopReason = stop || (exitCode === 0 ? "完成" : exitCode === 99 ? "阈值未通过" : "k6 异常退出");
  const summary = summarize(raw, {
    demo: task.project.isSeed || gate.baseUrl.includes("127.0.0.1"),
    environment: gate.baseUrl,
    targetPath: task.targetPath,
    kind: task.kind,
    plan: clamped,
    scriptVersion: SCRIPT_VERSION,
    startedBy: task.startedBy.name,
    thresholdsConfigured: plan.errorRate != null,
    stopReason,
    durationMs: Date.now() - started,
    exitCode,
  });
  const phase = stop === "用户停止" ? "CANCELLED" : stop === "任务超时" ? "TIMEOUT" : exitCode === 0 ? "PASSED" : "FAILED";
  await finish(taskId, phase, phase === "PASSED" ? "" : stopReason, stopReason, summary);
}

async function finish(taskId: string, phase: "PASSED" | "FAILED" | "CANCELLED" | "TIMEOUT", errorMessage: string, stopReason: string, summary: unknown) {
  await prisma.perfTask.update({
    where: { id: taskId },
    data: {
      phase,
      finishedAt: new Date(),
      stopReason,
      errorMessage: errorMessage || null,
      summary: summary === null ? Prisma.JsonNull : (summary as Prisma.InputJsonValue),
    },
  });
}

function present(task: {
  id: string;
  kind: string;
  phase: string;
  targetPath: string;
  plan: unknown;
  summary: unknown;
  scriptVersion: string;
  stopReason: string;
  errorMessage: string | null;
  createdAt: Date;
  startedAt: Date | null;
  finishedAt: Date | null;
  project: { id: string; name: string; isSeed: boolean };
  environment: { name: string; baseUrl: string };
  startedBy: { name: string };
}) {
  return {
    ...task,
    demo: task.project.isSeed || task.environment.baseUrl.includes("127.0.0.1"),
    caps: PERF_CAPS[task.kind as PerfKindName] || null,
  };
}

async function k6Bin() {
  if (process.env.K6_BIN) {
    await access(process.env.K6_BIN);
    return process.env.K6_BIN;
  }
  const local = path.resolve(".tools/k6");
  try {
    await access(local);
    return local;
  } catch {
    return await new Promise<string>((resolve) => {
      execFile("which", ["k6"], (error, stdout) => resolve(error ? "" : stdout.trim()));
    });
  }
}

function k6Script(stages: Array<{ seconds: number; target: number }>, errorRate: number | null) {
  const rendered = stages.map((stage) => `{ duration: "${stage.seconds}s", target: ${stage.target} }`).join(", ");
  const thresholds = errorRate === null ? "" : `thresholds: { http_req_failed: ["rate<${errorRate}"] },`;
  return `import http from "k6/http";
import { Counter } from "k6/metrics";
import { sleep } from "k6";
const connErrors = new Counter("conn_errors");
const timeouts = new Counter("timeouts");
const httpErrors = new Counter("http_errors");
export const options = {
  scenarios: { bounded: { executor: "ramping-vus", startVUs: 0, stages: [${rendered}], gracefulRampDown: "2s" } },
  ${thresholds}
};
export default function () {
  const res = http.get(__ENV.TARGET_URL, { timeout: "5s", redirects: 0 });
  const message = String(res.error || "");
  if (res.status === 0 && /timeout/i.test(message)) timeouts.add(1);
  else if (res.status === 0 && res.error) connErrors.add(1);
  else if (res.status >= 400) httpErrors.add(1);
  sleep(1);
}
`;
}

function summarize(raw: unknown, meta: Record<string, unknown>) {
  const metrics = raw && typeof raw === "object" && "metrics" in raw ? (raw as { metrics: Record<string, Record<string, number>> }).metrics : {};
  const value = (name: string, key: string) => {
    const item = metrics[name];
    if (!item) return null;
    const source = item.values && typeof item.values === "object" ? item.values as Record<string, number> : item;
    const found = source[key];
    return typeof found === "number" ? found : null;
  };
  const failureRate = value("http_req_failed", "rate") ?? value("http_req_failed", "value");
  const redacted = redactUrls(raw);
  return {
    ...meta,
    requests: value("http_reqs", "count"),
    requestRate: value("http_reqs", "rate"),
    failureRate,
    successRate: failureRate === null ? null : 1 - failureRate,
    latency: {
      p50: value("http_req_duration", "med") ?? value("http_req_duration", "p(50)"),
      p90: value("http_req_duration", "p(90)"),
      p95: value("http_req_duration", "p(95)"),
      p99: value("http_req_duration", "p(99)"),
      max: value("http_req_duration", "max"),
    },
    errors: {
      connection: value("conn_errors", "count") ?? 0,
      timeout: value("timeouts", "count") ?? 0,
      http: value("http_errors", "count") ?? 0,
    },
    vusMax: value("vus_max", "max") ?? value("vus_max", "value"),
    thresholdsPassed: meta.exitCode === 0 ? true : meta.exitCode === 99 ? false : null,
    thresholdsConfigured: Boolean(meta.thresholdsConfigured),
    raw: redacted,
  };
}

function redactUrls(value: unknown) {
  if (value === null || value === undefined) return null;
  const text = JSON.stringify(value).replace(/https?:\/\/[^"\\\s]+/g, (url) => {
    try {
      const parsed = new URL(url);
      return `${parsed.origin}${parsed.pathname}`;
    } catch {
      return "[url]";
    }
  });
  return JSON.parse(text) as unknown;
}
