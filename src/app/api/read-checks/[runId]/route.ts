import { handle } from "@/lib/http";
import { requireUser } from "@/server/access";
import { getReadCheck } from "@/server/read-check";

export const GET = handle(async (_request, context) => {
  const { runId } = await context.params;
  return getReadCheck(await requireUser(), runId);
});
