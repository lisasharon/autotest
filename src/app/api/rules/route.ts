import { handle } from "@/lib/http";
import { requireUser } from "@/server/access";
import { listCoverageRules } from "@/server/workspace";

export const GET = handle(async () => {
  await requireUser();
  return listCoverageRules();
});
