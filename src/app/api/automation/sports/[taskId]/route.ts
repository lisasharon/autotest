import { handle } from "@/lib/http";
import { requireUser } from "@/server/access";
import { getSportsBet } from "@/server/sports-bet";

export const GET = handle(async (_request, context) => {
  const user = await requireUser();
  const { taskId } = await context.params;
  return getSportsBet(user, taskId);
});
