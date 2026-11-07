import { handle } from "@/lib/http";
import { requireUser } from "@/server/access";
import { readGameScreenshot } from "@/server/game-check";

export const GET = handle(async (_request, context) => {
  const user = await requireUser();
  const { taskId, itemId } = await context.params;
  return readGameScreenshot(user, taskId, itemId);
});