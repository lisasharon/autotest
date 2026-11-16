export const GAME_PAGE_STATE_KEY = "autotest-game-check-page";

export type GamePageTab = "check" | "catalog" | "rules" | "history";
export type GameTeachingView = "idle" | "observing" | "finished";

export type GameListQuery = { page: number; pageSize: number; q: string; status: string };
export type RequestListQuery = {
  page: number;
  pageSize: number;
  purpose: string;
  includeStatic: boolean;
  includeSensitive: boolean;
  includeMarketing: boolean;
  method: string;
  statusCode: string;
  host: string;
  path: string;
  originClass: string;
};

export type GamePageState = {
  projectId: string;
  environmentId: string;
  startPath: string;
  tab: GamePageTab;
  perVendor: string;
  launchTimeoutSec: string;
  recheckFailed: boolean;
  skipPassed: boolean;
  startedId: string;
  selectedRecordId: string;
  compareRecordId: string;
  teaching: GameTeachingView;
  gameQuery: GameListQuery;
  requestQuery: RequestListQuery;
};

export function defaultGameListQuery(): GameListQuery {
  return { page: 1, pageSize: 10, q: "", status: "" };
}

export function defaultRequestListQuery(): RequestListQuery {
  return { page: 1, pageSize: 10, purpose: "", includeStatic: false, includeSensitive: false, includeMarketing: false, method: "", statusCode: "", host: "", path: "", originClass: "" };
}

export function emptyGamePageState(): GamePageState {
  return {
    projectId: "",
    environmentId: "",
    startPath: "/casino",
    tab: "check",
    perVendor: "10",
    launchTimeoutSec: "60",
    recheckFailed: false,
    skipPassed: true,
    startedId: "",
    selectedRecordId: "",
    compareRecordId: "",
    teaching: "idle",
    gameQuery: defaultGameListQuery(),
    requestQuery: defaultRequestListQuery(),
  };
}

function text(value: unknown, max: number) {
  return typeof value === "string" ? value.slice(0, max) : "";
}

function pageNumber(value: unknown, fallback: number) {
  const parsed = Number(value);
  return Number.isFinite(parsed) && parsed > 0 ? Math.min(500, Math.floor(parsed)) : fallback;
}

export function parseGamePageState(raw: string | null): GamePageState | null {
  if (!raw) return null;
  try {
    const parsed = JSON.parse(raw) as Partial<GamePageState>;
    const tab = parsed.tab === "catalog" || parsed.tab === "rules" || parsed.tab === "history" || parsed.tab === "check" ? parsed.tab : "check";
    const teaching = parsed.teaching === "observing" || parsed.teaching === "finished" || parsed.teaching === "idle" ? parsed.teaching : "idle";
    const games = parsed.gameQuery && typeof parsed.gameQuery === "object" ? parsed.gameQuery : defaultGameListQuery();
    const requests = parsed.requestQuery && typeof parsed.requestQuery === "object" ? parsed.requestQuery : defaultRequestListQuery();
    return {
      projectId: text(parsed.projectId, 80),
      environmentId: text(parsed.environmentId, 80),
      startPath: text(parsed.startPath, 180) || "/casino",
      tab,
      perVendor: text(parsed.perVendor, 3) || "10",
      launchTimeoutSec: text(parsed.launchTimeoutSec, 3) || "60",
      recheckFailed: parsed.recheckFailed === true,
      skipPassed: parsed.skipPassed !== false,
      startedId: text(parsed.startedId, 80),
      selectedRecordId: text(parsed.selectedRecordId, 80),
      compareRecordId: text(parsed.compareRecordId, 80),
      teaching,
      gameQuery: {
        page: pageNumber(games.page, 1),
        pageSize: pageNumber(games.pageSize, 10),
        q: text(games.q, 80),
        status: text(games.status, 40),
      },
      requestQuery: {
        page: pageNumber(requests.page, 1),
        pageSize: pageNumber(requests.pageSize, 10),
        purpose: text(requests.purpose, 40),
        includeStatic: requests.includeStatic === true,
        includeSensitive: requests.includeSensitive === true,
        includeMarketing: requests.includeMarketing === true,
        method: text(requests.method, 12),
        statusCode: text(requests.statusCode, 8),
        host: text(requests.host, 120),
        path: text(requests.path, 180),
        originClass: text(requests.originClass, 40),
      },
    };
  } catch {
    return null;
  }
}

export function readGamePageState() {
  try {
    return parseGamePageState(sessionStorage.getItem(GAME_PAGE_STATE_KEY));
  } catch {
    return null;
  }
}

export function rememberBrowserScope(projectId: string, environmentId: string) {
  const current = readGamePageState() || emptyGamePageState();
  if (current.projectId === projectId && current.environmentId === environmentId) return;
  writeGamePageState({ ...current, projectId, environmentId });
}

export function writeGamePageState(state: GamePageState) {
  try {
    sessionStorage.setItem(GAME_PAGE_STATE_KEY, JSON.stringify(state));
  } catch {
    /* 浏览器不允许写入时，当前页仍可使用 */
  }
}
