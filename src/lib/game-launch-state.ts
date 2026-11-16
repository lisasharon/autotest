export const LAUNCH_STAGES = ["LOCATED", "CLICKED", "ROUTE_CONFIRMED", "IFRAME_DETECTED", "IFRAME_LOADED", "GAME_READY", "START_FAILED", "START_TIMEOUT", "UNKNOWN"] as const;

export type LaunchStage = (typeof LAUNCH_STAGES)[number];

export type LaunchFrameLoad = "SUCCESS" | "FAILED" | "UNKNOWN";

export type LaunchFrame = {
  id: string;
  host: string | null;
  path: string | null;
  generation: number;
  load: LaunchFrameLoad;
  attached: boolean;
  visible: boolean;
  width: number;
  height: number;
  crossOrigin: boolean;
  documentReadable: boolean;
};

export type LaunchBodyEvidence = {
  kind: "none" | "dom" | "iframe-region" | "unattributed";
  meaningful: boolean;
  stable: boolean;
  coversGameFrame: boolean;
};

export type LaunchRecovery = { ok: boolean; reason: string };

export type LaunchAttempt = {
  attemptId: string;
  stage: LaunchStage;
  reason: string;
  observedIframeCount: number;
  activeIframeCount: number;
  gameFrame: Pick<LaunchFrame, "id" | "host" | "path" | "generation" | "load" | "crossOrigin"> | null;
  bodyEvidence: "none" | "dom" | "iframe-region";
  recovery: LaunchRecovery | null;
};

export type LaunchFacts = {
  attemptId: string;
  clicked: boolean;
  clickMissed: boolean;
  routeMatched: boolean;
  routeConflict: boolean;
  offOrigin: boolean;
  explicitFailure: string;
  frames: LaunchFrame[];
  observedIframeCount: number;
  body: LaunchBodyEvidence;
  continueVisible: boolean;
  budgetEnded: boolean;
};

const GAME_FRAME_PATH = /\/games\/|\/frontend\/evo\//;

export function isVendorWidgetFrame(frame: { host: string | null; path: string | null }) {
  const host = (frame.host || "").toLowerCase();
  const path = frame.path || "";
  if (host.includes("bgaming-network.com")) return true;
  return /\/widget\.html|\/autojoin-popup|\/win-popup|\/join-popup/.test(path);
}

export function gameFrameCandidates(frames: LaunchFrame[]) {
  return frames.filter((frame) => frame.attached && frame.visible && frame.width >= 160 && frame.height >= 120 && !isVendorWidgetFrame(frame) && GAME_FRAME_PATH.test(frame.path || ""));
}

export function selectGameFrame(frames: LaunchFrame[]) {
  const ranked = [...gameFrameCandidates(frames)].sort((left, right) => right.width * right.height - left.width * left.height);
  const top = ranked[0] || null;
  const rival = ranked[1];
  const ambiguous = Boolean(top && rival && top.width * top.height === rival.width * rival.height);
  return { frame: ambiguous ? null : top, ambiguous };
}

export type DomFrameSnapshot = {
  frameId: string | null;
  host: string | null;
  path: string | null;
  width: number;
  height: number;
  visible: boolean;
  crossOrigin: boolean;
};

export type FrameNoteSnapshot = {
  frameId: string;
  load: LaunchFrameLoad;
  generation: number;
};

/** 只按 Frame 对象身份取 load。同 host、同 path 的另一个 Frame 不能借用。 */
export function assignFrameLoad(domFrames: DomFrameSnapshot[], notes: FrameNoteSnapshot[]): LaunchFrame[] {
  return domFrames.map((item, index) => {
    const note = item.frameId ? notes.find((entry) => entry.frameId === item.frameId) : undefined;
    return {
      id: item.frameId || `unbound-${index}`,
      host: item.host,
      path: item.path,
      generation: note?.generation ?? 0,
      load: note?.load ?? "UNKNOWN",
      attached: true,
      visible: item.visible,
      width: item.width,
      height: item.height,
      crossOrigin: item.crossOrigin,
      documentReadable: false,
    };
  });
}

export type RegionMemory = {
  frameId: string;
  generation: number;
  meaningful: boolean;
};

export type RegionCapture = {
  frameId: string;
  generation: number;
  meaningful: boolean;
  attributed: boolean;
  byteLength: number;
};

