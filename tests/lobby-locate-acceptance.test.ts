import { describe, expect, it } from "vitest";
import { ApiError } from "@/lib/errors";
import { formatLocateDiagnosis, type LocateDiagnosis } from "@/lib/lobby-card-locate";
import { interpretLocateResult, maskGrantId, planSearchClose, returnFromCasinoSearch, runSelectedLocateAcceptance, type AcceptanceLocateRequest, type AcceptanceLocateResult } from "@/server/lobby-locate-acceptance";

const grant = {
  id: "cmw8grant1234abcd",
  userId: "user-1",
  origin: "https://betbus.example",
  status: "AUTHORIZED",
  projectId: "project-1",
  environmentId: "env-1",
  preview: null,
};

const identity = {
  gameId: "2346203",
  name: "Dragon Bonus Baccarat",
  providerCode: "PP",
  providerName: "PragmaticPlay",
  gameCode: "bnadvanced",
};

function diagnosis(patch: Partial<LocateDiagnosis>) {
  return formatLocateDiagnosis({
    catalogUrl: "/casino",
    directOk: false,
    directCardCount: 8,
    directFoundGameId: false,
    searchUsed: true,
    keyword: "Dragon Bonus Baccarat",
    trigger: "input",
    resultsLoaded: "loaded",
    resultCount: 1,
    resultHasGameId: true,
    chosenName: "Dragon Bonus Baccarat",
    chosenGameId: "2346203",
    chosenVendor: "PP",
    chosenVendorOrigin: "href_query",
    stage: "大厅搜索",
    reason: "搜索结果已按 gameId、名称核对，厂商来自链接查询参数 providerCode，并与目录快照一致，只标记这一张卡片。",
    ...patch,
  });
}

function run(input?: {
  nodeEnv?: string;
  userId?: string;
  body?: unknown;
  grant?: typeof grant | null;
  member?: boolean;
  url?: string;
  auth?: "unknown" | "present" | "challenge" | "logged-out";
  reason?: string;
  page?: null;
  identity?: typeof identity | null;
  locate?: (request: AcceptanceLocateRequest) => Promise<AcceptanceLocateResult>;
}) {
  const calls = {
    loadGrant: 0,
    member: 0,
    attach: 0,
    release: 0,
    locate: 0,
    closed: false,
    reveal: 0,
    clickAndJudge: 0,
    observeSampleGame: 0,
    createTask: 0,
    writeDatabase: 0,
    closeBrowser: 0,
    navigate: 0,
    request: null as AcceptanceLocateRequest | null,
  };
  let url = input?.url ?? "https://betbus.example/casino";
  const report = runSelectedLocateAcceptance({
    nodeEnv: input?.nodeEnv ?? "development",
    userId: input?.userId ?? "user-1",
    grantId: grant.id,
    body: input?.body ?? {},
    hooks: {
      revealCatalogPage: () => { calls.reveal += 1; },
      clickAndJudge: () => { calls.clickAndJudge += 1; },
      observeSampleGame: () => { calls.observeSampleGame += 1; },
      createTask: () => { calls.createTask += 1; },
      writeDatabase: () => { calls.writeDatabase += 1; },
      closeBrowser: () => { calls.closeBrowser += 1; calls.closed = true; },
      navigate: () => { calls.navigate += 1; },
    },
    loadGrant: async () => {
      calls.loadGrant += 1;
      return input && "grant" in input ? input.grant ?? null : grant;
    },
    assertMember: async () => {
      calls.member += 1;
      if (input?.member === false) throw new ApiError(403, "无权访问该项目");
    },
    pageAuth: () => input?.auth ?? "present",
    attach: async () => {
      calls.attach += 1;
      return {
        page: input?.page === null ? null : { url: () => url, isClosed: () => calls.closed },
        release: async () => { calls.release += 1; },
        reason: input?.reason ?? "owned",
      };
    },
    loadIdentity: async () => input && "identity" in input ? input.identity ?? null : identity,
    locate: async (_page, request) => {
      calls.locate += 1;
      calls.request = request;
      if (input?.locate) return input.locate(request);
      url = "https://betbus.example/casino/search";
      return {
        ok: true,
        href: "/casino/game/2346203-dragon-bonus-baccarat",
        diagnosis: diagnosis({}),
        finalUrl: url,
        searchEntryClicked: true,
        searchPageReached: true,
        searchInputStatus: "ready",
      };
    },
  });
  return { report, calls };
}

