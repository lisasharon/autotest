import type { PageSnapshot, SampleCandidate } from "@/lib/game-criteria";

export type TeachingPhase = "none" | "observing" | "finished" | "draft" | "confirmed" | "inapplicable";

export type TeachingSignal = { id: string; label: string; status: string; evidence: string };

export type TeachingRecordView = {
  id: string;
  author: string;
  startedAt: string;
  finishedAt: string;
  outcome: string;
  reason: string;
  clickCount: number;
  pageChangeCount: number;
  requestCount: number;
  hasContainer: boolean;
  hasLoadSignal: boolean;
  hasSuccess: boolean;
  hasFailure: boolean;
  discardedAt: string | null;
  reliable: boolean;
  sampleName: string;
  vendor: string;
  locator: string;
  matchCount: number;
  clickEvidence: string;
  note: string;
  successText: string;
  failureText: string;
  humanText: string;
  gameType: string;
  startPath: string;
  targetText: string;
  timeoutMs: string;
  locatorSource: string;
  locatorEvidence: string;
  success: TeachingSignal[];
  failure: TeachingSignal[];
  unverified: TeachingSignal[];
  launchDraft: boolean;
  matchNotice: string;
  missing: string[];
  matchedCards: Array<{ name: string; gameKey: string }>;
  beforePath: string;
  afterPath: string;
  requests: Array<{ method: string; path: string; status: number }>;
};

const PHASE_LABEL: Record<TeachingPhase, string> = {
  none: "未示教",
  observing: "示教中",
  finished: "示教已结束",
  draft: "草稿待确认",
  confirmed: "规则已确认",
  inapplicable: "规则不适用",
};

export function phaseLabel(phase: TeachingPhase) {
  return PHASE_LABEL[phase];
}

export type RuleDraftPatch = {
  vendor: string;
  gameType: string;
  locator: string;
  note: string;
  successText: string;
  failureText: string;
  humanText: string;
  startPath: string;
  targetText: string;
  timeoutMs: string;
};

export function observedRuleReady(rule: { requireCanvas?: boolean; requireTitle?: boolean; requireRoute?: boolean; requireContainer?: boolean } | null | undefined) {
  if (!rule?.requireCanvas && !rule?.requireContainer) return false;
  return Boolean(rule.requireTitle || rule.requireRoute);
}

export function describeTeachingPhase(input: {
  observing: boolean;
  records: Array<{ reason: string; discardedAt: string | null; reliable: boolean }>;
  rule: { requireCanvas: boolean; requireTitle: boolean; requireRoute?: boolean; requireContainer?: boolean } | null;
}) {
  if (observedRuleReady(input.rule)) {
    return { phase: "confirmed" as const, label: PHASE_LABEL.confirmed, reason: "" };
  }
  if (input.rule) {
    return { phase: "inapplicable" as const, label: PHASE_LABEL.inapplicable, reason: "已保存的规则缺少游戏路由、容器或标题证据，不能用于批量检查。" };
  }
  if (input.observing) return { phase: "observing" as const, label: PHASE_LABEL.observing, reason: "示教还没结束。" };
  const open = input.records.filter((item) => !item.discardedAt);
  const draft = open.find((item) => item.reliable);
  if (draft) return { phase: "draft" as const, label: PHASE_LABEL.draft, reason: draft.reason };
  const latest = open[0];
  if (latest) return { phase: "finished" as const, label: PHASE_LABEL.finished, reason: latest.reason || "这次示教没有生成规则草稿。" };
  return { phase: "none" as const, label: PHASE_LABEL.none, reason: "还没有示教记录。" };
}

export function teachingUiPhase(input: {
  local: "idle" | "observing" | "finished";
  serverPhase: TeachingPhase;
  grant: string;
  connection: string;
}): TeachingPhase {
  const live = input.grant === "AUTHORIZED" && input.connection === "owned";
  if (live && (input.local === "observing" || input.serverPhase === "observing")) return "observing";
  if (input.serverPhase === "observing") return "none";
  return input.serverPhase;
}

export function ruleGapMessage(input: { phase: TeachingPhase; reason?: string }) {
  if (input.phase === "confirmed") return "";
  if (input.phase === "draft") return "规则草稿待确认，还不能批量检查。请在规则确认面板点击「确认并保存规则」。";
  if (input.phase === "observing") return "示教还没结束，不能批量检查。";
  if (input.phase === "finished") return `未生成规则草稿，不能批量检查。${input.reason || "可查看示教记录、重新示教或手动编辑规则。"}`;
  if (input.phase === "inapplicable") return input.reason || "已保存的规则不能用于批量检查。";
  return "尚未示教，没有可确认的规则草稿，不能批量检查。可开始示教，或在规则确认面板手动编辑规则。";
}