export function retireRegionMemory(memory: RegionMemory | null, frameId: string, generation: number): RegionMemory | null {
  if (!memory || memory.frameId !== frameId) return memory;
  if (memory.generation !== generation) return null;
  return memory;
}

export function frameShotCoversElement(input: {
  shotWidth: number;
  shotHeight: number;
  elementWidth: number;
  elementHeight: number;
  elementVisible: boolean;
  elementInViewport: boolean;
  frameId: string;
  elementFrameId: string;
  readable: boolean;
}) {
  if (!input.readable || !input.elementVisible || !input.elementInViewport) return false;
  if (!input.frameId || input.frameId !== input.elementFrameId) return false;
  if (input.elementWidth < 160 || input.elementHeight < 120) return false;
  if (input.shotWidth < 8 || input.shotHeight < 8) return false;
  const scale = input.shotWidth / input.elementWidth;
  if (scale < 0.5 || scale > 4) return false;
  const shotAspect = input.shotWidth / input.shotHeight;
  const boxAspect = input.elementWidth / input.elementHeight;
  return Math.abs(shotAspect - boxAspect) <= 0.15;
}

const unattributedBody = (): LaunchBodyEvidence => ({ kind: "unattributed", meaningful: false, stable: false, coversGameFrame: false });

/** 稳定判断只比较同一 Frame、同一 generation 的两张已归属截图。失败或换代时丢掉旧图。 */
export function applyRegionCapture(input: {
  memory: RegionMemory | null;
  selected: { id: string; generation: number } | null;
  ambiguous: boolean;
  capture: RegionCapture | null;
  pixelsUnchanged: boolean;
}): { memory: RegionMemory | null; body: LaunchBodyEvidence } {
  if (input.ambiguous || !input.selected) return { memory: null, body: unattributedBody() };
  const capture = input.capture;
  const sameShot = Boolean(capture && capture.byteLength > 0 && capture.attributed && capture.frameId === input.selected.id && capture.generation === input.selected.generation);
  if (!capture || !sameShot) return { memory: null, body: unattributedBody() };
  const stable = Boolean(
    input.pixelsUnchanged
    && input.memory
    && input.memory.frameId === capture.frameId
    && input.memory.generation === capture.generation
    && input.memory.meaningful
    && capture.meaningful,
  );
  return {
    memory: { frameId: capture.frameId, generation: capture.generation, meaningful: capture.meaningful },
    body: { kind: "iframe-region", meaningful: capture.meaningful, stable, coversGameFrame: true },
  };
}

function attributed(body: LaunchBodyEvidence) {
  return (body.kind === "iframe-region" || body.kind === "dom") && body.coversGameFrame && body.meaningful && body.stable;
}

function currentDocumentFailed(frames: LaunchFrame[], selected: { frame: LaunchFrame | null; ambiguous: boolean }) {
  if (selected.frame?.load === "FAILED") return true;
  if (!selected.ambiguous) return false;
  const pool = gameFrameCandidates(frames);
  return pool.length > 1 && pool.every((item) => item.load === "FAILED");
}

