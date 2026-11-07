import { handle } from "@/lib/http";
import { requireUser } from "@/server/access";
import { loadAgentModels } from "@/server/agent-models";

export const GET = handle(async () => {
  await requireUser();
  return loadAgentModels();
});
