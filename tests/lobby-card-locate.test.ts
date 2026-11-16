import { describe, expect, it } from "vitest";
import { acceptLobbySearchNavigation, chooseLobbyCard, orchestrateLobbyLocate, planLobbySearchOpen, pollUntilSelectedSearchInput, pollUntilTargetCard, readLobbyCardList, reduceSearchWait, selectSelectedSearchInput, type CatalogIdentity, type LobbySearchCard, type RawLobbyNode, type SearchControlFacts, type SearchInputStatus, type SelectedSearchControl } from "@/lib/lobby-card-locate";

const target = { gameId: "2346203", name: "Dragon Bonus Baccarat", vendor: "PP" };
const snapshot: CatalogIdentity = { gameId: "2346203", name: "Dragon Bonus Baccarat", providerCode: "PP", providerName: "PragmaticPlay" };
const exact: LobbySearchCard = { gameId: "2346203", name: "Dragon Bonus Baccarat", vendor: "PP", href: "/casino/game/2346203-dragon-bonus-baccarat", vendorOrigin: "href_query" };
const similar: LobbySearchCard = { gameId: "999", name: "Dragon Bonus Baccarat Live", vendor: "PP", href: "/casino/game/999-dragon-bonus-baccarat-live", vendorOrigin: "href_query" };
const gameHref = "/casino/game/2346203-dragon-bonus-baccarat?gameCode=bnadvanced&gameName=Dragon+Bonus+Baccarat&gameId=2346203&providerCode=PP";

function control(patch: Partial<SearchControlFacts>): SearchControlFacts {
  return { tag: "input", type: "", role: "", text: "", ariaLabel: "", href: "", disabled: false, readOnly: false, visible: true, insideSearchRole: false, ...patch };
}

function harness(input: {
  allowSearch: boolean;
  direct: { ok: true; matchedBy: string } | { ok: false; reason: string };
  cards?: LobbySearchCard[];
  load?: { status: "loaded" | "empty" | "timeout"; cards: LobbySearchCard[]; reason?: string };
  searchBox?: { ok: true; trigger: "submit-button" | "enter" | "input"; entryClicked?: boolean; searchPageReached?: boolean; searchInputStatus?: SearchInputStatus } | { ok: false; reason: string; entryClicked?: boolean; searchPageReached?: boolean; searchInputStatus?: SearchInputStatus };
  catalog?: CatalogIdentity | null;
}) {
  const calls = { search: 0, load: 0, marked: [] as string[], clicked: [] as string[] };
  const run = orchestrateLobbyLocate({
    allowSearch: input.allowSearch,
    catalogUrl: "/casino/category/provider/PP",
    target,
    catalog: input.catalog === undefined ? snapshot : input.catalog,
    directCardCount: 12,
    direct: async () => input.direct,
    openSearch: async () => {
      calls.search += 1;
      return input.searchBox || { ok: true, trigger: "enter" };
    },
    loadResults: async () => {
      calls.load += 1;
      return input.load || { status: "loaded", cards: input.cards || [] };
    },
    mark: async (card) => {
      calls.marked.push(card.gameId);
    },
  });
  return { run, calls };
}

