/**
 * locateGameCard 的第三个参数和 CatalogIdentity 已进入 HEAD。
 * 本测试依赖提交 a32e746 中的大厅搜索定位接线。
 * 本测试使用伪造页面和 locator，不启动真实浏览器。
 */
import { describe, expect, it } from "vitest";
import type { CatalogIdentity } from "@/lib/lobby-card-locate";
import { locateGameCard } from "@/runner/game-check-runner";

const snapshot: CatalogIdentity = { gameId: "2346203", name: "Dragon Bonus Baccarat", providerCode: "PP", providerName: "PragmaticPlay" };
const spotCard = { gameKey: "2346203", name: "Dragon Bonus Baccarat", href: "/casino/game/2346203-dragon-bonus-baccarat", vendor: "PP" };

function lobbyPage(input: { present: boolean }) {
  const steps: string[] = [];
  const handle = {
    count: async () => 1,
    getAttribute: async () => "/casino/category/popular",
    click: async () => {
      steps.push("click-category");
    },
    filter() {
      return handle;
    },
    first() {
      return handle;
    },
    evaluate: async () => "/casino/game/2346203-dragon-bonus-baccarat",
    innerText: async () => "Dragon Bonus Baccarat",
    scrollIntoViewIfNeeded: async () => undefined,
  };
  const page = {
    url: () => "https://betbus.example/casino",
    waitForTimeout: async () => undefined,
    getByRole: () => {
      steps.push("reveal-button");
      return { first: () => ({ count: async () => 0, click: async () => undefined }) };
    },
    locator: (selector: string) => {
      if (selector === "a[href]") steps.push("reveal-link");
      if (selector.includes("data-autotest-card")) return { ...handle, count: async () => 1 };
      return handle;
    },
    evaluate: async (fn: (...args: never[]) => unknown) => {
      const source = Function.prototype.toString.call(fn);
      if (source.includes("data-autotest-card")) {
        steps.push("mark");
        return input.present
          ? { ok: true, href: "/casino/game/2346203-dragon-bonus-baccarat", matchedBy: "data-game-id" }
          : { ok: false, href: "", matchedBy: "", reason: "已查看当前目录 DOM，没有 game_id=2346203 的卡片。" };
      }
      if (source.includes("scrollHeight")) {
        steps.push("reveal-scroll");
        return false;
      }
      if (source.includes("getBoundingClientRect")) {
        steps.push("snapshot-search");
        return [];
      }
      steps.push("count-cards");
      return 0;
    },
  };
  return { page: page as unknown as import("playwright").Page, steps };
}

const gameHref = "/casino/game/2346203-dragon-bonus-baccarat?gameCode=bnadvanced&gameName=Dragon+Bonus+Baccarat&gameId=2346203&providerCode=PP";

function searchSuccessPage(found: "target" | "other" = "target") {
  let url = "https://betbus.example/casino";
  const steps: string[] = [];
  let gameCardClicks = 0;
  let searchEntryClicks = 0;
  let enterPresses = 0;
  const rawCard = {
    index: 0,
    dataGameId: "",
    dataGameName: "",
    dataGameVendor: "",
    dataVendor: "",
    href: gameHref,
    alt: "Dragon Bonus Baccarat",
    text: "0",
  };
  const entryButton = {
    tag: "BUTTON",
    type: "",
    role: "",
    text: "搜索游戏或厂商",
    ariaLabel: "",
    href: "",
    disabled: false,
    readOnly: false,
    visible: true,
    insideSearchRole: false,
  };
  const searchInput = {
    tag: "INPUT",
    type: "text",
    role: "",
    text: "",
    ariaLabel: "搜索游戏或厂商",
    href: "",
    disabled: false,
    readOnly: false,
    visible: true,
    insideSearchRole: false,
    accessibleName: "搜索游戏或厂商",
    placeholder: "",
    insideSearchRegion: true,
    editable: true,
  };
  const cardLocator = {
    count: async () => 1,
    evaluate: async () => "/casino/game/2346203-dragon-bonus-baccarat",
    innerText: async () => "Dragon Bonus Baccarat",
    scrollIntoViewIfNeeded: async () => undefined,
    click: async () => {
      gameCardClicks += 1;
    },
    first() {
      return cardLocator;
    },
  };
  const searchBox = {
    count: async () => 1,
    getAttribute: async (name: string) => (name === "data-autotest-search-trigger" ? "input" : ""),
    fill: async () => {
      steps.push("fill-search");
    },
    press: async () => {
      enterPresses += 1;
    },
    click: async () => undefined,
    first() {
      return searchBox;
    },
  };
  const searchEntry = {
    count: async () => 1,
    click: async () => {
      searchEntryClicks += 1;
      url = "https://betbus.example/casino/search";
    },
    first() {
      return searchEntry;
    },
  };
  const absent = {
    count: async () => 0,
    click: async () => undefined,
    first() {
      return absent;
    },
  };
  const page = {
    url: () => url,
    waitForTimeout: async () => undefined,
    waitForURL: async (predicate: (value: URL) => boolean) => {
      if (!predicate(new URL(url))) throw new Error("未进入搜索页");
    },
    getByRole: () => {
      steps.push("reveal-button");
      return { first: () => ({ count: async () => 0, click: async () => undefined }) };
    },
    locator: (selector: string) => {
      if (selector === "a[href]") steps.push("reveal-link");
      if (selector.includes("data-autotest-search-submit")) return absent;
      if (selector.includes("data-autotest-search-candidate")) return searchEntry;
      if (selector.includes("data-autotest-search")) return searchBox;
      if (selector.includes("data-autotest-card")) return cardLocator;
      return absent;
    },
    evaluate: async (fn: (...args: never[]) => unknown) => {
      const source = Function.prototype.toString.call(fn);
      if (source.includes("insideSearchRegion")) return [searchInput];
      if (source.includes("搜索输入框在页面上消失了")) return { ok: true, trigger: "input" };
      if (source.includes("data-autotest-card-index") && source.includes("return true")) return true;
      if (source.includes("rows.push") && source.includes("data-autotest-card-index")) return [rawCard];
      if (source.includes("unshift")) return [found === "target" ? rawCard : { ...rawCard, href: "/casino/game/111-other?gameId=111&gameCode=other&providerCode=PP", alt: "其他游戏", text: "其他游戏" }];
      if (source.includes("data-autotest-card")) {
        steps.push("mark");
        return { ok: false, href: "", matchedBy: "", reason: "已查看当前目录 DOM，没有 game_id=2346203 的卡片。" };
      }
      if (source.includes("getBoundingClientRect")) {
        steps.push("snapshot-search");
        return [entryButton];
      }
      steps.push("count-cards");
      return 0;
    },
  };
  return {
    page: page as unknown as import("playwright").Page,
    cardLocator,
    steps,
    get gameCardClicks() {
      return gameCardClicks;
    },
    get searchEntryClicks() {
      return searchEntryClicks;
    },
    get enterPresses() {
      return enterPresses;
    },
  };
}

