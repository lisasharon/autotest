import { handle, readJson } from "@/lib/http";
import { requireUser } from "@/server/access";
import { finishGameTeaching, observeGameSample, recordTeachingState, startGameTeaching } from "@/server/game-check";

export const POST = handle(async (request) => {
  const user = await requireUser({ write: true });
  const body = await readJson(request);
  const action = body && typeof body === "object" && "action" in body ? String((body as { action?: string }).action || "") : "";
  if (action === "start-teaching") return startGameTeaching(user, body);
  if (action === "finish-teaching") return finishGameTeaching(user, body);
  if (action === "record-teaching-state") return recordTeachingState(user, body);
  return observeGameSample(user, body);
});
