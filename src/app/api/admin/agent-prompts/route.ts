import { ApiError } from "@/lib/errors";
import { handle, readJson } from "@/lib/http";
import { requirePlatformAdmin } from "@/server/access";
import { dismissPromptSuggestion, listPromptAdmin, publishPromptVersion, rollbackPromptVersion, suggestPromptFromFeedback } from "@/server/agent-learning";

export const GET = handle(async () => {
  const user = await requirePlatformAdmin();
  return listPromptAdmin(user);
});

export const POST = handle(async (request) => {
  const user = await requirePlatformAdmin({ write: true });
  const body = await readJson(request);
  const action = body && typeof body === "object" ? String((body as { action?: string }).action || "") : "";
  if (action === "publish") return publishPromptVersion(user, body);
  if (action === "rollback") return rollbackPromptVersion(user, body);
  if (action === "suggest") return suggestPromptFromFeedback(user);
  if (action === "dismiss") return dismissPromptSuggestion(user, body);
  throw new ApiError(400, "不支持的操作");
});
