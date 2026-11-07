import type { Prisma } from "@/generated/prisma/client";
import type { AppUser } from "@/lib/prisma";

export function accessibleProjectWhere(user: AppUser): Prisma.ProjectWhereInput {
  if (user.platformRole === "PLATFORM_ADMIN") return {};
  return { members: { some: { userId: user.id } } };
}
