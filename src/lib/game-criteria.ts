export type SnapshotNode = {
  tag: string;
  text: string;
  width: number;
  height: number;
  marker: string;
};

export type PageSnapshot = {
  path: string;
  title: string;
  textSample: string;
  nodes: SnapshotNode[];
};

export type CriterionSignal = {
  id: string;
  label: string;
  status: "已观察" | "待确认";
  evidence: string;
};

export type SampleCandidate = {
  reliable: boolean;
  notice: string;
  vendor: string;
  gameType: string;
  sampleName: string;
  sampleKey: string;
  observedAt: string;
  beforePath: string;
  afterPath: string;
  locator: string;
  matchCount: number;
  clickEvidence: string;
  successText?: string;
  failureText?: string;
  humanText?: string;
  timeoutMs?: string;
  success: CriterionSignal[];
  failure: CriterionSignal[];
  unverified: CriterionSignal[];
};

const FAILURE_TEXT = "游戏打开失败";

export function buildSampleCandidate(input: {
  vendor: string;
  sampleName: string;
  sampleKey: string;
  before: PageSnapshot;
  after: PageSnapshot;
  observedAt: string;
  locator?: string;
  matchCount?: number;
  clickEvidence?: string;
}): SampleCandidate {
  const canvasAfter = sizableFrames(input.after.nodes);
  const canvasBefore = sizableFrames(input.before.nodes);
  const canvasAppeared = canvasAfter.length > 0 && canvasAfter.length >= canvasBefore.length && canvasAfter.some((node) => !canvasBefore.some((previous) => previous.tag === node.tag && previous.width === node.width && previous.height === node.height));
  const titleShown = showsGameName(input.after, input.sampleName) && input.after.path !== input.before.path;
  const failed = input.after.textSample.includes(FAILURE_TEXT) || input.after.nodes.some((node) => node.text.includes(FAILURE_TEXT));
  const readyMarker = input.after.nodes.some((node) => node.marker === "ok" || node.marker === "data-game-ready");
  const success: CriterionSignal[] = [];
  const failure: CriterionSignal[] = [];
  const unverified: CriterionSignal[] = [];
  if (canvasAppeared) {
    const frame = canvasAfter[0];
    success.push({
      id: "canvas",
      label: "出现不小于 160×120 的游戏画面",
      status: "已观察",
      evidence: `${input.observedAt} 在 ${input.after.path} 看到 ${frame.tag} ${frame.width}×${frame.height}`,
    });
  }
  if (titleShown) {
    success.push({
      id: "title",
      label: "打开后的页面标题或可见标题与该游戏名称一致",
      status: "已观察",
      evidence: `${input.observedAt} 页面「${input.after.title || input.after.textSample.slice(0, 40)}」包含「${input.sampleName}」`,
    });
  }
  if (failed) {
    failure.push({
      id: "error-text",
      label: "页面出现「游戏打开失败」",
      status: "已观察",
      evidence: `${input.observedAt} 在 ${input.after.path} 看到失败文案`,
    });
  } else {
    failure.push({
      id: "error-text",
      label: "失败文案",
      status: "待确认",
      evidence: "这次样本没有出现明确的失败文案，不能据此保存失败判据",
    });
  }
  if (readyMarker) {
    unverified.push({
      id: "ready-marker",
      label: "[data-game-ready='ok']",
      status: "待确认",
      evidence: "页面上出现了未经验证的默认成功标记，不能单独作为通过条件",
    });
  }
  const reliable = !failed && success.some((item) => item.id === "canvas") && success.some((item) => item.id === "title");
  return {
    reliable,
    notice: reliable ? "已根据进入后的游戏画面和标题提出成功判据。点击入口只记为已尝试。确认保存前不会用于批量检查。" : failed ? "这次进入有明确失败证据，不能保存为成功判据。" : "待人工确认：证据不足，不能判定进入成功。点击、跳转或 HTTP 200 都不能单独通过。",
    vendor: input.vendor,
    gameType: "已开启",
    sampleName: input.sampleName,
    sampleKey: input.sampleKey,
    observedAt: input.observedAt,
    beforePath: input.before.path,
    afterPath: input.after.path,
    locator: (input.locator || suggestEntryLocator({ name: input.sampleName, gameKey: input.sampleKey }).locator).slice(0, 180),
    matchCount: Math.max(0, Number(input.matchCount || 0)),
    clickEvidence: input.clickEvidence || "点击入口只记为已尝试，不能单独作为进入成功。",
    success,
    failure,
    unverified,
  };
}

