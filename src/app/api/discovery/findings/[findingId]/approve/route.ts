import { handle } from "@/lib/http";
import { requireUser } from "@/server/access";
import { approveFinding } from "@/server/discovery";

export const POST = handle(async (_request, context) => {
  const { findingId } = await context.params;
  return approveFinding(await requireUser({ write: true }), findingId);
});
