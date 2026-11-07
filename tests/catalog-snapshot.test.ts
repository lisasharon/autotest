import { mkdtemp, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { describePreviewView } from "@/lib/catalog-snapshot-view";
import { verifyBoundSnapshot, writeSnapshotMeta } from "@/lib/catalog-snapshot";
import { listedCatalogStatus } from "@/lib/game-catalog";
import { parseDiscoveryCommand, presentDiscovery } from "@/lib/game-discovery-view";
import { catalogSnapshotFile } from "@/lib/game-list-sync";

const original = process.env.GAME_CATALOG_DIR;

afterEach(() => {
  if (original === undefined) delete process.env.GAME_CATALOG_DIR;
  else process.env.GAME_CATALOG_DIR = original;
});

describe("目录快照", () => {
  it("按环境分开保存，不把同一主机目录共用给另一个环境", () => {
    const left = catalogSnapshotFile("env-left", "snap-1");
    const right = catalogSnapshotFile("env-right", "snap-1");
    expect(left).not.toBe(right);
    expect(left.includes("env-left")).toBe(true);
    expect(right.includes("env-right")).toBe(true);
    expect(left.includes("betbus")).toBe(false);
  });

  it("区分扫描、当前会话、授权过期、浏览器关闭、失败和重连", () => {
    const ready = { pollFailed: false, scanning: false, failed: false, hasReady: true, pathMatches: true, sessionGrant: "AUTHORIZED", connection: "owned", browserClosed: false, sameGrant: true };
    expect(describePreviewView({ ...ready, scanning: true }).label).toBe("当前扫描中");
    expect(describePreviewView(ready)).toMatchObject({ label: "当前授权会话的最新预览", asCurrent: true });
    expect(describePreviewView({ ...ready, sessionGrant: "EXPIRED" })).toMatchObject({ label: "上次成功预览（授权已过期）", asCurrent: false });
    expect(describePreviewView({ ...ready, browserClosed: true }).label).toBe("上次成功预览（浏览器已关闭）");
    expect(describePreviewView({ ...ready, failed: true })).toMatchObject({ label: "本次预览失败，以下为旧快照", asCurrent: false });
    expect(describePreviewView({ ...ready, failed: true, hasReady: false }).label).toBe("扫描失败");
    expect(describePreviewView({ ...ready, pollFailed: true })).toMatchObject({ label: "状态未知/正在重连", asCurrent: false });
  });

  it("任务快照和环境不一致时不改读另一份目录", async () => {
    const directory = await mkdtemp(path.join(tmpdir(), "snapshot-"));
    process.env.GAME_CATALOG_DIR = directory;
    await writeSnapshotMeta({
      snapshotId: "snap-ready",
      version: 2,
      projectId: "project-a",
      environmentId: "env-a",
      grantId: "grant-a",
      startPath: "/casino",
      source: "页面扫描",
      startedAt: "2026-11-07T00:00:00.000Z",
      finishedAt: "2026-11-07T00:01:00.000Z",
      status: "ready",
      gameCount: 0,
      integrityComplete: false,
    });
    await writeFile(catalogSnapshotFile("env-a", "snap-ready"), JSON.stringify({
      generatedAt: "2026-11-07T00:01:00.000Z",
      games: [],
      categories: [],
      providers: [],
      reconciliation: { allCollected: 0, allTotalRecord: null, allMatchesTotal: false, categoriesNotSubset: [], providerTotalSum: 0, providerSumNote: "", providerChecks: [], menuOnly: [], pageOnly: [] },
      statusCensus: { status: {}, providerStatus: {}, pageMaintenanceText: 0, maintenanceCross: { status: [], providerStatus: [] }, note: "" },
      notice: "",
      interrupted: false,
      elapsedMs: 1,
      allAveragePageMs: null,
      menu: [],
    }));
    const mismatch = await verifyBoundSnapshot({ snapshotId: "snap-ready", projectId: "project-a", environmentId: "env-b", grantId: "grant-a", startPath: "/casino", casino: true });
    expect(mismatch.ok).toBe(false);
    if (!mismatch.ok) expect(mismatch.message).toContain("没有改读其他目录");
    const matched = await verifyBoundSnapshot({ snapshotId: "snap-ready", projectId: "project-a", environmentId: "env-a", grantId: "grant-a", startPath: "/casino", casino: true });
    expect(matched.ok).toBe(true);
    if (matched.ok) expect(matched.catalogPath.includes(`${path.sep}env-a${path.sep}`)).toBe(true);
  });

  it("接口目录里没有维护标记的游戏算已开启", () => {
    expect(listedCatalogStatus({ maintenanceVisible: false, status: "1" })).toEqual({ catalogStatus: "OPEN", statusText: "已开启" });
    expect(listedCatalogStatus({ maintenanceVisible: true, status: "2" })).toEqual({ catalogStatus: "MAINTENANCE", statusText: "维护中" });
    expect(listedCatalogStatus({ maintenanceVisible: false, status: "已关闭" })).toEqual({ catalogStatus: "CLOSED", statusText: "已关闭" });
  });

  it("发现游戏统计使用整份目录，不被清单条数截成 100", () => {
    const games = Array.from({ length: 120 }, (_, index) => ({ name: `游戏${index}`, gameKey: `g${index}`, vendor: "SG", catalogStatus: "UNKNOWN", statusText: "未标注" }));
    const parsed = parseDiscoveryCommand({ section: "games", page: 1, pageSize: 10 });
    if ("error" in parsed) throw new Error(parsed.error);
    const view = presentDiscovery({
      games,
      requests: [],
      catalogTotals: { discovered: 4634, open: 0, maintenance: 3, closed: 0, unknown: 4631 },
      command: parsed.command,
    });
    expect(view.summary.discovered).toBe(4634);
    expect(view.summary.maintenance).toBe(3);
    expect(view.summary.unknown).toBe(4631);
    expect(view.total).toBe(120);
    expect(view.items).toHaveLength(10);
  });
});
