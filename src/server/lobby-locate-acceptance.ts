import path from "node:path";
import { ApiError } from "@/lib/errors";
import { artifactDir } from "@/lib/config";
import type { CatalogIdentity, SearchControlFacts, SearchInputStatus } from "@/lib/lobby-card-locate";
import { catalogSnapshotFile, loadGameCatalog, type GameCatalogFile } from "@/lib/game-list-sync";

export const SELECTED_LOCATE_GAME_ID = "2346203";
export const SEARCH_CLOSE_LABEL = "关闭搜索";
const EXPECTED_NAME = "Dragon Bonus Baccarat";
const EXPECTED_CODE = "bnadvanced";
const EXPECTED_VENDOR = "PP";

const FORBIDDEN_BODY_KEYS = ["gameId", "gameCode", "name", "vendor", "providerCode", "keyword", "url", "href", "page", "browser", "context", "browserContext", "startPath"];

export type AcceptancePage = {
  url: () => string;
  isClosed: () => boolean;
};

export type AcceptanceLocateRequest = {
  gameId: string;
  name: string;
  gameCode: string;
  vendor: string;
  providerName: string;
  href: string;
  allowLobbySearch: true;
};

export type AcceptanceLocateResult = {
  ok: boolean;
  href: string;
  diagnosis: string;
  finalUrl: string;
  searchEntryClicked?: boolean;
  searchPageReached?: boolean;
  searchInputStatus?: SearchInputStatus;
};

export type LocateAcceptanceReport = {
  ok: boolean;
  grantRef: string;
  pageFromAuthorizedSession: boolean;
  startUrl: string;
  directLocateRan: boolean;
  searchedImmediately: boolean;
  revealCatalogPageCalled: false;
  categoryLinkClicked: false;
  searchEntryClicked: boolean;
  searchPageReached: boolean;
  searchInputStatus: SearchInputStatus;
  finalUrl: string;
  inputRecognized: boolean;
  cardFound: boolean;
  gameId: string;
  name: string;
  href: string;
  providerCode: string;
  vendorSource: string;
  snapshotMatched: boolean;
  chooseLobbyCardPassed: boolean | null;
  stopStage: "environment" | "auth" | "grant" | "precondition" | "catalog" | "returned";
  diagnosis: string;
};

type SnapshotIdentity = CatalogIdentity & { gameCode: string };

type ForbiddenHooks = {
  revealCatalogPage?: () => unknown;
  clickAndJudge?: () => unknown;
  observeSampleGame?: () => unknown;
  createTask?: () => unknown;
  writeDatabase?: () => unknown;
  closeBrowser?: () => unknown;
  navigate?: (url: string) => unknown;
};

export function maskGrantId(grantId: string) {
  if (grantId.length < 8) return "已隐藏";
  return `${grantId.slice(0, 4)}…${grantId.slice(-4)}`;
}

export function hostCatalogFile(origin: string) {
  const host = new URL(origin).host;
  return path.join(artifactDir(), "game-catalogs", host, "games.json");
}

export function snapshotIdentity(file: GameCatalogFile | null): SnapshotIdentity | null {
  const game = file?.games.find((item) => item.gameId === SELECTED_LOCATE_GAME_ID);
  if (!game) return null;
  const providerName = file?.providers.find((item) => item.providerCode === game.providerCode)?.providerName || "";
  return { gameId: game.gameId, name: game.name, providerCode: game.providerCode, providerName, gameCode: game.gameCode };
}

export async function loadSelectedSnapshot(origin: string, environmentId: string, preview: unknown): Promise<SnapshotIdentity | null> {
  const snapshotId = preview && typeof preview === "object" && "snapshotId" in preview ? String((preview as { snapshotId?: string }).snapshotId || "") : "";
  let file: GameCatalogFile | null = null;
  if (snapshotId) {
    try {
      file = await loadGameCatalog(catalogSnapshotFile(environmentId, snapshotId));
    } catch {
      file = null;
    }
  }
  if (!file) file = await loadGameCatalog(hostCatalogFile(origin));
  return snapshotIdentity(file);
}

