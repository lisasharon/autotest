export type DiscoveryGap = {
  phase: string;
  emptyReason: string;
  notice: string;
};

export function publicDiscoveryError(raw: string | null | undefined) {
  if (!raw) return null;
  if (/browserType\.launch|Executable doesn't exist|cursor-sandbox-cache|headless_shell/i.test(raw)) return "浏览器启动失败";
  if (/执行器重启/.test(raw)) return "执行器重启，任务已中止，请重新发起";
  return raw.replace(/https?:\/\/\S+/g, "[地址已省略]").replace(/\s+/g, " ").trim().slice(0, 180);
}

export function explainDiscoveryGap(input: {
  status: string;
  errorMessage?: string | null;
  summary?: unknown;
  pagesVisited?: number;
  requestCount?: number;
}): DiscoveryGap {
  const summary = input.summary && typeof input.summary === "object" ? input.summary as Record<string, unknown> : {};
  const phase = typeof summary.phase === "string" ? summary.phase : "";
  const emptyReason = typeof summary.emptyReason === "string" ? summary.emptyReason : "";
  const notice = typeof summary.notice === "string" ? summary.notice : "";
  if (phase || emptyReason) return { phase, emptyReason, notice };
  const raw = input.errorMessage || "";
  if (/browserType\.launch|Executable doesn't exist|cursor-sandbox-cache|headless_shell/i.test(raw)) {
    return {
      phase: "浏览器启动",
      emptyReason: "浏览器启动失败",
      notice: "浏览器未能启动，导航尚未开始，因此没有页面和请求记录。",
    };
  }
  if (/执行器重启/.test(raw)) {
    return {
      phase: "任务结束",
      emptyReason: "执行器重启，任务已中止",
      notice: "执行器重启时任务还在运行，已中止。已经保存的页面和请求不会删除。",
    };
  }
  if (["FAILED", "CANCELLED", "TIMEOUT"].includes(input.status) && (input.pagesVisited ?? 0) === 0 && (input.requestCount ?? 0) === 0) {
    const reason = publicDiscoveryError(raw) || "任务失败";
    return {
      phase: "任务结束",
      emptyReason: reason,
      notice: "任务已经结束。0 页和 0 条是 Worker 没有采集到目标站点记录，不是当前平台页面仍在加载。",
    };
  }
  return { phase: "", emptyReason: "", notice };
}

export function reportHeadline(input: { reportState: "loading" | "ready" | "error"; taskStatus?: string | null }) {
  if (input.reportState === "loading") return { kind: "loading" as const, text: "正在读取报告" };
  if (input.reportState === "error") return { kind: "error" as const, text: "报告读取失败" };
  const status = input.taskStatus || "";
  if (status === "QUEUED" || status === "RUNNING") return { kind: "running" as const, text: "任务仍在执行" };
  if (status === "FAILED") return { kind: "terminal" as const, text: "任务已失败" };
  if (status === "CANCELLED") return { kind: "terminal" as const, text: "任务已取消" };
  if (status === "TIMEOUT") return { kind: "terminal" as const, text: "任务已超时" };
  if (status === "PASSED") return { kind: "terminal" as const, text: "任务已完成" };
  return { kind: "ready" as const, text: "报告已读取" };
}
