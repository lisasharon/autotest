import { prisma } from "@/lib/prisma";
import { hashPassword, verifyPassword } from "@/lib/passwords";
import { rateLimit } from "@/lib/rate-limit";
import { writeAudit } from "@/server/shared";

let dummyHash: string | null = null;

async function dummyPasswordHash() {
  if (!dummyHash) dummyHash = await hashPassword("dummy-password-not-used");
  return dummyHash;
}

export async function authenticateWithPassword(email: string, password: string, ip?: string | null) {
  const normalized = email.trim().toLowerCase();
  if (!normalized || !password) return null;
  await rateLimit(`login:${normalized}`, 8, 15 * 60);
  if (ip) await rateLimit(`login-ip:${ip}`, 30, 15 * 60);
  const user = await prisma.user.findUnique({ where: { email: normalized } });
  const ok = await verifyPassword(password, user?.passwordHash || (await dummyPasswordHash()));
  if (!user || !user.passwordHash || !ok || user.disabled) {
    await writeAudit({
      userId: user?.id,
      action: "login.failure",
      resource: "auth",
      detail: normalized,
      ip,
    });
    return null;
  }
  await writeAudit({
    userId: user.id,
    action: "login.success",
    resource: "auth",
    detail: normalized,
    ip,
  });
  return {
    id: user.id,
    email: user.email,
    name: user.name,
    platformRole: user.platformRole,
  };
}
