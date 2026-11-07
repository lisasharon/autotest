import { handle } from "@/lib/http";
import { requireUser } from "@/server/access";
import { cancelDiscoveryTask } from "@/server/discovery";

export const POST = handle(async (_request, context) => {
  const { taskId } = await context.params;
  return cancelDiscoveryTask(await requireUser({ write: true }), taskId);
});
