import { ApiError } from "@/lib/errors";
import { prisma, type AppUser } from "@/lib/prisma";
import { requestInputSchema, requestPatchSchema } from "@/lib/validators";
import { requireProjectRole } from "@/server/access";
import { nextCode, writeAudit } from "@/server/shared";

const requestInclude = {
  owner: { select: { id: true, name: true, email: true } },
  cases: {
    orderBy: { sortOrder: "asc" as const },
    include: {
      testCase: { select: { id: true, code: true, title: true, type: true, priority: true, status: true, version: true } },
    },
  },
  runs: {
    orderBy: { createdAt: "desc" as const },
    take: 20,
    select: { id: true, status: true, createdAt: true, startedAt: true, finishedAt: true, environmentId: true },
  },
} as const;

export async function listRequests(
  user: AppUser,
  projectId: string,
  query: { q: string; status: string; page: number; pageSize: number; skip: number },
) {
  await requireProjectRole(user, projectId, "MEMBER");
  const allowed = ["DRAFT", "SUBMITTED", "IN_TESTING", "PASSED", "FAILED", "CANCELLED", "RELEASED", "REJECTED"];
  if (query.status && !allowed.includes(query.status)) throw new ApiError(400, "提测单状态筛选不合法");
  const where = {
    projectId,
    ...(query.status ? { status: query.status as "DRAFT" } : {}),
    ...(query.q
      ? {
          OR: [
            { title: { contains: query.q, mode: "insensitive" as const } },
            { code: { contains: query.q, mode: "insensitive" as const } },
            { version: { contains: query.q, mode: "insensitive" as const } },
          ],
        }
      : {}),
  };
  const [items, total] = await Promise.all([
    prisma.testRequest.findMany({
      where,
      orderBy: { updatedAt: "desc" },
      skip: query.skip,
      take: query.pageSize,
      include: { owner: { select: { id: true, name: true, email: true } }, _count: { select: { cases: true, runs: true } } },
    }),
    prisma.testRequest.count({ where }),
  ]);
  return { items, total, page: query.page, pageSize: query.pageSize };
}

export async function getRequest(user: AppUser, projectId: string, requestId: string) {
  await requireProjectRole(user, projectId, "MEMBER");
  const item = await prisma.testRequest.findFirst({
    where: { id: requestId, projectId },
    include: requestInclude,
  });
  if (!item) throw new ApiError(404, "提测单不存在");
  return { item };
}

async function assertCases(projectId: string, caseIds: string[]) {
  const unique = [...new Set(caseIds)];
  const cases = await prisma.testCase.findMany({
    where: { projectId, id: { in: unique } },
    select: { id: true },
  });
  if (cases.length !== unique.length) throw new ApiError(400, "包含不属于该项目的用例");
  return unique;
}

export async function createRequest(user: AppUser, projectId: string, input: unknown) {
  await requireProjectRole(user, projectId, "MEMBER");
  const data = requestInputSchema.parse(input);
  const caseIds = await assertCases(projectId, data.caseIds);
  const item = await prisma.$transaction(async (tx) => {
    const code = await nextCode(tx, projectId, "request");
    return tx.testRequest.create({
      data: {
        projectId,
        code,
        title: data.title,
        version: data.version,
        changeNotes: data.changeNotes,
        kind: data.kind,
        ownerId: user.id,
        cases: { create: caseIds.map((testCaseId, sortOrder) => ({ testCaseId, sortOrder })) },
      },
      include: requestInclude,
    });
  });
  await writeAudit({
    userId: user.id,
    action: "request.create",
    resource: `project:${projectId}`,
    detail: `创建提测单 ${item.code}`,
  });
  return { item };
}

export async function updateRequest(user: AppUser, projectId: string, requestId: string, input: unknown) {
  await requireProjectRole(user, projectId, "MEMBER");
  const existing = await prisma.testRequest.findFirst({ where: { id: requestId, projectId } });
  if (!existing) throw new ApiError(404, "提测单不存在");
  const data = requestPatchSchema.parse(input);
  const active = await prisma.testRun.count({
    where: { testRequestId: requestId, status: { in: ["QUEUED", "RUNNING"] } },
  });
  if (active > 0 && (data.caseIds || data.status === "DRAFT" || data.status === "CANCELLED")) {
    throw new ApiError(409, "提测单正在执行，不能修改用例或撤回");
  }
  if (data.caseIds && existing.status !== "DRAFT" && data.status !== "DRAFT") {
    throw new ApiError(400, "只有草稿可以修改关联用例");
  }
  if (data.status === "SUBMITTED" && existing.status !== "DRAFT" && existing.status !== "SUBMITTED") {
    throw new ApiError(400, "当前状态不能提交");
  }
  if (data.status === "RELEASED" || data.status === "REJECTED") {
    await requireProjectRole(user, projectId, "PROJECT_ADMIN");
    if (data.status === "RELEASED" && existing.status !== "PASSED") throw new ApiError(400, "只有已通过的提测单可以标记已发布");
    if (data.status === "REJECTED" && !["SUBMITTED", "IN_TESTING", "FAILED"].includes(existing.status)) {
      throw new ApiError(400, "当前状态不能驳回");
    }
  }
  const caseIds = data.caseIds ? await assertCases(projectId, data.caseIds) : undefined;
  const item = await prisma.$transaction(async (tx) => {
    if (caseIds) {
      await tx.testRequestCase.deleteMany({ where: { testRequestId: requestId } });
      await tx.testRequestCase.createMany({
        data: caseIds.map((testCaseId, sortOrder) => ({ testRequestId: requestId, testCaseId, sortOrder })),
      });
    }
    return tx.testRequest.update({
      where: { id: requestId },
      data: {
        title: data.title,
        version: data.version,
        changeNotes: data.changeNotes,
        status: data.status,
      },
      include: requestInclude,
    });
  });
  return { item };
}