export function settleLaunch(facts: LaunchFacts, previous?: LaunchAttempt | null): LaunchAttempt {
  if (previous && (previous.stage === "GAME_READY" || previous.stage === "START_FAILED")) return previous;
  const selected = selectGameFrame(facts.frames);
  const frame = selected.frame;
  const attempt: LaunchAttempt = {
    attemptId: facts.attemptId,
    stage: "LOCATED",
    reason: "",
    observedIframeCount: facts.observedIframeCount,
    activeIframeCount: facts.frames.filter((item) => item.attached).length,
    gameFrame: frame ? { id: frame.id, host: frame.host, path: frame.path, generation: frame.generation, load: frame.load, crossOrigin: frame.crossOrigin } : null,
    bodyEvidence: facts.body.kind === "dom" || facts.body.kind === "iframe-region" ? facts.body.kind : "none",
    recovery: null,
  };
  const close = (stage: LaunchStage, reason: string): LaunchAttempt => {
    if (!facts.budgetEnded || stage === "GAME_READY" || stage === "START_FAILED" || stage === "UNKNOWN") return { ...attempt, stage, reason };
    if (frame?.crossOrigin && !frame.documentReadable && !attributed(facts.body)) {
      return { ...attempt, stage: "UNKNOWN", reason: "预算结束时选定游戏 iframe 跨域，且没有其可见区域的像素证据，不能判为启动失败。" };
    }
    return { ...attempt, stage: "START_TIMEOUT", reason: `预算结束时停在 ${stage}，没有确认游戏主体。${reason}` };
  };
  if (facts.clickMissed) return close("START_FAILED", "没有点开游戏入口。");
  if (facts.offOrigin) return close("START_FAILED", "页面离开了已授权域名。");
  if (facts.explicitFailure) return close("START_FAILED", facts.explicitFailure);
  if (facts.routeConflict) return close("START_FAILED", "游戏路由与目录身份不一致。");
  if (currentDocumentFailed(facts.frames, selected)) return close("START_FAILED", "选定游戏 iframe 的当前文档加载失败。");
  if (!facts.clicked) return close("LOCATED", "已定位目标卡片，尚未点击。");

  let stage: LaunchStage = "CLICKED";
  let reason = "已点击目标卡片，尚未确认游戏路由。";
  if (facts.routeMatched) {
    stage = "ROUTE_CONFIRMED";
    reason = "已进入与目录一致的游戏路由。";
  }
  if (selected.ambiguous) return close("UNKNOWN", "存在多个候选游戏 iframe，无法确定截图应归属哪一个游戏主体。");
  if (frame) {
    stage = frame.load === "SUCCESS" ? "IFRAME_LOADED" : "IFRAME_DETECTED";
    reason = frame.load === "SUCCESS" ? "选定游戏 iframe 的当前轮次已完成 load。" : "已检测到选定游戏 iframe。";
  }
  if (facts.continueVisible) return close(stage, "继续层可见，未点击，不能把外壳当成游戏主体。");
  if (facts.body.kind === "unattributed" || ((facts.body.kind === "iframe-region" || facts.body.kind === "dom") && !facts.body.coversGameFrame)) {
    return close("UNKNOWN", "无法确认截图属于选定游戏 iframe 的可见区域，不能用页面其他区域证明游戏已初始化。");
  }
  const regionReady = facts.body.kind === "iframe-region" && attributed(facts.body);
  const domReady = facts.body.kind === "dom" && attributed(facts.body) && frame?.documentReadable === true;
  if (facts.routeMatched && frame?.load === "SUCCESS" && (regionReady || domReady)) {
    return close("GAME_READY", regionReady ? "选定游戏 iframe 可见区域的截图显示主体已稳定。" : "选定游戏 iframe 内的游戏容器已经可读且稳定。");
  }
  return close(stage, reason);
}

export function recordLaunchRecovery<T extends { launch?: LaunchAttempt | null }>(meta: T | null | undefined, recovery: LaunchRecovery): T | null | undefined {
  if (!meta?.launch) return meta;
  const launch = meta.launch;
  return {
    ...meta,
    launch: {
      attemptId: launch.attemptId,
      stage: launch.stage,
      reason: launch.reason,
      observedIframeCount: launch.observedIframeCount,
      activeIframeCount: launch.activeIframeCount,
      gameFrame: launch.gameFrame,
      bodyEvidence: launch.bodyEvidence,
      recovery,
    },
  };
}

export type LaunchTaskSnapshot = {
  checkStatus: string;
  summary: string;
  evidence: string;
  evidenceNote: string;
};

/** 启动观察有自己的截止时间。任务快照原样返回，终态一旦成立就不再改写。 */
export function observeLaunchStep(input: {
  now: number;
  startedAt: number;
  deadlineAt: number;
  previous: LaunchAttempt | null;
  facts: LaunchFacts;
  task: LaunchTaskSnapshot;
}): { attempt: LaunchAttempt; done: boolean; task: LaunchTaskSnapshot } {
  if (input.previous && (input.previous.stage === "GAME_READY" || input.previous.stage === "START_FAILED")) {
    return { attempt: input.previous, done: true, task: input.task };
  }
  const budgetEnded = input.now >= input.deadlineAt;
  const attempt = settleLaunch({ ...input.facts, budgetEnded }, input.previous);
  const done = budgetEnded || attempt.stage === "GAME_READY" || attempt.stage === "START_FAILED";
  return { attempt, done, task: input.task };
}

export function readLaunchAttempt(meta: { launch?: LaunchAttempt | null } | null | undefined): LaunchAttempt | null {
  return meta?.launch ?? null;
}
