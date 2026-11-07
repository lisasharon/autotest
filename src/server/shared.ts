import type { Prisma } from "@/generated/prisma/client";
import { prisma } from "@/lib/prisma";
import { logError } from "@/lib/logger";

export async function writeAudit(entry: {
  userId?: string | null;
  action: string;
  resource: string;
  detail?: string;
  ip?: string | null;
}) {
  try {
    await prisma.auditLog.create({
      data: {
        userId: entry.userId || null,
        action: entry.action,
        resource: entry.resource,
        detail: (entry.detail || "").slice(0, 500),
        ip: entry.ip || null,
      },
    });
  } catch (error) {
    logError("写入审计日志失败", error, { action: entry.action, resource: entry.resource });
  }
}

export async function nextCode(
  tx: Prisma.TransactionClient,
  projectId: string,
  kind: "case" | "request",
) {
  const rows =
    kind === "case"
      ? await tx.testCase.findMany({ where: { projectId }, select: { code: true } })
      : await tx.testRequest.findMany({ where: { projectId }, select: { code: true } });
  let max = 0;
  for (const row of rows) {
    const value = Number(row.code.split("-")[1]);
    if (Number.isFinite(value)) max = Math.max(max, value);
  }
  return `${kind === "case" ? "TC" : "TR"}-${String(max + 1).padStart(4, "0")}`;
}

export function asStringRecord(value: unknown) {
  if (!value || typeof value !== "object" || Array.isArray(value)) return {};
  const output: Record<string, string> = {};
  for (const [key, item] of Object.entries(value)) {
    if (typeof item === "string") output[key] = item;
  }
  return output;
}

const SENSITIVE = /authorization|cookie|token|secret|password|api-key|key/i;

export function redactSpec(value: unknown) {
  if (!value || typeof value !== "object" || Array.isArray(value)) return value;
  const spec = value as Record<string, unknown>;
  if (!spec.headers || typeof spec.headers !== "object" || Array.isArray(spec.headers)) return value;
  const headers: Record<string, string> = {};
  for (const [key, item] of Object.entries(spec.headers)) {
    headers[key] = typeof item === "string" && SENSITIVE.test(key) ? "[已隐藏]" : String(item ?? "");
  }
  return { ...spec, headers };
}