describe("selected locate acceptance", () => {
  it("development 环境允许调用，并在身份校验后返回", async () => {
    const { report, calls } = run();
    const result = await report;
    expect(result.ok).toBe(true);
    expect(result.stopStage).toBe("returned");
    expect(result.grantRef).toBe(maskGrantId(grant.id));
    expect(result.pageFromAuthorizedSession).toBe(true);
    expect(result.startUrl).toBe("https://betbus.example/casino");
    expect(result.directLocateRan).toBe(true);
    expect(result.searchedImmediately).toBe(true);
    expect(result.searchEntryClicked).toBe(true);
    expect(result.searchPageReached).toBe(true);
    expect(result.searchInputStatus).toBe("ready");
    expect(result.finalUrl).toBe("https://betbus.example/casino/search");
    expect(result.inputRecognized).toBe(true);
    expect(result.cardFound).toBe(true);
    expect(result.gameId).toBe("2346203");
    expect(result.name).toBe("Dragon Bonus Baccarat");
    expect(result.href).toBe("/casino/game/2346203-dragon-bonus-baccarat");
    expect(result.providerCode).toBe("PP");
    expect(result.vendorSource).toBe("href_query");
    expect(result.snapshotMatched).toBe(true);
    expect(result.chooseLobbyCardPassed).toBe(true);
    expect(calls.request).toMatchObject({ gameId: "2346203", name: "Dragon Bonus Baccarat", gameCode: "bnadvanced", vendor: "PP", href: "", allowLobbySearch: true });
    expect(calls.locate).toBe(1);
    expect(calls.release).toBe(1);
    expect(calls.closed).toBe(false);
    expect(calls.reveal).toBe(0);
    expect(calls.clickAndJudge).toBe(0);
    expect(calls.observeSampleGame).toBe(0);
    expect(calls.createTask).toBe(0);
    expect(calls.writeDatabase).toBe(0);
    expect(calls.closeBrowser).toBe(0);
    expect(calls.navigate).toBe(0);
    expect(result.revealCatalogPageCalled).toBe(false);
    expect(result.categoryLinkClicked).toBe(false);
  });

  it("production 环境拒绝调用", async () => {
    const { report, calls } = run({ nodeEnv: "production" });
    await expect(report).rejects.toMatchObject({ status: 403 });
    expect(calls.loadGrant).toBe(0);
    expect(calls.locate).toBe(0);
  });

  it("未认证用户拒绝调用", async () => {
    const { report, calls } = run({ userId: "" });
    await expect(report).rejects.toMatchObject({ status: 401 });
    expect(calls.loadGrant).toBe(0);
    expect(calls.locate).toBe(0);
  });

  it("无权使用 grantId 的用户拒绝调用", async () => {
    const { report, calls } = run({ grant: { ...grant, userId: "other-user" } });
    await expect(report).rejects.toMatchObject({ status: 404 });
    expect(calls.locate).toBe(0);
    expect(calls.attach).toBe(0);
    expect(calls.writeDatabase).toBe(0);
    expect(calls.createTask).toBe(0);
  });

  it("项目成员权限不足时拒绝调用", async () => {
    const { report, calls } = run({ member: false });
    await expect(report).rejects.toMatchObject({ status: 403 });
    expect(calls.locate).toBe(0);
    expect(calls.createTask).toBe(0);
  });

  it("当前 URL 不是 /casino 时拒绝执行，且不导航", async () => {
    const { report, calls } = run({ url: "https://betbus.example/casino/search" });
    const result = await report;
    expect(result.ok).toBe(false);
    expect(result.stopStage).toBe("precondition");
    expect(result.diagnosis).toContain("/casino/search");
    expect(result.diagnosis).toContain("没有导航");
    expect(result.finalUrl).toBe("https://betbus.example/casino/search");
    expect(calls.locate).toBe(0);
    expect(calls.navigate).toBe(0);
    expect(calls.release).toBe(1);
    expect(calls.closed).toBe(false);
    expect(calls.closeBrowser).toBe(0);
    expect(calls.createTask).toBe(0);
    expect(calls.writeDatabase).toBe(0);
  });

  it("不接受外部传入的游戏或页面参数", async () => {
    const { report, calls } = run({ body: { gameId: "1", url: "/casino/game/1" } });
    await expect(report).rejects.toMatchObject({ status: 400 });
    expect(calls.loadGrant).toBe(0);
    expect(calls.locate).toBe(0);
  });

  it("搜索页只点击关闭按钮，回到 /casino 后才算完成", async () => {
    let url = "https://betbus.example/casino/search";
    const clicks: string[] = [];
    const result = await returnFromCasinoSearch({
      nodeEnv: "development",
      userId: grant.userId,
      grantId: grant.id,
      loadGrant: async () => grant,
      assertMember: async () => undefined,
      pageAuth: () => "present",
      attach: async () => ({
        page: { url: () => url, isClosed: () => false },
        release: async () => undefined,
        reason: "owned",
      }),
      closeSearch: async (page) => {
        clicks.push(page.url());
        url = "https://betbus.example/casino";
        return { ok: true, finalUrl: url, clicked: true };
      },
    });
    expect(result.ok).toBe(true);
    expect(result.clickedClose).toBe(true);
    expect(result.startUrl).toBe("https://betbus.example/casino/search");
    expect(result.finalUrl).toBe("https://betbus.example/casino");
    expect(clicks).toEqual(["https://betbus.example/casino/search"]);
    expect(planSearchClose([
      { tag: "a", role: "", text: "Dragon Bonus Baccarat", ariaLabel: "", href: "/casino/game/2346203-dragon-bonus-baccarat", disabled: false, visible: true },
      { tag: "button", role: "", text: "", ariaLabel: "清除搜索", href: "", disabled: false, visible: true },
      { tag: "button", role: "", text: "", ariaLabel: "关闭搜索", href: "", disabled: false, visible: true },
    ])).toEqual({ ok: true, index: 2 });
  });

  it("关闭按钮不唯一或点击后没有回到大厅时停止", async () => {
    expect(planSearchClose([
      { tag: "button", role: "", text: "", ariaLabel: "关闭搜索", href: "", disabled: false, visible: true },
      { tag: "a", role: "", text: "关闭搜索", ariaLabel: "", href: "/casino", disabled: false, visible: true },
    ]).ok).toBe(false);
    let url = "https://betbus.example/casino/search";
    const stayed = await returnFromCasinoSearch({
      nodeEnv: "development",
      userId: grant.userId,
      grantId: grant.id,
      loadGrant: async () => grant,
      assertMember: async () => undefined,
      pageAuth: () => "present",
      attach: async () => ({ page: { url: () => url, isClosed: () => false }, release: async () => undefined, reason: "owned" }),
      closeSearch: async () => ({ ok: false, reason: "点击关闭后页面仍是 /casino/search，已停止。", finalUrl: url, clicked: true }),
    });
    expect(stayed.ok).toBe(false);
    expect(stayed.stopStage).toBe("precondition");
    expect(stayed.finalUrl).toContain("/casino/search");
  });

  it("目录快照不一致时不执行定位", async () => {
    const { report, calls } = run({ identity: { ...identity, providerCode: "EVO" } });
    const result = await report;
    expect(result.ok).toBe(false);
    expect(result.stopStage).toBe("catalog");
    expect(result.snapshotMatched).toBe(false);
    expect(calls.locate).toBe(0);
    expect(calls.navigate).toBe(0);
    expect(calls.release).toBe(1);
  });

  it("入口已点击并进入搜索页后，输入框识别失败仍记为已点击", async () => {
    const { report } = run({
      locate: async () => ({
        ok: false,
        href: "",
        diagnosis: "目录 /casino。直接定位失败。已启用大厅搜索。搜索页没有可操作的「搜索游戏或厂商」输入框，未输入。",
        finalUrl: "https://betbus.example/casino/search",
        searchEntryClicked: true,
        searchPageReached: true,
        searchInputStatus: "timeout",
      }),
    });
    const result = await report;
    expect(result.searchEntryClicked).toBe(true);
    expect(result.searchPageReached).toBe(true);
    expect(result.searchInputStatus).toBe("timeout");
    expect(result.inputRecognized).toBe(false);
  });

  it("没有点击入口时不根据诊断文本推断已点击", async () => {
    const shown = interpretLocateResult({
      ok: false,
      href: "",
      diagnosis: "目录 /casino。直接定位失败。已启用大厅搜索。触发方式 输入后等待结果。",
      finalUrl: "https://betbus.example/casino",
    });
    expect(shown.searchEntryClicked).toBe(false);
    expect(shown.searchPageReached).toBe(false);
    expect(shown.searchInputStatus).toBe("");
  });
});
