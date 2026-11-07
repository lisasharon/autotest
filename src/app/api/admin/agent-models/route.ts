import { handle, readJson } from "@/lib/http";
import { requirePlatformAdmin } from "@/server/access";
import { loadAgentModels, saveCustomModels } from "@/server/agent-models";

export const GET = handle(async () => {
  await requirePlatformAdmin();
  return loadAgentModels();
});

export const PUT = handle(async (request) => {
  await requirePlatformAdmin({ write: true });
  return saveCustomModels(await readJson(request));
});
