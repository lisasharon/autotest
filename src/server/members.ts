import { ApiError } from "@/lib/errors";
import { prisma, type AppUser } from "@/lib/prisma";
import { memberInputSchema } from "@/lib/validators";
import { requireProjectRole } from "@/server/access";
import { writeAudit } from "@/server/shared";

const memberInclude = {
  user: { select: { id: true, email: true, name: true, disabled: true, platformRole: true } },
} as const;

export async function listMembers(user: AppUser, projectId: string) {
  await requireProjectRole(user, projectId, "MEMBER");
  const items = await prisma.projectMember.findMany({
    where: { projectId },
    include: memberInclude,
    orderBy: { createdAt: "asc" },
  });
  return { items };
}

export async function addMember(user: AppUser, projectId: string, input: unknown) {
  await requireProjectRole(user, projectId, "PROJECT_ADMIN");
  const data = memberInputSchema.parse(input);
  const target = await prisma.user.findUnique({ where: { email: data.email } });
  if (!target || target.disabled) throw new ApiError(404, "用户不存在或已停用，请联系平台管理员创建账号");
  const existing = await prisma.projectMember.findUnique({
    where: { projectId_userId: { projectId, userId: target.id } },
  });
  if (existing) throw new ApiError(409, "该用户已在项目中");
  const item = await prisma.projectMember.create({
    data: { projectId, userId: target.id, role: data.role },
    include: memberInclude,
  });
  await writeAudit({
    userId: user.id,
    action: "member.add",
    resource: `project:${projectId}`,
    detail: `添加成员 ${target.email}，角色 ${data.role}`,
  });
  return { item };
}

export async function updateMember(user: AppUser, projectId: string, memberUserId: string, input: unknown) {
  await requireProjectRole(user, projectId, "PROJECT_ADMIN");
  const data = memberInputSchema.pick({ role: true }).parse(input);
  const member = await prisma.projectMember.findUnique({
    where: { projectId_userId: { projectId, userId: memberUserId } },
  });
  if (!member) throw new ApiError(404, "成员不存在");
  if (member.role === "PROJECT_ADMIN" && data.role === "MEMBER") {
    await assertAnotherAdmin(projectId, memberUserId);
  }
  const item = await prisma.projectMember.update({
    where: { id: member.id },
    data: { role: data.role },
    include: memberInclude,
  });
  await writeAudit({
    userId: user.id,
    action: "member.update",
    resource: `project:${projectId}`,
    detail: `调整成员角色为 ${data.role}`,
  });
  return { item };
}

export async function removeMember(user: AppUser, projectId: string, memberUserId: string) {
  await requireProjectRole(user, projectId, "PROJECT_ADMIN");
  const member = await prisma.projectMember.findUnique({
    where: { projectId_userId: { projectId, userId: memberUserId } },
    include: { user: { select: { email: true } } },
  });
  if (!member) throw new ApiError(404, "成员不存在");
  if (member.role === "PROJECT_ADMIN") await assertAnotherAdmin(projectId, memberUserId);
  await prisma.projectMember.delete({ where: { id: member.id } });
  await writeAudit({
    userId: user.id,
    action: "member.remove",
    resource: `project:${projectId}`,
    detail: `移除成员 ${member.user.email}`,
  });
  return { ok: true };
}

async function assertAnotherAdmin(projectId: string, exceptUserId: string) {
  const admins = await prisma.projectMember.count({
    where: { projectId, role: "PROJECT_ADMIN", userId: { not: exceptUserId } },
  });
  if (admins < 1) throw new ApiError(400, "项目至少需要保留一名项目管理员");
}
