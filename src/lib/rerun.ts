export type RerunCaseState = {
  executable: boolean;
  changed: boolean;
  reason: string;
};

export function describeRerunCase(input: {
  snapshotVersion: number;
  current: { status: string; type: string; version: number } | null;
  specError?: string | null;
}): RerunCaseState {
  if (!input.current) return { executable: false, changed: false, reason: "用例已删除或不属于该项目" };
  if (input.current.type !== "API") return { executable: false, changed: false, reason: "用例已不是接口用例" };
  if (input.current.status === "DEPRECATED") return { executable: false, changed: false, reason: "用例已停用" };
  if (input.current.status !== "ACTIVE") return { executable: false, changed: false, reason: "用例不是有效状态" };
  if (input.specError) return { executable: false, changed: false, reason: input.specError };
  const changed = input.current.version !== input.snapshotVersion;
  return {
    executable: true,
    changed,
    reason: changed ? `用例已修改（v${input.snapshotVersion} → v${input.current.version}），本次按最新内容执行，不使用旧报告中的请求快照` : "",
  };
}