describe("lobby card locate runner seam", () => {
  it("指定抽查直接定位成功时不搜索，也不翻页", async () => {
    const page = lobbyPage({ present: true });
    const result = await locateGameCard(page.page, spotCard, { allowLobbySearch: true, catalogIdentity: () => snapshot });
    expect(result.ok).toBe(true);
    if (result.ok) expect(result.matchedBy).toBe("data-game-id");
    if (result.ok) expect(result.diagnosis).toContain("未使用大厅搜索");
    expect(page.steps).not.toContain("snapshot-search");
    expect(page.steps).not.toContain("reveal-link");
    expect(page.steps).not.toContain("reveal-button");
  });

  it("指定抽查直接定位失败后立即搜索，不点击查看全部", async () => {
    const page = lobbyPage({ present: false });
    const result = await locateGameCard(page.page, spotCard, { allowLobbySearch: true, catalogIdentity: () => snapshot });
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.reason).toContain("大厅没有可操作的「搜索游戏或厂商」入口，未进入 /casino/search，未输入。");
    expect(page.steps).toContain("mark");
    expect(page.steps).toContain("snapshot-search");
    expect(page.steps.indexOf("snapshot-search")).toBeGreaterThan(page.steps.indexOf("mark"));
    expect(page.steps).not.toContain("reveal-link");
    expect(page.steps).not.toContain("reveal-button");
    expect(page.steps).not.toContain("click-category");
  });

  it("搜索成功时返回目标卡片 locator，且不点击游戏卡片", async () => {
    const page = searchSuccessPage();
    const seen: string[] = [];
    const catalog: CatalogIdentity = { ...snapshot, gameCode: "bnadvanced" };
    const result = await locateGameCard(page.page, spotCard, {
      allowLobbySearch: true,
      catalogIdentity: (gameId) => {
        seen.push(gameId);
        return catalog;
      },
    });
    expect(seen).toEqual(["2346203"]);
    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(result.matchedBy).toBe("大厅搜索");
      expect(result.href).toBe("/casino/game/2346203-dragon-bonus-baccarat");
      expect(result.locator).toBe(page.cardLocator);
      expect(result.diagnosis).toContain("输入后等待结果");
      expect(result.diagnosis).toContain("2346203");
    }
    expect(page.gameCardClicks).toBe(0);
    expect(page.searchEntryClicks).toBe(1);
    expect(page.enterPresses).toBe(0);
    expect(page.steps).not.toContain("reveal-link");
    expect(page.steps).not.toContain("reveal-button");
    if (result.ok) await result.locator.click();
    expect(page.gameCardClicks).toBe(1);
  });

  it("搜索结果没有目标游戏时定位失败，且不点击游戏卡片", async () => {
    const page = searchSuccessPage("other");
    const result = await locateGameCard(page.page, spotCard, { allowLobbySearch: true, catalogIdentity: () => ({ ...snapshot, gameCode: "bnadvanced" }) });
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.reason).toContain("没有目标 gameId");
      expect(result.reason).toContain("未点击");
      expect(result.reason).toContain("111");
      expect(result.reason).not.toContain("START_FAILED");
      expect(result.reason).not.toContain("START_TIMEOUT");
    }
    expect(page.gameCardClicks).toBe(0);
    expect(page.searchEntryClicks).toBe(1);
    expect(page.enterPresses).toBe(0);
  });

  it("随机抽查直接定位失败后仍点击分类翻页，不打开大厅搜索", async () => {
    const page = lobbyPage({ present: false });
    const result = await locateGameCard(page.page, spotCard);
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.reason).toContain("已查看当前目录 DOM");
    expect(page.steps.filter((step) => step === "reveal-link")).toHaveLength(8);
    expect(page.steps.filter((step) => step === "click-category")).toHaveLength(8);
    expect(page.steps).not.toContain("snapshot-search");
  });
});
