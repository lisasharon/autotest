import type { RequestStatus } from "@/generated/prisma/client";
import { domainById } from "@/lib/domains";
import { ApiError } from "@/lib/errors";
import { prisma, type AppUser } from "@/lib/prisma";
import { requireProjectRole } from "@/server/access";
import { accessibleProjectWhere } from "@/server/scope";

const requestStatuses: RequestStatus[] = [
  "DRAFT",
  "SUBMITTED",
  "IN_TESTING",
  "PASSED",
  "FAILED",
  "CANCELLED",
  "RELEASED",
  "REJECTED",
];

function requestScope(user: AppUser, projectId?: string) {
  return {
    project: {
      ...accessibleProjectWhere(user),
      ...(projectId ? { id: projectId } : {}),
    },
  };
}

export async function workspaceSummary(user: AppUser) {
  const projectWhere = accessibleProjectWhere(user);
  const scoped = { project: projectWhere };
  const [projectCount, pending, testing, released, rejected, failedResults, recentRuns] = await Promise.all([
    prisma.project.count({ where: projectWhere }),
    prisma.testRequest.count({ where: { ...scoped, status: "SUBMITTED" } }),
    prisma.testRequest.count({ where: { ...scoped, status: "IN_TESTING" } }),
    prisma.testRequest.count({ where: { ...scoped, status: "RELEASED" } }),
    prisma.testRequest.count({ where: { ...scoped, status: "REJECTED" } }),
    prisma.caseResult.count({ where: { status: "FAILED", testRun: scoped } }),
    prisma.testRun.findMany({
      where: scoped,
      orderBy: { createdAt: "desc" },
      take: 8,
      include: {
        project: { select: { id: true, name: true, key: true } },
        testRequest: { select: { id: true, code: true, title: true } },
        startedBy: { select: { name: true } },
        environment: { select: { name: true } },
      },
    }),
  ]);
  return { projectCount, pending, testing, released, rejected, failedResults, recentRuns };
}

