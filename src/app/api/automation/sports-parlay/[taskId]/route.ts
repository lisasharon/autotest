import { handle } from "@/lib/http";
import { requireUser } from "@/server/access";
import { getSportsParlay } from "@/server/sports-parlay";

export const GET = handle(async (_request, context) => {
  const user = await requireUser();
  const { taskId } = await context.params;
  return getSportsParlay(user, taskId);
});
