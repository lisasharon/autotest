import { Prisma } from "@/generated/prisma/client";
import { ApiError } from "@/lib/errors";
import { BUILTIN_PARSER } from "@/lib/game-catalog";
import { prisma, type AppUser } from "@/lib/prisma";
import { requireProjectRole } from "@/server/access";

export type ParserSpec = {
  version: number;
  label: string;
  cardSelector: string;
  errorText: string;
  readySelector: string;
};

export function builtinParser(): ParserSpec {
  return { ...BUILTIN_PARSER };
}

export async function activeParser(_projectId: string, _environmentId: string): Promise<ParserSpec> {
  return builtinParser();
}

export async function listParserRules(user: AppUser, projectId: string, environmentId: string) {
  await requireProjectRole(user, projectId, "MEMBER");
  const items = await prisma.gameParserRule.findMany({
    where: { projectId, environmentId },
    orderBy: { version: "desc" },
    take: 20,
    select: { id: true, version: true, status: true, basis: true, vendorScope: true, gameType: true, note: true, createdAt: true },
  });
  return { builtin: builtinParser(), items };
}

export function parserFromDraft(input: unknown): ParserSpec {
  const body = input && typeof input === "object" ? input as { cardSelector?: string; errorText?: string; readySelector?: string } : {};
  return {
    version: 0,
    label: "未保存草稿",
    cardSelector: cleanSelector(body.cardSelector || BUILTIN_PARSER.cardSelector),
    errorText: cleanPhrase(body.errorText || BUILTIN_PARSER.errorText),
    readySelector: cleanSelector(body.readySelector || BUILTIN_PARSER.readySelector),
  };
}

export async function activeObservedCriteria(projectId: string, environmentId: string) {
  const rule = await prisma.gameParserRule.findFirst({
    where: { projectId, environmentId, status: "ACTIVE", basis: "OBSERVED" },
    orderBy: { version: "desc" },
  });
  if (!rule?.criteria || typeof rule.criteria !== "object") return null;
  const criteria = rule.criteria as { requireCanvas?: boolean; requireTitle?: boolean; requireRoute?: boolean; requireContainer?: boolean };
  return {
    version: rule.version,
    label: `已确认判据 v${rule.version}`,
    vendor: rule.vendorScope,
    gameType: rule.gameType,
    requireCanvas: Boolean(criteria.requireCanvas),
    requireTitle: Boolean(criteria.requireTitle),
    requireRoute: Boolean(criteria.requireRoute),
    requireContainer: Boolean(criteria.requireContainer || criteria.requireCanvas),
  };
}

export async function saveObservedRule(user: AppUser, input: {
  projectId: string;
  environmentId: string;
  candidate: { vendor: string; gameType: string; sampleName: string; reliable: boolean; success: Array<{ id: string; status: string }>; notice: string; locator?: string; successText?: string; failureText?: string; humanText?: string; beforePath?: string; afterPath?: string; timeoutMs?: string };
  corrections?: Array<{ key: string; action: string; name: string; gameKey: string }>;
}) {
  if (!input.candidate.reliable) throw new ApiError(400, "无法建立可靠判据，不能保存");
  await requireProjectRole(user, input.projectId, "MEMBER");
  const environment = await prisma.environment.findFirst({ where: { id: input.environmentId, projectId: input.projectId } });
  if (!environment) throw new ApiError(404, "环境不存在");
  const latest = await prisma.gameParserRule.findFirst({
    where: { projectId: input.projectId, environmentId: input.environmentId },
    orderBy: { version: "desc" },
  });
  const version = (latest?.version || 0) + 1;
  const requireCanvas = input.candidate.success.some((item) => item.id === "canvas" && item.status === "已观察");
  const requireContainer = requireCanvas || input.candidate.success.some((item) => item.id === "container" && item.status === "已观察");
  const requireTitle = input.candidate.success.some((item) => item.id === "title" && item.status === "已观察");
  const requireRoute = input.candidate.success.some((item) => item.id === "route" && item.status === "已观察");
  const created = await prisma.$transaction(async (tx) => {
    await tx.gameParserRule.updateMany({
      where: { projectId: input.projectId, environmentId: input.environmentId, status: "ACTIVE" },
      data: { status: "RETIRED" },
    });
    return tx.gameParserRule.create({
      data: {
        projectId: input.projectId,
        environmentId: input.environmentId,
        version,
        status: "ACTIVE",
        basis: "OBSERVED",
        vendorScope: input.candidate.vendor.slice(0, 80),
        gameType: input.candidate.gameType.slice(0, 40),
        cardSelector: "样本观察",
        errorText: "",
        readySelector: "",
        note: input.candidate.notice.slice(0, 200),
        evidence: input.candidate as unknown as Prisma.InputJsonValue,
        criteria: {
          requireCanvas,
          requireContainer,
          requireTitle,
          requireRoute,
          launchOnly: requireRoute,
          sampleName: input.candidate.sampleName,
          successText: String(input.candidate.successText || "").slice(0, 4000),
          failureText: String(input.candidate.failureText || "").slice(0, 2000),
          humanText: String(input.candidate.humanText || "").slice(0, 2000),
          startPath: String(input.candidate.beforePath || "").slice(0, 180),
          targetText: String(input.candidate.afterPath || "").slice(0, 180),
          timeoutMs: String(input.candidate.timeoutMs || "").slice(0, 12),
          locator: String(input.candidate.locator || "").slice(0, 180),
          locatorSource: input.candidate.locator ? "角色和名称或手工" : "",
          replay: "只打开并确认加载，不执行投注、存款、提款或领取。",
          corrections: input.corrections || [],
        } as Prisma.InputJsonValue,
        createdById: user.id,
      },
    });
  });
  return { item: { id: created.id, version: created.version, label: `已确认判据 v${created.version}`, confirmedAt: created.createdAt.toISOString(), confirmedBy: user.name, vendor: created.vendorScope } };
}

export async function saveParserRule(_user: AppUser, _input: unknown) {
  throw new ApiError(400, "未经验证的选择器不能保存。请先观察样本游戏，预览匹配后再确认。");
}

export async function retireParserRule(user: AppUser, ruleId: string) {
  const rule = await prisma.gameParserRule.findUnique({ where: { id: ruleId } });
  if (!rule) throw new ApiError(404, "解析规则不存在");
  await requireProjectRole(user, rule.projectId, "PROJECT_ADMIN");
  await prisma.gameParserRule.update({ where: { id: rule.id }, data: { status: "RETIRED" } });
  return { ok: true };
}

export function parserJson(spec: ParserSpec): Prisma.InputJsonValue {
  return { version: spec.version, label: spec.label };
}

function cleanSelector(value: string) {
  const text = value.trim().slice(0, 200);
  if (!text || text.length < 2 || /javascript:|expression\(|url\s*\(|<|>|[{}]/.test(text)) throw new ApiError(400, "选择器不合法");
  return text;
}

function cleanPhrase(value: string) {
  return value.replace(/\s+/g, " ").trim().slice(0, 80);
}
