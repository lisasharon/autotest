import { handle, readJson } from "@/lib/http";
import { requireUser } from "@/server/access";
import { saveGeneratedCases, type GeneratedCase } from "@/server/case-generator";
import { z } from "zod";

const itemSchema = z.object({
  title: z.string().min(1).max(200),
  module: z.string().max(120).optional().default(""),
  type: z.enum(["API", "MANUAL"]).optional().default("MANUAL"),
  priority: z.enum(["P0", "P1", "P2", "P3"]).optional().default("P2"),
  precondition: z.string().max(5000).optional().default(""),
  steps: z.string().max(10000).optional().default(""),
  expectedResult: z.string().max(5000).optional().default(""),
  attention: z.string().max(2000).optional().default(""),
  role: z.enum(["运营", "代理", "会员", "系统", "通用"]).optional().default("通用"),
  focus: z.boolean().optional().default(false),
  originKey: z.string().max(160).optional().default(""),
  sourceType: z.enum(["原型图", "UI 图", "活动说明", "人工补充"]).optional().default("活动说明"),
  sourceUrl: z.string().max(2000).optional().default(""),
  evidence: z.string().max(1000).optional().default(""),
  confirmStatus: z.enum(["已确认", "待确认"]).optional().default("待确认"),
  confirmGap: z.string().max(500).optional().default(""),
  apiSpec: z.unknown().nullable().optional(),
});

export const POST = handle(async (request, context) => {
  const user = await requireUser({ write: true });
  const { projectId } = await context.params;
  const body = z.object({ cases: z.array(itemSchema).min(1).max(30) }).parse(await readJson(request));
  const cases = body.cases.map((item) => ({
    ...item,
    ruleKey: "activity",
    ruleName: item.title,
    status: "DRAFT" as const,
    apiSpec: item.type === "API" ? (item.apiSpec as GeneratedCase["apiSpec"]) : null,
  }));
  const saved = await saveGeneratedCases(user, projectId, cases);
  const created = saved.items.filter((item) => !item.reused).length;
  return { items: saved.items, created, reused: saved.items.length - created, failed: 0 };
});
