import { acceptLobbySearchNavigation, isCasinoSearchPath, lobbyCardKey, orchestrateLobbyLocate, planLobbySearchOpen, pollUntilSelectedSearchInput, pollUntilTargetCard, readLobbyCardList, LOBBY_SEARCH_REGION_LABEL, SEARCH_INPUT_POLL_MS, SEARCH_INPUT_TIMEOUT_MS, SEARCH_RESULT_POLL_MS, SEARCH_RESULT_TIMEOUT_MS, type CatalogIdentity, type LobbySearchCard, type LobbySearchMode, type LobbySearchTrigger, type SearchControlFacts, type SearchInputStatus, type SelectedSearchControl } from "@/lib/lobby-card-locate";

const SEARCH_MARK = "data-autotest-search";
const SEARCH_SUBMIT_MARK = "data-autotest-search-submit";
const SEARCH_TRIGGER_MARK = "data-autotest-search-trigger";
const SEARCH_CANDIDATE = "data-autotest-search-candidate";
const SEARCH_OPEN_MS = 8_000;
const CARD_MARK = "data-autotest-card";
const SIDE_EFFECT_CONTROL = /旋转|下注|确认投注|购买免费|存款|提款|领取/;
const UNSAFE_HREF = /存款|提款|下注|投注|领取|\/bet(?:\/|$)|\/deposit(?:\/|$)|\/withdraw(?:\/|$)|\/claim(?:\/|$)/i;

export type SelectedLobbyTarget = { gameKey: string; name: string; href: string; vendor?: string };

export type SelectedLobbyLocateResult =
  | { ok: true; locator: import("playwright").Locator; href: string; matchedBy: string; diagnosis?: string; searchEntryClicked: boolean; searchPageReached: boolean; searchInputStatus: SearchInputStatus }
  | { ok: false; reason: string; diagnosis?: string; searchEntryClicked: boolean; searchPageReached: boolean; searchInputStatus: SearchInputStatus };

function catalogPath(raw: string) {
  try {
    return new URL(raw).pathname || "/";
  } catch {
    return raw.split("?")[0].split("#")[0] || "/";
  }
}

