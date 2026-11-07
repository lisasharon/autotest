import { handle } from "@/lib/http";
import { requireUser } from "@/server/access";
import { cancelReadCheck } from "@/server/read-check";

export const POST = handle(async (_request, context) => {
  const { runId } = await context.params;
  return cancelReadCheck(await requireUser({ write: true }), runId);
});
