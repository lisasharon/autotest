import { describe, expect, it } from "vitest";
import { axurePageName } from "@/server/design-source";

describe("Axure 原型链接", () => {
  it("从哈希里取出当前页面名称", () => {
    expect(axurePageName("https://51z4k4.axshare.com/#id=bg4ebt&p=_3_3%E3%80%90admin%E3%80%91%E6%B8%B8%E6%88%8F%E6%8A%A5%E8%A1%A8&dp=0&g=1")).toBe("_3_3【admin】游戏报表");
  });
});
