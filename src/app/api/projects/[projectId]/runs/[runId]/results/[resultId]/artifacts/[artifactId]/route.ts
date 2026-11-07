import { readFile } from "node:fs/promises";
import path from "node:path";
import { artifactDir } from "@/lib/config";
import { ApiError } from "@/lib/errors";
import { handle } from "@/lib/http";
import { requireUser } from "@/server/access";
import { getArtifactForUser } from "@/server/runs";

export const GET = handle(async (_request, context) => {
  const user = await requireUser();
  const { projectId, runId, resultId, artifactId } = await context.params;
  const artifact = await getArtifactForUser(user, projectId, runId, resultId, artifactId);
  const root = path.resolve(artifactDir());
  const full = path.resolve(root, artifact.storagePath);
  if (full !== root && !full.startsWith(`${root}${path.sep}`)) throw new ApiError(400, "非法文件路径");
  const bytes = await readFile(full);
  return new Response(bytes, {
    headers: {
      "Content-Type": artifact.contentType,
      "Content-Disposition": "attachment; filename=\"response.txt\"",
      "Cache-Control": "private, no-store",
    },
  });
});