export function interpretLocateResult(result: AcceptanceLocateResult) {
  const diagnosis = result.diagnosis || "";
  const searchedImmediately = diagnosis.includes("直接定位失败") && diagnosis.includes("已启用大厅搜索");
  const vendorSource = diagnosis.includes("厂商来源 链接查询参数")
    ? "href_query"
    : diagnosis.includes("厂商来源 卡片属性 data-game-vendor")
      ? "dom_attribute:data-game-vendor"
      : diagnosis.includes("厂商来源 卡片属性 data-vendor")
        ? "dom_attribute:data-vendor"
        : diagnosis.includes("厂商来源 卡片文字")
          ? "dom_text"
          : diagnosis.includes("厂商来源 目录快照")
            ? "catalog_snapshot"
            : "";
  const chosen = diagnosis.match(/选定 (.+?) \/ (.+?) \/ (.+?)。/);
  return {
    searchedImmediately,
    searchEntryClicked: result.searchEntryClicked === true,
    searchPageReached: result.searchPageReached === true,
    searchInputStatus: result.searchInputStatus ?? "",
    inputRecognized: diagnosis.includes("触发方式 输入后等待结果"),
    cardFound: result.ok,
    gameId: chosen?.[2] || "",
    name: chosen?.[1] || "",
    href: result.href,
    providerCode: chosen?.[3] || "",
    vendorSource,
    chooseLobbyCardPassed: searchedImmediately ? result.ok && vendorSource !== "" : null,
  };
}

function blank(grantRef: string, stopStage: LocateAcceptanceReport["stopStage"], diagnosis: string, extra?: Partial<LocateAcceptanceReport>): LocateAcceptanceReport {
  return {
    ok: false,
    grantRef,
    pageFromAuthorizedSession: false,
    startUrl: "",
    directLocateRan: false,
    searchedImmediately: false,
    revealCatalogPageCalled: false,
    categoryLinkClicked: false,
    searchEntryClicked: false,
    searchPageReached: false,
    searchInputStatus: "",
    finalUrl: "",
    inputRecognized: false,
    cardFound: false,
    gameId: "",
    name: "",
    href: "",
    providerCode: "",
    vendorSource: "",
    snapshotMatched: false,
    chooseLobbyCardPassed: null,
    stopStage,
    diagnosis,
    ...extra,
  };
}

function rejectForeignInput(body: unknown) {
  if (!body || typeof body !== "object" || Array.isArray(body)) return;
  const keys = Object.keys(body as Record<string, unknown>);
  if (keys.some((key) => FORBIDDEN_BODY_KEYS.includes(key))) {
    throw new ApiError(400, "验收入口不接受页面、浏览器或游戏参数");
  }
}

export function pageLocation(url: string) {
  const parsed = new URL(url);
  const pathname = parsed.pathname.replace(/\/+$/, "") || "/";
  return { origin: parsed.origin, pathname };
}

function tidy(value: string) {
  return value.replace(/\s+/g, " ").trim();
}

export type SearchCloseFacts = Pick<SearchControlFacts, "tag" | "role" | "text" | "ariaLabel" | "href" | "disabled" | "visible">;

export function planSearchClose(controls: SearchCloseFacts[]): { ok: true; index: number } | { ok: false; reason: string } {
  const matches = controls.flatMap((control, index) => {
    if (!control.visible || control.disabled) return [];
    const tag = tidy(control.tag).toLowerCase();
    const role = tidy(control.role).toLowerCase();
    const text = tidy(control.text);
    const aria = tidy(control.ariaLabel);
    if (text !== SEARCH_CLOSE_LABEL && aria !== SEARCH_CLOSE_LABEL) return [];
    if (tag !== "button" && tag !== "a" && role !== "button") return [];
    if (/\/game\/|下注|旋转/.test(`${text} ${aria} ${control.href}`)) return [];
    return [index];
  });
  if (matches.length !== 1) return { ok: false, reason: "无法准确识别搜索页关闭按钮，未点击。" };
  return { ok: true, index: matches[0] };
}

