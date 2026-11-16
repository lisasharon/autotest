import { handle, readJson } from "@/lib/http";
import { requireUser } from "@/server/access";
import { confirmGameCriterion, createManualDraft, deleteTeachingRecord, discardTeachingRecord, editTeachingRecord, generateTeachingDraft, listTeachingState, previewCriterionMatch } from "@/server/game-check";
import { listParserRules, retireParserRule, saveParserRule } from "@/server/game-parser";

export const GET = handle(async (request) => {
  const user = await requireUser();
  const url = new URL(request.url);
  const projectId = url.searchParams.get("projectId") || "";
  const environmentId = url.searchParams.get("environmentId") || "";
  const rules = await listParserRules(user, projectId, environmentId);
  if (!projectId || !environmentId) return rules;
  return { ...rules, teaching: await listTeachingState(user, projectId, environmentId) };
});

export const POST = handle(async (request) => {
  const user = await requireUser({ write: true });
  const body = await readJson(request);
  const action = body && typeof body === "object" && "action" in body ? String((body as { action?: string }).action || "") : "";
  if (action === "preview-match") return previewCriterionMatch(user, body);
  if (action === "confirm") return confirmGameCriterion(user, body);
  if (action === "discard") return discardTeachingRecord(user, body);
  if (action === "delete-record") return deleteTeachingRecord(user, body);
  if (action === "generate-draft") return generateTeachingDraft(user, body);
  if (action === "edit") return editTeachingRecord(user, body);
  if (action === "manual") return createManualDraft(user, body);
  if (action === "retire") {
    const ruleId = body && typeof body === "object" && "ruleId" in body ? String((body as { ruleId?: string }).ruleId || "") : "";
    return retireParserRule(user, ruleId);
  }
  return saveParserRule(user, body);
});
