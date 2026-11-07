import { ApiError } from "@/lib/errors";
import { prisma, type AppUser } from "@/lib/prisma";
import { rateLimit } from "@/lib/rate-limit";
import { writeAudit } from "@/server/shared";

export async function requireUser(options?: { write?: boolean }) {
  const { auth } = await import("@/auth");
  const session = await auth();
  if (!session?.user?.id) throw new ApiError(401, "请先登录");
  const user = await prisma.user.findUnique({ where: { id: session.user.id } });
  if (!user || user.disabled) throw new ApiError(401, "请先登录");
  if (options?.write) await rateLimit(`write:${user.id}`, 60, 60);
  return user;
}

export async function requirePlatformAdmin(options?: { write?: boolean }) {
  const user = await requireUser(options);
  if (user.platformRole !== "PLATFORM_ADMIN") throw new ApiError(403, "需要平台管理员权限");
  return user;
}

export async function requireProjectRole(
  user: AppUser,
  projectId: string,
  minRole: "MEMBER" | "PROJECT_ADMIN",
) {
  if (user.disabled) throw new ApiError(401, "请先登录");
  const project = await prisma.project.findUnique({ where: { id: projectId } });
  if (!project) throw new ApiError(404, "项目不存在");
  if (user.platformRole === "PLATFORM_ADMIN") {
    return { project, role: "PROJECT_ADMIN" as const, platformAdmin: true };
  }
  const member = await prisma.projectMember.findUnique({
    where: { projectId_userId: { projectId, userId: user.id } },
  });
  if (!member) {
    await writeAudit({
      userId: user.id,
      action: "permission.denied",
      resource: `project:${projectId}`,
      detail: "用户已不在项目中或从未加入",
    });
    throw new ApiError(403, "无权访问该项目");
  }
  if (minRole === "PROJECT_ADMIN" && member.role !== "PROJECT_ADMIN") {
    await writeAudit({
      userId: user.id,
      action: "permission.denied",
      resource: `project:${projectId}`,
      detail: "需要项目管理员权限",
    });
    throw new ApiError(403, "需要项目管理员权限");
  }
  return { project, role: member.role, platformAdmin: false };
}
