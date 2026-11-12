import { describe, expect, it } from "vitest";
import { locateFailureDisplay } from "@/lib/locate-failure-display";

describe("locate failure display", () => {
  it("搜索和直接定位失败显示为定位失败", () => {
    expect(locateFailureDisplay("搜索结果加载超时，未点击。")).toEqual({ result: "LOCATE_FAILED", resultLabel: "没找到卡片", detail: "搜索结果里没有这张卡片，没有点击。", executed: true });
    expect(locateFailureDisplay("失败阶段：定位卡片。直接定位失败。")).toEqual({ result: "LOCATE_FAILED", resultLabel: "没找到卡片", detail: "当前目录页面上没有这张卡片，没有点击。", executed: true });
    expect(locateFailureDisplay("未进入 /casino/search，未输入。")).toEqual({ result: "LOCATE_FAILED", resultLabel: "没找到卡片", detail: "没有进入搜索页，没有点击。", executed: true });
  });

  it("没有定位失败语句时不分类", () => {
    expect(locateFailureDisplay("进入失败")).toBeNull();
    expect(locateFailureDisplay("加载超时/待确认")).toBeNull();
    expect(locateFailureDisplay("失败阶段：打开入口。没有点开游戏入口。")).toBeNull();
    expect(locateFailureDisplay("直接定位成功。未使用大厅搜索。")).toBeNull();
  });
});