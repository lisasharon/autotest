import { handle, readJson } from "@/lib/http";
import { requireUser } from "@/server/access";
import { createSportsBet, sportsBetCatalog } from "@/server/sports-bet";

export const GET = handle(async (request) => {
  const user = await requireUser();
  const url = new URL(request.url);
  return sportsBetCatalog(user, url.searchParams.get("projectId") || "");
});

export const POST = handle(async (request) => {
  const user = await requireUser({ write: true });
  return createSportsBet(user, await readJson(request));
});
