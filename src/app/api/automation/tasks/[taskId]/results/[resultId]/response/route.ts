import { handle } from "@/lib/http";
import { requireUser } from "@/server/access";
import { readStoredResponse } from "@/server/response-body";

export const GET = handle(async (_request, context) => {
  const user = await requireUser();
  const { taskId, resultId } = await context.params;
  return readStoredResponse(user, taskId, resultId);
});