function gameIdOf(href: string) {
  const match = href.split("?")[0].match(/\/game\/([^/?#]+)/);
  if (!match) return "";
  const slug = decodeURIComponent(match[1]);
  const numeric = slug.match(/^(\d+)/);
  return numeric ? numeric[1] : slug;
}

function confirmSelectedCard(card: SelectedLobbyTarget, href: string, text: string, matchedBy: string): { ok: true; href: string } | { ok: false; reason: string } {
  const path = href.split("?")[0].split("#")[0];
  if (UNSAFE_HREF.test(`${path} ${text}`)) return { ok: false, reason: "定位到的链接包含资金或活动操作，未点击。" };
  if (matchedBy === "data-game-id" || matchedBy === "图片父级卡片" || matchedBy === "大厅搜索") return { ok: true, href: path || href };
  const id = gameIdOf(path);
  if (id && card.gameKey && id !== card.gameKey && !decodeURIComponent(path).includes(`${card.gameKey}-`) && id !== card.gameKey) {
    return { ok: false, reason: `卡片链接 ${path} 的游戏标识与 game_id=${card.gameKey} 不一致，未点击。` };
  }
  if (card.gameKey && !id && !path.includes(card.gameKey)) {
    return { ok: false, reason: `卡片没有包含 game_id=${card.gameKey} 的真实链接，未把清单里的备用路径当成入口。` };
  }
  if (!card.gameKey && card.name && !text.includes(card.name)) return { ok: false, reason: "卡片名称与候选不一致，未点击。" };
  return { ok: true, href: path || href };
}

async function markCatalogCard(page: import("playwright").Page, card: SelectedLobbyTarget) {
  return page.evaluate(({ gameKey, name, storedHref }) => {
    document.querySelectorAll("[data-autotest-card]").forEach((node) => node.removeAttribute("data-autotest-card"));
    const clean = (value: string) => value.split("?")[0].split("#")[0];
    const idOf = (href: string) => {
      const match = clean(href).match(/\/game\/([^/?#]+)/);
      if (!match) return "";
      const slug = decodeURIComponent(match[1]);
      const numeric = slug.match(/^(\d+)/);
      return numeric ? numeric[1] : slug;
    };
    const same = (href: string) => {
      if (!gameKey) return false;
      const slug = clean(href).match(/\/game\/([^/?#]+)/);
      if (!slug) return clean(href).includes(gameKey);
      const value = decodeURIComponent(slug[1]);
      return value === gameKey || value.startsWith(`${gameKey}-`) || idOf(href) === gameKey;
    };
    const generated = gameKey ? new Set([`/casino/game/${gameKey}`, `/game/${gameKey}`]) : new Set<string>();
    const anchors = Array.from(document.querySelectorAll("a[href]")) as HTMLAnchorElement[];
    const byId = anchors.filter((anchor) => same(anchor.getAttribute("href") || ""));
    const real = byId.find((anchor) => !generated.has(clean(anchor.getAttribute("href") || ""))) || byId[0];
    const marked = (element: Element, href: string, matchedBy: string) => {
      element.setAttribute("data-autotest-card", "1");
      return { ok: true as const, href, matchedBy };
    };
    const dataNode = gameKey ? document.querySelector(`[data-game-id="${CSS.escape(gameKey)}"]`) : null;
    if (dataNode) {
      const host = (dataNode.closest("a[href]") || dataNode) as HTMLElement;
      const href = host.getAttribute("href") || dataNode.getAttribute("href") || "";
      if (!href || same(href) || host.getAttribute("data-game-id") === gameKey) return marked(host, href, "data-game-id");
    }
    if (real) return marked(real, real.getAttribute("href") || "", generated.has(clean(real.getAttribute("href") || "")) ? "页面上的同标识链接" : "页面上的真实游戏链接");
    const stored = storedHref && !generated.has(clean(storedHref)) ? anchors.find((anchor) => clean(anchor.getAttribute("href") || "") === clean(storedHref) && ((gameKey && anchor.getAttribute("data-game-id") === gameKey) || (name && ((anchor.getAttribute("data-game-name") || anchor.innerText || "").includes(name))))) : null;
    if (stored) return marked(stored, stored.getAttribute("href") || "", "页面上存在的入口链接");
    if (name) {
      const image = Array.from(document.querySelectorAll("img")).find((node) => (node.getAttribute("alt") || "").trim() === name);
      const host = image?.closest("a[href], [data-game-card], [data-game-id]") as HTMLElement | null;
      if (host) {
        const href = host.getAttribute("href") || host.closest("a")?.getAttribute("href") || "";
        if (!gameKey || same(href) || host.getAttribute("data-game-id") === gameKey) return marked(host, href, "图片父级卡片");
      }
    }
    return { ok: false as const, href: "", matchedBy: "", reason: `已查看当前目录 DOM，没有 game_id=${gameKey || "空"} 的卡片。清单备用路径 ${storedHref || "无"} 不会用来跳转。` };
  }, { gameKey: card.gameKey, name: card.name, storedHref: card.href || "" }).catch(() => ({ ok: false as const, href: "", matchedBy: "", reason: "读取目录卡片失败。" }));
}

async function findCatalogCard(page: import("playwright").Page, card: SelectedLobbyTarget) {
  const found = await markCatalogCard(page, card);
  if (!found.ok) return { ok: false as const, reason: found.reason };
  const locator = page.locator(`[${CARD_MARK}="1"]`).first();
  if ((await locator.count().catch(() => 0)) < 1) return { ok: false as const, reason: "定位标记没有落在卡片上。" };
  const href = await locator.evaluate((node) => {
    const element = node as HTMLElement;
    return element.getAttribute("href") || element.closest("a")?.getAttribute("href") || "";
  }).catch(() => found.href);
  const text = (await locator.innerText().catch(() => "")).replace(/\s+/g, " ");
  if (SIDE_EFFECT_CONTROL.test(text)) return { ok: false as const, reason: "定位到的控件像是下注、存款或领取，已停止并待人工确认。" };
  const confirmed = confirmSelectedCard(card, href, text, found.matchedBy);
  if (!confirmed.ok) {
    if (!confirmed.reason.includes("没有包含")) return { ok: false as const, reason: confirmed.reason };
    await page.evaluate(() => document.querySelectorAll("[data-autotest-card]").forEach((node) => node.removeAttribute("data-autotest-card"))).catch(() => undefined);
    return { ok: false as const, reason: confirmed.reason };
  }
  await locator.scrollIntoViewIfNeeded().catch(() => undefined);
  return { ok: true as const, locator, href: confirmed.href, matchedBy: found.matchedBy };
}

async function countLobbyCards(page: import("playwright").Page) {
  return page.evaluate(() => {
    const seen = new Set<string>();
    for (const node of Array.from(document.querySelectorAll("[data-game-id], a[href]"))) {
      const element = node as HTMLElement;
      const href = element.getAttribute("href") || "";
      const id = element.getAttribute("data-game-id") || "";
      if (!id && !/\/game\//.test(href)) continue;
      seen.add(`${id}|${href.split("?")[0]}`);
    }
    return seen.size;
  }).catch(() => 0);
}

async function readLobbyCards(page: import("playwright").Page, targetGameId = ""): Promise<LobbySearchCard[]> {
  const nodes = await page.evaluate((targetId) => {
    const rows: Array<{ dataGameId: string; dataGameName: string; dataGameVendor: string; dataVendor: string; href: string; alt: string; text: string }> = [];
    for (const node of Array.from(document.querySelectorAll("[data-game-id], a[href]"))) {
      const element = node as HTMLElement;
      const href = element.getAttribute("href") || element.closest("a")?.getAttribute("href") || "";
      const dataGameId = element.getAttribute("data-game-id") || "";
      if (!dataGameId && !/\/game\/\d+/.test(href)) continue;
      const image = element.querySelector("img");
      const row = {
        dataGameId,
        dataGameName: element.getAttribute("data-game-name") || "",
        dataGameVendor: element.getAttribute("data-game-vendor") || "",
        dataVendor: element.getAttribute("data-vendor") || "",
        href,
        alt: image?.getAttribute("alt") || "",
        text: (element.innerText || "").replace(/\s+/g, " ").trim().slice(0, 80),
      };
      const target = Boolean(targetId) && (dataGameId === targetId || href.includes(`/game/${targetId}`) || href.includes(`gameId=${targetId}`));
      if (target) rows.unshift(row);
      else rows.push(row);
    }
    return rows;
  }, targetGameId).catch(() => []);
  return readLobbyCardList(nodes);
}

async function snapshotSearchControls(page: import("playwright").Page): Promise<SearchControlFacts[]> {
  return page.evaluate((candidate) => {
    document.querySelectorAll(`[${candidate}]`).forEach((node) => node.removeAttribute(candidate));
    const selector = "button, a, input, textarea, [role='button'], [role='searchbox'], [role='search'] input, [role='search'] textarea";
    const unique: Element[] = [];
    const seen = new Set<Element>();
    for (const node of Array.from(document.querySelectorAll(selector))) {
      if (seen.has(node)) continue;
      seen.add(node);
      unique.push(node);
    }
    return unique.map((element, index) => {
      const node = element as HTMLElement;
      node.setAttribute(candidate, String(index));
      const rect = node.getBoundingClientRect();
      const field = node as HTMLInputElement;
      return {
        tag: node.tagName,
        type: node.getAttribute("type") || "",
        role: node.getAttribute("role") || "",
        text: (node.innerText || node.textContent || "").replace(/\s+/g, " ").trim().slice(0, 80),
        ariaLabel: node.getAttribute("aria-label") || "",
        href: node.getAttribute("href") || "",
        disabled: field.disabled === true,
        readOnly: field.readOnly === true,
        visible: rect.width > 0 && rect.height > 0,
        insideSearchRole: Boolean(node.closest("[role='search']")),
      };
    });
  }, SEARCH_CANDIDATE).catch(() => []);
}

async function markSearchInput(page: import("playwright").Page, index: number, trigger: LobbySearchTrigger): Promise<{ ok: true; trigger: LobbySearchTrigger } | { ok: false; reason: string }> {
  return page.evaluate(({ index, trigger, candidate, search, submitMark, triggerMark }) => {
    const node = document.querySelector(`[${candidate}="${index}"]`) as HTMLElement | null;
    document.querySelectorAll(`[${candidate}]`).forEach((item) => item.removeAttribute(candidate));
    document.querySelectorAll(`[${search}],[${submitMark}]`).forEach((item) => {
      item.removeAttribute(search);
      item.removeAttribute(submitMark);
    });
    if (!node) return { ok: false as const, reason: "搜索输入框在页面上消失了，未输入。" };
    node.setAttribute(search, "1");
    let next = trigger;
    if (trigger !== "input") {
      const root = node.closest("form, [role='search']");
      const submit = root?.querySelector('button[type="submit"], input[type="submit"]') as HTMLElement | null;
      if (submit) {
        const label = (submit.innerText || submit.getAttribute("aria-label") || "").replace(/\s+/g, " ");
        if (/\/game\/|下注|旋转/.test(`${label} ${submit.getAttribute("href") || ""}`)) return { ok: false as const, reason: "搜索按钮像游戏入口，未点击。" };
        submit.setAttribute(submitMark, "1");
        next = "submit-button" as const;
      }
    }
    node.setAttribute(triggerMark, next);
    return { ok: true as const, trigger: next };
  }, { index, trigger, candidate: SEARCH_CANDIDATE, search: SEARCH_MARK, submitMark: SEARCH_SUBMIT_MARK, triggerMark: SEARCH_TRIGGER_MARK }).catch(() => ({ ok: false as const, reason: "读取大厅搜索框失败，未点击。" }));
}

async function readSelectedSearchControls(page: import("playwright").Page): Promise<SelectedSearchControl[]> {
  return page.evaluate(({ candidate, regionLabel }) => {
    document.querySelectorAll(`[${candidate}]`).forEach((node) => node.removeAttribute(candidate));
    const tidyText = (value: string) => value.replace(/\s+/g, " ").trim();
    const accessibleName = (node: Element) => {
      const aria = tidyText(node.getAttribute("aria-label") || "");
      if (aria) return aria;
      const labelledBy = (node.getAttribute("aria-labelledby") || "").split(/\s+/).filter(Boolean);
      if (labelledBy.length > 0) {
        const text = tidyText(labelledBy.map((id) => document.getElementById(id)?.textContent || "").join(" "));
        if (text) return text;
      }
      const id = node.getAttribute("id") || "";
      if (id) {
        const label = document.querySelector(`label[for="${CSS.escape(id)}"]`);
        const text = tidyText(label?.textContent || "");
        if (text) return text;
      }
      return "";
    };
    const insideSearchRegion = (node: Element) => {
      let current = node.parentElement;
      while (current && current !== document.documentElement) {
        if (tidyText(current.getAttribute("aria-label") || "") === regionLabel) return true;
        const labelledBy = (current.getAttribute("aria-labelledby") || "").split(/\s+/).filter(Boolean);
        if (labelledBy.length > 0 && tidyText(labelledBy.map((id) => document.getElementById(id)?.textContent || "").join(" ")) === regionLabel) return true;
        const ownsHeading = Array.from(current.children).some((child) => {
          const tag = child.tagName.toLowerCase();
          const role = (child.getAttribute("role") || "").toLowerCase();
          const heading = tag === "h1" || tag === "h2" || tag === "h3" || tag === "h4" || tag === "h5" || tag === "h6" || role === "heading";
          return heading && tidyText(child.textContent || "") === regionLabel;
        });
        if (ownsHeading) return true;
        current = current.parentElement;
      }
      return false;
    };
    const nodes = Array.from(document.querySelectorAll("input, textarea, [role='textbox'], [role='searchbox']"));
    return nodes.map((element, index) => {
      const node = element as HTMLElement;
      node.setAttribute(candidate, String(index));
      const rect = node.getBoundingClientRect();
      const field = node as HTMLInputElement;
      const tag = node.tagName.toLowerCase();
      const type = (node.getAttribute("type") || "").toLowerCase();
      const role = (node.getAttribute("role") || "").toLowerCase();
      const blocked = type === "hidden" || type === "button" || type === "submit" || type === "reset" || type === "checkbox" || type === "radio" || type === "file" || type === "image";
      return {
        tag: node.tagName,
        type: node.getAttribute("type") || "",
        role: node.getAttribute("role") || "",
        text: (node.innerText || node.textContent || "").replace(/\s+/g, " ").trim().slice(0, 80),
        ariaLabel: node.getAttribute("aria-label") || "",
        href: node.getAttribute("href") || "",
        disabled: field.disabled === true,
        readOnly: field.readOnly === true,
        visible: rect.width > 0 && rect.height > 0,
        insideSearchRole: Boolean(node.closest("[role='search']")),
        accessibleName: accessibleName(node),
        placeholder: node.getAttribute("placeholder") || "",
        insideSearchRegion: insideSearchRegion(node),
        editable: !field.disabled && !field.readOnly && (node.isContentEditable || tag === "textarea" || (tag === "input" && !blocked) || role === "textbox" || role === "searchbox"),
      };
    });
  }, { candidate: SEARCH_CANDIDATE, regionLabel: LOBBY_SEARCH_REGION_LABEL }).catch(() => []);
}

async function finishSelectedSearchInput(page: import("playwright").Page, facts: { entryClicked: boolean; searchPageReached: boolean }): Promise<{ ok: true; trigger: LobbySearchTrigger; entryClicked: boolean; searchPageReached: boolean; searchInputStatus: SearchInputStatus } | { ok: false; reason: string; entryClicked: boolean; searchPageReached: boolean; searchInputStatus: SearchInputStatus }> {
  const waited = await pollUntilSelectedSearchInput({
    timeoutMs: SEARCH_INPUT_TIMEOUT_MS,
    intervalMs: SEARCH_INPUT_POLL_MS,
    read: () => readSelectedSearchControls(page),
    sleep: (ms) => page.waitForTimeout(ms).then(() => undefined),
  });
  if (waited.status !== "ready") {
    return { ok: false, reason: waited.reason, ...facts, searchInputStatus: waited.status === "ambiguous" ? "ambiguous" : "timeout" };
  }
  const marked = await markSearchInput(page, waited.index, "input");
  if (!marked.ok) return { ok: false, reason: marked.reason, ...facts, searchInputStatus: "unavailable" };
  return { ok: true, trigger: "input", ...facts, searchInputStatus: "ready" };
}

async function openLobbySearch(page: import("playwright").Page, mode: LobbySearchMode = "vendor"): Promise<{ ok: true; trigger: LobbySearchTrigger; entryClicked?: boolean; searchPageReached?: boolean; searchInputStatus?: SearchInputStatus } | { ok: false; reason: string; entryClicked?: boolean; searchPageReached?: boolean; searchInputStatus?: SearchInputStatus }> {
  try {
    if (mode === "selected" && isCasinoSearchPath(page.url())) return finishSelectedSearchInput(page, { entryClicked: false, searchPageReached: true });
    const first = await snapshotSearchControls(page);
    const plan = planLobbySearchOpen({ url: page.url(), controls: first, mode });
    if (plan.action === "fail") return { ok: false, reason: plan.reason, entryClicked: false, searchPageReached: false, searchInputStatus: "unavailable" };
    if (plan.action === "click-entry") {
      const clicked = await page.locator(`[${SEARCH_CANDIDATE}="${plan.index}"]`).click({ timeout: 2_000 }).then(() => true).catch(() => false);
      if (!clicked) return { ok: false, reason: "未能点击「搜索游戏或厂商」，未进入搜索页。", entryClicked: false, searchPageReached: false, searchInputStatus: "unavailable" };
      await page.waitForURL((url) => isCasinoSearchPath(url.href), { timeout: SEARCH_OPEN_MS }).catch(() => undefined);
      const arrived = acceptLobbySearchNavigation({ url: page.url() });
      if (!arrived.ok) return { ok: false, reason: arrived.reason, entryClicked: true, searchPageReached: false, searchInputStatus: "unavailable" };
      if (mode === "selected") return finishSelectedSearchInput(page, { entryClicked: true, searchPageReached: true });
      const second = await snapshotSearchControls(page);
      const opened = planLobbySearchOpen({ url: page.url(), controls: second, mode });
      if (opened.action === "click-entry") return { ok: false, reason: "页面已进入 /casino/search，但仍只找到搜索入口，没有可输入的搜索框，未输入。" };
      if (opened.action === "fail") return { ok: false, reason: opened.reason };
      return markSearchInput(page, opened.index, opened.trigger);
    }
    if (mode === "selected") return { ok: false, reason: "尚未进入 /casino/search，不能在当前页面输入，未输入。", entryClicked: false, searchPageReached: false, searchInputStatus: "unavailable" };
    return markSearchInput(page, plan.index, plan.trigger);
  } catch {
    return { ok: false, reason: "读取大厅搜索框失败，未点击。", entryClicked: false, searchPageReached: isCasinoSearchPath(page.url()), searchInputStatus: "unavailable" };
  }
}

async function loadLobbySearchResults(page: import("playwright").Page, keyword: string, targetGameId: string) {
  const box = page.locator(`[${SEARCH_MARK}="1"]`).first();
  if ((await box.count().catch(() => 0)) < 1) return { status: "timeout" as const, cards: [] as LobbySearchCard[], reason: "搜索框标记丢失，未输入。", seenCount: 0 };
  try {
    const trigger = (await box.getAttribute(SEARCH_TRIGGER_MARK).catch(() => "")) || "";
    await box.fill(keyword, { timeout: 2_000 });
    const submit = page.locator(`[${SEARCH_SUBMIT_MARK}="1"]`).first();
    if ((await submit.count().catch(() => 0)) > 0) await submit.click({ timeout: 2_000 });
    else if (trigger !== "input") await box.press("Enter");
  } catch {
    return { status: "timeout" as const, cards: [] as LobbySearchCard[], reason: "搜索关键词没有写入搜索框，未点击。", seenCount: 0 };
  }
  const polled = await pollUntilTargetCard({
    targetGameId,
    timeoutMs: SEARCH_RESULT_TIMEOUT_MS,
    intervalMs: SEARCH_RESULT_POLL_MS,
    read: () => readLobbyCards(page, targetGameId),
    sleep: (ms) => page.waitForTimeout(ms).then(() => undefined),
  });
  return { status: polled.status, cards: polled.cards, reason: polled.reason, seenCount: polled.seenCount };
}

async function markLobbyChoice(page: import("playwright").Page, card: LobbySearchCard) {
  const nodes = await page.evaluate(() => {
    document.querySelectorAll("[data-autotest-card],[data-autotest-card-index]").forEach((node) => {
      node.removeAttribute("data-autotest-card");
      node.removeAttribute("data-autotest-card-index");
    });
    const rows: Array<{ index: number; dataGameId: string; dataGameName: string; dataGameVendor: string; dataVendor: string; href: string; alt: string; text: string }> = [];
    Array.from(document.querySelectorAll("[data-game-id], a[href]")).forEach((node, index) => {
      const element = node as HTMLElement;
      const href = element.getAttribute("href") || element.closest("a")?.getAttribute("href") || "";
      const dataGameId = element.getAttribute("data-game-id") || "";
      if (!dataGameId && !/\/game\/\d+/.test(href)) return;
      element.setAttribute("data-autotest-card-index", String(index));
      const image = element.querySelector("img");
      rows.push({
        index,
        dataGameId,
        dataGameName: element.getAttribute("data-game-name") || "",
        dataGameVendor: element.getAttribute("data-game-vendor") || "",
        dataVendor: element.getAttribute("data-vendor") || "",
        href,
        alt: image?.getAttribute("alt") || "",
        text: (element.innerText || "").replace(/\s+/g, " ").trim().slice(0, 80),
      });
    });
    return rows;
  }).catch(() => []);
  const hit = nodes.find((node) => {
    const parsed = readLobbyCardList([node])[0];
    return parsed && lobbyCardKey(parsed) === lobbyCardKey(card);
  });
  const marked = hit ? await page.evaluate((index) => {
    const node = document.querySelector(`[data-autotest-card-index="${index}"]`);
    document.querySelectorAll("[data-autotest-card-index]").forEach((item) => item.removeAttribute("data-autotest-card-index"));
    if (!node) return false;
    node.setAttribute("data-autotest-card", "1");
    return true;
  }, hit.index).catch(() => false) : false;
  if (!marked) throw new Error("搜索结果卡片已变化，未点击。");
}

export async function locateSelectedLobbyCard(page: import("playwright").Page, card: SelectedLobbyTarget, input: { catalog: CatalogIdentity | null; catalogUrl?: string }): Promise<SelectedLobbyLocateResult> {
  const catalogUrl = input.catalogUrl || catalogPath(page.url());
  const directHits: Array<{ locator: import("playwright").Locator; href: string; matchedBy: string }> = [];
  try {
    const outcome = await orchestrateLobbyLocate({
      allowSearch: true,
      catalogUrl,
      target: { gameId: card.gameKey, name: card.name, vendor: card.vendor || "" },
      catalog: input.catalog,
      directCardCount: await countLobbyCards(page),
      direct: async () => {
        const found = await findCatalogCard(page, card);
        if (!found.ok) return found;
        directHits.push({ locator: found.locator, href: found.href, matchedBy: found.matchedBy });
        return { ok: true, matchedBy: found.matchedBy };
      },
      openSearch: () => openLobbySearch(page, "selected"),
      loadResults: (keyword) => loadLobbySearchResults(page, keyword, card.gameKey),
      mark: (choice) => markLobbyChoice(page, choice),
    });
    const searchFacts = { searchEntryClicked: outcome.searchEntryClicked, searchPageReached: outcome.searchPageReached, searchInputStatus: outcome.searchInputStatus };
    if (!outcome.ok) return { ...outcome, ...searchFacts };
    const directHit = directHits[0];
    if (directHit) return { ok: true, ...directHit, diagnosis: outcome.diagnosis, ...searchFacts };
    const locator = page.locator(`[${CARD_MARK}="1"]`).first();
    if ((await locator.count().catch(() => 0)) < 1) return { ok: false, reason: `${outcome.diagnosis}搜索结果标记没有落在卡片上，未点击。`, diagnosis: outcome.diagnosis, ...searchFacts };
    const href = await locator.evaluate((node) => {
      const element = node as HTMLElement;
      return element.getAttribute("href") || element.closest("a")?.getAttribute("href") || "";
    }).catch(() => "");
    const text = (await locator.innerText().catch(() => "")).replace(/\s+/g, " ");
    if (SIDE_EFFECT_CONTROL.test(text)) return { ok: false, reason: "定位到的控件像是下注、存款或领取，已停止并待人工确认。", diagnosis: outcome.diagnosis, ...searchFacts };
    const confirmed = confirmSelectedCard(card, href, text, "大厅搜索");
    if (!confirmed.ok) return { ok: false, reason: confirmed.reason, diagnosis: outcome.diagnosis, ...searchFacts };
    await locator.scrollIntoViewIfNeeded().catch(() => undefined);
    return { ok: true, locator, href: confirmed.href, matchedBy: "大厅搜索", diagnosis: outcome.diagnosis, ...searchFacts };
  } catch (error) {
    const message = error instanceof Error ? error.message : "大厅搜索没有完成";
    return { ok: false, reason: message.slice(0, 180), diagnosis: message.slice(0, 180), searchEntryClicked: false, searchPageReached: false, searchInputStatus: "unavailable" };
  }
}