export function matchCandidate(input: {
  candidate: SampleCandidate;
  current: PageSnapshot;
  games: Array<{ name: string; gameKey: string; vendor: string; catalogStatus: string }>;
}) {
  const hasCanvas = sizableFrames(input.current.nodes).length > 0;
  const hasTitle = showsGameName(input.current, input.candidate.sampleName);
  const hasFailure = input.current.textSample.includes(FAILURE_TEXT);
  const missing: string[] = [];
  if (input.candidate.success.some((item) => item.id === "canvas" && item.status === "已观察") && !hasCanvas) missing.push("当前页面没有游戏画面");
  if (input.candidate.success.some((item) => item.id === "title" && item.status === "已观察") && !hasTitle) missing.push("当前页面没有该游戏名称");
  const matchedCards = input.games.filter((game) => game.catalogStatus === "OPEN" && (!input.candidate.vendor || game.vendor === input.candidate.vendor));
  const signalsFound = input.candidate.reliable && missing.length === 0;
  return {
    signalsFound,
    hasFailure,
    missing,
    matchedCards,
    notice: signalsFound
      ? `当前页面能看到已观察的成功信号。同厂商已开启游戏 ${matchedCards.length} 个，确认后才会批量检查。`
      : "预览没有在当前页面看到全部已观察信号，判据不会保存。",
  };
}

function sizableFrames(nodes: SnapshotNode[]) {
  return nodes.filter((node) => (node.tag === "canvas" || node.tag === "iframe") && node.width >= 160 && node.height >= 120);
}

function showsGameName(snapshot: PageSnapshot, name: string) {
  if (!name) return false;
  return snapshot.title.includes(name) || snapshot.textSample.includes(name) || snapshot.nodes.some((node) => node.text.includes(name));
}

const SECRET_STEP = /bet|wager|stake|deposit|withdraw|payout|balance|wallet|token|cookie|password|otp|account/i;

export type LaunchAssessment = {
  kind: "draft" | "failed" | "insufficient";
  notice: string;
  missing: string[];
  rule: string;
  routeSeen: boolean;
  candidate: SampleCandidate | null;
};

export function assessLaunchTeaching(input: {
  before: { path: string; title?: string; textSample?: string; nodes?: SnapshotNode[] };
  after: { path: string; title?: string; textSample?: string; nodes?: SnapshotNode[] };
  clicks?: Array<{ name?: string; gameKey?: string; vendor?: string; path?: string; href?: string; testId?: string }>;
  hasContainer?: boolean;
  hasLoadSignal?: boolean;
  observedAt?: string;
}): LaunchAssessment {
  const beforePath = safeLaunchPath(input.before.path);
  const afterPath = safeLaunchPath(input.after.path);
  const route = gameRoute(afterPath);
  const routeSeen = Boolean(route && afterPath && afterPath !== beforePath);
  const frame = sizableFrames(input.after.nodes || []);
  const container = Boolean(input.hasContainer || frame.length > 0);
  const loaded = Boolean(input.hasLoadSignal || container);
  const text = `${input.after.textSample || ""} ${(input.after.nodes || []).map((node) => node.text).join(" ")}`;
  const failed = text.includes(FAILURE_TEXT);
  const observedAt = input.observedAt || new Date().toISOString();
  const rule = "游戏启动判定";
  if (failed && routeSeen) {
    return { kind: "failed", routeSeen, rule, missing: [], candidate: null, notice: `${rule}：页面出现「游戏打开失败」，这次不能保存为打开成功的规则。已尝试打开不等于进入成功。` };
  }
  const missing: string[] = [];
  if (!routeSeen) missing.push("游戏路由变化");
  if (!container && !loaded) missing.push("游戏容器或加载信号");
  if (missing.length > 0) {
    const catalogOnly = !routeSeen && /\/category\/|\/casino\/?$/.test(`${beforePath} ${afterPath}`);
    return {
      kind: "insufficient",
      routeSeen,
      rule,
      missing,
      candidate: null,
      notice: catalogOnly
        ? `${rule}没有生成进入游戏判据。这次只观察了目录或分类页，没有进入游戏详情，也没有看到游戏主体。不能标成已学会。缺少：${missing.join("、")}。`
        : `${rule}没有生成规则草稿。缺少：${missing.join("、")}。目录卡片是否有名称，不代替这里的启动证据。`,
    };
  }
  const named = input.clicks?.find((item) => item.name);
  const located = suggestEntryLocator({ name: named?.name || "", gameKey: named?.gameKey || route?.gameId || "", testId: named?.testId });
  const identity = route || { gameId: "", slug: "", sampleKey: "", sampleName: "" };
  const sampleName = identity.sampleName || identity.sampleKey;
  const titleText = `${input.after.title || ""} ${input.after.textSample || ""}`;
  const titleShown = Boolean(sampleName && titleText.toLowerCase().includes(sampleName.toLowerCase()));
  const success: CriterionSignal[] = [{
    id: "route",
    label: "从目录页进入游戏路由",
    status: "已观察",
    evidence: `${beforePath || "未知页面"} → ${afterPath}。游戏 ID ${identity.gameId || "未单独拆出"}，slug ${identity.slug || "未拆出"}。`,
  }];
  if (container || input.hasLoadSignal) {
    const size = frame[0] ? ` ${frame[0].tag} ${frame[0].width}×${frame[0].height}` : "";
    success.push({ id: frame.length > 0 ? "canvas" : "container", label: "游戏容器或加载信号", status: "已观察", evidence: `${observedAt} 在 ${afterPath} 检测到游戏容器或加载信号。${size}`.trim() });
  }
  const unverified: CriterionSignal[] = [];
  if (titleShown) {
    success.push({ id: "title", label: "页面标题或可见文字包含游戏名称", status: "已观察", evidence: `${observedAt} 页面文字包含「${sampleName}」。` });
  } else {
    unverified.push({ id: "title", label: "页面标题或可见文字包含游戏名称", status: "待确认", evidence: `页面标题「${(input.after.title || "未读到").slice(0, 80)}」没有单独证实游戏名称。名称来自路由，不能当成已经进入成功。` });
  }
  const candidate: SampleCandidate = {
    reliable: true,
    notice: `待确认。已根据游戏路由和加载信号生成启动流程草稿。样本「${sampleName}」。已尝试打开不等于进入成功，确认保存前不会用于批量检查。自动检查只打开并确认加载，不执行投注、存款、提款或领取。学习只保存待审核证据，不表示模型会自行训练。`,
    vendor: input.clicks?.find((item) => item.vendor)?.vendor || "",
    gameType: "启动流程",
    sampleName,
    sampleKey: identity.sampleKey,
    observedAt,
    beforePath,
    afterPath,
    locator: located.locator,
    matchCount: 0,
    clickEvidence: `已尝试打开「${sampleName}」。${located.evidence}`,
    success,
    failure: [{ id: "error-text", label: "失败文案", status: "待确认", evidence: "这次没有看到「游戏打开失败」。" }],
    unverified,
  };
  return { kind: "draft", routeSeen, rule, missing: [], candidate, notice: candidate.notice };
}

