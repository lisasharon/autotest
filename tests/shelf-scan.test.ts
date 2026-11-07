import { mkdtemp, readFile, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { categoryFullyScanned, loadGameCatalog, shelfScanRows } from "@/lib/game-list-sync";
import { SHELF_SCAN_EXPLANATION, shelfScanLabel } from "@/lib/shelf-scan-view";
import profiles from "../config/provider-profiles.json";

describe("货架是否收齐", () => {
  it("只看 depth 和收集数，读取通过不算收齐", () => {
    expect(categoryFullyScanned({ depth: "full", collected: 14, totalRecord: 14 })).toBe(true);
    expect(categoryFullyScanned({ depth: "full", collected: 0, totalRecord: 0 })).toBe(true);
    expect(categoryFullyScanned({ depth: "full", collected: 13, totalRecord: 14 })).toBe(false);
    expect(categoryFullyScanned({ depth: "full", collected: null, totalRecord: 14 })).toBe(false);
    expect(categoryFullyScanned({ depth: "first", collected: 30, totalRecord: 30 })).toBe(false);
    const slots = shelfScanRows([{
      slug: "slots",
      path: "/casino/category/slots",
      kind: "category",
      depth: "first",
      collected: null,
      totalRecord: 4573,
      complete: true,
      incompleteReason: "仅第一页",
    }])[0];
    expect(slots?.complete).toBe(true);
    expect(slots?.fullyScanned).toBe(false);
    expect(slots?.firstPageOnly).toBe(true);
    expect(slots?.note).toBe("仅第一页");
    expect(shelfScanLabel(slots!)).toContain("仅第一页");
    expect(shelfScanLabel(slots!)).toContain("读取通过");
    expect(shelfScanLabel(slots!)).toContain("未收齐");
    expect(SHELF_SCAN_EXPLANATION).toContain("读取通过");
    expect(SHELF_SCAN_EXPLANATION).toContain("收齐货架");
    expect(SHELF_SCAN_EXPLANATION).not.toContain("已确认");
  });

  it("旧快照缺少字段时按公式补上，不回写文件", async () => {
    const dir = await mkdtemp(path.join(tmpdir(), "shelf-scan-"));
    const file = path.join(dir, "games.json");
    await writeFile(file, JSON.stringify({
      games: [{ gameId: "1" }],
      categories: [
        { slug: "slots", path: "/casino/category/slots", kind: "category", depth: "first", collected: null, totalRecord: 10, complete: true, incompleteReason: "仅第一页" },
        { slug: "table-games", path: "/casino/category/table-games", kind: "category", depth: "full", collected: 14, totalRecord: 14, complete: true, incompleteReason: "" },
      ],
    }));
    const loaded = await loadGameCatalog(file);
    expect(loaded?.categories[0]?.fullyScanned).toBe(false);
    expect(loaded?.categories[1]?.fullyScanned).toBe(true);
    const raw = JSON.parse(await readFile(file, "utf8")) as { categories: Array<{ fullyScanned?: boolean }> };
    expect(raw.categories[0]?.fullyScanned).toBeUndefined();
    expect(raw.categories[1]?.fullyScanned).toBeUndefined();
  });
});

describe("厂商画像", () => {
  it("只记录观察，适配状态没有「可用」", () => {
    expect(profiles.purpose).toContain("不参与类型判断");
    expect(profiles.countObservedAt).toBe("2026-11-07T11:59:21.666Z");
    expect(profiles.adapterStatusValues).toEqual(["无", "已观察"]);
    const byCode = Object.fromEntries(profiles.providers.map((item) => [item.providerCode, item]));
    expect(byCode.BG).toMatchObject({ surface: "混合", protocol: "未知", adapterStatus: "已观察", gameCount: 265 });
    expect(byCode.BG?.launchSteps).toContain("语言");
    expect(byCode.BG?.launchSteps).toContain("赌注");
    expect(byCode.BG?.launchSteps).toContain("余额");
    expect(byCode.BG?.launchSteps).toContain("赢得");
    expect(byCode.BGaming).toMatchObject({ surface: "混合", protocol: "有", adapterStatus: "已观察", gameCount: 311 });
    expect(byCode.BGaming?.protocolNote).toContain("command");
    expect(byCode.BGaming?.protocolNote).toContain("options.bet");
    expect(byCode.BGaming?.protocolNote).toContain("balance");
    expect(byCode.BGaming?.protocolNote).toContain("outcome.wins");
    expect(byCode.BGaming?.protocolNote).toContain("options.available_bets");
    expect(byCode.TADA).toMatchObject({ surface: "Canvas", adapterStatus: "已观察", gameCount: 286 });
    expect(byCode.TADA?.launchSteps).toContain("继续");
    expect(byCode.TADA?.launchSteps).toContain("PLAY");
    expect(byCode.TADA?.launchSteps).toContain("三个句点");
    for (const item of profiles.providers) {
      expect(item.adapterStatus === "无" || item.adapterStatus === "已观察").toBe(true);
      expect(item.launchSteps).not.toContain("启动页、可玩、旋转后");
      expect(item.countObservedAt).toBe("2026-11-07T11:59:21.666Z");
    }
    expect(byCode.SG).toMatchObject({ surface: "未知", launchSteps: "未知", protocol: "未知", adapterStatus: "无" });
    expect(profiles.providers.reduce((sum, item) => sum + item.gameCount, 0)).toBe(4634);
  });
});
