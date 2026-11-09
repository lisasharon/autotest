import { ApiError } from "@/lib/errors";
import { handle, readJson } from "@/lib/http";
import { locateSelectedLobbyCard } from "@/runner/selected-lobby-search";
import { attachAuthorizedPage, liveSession } from "@/runner/game-login";
import { requireUser, requireProjectRole } from "@/server/access";
import { prisma } from "@/lib/prisma";
import { loadSelectedSnapshot, planSearchClose, returnFromCasinoSearch, runSelectedLocateAcceptance } from "@/server/lobby-locate-acceptance";

const SEARCH_CLOSE_MARK = "data-autotest-search-close";

async function closeCasinoSearch(page: import("playwright").Page) {
  const controls = await page.evaluate((mark) => {
    document.querySelectorAll(`[${mark}]`).forEach((node) => node.removeAttribute(mark));
    const seen = new Set<Element>();
    const nodes = Array.from(document.querySelectorAll("button, a, [role='button']")).filter((node) => {
      if (seen.has(node)) return false;
      seen.add(node);
      return true;
    });
    return nodes.map((element, index) => {
      const node = element as HTMLElement;
      node.setAttribute(mark, String(index));
      const rect = node.getBoundingClientRect();
      return {
        tag: node.tagName,
        role: node.getAttribute("role") || "",
        text: (node.innerText || node.textContent || "").replace(/\s+/g, " ").trim().slice(0, 80),
        ariaLabel: node.getAttribute("aria-label") || "",
        href: node.getAttribute("href") || "",
        disabled: (node as HTMLButtonElement).disabled === true,
        visible: rect.width > 0 && rect.height > 0,
      };
    });
  }, SEARCH_CLOSE_MARK).catch(() => []);
  const plan = planSearchClose(controls);
  if (!plan.ok) return { ok: false as const, reason: plan.reason, finalUrl: page.url(), clicked: false };
  const clicked = await page.locator(`[${SEARCH_CLOSE_MARK}="${plan.index}"]`).click({ timeout: 2_000 }).then(() => true).catch(() => false);
  if (!clicked) return { ok: false as const, reason: "未能点击搜索页关闭按钮，未离开搜索页。", finalUrl: page.url(), clicked: false };
  await page.waitForURL((url) => {
    try {
      const pathname = new URL(url.href).pathname.replace(/\/+$/, "") || "/";
      return pathname === "/casino";
    } catch {
      return false;
    }
  }, { timeout: 8_000 }).catch(() => undefined);
  const finalUrl = page.url();
  let pathname = "";
  try {
    pathname = new URL(finalUrl).pathname.replace(/\/+$/, "") || "/";
  } catch {
    pathname = "";
  }
  if (pathname !== "/casino") return { ok: false as const, reason: `点击关闭后页面仍是 ${pathname || "未知地址"}，已停止。`, finalUrl, clicked: true };
  return { ok: true as const, finalUrl, clicked: true as const };
}

export const POST = handle(async (request, context) => {
  const user = await requireUser();
  const { grantId } = await context.params;
  const body = await readJson(request);
  const action = body && typeof body === "object" && !Array.isArray(body) && "action" in body ? String((body as { action?: string }).action || "") : "";
  if (action === "return-from-search") {
    return returnFromCasinoSearch({
      nodeEnv: process.env.NODE_ENV || "",
      userId: user.id,
      grantId,
      loadGrant: (id) => prisma.loginGrant.findUnique({
        where: { id },
        select: { id: true, userId: true, origin: true, status: true, projectId: true },
      }),
      assertMember: async (projectId) => {
        await requireProjectRole(user, projectId, "MEMBER");
      },
      pageAuth: (id) => liveSession(id)?.pageAuth || "unknown",
      attach: (id, origin) => attachAuthorizedPage(id, origin),
      closeSearch: (page) => closeCasinoSearch(page as import("playwright").Page),
    });
  }
  if (action) throw new ApiError(400, "不支持的动作");
  return runSelectedLocateAcceptance({
    nodeEnv: process.env.NODE_ENV || "",
    userId: user.id,
    grantId,
    body,
    loadGrant: (id) => prisma.loginGrant.findUnique({
      where: { id },
      select: { id: true, userId: true, origin: true, status: true, projectId: true, environmentId: true, preview: true },
    }),
    assertMember: async (projectId) => {
      await requireProjectRole(user, projectId, "MEMBER");
    },
    pageAuth: (id) => liveSession(id)?.pageAuth || "unknown",
    attach: (id, origin) => attachAuthorizedPage(id, origin),
    loadIdentity: (origin, environmentId, preview) => loadSelectedSnapshot(origin, environmentId, preview),
    locate: async (page, request) => {
      const located = await locateSelectedLobbyCard(page as import("playwright").Page, {
        gameKey: request.gameId,
        name: request.name,
        vendor: request.vendor,
        href: request.href,
      }, {
        catalog: { gameId: request.gameId, name: request.name, gameCode: request.gameCode, providerCode: request.vendor, providerName: request.providerName },
      });
      return {
        ok: located.ok,
        href: located.ok ? located.href : "",
        diagnosis: located.diagnosis || ("reason" in located ? located.reason : ""),
        finalUrl: page.url(),
        searchEntryClicked: located.searchEntryClicked === true,
        searchPageReached: located.searchPageReached === true,
        searchInputStatus: located.searchInputStatus || "",
      };
    },
  });
});
