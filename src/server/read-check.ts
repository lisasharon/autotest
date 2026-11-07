import { Prisma } from "@/generated/prisma/client";
import { ApiError } from "@/lib/errors";
import { prisma, type AppUser } from "@/lib/prisma";
import { schemaSummary } from "@/lib/task-limits";
import { assertUrlShape, isBlockedAddress } from "@/runner/ssrf";
import { requireProjectRole } from "@/server/access";
import { passiveTargetGate } from "@/server/execution-targets";
import { accessibleProjectWhere } from "@/server/scope";
import { writeAudit } from "@/server/shared";

const MAX_CALLS = 10;
const MAX_MS = 30_000;

export async function listReadChecks(user: AppUser) {
  const items = await prisma.readCheckRun.findMany({
    where: { project: accessibleProjectWhere(user) },
    orderBy: { createdAt: "desc" },
    take: 30,
    include: {
      project: { select: { id: true, name: true, isSeed: true } },
      environment: { select: { name: true, baseUrl: true } },
      startedBy: { select: { name: true } },
    },
  });
  return {
    items: items.map((item) => ({
      ...item,
      demo: item.project.isSeed || item.environment.baseUrl.includes("127.0.0.1"),
      label: "未登录、只读检查",
    })),
  };
}

export async function createReadCheck(user: AppUser, input: unknown) {
  const body = input && typeof input === "object" ? input as { projectId?: string; environmentId?: string; findingIds?: string[] } : {};
  const projectId = body.projectId || "";
  const environmentId = body.environmentId || "";
  const findingIds = [...new Set(body.findingIds || [])].slice(0, MAX_CALLS);
  if (!projectId || !environmentId || findingIds.length === 0) throw new ApiError(400, "请选择已确认的只读接口");
  if ((body.findingIds || []).length > MAX_CALLS) throw new ApiError(400, `单次最多检查 ${MAX_CALLS} 个接口`);
  await requireProjectRole(user, projectId, "MEMBER");
  const environment = await prisma.environment.findFirst({ where: { id: environmentId, projectId } });
  if (!environment) throw new ApiError(404, "测试环境不存在");
  const gate = await passiveTargetGate(environment.baseUrl, environment.automationEnabled);
  if (!gate.ok) throw new ApiError(400, gate.reason);
  const findings = await prisma.discoveryFinding.findMany({
    where: { id: { in: findingIds }, task: { projectId, environmentId } },
  });
  if (findings.length !== findingIds.length) throw new ApiError(400, "有接口不属于这个环境和项目");
  if (findings.some((item) => item.classification !== "APPROVED_READ_ONLY" || !["GET", "HEAD"].includes(item.method))) {
    throw new ApiError(400, "未确认只读语义、需要认证或写请求的接口不会调用");
  }
  const active = await prisma.readCheckRun.count({ where: { environmentId, status: { in: ["QUEUED", "RUNNING"] } } });
  if (active > 0) throw new ApiError(409, "这个环境已有进行中的只读检查");
  const run = await prisma.readCheckRun.create({
    data: {
      projectId,
      environmentId,
      startedById: user.id,
      status: "QUEUED",
      results: { findingIds, label: "未登录、只读检查" },
    },
  });
  await writeAudit({ userId: user.id, action: "readcheck.start", resource: `project:${projectId}`, detail: `只读检查 ${findings.map((item) => item.path).join(", ")}` });
  return { item: { id: run.id } };
}

