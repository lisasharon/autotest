export const SHELF_SCAN_EXPLANATION = "读取通过表示这次读取流程通过，包括有意只读第一页。收齐货架表示读取深度是 full，并且收集条数等于该货架自己的 totalRecord。两者不是一回事。标成「仅第一页」的货架可以是读取通过，但没有收齐。普通预览在货架超过 300 条时只读第一页，不能把它当成已经扫全。";

export function shelfScanLabel(item: { path: string; slug: string; firstPageOnly: boolean; complete: boolean; fullyScanned: boolean; totalRecord: number | null; collected: number | null }) {
  return [
    item.path || item.slug,
    item.firstPageOnly ? "仅第一页" : "",
    item.complete ? "读取通过" : "读取未通过",
    item.fullyScanned ? "已收齐该货架" : "未收齐",
    `totalRecord ${item.totalRecord ?? "无"}`,
    `已收集 ${item.collected ?? "无"}`,
  ].filter(Boolean).join(" · ");
}
