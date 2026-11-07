import { ApiError } from "@/lib/errors";
import { prisma, type AppUser } from "@/lib/prisma";
import { environmentInputSchema } from "@/lib/validators";
import { requireProjectRole } from "@/server/access";
import { asHeaderMap, sanitizeHeaderMap } from "@/lib/headers";
import { normalizeBaseUrl, presentVariables, readEnvironmentVariables, storeVariables } from "@/server/execution-targets";
import { writeAudit } from "@/server/shared";

function checkedEnvironmentHeaders(input: unknown) {
  try {
    return sanitizeHeaderMap(input);
  } catch (error) {
    throw new ApiError(400, error instanceof Error ? error.message : "请求头不合法");
  }
}

async function requireAllowedBaseUrl(baseUrl: string, previous?: string) {
  const normalized = normalizeBaseUrl(baseUrl);
  let previousNormalized = "";
  if (previous) {
    try {
      previousNormalized = normalizeBaseUrl(previous);
    } catch {
      previousNormalized = "";
    }
  }
  if (previousNormalized && previousNormalized === normalized) return normalized;
  const allowed = await prisma.allowedBaseUrl.findUnique({ where: { baseUrl: normalized } });
  if (!allowed) throw new ApiError(400, "基础地址必须从平台管理员已配置的列表中选择");
  return normalized;
}

async function presentEnvironment(item: {
  id: string;
  name: string;
  baseUrl: string;
  description: string;
  automationEnabled: boolean;
  variables: unknown;
  variablesEnc: string | null;
  headers?: unknown;
}) {
  const variables = await readEnvironmentVariables(item);
  const masked = presentVariables(variables);
  return {
    id: item.id,
    name: item.name,
    baseUrl: item.baseUrl,
    description: item.description,
    automationEnabled: item.automationEnabled,
    variables: masked.variables,
    secretKeys: masked.secretKeys,
    headers: asHeaderMap(item.headers),
  };
}

export async function listEnvironments(user: AppUser, projectId: string) {
  await requireProjectRole(user, projectId, "MEMBER");
  const [items, allowedBaseUrls] = await Promise.all([
    prisma.environment.findMany({ where: { projectId }, orderBy: { name: "asc" } }),
    prisma.allowedBaseUrl.findMany({ orderBy: { name: "asc" }, select: { id: true, name: true, baseUrl: true, enabled: true } }),
  ]);
  return {
    items: await Promise.all(items.map((item) => presentEnvironment(item))),
    allowedBaseUrls,
  };
}

export async function createEnvironment(user: AppUser, projectId: string, input: unknown) {
  await requireProjectRole(user, projectId, "PROJECT_ADMIN");
  const data = environmentInputSchema.parse(input);
  const baseUrl = await requireAllowedBaseUrl(data.baseUrl);
  const stored = await storeVariables({}, data.variables);
  const item = await prisma.environment.create({
    data: {
      projectId,
      name: data.name,
      baseUrl,
      description: data.description,
      variables: stored.variables,
      variablesEnc: stored.variablesEnc,
      ...(data.headers !== undefined ? { headers: checkedEnvironmentHeaders(data.headers) } : {}),
      automationEnabled: false,
    },
  });
  await writeAudit({
    userId: user.id,
    action: "environment.create",
    resource: `project:${projectId}`,
    detail: `创建环境 ${item.name}`,
  });
  return { item: await presentEnvironment(item) };
}

export async function updateEnvironment(
  user: AppUser,
  projectId: string,
  environmentId: string,
  input: unknown,
) {
  await requireProjectRole(user, projectId, "PROJECT_ADMIN");
  const data = environmentInputSchema.parse(input);
  const existing = await prisma.environment.findFirst({ where: { id: environmentId, projectId } });
  if (!existing) throw new ApiError(404, "环境不存在");
  const baseUrl = await requireAllowedBaseUrl(data.baseUrl, existing.baseUrl);
  const previous = await readEnvironmentVariables(existing);
  const stored = await storeVariables(previous, data.variables);
  let previousBase = existing.baseUrl;
  try {
    previousBase = normalizeBaseUrl(existing.baseUrl);
  } catch {
    previousBase = existing.baseUrl;
  }
  const item = await prisma.environment.update({
    where: { id: environmentId },
    data: {
      name: data.name,
      baseUrl,
      description: data.description,
      variables: stored.variables,
      variablesEnc: stored.variablesEnc,
      ...(data.headers !== undefined ? { headers: checkedEnvironmentHeaders(data.headers) } : {}),
      ...(baseUrl !== previousBase ? { automationEnabled: false } : {}),
    },
  });
  await writeAudit({
    userId: user.id,
    action: "environment.update",
    resource: `project:${projectId}`,
    detail: `更新环境 ${item.name}`,
  });
  return { item: await presentEnvironment(item) };
}

export async function deleteEnvironment(user: AppUser, projectId: string, environmentId: string) {
  await requireProjectRole(user, projectId, "PROJECT_ADMIN");
  const existing = await prisma.environment.findFirst({ where: { id: environmentId, projectId } });
  if (!existing) throw new ApiError(404, "环境不存在");
  const runs = await prisma.testRun.count({ where: { environmentId } });
  if (runs > 0) throw new ApiError(409, "已有执行记录引用该环境，不能删除");
  await prisma.environment.delete({ where: { id: environmentId } });
  await writeAudit({
    userId: user.id,
    action: "environment.delete",
    resource: `project:${projectId}`,
    detail: `删除环境 ${existing.name}`,
  });
  return { ok: true };
}