export function collectStartBlockers(input: {
  environmentId: string;
  runnable: boolean;
  runnableReason?: string;
  grantStatus?: string;
  hasPreview: boolean;
  needsHuman?: boolean;
  catalogNotice?: string;
  discovered?: number;
  candidates?: number;
  demo: boolean;
  phase: TeachingPhase;
  draftReason?: string;
  pending: boolean;
  connection?: string;
  catalogReady?: boolean;
  catalogLabel?: string;
  snapshotCurrent?: boolean;
}) {
  const blockers: Array<{ text: string; target?: "rule" }> = [];
  if (!input.environmentId) blockers.push({ text: "请先选择环境" });
  else if (!input.runnable) blockers.push({ text: input.runnableReason || "当前环境不能执行" });
  if (!input.grantStatus) blockers.push({ text: "请先人工登录并授权" });
  else if (input.grantStatus === "EXPIRED") blockers.push({ text: "登录授权已失效。浏览器若仍打开，点「重新连接」沿用当前窗口并重新计算授权时间，不必重新登录。" });
  else if (input.grantStatus === "REVOKED") blockers.push({ text: "授权已撤销，请重新登录" });
  else if (input.grantStatus !== "AUTHORIZED") blockers.push({ text: "登录还没授权完成" });
  else if (input.connection && input.connection !== "owned") blockers.push({ text: input.connection === "not-owner" ? "窗口仍开着，但当前执行进程连不上。请点重新连接，不要重新登录。" : "连接状态未知，正在重连。先不要开始检查。" });
  if (!input.hasPreview) blockers.push({ text: "请先预览目录" });
  else if (input.snapshotCurrent === false) blockers.push({ text: "请确认当前授权会话的最新预览后再开始检查" });
  else if (input.catalogReady === false) blockers.push({ text: input.catalogLabel || "目录不完整，不能开始全量检查。请先补齐目录。" });
  else if (input.needsHuman) blockers.push({ text: input.catalogNotice || "目录页需要人工处理" });
  else if ((input.discovered || 0) === 0) blockers.push({ text: "目录没有发现游戏入口" });
  else if ((input.candidates || 0) < 1) blockers.push({ text: "没有待验证候选。维护中和关闭的游戏不会打开" });
  if (input.pending) blockers.push({ text: "正在处理上一步" });
  return blockers;
}

export function teachingCollection(input: {
  before: PageSnapshot;
  after: PageSnapshot;
  clicks: Array<{ name: string; gameKey: string; vendor: string; href: string }>;
  requests: Array<{ method?: string; path?: string; status?: number }>;
  errors: string[];
  candidate: SampleCandidate | null;
}) {
  const beforeFrame = hasSizableFrame(input.before);
  const afterFrame = hasSizableFrame(input.after);
  let pageChangeCount = 0;
  if (input.before.path !== input.after.path) pageChangeCount += 1;
  if (input.before.title !== input.after.title) pageChangeCount += 1;
  if (afterFrame && !beforeFrame) pageChangeCount += 1;
  const requests = input.requests.slice(0, 20).map((item) => ({
    method: String(item.method || "GET").slice(0, 12),
    path: safePath(String(item.path || "")),
    status: Number(item.status || 0),
  })).filter((item) => item.path);
  const clicks = input.clicks.slice(-5).flatMap((item) => {
    if (/存款|提款|提现|充值|下注|投注|领取/.test(item.name)) return [];
    return [{
      name: item.name.slice(0, 80),
      gameKey: item.gameKey.slice(0, 80),
      vendor: item.vendor.slice(0, 80),
      path: safePath(item.href),
      progress: "progress" in item ? String((item as { progress?: string }).progress || "").slice(0, 40) : "",
    }];
  });
  return {
    clickCount: input.clicks.length,
    pageChangeCount,
    requestCount: requests.length,
    hasContainer: afterFrame || input.clicks.some((item) => item.gameKey),
    hasLoadSignal: pageChangeCount > 0 || afterFrame,
    hasSuccess: Boolean(input.candidate?.success.some((item) => item.id === "title" && item.status === "已观察") && input.candidate.success.some((item) => (item.id === "canvas" || item.id === "container") && item.status === "已观察")),
    hasFailure: Boolean(input.candidate?.failure.some((item) => item.status === "已观察")),
    summary: {
      clicks,
      before: { path: input.before.path, title: input.before.title.slice(0, 120) },
      after: { path: input.after.path, title: input.after.title.slice(0, 120) },
      requests,
      errors: input.errors.slice(0, 5).map((item) => item.slice(0, 160)),
    },
  };
}

function hasSizableFrame(snapshot: PageSnapshot) {
  return snapshot.nodes.some((node) => (node.tag === "canvas" || node.tag === "iframe") && node.width >= 160 && node.height >= 120);
}

function safePath(value: string) {
  const text = value.trim();
  if (!text) return "";
  try {
    if (text.startsWith("/")) return text.split("?")[0].slice(0, 180);
    return new URL(text).pathname.slice(0, 180);
  } catch {
    return text.split("?")[0].slice(0, 180);
  }
}
