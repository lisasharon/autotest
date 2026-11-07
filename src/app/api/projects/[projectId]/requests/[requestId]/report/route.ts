import { handle } from "@/lib/http";
import { requireUser } from "@/server/access";
import { getRequestReport } from "@/server/workspace";

export const GET = handle(async (_request, { params }) => {
  const { projectId, requestId } = await params;
  return getRequestReport(await requireUser(), projectId, requestId);
});
