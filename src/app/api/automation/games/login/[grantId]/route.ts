import { ApiError } from "@/lib/errors";
import { handle, readJson } from "@/lib/http";
import { requireUser } from "@/server/access";
import { authorizeManualLogin, closeOwnedBrowser, reconnectOwnedLogin, revokeManualLogin } from "@/runner/game-login";

export const POST = handle(async (request, context) => {
  const user = await requireUser({ write: true });
  const { grantId } = await context.params;
  const body = await readJson(request);
  const action = body && typeof body === "object" && "action" in body ? String((body as { action?: string }).action || "") : "";
  if (action === "authorize") return authorizeManualLogin(user, grantId);
  if (action === "reconnect") return reconnectOwnedLogin(user, grantId);
  if (action === "revoke") return revokeManualLogin(user, grantId);
  if (action === "close-browser") return closeOwnedBrowser(user, grantId);
  throw new ApiError(400, "不支持的授权动作");
});
