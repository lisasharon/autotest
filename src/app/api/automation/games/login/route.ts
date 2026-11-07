import { handle, readJson } from "@/lib/http";
import { requireUser } from "@/server/access";
import { beginManualLogin } from "@/runner/game-login";
import { currentGameLogin, startGameOwnerLoop } from "@/server/game-check";

export const GET = handle(async (request) => {
  const user = await requireUser();
  const url = new URL(request.url);
  return currentGameLogin(user, url.searchParams.get("projectId") || "", url.searchParams.get("environmentId") || "");
});

export const POST = handle(async (request) => {
  const user = await requireUser({ write: true });
  const opened = await beginManualLogin(user, await readJson(request));
  startGameOwnerLoop();
  return opened;
});
