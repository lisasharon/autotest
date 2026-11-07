import { readFile } from "node:fs/promises";
import path from "node:path";
import { artifactDir } from "@/lib/config";
import { ApiError } from "@/lib/errors";
import { prisma, type AppUser } from "@/lib/prisma";
import { redactResponseText, responseLimitNote, responseSummary, RESPONSE_STORE_CHARS, type ResponseMeta } from "@/lib/response-view";
import { requireProjectRole } from "@/server/access";
import { accessibleProjectWhere } from "@/server/scope";

export async function readStoredResponse(user: AppUser, taskId: string, resultId: string) {
  const run = await prisma.testRun.findFirst({
    where: { id: taskId, project: accessibleProjectWhere(user) },
    select: { id: true, projectId: true },
  });
  if (!run) throw new ApiError(404, "任务不存在");
  await requireProjectRole(user, run.projectId, "MEMBER");
  const result = await prisma.caseResult.findFirst({
    where: { id: resultId, testRunId: run.id },
    include: { artifacts: { orderBy: { createdAt: "desc" }, take: 1 } },
  });
  if (!result) throw new ApiError(404, "结果不存在");
  const meta = isMeta(result.responseMeta) ? result.responseMeta : null;
  const artifact = result.artifacts[0];
  if (!artifact) {
    const text = redactResponseText(result.outputSummary || "").slice(0, 2000);
    return {
      text,
      summary: text,
      meta,
      note: "这次没有保存响应正文，下面只是摘要，不能当作完整响应。",
      source: "summary" as const,
    };
  }
  const root = path.resolve(artifactDir());
  const full = path.resolve(root, artifact.storagePath);
  if (full !== root && !full.startsWith(`${root}${path.sep}`)) throw new ApiError(400, "非法文件路径");
  const raw = await readFile(full, "utf8");
  const text = redactResponseText(raw).slice(0, RESPONSE_STORE_CHARS);
  return {
    text,
    summary: responseSummary(text, meta || undefined),
    meta,
    note: responseLimitNote(meta),
    source: "stored" as const,
  };
}

function isMeta(value: unknown): value is ResponseMeta {
  return Boolean(value && typeof value === "object" && "storedChars" in value && "complete" in value);
}
