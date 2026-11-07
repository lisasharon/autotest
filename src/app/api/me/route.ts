import { handle } from "@/lib/http";
import { requireUser } from "@/server/access";

export const GET = handle(async () => {
  const user = await requireUser();
  return {
    item: {
      id: user.id,
      email: user.email,
      name: user.name,
      platformRole: user.platformRole,
      isSeed: user.isSeed,
    },
  };
});