describe("lobby card locate", () => {
  it("直接定位成功时不打开搜索", async () => {
    const { run, calls } = harness({ allowSearch: true, direct: { ok: true, matchedBy: "data-game-id" } });
    const result = await run;
    expect(result.ok).toBe(true);
    expect(calls.search).toBe(0);
    expect(calls.marked).toEqual([]);
    if (result.ok) expect(result.diagnosis).toContain("未启用大厅搜索");
  });

  it("直接定位失败后只标记搜索到的目标游戏", async () => {
    const { run, calls } = harness({
      allowSearch: true,
      direct: { ok: false, reason: "当前目录没有卡片" },
      cards: [similar, exact],
    });
    const result = await run;
    expect(result.ok).toBe(true);
    expect(calls.search).toBe(1);
    expect(calls.marked).toEqual(["2346203"]);
    if (result.ok) {
      expect(result.matchedBy).toBe("大厅搜索");
      expect(result.diagnosis).toContain("搜索关键词「Dragon Bonus Baccarat」");
      expect(result.diagnosis).toContain("搜索结果 2 条");
    }
  });

  it("相似名称里只接受 gameId 完全一致的卡片", () => {
    const chosen = chooseLobbyCard([similar, { ...similar, name: "Dragon Bonus Baccarat", gameId: "888" }, exact], target, snapshot);
    expect(chosen.ok).toBe(true);
    if (chosen.ok) expect(chosen.card.gameId).toBe("2346203");
  });

  it("搜索结果没有目标 gameId 时不标记", async () => {
    const { run, calls } = harness({
      allowSearch: true,
      direct: { ok: false, reason: "没有卡片" },
      cards: [similar],
    });
    const result = await run;
    expect(result.ok).toBe(false);
    expect(calls.marked).toEqual([]);
    if (!result.ok) expect(result.reason).toContain("搜索结果没有目标 gameId，未点击。");
  });

  it("搜索无结果时给出明确失败", async () => {
    const { run, calls } = harness({
      allowSearch: true,
      direct: { ok: false, reason: "没有卡片" },
      load: { status: "empty", cards: [] },
    });
    const result = await run;
    expect(result.ok).toBe(false);
    expect(calls.marked).toEqual([]);
    if (!result.ok) expect(result.reason).toContain("搜索无结果，未点击。");
  });

  it("搜索结果加载超时时给出明确失败", async () => {
    const waited = reduceSearchWait({
      timeoutMs: 8000,
      closed: true,
      baselineKeys: ["111|其他|PP|/casino/game/111"],
      events: [{ at: 100, kind: "response", totalRecord: 1, ids: ["2346203"] }, { at: 8000, kind: "dom", cards: [] }],
    });
    expect(waited.status).toBe("timeout");
    const { run, calls } = harness({
      allowSearch: true,
      direct: { ok: false, reason: "没有卡片" },
      load: { status: "timeout", cards: [] },
    });
    const result = await run;
    expect(result.ok).toBe(false);
    expect(calls.marked).toEqual([]);
    if (!result.ok) expect(result.reason).toContain("搜索结果加载超时，未点击。");
  });

  it("厂商不一致时不标记", async () => {
    const { run, calls } = harness({
      allowSearch: true,
      direct: { ok: false, reason: "没有卡片" },
      cards: [{ ...exact, vendor: "EVO" }],
    });
    const result = await run;
    expect(result.ok).toBe(false);
    expect(calls.marked).toEqual([]);
    if (!result.ok) expect(result.reason).toContain("搜索结果厂商与目录快照冲突，未点击。");
  });

  it("搜索框不可用时不提交也不标记", async () => {
    const { run, calls } = harness({
      allowSearch: true,
      direct: { ok: false, reason: "没有卡片" },
      searchBox: { ok: false, reason: "大厅没有可操作的搜索框，未点击。" },
    });
    const result = await run;
    expect(result.ok).toBe(false);
    expect(calls.load).toBe(0);
    expect(calls.marked).toEqual([]);
    if (!result.ok) expect(result.reason).toContain("大厅没有可操作的搜索框，未点击。");
  });

  it("搜索过程只标记核对过的游戏", async () => {
    const clicks: string[] = [];
    const result = await orchestrateLobbyLocate({
      allowSearch: true,
      catalogUrl: "/casino/category/provider/PP",
      target,
      catalog: snapshot,
      directCardCount: 4,
      direct: async () => ({ ok: false, reason: "没有卡片" }),
      openSearch: async () => ({ ok: true, trigger: "submit-button" }),
      loadResults: async () => ({ status: "loaded", cards: [similar, exact, { ...exact, gameId: "111", name: "其他游戏", vendor: "PP", href: "/casino/game/111" }] }),
      mark: async (card) => {
        clicks.push(card.gameId);
      },
    });
    expect(result.ok).toBe(true);
    expect(clicks).toEqual(["2346203"]);
  });

  it("卡片属性里的厂商与目录快照一致时通过，并记下属性来源", () => {
    const chosen = chooseLobbyCard([{ ...exact, vendorOrigin: "dom_attribute:data-game-vendor" }], target, snapshot);
    expect(chosen.ok).toBe(true);
    if (chosen.ok) expect(chosen.vendorSource).toBe("dom_attribute:data-game-vendor");
  });

  it("DOM 没有厂商时由目录快照确认", async () => {
    const { run, calls } = harness({
      allowSearch: true,
      direct: { ok: false, reason: "没有卡片" },
      cards: [{ ...exact, vendor: "" }],
    });
    const result = await run;
    expect(result.ok).toBe(true);
    expect(calls.marked).toEqual(["2346203"]);
    if (result.ok) expect(result.diagnosis).toContain("厂商由目录快照确认");
  });

  it("DOM 厂商与目录快照冲突时拒绝", () => {
    const chosen = chooseLobbyCard([{ ...exact, vendor: "EVO" }], target, snapshot);
    expect(chosen.ok).toBe(false);
    if (!chosen.ok) expect(chosen.reason).toContain("搜索结果厂商与目录快照冲突，未点击。");
  });

  it("gameId 不匹配时拒绝", () => {
    const chosen = chooseLobbyCard([similar], target, snapshot);
    expect(chosen.ok).toBe(false);
    if (!chosen.ok) expect(chosen.reason).toContain("搜索结果没有目标 gameId，未点击。");
  });

  it("名称不匹配时拒绝", () => {
    const chosen = chooseLobbyCard([{ ...exact, name: "Dragon Bonus Baccarat Live" }], target, snapshot);
    expect(chosen.ok).toBe(false);
    if (!chosen.ok) expect(chosen.reason).toContain("搜索结果名称与目标不一致，未点击。");
  });

  it("目录快照中找不到目标游戏时拒绝", async () => {
    const { run, calls } = harness({
      allowSearch: true,
      direct: { ok: false, reason: "没有卡片" },
      cards: [exact],
      catalog: null,
    });
    const result = await run;
    expect(result.ok).toBe(false);
    expect(calls.marked).toEqual([]);
    if (!result.ok) expect(result.reason).toContain("目录快照中找不到目标游戏，未点击。");
  });

  it("指定抽查只从大厅入口进入搜索页，厂商目录上的旧输入框不能搜索", () => {
    const entry = control({ tag: "button", text: "搜索游戏或厂商" });
    const labeled = control({ ariaLabel: "搜索游戏或厂商" });
    const legacy = control({ tag: "input", type: "search", ariaLabel: "厂商筛选" });
    const home = planLobbySearchOpen({
      mode: "selected",
      url: "https://betbus.example/casino",
      controls: [legacy, entry],
    });
    expect(home).toEqual({ action: "click-entry", index: 1 });
    const shelf = planLobbySearchOpen({
      mode: "selected",
      url: "https://betbus.example/casino/category/provider/PP",
      controls: [legacy, labeled],
    });
    expect(shelf.action).toBe("fail");
    if (shelf.action === "fail") expect(shelf.reason).toContain("未进入 /casino/search");
    const search = planLobbySearchOpen({
      mode: "selected",
      url: "https://betbus.example/casino/search",
      controls: [legacy, labeled],
    });
    expect(search).toEqual({ action: "use-input", trigger: "input", index: 1 });
    const legacyOnly = planLobbySearchOpen({
      mode: "selected",
      url: "https://betbus.example/casino/search",
      controls: [legacy],
    });
    expect(legacyOnly.action).toBe("fail");
    const vendorShelf = planLobbySearchOpen({
      url: "https://betbus.example/casino/category/provider/PP",
      controls: [legacy],
    });
    expect(vendorShelf).toEqual({ action: "use-input", trigger: "enter", index: 0 });
  });

  it("无法进入 /casino/search 时停止，搜索超时也不点击卡片", async () => {
    const blocked = await orchestrateLobbyLocate({
      allowSearch: true,
      catalogUrl: "/casino",
      target,
      catalog: codedSnapshot,
      directCardCount: 0,
      direct: async () => ({ ok: false, reason: "没有卡片" }),
      openSearch: async () => ({ ok: false, reason: "已点击「搜索游戏或厂商」，页面没有进入 /casino/search，未输入。" }),
      loadResults: async () => ({ status: "loaded", cards: [{ ...exact, gameCode: "bnadvanced" }] }),
      mark: async () => {
        throw new Error("不应该标记卡片");
      },
    });
    expect(blocked.ok).toBe(false);
    if (!blocked.ok) expect(blocked.reason).toContain("没有进入 /casino/search");
    const timed = await orchestrateLobbyLocate({
      allowSearch: true,
      catalogUrl: "/casino/search",
      target,
      catalog: codedSnapshot,
      directCardCount: 0,
      direct: async () => ({ ok: false, reason: "没有卡片" }),
      openSearch: async () => ({ ok: true, trigger: "input" }),
      loadResults: async () => ({ status: "timeout", cards: [], reason: "搜索结果加载超时，最近一次读取到 0 张游戏卡片，没有目标 gameId 2346203，未点击。", seenCount: 0 }),
      mark: async () => {
        throw new Error("不应该标记卡片");
      },
    });
    expect(timed.ok).toBe(false);
    if (!timed.ok) {
      expect(timed.reason).toContain("搜索结果加载超时");
      expect(timed.reason).toContain("未点击");
    }
    const chosen = chooseLobbyCard([{ ...exact, gameCode: "bnadvanced" }], target, codedSnapshot);
    expect(chosen.ok).toBe(true);
    if (chosen.ok) expect(chosen.card).toMatchObject({ gameId: "2346203", name: "Dragon Bonus Baccarat", gameCode: "bnadvanced", vendor: "PP" });
  });

  it("首页搜索入口点击后必须进入 /casino/search", () => {
    const home = planLobbySearchOpen({
      url: "https://betbus.example/casino",
      controls: [
        control({ tag: "button", text: "搜索游戏或厂商" }),
        control({ tag: "textarea", ariaLabel: "发送消息" }),
      ],
    });
    expect(home).toEqual({ action: "click-entry", index: 0 });
    const stayed = acceptLobbySearchNavigation({ url: "https://betbus.example/casino" });
    expect(stayed.ok).toBe(false);
    if (!stayed.ok) expect(stayed.reason).toContain("没有进入 /casino/search");
    expect(acceptLobbySearchNavigation({ url: "https://betbus.example/casino/search" }).ok).toBe(true);
  });

  it("已经在搜索页时不重复点击入口", () => {
    const opened = planLobbySearchOpen({
      url: "https://betbus.example/casino/search",
      controls: [
        control({ tag: "button", text: "搜索游戏或厂商" }),
        control({ ariaLabel: "搜索游戏或厂商" }),
      ],
    });
    expect(opened).toEqual({ action: "use-input", trigger: "input", index: 1 });
  });

  it("没有 type、role、placeholder 时仍按 aria-label 识别搜索框，不选其他输入框", () => {
    const opened = planLobbySearchOpen({
      url: "https://betbus.example/casino/search",
      controls: [
        control({ tag: "input", ariaLabel: "发送消息" }),
        control({ tag: "input", type: "", role: "", ariaLabel: "搜索游戏或厂商" }),
      ],
    });
    expect(opened).toEqual({ action: "use-input", trigger: "input", index: 1 });
  });

  it("输入关键词后等待目标卡片出现，出现前不把其他结果当成完成", () => {
    const other: LobbySearchCard = { gameId: "111", name: "其他游戏", vendor: "PP", href: "/casino/game/111", vendorOrigin: "href_query" };
    const waiting = reduceSearchWait({
      timeoutMs: 8000,
      closed: false,
      baselineKeys: [],
      targetGameId: "2346203",
      events: [{ at: 200, kind: "dom", cards: [other] }],
    });
    expect(waiting.status).toBe("pending");
    const arrived = reduceSearchWait({
      timeoutMs: 8000,
      closed: false,
      baselineKeys: [],
      targetGameId: "2346203",
      events: [{ at: 200, kind: "dom", cards: [other] }, { at: 700, kind: "dom", cards: [other, exact] }],
    });
    expect(arrived.status).toBe("loaded");
    expect(arrived.cards.map((card) => card.gameId)).toContain("2346203");
  });

  it("从链接和图片 alt 读取目标游戏，厂商来源记为 href_query", () => {
    const raw: RawLobbyNode = {
      dataGameId: "",
      dataGameName: "",
      dataGameVendor: "",
      dataVendor: "",
      href: gameHref,
      alt: "Dragon Bonus Baccarat",
      text: "0",
    };
    const [card] = readLobbyCardList([raw]);
    expect(card.gameId).toBe("2346203");
    expect(card.gameCode).toBe("bnadvanced");
    expect(card.name).toBe("Dragon Bonus Baccarat");
    expect(card.vendor).toBe("PP");
    expect(card.vendorOrigin).toBe("href_query");
    const chosen = chooseLobbyCard([card], target, snapshot);
    expect(chosen.ok).toBe(true);
    if (chosen.ok) expect(chosen.vendorSource).toBe("href_query");
  });

  it("目录快照确认 PP 且链接厂商一致时通过", async () => {
    const { run, calls } = harness({
      allowSearch: true,
      direct: { ok: false, reason: "没有卡片" },
      cards: [exact],
      searchBox: { ok: true, trigger: "input" },
    });
    const result = await run;
    expect(result.ok).toBe(true);
    expect(calls.marked).toEqual(["2346203"]);
    if (result.ok) {
      expect(result.diagnosis).toContain("厂商来源 链接查询参数");
      expect(result.diagnosis).toContain("目录快照一致");
    }
  });

  it("链接厂商与目录快照冲突时拒绝", () => {
    const chosen = chooseLobbyCard([{ ...exact, vendor: "EVO", vendorOrigin: "href_query" }], target, snapshot);
    expect(chosen.ok).toBe(false);
    if (!chosen.ok) expect(chosen.reason).toContain("搜索结果厂商与目录快照冲突，未点击。");
  });

  it("没有目标卡片时超时，不选择其他游戏", async () => {
    const other: LobbySearchCard = { gameId: "111", name: "其他游戏", vendor: "PP", href: "/casino/game/111", vendorOrigin: "href_query" };
    const waited = reduceSearchWait({
      timeoutMs: 8000,
      closed: true,
      baselineKeys: [],
      targetGameId: "2346203",
      events: [{ at: 8000, kind: "dom", cards: [other] }],
    });
    expect(waited.status).toBe("timeout");
    expect(waited.cards).toEqual([]);
    expect(waited.reason).toContain("未选择其他卡片");
    const { run, calls } = harness({
      allowSearch: true,
      direct: { ok: false, reason: "没有卡片" },
      load: { status: "timeout", cards: [], reason: waited.reason },
    });
    const result = await run;
    expect(result.ok).toBe(false);
    expect(calls.marked).toEqual([]);
    if (!result.ok) expect(result.reason).toContain("未选择其他卡片");
  });

  it("厂商搜索结果不会被当成游戏卡片", () => {
    const provider: RawLobbyNode = {
      dataGameId: "",
      dataGameName: "",
      dataGameVendor: "",
      dataVendor: "",
      href: "/casino/category/provider/PP",
      alt: "PragmaticPlay",
      text: "PragmaticPlay",
    };
    const game: RawLobbyNode = {
      dataGameId: "",
      dataGameName: "",
      dataGameVendor: "",
      dataVendor: "",
      href: gameHref,
      alt: "Dragon Bonus Baccarat",
      text: "0",
    };
    const cards = readLobbyCardList([provider, game]);
    expect(cards).toHaveLength(1);
    expect(cards[0].gameId).toBe("2346203");
    expect(cards[0].name).not.toBe("PragmaticPlay");
  });

  it("未允许搜索时保留原来的直接定位失败", async () => {
    const { run, calls } = harness({ allowSearch: false, direct: { ok: false, reason: "已查看当前目录 DOM，没有 game_id=2346203 的卡片。" } });
    const result = await run;
    expect(result.ok).toBe(false);
    expect(calls.search).toBe(0);
    if (!result.ok) expect(result.reason).toBe("已查看当前目录 DOM，没有 game_id=2346203 的卡片。");
  });

  it("接口先返回其他游戏时，也不阻挡稍后出现在 DOM 里的目标卡片", () => {
    const waited = reduceSearchWait({
      timeoutMs: 20000,
      closed: false,
      baselineKeys: [],
      targetGameId: "2346203",
      events: [
        { at: 50, kind: "response", totalRecord: 42, ids: ["111"] },
        { at: 9000, kind: "dom", cards: [exact] },
      ],
    });
    expect(waited.status).toBe("loaded");
    expect(waited.cards.map((card) => card.gameId)).toEqual(["2346203"]);
  });
});

