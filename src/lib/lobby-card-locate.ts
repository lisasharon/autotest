export type VendorOrigin =
  | ""
  | "dom_attribute:data-game-vendor"
  | "dom_attribute:data-vendor"
  | "dom_text"
  | "href_query"
  | "catalog_snapshot";

export type LobbySearchCard = {
  gameId: string;
  gameCode?: string;
  name: string;
  vendor: string;
  href: string;
  vendorOrigin: VendorOrigin;
};

export type RawLobbyNode = {
  dataGameId: string;
  dataGameName: string;
  dataGameVendor: string;
  dataVendor: string;
  href: string;
  alt: string;
  text: string;
};

export type SearchControlFacts = {
  tag: string;
  type: string;
  role: string;
  text: string;
  ariaLabel: string;
  href: string;
  disabled: boolean;
  readOnly: boolean;
  visible: boolean;
  insideSearchRole: boolean;
};

export type CatalogIdentity = {
  gameId: string;
  name: string;
  gameCode?: string;
  providerCode: string;
  providerName?: string;
};

export const SEARCH_RESULT_TIMEOUT_MS = 20_000;
export const SEARCH_RESULT_POLL_MS = 400;
export const SEARCH_INPUT_TIMEOUT_MS = 8_000;
export const SEARCH_INPUT_POLL_MS = 200;

export type LobbySearchTrigger = "submit-button" | "enter" | "input";

export const LOBBY_SEARCH_LABEL = "搜索游戏或厂商";
export const LOBBY_SEARCH_REGION_LABEL = "搜索娱乐场";
export const LOBBY_SEARCH_PATH = "/casino/search";

export type LobbySearchMode = "selected" | "vendor";

export type SearchInputStatus = "" | "ready" | "timeout" | "ambiguous" | "unavailable";

export type SelectedSearchControl = SearchControlFacts & {
  accessibleName: string;
  placeholder: string;
  insideSearchRegion: boolean;
  editable: boolean;
};

export type SearchLoadStatus = "loaded" | "empty" | "timeout" | "pending";

export type LocateDiagnosis = {
  catalogUrl: string;
  directOk: boolean;
  directCardCount: number;
  directFoundGameId: boolean;
  searchUsed: boolean;
  keyword: string;
  trigger: "" | LobbySearchTrigger;
  resultsLoaded: "not-run" | "loaded" | "empty" | "timeout" | "unavailable";
  resultCount: number;
  resultHasGameId: boolean;
  chosenName: string;
  chosenGameId: string;
  chosenVendor: string;
  chosenVendorOrigin: VendorOrigin;
  stage: string;
  reason: string;
};

export type SearchWaitEvent =
  | { at: number; kind: "response"; totalRecord: number; ids: string[] }
  | { at: number; kind: "dom"; cards: LobbySearchCard[] };

const blankDiagnosis = (catalogUrl: string, keyword: string): LocateDiagnosis => ({
  catalogUrl,
  directOk: false,
  directCardCount: 0,
  directFoundGameId: false,
  searchUsed: false,
  keyword,
  trigger: "",
  resultsLoaded: "not-run",
  resultCount: 0,
  resultHasGameId: false,
  chosenName: "",
  chosenGameId: "",
  chosenVendor: "",
  chosenVendorOrigin: "",
  stage: "直接定位",
  reason: "",
});

function tidy(value: string) {
  return value.replace(/\s+/g, " ").trim();
}

function vendorKey(value: string) {
  return tidy(value).replace(/\s+/g, "").toLowerCase();
}

function domVendorAgrees(domVendor: string, catalog: CatalogIdentity) {
  const value = vendorKey(domVendor);
  if (!value) return "absent" as const;
  const trusted = [catalog.providerCode, catalog.providerName || ""].map(vendorKey).filter(Boolean);
  return trusted.includes(value) ? "match" as const : "conflict" as const;
}