export async function listWorkspaceRequests(
  user: AppUser,
  query: { q: string; status: string; page: number; pageSize: number; skip: number; projectId?: string; ownerId?: string },
) {
  if (query.projectId) await requireProjectRole(user, query.projectId, "MEMBER");
  if (query.status && !requestStatuses.includes(query.status as RequestStatus)) throw new ApiError(400, "提测单状态筛选不合法");
  const where = {
    ...requestScope(user, query.projectId),
    ...(query.ownerId ? { ownerId: query.ownerId } : {}),
    ...(query.status ? { status: query.status as RequestStatus } : {}),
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
  const countWhere = {
    ...requestScope(user, query.projectId),
    ...(query.ownerId ? { ownerId: query.ownerId } : {}),
    ...(query.q ? where.OR ? { OR: where.OR } : {} : {}),
  };
  const [items, total, grouped, projects, owners] = await Promise.all([
    prisma.testRequest.findMany({
      where,
      orderBy: { updatedAt: "desc" },
      skip: query.skip,
      take: query.pageSize,
      include: {
        project: { select: { id: true, name: true, key: true } },
        owner: { select: { id: true, name: true, email: true } },
        _count: { select: { cases: true, runs: true } },
      },
    }),
    prisma.testRequest.count({ where }),
    prisma.testRequest.groupBy({ by: ["status"], where: countWhere, _count: { _all: true } }),
    prisma.project.findMany({
      where: accessibleProjectWhere(user),
      orderBy: { name: "asc" },
      select: { id: true, name: true, key: true },
    }),
    prisma.user.findMany({
      where: { ownedRequests: { some: requestScope(user, query.projectId) } },
      orderBy: { name: "asc" },
      select: { id: true, name: true },
    }),
  ]);
  const counts = Object.fromEntries(grouped.map((row) => [row.status, row._count._all]));
  return { items, total, page: query.page, pageSize: query.pageSize, counts, projects, owners };
}

export async function listWorkspaceEnvironments(user: AppUser) {
  const items = await prisma.environment.findMany({
    where: { project: accessibleProjectWhere(user) },
    orderBy: [{ project: { name: "asc" } }, { name: "asc" }],
    include: { project: { select: { id: true, name: true, key: true } }, _count: { select: { runs: true } } },
  });
  return {
    items: items.map((item) => ({
      id: item.id,
      name: item.name,
      baseUrl: item.baseUrl,
      description: item.description,
      project: item.project,
      runs: item._count.runs,
    })),
  };
}

export async function listWorkspaceRuns(user: AppUser) {
  const items = await prisma.testRun.findMany({
    where: { project: accessibleProjectWhere(user) },
    orderBy: { createdAt: "desc" },
    take: 50,
    include: {
      project: { select: { id: true, name: true, isSeed: true } },
      testRequest: { select: { id: true, code: true, title: true } },
      environment: { select: { name: true } },
      startedBy: { select: { name: true } },
      results: { select: { status: true } },
      _count: { select: { results: true } },
    },
  });
  return { items };
}

export async function listCaseLibrary(user: AppUser, query: { q: string; domain: string; page: number; pageSize: number; skip: number; type?: "API" | "MANUAL" }) {
  const domain = domainById(query.domain);
  const textFilters = [
    ...(query.q
      ? [{ OR: [
          { title: { contains: query.q, mode: "insensitive" as const } },
          { module: { contains: query.q, mode: "insensitive" as const } },
          { code: { contains: query.q, mode: "insensitive" as const } },
        ] }]
      : []),
    ...(domain
      ? [{ OR: domain.keywords.flatMap((keyword) => [
          { title: { contains: keyword, mode: "insensitive" as const } },
          { module: { contains: keyword, mode: "insensitive" as const } },
        ]) }]
      : []),
  ];
  const where = {
    project: accessibleProjectWhere(user),
    ...(query.type ? { type: query.type } : {}),
    ...(textFilters.length ? { AND: textFilters } : {}),
  };
  const [items, total] = await Promise.all([
    prisma.testCase.findMany({
      where,
      orderBy: { updatedAt: "desc" },
      skip: query.skip,
      take: query.pageSize,
      select: {
        id: true, code: true, title: true, module: true, type: true, priority: true, status: true, projectId: true,
        project: { select: { name: true } },
      },
    }),
    prisma.testCase.count({ where }),
  ]);
  return { items, total, page: query.page, pageSize: query.pageSize };
}

export async function listFailedResults(user: AppUser) {
  return prisma.caseResult.findMany({
    where: { status: "FAILED", testRun: { project: accessibleProjectWhere(user) } },
    orderBy: { createdAt: "desc" },
    take: 8,
    select: {
      id: true, title: true, caseCode: true, createdAt: true,
      testRun: { select: { id: true, projectId: true, source: true, title: true, project: { select: { name: true } } } },
    },
  });
}

export async function listRecentSnapshots(user: AppUser) {
  return prisma.analysisSnapshot.findMany({
    where: { project: accessibleProjectWhere(user) },
    orderBy: { createdAt: "desc" },
    take: 5,
    select: { id: true, title: true, createdAt: true, projectId: true, project: { select: { name: true } } },
  });
}

export async function listCoverageRules() {
  const items = await prisma.coverageRule.findMany({ orderBy: [{ category: "asc" }, { sortOrder: "asc" }] });
  return { items };
}

export async function getRequestReport(user: AppUser, projectId: string, requestId: string) {
  await requireProjectRole(user, projectId, "MEMBER");
  const request = await prisma.testRequest.findFirst({
    where: { id: requestId, projectId },
    include: {
      project: { select: { id: true, name: true, key: true } },
      owner: { select: { id: true, name: true } },
      cases: {
        orderBy: { sortOrder: "asc" },
        include: { testCase: { select: { id: true, code: true, title: true, module: true, type: true, priority: true } } },
      },
    },
  });
  if (!request) throw new ApiError(404, "提测单不存在");
  const run = await prisma.testRun.findFirst({
    where: { testRequestId: requestId, projectId },
    orderBy: { createdAt: "desc" },
    include: {
      results: { orderBy: { createdAt: "asc" } },
      startedBy: { select: { name: true } },
    },
  });
  const results = run?.results ?? [];
  const byCase = new Map(results.map((item) => [item.testCaseId, item]));
  const rows = request.cases.map((link) => {
    const result = byCase.get(link.testCase.id);
    return {
      caseId: link.testCase.id,
      code: link.testCase.code,
      title: link.testCase.title,
      module: link.testCase.module,
      type: link.testCase.type,
      priority: link.testCase.priority,
      status: result?.status ?? "QUEUED",
      durationMs: result?.durationMs ?? null,
      errorMessage: result?.errorMessage ?? null,
      outputSummary: result?.outputSummary ?? null,
      resultId: result?.id ?? null,
    };
  });
  const total = rows.length;
  const passed = rows.filter((row) => row.status === "PASSED").length;
  const failed = rows.filter((row) => row.status === "FAILED").length;
  const skipped = rows.filter((row) => row.status === "SKIPPED").length;
  const pending = rows.filter((row) => row.status === "QUEUED" || row.status === "RUNNING").length;
  const done = total - pending;
  const completion = total === 0 ? 0 : Math.round((done / total) * 1000) / 10;
  const blockers = failed + (request.status === "REJECTED" ? 1 : 0);
  const adviseRelease = blockers === 0 && pending === 0 && total > 0 && completion >= 80;
  return {
    request: {
      id: request.id,
      code: request.code,
      title: request.title,
      version: request.version,
      status: request.status,
      project: request.project,
      owner: request.owner,
    },
    run: run ? { id: run.id, status: run.status, startedBy: run.startedBy.name, createdAt: run.createdAt } : null,
    summary: { total, passed, failed, skipped, pending, done, completion, adviseRelease, blockers },
    rows,
  };
}
