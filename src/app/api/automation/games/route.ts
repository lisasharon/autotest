import { handle, readJson } from "@/lib/http";
import { logError } from "@/lib/logger";
import { enqueueGameCheck } from "@/lib/queue";
import { requireUser } from "@/server/access";
import { createGameCheck, gameCheckCatalog, listGameChecks, processGameCheck, startGameOwnerLoop } from "@/server/game-check";

export const GET = handle(async (request) => {
  const user = await requireUser();
  const url = new URL(request.url);
  if (url.searchParams.get("catalog") === "1") return gameCheckCatalog(user, url.searchParams.get("projectId") || "");
  return listGameChecks(user);
});

export const POST = handle(async (request) => {
  const user = await requireUser({ write: true });
  const created = await createGameCheck(user, await readJson(request));
  startGameOwnerLoop();
  void processGameCheck(created.item.id);
  void enqueueGameCheck(created.item.id).catch((error) => {
    logError("游戏检查入队失败，已由持有浏览器的进程执行", error, { gameCheckTaskId: created.item.id });
  });
  return created;
});
