const LOCATE_FAILURE = /搜索结果加载超时|失败阶段：定位卡片|直接定位失败|未进入 \/casino\/search/;

export function locateFailureDisplay(text: string): { result: "LOCATE_FAILED"; resultLabel: "定位失败"; executed: true } | null {
  if (!LOCATE_FAILURE.test(text)) return null;
  return { result: "LOCATE_FAILED", resultLabel: "定位失败", executed: true };
}
