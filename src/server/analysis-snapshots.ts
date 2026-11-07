import { z } from "zod";
import { prisma, type AppUser } from "@/lib/prisma";
import { requireProjectRole } from "@/server/access";
import { writeAudit } from "@/server/shared";

const role = z.enum(["运营", "代理", "会员", "系统", "通用"]);
const caseSchema = z.object({
  title: z.string().max(200),
  module: z.string().max(120).optional(),
  priority: z.string().max(8).optional(),
  precondition: z.string().max(2000).optional(),
  steps: z.string().max(4000).optional(),
  expectedResult: z.string().max(4000).optional(),
  attention: z.string().max(4000),
  role,
  focus: z.boolean(),
  originKey: z.string().max(160).optional(),
  sourceType: z.string().max(20).optional(),
  sourceUrl: z.string().max(2000).optional(),
  evidence: z.string().max(1000).optional(),
  confirmStatus: z.string().max(20).optional(),
  confirmGap: z.string().max(500).optional(),
});
const payloadSchema = z.object({
  name: z.string().max(120).optional(),
  description: z.string().max(20000).optional(),
  prototypeUrls: z.array(z.string().max(2000)).max(8).optional(),
  uiUrls: z.array(z.string().max(2000)).max(8).optional(),
  sources: z.array(z.object({
    label: z.string().max(40),
    url: z.string().max(2000),
    ok: z.boolean(),
    note: z.string().max(500),
  })).max(20).optional(),
  activities: z.array(z.object({
    title: z.string().max(120),
    summary: z.string().max(2000),
    points: z.array(z.object({ level: z.enum(["重点", "注意", "待确认"]), role, text: z.string().max(1000) })).max(40),
    menus: z.array(z.object({ menu: z.string().max(120), address: z.string().max(500), note: z.string().max(500) })).max(20),
    questions: z.array(z.string().max(500)).max(40).optional(),
    basedOnSource: z.boolean().optional(),
    cases: z.array(caseSchema).max(40),
  })).min(1).max(40),
});

export async function createAnalysisSnapshot(user: AppUser, projectId: string, input: unknown) {
  await requireProjectRole(user, projectId, "MEMBER");
  const data = z.object({
    title: z.string().trim().min(1).max(120),
    clientKey: z.string().trim().max(80).optional(),
    payload: payloadSchema,
  }).parse(input);
  if (data.clientKey) {
    const existing = await prisma.analysisSnapshot.findFirst({ where: { projectId, clientKey: data.clientKey } });
    if (existing) {
      const item = await prisma.analysisSnapshot.update({
        where: { id: existing.id },
        data: { title: data.title, payload: data.payload },
        select: { id: true, title: true, createdAt: true },
      });
      return item;
    }
  }
  const item = await prisma.analysisSnapshot.create({
    data: { projectId, title: data.title, payload: data.payload, clientKey: data.clientKey || null, createdById: user.id },
    select: { id: true, title: true, createdAt: true },
  });
  await writeAudit({ userId: user.id, action: "analysis.save", resource: `project:${projectId}`, detail: data.title });
  return item;
}

export async function listAnalysisSnapshots(user: AppUser, projectId: string) {
  await requireProjectRole(user, projectId, "MEMBER");
  const items = await prisma.analysisSnapshot.findMany({
    where: { projectId },
    orderBy: { createdAt: "desc" },
    take: 20,
    select: { id: true, title: true, createdAt: true, createdBy: { select: { name: true } } },
  });
  return items;
}

export async function getAnalysisSnapshot(user: AppUser, projectId: string, snapshotId: string) {
  await requireProjectRole(user, projectId, "MEMBER");
  const item = await prisma.analysisSnapshot.findFirst({
    where: { id: snapshotId, projectId },
    select: { id: true, title: true, payload: true, createdAt: true, createdBy: { select: { name: true } } },
  });
  if (!item) return null;
  return item;
}
