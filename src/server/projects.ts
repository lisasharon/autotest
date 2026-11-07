import { ApiError } from "@/lib/errors";
import { prisma, type AppUser } from "@/lib/prisma";
import { projectInputSchema, projectPatchSchema } from "@/lib/validators";
import { requireProjectRole } from "@/server/access";
import { accessibleProjectWhere } from "@/server/scope";
import { copyHeaderTemplate } from "@/server/headers";
import { writeAudit } from "@/server/shared";

export async function listProjects(
  user: AppUser,
  query: { q: string; page: number; pageSize: number; skip: number; mine?: boolean },
) {
  const filters = [accessibleProjectWhere(user)];
  if (query.mine) filters.push({ members: { some: { userId: user.id, role: "PROJECT_ADMIN" } } });
  if (query.q) {
    filters.push({
      OR: [
        { name: { contains: query.q, mode: "insensitive" } },
        { key: { contains: query.q, mode: "insensitive" } },
      ],
    });
  }
  const where = { AND: filters };
  const [rows, total] = await Promise.all([
    prisma.project.findMany({
      where,
      orderBy: { updatedAt: "desc" },
      skip: query.skip,
      take: query.pageSize,
      include: {
        members: { where: { userId: user.id }, select: { role: true } },
        _count: { select: { members: true, cases: true, requests: true, environments: true, runs: true } },
      },
    }),
    prisma.project.count({ where }),
  ]);
  return {
    items: rows.map((project) => ({
      ...project,
      myRole: user.platformRole === "PLATFORM_ADMIN" ? "PLATFORM_ADMIN" : project.members[0]?.role || null,
      members: undefined,
    })),
    total,
    page: query.page,
    pageSize: query.pageSize,
  };
}

export async function createProject(user: AppUser, input: unknown) {
  if (user.platformRole !== "PLATFORM_ADMIN") throw new ApiError(403, "只有平台管理员可以创建项目");
  const data = projectInputSchema.parse(input);
  if (data.templateProjectId) {
    const source = await prisma.project.findUnique({ where: { id: data.templateProjectId }, select: { id: true } });
    if (!source) throw new ApiError(404, "模板项目不存在");
  }
  const project = await prisma.project.create({
    data: {
      key: data.key,
      name: data.name,
      description: data.description,
      members: { create: { userId: user.id, role: "PROJECT_ADMIN" } },
    },
  });
  if (data.templateProjectId) await copyHeaderTemplate(data.templateProjectId, project.id);
  await writeAudit({
    userId: user.id,
    action: "project.create",
    resource: `project:${project.id}`,
    detail: data.templateProjectId ? `创建项目 ${project.key}，并复制公共请求头` : `创建项目 ${project.key}`,
  });
  return { item: project };
}

export async function getProject(user: AppUser, projectId: string) {
  const access = await requireProjectRole(user, projectId, "MEMBER");
  if (!access.project) throw new ApiError(404, "项目不存在");
  const [counts, runs] = await Promise.all([
    prisma.project.findUnique({
      where: { id: projectId },
      include: {
        _count: { select: { members: true, environments: true, cases: true, requests: true, runs: true } },
      },
    }),
    prisma.testRun.findMany({
      where: { projectId },
      orderBy: { createdAt: "desc" },
      take: 8,
      include: {
        testRequest: { select: { id: true, code: true, title: true } },
        environment: { select: { id: true, name: true } },
        startedBy: { select: { id: true, name: true } },
      },
    }),
  ]);
  if (!counts) throw new ApiError(404, "项目不存在");
  return {
    item: counts,
    role: access.platformAdmin ? "PLATFORM_ADMIN" : access.role,
    recentRuns: runs,
  };
}

export async function updateProject(user: AppUser, projectId: string, input: unknown) {
  await requireProjectRole(user, projectId, "PROJECT_ADMIN");
  const data = projectPatchSchema.parse(input);
  const project = await prisma.project.update({ where: { id: projectId }, data });
  await writeAudit({
    userId: user.id,
    action: "project.update",
    resource: `project:${project.id}`,
    detail: `更新项目 ${project.key}`,
  });
  return { item: project };
}

export async function deleteProject(user: AppUser, projectId: string) {
  if (user.platformRole !== "PLATFORM_ADMIN") throw new ApiError(403, "只有平台管理员可以删除项目");
  const project = await prisma.project.findUnique({ where: { id: projectId } });
  if (!project) throw new ApiError(404, "项目不存在");
  await prisma.project.delete({ where: { id: projectId } });
  await writeAudit({
    userId: user.id,
    action: "project.delete",
    resource: `project:${projectId}`,
    detail: `删除项目 ${project.key}`,
  });
  return { ok: true };
}
