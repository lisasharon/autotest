import { handle } from "@/lib/http";
import { requireUser } from "@/server/access";
import { cancelGameCheck } from "@/server/game-check";

export const POST = handle(async (_request, context) => {
  const user = await requireUser({ write: true });
  const { taskId } = await context.params;
  return cancelGameCheck(user, taskId);
});
