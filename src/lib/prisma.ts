import { PrismaPg } from "@prisma/adapter-pg";
import { PrismaClient, type User } from "@/generated/prisma/client";
import { PRISMA_CLIENT_BRIDGE_REV } from "@/lib/prisma-client-bridge";

// Keep bridge rev in the revision string so editing the bridge forces client recreate.
void PRISMA_CLIENT_BRIDGE_REV;

const PRISMA_REVISION = `20261116231000-${PRISMA_CLIENT_BRIDGE_REV}`;
const globalForPrisma = globalThis as unknown as { prisma?: PrismaClient; prismaRevision?: string };

function databaseUrl() {
  if (process.env.PROCESS_ROLE === "worker" && process.env.WORKER_DATABASE_URL) {
    return process.env.WORKER_DATABASE_URL;
  }
  const url = process.env.DATABASE_URL;
  if (!url) throw new Error("缺少 DATABASE_URL");
  return url;
}

function createPrisma() {
  const adapter = new PrismaPg({
    connectionString: databaseUrl(),
    max: 10,
    connectionTimeoutMillis: 5000,
  });
  return new PrismaClient({ adapter });
}

export function getPrisma(): PrismaClient {
  const current = globalForPrisma.prisma;
  if (!current || globalForPrisma.prismaRevision !== PRISMA_REVISION) {
    void current?.$disconnect().catch(() => undefined);
    globalForPrisma.prisma = createPrisma();
    globalForPrisma.prismaRevision = PRISMA_REVISION;
  }
  return globalForPrisma.prisma!;
}

export const prisma = new Proxy({} as PrismaClient, {
  get(_target, property) {
    const instance = getPrisma();
    const value = instance[property as keyof PrismaClient];
    return typeof value === "function" ? (value as (...args: unknown[]) => unknown).bind(instance) : value;
  },
});

export type AppUser = User;