export async function returnFromCasinoSearch(input: {
  nodeEnv: string;
  userId: string;
  grantId: string;
  loadGrant: (grantId: string) => Promise<{ id: string; userId: string; origin: string; status: string; projectId: string } | null>;
  assertMember: (projectId: string) => Promise<void>;
  pageAuth: (grantId: string) => "unknown" | "present" | "challenge" | "logged-out";
  attach: (grantId: string, origin: string) => Promise<{ page: AcceptancePage | null; release: () => Promise<void>; reason: string }>;
  closeSearch: (page: AcceptancePage) => Promise<{ ok: true; finalUrl: string; clicked: true } | { ok: false; reason: string; finalUrl: string; clicked: boolean }>;
}): Promise<LocateAcceptanceReport & { pageAuth: "unknown" | "present" | "challenge" | "logged-out"; clickedClose: boolean }> {
  const grantRef = maskGrantId(input.grantId);
  const pageAuth = input.pageAuth(input.grantId);
  if (input.nodeEnv !== "development") throw new ApiError(403, "定位验收入口只在开发环境可用");
  if (!input.userId) throw new ApiError(401, "请先登录");
  const grant = await input.loadGrant(input.grantId);
  if (!grant || grant.userId !== input.userId) throw new ApiError(404, "登录授权不存在");
  await input.assertMember(grant.projectId);
  if (grant.status !== "AUTHORIZED") throw new ApiError(400, "登录还没授权完成");
  const attached = await input.attach(grant.id, grant.origin);
  try {
    if (attached.reason !== "owned" || !attached.page || attached.page.isClosed()) {
      return { ...blank(grantRef, "precondition", "原授权页面不在当前进程，未点击关闭按钮，也没有新建浏览器。"), pageAuth, clickedClose: false };
    }
    const startUrl = attached.page.url();
    let location: { origin: string; pathname: string };
    try {
      location = pageLocation(startUrl);
    } catch {
      return { ...blank(grantRef, "precondition", "原授权页面地址无法读取，未点击。", { pageFromAuthorizedSession: true, startUrl }), pageAuth, clickedClose: false };
    }
    if (location.origin !== grant.origin) {
      return { ...blank(grantRef, "precondition", "原授权页面已经离开授权站点，未点击。", { pageFromAuthorizedSession: true, startUrl, finalUrl: startUrl }), pageAuth, clickedClose: false };
    }
    if (location.pathname === "/casino") {
      return {
        ...blank(grantRef, "returned", "当前已经在 /casino，没有点击关闭按钮。", { ok: true, pageFromAuthorizedSession: true, startUrl, finalUrl: startUrl }),
        pageAuth,
        clickedClose: false,
      };
    }
    if (location.pathname !== "/casino/search") {
      return { ...blank(grantRef, "precondition", `当前在 ${location.pathname}，不是搜索页，未点击。`, { pageFromAuthorizedSession: true, startUrl, finalUrl: startUrl }), pageAuth, clickedClose: false };
    }
    const closed = await input.closeSearch(attached.page);
    const finalUrl = closed.finalUrl || attached.page.url();
    let back = { origin: "", pathname: "" };
    try {
      back = pageLocation(finalUrl);
    } catch {
      back = { origin: "", pathname: "" };
    }
    const home = closed.ok && back.origin === grant.origin && back.pathname === "/casino";
    return {
      ...blank(grantRef, home ? "returned" : "precondition", home ? "已点击搜索页关闭按钮，页面回到 /casino。" : ("reason" in closed ? closed.reason : "点击关闭后没有回到 /casino，已停止。"), {
        ok: home,
        pageFromAuthorizedSession: true,
        startUrl,
        finalUrl,
      }),
      pageAuth,
      clickedClose: closed.clicked,
    };
  } finally {
    await attached.release();
  }
}

function casinoHome(url: string) {
  try {
    const pathname = new URL(url).pathname.replace(/\/+$/, "") || "/";
    return pathname === "/casino";
  } catch {
    return false;
  }
}

