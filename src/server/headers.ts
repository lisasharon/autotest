import { Prisma } from "@/generated/prisma/client";
import { ApiError } from "@/lib/errors";
import {
  asHeaderMap,
  asNameList,
  copyPublicHeaders,
  maskHeaders,
  mergeRequestHeaders,
  sanitizeHeaderMap,
  sanitizeRequired,
} from "@/lib/headers";
import { prisma, type AppUser } from "@/lib/prisma";
import { requireProjectRole } from "@/server/access";
import { writeAudit } from "@/server/shared";

export async function getHeaderConfig(user: AppUser, projectId: string) {
  await requireProjectRole(user, projectId, "MEMBER");
  const project = await prisma.project.findUnique({
    where: { id: projectId },
    select: { defaultHeaders: true, requiredHeaders: true, headerProfiles: { orderBy: { name: "asc" } } },
  });
  if (!project) throw new ApiError(404, "项目不存在");
  return {
    defaultHeaders: asHeaderMap(project.defaultHeaders),
    requiredHeaders: asNameList(project.requiredHeaders),
    profiles: project.headerProfiles.map((item) => ({
      id: item.id,
      name: item.name,
      headers: asHeaderMap(item.headers),
      required: asNameList(item.required),
    })),
  };
}

export async function saveProjectHeaders(user: AppUser, projectId: string, input: unknown) {
  await requireProjectRole(user, projectId, "PROJECT_ADMIN");
  const body = input && typeof input === "object" ? input as { headers?: unknown; required?: unknown } : {};
  const headers = checkedHeaders(body.headers || {});
  const required = checkedRequired(body.required || [], headers);
  await prisma.project.update({
    where: { id: projectId },
    data: { defaultHeaders: headers, requiredHeaders: required },
  });
  await writeAudit({ userId: user.id, action: "headers.project", resource: `project:${projectId}`, detail: "更新项目默认请求头" });
  return getHeaderConfig(user, projectId);
}

export async function createHeaderProfile(user: AppUser, projectId: string, input: unknown) {
  await requireProjectRole(user, projectId, "PROJECT_ADMIN");
  const body = input && typeof input === "object" ? input as { name?: string; headers?: unknown; required?: unknown } : {};
  const name = (body.name || "").trim();
  if (!name || name.length > 40) throw new ApiError(400, "请填写配置档名称");
  const headers = checkedHeaders(body.headers || {});
  const required = checkedRequired(body.required || [], headers);
  try {
    const item = await prisma.headerProfile.create({
      data: { projectId, name, headers, required },
    });
    return { item: { id: item.id, name: item.name, headers, required } };
  } catch {
    throw new ApiError(409, "同名配置档已存在");
  }
}

export async function updateHeaderProfile(user: AppUser, projectId: string, profileId: string, input: unknown) {
  await requireProjectRole(user, projectId, "PROJECT_ADMIN");
  const existing = await prisma.headerProfile.findFirst({ where: { id: profileId, projectId } });
  if (!existing) throw new ApiError(404, "配置档不存在");
  const body = input && typeof input === "object" ? input as { name?: string; headers?: unknown; required?: unknown } : {};
  const name = (body.name || existing.name).trim();
  if (!name || name.length > 40) throw new ApiError(400, "请填写配置档名称");
  const headers = checkedHeaders(body.headers ?? existing.headers);
  const required = checkedRequired(body.required ?? existing.required, headers);
  const item = await prisma.headerProfile.update({
    where: { id: existing.id },
    data: { name, headers, required },
  });
  return { item: { id: item.id, name: item.name, headers: asHeaderMap(item.headers), required: asNameList(item.required) } };
}

export async function deleteHeaderProfile(user: AppUser, projectId: string, profileId: string) {
  await requireProjectRole(user, projectId, "PROJECT_ADMIN");
  const existing = await prisma.headerProfile.findFirst({ where: { id: profileId, projectId } });
  if (!existing) throw new ApiError(404, "配置档不存在");
  await prisma.headerProfile.delete({ where: { id: existing.id } });
  return { ok: true };
}