export async function processReadCheck(runId: string) {
  const run = await prisma.readCheckRun.findUnique({ where: { id: runId }, include: { environment: true, project: { select: { isSeed: true } } } });
  if (!run || run.finishedAt) return;
  const planned = run.results && typeof run.results === "object" && "findingIds" in run.results ? (run.results as { findingIds?: string[] }).findingIds || [] : [];
  const gate = await passiveTargetGate(run.environment.baseUrl, run.environment.automationEnabled);
  if (!gate.ok) {
    await prisma.readCheckRun.update({ where: { id: runId }, data: { status: "FAILED", finishedAt: new Date(), errorMessage: gate.reason } });
    return;
  }
  await prisma.readCheckRun.update({ where: { id: runId }, data: { status: "RUNNING", startedAt: new Date() } });
  const findings = await prisma.discoveryFinding.findMany({ where: { id: { in: planned }, task: { projectId: run.projectId, environmentId: run.environmentId } } });
  const started = Date.now();
  const calls: Array<Record<string, unknown>> = [];
  let failed = false;
  for (const finding of findings) {
    if (Date.now() - started > MAX_MS) {
      calls.push({ path: finding.path, error: "已达到总时长上限，未继续调用" });
      break;
    }
    const current = await prisma.readCheckRun.findUnique({ where: { id: runId }, select: { cancelRequested: true } });
    if (current?.cancelRequested) break;
    if (finding.classification !== "APPROVED_READ_ONLY" || !["GET", "HEAD"].includes(finding.method)) {
      calls.push({ method: finding.method, path: finding.path, called: false, error: "语义未确认或不是只读方法，未调用" });
      continue;
    }
    const url = new URL(finding.path.replace(/^\//, ""), `${gate.baseUrl}/`);
    if (url.origin !== new URL(gate.baseUrl).origin) {
      calls.push({ method: finding.method, path: finding.path, called: false, error: "地址不在允许范围内，未调用" });
      failed = true;
      continue;
    }
    assertUrlShape(url.toString());
    const address = await lookupSafe(url.hostname);
    if (address === "blocked") {
      calls.push({ method: finding.method, path: finding.path, called: false, error: "目标地址被拒绝" });
      failed = true;
      continue;
    }
    const callStarted = Date.now();
    try {
      const response = await fetch(url, {
        method: finding.method,
        redirect: "manual",
        headers: { accept: "application/json" },
        signal: AbortSignal.timeout(5000),
      });
      const redirected = response.status >= 300 && response.status < 400;
      const location = response.headers.get("location") || "";
      if (redirected && !sameOrigin(location, url.origin)) {
        calls.push({ method: finding.method, path: finding.path, called: true, statusCode: response.status, error: "重定向离开允许范围，已停止" });
        failed = true;
        break;
      }
      const contentType = (response.headers.get("content-type") || "").split(";")[0] || "";
      let summary: unknown = null;
      if (contentType.includes("json")) {
        const text = (await response.text()).slice(0, 32_768);
        try {
          summary = schemaSummary(JSON.parse(text));
        } catch {
          summary = null;
        }
      } else {
        await response.arrayBuffer().catch(() => undefined);
      }
      const authRequired = response.status === 401 || response.status === 403;
      calls.push({
        method: finding.method,
        path: finding.path,
        called: true,
        statusCode: response.status,
        contentType,
        durationMs: Date.now() - callStarted,
        schemaSummary: summary,
        error: authRequired ? "需要认证，已记录状态码，未保存响应体" : "",
      });
      if (response.status >= 400) failed = true;
    } catch (error) {
      failed = true;
      calls.push({
        method: finding.method,
        path: finding.path,
        called: true,
        durationMs: Date.now() - callStarted,
        error: error instanceof Error && error.name === "TimeoutError" ? "请求超时" : "请求失败",
      });
    }
    await new Promise((resolve) => setTimeout(resolve, 400));
  }
  const cancelled = Boolean((await prisma.readCheckRun.findUnique({ where: { id: runId }, select: { cancelRequested: true } }))?.cancelRequested);
  await prisma.readCheckRun.update({
    where: { id: runId },
    data: {
      status: cancelled ? "CANCELLED" : failed ? "FAILED" : "PASSED",
      finishedAt: new Date(),
      errorMessage: cancelled ? "用户停止" : null,
      results: {
        label: "未登录、只读检查",
        demo: run.project.isSeed || gate.baseUrl.includes("127.0.0.1"),
        omitted: "失败和成功都只保存状态码、类型和字段结构摘要，不保存完整响应体。未使用登录态、Cookie 或 Token。",
        endpoints: calls,
      } as Prisma.InputJsonValue,
    },
  });
}

export async function getReadCheck(user: AppUser, runId: string) {
  const item = await prisma.readCheckRun.findFirst({
    where: { id: runId, project: accessibleProjectWhere(user) },
    include: {
      project: { select: { id: true, name: true, isSeed: true } },
      environment: { select: { name: true, baseUrl: true } },
      startedBy: { select: { name: true } },
    },
  });
  if (!item) throw new ApiError(404, "只读检查不存在");
  return { item: { ...item, demo: item.project.isSeed || item.environment.baseUrl.includes("127.0.0.1"), label: "未登录、只读检查" } };
}

export async function cancelReadCheck(user: AppUser, runId: string) {
  const item = await prisma.readCheckRun.findFirst({ where: { id: runId, project: accessibleProjectWhere(user) } });
  if (!item) throw new ApiError(404, "只读检查不存在");
  await requireProjectRole(user, item.projectId, "MEMBER");
  await prisma.readCheckRun.update({ where: { id: runId }, data: { cancelRequested: true } });
  return { item: { id: runId, cancelRequested: true } };
}

function sameOrigin(location: string, origin: string) {
  if (!location) return true;
  try {
    return new URL(location, origin).origin === origin;
  } catch {
    return false;
  }
}

async function lookupSafe(hostname: string) {
  if (hostname === "localhost" || hostname === "127.0.0.1" || hostname === "::1") return "ok";
  const dns = await import("node:dns/promises");
  const records = await dns.lookup(hostname, { all: true });
  return records.some((record) => isBlockedAddress(record.address)) ? "blocked" : "ok";
}
