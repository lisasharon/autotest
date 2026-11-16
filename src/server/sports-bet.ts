import { Prisma } from "@/generated/prisma/client";
import { ApiError } from "@/lib/errors";
import { prisma, type AppUser } from "@/lib/prisma";
import { isLoopbackHost } from "@/lib/sandbox";
import { attachAuthorizedPage, bindLiveTask, grantHasOpenCheck, hasLiveLogin, liveSession } from "@/runner/game-login";
import { runSportsBet, type SportsBetStepResult } from "@/runner/sports-bet-runner";
import { requireProjectRole } from "@/server/access";
import { normalizeBaseUrl, passiveTargetGate } from "@/server/execution-targets";
import { accessibleProjectWhere } from "@/server/scope";
import { countRunningSportsParlays, markStaleSportsParlays } from "@/server/sports-parlay-store";
import { writeAudit } from "@/server/shared";

const STALE_MS = 120_000;

export async function sportsBetCatalog(user: AppUser, projectId = "") {
  const environments = await prisma.environment.findMany({
    where: { project: accessibleProjectWhere(user), ...(projectId ? { projectId } : {}) },
    orderBy: { name: "asc" },
    select: { id: true, name: true, baseUrl: true, automationEnabled: true, project: { select: { id: true, name: true, key: true, isSeed: true } } },
  });
  const items = [];
  for (const environment of environments) {
    let normalized = "";
    try {
      normalized = normalizeBaseUrl(environment.baseUrl);
    } catch {
      continue;
    }
    const target = await prisma.allowedBaseUrl.findUnique({ where: { baseUrl: normalized } });
    if (!target || target.kind === "PRODUCTION") continue;
    const gate = await passiveTargetGate(environment.baseUrl, environment.automationEnabled);
    items.push({
      id: environment.id,
      name: environment.name,
      host: new URL(normalized).host,
      project: environment.project,
      runnable: gate.ok,
      reason: gate.ok ? "" : gate.reason,
      kind: target.kind,
    });
  }
  const projects = new Map<string, { id: string; name: string; key: string; isSeed: boolean }>();
  for (const item of items) projects.set(item.project.id, item.project);
  const recent = await prisma.sportsBetRun.findMany({
    where: { project: accessibleProjectWhere(user), ...(projectId ? { projectId } : {}) },
    orderBy: { createdAt: "desc" },
    take: 8,
    select: { id: true, status: true, ticketNo: true, createdAt: true, environment: { select: { name: true } } },
  });
  return { projects: [...projects.values()], environments: items, recent };
}

export async function getSportsBet(user: AppUser, id: string) {
  const run = await prisma.sportsBetRun.findFirst({
    where: { id, project: accessibleProjectWhere(user) },
    include: { environment: { select: { name: true } } },
  });
  if (!run) throw new ApiError(404, "没有这条体育投注记录");
  return { item: presentRun(run) };
}

