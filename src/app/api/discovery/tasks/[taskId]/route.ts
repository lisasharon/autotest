import { handle } from "@/lib/http";
import { requireUser } from "@/server/access";
import { getDiscoveryTask } from "@/server/discovery";

export const GET = handle(async (_request, context) => {
  const { taskId } = await context.params;
  return getDiscoveryTask(await requireUser(), taskId);
});