export function chooseLobbyCard(cards: LobbySearchCard[], target: { gameId: string; name: string; vendor: string }, catalog: CatalogIdentity | null): { ok: true; card: LobbySearchCard; vendorSource: VendorOrigin } | { ok: false; reason: string } {
  const gameId = tidy(target.gameId);
  const name = tidy(target.name);
  const vendor = tidy(target.vendor);
  if (!gameId) return { ok: false, reason: "目标没有 gameId，未点击。" };
  if (!name) return { ok: false, reason: "目标没有游戏名称，未点击。" };
  if (!catalog || tidy(catalog.gameId) !== gameId) return { ok: false, reason: "目录快照中找不到目标游戏，未点击。" };
  if (tidy(catalog.name) !== name || tidy(catalog.providerCode) !== vendor) return { ok: false, reason: "目录快照与目标游戏不一致，未点击。" };
  const sameId = cards.filter((card) => tidy(card.gameId) === gameId);
  if (sameId.length === 0) return { ok: false, reason: "搜索结果没有目标 gameId，未点击。" };
  const named = sameId.filter((card) => tidy(card.name) === name);
  if (named.length === 0) return { ok: false, reason: "搜索结果名称与目标不一致，未点击。" };
  const usable = named.filter((card) => domVendorAgrees(card.vendor, catalog) !== "conflict");
  if (usable.length === 0) return { ok: false, reason: "搜索结果厂商与目录快照冲突，未点击。" };
  const expectedCode = tidy(catalog.gameCode || "");
  const coded = expectedCode ? usable.filter((card) => tidy(card.gameCode || "") === expectedCode) : usable;
  if (coded.length === 0) return { ok: false, reason: "搜索结果 gameCode 与目录快照不一致，未点击。" };
  const card = coded[0];
  const vendorSource: VendorOrigin = tidy(card.vendor) ? card.vendorOrigin : "catalog_snapshot";
  return { ok: true, card, vendorSource };
}

export function lobbyCardKey(card: LobbySearchCard) {
  return `${tidy(card.gameId)}|${tidy(card.gameCode || "")}|${tidy(card.name)}|${tidy(card.vendor)}|${card.vendorOrigin}|${card.href}`;
}

export function isCasinoSearchPath(urlOrPath: string) {
  const raw = tidy(urlOrPath);
  let path = raw;
  try {
    if (/^[a-z][a-z0-9+.-]*:/i.test(raw)) path = new URL(raw).pathname;
  } catch {
    path = raw;
  }
  path = path.split("?")[0].split("#")[0].replace(/\/+$/, "") || "/";
  return path === LOBBY_SEARCH_PATH;
}

export function classifyLobbySearchControl(control: SearchControlFacts) {
  if (!control.visible || control.disabled) return "ignore" as const;
  const tag = tidy(control.tag).toLowerCase();
  const type = tidy(control.type).toLowerCase();
  const role = tidy(control.role).toLowerCase();
  const text = tidy(control.text);
  const aria = tidy(control.ariaLabel);
  const field = tag === "input" || tag === "textarea" || role === "searchbox";
  if (field) {
    if (control.readOnly) return "ignore" as const;
    if (aria === LOBBY_SEARCH_LABEL) return "labeled-input" as const;
    if (type === "search" || role === "searchbox" || control.insideSearchRole) return "legacy-input" as const;
    return "ignore" as const;
  }
  if (text !== LOBBY_SEARCH_LABEL && aria !== LOBBY_SEARCH_LABEL) return "ignore" as const;
  if (tag !== "button" && tag !== "a" && role !== "button") return "ignore" as const;
  if (/\/game\/|下注|旋转/.test(`${text} ${aria} ${control.href}`)) return "ignore" as const;
  return "entry" as const;
}

