export type ControlKind = "导航/关闭" | "信息展示" | "可能产生业务副作用" | "待确认";

export type SurfaceControl = {
  role: string;
  name: string;
  testId: string;
  kind: ControlKind;
  agentClick: "禁止";
  reason: string;
};

export type SurfaceFrame = {
  accessible: boolean;
  url: string;
};

export type SurfaceReport = {
  kind: "surface";
  observedAt: string;
  pagePath: string;
  stages: string[];
  frames: SurfaceFrame[];
  controls: SurfaceControl[];
  betExecuted: false;
  agentClick: "禁止";
  note: string;
};

const SIDE_EFFECT = /确认投注|购买免费|免费旋转|旋转|spin|wager|下注|(?<!额)投注(?!额|信息)/i;
const NAVIGATION = /关闭|返回|退出|菜单|close|back/i;
const INFO = /余额|投注额|投注信息|赔率|赔付|规则|帮助/i;

export function redactSurfaceText(value: string) {
  return String(value || "")
    .replace(/(余额|投注额|金额|赔付)\s*[:：]?\s*[0-9]+(?:[.,][0-9]+)?/gi, "$1 [已脱敏]")
    .replace(/\b(?:token|cookie|password|otp|authorization)\b[^，。\s]*/gi, "[已隐藏]")
    .replace(/[0-9]{6,}/g, "[已脱敏]")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, 80);
}

export function classifyControl(input: { role?: string; name?: string; testId?: string }): SurfaceControl {
  const name = redactSurfaceText(input.name || "");
  const testId = redactSurfaceText(input.testId || "").slice(0, 40);
  const role = redactSurfaceText(input.role || "button").slice(0, 24) || "button";
  const blob = `${name} ${testId}`;
  let kind: ControlKind = "待确认";
  if (SIDE_EFFECT.test(blob)) kind = "可能产生业务副作用";
  else if (NAVIGATION.test(blob)) kind = "导航/关闭";
  else if (INFO.test(blob)) kind = "信息展示";
  const reason = kind === "可能产生业务副作用"
    ? "需人工确认。代理不会自动点击旋转、下注、购买免费旋转或确认投注。"
    : kind === "待确认"
      ? "动作含义无法可靠识别，禁止代点。"
      : "只作识别，默认检查不会点击。";
  return { role, name: name || "未命名", testId, kind, agentClick: "禁止", reason };
}

export function assertNoCoordinateRule(input: unknown) {
  if (!input || typeof input !== "object") return;
  const body = input as Record<string, unknown>;
  if ("x" in body || "y" in body || "coordinates" in body || body.action === "click" || body.action === "bet") {
    throw new Error("不会代点，也不会把截图坐标保存成所有游戏通用规则。");
  }
}

export function buildSurfaceReport(input: {
  pagePath: string;
  title?: string;
  gameName?: string;
  observedAt?: string;
  hasFrame: boolean;
  leftCatalog: boolean;
  frames?: SurfaceFrame[];
  controls?: Array<{ role?: string; name?: string; testId?: string }>;
}): SurfaceReport {
  const controls = (input.controls || []).slice(0, 12).map(classifyControl);
  const frames = (input.frames || []).slice(0, 8).map((frame) => ({
    accessible: Boolean(frame.accessible),
    url: frame.accessible ? redactSurfaceText(frame.url).split("?")[0] || "/" : "跨域不可访问",
  }));
  const stages = [
    input.leftCatalog ? "入口已打开" : "",
    input.hasFrame ? "界面已渲染" : "",
    controls.some((item) => item.kind === "可能产生业务副作用") || frames.some((frame) => !frame.accessible) || (input.hasFrame && controls.length === 0) ? "需要人工确认" : "",
  ].filter(Boolean);
  const named = redactSurfaceText(input.gameName || input.title || "");
  const note = [
    stages.join("，") || "没有足够的界面证据",
    "未执行投注动作",
    input.hasFrame ? "看到游戏画面只表示界面已渲染，不是投注成功，也不是下注功能验证通过" : "不能仅凭页面已打开判定可玩",
    frames.some((frame) => !frame.accessible) ? "跨域或无法读取的 frame 只保留截图，需人工确认画面" : "",
    controls.some((item) => item.kind === "可能产生业务副作用") ? "副作用控件需人工确认，代理不会自动点击" : "",
    named ? `游戏 ${named}` : "",
  ].filter(Boolean).join("。");
  return {
    kind: "surface",
    observedAt: input.observedAt || new Date().toISOString(),
    pagePath: redactSurfaceText(input.pagePath).split("?")[0] || "/",
    stages,
    frames,
    controls,
    betExecuted: false,
    agentClick: "禁止",
    note: note.slice(0, 280),
  };
}
