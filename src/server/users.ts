import { ApiError } from "@/lib/errors";
import { prisma, type AppUser } from "@/lib/prisma";
import { hashPassword } from "@/lib/passwords";
import { userInputSchema, userPatchSchema } from "@/lib/validators";
import { writeAudit } from "@/server/shared";

const userSelect = {
  id: true,
  email: true,
  name: true,
  platformRole: true,
  disabled: true,
  isSeed: true,
  createdAt: true,
  updatedAt: true,
} as const;

export async function listUsers(actor: AppUser, query: { q: string; page: number; pageSize: number; skip: number }) {
  if (actor.platformRole !== "PLATFORM_ADMIN") throw new ApiError(403, "需要平台管理员权限");
  const where = query.q
    ? {
        OR: [
          { email: { contains: query.q, mode: "insensitive" as const } },
          { name: { contains: query.q, mode: "insensitive" as const } },
        ],
      }
    : {};
  const [items, total] = await Promise.all([
    prisma.user.findMany({
      where,
      select: userSelect,
      orderBy: { createdAt: "desc" },
      skip: query.skip,
      take: query.pageSize,
    }),
    prisma.user.count({ where }),
  ]);
  return { items, total, page: query.page, pageSize: query.pageSize };
}

export async function createUser(actor: AppUser, input: unknown, ip?: string | null) {
  if (actor.platformRole !== "PLATFORM_ADMIN") throw new ApiError(403, "需要平台管理员权限");
  const data = userInputSchema.parse(input);
  const existing = await prisma.user.findUnique({ where: { email: data.email } });
  if (existing) throw new ApiError(409, "该邮箱已存在");
  const user = await prisma.user.create({
    data: {
      email: data.email,
      name: data.name,
      passwordHash: await hashPassword(data.password),
      platformRole: data.platformRole,
    },
    select: userSelect,
  });
  await writeAudit({
    userId: actor.id,
    action: "user.create",
    resource: `user:${user.id}`,
    detail: `创建账号 ${user.email}`,
    ip,
  });
  return { item: user };
}

export async function updateUser(actor: AppUser, userId: string, input: unknown, ip?: string | null) {
  if (actor.platformRole !== "PLATFORM_ADMIN") throw new ApiError(403, "需要平台管理员权限");
  const data = userPatchSchema.parse(input);
  const existing = await prisma.user.findUnique({ where: { id: userId } });
  if (!existing) throw new ApiError(404, "用户不存在");
  if (existing.id === actor.id && data.disabled) throw new ApiError(400, "不能停用自己的账号");
  if (existing.id === actor.id && data.platformRole === "USER") throw new ApiError(400, "不能取消自己的平台管理员身份");
  if (data.platformRole === "USER" && existing.platformRole === "PLATFORM_ADMIN") {
    const admins = await prisma.user.count({ where: { platformRole: "PLATFORM_ADMIN", disabled: false } });
    if (admins <= 1) throw new ApiError(400, "至少保留一名可用的平台管理员");
  }
  const user = await prisma.user.update({
    where: { id: userId },
    data: {
      name: data.name,
      platformRole: data.platformRole,
      disabled: data.disabled,
      passwordHash: data.password ? await hashPassword(data.password) : undefined,
    },
    select: userSelect,
  });
  await writeAudit({
    userId: actor.id,
    action: "user.update",
    resource: `user:${user.id}`,
    detail: data.password ? `更新账号 ${user.email} 并重置密码` : `更新账号 ${user.email}`,
    ip,
  });
  return { item: user };
}