export function planLobbySearchOpen(input: { url: string; controls: SearchControlFacts[]; mode?: LobbySearchMode }): { action: "use-input"; trigger: LobbySearchTrigger; index: number } | { action: "click-entry"; index: number } | { action: "fail"; reason: string } {
  const labeled = input.controls.findIndex((control) => classifyLobbySearchControl(control) === "labeled-input");
  const legacy = input.controls.findIndex((control) => classifyLobbySearchControl(control) === "legacy-input");
  const entry = input.controls.findIndex((control) => classifyLobbySearchControl(control) === "entry");
  if (input.mode === "selected") {
    if (isCasinoSearchPath(input.url)) {
      if (labeled >= 0) return { action: "use-input", trigger: "input", index: labeled };
      return { action: "fail", reason: "搜索页没有可操作的「搜索游戏或厂商」输入框，未输入。" };
    }
    if (entry >= 0) return { action: "click-entry", index: entry };
    return { action: "fail", reason: "大厅没有可操作的「搜索游戏或厂商」入口，未进入 /casino/search，未输入。" };
  }
  if (isCasinoSearchPath(input.url)) {
    if (labeled >= 0) return { action: "use-input", trigger: "input", index: labeled };
    if (legacy >= 0) return { action: "use-input", trigger: "enter", index: legacy };
    return { action: "fail", reason: "搜索页没有可操作的「搜索游戏或厂商」输入框，未输入。" };
  }
  if (entry >= 0) return { action: "click-entry", index: entry };
  if (labeled >= 0) return { action: "use-input", trigger: "input", index: labeled };
  if (legacy >= 0) return { action: "use-input", trigger: "enter", index: legacy };
  return { action: "fail", reason: "大厅没有可操作的搜索框，未点击。" };
}

export function selectSelectedSearchInput(controls: SelectedSearchControl[]): { ok: true; index: number } | { ok: false; status: "absent" | "ambiguous"; reason: string } {
  const matches = controls.flatMap((control, index) => {
    if (!control.visible || control.disabled || control.readOnly || !control.editable || !control.insideSearchRegion) return [];
    if (tidy(control.accessibleName) !== LOBBY_SEARCH_LABEL) return [];
    return [index];
  });
  if (matches.length > 1) return { ok: false, status: "ambiguous", reason: "搜索娱乐场内有多个可访问名称是「搜索游戏或厂商」的输入控件，未输入。" };
  if (matches.length !== 1) return { ok: false, status: "absent", reason: "" };
  const control = controls[matches[0]];
  const tag = tidy(control.tag).toLowerCase();
  const role = tidy(control.role).toLowerCase();
  if (tag === "input" || tag === "textarea" || role === "textbox" || role === "searchbox") return { ok: true, index: matches[0] };
  return { ok: false, status: "absent", reason: "" };
}

export async function pollUntilSelectedSearchInput(input: {
  read: () => Promise<SelectedSearchControl[]>;
  timeoutMs?: number;
  intervalMs?: number;
  now?: () => number;
  sleep?: (ms: number) => Promise<void>;
}): Promise<{ status: "ready" | "timeout" | "ambiguous"; index: number; reason: string; reads: number }> {
  const timeoutMs = input.timeoutMs ?? SEARCH_INPUT_TIMEOUT_MS;
  const intervalMs = input.intervalMs ?? SEARCH_INPUT_POLL_MS;
  const now = input.now || Date.now;
  const sleep = input.sleep || ((ms: number) => new Promise((resolve) => setTimeout(resolve, ms)));
  const started = now();
  let reads = 0;
  while (now() - started <= timeoutMs) {
    const selected = selectSelectedSearchInput(await input.read());
    reads += 1;
    if (selected.ok) return { status: "ready", index: selected.index, reason: "", reads };
    if (selected.status === "ambiguous") return { status: "ambiguous", index: -1, reason: selected.reason, reads };
    const elapsed = now() - started;
    if (elapsed >= timeoutMs) break;
    const before = now();
    await sleep(Math.min(intervalMs, timeoutMs - elapsed));
    if (now() <= before) break;
  }
  return {
    status: "timeout",
    index: -1,
    reason: "搜索框等待超时，8 秒内没有在「搜索娱乐场」中找到唯一可见且名称为「搜索游戏或厂商」的输入框，未输入。",
    reads,
  };
}

export function acceptLobbySearchNavigation(input: { url: string }): { ok: true } | { ok: false; reason: string } {
  if (isCasinoSearchPath(input.url)) return { ok: true };
  return { ok: false, reason: "已点击「搜索游戏或厂商」，页面没有进入 /casino/search，未输入。" };
}

