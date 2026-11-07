import { ApiError } from "@/lib/errors";
import { handle, readJson } from "@/lib/http";
import { requireUser } from "@/server/access";
import { analyzeActivity, generateCases, saveGeneratedCases, type GeneratedCase } from "@/server/case-generator";
import { readDesignSource } from "@/server/design-source";

type Body = {
  name?: string;
  description?: string;
  prototypeUrl?: string;
  prototypeUrls?: string[];
  uiUrl?: string;
  uiUrls?: string[];
  method?: string;
  path?: string;
  fields?: string[];
  requiresAuth?: boolean;
  ruleKeys?: string[];
  save?: boolean;
  onlyFocus?: boolean;
};

export const POST = handle(async (request, context) => {
  const user = await requireUser({ write: true });
  const { projectId } = await context.params;
  const body = await readJson(request) as Body;
  const sources: Array<{ label: "原型图" | "UI 图"; url: string; ok: boolean; note: string; text: string }> = [];
  const groups = [
    ["原型图", linkList(body.prototypeUrls, body.prototypeUrl)],
    ["UI 图", linkList(body.uiUrls, body.uiUrl)],
  ] as const;
  for (const [label, urls] of groups) {
    for (const value of urls) {
      try {
        const read = await readDesignSource(value);
        sources.push({ label, url: value, ok: read.ok, note: read.note, text: read.ok ? read.text : "" });
      } catch (error) {
        sources.push({ label, url: value, ok: false, note: error instanceof ApiError ? error.message : "无法读取", text: "" });
      }
    }
  }
  const activities = analyzeActivity({ name: body.name, description: body.description, extracts: sources });
  let apiCases: GeneratedCase[] = [];
  if (body.path?.trim()) {
    const generated = generateCases({
      name: body.name,
      module: body.name,
      method: body.method,
      path: body.path,
      fields: body.fields,
      requiresAuth: body.requiresAuth,
      ruleKeys: body.ruleKeys,
    });
    apiCases = generated.cases;
    activities[0]?.cases.push(...apiCases);
  }
  const visible = activities.map((activity) => ({
    ...activity,
    cases: body.onlyFocus ? activity.cases.filter((item) => item.focus) : activity.cases,
  }));
  if (!body.save) return { activities: visible, sources };
  const toSave = visible.flatMap((activity) => activity.cases);
  if (toSave.length === 0) throw new ApiError(400, "没有可保存的用例");
  const saved = await saveGeneratedCases(user, projectId, toSave);
  return { activities: visible, sources, saved: saved.items };
});

function linkList(values: string[] | undefined, single: string | undefined) {
  const raw = [...(Array.isArray(values) ? values : []), single || ""];
  return raw
    .flatMap((item) => item.split(/[\n,]/))
    .map((item) => item.trim())
    .filter(Boolean)
    .slice(0, 8);
}
