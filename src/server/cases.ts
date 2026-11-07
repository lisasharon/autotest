import { Prisma } from "@/generated/prisma/client";
import { ApiError } from "@/lib/errors";
import { prisma, type AppUser } from "@/lib/prisma";
import { caseInputSchema, casePatchSchema, parseApiSpec, parseUiSpec } from "@/lib/validators";
import { assertRelativePath } from "@/lib/safety";
import { requireProjectRole } from "@/server/access";
import { nextCode, writeAudit } from "@/server/shared";

function normalizeSpecs(type: "API" | "MANUAL" | "UI", apiSpec: unknown, uiSpec: unknown) {
  if (type === "MANUAL") {
    if (apiSpec || uiSpec) throw new ApiError(400, "手工用例不需要自动化定义");
    return { apiSpec: null, uiSpec: null };
  }
  if (type === "UI") {
    if (apiSpec) throw new ApiError(400, "UI 用例不使用接口定义");
    if (!uiSpec) throw new ApiError(400, "UI 用例需要填写步骤");
    try {
      const parsed = parseUiSpec(uiSpec);
      assertRelativePath(parsed.path);
      for (const step of parsed.steps) {
        if (step.action === "goto") assertRelativePath(step.path);
      }
      return { apiSpec: null, uiSpec: parsed };
    } catch (error) {
      throw new ApiError(400, error instanceof Error ? error.message : "UI 定义不合法");
    }
  }
  if (uiSpec) throw new ApiError(400, "接口用例不使用 UI 步骤");
  if (!apiSpec) throw new ApiError(400, "接口用例需要填写接口定义");
  let parsed;
  try {
    parsed = parseApiSpec(apiSpec);
    assertRelativePath(parsed.path || "");
  } catch (error) {
    throw new ApiError(400, error instanceof Error ? error.message : "接口定义不合法");
  }
  if (parsed.url?.trim()) throw new ApiError(400, "接口用例只能填写相对路径，不能填写完整 URL");
  return { apiSpec: parsed, uiSpec: null };
}

async function assertMaintainer(projectId: string, maintainerId?: string | null) {
  if (!maintainerId) return null;
  const member = await prisma.projectMember.findUnique({
    where: { projectId_userId: { projectId, userId: maintainerId } },
  });
  if (!member) throw new ApiError(400, "维护人必须是项目成员");
  return maintainerId;
}

export async function listCases(
  user: AppUser,
  projectId: string,
  query: { q: string; status: string; page: number; pageSize: number; skip: number },
) {
  await requireProjectRole(user, projectId, "MEMBER");
  const status = query.status
    ? (["DRAFT", "ACTIVE", "DEPRECATED"].includes(query.status) ? query.status : null)
    : undefined;
  if (status === null) throw new ApiError(400, "用例状态筛选不合法");
  const where = {
    projectId,
    ...(status ? { status: status as "DRAFT" | "ACTIVE" | "DEPRECATED" } : {}),
    ...(query.q
      ? {
          OR: [
            { title: { contains: query.q, mode: "insensitive" as const } },
            { code: { contains: query.q, mode: "insensitive" as const } },
            { module: { contains: query.q, mode: "insensitive" as const } },
          ],
        }
      : {}),
  };
  const [items, total] = await Promise.all([
    prisma.testCase.findMany({
      where,
      orderBy: { updatedAt: "desc" },
      skip: query.skip,
      take: query.pageSize,
      include: { maintainer: { select: { id: true, name: true, email: true } } },
    }),
    prisma.testCase.count({ where }),
  ]);
  return { items, total, page: query.page, pageSize: query.pageSize };
}

export async function getCase(user: AppUser, projectId: string, caseId: string) {
  await requireProjectRole(user, projectId, "MEMBER");
  const item = await prisma.testCase.findFirst({
    where: { id: caseId, projectId },
    include: { maintainer: { select: { id: true, name: true, email: true } } },
  });
  if (!item) throw new ApiError(404, "用例不存在");
  return { item };
}

export async function createCase(user: AppUser, projectId: string, input: unknown) {
  await requireProjectRole(user, projectId, "MEMBER");
  const data = caseInputSchema.parse(input);
  const specs = normalizeSpecs(data.type, data.apiSpec, data.uiSpec);
  const maintainerId = await assertMaintainer(projectId, data.maintainerId);
  const item = await prisma.$transaction(async (tx) => {
    const code = await nextCode(tx, projectId, "case");
    return tx.testCase.create({
      data: {
        projectId,
        code,
        title: data.title,
        module: data.module,
        type: data.type,
        priority: data.priority,
        precondition: data.precondition,
        steps: data.steps,
        expectedResult: data.expectedResult,
        attention: data.attention,
        originKey: data.originKey || null,
        trace: data.trace ? (data.trace as Prisma.InputJsonValue) : Prisma.JsonNull,
        maintainerId,
        status: data.status,
        apiSpec: specs.apiSpec === null ? Prisma.JsonNull : (specs.apiSpec as Prisma.InputJsonValue),
        uiSpec: specs.uiSpec === null ? Prisma.JsonNull : (specs.uiSpec as Prisma.InputJsonValue),
      },
    });
  });
  await writeAudit({
    userId: user.id,
    action: "case.create",
    resource: `project:${projectId}`,
    detail: `创建用例 ${item.code}`,
  });
  return { item };
}

export async function updateCase(user: AppUser, projectId: string, caseId: string, input: unknown) {
  await requireProjectRole(user, projectId, "MEMBER");
  const existing = await prisma.testCase.findFirst({ where: { id: caseId, projectId } });
  if (!existing) throw new ApiError(404, "用例不存在");
  const data = casePatchSchema.parse(input);
  const type = data.type ?? existing.type;
  const specs = data.apiSpec === undefined && data.uiSpec === undefined && data.type === undefined
    ? undefined
    : normalizeSpecs(type, data.apiSpec === undefined ? existing.apiSpec : data.apiSpec, data.uiSpec === undefined ? existing.uiSpec : data.uiSpec);
  const maintainerId = data.maintainerId === undefined
    ? undefined
    : await assertMaintainer(projectId, data.maintainerId);
  const contentChanged = ["title", "module", "type", "precondition", "steps", "expectedResult", "apiSpec", "priority"].some(
    (key) => data[key as keyof typeof data] !== undefined,
  );
  const item = await prisma.testCase.update({
    where: { id: caseId },
    data: {
      title: data.title,
      module: data.module,
      type: data.type,
      priority: data.priority,
      precondition: data.precondition,
      steps: data.steps,
      expectedResult: data.expectedResult,
      attention: data.attention,
      maintainerId,
      status: data.status,
      version: contentChanged ? existing.version + 1 : undefined,
      apiSpec: specs === undefined ? undefined : specs.apiSpec === null ? Prisma.JsonNull : (specs.apiSpec as Prisma.InputJsonValue),
      uiSpec: specs === undefined ? undefined : specs.uiSpec === null ? Prisma.JsonNull : (specs.uiSpec as Prisma.InputJsonValue),
    },
  });
  return { item };
}

export async function deleteCase(user: AppUser, projectId: string, caseId: string) {
  await requireProjectRole(user, projectId, "PROJECT_ADMIN");
  const existing = await prisma.testCase.findFirst({ where: { id: caseId, projectId } });
  if (!existing) throw new ApiError(404, "用例不存在");
  const links = await prisma.testRequestCase.count({ where: { testCaseId: caseId } });
  if (links > 0) throw new ApiError(409, "用例已被提测单引用，不能删除");
  await prisma.testCase.delete({ where: { id: caseId } });
  return { ok: true };
}