export function parseLobbyCard(raw: RawLobbyNode): LobbySearchCard | null {
  const href = raw.href || "";
  const path = href.split("?")[0].split("#")[0];
  const slug = path.match(/\/game\/([^/?#]+)/);
  let fromHref = "";
  if (slug) {
    try {
      const numeric = decodeURIComponent(slug[1]).match(/^(\d+)/);
      fromHref = numeric ? numeric[1] : "";
    } catch {
      fromHref = "";
    }
  }
  if (/\/category\/provider\//.test(path)) return null;
  let queryId = "";
  let gameCode = "";
  let queryVendor = "";
  try {
    const params = new URL(href, "https://lobby.local").searchParams;
    queryId = tidy(params.get("gameId") || "");
    gameCode = tidy(params.get("gameCode") || "");
    queryVendor = tidy(params.get("providerCode") || "");
  } catch {
    queryId = "";
  }
  if (queryId && fromHref && queryId !== fromHref) return null;
  const gameId = tidy(raw.dataGameId) || fromHref || queryId;
  if (!gameId) return null;
  const name = tidy(raw.dataGameName || raw.alt || raw.text).slice(0, 80);
  let vendor = "";
  let vendorOrigin: VendorOrigin = "";
  if (tidy(raw.dataGameVendor)) {
    vendor = tidy(raw.dataGameVendor);
    vendorOrigin = "dom_attribute:data-game-vendor";
  } else if (tidy(raw.dataVendor)) {
    vendor = tidy(raw.dataVendor);
    vendorOrigin = "dom_attribute:data-vendor";
  } else if (queryVendor) {
    vendor = queryVendor;
    vendorOrigin = "href_query";
  }
  return { gameId, gameCode, name, vendor, href: path, vendorOrigin };
}

export function readLobbyCardList(nodes: RawLobbyNode[]) {
  const rows: LobbySearchCard[] = [];
  const seen = new Set<string>();
  for (const node of nodes) {
    const card = parseLobbyCard(node);
    if (!card) continue;
    const key = lobbyCardKey(card);
    if (seen.has(key)) continue;
    seen.add(key);
    rows.push(card);
    if (rows.length >= 300) break;
  }
  return rows;
}

function vendorOriginSentence(source: VendorOrigin) {
  if (source === "href_query") return "搜索结果已按 gameId、名称核对，厂商来自链接查询参数 providerCode，并与目录快照一致，只标记这一张卡片。";
  if (source === "dom_attribute:data-game-vendor") return "搜索结果已按 gameId、名称核对，厂商来自卡片属性 data-game-vendor，并与目录快照一致，只标记这一张卡片。";
  if (source === "dom_attribute:data-vendor") return "搜索结果已按 gameId、名称核对，厂商来自卡片属性 data-vendor，并与目录快照一致，只标记这一张卡片。";
  if (source === "dom_text") return "搜索结果已按 gameId、名称核对，厂商来自卡片文字，并与目录快照一致，只标记这一张卡片。";
  if (source === "catalog_snapshot") return "搜索结果已按 gameId、名称核对，厂商由目录快照确认，只标记这一张卡片。";
  return "搜索结果已按 gameId、名称核对，厂商与目录快照一致，只标记这一张卡片。";
}

export function vendorOriginLabel(source: VendorOrigin) {
  if (source === "href_query") return "链接查询参数";
  if (source === "dom_attribute:data-game-vendor") return "卡片属性 data-game-vendor";
  if (source === "dom_attribute:data-vendor") return "卡片属性 data-vendor";
  if (source === "dom_text") return "卡片文字";
  if (source === "catalog_snapshot") return "目录快照";
  return "无";
}

export function reduceSearchWait(input: { timeoutMs: number; closed: boolean; baselineKeys: string[]; events: SearchWaitEvent[]; targetGameId?: string }): { status: SearchLoadStatus; cards: LobbySearchCard[]; reason: string } {
  let response: { totalRecord: number; ids: string[] } | null = null;
  let responseAt = -1;
  let latest: LobbySearchCard[] = [];
  const baseline = new Set(input.baselineKeys);
  const targetId = tidy(input.targetGameId || "");
  const hasTarget = (cards: LobbySearchCard[]) => !targetId || cards.some((card) => tidy(card.gameId) === targetId);
  for (const event of input.events) {
    if (event.at > input.timeoutMs) break;
    if (event.kind === "response") {
      response = { totalRecord: event.totalRecord, ids: event.ids.map((id) => tidy(id)).filter(Boolean) };
      responseAt = event.at;
      continue;
    }
    latest = event.cards;
    if (targetId && hasTarget(event.cards)) return { status: "loaded", cards: event.cards, reason: "" };
    if (targetId) continue;
    const keys = event.cards.map(lobbyCardKey);
    const changed = keys.length !== baseline.size || keys.some((key) => !baseline.has(key));
    const ids = new Set(event.cards.map((card) => tidy(card.gameId)).filter(Boolean));
    if (response && event.at >= responseAt) {
      if (response.totalRecord === 0 && response.ids.length === 0 && event.cards.length === 0) return { status: "empty", cards: [], reason: "" };
      const rendered = response.ids.some((id) => ids.has(id));
      if (rendered && hasTarget(event.cards)) return { status: "loaded", cards: event.cards, reason: "" };
      continue;
    }
    if (!response && changed && ids.size > 0 && hasTarget(event.cards)) return { status: "loaded", cards: event.cards, reason: "" };
  }
  if (input.closed) {
    if (targetId && !hasTarget(latest)) {
      const ids = [...new Set(latest.map((card) => tidy(card.gameId)).filter(Boolean))].slice(0, 8);
      const others = ids.some((id) => id !== targetId);
      const seen = ids.length ? `最近一次读取到 ${latest.length} 张游戏卡片（${ids.join("、")}）` : "最近一次读取到 0 张游戏卡片";
      return {
        status: "timeout",
        cards: [],
        reason: others
          ? `搜索结果加载超时，${seen}，没有目标 gameId ${targetId}，未选择其他卡片，未点击。`
          : `搜索结果加载超时，${seen}，没有目标 gameId ${targetId}，未点击。`,
      };
    }
    if (response && response.totalRecord === 0 && response.ids.length === 0) return { status: "empty", cards: [], reason: "" };
    return { status: "timeout", cards: [], reason: "搜索结果加载超时，未点击。" };
  }
  return { status: "pending", cards: [], reason: "" };
}

export async function pollUntilTargetCard(input: {
  targetGameId: string;
  read: () => Promise<LobbySearchCard[]>;
  timeoutMs?: number;
  intervalMs?: number;
  now?: () => number;
  sleep?: (ms: number) => Promise<void>;
}): Promise<{ status: "loaded" | "timeout"; cards: LobbySearchCard[]; reason: string; reads: number; seenCount: number }> {
  const timeoutMs = input.timeoutMs ?? SEARCH_RESULT_TIMEOUT_MS;
  const intervalMs = input.intervalMs ?? SEARCH_RESULT_POLL_MS;
  const now = input.now || Date.now;
  const sleep = input.sleep || ((ms: number) => new Promise((resolve) => setTimeout(resolve, ms)));
  const started = now();
  let reads = 0;
  let latest: LobbySearchCard[] = [];
  while (now() - started <= timeoutMs) {
    latest = await input.read();
    reads += 1;
    const verdict = reduceSearchWait({
      timeoutMs,
      closed: false,
      baselineKeys: [],
      targetGameId: input.targetGameId,
      events: [{ at: Math.max(0, now() - started), kind: "dom", cards: latest }],
    });
    if (verdict.status === "loaded") return { status: "loaded", cards: latest, reason: "", reads, seenCount: latest.length };
    const elapsed = now() - started;
    if (elapsed >= timeoutMs) break;
    const before = now();
    await sleep(Math.min(intervalMs, timeoutMs - elapsed));
    if (now() <= before) break;
  }
  const closed = reduceSearchWait({
    timeoutMs,
    closed: true,
    baselineKeys: [],
    targetGameId: input.targetGameId,
    events: [{ at: timeoutMs, kind: "dom", cards: latest }],
  });
  return { status: "timeout", cards: [], reason: closed.reason || "搜索结果加载超时，未点击。", reads, seenCount: latest.length };
}

export function formatLocateDiagnosis(row: LocateDiagnosis) {
  const trigger = row.trigger === "submit-button" ? "搜索按钮" : row.trigger === "enter" ? "输入框回车" : row.trigger === "input" ? "输入后等待结果" : "未触发";
  const loaded = row.resultsLoaded === "loaded"
    ? "已加载"
    : row.resultsLoaded === "empty"
      ? "无结果"
      : row.resultsLoaded === "timeout"
        ? "加载超时"
        : row.resultsLoaded === "unavailable"
          ? "搜索框不可用"
          : "未搜索";
  return [
    `目录 ${row.catalogUrl || "未知"}`,
    `直接定位${row.directOk ? "成功" : "失败"}`,
    `直接定位检查到 ${row.directCardCount} 张卡片`,
    row.directFoundGameId ? "直接定位找到目标 gameId" : "直接定位没有目标 gameId",
    row.searchUsed ? "已启用大厅搜索" : "未启用大厅搜索",
    `搜索关键词「${row.keyword || "无"}」`,
    `触发方式 ${trigger}`,
    `搜索结果${loaded}`,
    `搜索结果 ${row.resultCount} 条`,
    row.resultHasGameId ? "搜索结果有目标 gameId" : "搜索结果没有目标 gameId",
    `选定 ${row.chosenName || "无"} / ${row.chosenGameId || "无"} / ${row.chosenVendor || "无"}`,
    `厂商来源 ${vendorOriginLabel(row.chosenVendorOrigin)}`,
    row.reason,
  ].join("。").replace(/。+$/, "") + "。";
}

export async function orchestrateLobbyLocate(input: {
  allowSearch: boolean;
  catalogUrl: string;
  target: { gameId: string; name: string; vendor: string };
  catalog: CatalogIdentity | null;
  directCardCount: number;
  direct: () => Promise<{ ok: true; matchedBy: string } | { ok: false; reason: string }>;
  openSearch: () => Promise<{ ok: true; trigger: LobbySearchTrigger; entryClicked?: boolean; searchPageReached?: boolean; searchInputStatus?: SearchInputStatus } | { ok: false; reason: string; entryClicked?: boolean; searchPageReached?: boolean; searchInputStatus?: SearchInputStatus }>;
  loadResults: (keyword: string) => Promise<{ status: "loaded" | "empty" | "timeout"; cards: LobbySearchCard[]; reason?: string; seenCount?: number }>;
  mark: (card: LobbySearchCard) => Promise<void>;
}): Promise<{ ok: true; matchedBy: string; diagnosis: string; searchEntryClicked: boolean; searchPageReached: boolean; searchInputStatus: SearchInputStatus } | { ok: false; reason: string; diagnosis: string; searchEntryClicked: boolean; searchPageReached: boolean; searchInputStatus: SearchInputStatus }> {
  const keyword = tidy(input.target.name);
  const diagnosis = blankDiagnosis(input.catalogUrl, keyword);
  diagnosis.directCardCount = input.directCardCount;
  const direct = await input.direct();
  if (direct.ok) {
    diagnosis.directOk = true;
    diagnosis.directFoundGameId = true;
    diagnosis.chosenName = keyword;
    diagnosis.chosenGameId = tidy(input.target.gameId);
    diagnosis.chosenVendor = tidy(input.target.vendor);
    diagnosis.chosenVendorOrigin = "";
    diagnosis.stage = "直接定位";
    diagnosis.reason = "直接定位已核对，未使用大厅搜索。";
    return { ok: true, matchedBy: direct.matchedBy, diagnosis: formatLocateDiagnosis(diagnosis), searchEntryClicked: false, searchPageReached: false, searchInputStatus: "" };
  }
  diagnosis.reason = direct.reason;
  if (!input.allowSearch) {
    diagnosis.stage = "直接定位";
    return { ok: false, reason: direct.reason, diagnosis: formatLocateDiagnosis(diagnosis), searchEntryClicked: false, searchPageReached: false, searchInputStatus: "" };
  }
  if (!keyword || !tidy(input.target.gameId)) {
    diagnosis.stage = "大厅搜索";
    diagnosis.resultsLoaded = "unavailable";
    diagnosis.reason = "目标缺少游戏名称或 gameId，未启用大厅搜索，未点击。";
    return { ok: false, reason: formatLocateDiagnosis(diagnosis), diagnosis: formatLocateDiagnosis(diagnosis), searchEntryClicked: false, searchPageReached: false, searchInputStatus: "unavailable" };
  }
  diagnosis.searchUsed = true;
  const opened = await input.openSearch();
  const searchEntryClicked = opened.entryClicked === true;
  const searchPageReached = opened.searchPageReached === true;
  const searchInputStatus = opened.searchInputStatus || (opened.ok ? "ready" : "unavailable");
  if (!opened.ok) {
    diagnosis.resultsLoaded = "unavailable";
    diagnosis.stage = "大厅搜索";
    diagnosis.reason = opened.reason;
    return { ok: false, reason: formatLocateDiagnosis(diagnosis), diagnosis: formatLocateDiagnosis(diagnosis), searchEntryClicked, searchPageReached, searchInputStatus };
  }
  diagnosis.trigger = opened.trigger;
  const loaded = await input.loadResults(keyword);
  diagnosis.resultsLoaded = loaded.status;
  diagnosis.resultCount = loaded.status === "timeout" ? loaded.seenCount ?? loaded.cards.length : loaded.cards.length;
  diagnosis.resultHasGameId = loaded.cards.some((card) => tidy(card.gameId) === tidy(input.target.gameId));
  if (loaded.status === "timeout") {
    diagnosis.stage = "搜索结果加载";
    diagnosis.reason = loaded.reason || "搜索结果加载超时，未点击。";
    return { ok: false, reason: formatLocateDiagnosis(diagnosis), diagnosis: formatLocateDiagnosis(diagnosis), searchEntryClicked, searchPageReached, searchInputStatus };
  }
  if (loaded.status === "empty" || loaded.cards.length === 0) {
    diagnosis.stage = "搜索结果";
    diagnosis.resultsLoaded = "empty";
    diagnosis.resultCount = 0;
    diagnosis.resultHasGameId = false;
    diagnosis.reason = "搜索无结果，未点击。";
    return { ok: false, reason: formatLocateDiagnosis(diagnosis), diagnosis: formatLocateDiagnosis(diagnosis), searchEntryClicked, searchPageReached, searchInputStatus };
  }
  const chosen = chooseLobbyCard(loaded.cards, input.target, input.catalog);
  if (!chosen.ok) {
    diagnosis.stage = "核对搜索结果";
    diagnosis.reason = chosen.reason;
    return { ok: false, reason: formatLocateDiagnosis(diagnosis), diagnosis: formatLocateDiagnosis(diagnosis), searchEntryClicked, searchPageReached, searchInputStatus };
  }
  await input.mark(chosen.card);
  diagnosis.directFoundGameId = false;
  diagnosis.chosenName = tidy(chosen.card.name);
  diagnosis.chosenGameId = tidy(chosen.card.gameId);
  diagnosis.chosenVendor = tidy(chosen.card.vendor) || tidy(input.catalog?.providerCode || "");
  diagnosis.chosenVendorOrigin = chosen.vendorSource;
  diagnosis.stage = "大厅搜索";
  diagnosis.reason = vendorOriginSentence(chosen.vendorSource);
  return { ok: true, matchedBy: "大厅搜索", diagnosis: formatLocateDiagnosis(diagnosis), searchEntryClicked, searchPageReached, searchInputStatus };
}