const providerNode: RawLobbyNode = {
  dataGameId: "",
  dataGameName: "",
  dataGameVendor: "",
  dataVendor: "",
  href: "/casino/category/provider/PP",
  alt: "PragmaticPlay",
  text: "PragmaticPlay",
};
const gameNode: RawLobbyNode = {
  dataGameId: "",
  dataGameName: "",
  dataGameVendor: "",
  dataVendor: "",
  href: gameHref,
  alt: "Dragon Bonus Baccarat",
  text: "0",
};
const codedSnapshot: CatalogIdentity = { ...snapshot, gameCode: "bnadvanced" };

function delayedPoll(appearAt: number) {
  let clock = 0;
  const generations: LobbySearchCard[][] = [];
  const polled = pollUntilTargetCard({
    targetGameId: "2346203",
    timeoutMs: 20_000,
    intervalMs: 400,
    now: () => clock,
    sleep: async (ms) => {
      clock += ms;
    },
    read: async () => {
      const cards: LobbySearchCard[] = clock >= appearAt ? readLobbyCardList([providerNode, gameNode]) : [{ gameId: "111", name: "其他游戏", vendor: "PP", href: "/casino/game/111", vendorOrigin: "href_query" }];
      generations.push(cards);
      return cards;
    },
  });
  return { polled, clock: () => clock, generations };
}

