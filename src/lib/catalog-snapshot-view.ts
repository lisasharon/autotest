export type PreviewViewKind = "reconnecting" | "scanning" | "failed" | "failed-old" | "current" | "expired" | "closed" | "none";

export function describePreviewView(input: {
  pollFailed: boolean;
  scanning: boolean;
  failed: boolean;
  hasReady: boolean;
  pathMatches: boolean;
  sessionGrant: string;
  connection: string;
  browserClosed: boolean;
  sameGrant: boolean;
}) {
  if (input.pollFailed) return { kind: "reconnecting" as const, label: "状态未知/正在重连", asCurrent: false };
  if (input.scanning) return { kind: "scanning" as const, label: "当前扫描中", asCurrent: false };
  if (input.failed && input.hasReady) return { kind: "failed-old" as const, label: "本次预览失败，以下为旧快照", asCurrent: false };
  if (input.failed) return { kind: "failed" as const, label: "扫描失败", asCurrent: false };
  if (!input.hasReady || !input.pathMatches) return { kind: "none" as const, label: "", asCurrent: false };
  const live = input.sameGrant && input.sessionGrant === "AUTHORIZED" && input.connection === "owned" && !input.browserClosed;
  if (live) return { kind: "current" as const, label: "当前授权会话的最新预览", asCurrent: true };
  if (input.browserClosed && input.sessionGrant === "AUTHORIZED") return { kind: "closed" as const, label: "上次成功预览（浏览器已关闭）", asCurrent: false };
  return { kind: "expired" as const, label: "上次成功预览（授权已过期）", asCurrent: false };
}
