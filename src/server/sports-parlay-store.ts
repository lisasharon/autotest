import { randomBytes } from "node:crypto";
import { Prisma } from "@/generated/prisma/client";
import { getPrisma, type AppUser } from "@/lib/prisma";
import { accessibleProjectWhere } from "@/server/scope";

function createId() {
  return `c${randomBytes(12).toString("hex")}`;
}

type ParlayRow = {
  id: string;
  status: string;
  selection: string;
  ticketNo: string;
  stake: string;
  payout: string;
  legs: number;
  summary: string;
  errorMessage: string | null;
  steps: unknown;
  startedAt: Date | null;
  finishedAt: Date | null;
  createdAt: Date;
  environment?: { name: string } | null;
};

function parlayDelegate() {
  const client = getPrisma() as unknown as { sportsParlayRun?: Record<string, unknown> };
  const delegate = client.sportsParlayRun;
  if (delegate && typeof delegate.findMany === "function") return delegate as {
    findMany: (args: unknown) => Promise<ParlayRow[]>;
    findFirst: (args: unknown) => Promise<ParlayRow | null>;
    updateMany: (args: unknown) => Promise<{ count: number }>;
    count: (args: unknown) => Promise<number>;
    create: (args: unknown) => Promise<ParlayRow>;
    update: (args: unknown) => Promise<ParlayRow>;
  };
  return null;
}

export async function listRecentSportsParlays(user: AppUser, projectId = "") {
  const native = parlayDelegate();
  if (native) {
    return native.findMany({
      where: { project: accessibleProjectWhere(user), ...(projectId ? { projectId } : {}) },
      orderBy: { createdAt: "desc" },
      take: 8,
      select: { id: true, status: true, ticketNo: true, legs: true, createdAt: true, environment: { select: { name: true } } },
    });
  }
  const prisma = getPrisma();
  const admin = user.platformRole === "PLATFORM_ADMIN";
  const rows = await prisma.$queryRaw<Array<{
    id: string;
    status: string;
    ticketNo: string;
    legs: number;
    createdAt: Date;
    environmentName: string;
  }>>`
    SELECT r.id, r.status, r."ticketNo", r.legs, r."createdAt", e.name AS "environmentName"
    FROM "SportsParlayRun" r
    INNER JOIN "Environment" e ON e.id = r."environmentId"
    WHERE (${projectId} = '' OR r."projectId" = ${projectId})
      AND (
        ${admin}
        OR EXISTS (
          SELECT 1 FROM "ProjectMember" m
          WHERE m."projectId" = r."projectId" AND m."userId" = ${user.id}
        )
      )
    ORDER BY r."createdAt" DESC
    LIMIT 8
  `;
  return rows.map((row) => ({
    id: row.id,
    status: row.status,
    ticketNo: row.ticketNo,
    legs: row.legs,
    createdAt: row.createdAt,
    environment: { name: row.environmentName },
  }));
}

export async function findSportsParlay(user: AppUser, id: string) {
  const native = parlayDelegate();
  if (native) {
    return native.findFirst({
      where: { id, project: accessibleProjectWhere(user) },
      include: { environment: { select: { name: true } } },
    });
  }
  const prisma = getPrisma();
  const admin = user.platformRole === "PLATFORM_ADMIN";
  const rows = await prisma.$queryRaw<Array<ParlayRow & { environmentName: string }>>`
    SELECT r.id, r.status, r.selection, r."ticketNo", r.stake, r.payout, r.legs, r.summary, r."errorMessage",
           r.steps, r."startedAt", r."finishedAt", r."createdAt", e.name AS "environmentName"
    FROM "SportsParlayRun" r
    INNER JOIN "Environment" e ON e.id = r."environmentId"
    WHERE r.id = ${id}
      AND (
        ${admin}
        OR EXISTS (
          SELECT 1 FROM "ProjectMember" m
          WHERE m."projectId" = r."projectId" AND m."userId" = ${user.id}
        )
      )
    LIMIT 1
  `;
  const row = rows[0];
  if (!row) return null;
  return { ...row, environment: { name: row.environmentName } };
}

export async function markStaleSportsParlays(environmentId: string, olderThan: Date, message: string) {
  const native = parlayDelegate();
  if (native) {
    await native.updateMany({
      where: { environmentId, status: "RUNNING", startedAt: { lt: olderThan } },
      data: { status: "FAILED", finishedAt: new Date(), errorMessage: message },
    });
    return;
  }
  const prisma = getPrisma();
  await prisma.$executeRaw`
    UPDATE "SportsParlayRun"
    SET status = 'FAILED', "finishedAt" = NOW(), "errorMessage" = ${message}, "updatedAt" = NOW()
    WHERE "environmentId" = ${environmentId}
      AND status = 'RUNNING'
      AND "startedAt" < ${olderThan}
  `;
}

