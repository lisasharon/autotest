import { clientIp, handle, pageParams, readJson } from "@/lib/http";
import { createUser, listUsers } from "@/server/users";
import { requirePlatformAdmin } from "@/server/access";

export const GET = handle(async (request) => {
  const user = await requirePlatformAdmin();
  return listUsers(user, pageParams(new URL(request.url)));
});

export const POST = handle(async (request) => {
  const user = await requirePlatformAdmin({ write: true });
  return createUser(user, await readJson(request), clientIp(request));
});
