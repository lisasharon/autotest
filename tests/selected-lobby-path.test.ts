import { describe, expect, it } from "vitest";
import { categoryPageCountsAsCatalog, providerShelfPath, selectedLobbyPath } from "@/lib/selected-lobby-path";

describe("selected lobby path", () => {
  it("指定抽查的 /casino 路径停在大厅", () => {
    expect(selectedLobbyPath("/casino")).toBe("/casino");
    expect(selectedLobbyPath("/casino/")).toBe("/casino");
    expect(selectedLobbyPath("/casino/category/provider/PP")).toBe("/casino");
    expect(selectedLobbyPath("/casino/search")).toBe("/casino");
  });

  it("非娱乐场路径保持原样", () => {
    expect(selectedLobbyPath("/sports")).toBe("/sports");
  });

  it("随机抽查的厂商目录路径不变", () => {
    expect(providerShelfPath("PP", "/casino")).toBe("/casino/category/provider/PP");
    expect(providerShelfPath("PP", "/casino/category/provider/PP")).toBe("/casino/category/provider/PP");
  });

  it("厂商目录路径同时去掉查询参数和 hash", () => {
    expect(providerShelfPath("PP", "/casino")).toBe("/casino/category/provider/PP");
    expect(providerShelfPath("PP", "/casino?x=1")).toBe("/casino/category/provider/PP");
    expect(providerShelfPath("PP", "/casino#top")).toBe("/casino/category/provider/PP");
    expect(providerShelfPath("PP", "/casino?x=1#top")).toBe("/casino/category/provider/PP");
  });

  it("只有目标正好是 /casino 时，不把分类页当成目录", () => {
    expect(categoryPageCountsAsCatalog("/casino")).toBe(false);
    expect(categoryPageCountsAsCatalog("/casino/")).toBe(false);
    expect(categoryPageCountsAsCatalog("/casino/category/provider/PP")).toBe(true);
    expect(categoryPageCountsAsCatalog("/casino/search")).toBe(true);
  });
});
