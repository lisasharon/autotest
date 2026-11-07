import { Prisma } from "@/generated/prisma/client";
import { ApiError } from "@/lib/errors";
import { decryptVariables, encryptVariables, maskVariables, mergeVariables } from "@/lib/env-secrets";
import { prisma, type AppUser } from "@/lib/prisma";
import { isLoopbackHost, readinessReason, sandboxReadiness, type TargetKindName } from "@/lib/sandbox";
import { isForbiddenHost } from "@/runner/ssrf";
import { requirePlatformAdmin } from "@/server/access";
import { asStringRecord, writeAudit } from "@/server/shared";

export function normalizeBaseUrl(raw: string) {
  let url: URL;
  try {
    url = new URL(raw.trim());
  } catch {
    throw new ApiError(400, "地址格式不正确");
  }
  if (url.protocol !== "http:" && url.protocol !== "https:") throw new ApiError(400, "只允许 http 或 https");
  if (url.username || url.password) throw new ApiError(400, "地址不能包含账号或密码");
  const host = url.hostname.toLowerCase();
  if (host === "169.254.169.254" || isForbiddenHost(host)) {
    throw new ApiError(400, "该地址不在当前阶段允许的测试范围内");
  }
  url.hash = "";
  url.search = "";
  return url.toString().replace(/\/$/, "");
}

export async function listExecutionTargets() {
  const [targets, environments] = await Promise.all([
    prisma.allowedBaseUrl.findMany({ orderBy: { createdAt: "asc" } }),
    prisma.environment.findMany({
      orderBy: [{ project: { name: "asc" } }, { name: "asc" }],
      include: { project: { select: { id: true, name: true, key: true } } },
    }),
  ]);
  const enabled = new Set(targets.filter((item) => item.enabled).map((item) => item.baseUrl));
  return {
    targets,
    environments: await Promise.all(environments.map(async (item) => {
      let normalized = item.baseUrl;
      let reason = "";
      try {
        normalized = normalizeBaseUrl(item.baseUrl);
      } catch (error) {
        reason = error instanceof Error ? error.message : "地址不可用";
      }
      const match = targets.find((target) => target.baseUrl === normalized);
      const targetEnabled = enabled.has(normalized);
      let names: string[] = [];
      try {
        names = Object.keys(await readEnvironmentVariables(item));
      } catch {
        names = [];
      }
      const missing = match ? sandboxReadiness({ kind: match.kind, contractRef: match.contractRef, variableNames: names }) : [];
      const parts: string[] = [];
      if (!match) parts.push("基础地址尚未配置");
      else if (match.kind === "PRODUCTION") parts.push("生产环境禁止写操作和压测");
      else if (!targetEnabled) parts.push(match.kind === "SANDBOX" ? "沙箱地址尚未由管理员启用" : "基础地址尚未启用");
      if (missing.length > 0) parts.push(readinessReason(missing));
      if (!reason) reason = parts.filter(Boolean).join("；");
      return {
        id: item.id,
        name: item.name,
        baseUrl: item.baseUrl,
        automationEnabled: item.automationEnabled,
        canEnable: Boolean(match && targetEnabled && match.kind !== "PRODUCTION" && missing.length === 0),
        kind: match?.kind || "LOCAL",
        reason,
        project: item.project,
      };
    })),
  };
}

export async function createExecutionTarget(user: AppUser, input: unknown) {
  await requirePlatformAdmin();
  const body = input && typeof input === "object" ? input as { name?: string; baseUrl?: string; kind?: string; contractRef?: string } : {};
  const name = (body.name || "").trim();
  if (!name || name.length > 80) throw new ApiError(400, "请填写地址名称");
  const baseUrl = normalizeBaseUrl(body.baseUrl || "");
  const kind = targetKind(baseUrl, body.kind);
  const contractRef = cleanContract(body.contractRef || "");
  const existing = await prisma.allowedBaseUrl.findUnique({ where: { baseUrl } });
  if (existing) throw new ApiError(409, "这个地址已经配置过");
  const item = await prisma.allowedBaseUrl.create({
    data: {
      name,
      baseUrl,
      enabled: false,
      kind,
      contractRef,
      maxConcurrency: kind === "SANDBOX" ? 1 : 2,
      minIntervalMs: kind === "SANDBOX" ? 1000 : 0,
    },
  });
  await writeAudit({
    userId: user.id,
    action: "target.create",
    resource: "settings",
    detail: `配置可执行地址 ${name}`,
  });
  return { item };
}

export async function updateExecutionTarget(user: AppUser, id: string, input: unknown) {
  await requirePlatformAdmin();
  const body = input && typeof input === "object" ? input as { enabled?: boolean; name?: string; contractRef?: string } : {};
  const existing = await prisma.allowedBaseUrl.findUnique({ where: { id } });
  if (!existing) throw new ApiError(404, "地址不存在");
  if (existing.kind === "PRODUCTION" && body.enabled) throw new ApiError(400, "生产环境禁止写操作和压测");
  const enabled = body.enabled === undefined ? existing.enabled : Boolean(body.enabled);
  const contractRef = body.contractRef === undefined ? existing.contractRef : cleanContract(body.contractRef);
  const name = body.name === undefined ? existing.name : body.name.trim();
  if (!name || name.length > 80) throw new ApiError(400, "请填写地址名称");
  const item = await prisma.allowedBaseUrl.update({ where: { id }, data: { enabled, name, contractRef } });
  if (!enabled) {
    await prisma.environment.updateMany({
      where: { baseUrl: existing.baseUrl, automationEnabled: true },
      data: { automationEnabled: false },
    });
  }
  await writeAudit({
    userId: user.id,
    action: enabled ? "target.enable" : "target.disable",
    resource: "settings",
    detail: `${enabled ? "启用" : "停用"}可执行地址 ${item.name}`,
  });
  return { item };
}