export function publicLaunchRequests(requests: Array<{ method?: string; path?: string; status?: number }>) {
  return requests.flatMap((item) => {
    const path = safeLaunchPath(String(item.path || ""));
    if (!path || SECRET_STEP.test(path)) return [];
    return [{ method: String(item.method || "GET").slice(0, 12), path, status: Number(item.status || 0) }];
  }).slice(0, 20);
}

export function suggestEntryLocator(input: { name?: string; gameKey?: string; testId?: string; role?: string }) {
  const testId = String(input.testId || "").trim().slice(0, 80);
  const name = String(input.name || "").replace(/\s+/g, " ").trim().slice(0, 80);
  if (testId) return { locator: `getByTestId(${JSON.stringify(testId)})`, source: "data-testid", evidence: `页面节点带有 data-testid「${testId}」。`, pending: false };
  if (name) return { locator: `getByRole(${JSON.stringify(input.role || "link")}, { name: ${JSON.stringify(name)} })`, source: "角色和名称", evidence: `可访问名称「${name}」。不是手工猜测的 CSS。`, pending: false };
  return { locator: "", source: "", evidence: "没有可访问名称或 data-testid，定位器留空，待确认。不必手工猜 CSS。", pending: true };
}

function gameRoute(path: string) {
  const match = path.match(/\/game\/([^/?#]+)/i);
  if (!match) return null;
  let slugPart = match[1];
  try {
    slugPart = decodeURIComponent(slugPart);
  } catch {
    slugPart = match[1];
  }
  const idMatch = slugPart.match(/^(\d+)(?:-(.+))?$/);
  const gameId = idMatch?.[1] || "";
  const slug = (idMatch?.[2] || (gameId ? "" : slugPart)).slice(0, 80);
  const sampleName = slug ? slug.split("-").filter(Boolean).map((part) => part.charAt(0).toUpperCase() + part.slice(1)).join(" ") : gameId;
  return { gameId, slug, sampleKey: gameId || slug, sampleName };
}

function safeLaunchPath(value: string) {
  const text = value.trim();
  if (!text) return "";
  try {
    if (text.startsWith("/")) return text.split("?")[0].slice(0, 180);
    return new URL(text).pathname.slice(0, 180);
  } catch {
    return text.split("?")[0].slice(0, 180);
  }
}
