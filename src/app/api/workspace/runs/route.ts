import { handle } from "@/lib/http";
import { requireUser } from "@/server/access";
import { listWorkspaceRuns } from "@/server/workspace";

export const GET = handle(async () => listWorkspaceRuns(await requireUser()));
