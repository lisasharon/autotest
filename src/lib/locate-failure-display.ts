const LOCATE_FAILURE = /搜索结果加载超时|失败阶段：定位卡片|直接定位失败|未进入 \/casino\/search/;

export function locateFailureDisplay(text: string): { result: "LOCATE_FAILED"; resultLabel: "没找到卡片"; detail: string; executed: true } | null {
  if (!LOCATE_FAILURE.test(text)) return null;
  const detail = /搜索结果加载超时/.test(text)
    ? "搜索结果里没有这张卡片，没有点击。"
    : /未进入 \/casino\/search/.test(text)
      ? "没有进入搜索页，没有点击。"
      : /直接定位失败/.test(text)
        ? "当前目录页面上没有这张卡片，没有点击。"
        : "没有在页面上找到这张卡片，没有点击。";
  return { result: "LOCATE_FAILED", resultLabel: "没找到卡片", detail, executed: true };
}