export async function countRunningSportsParlays(environmentId: string) {
  const native = parlayDelegate();
  if (native) {
    return native.count({ where: { environmentId, status: "RUNNING" } });
  }
  const prisma = getPrisma();
  const rows = await prisma.$queryRaw<Array<{ count: bigint }>>`
    SELECT COUNT(*)::bigint AS count
    FROM "SportsParlayRun"
    WHERE "environmentId" = ${environmentId} AND status = 'RUNNING'
  `;
  return Number(rows[0]?.count || 0);
}

export async function createSportsParlayRow(input: {
  projectId: string;
  environmentId: string;
  startedById: string;
  grantId: string;
  executionMode: string;
}) {
  const native = parlayDelegate();
  if (native) {
    return native.create({
      data: {
        projectId: input.projectId,
        environmentId: input.environmentId,
        startedById: input.startedById,
        grantId: input.grantId,
        status: "RUNNING",
        executionMode: input.executionMode,
        startedAt: new Date(),
      },
    });
  }
  const prisma = getPrisma();
  const id = createId();
  const startedAt = new Date();
  await prisma.$executeRaw`
    INSERT INTO "SportsParlayRun" (
      id, "projectId", "environmentId", "startedById", "grantId", status, "executionMode",
      selection, "ticketNo", stake, payout, legs, steps, summary, "errorMessage",
      "startedAt", "finishedAt", "createdAt", "updatedAt"
    ) VALUES (
      ${id}, ${input.projectId}, ${input.environmentId}, ${input.startedById}, ${input.grantId},
      'RUNNING', ${input.executionMode},
      '', '', '', '', 0, NULL, '', NULL,
      ${startedAt}, NULL, ${startedAt}, ${startedAt}
    )
  `;
  return {
    id,
    status: "RUNNING",
    selection: "",
    ticketNo: "",
    stake: "",
    payout: "",
    legs: 0,
    summary: "",
    errorMessage: null,
    steps: null,
    startedAt,
    finishedAt: null,
    createdAt: startedAt,
  } satisfies ParlayRow;
}

export async function updateSportsParlayRow(
  id: string,
  data: {
    status: string;
    selection: string;
    ticketNo: string;
    stake: string;
    payout: string;
    legs: number;
    steps: Prisma.InputJsonValue;
    summary: string;
    errorMessage?: string | null;
    finishedAt: Date;
  },
) {
  const native = parlayDelegate();
  if (native) {
    return native.update({
      where: { id },
      data: {
        status: data.status,
        selection: data.selection,
        ticketNo: data.ticketNo,
        stake: data.stake,
        payout: data.payout,
        legs: data.legs,
        steps: data.steps,
        summary: data.summary,
        errorMessage: data.errorMessage ?? null,
        finishedAt: data.finishedAt,
      },
      include: { environment: { select: { name: true } } },
    });
  }
  const prisma = getPrisma();
  const stepsJson = JSON.stringify(data.steps ?? null);
  await prisma.$executeRaw`
    UPDATE "SportsParlayRun"
    SET status = ${data.status},
        selection = ${data.selection},
        "ticketNo" = ${data.ticketNo},
        stake = ${data.stake},
        payout = ${data.payout},
        legs = ${data.legs},
        steps = ${stepsJson}::jsonb,
        summary = ${data.summary},
        "errorMessage" = ${data.errorMessage ?? null},
        "finishedAt" = ${data.finishedAt},
        "updatedAt" = NOW()
    WHERE id = ${id}
  `;
  const rows = await prisma.$queryRaw<Array<ParlayRow & { environmentName: string }>>`
    SELECT r.id, r.status, r.selection, r."ticketNo", r.stake, r.payout, r.legs, r.summary, r."errorMessage",
           r.steps, r."startedAt", r."finishedAt", r."createdAt", e.name AS "environmentName"
    FROM "SportsParlayRun" r
    INNER JOIN "Environment" e ON e.id = r."environmentId"
    WHERE r.id = ${id}
    LIMIT 1
  `;
  const row = rows[0];
  if (!row) throw new Error("串关记录更新后找不到了");
  return { ...row, environment: { name: row.environmentName } };
}