describe("search result polling", () => {
  it("搜索结果延迟 3 秒出现后成功，并排除厂商卡片", async () => {
    const { polled, clock } = delayedPoll(3_000);
    const result = await polled;
    expect(result.status).toBe("loaded");
    expect(clock()).toBeGreaterThanOrEqual(3_000);
    expect(clock()).toBeLessThan(20_000);
    expect(result.reads).toBeGreaterThan(1);
    expect(result.cards.map((card) => card.name)).toEqual(["Dragon Bonus Baccarat"]);
    expect(result.cards[0]).toMatchObject({ gameId: "2346203", gameCode: "bnadvanced", vendor: "PP", vendorOrigin: "href_query" });
    const chosen = chooseLobbyCard(result.cards, target, codedSnapshot);
    expect(chosen.ok).toBe(true);
  });

  it("搜索结果延迟 9 秒出现后仍然成功", async () => {
    const { polled, clock } = delayedPoll(9_000);
    const result = await polled;
    expect(result.status).toBe("loaded");
    expect(clock()).toBeGreaterThanOrEqual(9_000);
    expect(clock()).toBeLessThan(20_000);
    expect(result.cards[0].gameId).toBe("2346203");
  });

  it("目标 gameId 不匹配时不能误选", async () => {
    let clock = 0;
    const result = await pollUntilTargetCard({
      targetGameId: "2346203",
      timeoutMs: 20_000,
      intervalMs: 400,
      now: () => clock,
      sleep: async (ms) => {
        clock += ms;
      },
      read: async () => [{ gameId: "999", name: "Dragon Bonus Baccarat", vendor: "PP", href: "/casino/game/999", vendorOrigin: "href_query" }],
    });
    expect(result.status).toBe("timeout");
    expect(result.cards).toEqual([]);
    expect(result.reason).toContain("未选择其他卡片");
    expect(result.reason).toContain("999");
    expect(clock).toBeGreaterThanOrEqual(20_000);
  });

  it("名称不匹配时不能通过", () => {
    const chosen = chooseLobbyCard([{ ...exact, gameCode: "bnadvanced", name: "Dragon Bonus Baccarat Live" }], target, codedSnapshot);
    expect(chosen.ok).toBe(false);
    if (!chosen.ok) expect(chosen.reason).toContain("搜索结果名称与目标不一致，未点击。");
  });

  it("providerCode 不匹配时不能通过", () => {
    const chosen = chooseLobbyCard([{ ...exact, gameCode: "bnadvanced", vendor: "EVO" }], target, codedSnapshot);
    expect(chosen.ok).toBe(false);
    if (!chosen.ok) expect(chosen.reason).toContain("搜索结果厂商与目录快照冲突，未点击。");
  });

  it("gameCode 不匹配时不能通过", () => {
    const chosen = chooseLobbyCard([{ ...exact, gameCode: "other" }], target, codedSnapshot);
    expect(chosen.ok).toBe(false);
    if (!chosen.ok) expect(chosen.reason).toContain("搜索结果 gameCode 与目录快照不一致，未点击。");
  });

  it("超时后仍没有目标卡片时明确失败", async () => {
    let clock = 0;
    const result = await pollUntilTargetCard({
      targetGameId: "2346203",
      timeoutMs: 20_000,
      intervalMs: 400,
      now: () => clock,
      sleep: async (ms) => {
        clock += ms;
      },
      read: async () => [],
    });
    expect(result.status).toBe("timeout");
    expect(result.cards).toEqual([]);
    expect(result.reads).toBeGreaterThan(1);
    expect(result.reason).toContain("最近一次读取到 0 张游戏卡片");
    expect(result.reason).toContain("未点击");
  });

  it("每轮读取最新 DOM，不使用过期节点", async () => {
    let clock = 0;
    const stale: LobbySearchCard = { gameId: "111", name: "旧节点", vendor: "PP", href: "/casino/game/111", vendorOrigin: "href_query" };
    const generations: LobbySearchCard[][] = [];
    const result = await pollUntilTargetCard({
      targetGameId: "2346203",
      timeoutMs: 20_000,
      intervalMs: 400,
      now: () => clock,
      sleep: async (ms) => {
        clock += ms;
      },
      read: async () => {
        const cards = clock < 800 ? [stale] : readLobbyCardList([providerNode, gameNode]);
        generations.push(cards);
        return cards;
      },
    });
    expect(result.status).toBe("loaded");
    expect(result.cards).toBe(generations[generations.length - 1]);
    expect(result.cards).not.toBe(generations[0]);
    expect(result.cards[0].gameId).toBe("2346203");
    expect(generations[0][0]).toBe(stale);
  });

  it("定位成功后只标记目标卡片，不点击游戏", async () => {
    let clock = 0;
    const clicks: string[] = [];
    const marked: string[] = [];
    const result = await orchestrateLobbyLocate({
      allowSearch: true,
      catalogUrl: "/casino",
      target,
      catalog: codedSnapshot,
      directCardCount: 42,
      direct: async () => ({ ok: false, reason: "没有卡片" }),
      openSearch: async () => ({ ok: true, trigger: "input" }),
      loadResults: async () => pollUntilTargetCard({
        targetGameId: "2346203",
        timeoutMs: 20_000,
        intervalMs: 400,
        now: () => clock,
        sleep: async (ms) => {
          clock += ms;
        },
        read: async () => (clock >= 3_000 ? readLobbyCardList([providerNode, gameNode]) : []),
      }),
      mark: async (card) => {
        marked.push(card.gameId);
      },
    });
    expect(result.ok).toBe(true);
    expect(marked).toEqual(["2346203"]);
    expect(clicks).toEqual([]);
    expect(clock).toBeGreaterThanOrEqual(3_000);
    if (result.ok) expect(result.diagnosis).toContain("厂商来源 链接查询参数");
  });
});

