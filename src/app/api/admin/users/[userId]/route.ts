import { clientIp, handle, readJson } from "@/lib/http";
import { requirePlatformAdmin } from "@/server/access";
import { updateUser } from "@/server/users";

export const PATCH = handle(async (request, context) => {
  const user = await requirePlatformAdmin({ write: true });
  const { userId } = await context.params;
  return updateUser(user, userId, await readJson(request), clientIp(request));
});
