import { handle, readJson } from "@/lib/http";
import { requireUser } from "@/server/access";
import { queryGameDiscovery } from "@/server/game-check";

export const POST = handle(async (request) => {
  const user = await requireUser();
  return queryGameDiscovery(user, await readJson(request));
});