export async function createSportsBet(user: AppUser, input: unknown) {
  const body = input && typeof input === "object" ? input as { projectId?: string; environmentId?: string } : {};
  const projectId = String(body.projectId || "");
  const environmentId = String(body.environmentId || "");
  if (!projectId || !environmentId) throw new ApiError(400, "请选择项目和环境");
  await requireProjectRole(user, projectId, "MEMBER");
  const environment = await prisma.environment.findFirst({ where: { id: environmentId, projectId } });
  if (!environment) throw new ApiError(404, "环境不存在");
  const gate = await passiveTargetGate(environment.baseUrl, environment.automationEnabled);
  if (!gate.ok) throw new ApiError(400, gate.reason);
  const grant = await prisma.loginGrant.findFirst({
    where: { userId: user.id, projectId, environmentId, status: "AUTHORIZED" },
    orderBy: { authorizedAt: "desc" },
  });
  if (!grant || !hasLiveLogin(grant.id)) throw new ApiError(400, "授权浏览器不在。请先到游戏接入检查里打开并登录。");
  if (await grantHasOpenCheck(grant.id)) throw new ApiError(409, "这个环境正在做游戏检查，体育投注先等它结束。");
  await prisma.sportsBetRun.updateMany({
    where: { environmentId, status: "RUNNING", startedAt: { lt: new Date(Date.now() - STALE_MS) } },
    data: { status: "FAILED", finishedAt: new Date(), errorMessage: "上一次没有在两分钟内结束。" },
  });
  await markStaleSportsParlays(environmentId, new Date(Date.now() - STALE_MS), "上一次没有在两分钟内结束。");
  const busy = await prisma.sportsBetRun.count({ where: { environmentId, status: "RUNNING" } });
  if (busy > 0) throw new ApiError(409, "这个环境正在做单关投注测试");
  const busyParlay = await countRunningSportsParlays(environmentId);
  if (busyParlay > 0) throw new ApiError(409, "这个环境正在做串关投注测试，单关先等它结束。");
  const host = new URL(gate.baseUrl).hostname;
  const run = await prisma.sportsBetRun.create({
    data: {
      projectId,
      environmentId,
      startedById: user.id,
      grantId: grant.id,
      status: "RUNNING",
      executionMode: gate.kind === "SANDBOX" && !isLoopbackHost(host) ? "SANDBOX" : "MOCK",
      startedAt: new Date(),
    },
  });
  const previous = liveSession(grant.id)?.boundTaskId || "";
  bindLiveTask(grant.id, run.id);
  try {
    const attached = await attachAuthorizedPage(grant.id, grant.origin);
    if (!attached.page) throw new ApiError(400, attached.message || "授权浏览器不在。请先到游戏接入检查里打开并登录。");
    const outcome = await runSportsBet(attached.page);
    const saved = await prisma.sportsBetRun.update({
      where: { id: run.id },
      data: {
        status: "PASSED",
        selection: outcome.selection.slice(0, 180),
        ticketNo: outcome.ticketNo,
        stake: outcome.stake,
        payout: outcome.payout,
        steps: outcome.steps as unknown as Prisma.InputJsonValue,
        summary: `体育投注成功，注单号 ${outcome.ticketNo}`,
        finishedAt: new Date(),
      },
      include: { environment: { select: { name: true } } },
    });
    await writeAudit({ userId: user.id, action: "sports.bet.run", resource: `project:${projectId}`, detail: "完成体育投注测试" });
    return { item: presentRun(saved) };
  } catch (error) {
    const partial = readPartial(error);
    const message = error instanceof ApiError ? error.message : error instanceof Error ? error.message : "体育投注测试没有完成";
    const saved = await prisma.sportsBetRun.update({
      where: { id: run.id },
      data: {
        status: "FAILED",
        selection: partial.selection.slice(0, 180),
        ticketNo: partial.ticketNo,
        stake: partial.stake,
        payout: partial.payout,
        steps: partial.steps as unknown as Prisma.InputJsonValue,
        summary: message.slice(0, 300),
        errorMessage: message.slice(0, 500),
        finishedAt: new Date(),
      },
      include: { environment: { select: { name: true } } },
    });
    await writeAudit({ userId: user.id, action: "sports.bet.run", resource: `project:${projectId}`, detail: "体育投注测试没有完成" });
    return { item: presentRun(saved) };
  } finally {
    bindLiveTask(grant.id, previous);
  }
}

function readPartial(error: unknown) {
  const row = error && typeof error === "object" ? error as { steps?: SportsBetStepResult[]; selection?: string; stake?: string; payout?: string; ticketNo?: string } : {};
  return {
    steps: Array.isArray(row.steps) ? row.steps : [],
    selection: typeof row.selection === "string" ? row.selection : "",
    stake: typeof row.stake === "string" ? row.stake : "",
    payout: typeof row.payout === "string" ? row.payout : "",
    ticketNo: typeof row.ticketNo === "string" ? row.ticketNo : "",
  };
}

function presentRun(run: {
  id: string;
  status: string;
  selection: string;
  ticketNo: string;
  stake: string;
  payout: string;
  summary: string;
  errorMessage: string | null;
  steps: unknown;
  startedAt: Date | null;
  finishedAt: Date | null;
  createdAt: Date;
  environment?: { name: string } | null;
}) {
  return {
    id: run.id,
    status: run.status,
    selection: run.selection,
    ticketNo: run.ticketNo,
    stake: run.stake,
    payout: run.payout,
    summary: run.summary,
    errorMessage: run.errorMessage || "",
    steps: presentSteps(run.steps),
    startedAt: run.startedAt,
    finishedAt: run.finishedAt,
    createdAt: run.createdAt,
    environment: run.environment?.name || "",
  };
}

function presentSteps(value: unknown) {
  if (!Array.isArray(value)) return [];
  return value.flatMap((item) => {
    if (!item || typeof item !== "object") return [];
    const row = item as { id?: unknown; ok?: unknown; note?: unknown };
    if (typeof row.id !== "string") return [];
    return [{ id: row.id, ok: row.ok === true, note: typeof row.note === "string" ? row.note : "" }];
  });
}