export async function setEnvironmentAutomation(user: AppUser, environmentId: string, enabled: boolean) {
  await requirePlatformAdmin();
  const environment = await prisma.environment.findUnique({
    where: { id: environmentId },
    include: { project: { select: { name: true } } },
  });
  if (!environment) throw new ApiError(404, "环境不存在");
  if (enabled) {
    const names = Object.keys(await readEnvironmentVariables(environment));
    const gate = await executionGate(environment.baseUrl, true, names);
    if (!gate.ok) throw new ApiError(400, gate.reason);
  }
  const item = await prisma.environment.update({
    where: { id: environmentId },
    data: { automationEnabled: enabled },
  });
  await writeAudit({
    userId: user.id,
    action: enabled ? "environment.automation.enable" : "environment.automation.disable",
    resource: `project:${environment.projectId}`,
    detail: `${enabled ? "允许" : "关闭"}环境 ${environment.name} 的接口自动化`,
  });
  return { item: { id: item.id, automationEnabled: item.automationEnabled } };
}

export async function executionGate(baseUrl: string, automationEnabled: boolean, variableNames: string[] = []) {
  let normalized = "";
  try {
    normalized = normalizeBaseUrl(baseUrl);
  } catch (error) {
    return { ok: false as const, reason: error instanceof Error ? error.message : "地址不可用" };
  }
  const target = await prisma.allowedBaseUrl.findUnique({ where: { baseUrl: normalized } });
  if (!target) return { ok: false as const, reason: "基础地址尚未配置" };
  if (target.kind === "PRODUCTION") return { ok: false as const, reason: "生产环境禁止写操作和压测" };
  if (target.kind === "SANDBOX") {
    const parts: string[] = [];
    if (!target.enabled) parts.push("沙箱地址尚未由管理员启用");
    const missing = sandboxReadiness({ kind: target.kind, contractRef: target.contractRef, variableNames });
    if (missing.length > 0) parts.push(readinessReason(missing));
    if (!automationEnabled) parts.push("这个环境尚未由平台管理员允许执行");
    if (parts.length > 0) return { ok: false as const, reason: parts.join("；") };
  } else if (!target.enabled) {
    return { ok: false as const, reason: "平台管理员尚未启用这个基础地址" };
  } else if (!automationEnabled) {
    return { ok: false as const, reason: "这个环境尚未由平台管理员允许执行" };
  }
  return {
    ok: true as const,
    baseUrl: normalized,
    kind: target.kind,
    maxConcurrency: target.maxConcurrency,
    minIntervalMs: target.minIntervalMs,
  };
}

export async function passiveTargetGate(baseUrl: string, automationEnabled: boolean) {
  let normalized = "";
  try {
    normalized = normalizeBaseUrl(baseUrl);
  } catch (error) {
    return { ok: false as const, reason: error instanceof Error ? error.message : "地址不可用" };
  }
  const target = await prisma.allowedBaseUrl.findUnique({ where: { baseUrl: normalized } });
  if (!target) return { ok: false as const, reason: "基础地址尚未配置" };
  if (target.kind === "PRODUCTION") return { ok: false as const, reason: "生产环境禁止发现和压测" };
  if (!target.enabled) return { ok: false as const, reason: "管理员尚未启用这个环境地址" };
  if (!automationEnabled) return { ok: false as const, reason: "这个环境尚未由平台管理员允许执行" };
  return { ok: true as const, baseUrl: normalized, kind: target.kind };
}

function targetKind(baseUrl: string, requested: string | undefined): TargetKindName {
  const host = new URL(baseUrl).hostname;
  if (isLoopbackHost(host)) return "LOCAL";
  if (requested === "PRODUCTION") return "PRODUCTION";
  return "SANDBOX";
}

function cleanContract(value: string) {
  const text = value.trim().slice(0, 200);
  if (/password|token|secret|otp/i.test(text)) throw new ApiError(400, "接口契约栏不能填写密钥");
  return text;
}

export async function readEnvironmentVariables(environment: { id: string; variables: unknown; variablesEnc: string | null }) {
  if (environment.variablesEnc) {
    try {
      return decryptVariables(environment.variablesEnc);
    } catch {
      throw new ApiError(500, "环境变量无法解密");
    }
  }
  const plain = asStringRecord(environment.variables);
  if (Object.keys(plain).length === 0) return {};
  try {
    await prisma.environment.update({
      where: { id: environment.id },
      data: { variablesEnc: encryptVariables(plain), variables: {} as Prisma.InputJsonValue },
    });
  } catch {
    return plain;
  }
  return plain;
}

export function presentVariables(value: Record<string, string>) {
  return maskVariables(value);
}

export async function storeVariables(previous: Record<string, string>, incoming: Record<string, string>) {
  const merged = mergeVariables(previous, incoming);
  if (Object.keys(merged).length > 50) throw new ApiError(400, "环境变量最多 50 项");
  if (Object.keys(merged).length === 0) return { variablesEnc: null, variables: {} as Prisma.InputJsonValue };
  return { variablesEnc: encryptVariables(merged), variables: {} as Prisma.InputJsonValue };
}
