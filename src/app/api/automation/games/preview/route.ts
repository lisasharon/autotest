import { handle, readJson } from "@/lib/http";
import { requireUser } from "@/server/access";
import { previewGameCatalog } from "@/server/game-check";

export const POST = handle(async (request) => {
  const user = await requireUser({ write: true });
  return previewGameCatalog(user, await readJson(request));
});