export async function runSelectedLocateAcceptance(input: {
  nodeEnv: string;
  userId: string;
  grantId: string;
  body: unknown;
  hooks?: ForbiddenHooks;
  loadGrant: (grantId: string) => Promise<{ id: string; userId: string; origin: string; status: string; projectId: string; environmentId: string; preview: unknown } | null>;
  assertMember: (projectId: string) => Promise<void>;
  pageAuth: (grantId: string) => "unknown" | "present" | "challenge" | "logged-out";
  attach: (grantId: string, origin: string) => Promise<{ page: AcceptancePage | null; release: () => Promise<void>; reason: string }>;
  loadIdentity: (origin: string, environmentId: string, preview: unknown) => Promise<SnapshotIdentity | null>;
  locate: (page: AcceptancePage, request: AcceptanceLocateRequest) => Promise<AcceptanceLocateResult>;
}): Promise<LocateAcceptanceReport> {
  void input.hooks;
  const grantRef = maskGrantId(input.grantId);
  if (input.nodeEnv !== "development") throw new ApiError(403, "定位验收入口只在开发环境可用");
  if (!input.userId) throw new ApiError(401, "请先登录");
  rejectForeignInput(input.body);
  const grant = await input.loadGrant(input.grantId);
  if (!grant || grant.userId !== input.userId) throw new ApiError(404, "登录授权不存在");
  await input.assertMember(grant.projectId);
  if (grant.status !== "AUTHORIZED") throw new ApiError(400, "登录还没授权完成");
  const attached = await input.attach(grant.id, grant.origin);
  try {
    if (attached.reason !== "owned" || !attached.page || attached.page.isClosed()) {
      return blank(grantRef, "precondition", "原授权页面不在当前进程，未执行定位，也没有新建浏览器。", { pageFromAuthorizedSession: false });
    }
    const startUrl = attached.page.url();
    const owned = { pageFromAuthorizedSession: true, startUrl, finalUrl: startUrl };
    if (input.pageAuth(grant.id) !== "present") {
      return blank(grantRef, "precondition", "无法确认原授权页面仍处于登录状态，未执行定位，也没有导航。", owned);
    }
    if (!casinoHome(startUrl)) {
      const where = startUrl.includes("/casino/search") ? "当前停在 /casino/search" : "当前不在 /casino";
      return blank(grantRef, "precondition", `${where}，未执行定位，也没有导航。`, owned);
    }
    const identity = await input.loadIdentity(grant.origin, grant.environmentId, grant.preview);
    if (!identity || identity.gameId !== SELECTED_LOCATE_GAME_ID || identity.name !== EXPECTED_NAME || identity.gameCode !== EXPECTED_CODE || identity.providerCode !== EXPECTED_VENDOR) {
      return blank(grantRef, "catalog", "目录快照与固定目标不一致，未执行定位。", { ...owned, snapshotMatched: false });
    }
    const located = await input.locate(attached.page, {
      gameId: identity.gameId,
      name: identity.name,
      gameCode: identity.gameCode,
      vendor: identity.providerCode,
      providerName: identity.providerName || "",
      href: "",
      allowLobbySearch: true,
    });
    const read = interpretLocateResult(located);
    return {
      ok: located.ok,
      grantRef,
      pageFromAuthorizedSession: true,
      startUrl,
      directLocateRan: true,
      searchedImmediately: read.searchedImmediately,
      revealCatalogPageCalled: false,
      categoryLinkClicked: false,
      searchEntryClicked: read.searchEntryClicked,
      searchPageReached: read.searchPageReached,
      searchInputStatus: read.searchInputStatus,
      finalUrl: located.finalUrl || attached.page.url(),
      inputRecognized: read.inputRecognized,
      cardFound: read.cardFound,
      gameId: read.gameId,
      name: read.name,
      href: read.href,
      providerCode: read.providerCode,
      vendorSource: read.vendorSource,
      snapshotMatched: true,
      chooseLobbyCardPassed: read.chooseLobbyCardPassed,
      stopStage: "returned",
      diagnosis: located.diagnosis,
    };
  } finally {
    await attached.release();
  }
}