export async function previewHeaders(user: AppUser, projectId: string, input: unknown) {
  await requireProjectRole(user, projectId, "MEMBER");
  const body = input && typeof input === "object" ? input as {
    environmentId?: string;
    headerProfileId?: string;
    headers?: unknown;
    omitHeaders?: unknown;
    authRef?: string;
  } : {};
  const resolved = await resolveRequestHeaders(projectId, {
    environmentId: body.environmentId || "",
    headerProfileId: body.headerProfileId || "",
    headers: checkedHeaders(body.headers || {}),
    omitHeaders: Array.isArray(body.omitHeaders) ? body.omitHeaders.map(String) : [],
    authRef: body.authRef || "",
  });
  return {
    headers: maskHeaders(resolved.headers),
    order: "项目默认头 → 所选配置档 → 环境覆盖 → 用例覆盖",
    anonymous: resolved.anonymous,
  };
}

export async function resolveRequestHeaders(projectId: string, spec: {
  environmentId?: string;
  headerProfileId?: string;
  headers?: Record<string, string>;
  omitHeaders?: string[];
  authRef?: string;
}) {
  const project = await prisma.project.findUnique({
    where: { id: projectId },
    select: { defaultHeaders: true, requiredHeaders: true },
  });
  if (!project) throw new ApiError(404, "项目不存在");
  let profileHeaders: Record<string, string> | undefined;
  let required = asNameList(project.requiredHeaders);
  if (spec.headerProfileId) {
    const profile = await prisma.headerProfile.findFirst({ where: { id: spec.headerProfileId, projectId } });
    if (!profile) throw new ApiError(400, "配置档不存在或不属于该项目");
    profileHeaders = asHeaderMap(profile.headers);
    required = [...required, ...asNameList(profile.required)];
  }
  let environmentHeaders: Record<string, string> = {};
  if (spec.environmentId) {
    const environment = await prisma.environment.findFirst({
      where: { id: spec.environmentId, projectId },
      select: { headers: true },
    });
    if (!environment) throw new ApiError(404, "测试环境不存在");
    environmentHeaders = asHeaderMap(environment.headers);
  }
  const anonymous = !spec.authRef?.trim();
  return {
    anonymous,
    headers: mergeRequestHeaders({
      project: asHeaderMap(project.defaultHeaders),
      profile: profileHeaders,
      environment: environmentHeaders,
      caseHeaders: spec.headers || {},
      omit: spec.omitHeaders || [],
      required,
      anonymous,
    }),
  };
}

function checkedHeaders(input: unknown) {
  try {
    return sanitizeHeaderMap(input);
  } catch (error) {
    throw new ApiError(400, error instanceof Error ? error.message : "请求头不合法");
  }
}

function checkedRequired(input: unknown, headers: Record<string, string>) {
  try {
    return sanitizeRequired(input, headers);
  } catch (error) {
    throw new ApiError(400, error instanceof Error ? error.message : "强制请求头不合法");
  }
}

export async function copyHeaderTemplate(sourceProjectId: string, targetProjectId: string) {
  const source = await prisma.project.findUnique({
    where: { id: sourceProjectId },
    include: { headerProfiles: true },
  });
  if (!source) throw new ApiError(404, "模板项目不存在");
  const defaultHeaders = copyPublicHeaders(asHeaderMap(source.defaultHeaders));
  const required = asNameList(source.requiredHeaders).filter((name) => !/authorization|cookie|token|secret|password|api-key/i.test(name));
  await prisma.project.update({
    where: { id: targetProjectId },
    data: { defaultHeaders, requiredHeaders: required },
  });
  if (source.headerProfiles.length > 0) {
    await prisma.headerProfile.createMany({
      data: source.headerProfiles.map((item) => ({
        projectId: targetProjectId,
        name: item.name,
        headers: copyPublicHeaders(asHeaderMap(item.headers)) as Prisma.InputJsonValue,
        required: asNameList(item.required).filter((name) => !/authorization|cookie|token|secret|password|api-key/i.test(name)),
      })),
    });
  }
}
