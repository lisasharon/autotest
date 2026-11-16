import { handle, readJson } from "@/lib/http";
import { requireUser } from "@/server/access";
import { createSportsParlay, sportsParlayCatalog } from "@/server/sports-parlay";

export const GET = handle(async (request) => {
  const user = await requireUser();
  const url = new URL(request.url);
  return sportsParlayCatalog(user, url.searchParams.get("projectId") || "");
});

export const POST = handle(async (request) => {
  const user = await requireUser({ write: true });
  return createSportsParlay(user, await readJson(request));
});