function searchField(patch: Partial<SelectedSearchControl> = {}): SelectedSearchControl {
  return {
    tag: "input",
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
    ...patch,
  };
}

describe("selected search input wait", () => {
  it("刚进入搜索页时第一次找不到，第二次出现后成功", async () => {
    let clock = 0;
    const result = await pollUntilSelectedSearchInput({
      now: () => clock,
      sleep: async (ms) => {
        clock += ms;
      },
      read: async () => (clock === 0 ? [] : [searchField()]),
    });
    expect(result.status).toBe("ready");
    expect(result.index).toBe(0);
    expect(result.reads).toBe(2);
    expect(clock).toBe(200);
  });

  it("搜索区域内唯一匹配的文本框可以识别", () => {
    const input = selectSelectedSearchInput([searchField(), searchField({ accessibleName: "筛选厂商", ariaLabel: "筛选厂商", insideSearchRegion: false })]);
    const textbox = selectSelectedSearchInput([searchField({ tag: "div", type: "", role: "textbox", editable: true })]);
    expect(input).toEqual({ ok: true, index: 0 });
    expect(textbox).toEqual({ ok: true, index: 0 });
  });

  it("只在页面其他区域出现同名输入框时拒绝", async () => {
    const selected = selectSelectedSearchInput([searchField({ insideSearchRegion: false })]);
    expect(selected.ok).toBe(false);
    let clock = 0;
    const waited = await pollUntilSelectedSearchInput({
      now: () => clock,
      sleep: async (ms) => {
        clock += ms;
      },
      read: async () => [searchField({ insideSearchRegion: false })],
    });
    expect(waited.status).toBe("timeout");
    expect(waited.reason).toContain("搜索框等待超时");
  });

  it("只有 placeholder 匹配时拒绝", () => {
    const selected = selectSelectedSearchInput([searchField({ accessibleName: "", ariaLabel: "", placeholder: "搜索游戏或厂商" })]);
    expect(selected.ok).toBe(false);
    if (!selected.ok) expect(selected.status).toBe("absent");
  });

  it("搜索区域内有多个候选控件时拒绝并给出诊断", async () => {
    let reads = 0;
    const result = await pollUntilSelectedSearchInput({
      now: () => 0,
      sleep: async () => undefined,
      read: async () => {
        reads += 1;
        return [searchField(), searchField({ tag: "div", role: "textbox" })];
      },
    });
    expect(result.status).toBe("ambiguous");
    expect(result.reads).toBe(1);
    expect(reads).toBe(1);
    expect(result.reason).toContain("多个可访问名称是「搜索游戏或厂商」的输入控件");
  });

  it("8 秒内始终没有目标输入框时超时停止", async () => {
    let clock = 0;
    const result = await pollUntilSelectedSearchInput({
      now: () => clock,
      sleep: async (ms) => {
        clock += ms;
      },
      read: async () => [],
    });
    expect(result.status).toBe("timeout");
    expect(clock).toBeGreaterThanOrEqual(8_000);
    expect(result.reads).toBeGreaterThan(1);
    expect(result.reason).toContain("搜索框等待超时");
  });

  it("入口已点击且进入搜索页后，输入框失败仍保持 searchEntryClicked", async () => {
    const { run, calls } = harness({
      allowSearch: true,
      direct: { ok: false, reason: "没有卡片" },
      searchBox: {
        ok: false,
        reason: "搜索框等待超时，8 秒内没有在「搜索娱乐场」中找到唯一可见且名称为「搜索游戏或厂商」的输入框，未输入。",
        entryClicked: true,
        searchPageReached: true,
        searchInputStatus: "timeout",
      },
    });
    const result = await run;
    expect(result.ok).toBe(false);
    expect(result.searchEntryClicked).toBe(true);
    expect(result.searchPageReached).toBe(true);
    expect(result.searchInputStatus).toBe("timeout");
    expect(calls.load).toBe(0);
    expect(calls.marked).toEqual([]);
  });

  it("没有点击入口时 searchEntryClicked 为 false", async () => {
    const { run } = harness({
      allowSearch: true,
      direct: { ok: false, reason: "没有卡片" },
      searchBox: { ok: false, reason: "大厅没有可操作的「搜索游戏或厂商」入口，未进入 /casino/search，未输入。" },
    });
    const result = await run;
    expect(result.searchEntryClicked).toBe(false);
    expect(result.searchPageReached).toBe(false);
    expect(result.searchInputStatus).toBe("unavailable");
  });

  it("随机抽查仍按原来的搜索框判断", () => {
    const legacy = control({ type: "search" });
    expect(planLobbySearchOpen({ url: "https://betbus.example/casino/category/provider/PP", controls: [legacy] })).toEqual({ action: "use-input", trigger: "enter", index: 0 });
    expect(selectSelectedSearchInput([{ ...searchField(), ...legacy, accessibleName: "", insideSearchRegion: false }]).ok).toBe(false);
  });
});
