import { handle } from "@/lib/http";
import { requireUser } from "@/server/access";
import { listWorkspaceEnvironments } from "@/server/workspace";

export const GET = handle(async () => listWorkspaceEnvironments(await requireUser()));
