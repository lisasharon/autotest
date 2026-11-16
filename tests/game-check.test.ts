import http from "node:http";
import type { AddressInfo } from "node:net";
import { mkdtemp, readFile, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterAll, afterEach, beforeEach, describe, expect, it } from "vitest";
import { appendLaunchMeta, assessLaunchSignals, beginIframeDocument, buildLaunchMeta, canLaunchGame, capWait, cardFromCatalogGame, cardFromGameLink, cardsFromVisible, catalogAdvance, catalogCoverage, catalogFailureReason, catalogPageKey, classifyCatalogStatus, classifySurfaceCard, clampGameCount, completeIframeDocument, decideHref, failIframeDocument, formatCatalogAmount, formatCheckEvidence, frameEndpoint, gameCheckLimits, gameCheckStallLimitMs, iframeFailureApplies, interpretCards, isAllowedGameHost, judgeEntry, observationFromUrl, parseCatalogProgress, parsePatrolOptions, publicFrameUrl, publishIframeLoads, readLaunchRoute, requestGroup, requestPurpose, resolveIframeLoad, sampleCardsPerVendor, selectCatalogLinks, vendorRuleCovers, visibleStoredRequests, type CheckEvidence } from "@/lib/game-catalog";
import { assessLaunchTeaching, suggestEntryLocator } from "@/lib/game-criteria";
import { accumulatePages, catalogIntegrity, catalogSnapshotFile, catalogSummary, confirmAccumulatedList, confirmEmptyCategory, decideCatalogDepth, frontPageListKey, isLobbyFrontPage, loadMoreBudget, menuReport, providerCodesFromAnchors, readFrontPageList, reconcileCatalog, type GameCatalogFile } from "@/lib/game-list-sync";
import { assertNoCoordinateRule, buildSurfaceReport, classifyControl, redactSurfaceText } from "@/lib/game-surface";
import { visionFromPixels } from "@/lib/screenshot-judge";
import { collectStartBlockers, ruleGapMessage, teachingCollection } from "@/lib/game-rule-state";
import { classifyDisplayedResult, gameRowId, gamesToTsv, parseDiscoveryCommand, presentCheckResults, presentDiscovery, reportHeadings } from "@/lib/game-discovery-view";
import { decryptLoginState } from "@/lib/login-grant-crypto";
import { prisma, type AppUser } from "@/lib/prisma";
import { applyLoginWaitIfDue, authorizeManualLogin, beginManualLogin, closeLiveLogins, closeOwnedBrowser, completeLoopbackLoginForTest, describeGrantSession, hasLiveLogin, liveSession, parkLiveForTest, reconnectOwnedLogin, restoreLiveForTest, revokeManualLogin, touchGrantClock } from "@/runner/game-login";
import { decisionAllowsPass, isContinueControl, PAINT_GAP_MS, readPageSnapshot, SHOTS_PER_GAME, shouldCaptureShot, shouldRecordSiteLeave, siteLeaveNeedsReview, unresolvedLaunchStatus } from "@/runner/game-check-runner";
import { batchBlockedReason, cancelGameCheck, confirmGameCriterion, confirmGameSurface, confirmUnknownGame, correctCatalogCard, createGameCheck, createManualDraft, deleteTeachingRecord, editTeachingRecord, finishGameTeaching, getGameCheck, listGameChecks, listTeachingState, observeGameSample, previewCriterionMatch, previewGameCatalog, processGameCheck, queryGameDiscovery, startGameTeaching } from "@/server/game-check";
import { saveObservedRule } from "@/server/game-parser";
import { createUser, resetDatabase } from "./helpers";

const hits: Record<string, number> = {};
const catalogVisits: string[] = [];
let mode: "lobby" | "challenge" | "empty" = "lobby";
let catalogShrink = false;
let providerDeepPages = 0;
let allowedPort = 0;

async function confirmedSnapshot(grantId: string) {
  const row = await prisma.loginGrant.findUnique({ where: { id: grantId }, select: { preview: true } });
  const preview = row?.preview;
  if (!preview || typeof preview !== "object" || !("snapshotId" in preview)) return "";
  return String((preview as { snapshotId?: string }).snapshotId || "");
}

function catalogGame(id: number, name: string, status: number, providerStatus: number, provider: string) {
  return { game_id: id, game_code: `c${id}`, game_name: name, provider_code: provider, provider_status: providerStatus, status, img_url: "https://cdn.example/hidden.png", rtp: 96.5, volatility: "high", player_amount: 12, idx: id };
}

function catalogList(games: ReturnType<typeof catalogGame>[], totalRecord: number, pageNum: number) {
  return { data: { game_list: games, totalRecord, totalPage: Math.ceil(totalRecord / Math.max(games.length, 1)), pageSize: Math.max(games.length, 1), pageNum } };
}

function painted(name: string) {
  return `<title>${name}</title><h1>${name}</h1><canvas width="320" height="240" style="width:320px;height:240px"></canvas><script>const g=document.querySelector("canvas").getContext("2d");g.fillStyle="#1d4ed8";g.fillRect(0,0,320,240);g.fillStyle="#f59e0b";g.fillRect(24,24,160,100);</script>`;
}

const server = http.createServer((request, response) => {
  const url = new URL(request.url || "/", "http://127.0.0.1");
  hits[url.pathname] = (hits[url.pathname] || 0) + 1;
  if (url.pathname === "/casino/category/new" || url.pathname === "/casino/category/rel" || (url.pathname === "/" && url.searchParams.has("page"))) catalogVisits.push(catalogPageKey(`${url.pathname}${url.search}`));
  if (url.pathname.startsWith("/game/api/v1/frontPage/casino")) {
    const chunks: Buffer[] = [];
    request.on("data", (chunk) => chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk)));
    request.on("end", () => {
      let pageNum = 1;
      try { pageNum = Number(JSON.parse(Buffer.concat(chunks).toString("utf8") || "{}").pageNum) || 1; } catch { pageNum = 1; }
      response.setHeader("content-type", "application/json");
      if (url.pathname === "/game/api/v1/frontPage/casino") {
        response.end(JSON.stringify({ data: { left_menu: [{ name: "全部菜单", group: "目录", match_tag: "all" }, { name: "菜单热门", group: "目录", match_tag: "caliente" }, { name: "仅菜单", group: "其它", match_tag: "solo" }, { name: "帮助入口", group: "服务", match_tag: "help" }, { name: "空白分类", group: "目录", match_tag: "blank" }], provider: [{ provider_code: "ACME", provider_name: "Acme", provider_status: 1, game_counts: 2 }, { provider_code: "LOBBYONLY", provider_name: "Lobby", provider_status: 1, game_counts: 9 }] } }));
        return;
      }
      if (url.pathname.endsWith("/ganancias_recientes")) {
        response.end(JSON.stringify({ data: { game_list: [{ game_id: 99, game_name: "奖金样本", ganancia: 10, provider_status: 1, status: 1 }], totalRecord: 99, pageNum: 1 } }));
        return;
      }
      if (url.pathname.endsWith("/todos")) {
        const games = catalogShrink
          ? [catalogGame(1, "甲", 1, 1, "ACME"), catalogGame(2, "乙", 1, 1, "ACME")]
          : pageNum > 1 ? [catalogGame(3, "丙", 2, 3, "ACME")] : [catalogGame(1, "甲", 1, 1, "ACME"), catalogGame(2, "乙", 1, 1, "ACME")];
        response.end(JSON.stringify(catalogList(games, catalogShrink ? 2 : 3, pageNum)));
        return;
      }
      if (url.pathname.endsWith("/caliente")) {
        response.end(JSON.stringify(catalogList([catalogGame(1, "甲", 1, 1, "ACME"), catalogGame(2, "乙", 1, 1, "ACME")], 2, 1)));
        return;
      }
      if (url.pathname.endsWith("/extra")) {
        response.end(JSON.stringify(catalogList([catalogGame(9, "丁", 1, 1, "ACME")], 1, 1)));
        return;
      }
      if (url.pathname.endsWith("/short")) {
        response.end(JSON.stringify(catalogList([catalogGame(8, "戊", 1, 1, "ACME")], 4, 1)));
        return;
      }
      if (url.pathname.endsWith("/blank")) {
        response.end(JSON.stringify(catalogList([], 0, 1)));
        return;
      }
      if (url.pathname.endsWith("/provider/HIDDEN")) {
        const payload = catalogList([catalogGame(7, "庚", 1, 1, "HIDDEN")], 1, pageNum);
        response.end(JSON.stringify({ data: { ...payload.data, totalPage: 1, provider: [{ provider_code: "HIDDEN", provider_name: "Hidden", provider_status: 1, game_counts: 1 }] } }));
        return;
      }
      if (url.pathname.endsWith("/provider/ACME")) {
        if (pageNum > 1) providerDeepPages += 1;
        const games = catalogShrink ? [catalogGame(1, "甲", 1, 1, "ACME")] : [catalogGame(1, "甲", 1, 1, "ACME"), catalogGame(3, "丙", 2, 3, "ACME")];
        const payload = catalogList(games, catalogShrink ? 1 : 2, pageNum);
        response.end(JSON.stringify({ data: { ...payload.data, totalPage: catalogShrink ? 1 : 3, provider: [{ provider_code: "ACME", provider_name: "Acme", provider_status: 1, game_counts: 2 }] } }));
        return;
      }
      response.statusCode = 404;
      response.end("{}");
    });
    return;
  }
  const loggedIn = String(request.headers.cookie || "").includes("mock-session=user-ok");
  response.setHeader("content-type", "text/html; charset=utf-8");
  if (url.pathname === "/" || url.pathname === "/lobby") {
    if (!loggedIn) {
      response.end(`<!doctype html><button id="done-login" type="button">完成登录</button><script>
        document.querySelector("#done-login").onclick = () => { document.cookie = "mock-session=user-ok; Path=/"; location.href = "/lobby"; };
      </script>`);
      return;
    }
    if (mode === "challenge") {
      response.end("<main data-game-board>请输入验证码</main>");
      return;
    }
    if (mode === "empty") {
      response.end("<main data-game-board><p>这里没有游戏卡片</p></main>");
      return;
    }
    response.end(`<main data-game-board>
      <a data-game-card data-game-id="lucky" data-game-name="幸运轮" data-game-vendor="演示厂商" data-game-status="已开启" href="/games/lucky">幸运轮</a>
      <a data-game-card data-game-id="broken" data-game-name="故障游戏" data-game-vendor="演示厂商" data-game-status="正常" href="/games/broken">故障游戏</a>
      <a data-game-card data-game-id="bet" data-game-name="投注入口" data-game-vendor="演示厂商" data-game-status="已开启" href="/bet/now">投注入口</a>
      <a data-game-card data-game-id="maint" data-game-name="维护游戏" data-game-vendor="演示厂商" data-game-status="维护中" href="/games/maint">维护游戏</a>
      <a data-game-card data-game-id="closed" data-game-name="关闭游戏" data-game-vendor="演示厂商" data-game-status="关闭" href="/games/closed">关闭游戏</a>
      <a data-game-card data-game-id="mystery" data-game-name="未知游戏" data-game-vendor="演示厂商" data-game-status="即将上线" href="/games/mystery">未知游戏</a>
      <a data-game-card data-game-id="ext" data-game-name="外部游戏" data-game-vendor="外部" data-game-status="已开启" href="https://evil.example/play">外部游戏</a>
      <a data-game-card data-game-id="later" data-game-name="后续游戏" data-game-vendor="演示厂商" data-game-status="已开启" href="/games/later">后续游戏</a>
      <img src="/catalog-feed?kind=list&token=secret-value" alt="">
    </main>`);
    return;
  }
  if (url.pathname === "/tile.png") {
    response.statusCode = 200;
    response.end("");
    return;
  }
  if (url.pathname === "/blank") {
    response.end("<main></main>");
    return;
  }
  if (url.pathname === "/nav") {
    response.end(`<nav><a href="/">首页</a><a href="/sports">体育</a><a href="/inplay">滚球</a><a href="/casino">娱乐场</a></nav>`);
    return;
  }
  if (url.pathname === "/tiles") {
    const tile = (index: number, maintenance = false) => {
      const id = String(index).padStart(2, "0");
      return `<div data-game-id="g${id}" data-vendor="演示厂商" style="width:96px;height:96px"><img alt="游戏${id}" width="80" height="80" src="/tile.png?token=secret-value"><span>游戏${id}</span>${maintenance ? "<em>维护中</em>" : ""}</div>`;
    };
    const first = Array.from({ length: 10 }, (_, index) => tile(index + 1, index < 2)).join("");
    const rest = Array.from({ length: 25 }, (_, index) => tile(index + 11)).join("");
    response.end(`<!doctype html><nav><a href="/">首页</a><a href="/sports">体育</a></nav><main id="grid">${first}<button id="more" type="button">加载更多</button></main><script>
      document.querySelector("#more").onclick = () => { document.querySelector("#more").outerHTML = ${JSON.stringify(rest)}; };
    </script>`);
    return;
  }
  if (url.pathname === "/games/g01") {
    response.end(painted("游戏01"));
    return;
  }
  if (url.pathname === "/one") {
    response.end(`<main><div data-game-id="g01" data-vendor="演示厂商" style="width:96px;height:96px"><a href="/games/g01"><img alt="游戏01" width="80" height="80" src="/tile.png">游戏01</a></div><div data-game-id="g02" data-vendor="演示厂商" style="width:96px;height:96px"><img alt="维护样本" width="80" height="80" src="/tile.png"><em>维护中</em></div><div data-game-id="g03" data-vendor="演示厂商" style="width:96px;height:96px"><img alt="关闭样本" width="80" height="80" src="/tile.png"><em>关闭</em></div></main>`);
    return;
  }
  if (url.pathname === "/bare") {
    response.end(`<main><a href="/game/2340300-super-ace"><img src="/tile.png"></a><a href="/game/9-broken">打开失败样本</a><img id="idle" src="/tile.png"></main>`);
    return;
  }
  if (url.pathname === "/game/2340300-super-ace") {
    response.end(`<title>Merobet · Deportes</title><canvas width="320" height="240" style="width:320px;height:240px"></canvas>`);
    return;
  }
  if (url.pathname === "/game/9-broken") {
    response.end(`<title>打开失败</title><p>游戏打开失败，请重试</p>`);
    return;
  }
  if (url.pathname === "/games/ok") {
    response.end(painted("真实游戏"));
    return;
  }
  if (url.pathname === "/wallet/balance" || url.pathname === "/promo/banner") {
    response.statusCode = 204;
    response.end();
    return;
  }
  if (url.pathname === "/mixed") {
    const pay = (name: string) => `<div style="width:88px;height:56px"><img alt="${name}" width="72" height="40" src="/tile.png"></div>`;
    response.end(`<main>
      <a data-game-card data-game-id="ok" data-game-name="真实游戏" data-game-vendor="演示厂商" data-game-status="已开启" href="/games/ok">真实游戏</a>
      <div data-game-id="maint2" data-vendor="演示厂商" style="width:96px;height:96px"><img alt="维护样本" width="80" height="80" src="/tile.png"><em>维护中</em></div>
      <div data-game-id="plain" data-vendor="演示厂商" style="width:96px;height:96px"><img alt="未标注游戏" width="80" height="80" src="/tile.png"></div>
      <nav><a href="/sports">体育</a><a href="/support">客服</a></nav>
      <div data-section="促销横幅" style="width:180px;height:64px"><img alt="限时广告" width="80" height="48" src="/tile.png"></div>
      <footer data-section="支付方式">${["VISA", "Mastercard", "SPEI", "OXXO Pay", "7-Eleven"].map(pay).join("")}</footer>
      <script>fetch("/wallet/balance", { method: "POST" }); fetch("/promo/banner");</script>
    </main>`);
    return;
  }
  if (url.pathname === "/catalog-feed") {
    response.statusCode = 204;
    response.end();
    return;
  }
  if (url.pathname === "/games/lucky") {
    response.end(painted("幸运轮"));
    return;
  }
  if (url.pathname === "/games/broken") {
    response.end("<main data-game-stage><p data-game-error>游戏打开失败，请重试</p></main>");
    return;
  }
  if (url.pathname === "/shelf") {
    response.end(`<main>
      <a data-game-card data-game-id="partial-1" data-game-name="目录片段" data-game-vendor="演示厂商" data-game-status="已开启" href="/shelf/win">目录片段</a>
      <a href="/casino/category/new">查看全部</a>
      <a href="/deposit/now">存款</a>
    </main>`);
    return;
  }
  if (url.pathname === "/casino/category/new" && url.searchParams.get("page") !== "2" && url.searchParams.get("page") !== "3") {
    response.end(`<main>
      <a data-game-card data-game-id="new-1" data-game-name="新游戏" data-game-vendor="演示厂商" data-game-status="即将上线" href="/shelf/win">新游戏</a>
      <a data-game-card data-game-id="new-2" data-game-name="维护新游" data-game-vendor="演示厂商" data-game-status="维护中" href="/shelf/win">维护新游</a>
      <a data-game-card data-game-id="new-3" data-game-name="关闭新游" data-game-vendor="其他厂商" data-game-status="关闭" href="/shelf/lose">关闭新游</a>
      <a href="/casino/category/new?page=2">下一页</a>
    </main>`);
    return;
  }
  if (url.pathname === "/casino/category/new" && url.searchParams.get("page") === "2") {
    response.end(`<main>
      <a data-game-card data-game-id="new-1" data-game-name="新游戏重复名" data-game-vendor="演示厂商" data-game-status="即将上线" href="/shelf/win">新游戏重复名</a>
      <a data-game-card data-game-id="new-4" data-game-name="成功样本" data-game-vendor="演示厂商" data-game-status="已开启" href="/shelf/win">成功样本</a>
      <a data-game-card data-game-id="new-5" data-game-name="失败样本" data-game-vendor="演示厂商" data-game-status="已开启" href="/shelf/lose">失败样本</a>
      <a href="/casino/category/new">第1页</a>
      <a href="/casino/category/new?utm_source=again&page=2">下一页</a>
      <a href="/casino/category/new?sort=new&page=2">第2页</a>
      <a href="/casino/category/new?page=2&sort=new">第2页</a>
      <a href="/casino/category/new?page=3">下一页</a>
      <a href="/casino/category/new?lang=en&page=3">第3页</a>
    </main>`);
    return;
  }
  if (url.pathname === "/seed-page-2") {
    response.statusCode = 302;
    response.setHeader("location", "/casino/category/new?page=2");
    response.end();
    return;
  }
  if (url.pathname === "/seed-rel") {
    response.statusCode = 302;
    response.setHeader("location", "/casino/category/rel?page=2");
    response.end();
    return;
  }
  if (url.pathname === "/casino/category/rel" && url.searchParams.get("page") === "go") {
    response.statusCode = 302;
    response.setHeader("location", "/casino/category/rel?lang=en&page=3");
    response.end();
    return;
  }
  if (url.pathname === "/casino/category/rel" && url.searchParams.get("page") === "2") {
    const host = request.headers.host || "127.0.0.1";
    response.end(`<main>
      <a data-game-card data-game-id="rel-2" data-game-name="相对第二页" data-game-vendor="演示厂商" data-game-status="已开启" href="/shelf/win">相对第二页</a>
      <a href="?page=2#top">下一页</a>
      <a href="?page=3">下一页</a>
      <a href="?page=3#section">下一页</a>
      <a href="../category/rel?page=3">下一页</a>
      <a href="http://${host}/casino/category/rel?page=3">下一页</a>
      <a href="?page=go">下一页</a>
    </main>`);
    return;
  }
  if (url.pathname === "/casino/category/rel" && url.searchParams.get("page") === "3" && !url.searchParams.get("lang")) {
    response.end(`<main>
      <a data-game-card data-game-id="rel-3" data-game-name="相对第三页" data-game-vendor="演示厂商" data-game-status="已开启" href="/shelf/win">相对第三页</a>
    </main>`);
    return;
  }
  if (url.pathname === "/casino/category/rel" && url.searchParams.get("page") === "3" && url.searchParams.get("lang") === "en") {
    response.end(`<main>
      <a data-game-card data-game-id="rel-lang" data-game-name="落地第三页" data-game-vendor="演示厂商" data-game-status="已开启" href="/shelf/win">落地第三页</a>
    </main>`);
    return;
  }
  if (url.pathname === "/casino/category/new") {
    response.end("<main><p>第 3 页不应被自动扫完</p></main>");
    return;
  }
  if (url.pathname === "/shelf/win") {
    response.end(`${painted("成功样本")}<button data-testid="spin" type="button">旋转</button><button type="button">关闭</button><p>余额 88.00</p><iframe title="同站画面" src="/shelf/frame"></iframe><iframe title="跨域画面" src="https://games.example/play"></iframe>`);
    return;
  }
  if (url.pathname === "/games/blank-canvas") {
    response.end("<title>空白游戏</title><h1>空白游戏</h1><canvas width=\"320\" height=\"240\" style=\"width:320px;height:240px;background:#fff\"></canvas>");
    return;
  }
  if (url.pathname === "/games/settle") {
    response.end(`<title>稳妥游戏</title><h1>稳妥游戏</h1><canvas width="320" height="240" style="width:320px;height:240px"></canvas><script>
      const g = document.querySelector("canvas").getContext("2d");
      g.fillStyle = "#ffffff"; g.fillRect(0, 0, 320, 240);
      setTimeout(() => { g.fillStyle = "#1d4ed8"; g.fillRect(0, 0, 320, 240); g.fillStyle = "#f59e0b"; g.fillRect(24, 24, 160, 100); }, 400);
    </script>`);
    return;
  }
  if (url.pathname === "/bounce") {
    response.end(`<main>
      <a data-game-card data-game-id="leave" data-game-name="跳回游戏" data-game-vendor="演示厂商" data-game-status="已开启" href="/casino/game/leave-1">跳回游戏</a>
    </main>`);
    return;
  }
  if (url.pathname === "/casino/game/leave-1") {
    response.end(`<title>跳回游戏</title><p>加载中</p><script>
      console.error("M.apply is not a function");
      console.error("Cannot read properties of undefined (reading 'removeChild')");
      console.error("performance is not defined");
      setTimeout(() => { location.href = "/bounce"; }, 300);
    </script>`);
    return;
  }
  if (url.pathname === "/deadline") {
    response.end(`<main>
      <a data-game-card data-game-id="gray" data-game-name="灰色游戏" data-game-vendor="演示厂商" data-game-status="已开启" href="/games/gray">灰色游戏</a>
      <a data-game-card data-game-id="after" data-game-name="后续成功" data-game-vendor="演示厂商" data-game-status="已开启" href="/games/after-gray">后续成功</a>
    </main>`);
    return;
  }
  if (url.pathname === "/games/gray") {
    response.end(`<title>灰色游戏</title><canvas width="320" height="240" style="width:320px;height:240px"></canvas><img src="/missing-tile.png" width="64" height="64" alt=""><script>
      const g=document.querySelector("canvas").getContext("2d");
      g.fillStyle="#9a9a9a"; g.fillRect(0,0,320,240);
      window.open("/games/popup");
    </script>`);
    return;
  }
  if (url.pathname === "/games/popup") {
    response.end("<title>旧游戏页</title><p>上一款留下的页面</p>");
    return;
  }
  if (url.pathname === "/missing-tile.png") {
    response.statusCode = 404;
    response.end();
    return;
  }
  if (url.pathname === "/games/after-gray") {
    response.end(painted("后续成功"));
    return;
  }
  if (url.pathname === "/auth-batch") {
    response.end(`<main>
      <a data-game-card data-game-id="expired" data-game-name="过期游戏" data-game-vendor="演示厂商" data-game-status="已开启" href="/games/expired">过期游戏</a>
      <a data-game-card data-game-id="after-auth" data-game-name="不该打开" data-game-vendor="演示厂商" data-game-status="已开启" href="/games/after-auth">不该打开</a>
    </main>`);
    return;
  }
  if (url.pathname === "/games/expired") {
    response.end("<title>登录</title><p>登录已过期，请重新登录</p>");
    return;
  }
  if (url.pathname === "/games/after-auth") {
    response.end(painted("不该打开"));
    return;
  }
  if (url.pathname === "/games/spin") {
    response.end(`<title>闪动游戏</title><h1>闪动游戏</h1><canvas width="320" height="240" style="width:320px;height:240px"></canvas><script>
      const g = document.querySelector("canvas").getContext("2d");
      setInterval(() => { const n = Math.floor(Date.now() / 80); g.fillStyle = "rgb(" + (n % 200 + 20) + "," + ((n * 3) % 200 + 20) + "," + ((n * 7) % 200 + 20) + ")"; g.fillRect(0, 0, 320, 240); }, 40);
    </script>`);
    return;
  }
  if (url.pathname === "/patrol") {
    response.end(`<main>
      <a data-game-card data-game-id="stuck" data-game-name="卡住游戏" data-game-vendor="演示厂商" data-game-status="已开启" href="/patrol/stuck">卡住游戏</a>
      <a data-game-card data-game-id="next" data-game-name="幸运轮" data-game-vendor="演示厂商" data-game-status="已开启" href="/games/lucky">幸运轮</a>
    </main>`);
    return;
  }
  if (url.pathname === "/patrol/stuck") {
    response.end(`<title>卡住游戏</title><p>游戏打开失败，请重试</p><iframe src="/patrol/frame" style="width:800px;height:480px"></iframe>`);
    return;
  }
  if (url.pathname === "/continue-gate") {
    response.end(`<main>
      <a data-game-card data-game-id="gate" data-game-name="秦皇传说" data-game-vendor="TADA" data-game-status="已开启" href="/casino/game/continue-1">秦皇传说</a>
    </main>`);
    return;
  }
  if (url.pathname === "/casino/game/continue-1") {
    response.end(`<title>Chin Shi Huang</title><h1>Chin Shi Huang</h1><canvas width="320" height="240" style="width:320px;height:240px"></canvas>
      <button type="button" id="spin">旋转</button><button type="button" id="go">继续</button>
      <script>
        const g = document.querySelector("canvas").getContext("2d");
        g.fillStyle = "#1d4ed8"; g.fillRect(0, 0, 320, 240); g.fillStyle = "#f59e0b"; g.fillRect(24, 24, 160, 100);
        document.getElementById("spin").onclick = () => { location.href = "/bet"; };
        document.getElementById("go").onclick = () => { document.getElementById("go").remove(); document.title = "可投注"; };
      </script>`);
    return;
  }
  if (url.pathname === "/vendors") {
    response.end(`<main>
      <a data-game-card data-game-id="a1" data-game-name="甲一" data-game-vendor="alpha" href="/games/lucky">甲一</a>
      <a data-game-card data-game-id="a2" data-game-name="甲二" data-game-vendor="alpha" href="/games/lucky">甲二</a>
      <a data-game-card data-game-id="b1" data-game-name="乙一" data-game-vendor="beta" href="/games/lucky">乙一</a>
      <a data-game-card data-game-id="b2" data-game-name="乙二" data-game-vendor="beta" href="/games/lucky">乙二</a>
    </main>`);
    return;
  }
  if (url.pathname === "/patrol/three") {
    response.end(`<main>
      <a data-game-card data-game-id="one" data-game-name="第一款" data-game-vendor="演示厂商" data-game-status="已开启" href="/games/lucky">第一款</a>
      <a data-game-card data-game-id="two" data-game-name="第二款" data-game-vendor="演示厂商" data-game-status="已开启" href="/games/lucky">第二款</a>
      <a data-game-card data-game-id="three" data-game-name="第三款" data-game-vendor="演示厂商" data-game-status="已开启" href="/patrol/wait">第三款</a>
    </main>`);
    return;
  }
  if (url.pathname === "/patrol/wait") {
    setTimeout(() => response.end(`<title>第三款</title><p>游戏打开失败，请重试</p><iframe src="/patrol/frame" style="width:800px;height:480px"></iframe>`), 400);
    return;
  }
  if (url.pathname === "/patrol/frame") {
    response.end("<main style=\"background:#fff;width:800px;height:480px\"></main>");
    return;
  }
  if (url.pathname === "/vision") {
    response.end(`<main>
      <a data-game-card data-game-id="blank" data-game-name="空白游戏" data-game-vendor="演示厂商" data-game-status="已开启" href="/games/blank-canvas">空白游戏</a>
      <a data-game-card data-game-id="settle" data-game-name="稳妥游戏" data-game-vendor="演示厂商" data-game-status="已开启" href="/games/settle">稳妥游戏</a>
      <a data-game-card data-game-id="spin" data-game-name="闪动游戏" data-game-vendor="演示厂商" data-game-status="已开启" href="/games/spin">闪动游戏</a>
    </main>`);
    return;
  }
  if (url.pathname === "/hosts") {
    response.end(`<main>
      <a data-game-card data-game-id="allow" data-game-name="允许游戏" data-game-vendor="演示厂商" data-game-status="已开启" href="http://127.0.0.1:${allowedPort}/ready">允许游戏</a>
      <a data-game-card data-game-id="ext" data-game-name="外部游戏" data-game-vendor="外部" data-game-status="已开启" href="https://evil.example/play">外部游戏</a>
      <a data-game-card data-game-id="lucky" data-game-name="幸运轮" data-game-vendor="演示厂商" data-game-status="已开启" href="/games/lucky">幸运轮</a>
    </main>`);
    return;
  }
  if (url.pathname === "/shelf/lose") {
    response.end("<title>失败样本</title><p>游戏打开失败，请重试</p>");
    return;
  }
  if (url.pathname === "/shelf/frame") {
    response.end("<button type=\"button\">确认投注</button>");
    return;
  }
  if (url.pathname === "/deposit/now") {
    response.end("<main>存款</main>");
    return;
  }
  if (url.pathname === "/hot") {
    response.end(`<!doctype html><main>
      <p id="count">已显示 2/6 个游戏</p>
      <a data-game-card data-game-id="hot-1" data-game-name="热门一" data-game-vendor="TADA" data-game-status="已开启" href="/shelf/win">热门一</a>
      <a data-game-card data-game-id="hot-2" data-game-name="热门二" data-game-vendor="TADA" data-game-status="维护中" href="/shelf/win">热门二</a>
      <button id="more" type="button">加载更多</button>
      <a href="/deposit/now">存款</a>
    </main><script>
      const more = [["hot-1","热门一重复","已开启"],["hot-3","热门三","已开启"],["hot-4","热门四","关闭"],["hot-5","热门五","未标注"]];
      let step = 0;
      document.querySelector("#more").onclick = () => {
        const batch = more.slice(step, step + 2);
        step += 2;
        for (const [id, name, status] of batch) {
          const link = document.createElement("a");
          link.setAttribute("data-game-card", "");
          link.setAttribute("data-game-id", id);
          link.setAttribute("data-game-name", name);
          link.setAttribute("data-game-vendor", "TADA");
          link.setAttribute("data-game-status", status);
          link.href = "/shelf/win";
          link.textContent = name;
          document.querySelector("main").insertBefore(link, document.querySelector("#more"));
        }
        const shown = 2 + step;
        document.querySelector("#count").textContent = "已显示 " + shown + "/6 个游戏";
        if (shown >= 6) document.querySelector("#more").remove();
      };
    </script>`);
    return;
  }
  if (url.pathname === "/game/api/list") {
    response.setHeader("content-type", "application/json");
    response.end(JSON.stringify([{ id: "a1", name: "甲", vendor: "TADA" }, { id: "a2", name: "乙", vendor: "TADA" }]));
    return;
  }
  if (url.pathname === "/game/api/ganancias_recientes") {
    response.setHeader("content-type", "application/json");
    response.end(JSON.stringify([{ id: "a1", name: "甲", vendor: "TADA" }, { id: "a2", name: "乙", vendor: "TADA" }]));
    return;
  }
  if (url.pathname === "/game/api/broken") {
    response.setHeader("content-type", "application/json");
    response.end(JSON.stringify([{ id: "a1" }, { id: "a2", name: "乙", vendor: "TADA" }]));
    return;
  }
  if (url.pathname === "/casino") {
    if (!loggedIn) {
      response.end(`<!doctype html><button id="done-login" type="button">完成登录</button>`);
      return;
    }
    response.end(`<main>
      <a href="/casino/category/all">全部</a>
      <a href="/casino/category/hot">热门页</a>
      <a href="/casino/category/extra">额外</a>
      <a href="/casino/category/short">短缺</a>
      <a href="/casino/category/provider/ACME">Acme</a>
      <a href="/casino/category/provider">查看全部</a>
      <a href="/casino/category/blank">空白分类</a>
      <a href="/info/help?from=menu">帮助入口</a>
      <span>维护中</span>
      <script>
        fetch("/game/api/v1/frontPage/casino", { method: "POST", headers: { "content-type": "application/json" }, body: "{}" });
        fetch("/game/api/v1/frontPage/casino/ganancias_recientes", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ idx: 1 }) });
      </script>
    </main>`);
    return;
  }
  if (url.pathname === "/casino/category/all") {
    const shrunk = catalogShrink;
    response.end(`<main>
      <p id="count">已显示 ${shrunk ? "2/2" : "2/3"} 个</p>
      <div id="cards">
        <a href="/casino/game/1-jia">甲</a>
        <a href="/casino/game/2-yi">乙<span>维护中</span></a>
      </div>
      ${shrunk ? "" : `<button id="more" type="button">加载更多</button>`}
      <script>
        fetch("/game/api/v1/frontPage/casino/todos", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ pageNum: 1, sort: 0, selected_provider_code: "" }) });
        const more = document.querySelector("#more");
        if (more) more.onclick = () => {
          fetch("/game/api/v1/frontPage/casino/todos", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ pageNum: 2, sort: 0, selected_provider_code: "" }) });
          const link = document.createElement("a");
          link.href = "/casino/game/3-bing";
          link.textContent = "丙";
          document.querySelector("#cards").appendChild(link);
          document.querySelector("#count").textContent = "已显示 3/3 个";
          more.remove();
        };
      </script>
    </main>`);
    return;
  }
  if (url.pathname === "/casino/category/hot") {
    response.end(`<main><p>已显示 2/2 个</p><a href="/casino/game/1-jia">甲</a><a href="/casino/game/2-yi">乙<span>维护中</span></a>
      <script>fetch("/game/api/v1/frontPage/casino/caliente", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ pageNum: 1, sort: 0, selected_provider_code: "" }) });</script></main>`);
    return;
  }
  if (url.pathname === "/casino/category/extra") {
    response.end(`<main><p>已显示 1/1 个</p><a href="/casino/game/9-ding">丁</a>
      <script>fetch("/game/api/v1/frontPage/casino/extra", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ pageNum: 1, sort: 0, selected_provider_code: "" }) });</script></main>`);
    return;
  }
  if (url.pathname === "/casino/category/blank") {
    response.end(`<main><p>暂无游戏</p>
      <script>fetch("/game/api/v1/frontPage/casino/blank", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ pageNum: 1, sort: 0, selected_provider_code: "" }) });</script></main>`);
    return;
  }
  if (url.pathname === "/casino/category/short") {
    response.end(`<main><p>已显示 1/4 个</p><a href="/casino/game/8-wu">戊</a>
      <script>fetch("/game/api/v1/frontPage/casino/short", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ pageNum: 1, sort: 0, selected_provider_code: "" }) });</script></main>`);
    return;
  }
  if (url.pathname === "/casino/category/provider") {
    response.end(`<main>
      <a href="/casino/category/provider/ACME">Acme</a>
      <a href="/casino/category/provider/HIDDEN">Hidden</a>
    </main>`);
    return;
  }
  if (url.pathname === "/casino/category/provider/HIDDEN") {
    response.end(`<main><p>已显示 1/1 个</p><a href="/casino/game/7-geng">庚</a>
      <script>fetch("/game/api/v1/frontPage/casino/provider/HIDDEN", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ pageNum: 1, sort: 0 }) });</script></main>`);
    return;
  }
  if (url.pathname === "/casino/category/provider/ACME") {
    response.end(`<main><p>已显示 2/2 个</p><a href="/casino/game/1-jia">甲</a><a href="/casino/game/3-bing">丙</a>
      <button id="more" type="button">加载更多</button>
      <script>
        fetch("/game/api/v1/frontPage/casino/provider/ACME", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ pageNum: 1, sort: 0 }) });
        document.querySelector("#more").onclick = () => fetch("/game/api/v1/frontPage/casino/provider/ACME", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ pageNum: 2, sort: 0 }) });
      </script></main>`);
    return;
  }
  if (url.pathname === "/casino/game/7-geng") {
    response.end(`<title>庚</title><p>游戏打开失败，请重试</p>`);
    return;
  }
  if (url.pathname === "/casino/game/1-jia") {
    response.end(`<title>甲</title><p>游戏打开失败，请重试</p>`);
    return;
  }
  if (url.pathname === "/listed") {
    response.end(`<main>
      <a data-game-card data-game-id="a1" data-game-name="甲" data-game-vendor="TADA" data-game-status="已开启" href="/shelf/win">甲</a>
      <a data-game-card data-game-id="a2" data-game-name="乙" data-game-vendor="TADA" data-game-status="已开启" href="/shelf/win">乙</a>
      <script>fetch("/game/api/list")</script>
    </main>`);
    return;
  }
  if (url.pathname === "/listed-noise" || url.pathname === "/listed-bad") {
    const feed = url.pathname === "/listed-noise" ? "/game/api/ganancias_recientes" : "/game/api/broken";
    response.end(`<main>
      <a data-game-card data-game-id="a1" data-game-name="甲" data-game-vendor="TADA" data-game-status="已开启" href="/shelf/win">甲</a>
      <a data-game-card data-game-id="a2" data-game-name="乙" data-game-vendor="TADA" data-game-status="已开启" href="/shelf/win">乙</a>
      <script>fetch("${feed}")</script>
    </main>`);
    return;
  }
  if (url.pathname === "/many" || url.pathname === "/capped") {
    const count = url.pathname === "/many" ? 101 : 4;
    const cards = Array.from({ length: count }, (_, index) => `<a data-game-card data-game-id="g${index}" data-game-name="游戏${index}" data-game-vendor="演示" data-game-status="已开启" href="/shelf/win">游戏${index}</a>`).join("");
    response.end(`<main>${cards}</main>`);
    return;
  }
  if (url.pathname === "/plan71") {
    const cards: string[] = [];
    for (let vendor = 0; vendor < 14; vendor += 1) {
      for (let index = 0; index < 5; index += 1) {
        const id = `p${vendor}x${index}`;
        cards.push(`<a data-game-card data-game-id="${id}" data-game-name="计划${id}" data-game-vendor="v${vendor}" data-game-status="已开启" href="/game/9-broken">计划${id}</a>`);
      }
    }
    cards.push(`<a data-game-card data-game-id="p14x0" data-game-name="计划p14x0" data-game-vendor="v14" data-game-status="已开启" href="/game/9-broken">计划p14x0</a>`);
    response.end(`<main>${cards.join("")}</main>`);
    return;
  }
  if (url.pathname === "/resume") {
    response.end(`<main>
      <a data-game-card data-game-id="r1" data-game-name="续跑一" data-game-vendor="演示" data-game-status="已开启" href="/game/9-broken">续跑一</a>
      <a data-game-card data-game-id="r2" data-game-name="续跑二" data-game-vendor="演示" data-game-status="已开启" href="/game/9-broken">续跑二</a>
      <a data-game-card data-game-id="r3" data-game-name="续跑三" data-game-vendor="演示" data-game-status="已开启" href="/game/9-broken">续跑三</a>
    </main>`);
    return;
  }
  response.statusCode = 404;
  response.end("missing");
});

beforeEach(async () => {
  process.env.GAME_CHECK_PER_GAME_MS = "4000";
  process.env.GAME_CHECK_STABILITY_MS = "300";
  delete process.env.GAME_CHECK_ALLOWED_HOSTS;
  delete process.env.GAME_CHECK_MAX_RECORDED;
  delete process.env.GAME_CHECK_BATCH_SIZE;
  delete process.env.GAME_CHECK_BATCH_MS;
  catalogShrink = false;
  providerDeepPages = 0;
  delete process.env.DEEP;
  await resetDatabase();
  mode = "lobby";
  for (const key of Object.keys(hits)) delete hits[key];
  catalogVisits.length = 0;
  if (!server.listening) await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", () => resolve()));
});

afterEach(async () => {
  await closeLiveLogins();
});

afterAll(async () => {
  if (server.listening) await new Promise<void>((resolve) => server.close(() => resolve()));
});

async function fixture(enabled = true) {
  const address = server.address() as AddressInfo;
  const baseUrl = `http://127.0.0.1:${address.port}`;
  const member = await createUser({ email: "game@test.local", name: "游戏检查", password: "GamePass123" });
  const outsider = await createUser({ email: "game-out@test.local", name: "外人", password: "OutsiderPass1" });
  const teammate = await createUser({ email: "game-team@test.local", name: "同事", password: "TeamPass1234" });
  const project = await prisma.project.create({
    data: {
      key: "GAME",
      name: "游戏项目",
      members: { create: [{ userId: member.id, role: "MEMBER" }, { userId: teammate.id, role: "MEMBER" }] },
    },
  });
  await prisma.allowedBaseUrl.create({ data: { name: "本地", baseUrl, enabled, kind: "LOCAL", minIntervalMs: 0 } });
  const environment = await prisma.environment.create({
    data: { projectId: project.id, name: "本地 Mock", baseUrl, automationEnabled: enabled },
  });
  return { member, outsider, teammate, project, environment, baseUrl };
}

function listed(value: Awaited<ReturnType<typeof queryGameDiscovery>>) {
  if (!("items" in value) || !("total" in value)) throw new Error("不是清单页");
  return { total: value.total, items: value.items as Array<Record<string, unknown>> };
}

function exported(value: Awaited<ReturnType<typeof queryGameDiscovery>>) {
  if (!("text" in value)) throw new Error("不是导出");
  return value;
}

async function authorized(user: AppUser, projectId: string, environmentId: string) {
  const opened = await beginManualLogin(user, { projectId, environmentId });
  await completeLoopbackLoginForTest(opened.item.id);
  return authorizeManualLogin(user, opened.item.id);
}

describe("游戏接入检查", () => {
  it("按页面标记分类，不把资金路径或外链当成可打开游戏", async () => {
    expect(classifyCatalogStatus("已开启")).toBe("OPEN");
    expect(classifyCatalogStatus("正常")).toBe("OPEN");
    expect(classifyCatalogStatus("维护中")).toBe("MAINTENANCE");
    expect(classifyCatalogStatus("关闭")).toBe("CLOSED");
    expect(classifyCatalogStatus("即将上线")).toBe("UNKNOWN");
    expect(classifyCatalogStatus("未标注")).toBe("UNKNOWN");
    const origin = "http://127.0.0.1:9";
    const observed = observationFromUrl({ origin, rawUrl: `${origin}/catalog-feed?kind=list&token=secret-value`, method: "GET", status: 204, contentType: "text/plain; charset=utf-8", durationMs: 4, pagePath: "/casino" });
    expect(observed).toMatchObject({ path: "/catalog-feed", queryNames: ["kind"], contentType: "text/plain", review: "", originClass: "OBSERVED" });
    expect(observed?.originClass).not.toBe("APPROVED");
    expect(JSON.stringify(observed)).not.toContain("secret-value");
    expect(requestPurpose({ resourceType: "image", contentType: "text/html", path: "/catalog-feed" })).toBe("static");
    expect(requestPurpose({ resourceType: "fetch", contentType: "application/json", path: "/games" })).toBe("api");
    expect(canLaunchGame("UNKNOWN", false)).toBe(true);
    expect(canLaunchGame("OPEN", false)).toBe(true);
    expect(judgeEntry({ text: "幸运轮", title: "幸运轮", gameName: "幸运轮", hasFrame: true, entryPath: "/games/lucky", catalogPath: "/casino", vision: { blank: false, readable: true }, requests: [{ purpose: "static", path: "/app.js", status: 200, resourceType: "script" }] }).verdict).toBe("passed");
    expect(judgeEntry({ text: "幸运轮", title: "幸运轮", gameName: "幸运轮", hasFrame: true, entryPath: "/games/lucky", catalogPath: "/casino", vision: { blank: true, readable: true }, requests: [] }).verdict).toBe("review");
    expect(judgeEntry({ text: "加载中", title: "", gameName: "幸运轮", hasFrame: false, entryPath: "/games/lucky", catalogPath: "/casino", requests: [{ purpose: "navigation", path: "/games/lucky", status: 200, resourceType: "document" }] }).verdict).toBe("review");
    const previousPerGame = process.env.GAME_CHECK_PER_GAME_MS;
    delete process.env.GAME_CHECK_PER_GAME_MS;
    expect(gameCheckLimits().perGameMs).toBe(60_000);
    if (previousPerGame) process.env.GAME_CHECK_PER_GAME_MS = previousPerGame;
    expect(capWait(60_000, 1_000, 120_000)).toBe(59_000);
    expect(capWait(60_000, 60_000, 3_000)).toBe(0);
    expect(assessLaunchSignals({ text: "幸运轮", title: "幸运轮", offOrigin: false, visibleSurface: true, meaningfulPaint: true, brokenMedia: false, flatPlaceholder: false }).verdict).toBe("passed");
    expect(assessLaunchSignals({ text: "游戏打开失败，请重试", title: "", offOrigin: false, visibleSurface: true, meaningfulPaint: false, brokenMedia: true, flatPlaceholder: true }).verdict).toBe("failed");
    expect(assessLaunchSignals({ text: "游戏中", title: "灰色游戏", offOrigin: false, visibleSurface: true, meaningfulPaint: false, brokenMedia: true, flatPlaceholder: true }).verdict).toBe("pending");
    expect(assessLaunchSignals({ text: "只有标题", title: "只有标题", offOrigin: false, visibleSurface: false, meaningfulPaint: false, brokenMedia: false, flatPlaceholder: false }).verdict).toBe("pending");
    const shot = { used: 0, limit: SHOTS_PER_GAME, lastState: "", state: "surface", lastAt: 0, now: 1_000, gapMs: PAINT_GAP_MS, hasSaved: false, required: false };
    expect(shouldCaptureShot({ ...shot, state: "no-surface" })).toBe(false);
    expect(shouldCaptureShot(shot)).toBe(true);
    expect(shouldCaptureShot({ ...shot, used: 1, lastState: "surface", lastAt: 1_000, now: 1_400 })).toBe(false);
    expect(shouldCaptureShot({ ...shot, used: 1, lastState: "flat", state: "painted", lastAt: 1_000, now: 1_400 })).toBe(true);
    expect(shouldCaptureShot({ ...shot, used: SHOTS_PER_GAME, lastState: "flat", state: "flat", lastAt: 0, now: 10_000 })).toBe(false);
    expect(shouldCaptureShot({ ...shot, used: SHOTS_PER_GAME, required: true, hasSaved: false })).toBe(true);
    expect(shouldCaptureShot({ ...shot, used: 1, required: true, hasSaved: true, state: "terminal" })).toBe(false);
    expect(shouldRecordSiteLeave({ gamePath: "/casino/game/1", currentPath: "/casino/category/provider/TADA", iframeVisible: true, leftForMs: 5_000 })).toBe(false);
    expect(shouldRecordSiteLeave({ gamePath: "/casino/game/1", currentPath: "/casino/category/provider/TADA", iframeVisible: false, leftForMs: 200 })).toBe(false);
    expect(shouldRecordSiteLeave({ gamePath: "/casino/game/1", currentPath: "/casino/category/provider/TADA", iframeVisible: false, leftForMs: 1_500 })).toBe(true);
    expect(shouldRecordSiteLeave({ gamePath: "/casino/game/1", currentPath: "/casino", iframeVisible: false, leftForMs: 5_000, otherGameOpen: true })).toBe(false);
    expect(shouldRecordSiteLeave({ gamePath: "/casino/game/1", currentPath: "/casino", iframeVisible: false, leftForMs: 5_000, pagesKnown: false })).toBe(false);
    expect(siteLeaveNeedsReview({ gamePath: "/casino/game/1", currentPath: "/casino", iframeVisible: false, leftForMs: 1_500, pagesKnown: false })).toBe(true);
    expect(decisionAllowsPass({ meaningful: false, flat: true })).toBe(false);
    expect(decisionAllowsPass({ meaningful: true, flat: false })).toBe(true);
    expect(unresolvedLaunchStatus({ iframeVisible: true, paintFlat: true, readable: true })).toMatchObject({ checkStatus: "FAILED", summary: "加载超时/待确认" });
    expect(unresolvedLaunchStatus({ iframeVisible: true, paintFlat: false, readable: false }).summary).toContain("游戏入口已打开");
    expect(unresolvedLaunchStatus({ iframeVisible: false, paintFlat: false, readable: true }).summary).toBe("加载超时/待确认");
    const stallBase = gameCheckLimits().perGameMs + gameCheckLimits().recoverMs + 20_000;
    expect(gameCheckStallLimitMs()).toBe(stallBase);
    expect(gameCheckStallLimitMs(120_000)).toBe(120_000 + gameCheckLimits().recoverMs + 20_000);
    expect(gameCheckStallLimitMs(1_000)).toBe(stallBase);
    const hungAt = Date.now();
    const hungSnapshot = await readPageSnapshot({ url: () => "https://example.test/casino/game/1", evaluate: () => new Promise(() => undefined) } as never);
    expect(Date.now() - hungAt).toBeLessThan(2_500);
    expect(hungSnapshot).toMatchObject({ path: "/casino/game/1", title: "", textSample: "", nodes: [] });
    expect(isContinueControl("继续")).toBe(true);
    expect(isContinueControl("Continue")).toBe(true);
    expect(isContinueControl("Don't show next time")).toBe(false);
    expect(isContinueControl("存款")).toBe(false);
    expect(isContinueControl("旋转")).toBe(false);
    expect(isContinueControl("继续下注")).toBe(false);
    expect(judgeEntry({ text: "游戏打开失败，请重试", title: "", gameName: "故障游戏", hasFrame: false, entryPath: "/games/broken", catalogPath: "/casino", requests: [] }).verdict).toBe("failed");
    expect(judgeEntry({ text: "", title: "", gameName: "故障游戏", hasFrame: true, entryPath: "/games/down", catalogPath: "/casino", requests: [{ purpose: "navigation", path: "/games/down", status: 500, resourceType: "document" }] }).verdict).toBe("failed");
    expect(canLaunchGame("MAINTENANCE", true)).toBe(false);
    expect(catalogFailureReason({ pagePath: "/casino", anchorCount: 67, textLength: 400 })).toContain("导航链接");
    expect(catalogFailureReason({ pagePath: "/casino", anchorCount: 0, textLength: 0 })).toContain("未加载完成");
    expect(cardsFromVisible([{ name: "首页", gameKey: "", vendor: "", statusText: "未标注", href: "/" }])).toHaveLength(0);
    expect(cardsFromVisible([{ name: "游戏01", gameKey: "g01", vendor: "演示厂商", statusText: "未标注", href: "" }])[0]?.catalogStatus).toBe("UNKNOWN");
    const launched = assessLaunchTeaching({ before: { path: "/casino", title: "目录" }, after: { path: "/casino/game/2340300-super-ace", title: "Merobet · Deportes" }, clicks: [{ name: "", path: "/casino/game/2340300-super-ace" }], hasContainer: true, hasLoadSignal: true });
    expect(launched.kind).toBe("draft");
    expect(launched.candidate?.sampleName).toBe("Super Ace");
    expect(launched.candidate?.sampleKey).toBe("2340300");
    expect(launched.notice).not.toContain("不是游戏入口");
    expect(launched.candidate?.clickEvidence).toContain("已尝试");
    expect(assessLaunchTeaching({ before: { path: "/casino" }, after: { path: "/casino/game/9-broken", textSample: "游戏打开失败，请重试" }, hasContainer: true }).kind).toBe("failed");
    expect(assessLaunchTeaching({ before: { path: "/casino" }, after: { path: "/casino" }, hasContainer: false }).missing).toEqual(["游戏路由变化", "游戏容器或加载信号"]);
    expect(classifySurfaceCard({ name: "", href: "/casino/game/2340300-super-ace", gameKey: "", vendor: "", statusText: "" }).kind).toBe("unclassified");
    expect(classifySurfaceCard({ name: "VISA", gameKey: "", vendor: "", statusText: "", href: "", context: "支付方式" }).kind).toBe("payment");
    expect(classifySurfaceCard({ name: "VISA", gameKey: "visa-slots", vendor: "演示厂商", statusText: "未标注", href: "/games/visa" }).kind).toBe("game");
    expect(cardsFromVisible([{ name: "Mastercard", gameKey: "", vendor: "", statusText: "", href: "", context: "" }])).toHaveLength(0);
    expect(requestGroup({ purpose: "navigation", path: "/casino", phase: "页面加载" }).group).toBe("navigation");
    expect(requestGroup({ purpose: "navigation", path: "/games/lucky", phase: "手动示教" }).group).toBe("game");
    expect(requestGroup({ purpose: "api", path: "/wallet/balance", phase: "页面加载" }).group).toBe("account");
    expect(batchBlockedReason({ kind: "SANDBOX", host: "betbus.example", confirmed: false })).toBe("");
    expect(batchBlockedReason({ kind: "SANDBOX", host: "betbus.example", confirmed: false, phase: "finished", reason: "没有点击。" })).toBe("");
    expect(collectStartBlockers({ environmentId: "env", runnable: true, grantStatus: "AUTHORIZED", hasPreview: true, discovered: 2, candidates: 2, demo: false, phase: "draft", pending: false })).toEqual([]);
    expect(ruleGapMessage({ phase: "draft" })).toContain("确认并保存规则");
    expect(batchBlockedReason({ kind: "LOCAL", host: "127.0.0.1", confirmed: false })).toBe("");
    expect(collectStartBlockers({ environmentId: "env", runnable: true, grantStatus: "AUTHORIZED", hasPreview: true, discovered: 2, candidates: 2, demo: false, phase: "confirmed", pending: false })).toEqual([]);
    const received = Array.from({ length: 147 }, (_, index) => index + 1);
    const gap = catalogIntegrity({
      categories: [{ kind: "all", slug: "all", complete: false, totalPage: 148, pages: 147, receivedPages: received, totalRecord: 4411, collected: 4410 } as GameCatalogFile["categories"][number]],
      games: Array.from({ length: 4410 }, (_, index) => ({ gameId: String(index + 1) })) as GameCatalogFile["games"],
      reconciliation: { allCollected: 4410, allTotalRecord: 4411, providerChecks: [{ providerCode: "CQ9", totalRecord: 181, lobbyGameCounts: 223, pageGameCounts: 181, consistent: false }] } as GameCatalogFile["reconciliation"],
    });
    expect(gap.complete).toBe(false);
    expect(gap.missingPages).toEqual([148]);
    expect(gap.label).toContain("缺少第 148 页");
    expect(gap.label).toContain("已收到 147 页、4410 条");
    expect(gap.label).toContain("去重 4410");
    expect(gap.label).toContain("预期 totalRecord 4411");
    expect(gap.investigations[0]).toMatchObject({ providerCode: "CQ9", lobbyGameCounts: 223, totalRecord: 181, pageGameCounts: 181, note: "待调查" });
    expect(collectStartBlockers({ environmentId: "env", runnable: true, grantStatus: "AUTHORIZED", hasPreview: true, discovered: 4410, candidates: 4400, demo: true, phase: "confirmed", pending: false, catalogReady: false, catalogLabel: gap.label })).toEqual([]);
    expect(gap.label).toContain("不能开始全量检查");
    expect(collectStartBlockers({ environmentId: "env", runnable: true, grantStatus: "EXPIRED", hasPreview: true, discovered: 2, candidates: 2, demo: false, phase: "draft", pending: false }).map((item) => item.text).join(" ")).toContain("登录授权已失效");
    expect(reportHeadings({ status: "PASSED", discovered: 35, attempted: 0 }).check).toBe("未开始");
    expect(reportHeadings({ status: "PASSED", discovered: 35, attempted: 0 }).catalog).toBe("已完成");
    expect(reportHeadings({ status: "PASSED", discovered: 35, attempted: 0, catalogComplete: false }).catalog).toBe("不完整");
    expect(reportHeadings({ status: "PASSED", discovered: 35, attempted: 0, errorMessage: "Worker 无法连接授权浏览器" }).check).toBe("未开始");
    expect(reportHeadings({ status: "PASSED", discovered: 100, attempted: 0, errorMessage: "登录授权已失效" }).showPassed).toBe(false);
    expect(parseCatalogProgress("热门页已显示 60/286 个游戏").total).toBe(286);
    expect(formatCatalogAmount({ collected: 60, shown: 60, total: 286, capped: true })).toContain("已采集 60/286，未采集完");
    expect(formatCatalogAmount({ collected: 6, shown: 6, total: 6, capped: false })).toBe("已采集 6/6。");
    expect(suggestEntryLocator({ name: "热门一" }).locator).toContain("getByRole");
    expect(suggestEntryLocator({}).evidence).toContain("待确认");
    expect(vendorRuleCovers("TADA", "PG")).toBe(false);
    const categoryOnly = assessLaunchTeaching({ before: { path: "/casino" }, after: { path: "/casino/category/new" }, hasContainer: false, hasLoadSignal: false });
    expect(categoryOnly.kind).toBe("insufficient");
    expect(categoryOnly.notice).toContain("不能标成已学会");
    const opened = assessLaunchTeaching({ before: { path: "/casino/category/new" }, after: { path: "/game/9-hot", title: "热门一", textSample: "热门一" }, clicks: [{ name: "热门一", gameKey: "hot-1", vendor: "TADA" }], hasContainer: true, hasLoadSignal: true });
    expect(opened.kind).toBe("draft");
    expect(opened.candidate?.locator || "").toContain("热门一");
    const failedOpen = assessLaunchTeaching({ before: { path: "/casino" }, after: { path: "/game/9-hot", textSample: "游戏打开失败" }, hasContainer: true, hasLoadSignal: false });
    expect(failedOpen.kind).toBe("failed");
    const savedPerGame = process.env.GAME_CHECK_PER_GAME_MS;
    const savedStability = process.env.GAME_CHECK_STABILITY_MS;
    delete process.env.GAME_CHECK_PER_GAME_MS;
    delete process.env.GAME_CHECK_STABILITY_MS;
    expect(gameCheckLimits().perGameMs).toBe(60_000);
    expect(gameCheckLimits().recoverMs).toBe(15_000);
    expect(parsePatrolOptions({}).skipPassed).toBe(true);
    expect(parsePatrolOptions({}).recheckFailed).toBe(false);
    expect(parsePatrolOptions({ launchTimeoutSec: 60 }).launchTimeoutMs).toBe(60_000);
    expect(parsePatrolOptions({ launchTimeoutSec: 1 }).launchTimeoutMs).toBe(5_000);
    expect(parsePatrolOptions({ recheckFailed: true, skipPassed: false })).toMatchObject({ recheckFailed: true, skipPassed: false });
    expect(parsePatrolOptions({ perVendor: 10 }).perVendor).toBe(10);
    expect(sampleCardsPerVendor([{ vendor: "甲", id: "1" }, { vendor: "甲", id: "2" }, { vendor: "乙", id: "3" }, { vendor: "乙", id: "4" }], 1, () => 0).map((item) => item.vendor)).toEqual(["甲", "乙"]);
    expect(gameCheckLimits().stabilityMs).toBe(3_000);
    expect(gameCheckLimits().stallLimit).toBe(3);
    expect(gameCheckLimits().batchSize).toBe(20);
    expect(gameCheckLimits().batchMs).toBe(180_000);
    expect(clampGameCount(286)).toBe(286);
    process.env.GAME_CHECK_PER_GAME_MS = savedPerGame;
    process.env.GAME_CHECK_STABILITY_MS = savedStability;
    expect(catalogAdvance({ grew: false, stalls: 2, shown: 60, total: 286, stallLimit: 3 }).reason).toContain("未遍历完");
    expect(catalogAdvance({ grew: true, stalls: 2, shown: 286, total: 286, stallLimit: 3 }).complete).toBe(true);
    expect(frontPageListKey("http://127.0.0.1/game/api/v1/frontPage/casino/populares")).toBe("populares");
    expect(frontPageListKey("http://127.0.0.1/game/api/v1/frontPage/casino/provider/PG")).toBe("provider/PG");
    expect(frontPageListKey("http://127.0.0.1/game/api/v1/frontPage/casino/provider/ganancias_recientes")).toBe("");
    expect(frontPageListKey("http://127.0.0.1/game/api/v1/frontPage/casino")).toBe("");
    expect(frontPageListKey("http://127.0.0.1/game/api/v1/frontPage/casino/ganancias_recientes")).toBe("");
    expect(frontPageListKey("http://127.0.0.1/game/api/list")).toBe("");
    expect(providerCodesFromAnchors([
      { href: "/casino/category/provider/ACME", text: "Acme" },
      { href: "/casino/category/provider", text: "查看全部" },
      { href: "/casino/category/provider/HIDDEN", text: "Hidden" },
      { href: "/casino/category/all", text: "全部" },
    ]).map((item) => item.providerCode)).toEqual(["ACME", "HIDDEN"]);
    expect(isLobbyFrontPage("http://127.0.0.1/game/api/v1/frontPage/casino")).toBe(true);
    expect(readFrontPageList({ data: { game_list: [{ game_id: 1, game_name: "甲" }] } }).ok).toBe(false);
    const adopted = readFrontPageList({ data: { game_list: [{ game_id: 1, game_name: "甲", game_code: "c1", provider_code: "ACME", status: 1, provider_status: 1, rtp: 96.5, player_amount: 4 }], totalRecord: 2, pageNum: 1 } });
    expect(adopted.ok).toBe(true);
    if (adopted.ok) {
      expect(JSON.stringify(adopted.games)).not.toContain("rtp");
      expect(JSON.stringify(adopted)).not.toContain("selected_provider_code");
    }
    const sameName = readFrontPageList({ data: { game_list: [{ game_id: 11, game_name: "同名", game_code: "a", provider_code: "PG", status: 1, provider_status: 1 }, { game_id: 12, game_name: "同名", game_code: "b", provider_code: "PG", status: 1, provider_status: 1 }], totalRecord: 2, totalPage: 1, pageNum: 1, selected_provider_code: ["PG"], provider: [{ provider_code: "PG", game_counts: 179 }] } });
    expect(sameName.ok).toBe(true);
    if (sameName.ok) {
      expect(sameName.games.map((item) => item.gameId)).toEqual(["11", "12"]);
      expect(sameName.providerCounts).toEqual([{ providerCode: "PG", gameCounts: 179 }]);
      expect(JSON.stringify(sameName)).not.toContain("selected_provider_code");
    }
    const paged = accumulatePages([{ pageNum: 2, games: [{ gameId: "3", gameCode: "c3", name: "丙", providerCode: "ACME", status: "2", providerStatus: "3", maintenanceVisible: false }] }, { pageNum: 1, games: [{ gameId: "1", gameCode: "c1", name: "同名", providerCode: "ACME", status: "1", providerStatus: "1", maintenanceVisible: false }, { gameId: "3", gameCode: "c3", name: "丙", providerCode: "ACME", status: "2", providerStatus: "3", maintenanceVisible: false }, { gameId: "4", gameCode: "c4", name: "同名", providerCode: "ACME", status: "1", providerStatus: "1", maintenanceVisible: false }] }]);
    expect(paged.games.map((item) => item.gameId)).toEqual(["1", "3", "4"]);
    expect(paged.pages).toBe(2);
    expect(confirmAccumulatedList({ collected: 3, totalRecord: 3, shown: 3, displayedTotal: 3 }).confirmed).toBe(true);
    expect(confirmAccumulatedList({ collected: 4719, totalRecord: 4719, shown: 30, displayedTotal: 4719 }).confirmed).toBe(true);
    expect(confirmAccumulatedList({ collected: 1, totalRecord: 5, shown: 1, displayedTotal: 5 }).reason).toContain("totalRecord");
    const reconciled = reconcileCatalog({ allIds: ["1"], allTotal: 3, categories: [{ slug: "hot", ids: ["1"] }, { slug: "extra", ids: ["9"] }], providers: [{ providerCode: "ACME", totalRecord: 2, lobbyGameCounts: 2, pageGameCounts: 4 }] });
    expect(reconciled.categoriesNotSubset).toEqual([{ slug: "extra", count: 1 }]);
    expect(reconciled.providerSumNote).toContain("totalRecord 之和");
    expect(reconciled.providerSumNote).toContain("相差");
    expect(reconciled.providerChecks[0]?.consistent).toBe(false);
    expect(loadMoreBudget(10, 2000)).toBe(9);
    expect(loadMoreBudget(10, 2000, null, 3)).toBe(12);
    expect(loadMoreBudget(158, 2000, null, 3)).toBe(160);
    expect(loadMoreBudget(1, 2000)).toBe(0);
    expect(loadMoreBudget(5000, 2000)).toBe(2000);
    expect(decideCatalogDepth({ kind: "all", totalRecord: 1000 })).toBe("full");
    expect(decideCatalogDepth({ kind: "category", totalRecord: 300 })).toBe("full");
    expect(decideCatalogDepth({ kind: "category", totalRecord: 301 })).toBe("first");
    expect(decideCatalogDepth({ kind: "category", totalRecord: 301, displayedTotal: 200 })).toBe("full");
    expect(decideCatalogDepth({ kind: "category", totalRecord: 301, deep: true })).toBe("full");
    expect(decideCatalogDepth({ kind: "provider", totalRecord: 179, lobbyGameCounts: 179, pageGameCounts: 179 })).toBe("first");
    expect(decideCatalogDepth({ kind: "provider", totalRecord: 179, lobbyGameCounts: 180, pageGameCounts: 179 })).toBe("full");
    expect(decideCatalogDepth({ kind: "provider", totalRecord: 179, lobbyGameCounts: 179, pageGameCounts: 179, deep: true })).toBe("full");
    expect(confirmEmptyCategory({ totalRecord: 0, collected: 0, cardCount: 0 })).toBe(true);
    expect(confirmEmptyCategory({ totalRecord: 0, collected: 0, cardCount: 1 })).toBe(false);
    const reported = menuReport({ menu: [{ name: "仅菜单", group: "其它", matchTag: "solo" }, { name: "帮助入口", group: "服务", matchTag: "help" }], categoryLinks: [], pageLinks: [{ path: "/info/help", text: "帮助入口" }], observed: [] });
    expect(reported.find((item) => item.name === "仅菜单")?.conclusion).toBe("没有链接");
    expect(reported.find((item) => item.name === "帮助入口")?.conclusion).toBe("链接指向 /info/help");
    const seen = { blank: false, readable: true };
    const blankShot = { blank: true, readable: true };
    const humans = [
      ...["可进一", "可进二", "可进三", "可进四", "可进五"].map((name) => ({ name, human: "可进入", verdict: judgeEntry({ text: name, title: name, gameName: name, hasFrame: true, entryPath: `/game/${name}`, catalogPath: "/casino", vision: seen, requests: [] }).verdict, vision: visionFromPixels({ width: 320, height: 240, blankRatio: 0.1, mean: 80, readable: true }) })),
      ...["失败一", "失败二", "失败三", "失败四", "失败五"].map((name) => ({ name, human: "不可进入", verdict: judgeEntry({ text: "游戏打开失败", title: name, gameName: name, hasFrame: false, entryPath: `/game/${name}`, catalogPath: "/casino", vision: blankShot, requests: [] }).verdict, vision: visionFromPixels({ width: 320, height: 240, blankRatio: 0.99, mean: 250, readable: true }) })),
    ];
    expect(humans.filter((item) => item.human === "可进入" && item.verdict === "passed" && item.vision.uiRendered && item.vision.betExecuted === false)).toHaveLength(5);
    expect(humans.filter((item) => item.human === "不可进入" && item.verdict === "failed" && item.vision.blank)).toHaveLength(5);
    expect(classifyControl({ name: "旋转", testId: "spin" }).kind).toBe("可能产生业务副作用");
    expect(classifyControl({ name: "旋转", testId: "spin" }).agentClick).toBe("禁止");
    expect(classifyControl({ name: "关闭" }).kind).toBe("导航/关闭");
    expect(classifyControl({ name: "投注额" }).kind).toBe("信息展示");
    expect(classifyControl({ name: "神秘按钮" }).reason).toContain("无法可靠识别");
    const blankEntry = judgeEntry({ text: "空白游戏", title: "空白游戏", gameName: "空白游戏", hasFrame: true, entryPath: "/games/blank-canvas", catalogPath: "/vision", vision: blankShot, requests: [] });
    expect(blankEntry.verdict).toBe("review");
    expect(blankEntry.basis).toContain("空白");
    expect(judgeEntry({ text: "只在正文", title: "其他标题", gameName: "只在正文", hasFrame: true, entryPath: "/g", catalogPath: "/c", requireTitle: true, vision: seen, requests: [] }).verdict).toBe("review");
    expect(judgeEntry({ text: "只在正文", title: "其他标题", gameName: "只在正文", hasFrame: true, entryPath: "/g", catalogPath: "/c", requireTitle: false, vision: seen, requests: [] }).verdict).toBe("passed");
    expect(judgeEntry({ text: "无画面", title: "无画面", gameName: "无画面", hasFrame: false, entryPath: "/g", catalogPath: "/c", requireCanvas: true, vision: seen, requests: [] }).verdict).toBe("review");
    expect(judgeEntry({ text: "无画面", title: "无画面", gameName: "无画面", hasFrame: false, entryPath: "/g", catalogPath: "/c", requireCanvas: false, vision: seen, requests: [] }).verdict).toBe("passed");
    const longNote = "界面说明".repeat(200);
    const detail: CheckEvidence = { kind: "evidence", reason: "启动请求失败：GET /games/mystery 404", statusCode: 404, failedRequests: [{ method: "GET", path: "/games/mystery", status: 404 }], consoleErrors: ["页面脚本错误"], retried: true, note: longNote };
    const evidenceText = formatCheckEvidence(detail, 500);
    expect(evidenceText).toContain("已自动重试一次。");
    expect(evidenceText).toContain("启动请求失败：GET /games/mystery 404");
    expect(evidenceText).toContain("状态码 404");
    expect(evidenceText.length).toBeLessThanOrEqual(500);
    expect(isAllowedGameHost("games.example")).toBe(false);
    process.env.GAME_CHECK_ALLOWED_HOSTS = "games.example, cdn.test";
    expect(isAllowedGameHost("games.example")).toBe(true);
    expect(isAllowedGameHost("evil.example")).toBe(false);
    delete process.env.GAME_CHECK_ALLOWED_HOSTS;
    expect(() => assertNoCoordinateRule({ x: 12, y: 40 })).toThrow(/坐标/);
    expect(redactSurfaceText("余额 88.00 投注额 2.5")).not.toContain("88");
    const surface = buildSurfaceReport({ pagePath: "/game/1", gameName: "成功样本", hasFrame: true, leftCatalog: true, frames: [{ accessible: false, url: "https://games.example/play?token=abc" }], controls: [{ name: "旋转", testId: "spin" }] });
    expect(surface.stages).toEqual(expect.arrayContaining(["入口已打开", "界面已渲染", "需要人工确认"]));
    expect(surface.betExecuted).toBe(false);
    expect(surface.note).toContain("不是投注成功");
    expect(JSON.stringify(surface)).not.toContain("token");
    const links = selectCatalogLinks("http://127.0.0.1:9", [
      { text: "查看全部", href: "/casino/category/new" },
      { text: "下一页", href: "/casino/category/new?page=2" },
      { text: "存款", href: "/deposit/now" },
      { text: "幸运轮", href: "/games/lucky" },
    ], "/shelf");
    expect(links.links.map((item) => item.path)).toEqual(["/casino/category/new", "/casino/category/new?page=2"]);
    expect(catalogPageKey("/casino/category/new?page=2")).not.toBe(catalogPageKey("/casino/category/new"));
    expect(catalogPageKey("/casino/category/new?page=2")).not.toBe(catalogPageKey("/casino/category/new?page=3"));
    expect(catalogPageKey("/casino/category/new?b=1&page=2")).toBe(catalogPageKey("/casino/category/new?page=2&b=1"));
    expect(catalogPageKey("/casino/category/new?page=2&utm_source=a&gclid=1&fbclid=2&_ga=3")).toBe(catalogPageKey("/casino/category/new?utm_campaign=b&page=2"));
    const samePage = selectCatalogLinks("http://127.0.0.1:9", [
      { text: "下一页", href: "/casino/category/new?utm_source=a&page=2" },
      { text: "下一页", href: "/casino/category/new?page=2&gclid=9" },
      { text: "下一页", href: "/casino/category/new?page=3" },
    ], "/casino/category/new");
    expect(samePage.links.map((item) => item.path)).toEqual(["/casino/category/new?page=2", "/casino/category/new?page=3"]);
    expect(links.skipped.some((item) => item.reason.includes("资金"))).toBe(true);
    expect(catalogCoverage({ start: "/shelf", categoryPages: 2, unscanned: 1 })).toContain("仍有 1 页未扫描");
    expect(interpretCards([{ name: "新游戏", gameKey: "new-1", vendor: "演示厂商", statusText: "未标注", href: "/shelf/win" }, { name: "新游戏重复名", gameKey: "new-1", vendor: "演示厂商", statusText: "未标注", href: "/shelf/win" }])).toHaveLength(1);
    const collected = teachingCollection({ before: { path: "/casino", title: "目录", textSample: "", nodes: [] }, after: { path: "/games/ok", title: "真实游戏", textSample: "", nodes: [{ tag: "canvas", text: "", width: 320, height: 240, marker: "" }] }, clicks: [{ name: "真实游戏", gameKey: "ok", vendor: "演示", href: "/games/ok?token=secret-value" }], requests: [{ method: "GET", path: "/games/ok?token=secret-value", status: 200 }], errors: [], candidate: null });
    expect(collected.clickCount).toBe(1);
    expect(collected.pageChangeCount).toBe(3);
    expect(collected.hasContainer).toBe(true);
    expect(JSON.stringify(collected)).not.toContain("secret-value");
    expect(judgeEntry({ text: "加载中", title: "", gameName: "幸运轮", hasFrame: false, entryPath: "/games/lucky", catalogPath: "/casino", requests: [{ purpose: "navigation", path: "/games/lucky", status: 200, resourceType: "document" }] }).verdict).toBe("review");
    const rows = Array.from({ length: 12 }, (_, index) => ({ name: `游戏${index}`, gameKey: `g${index}`, vendor: index === 1 ? "其他厂商" : "演示", catalogStatus: index === 0 ? "UNKNOWN" : "OPEN", statusText: index === 0 ? "未标注" : "已开启", foundVia: "页面卡片", discoveredAt: "2026-11-04T00:00:00.000Z" }));
    const parsed = parseDiscoveryCommand({ section: "games", page: 2, pageSize: 10, status: "OPEN", q: "游戏" });
    if ("error" in parsed) throw new Error(parsed.error);
    const view = presentDiscovery({ games: rows, requests: [{ method: "GET", path: "/app.js", resourceType: "script", purpose: "static", status: 200, contentType: "text/javascript", queryNames: ["token"] }], confirmedKeys: [], command: parsed.command });
    expect(view.total).toBe(11);
    expect(view.items).toHaveLength(1);
    expect(view.items.some((item) => "catalogStatus" in item && item.catalogStatus === "UNKNOWN")).toBe(false);
    const hidden = presentDiscovery({ games: rows, requests: [{ method: "GET", path: "/app.js", resourceType: "script", purpose: "static", status: 200, contentType: "text/javascript", queryNames: ["kind"] }, { method: "GET", path: "/games", resourceType: "fetch", purpose: "api", status: 200, contentType: "application/json", queryNames: [] }], confirmedKeys: [], command: { ...parsed.command, section: "requests", page: 1, status: "", q: "" } });
    expect(hidden.items.some((item) => "path" in item && item.path === "/app.js")).toBe(false);
    expect(hidden.items.some((item) => "path" in item && item.path === "/games")).toBe(true);
    const shown = presentDiscovery({ games: [], requests: [{ method: "GET", path: "/app.js", resourceType: "script", purpose: "static", status: 200, contentType: "text/javascript", queryNames: ["kind"] }], confirmedKeys: [], command: { ...parsed.command, section: "requests", page: 1, includeStatic: true, status: "", q: "" } });
    expect(shown.items.some((item) => "path" in item && item.path === "/app.js")).toBe(true);
    expect(JSON.stringify(shown)).not.toContain("token");
    const selected = presentDiscovery({ games: rows, requests: [], confirmedKeys: ["g0"], command: { ...parsed.command, section: "games", scope: "selected", format: "tsv", keys: [gameRowId({ gameKey: "g0", name: "游戏0" })], page: 1, status: "", q: "" } });
    expect(selected.text).toContain("游戏0");
    expect(selected.text).toContain("页面未标注状态");
    expect(selected.text).toContain("未检查");
    expect(selected.text).not.toContain("状态依据");
    expect(gamesToTsv([])).toContain("游戏名称");
    const checked = presentDiscovery({
      games: [
        { name: "成功样本", gameKey: "ok", vendor: "演示", catalogStatus: "UNKNOWN", statusText: "未标注", checkStatus: "PASSED", checkedAt: "2026-11-04T00:00:00.000Z" },
        { name: "失败样本", gameKey: "bad", vendor: "演示", catalogStatus: "OPEN", statusText: "已开启", checkStatus: "FAILED", checkedAt: "2026-11-04T00:00:00.000Z" },
        { name: "维护样本", gameKey: "maint", vendor: "演示", catalogStatus: "MAINTENANCE", statusText: "维护中", checkStatus: "SKIPPED", skipReason: "页面状态为维护中，未启动", checkedAt: "2026-11-04T00:00:00.000Z" },
      ],
      requests: [],
      confirmedKeys: [],
      command: { ...parsed.command, section: "games", scope: "all", format: "tsv", page: 1, status: "", q: "" },
    });
    expect(checked.text).toContain("进入成功");
    expect(checked.text).toContain("进入失败");
    expect(checked.text).toContain("已跳过");
    expect(checked.text).not.toContain("token");
    expect(checked.text).not.toContain("状态依据");
    const rejected = parseDiscoveryCommand({ section: "games", pageSize: 500 });
    expect("error" in rejected ? rejected.error : "").toMatch(/每页条数/);
    expect(observationFromUrl({ origin, rawUrl: "https://evil.example/play", method: "GET", status: 0, contentType: "", durationMs: 0, pagePath: "/casino" })?.review).toBe("待管理员确认");
    expect(decideHref(origin, "/games/lucky").kind).toBe("same");
    expect(decideHref(origin, "/bet/now").kind).toBe("unsafe");
    expect(decideHref(origin, "https://evil.example/play").kind).toBe("cross");
    const card = cardFromGameLink(origin, "/casino/game/2340313-bombing-fishing?gameCode=20&gameName=Bombing+Fishing&gameId=2340313&providerCode=TADA", "");
    expect(card).toMatchObject({ name: "Bombing Fishing", gameKey: "2340313", vendor: "TADA", statusText: "未标注" });
    expect(cardFromGameLink(origin, "/casino/game/maint?gameName=维护中的游戏", "维护中")?.statusText).toBe("维护中");
    expect(judgeEntry({ text: "游戏打开失败，请重试", title: "", gameName: "Bombing Fishing", hasFrame: true, entryPath: "/g", catalogPath: "/c", requests: [] }).verdict).toBe("failed");
    expect(judgeEntry({ text: "TaDa GAMING", title: "TaDa GAMING", gameName: "Bombing Fishing", hasFrame: false, entryPath: "/g", catalogPath: "/c", vision: { blank: false, readable: true }, requests: [] }).verdict).toBe("review");
    expect(judgeEntry({ text: "Bombing Fishing", title: "Bombing Fishing", gameName: "Bombing Fishing", hasFrame: true, entryPath: "/g", catalogPath: "/c", vision: { blank: false, readable: true }, requests: [] }).verdict).toBe("passed");
  });

  it("本地 Mock 完成授权、目录预览、跳过和停止，并且不保存明文登录态", async () => {
    const { member, outsider, teammate, project, environment } = await fixture();
    await expect(beginManualLogin(outsider, { projectId: project.id, environmentId: environment.id })).rejects.toMatchObject({ status: 403 });
    const grant = await authorized(member, project.id, environment.id);
    const stored = await prisma.loginGrant.findUniqueOrThrow({ where: { id: grant.item.id } });
    expect(stored.storageEnc).toBeTruthy();
    expect(stored.storageEnc || "").not.toContain("mock-session");
    expect(stored.storageEnc || "").not.toContain("user-ok");
    expect(decryptLoginState(stored.storageEnc || "").cookies.some((cookie) => cookie.name === "mock-session")).toBe(true);
    expect(JSON.stringify(grant)).not.toContain("mock-session");
    expect(hasLiveLogin(grant.item.id)).toBe(true);

    const preview = await previewGameCatalog(member, { grantId: grant.item.id });
    expect(preview.counts).toMatchObject({ open: 5, maintenance: 1, closed: 1, unknown: 1 });
    expect(preview.catalogSource).toBe("页面渲染");
    expect(preview.observations.some((item) => item.path === "/catalog-feed" && item.queryNames.includes("kind"))).toBe(true);
    expect(preview.observations.some((item) => item.path === "evil.example" && item.review === "待管理员确认")).toBe(true);
    expect(JSON.stringify(preview)).not.toContain("secret-value");
    expect(JSON.stringify(preview)).not.toContain("/bet/now");
    await expect(previewGameCatalog(teammate, { grantId: grant.item.id })).rejects.toMatchObject({ status: 404 });
    const sample = await observeGameSample(member, { grantId: grant.item.id, gameKey: "lucky" });
    expect(sample.candidate.reliable).toBe(true);
    expect(sample.candidate.success.every((item) => item.status === "已观察")).toBe(true);
    expect(sample.candidate.unverified.every((item) => item.status === "待确认")).toBe(true);
    expect(JSON.stringify(sample)).not.toContain("secret-value");
    const matched = await previewCriterionMatch(member, { grantId: grant.item.id });
    expect(matched.signalsFound).toBe(true);
    expect(matched.matchedCards.some((card) => card.gameKey === "lucky")).toBe(true);
    await confirmGameCriterion(member, { grantId: grant.item.id, confirm: true });

    const created = await createGameCheck(member, { snapshotId: await confirmedSnapshot(grant.item.id), grantId: grant.item.id, maxGames: 8 });
    await processGameCheck(created.item.id);
    const report = await getGameCheck(member, created.item.id);
    expect(report.item.executionMode).toBe("MOCK");
    expect(report.item.status).toBe("FAILED");
    expect(report.item.stopKind).toBe("NONE");
    const byKey = Object.fromEntries(report.item.items.map((item) => [item.gameKey, item]));
    expect(report.item.catalog).toMatchObject({ discovered: 8, limit: 8 });
    expect((report.item.catalog as { attempted?: number }).attempted).toBeGreaterThan(0);
    expect((report.item.catalog as { attempted?: number }).attempted).toBeLessThan(8);
    expect(byKey.lucky.checkStatus).toBe("PASSED");
    expect(byKey.lucky.network.some((note) => note.path === "/games/lucky" && !("cookie" in note))).toBe(true);
    expect(byKey.broken.checkStatus).toBe("FAILED");
    expect(byKey.broken.hasScreenshot).toBe(true);
    expect(byKey.bet.checkStatus).toBe("SKIPPED");
    expect(byKey.maint.checkStatus).toBe("SKIPPED");
    expect(byKey.closed.checkStatus).toBe("SKIPPED");
    expect(byKey.mystery.checkStatus).toBe("FAILED");
    expect(byKey.mystery.evidence).toContain("失败阶段：加载期限");
    expect(byKey.mystery.evidence).toContain("GET /games/mystery 404");
    expect(byKey.mystery.summary).not.toContain("进入成功");
    expect(byKey.ext.checkStatus).toBe("NEEDS_HUMAN");
    expect(byKey.ext.stopKind).toBe("NONE");
    expect(byKey.ext.summary).toContain("白名单");
    expect(byKey.later.checkStatus).toBe("FAILED");
    expect(byKey.mystery.evidenceDetail?.retried).toBe(false);
    expect(byKey.mystery.evidenceDetail?.statusCode).toBe(404);
    expect(byKey.mystery.evidenceDetail?.failedRequests.some((item) => item.path === "/games/mystery" && item.status === 404)).toBe(true);
    expect(hits["/games/lucky"]).toBeGreaterThan(0);
    expect(hits["/games/broken"]).toBeGreaterThan(0);
    expect(hits["/bet/now"] || 0).toBe(0);
    expect(hits["/games/maint"] || 0).toBe(0);
    expect(hits["/games/closed"] || 0).toBe(0);
    expect(hits["/games/mystery"]).toBeGreaterThan(0);
    expect(hits["/games/later"] || 0).toBeGreaterThan(0);
    expect(JSON.stringify(report)).not.toContain("mock-session");
    expect(JSON.stringify(report)).not.toContain("secret-value");
    await expect(getGameCheck(outsider, created.item.id)).rejects.toMatchObject({ status: 404 });
    const audit = await prisma.auditLog.findFirst({ where: { action: "game.check.start" } });
    expect(audit?.detail).toContain("本地 Mock");
  }, 90_000);

  it("发现清单在服务端筛选，默认隐藏静态资源，并且隔离权限", async () => {
    const { member, teammate, project, environment } = await fixture();
    const grant = await authorized(member, project.id, environment.id);
    const preview = await previewGameCatalog(member, { grantId: grant.item.id });
    const feed = preview.observations.find((item) => item.path === "/catalog-feed");
    expect(feed?.purpose).toBe("static");
    expect(JSON.stringify(preview.observations)).not.toContain("secret-value");
    const hidden = listed(await queryGameDiscovery(member, { grantId: grant.item.id, section: "requests", page: 1, pageSize: 20 }));
    expect(hidden.items.some((item) => "path" in item && item.path === "/catalog-feed")).toBe(false);
    const shown = listed(await queryGameDiscovery(member, { grantId: grant.item.id, section: "requests", page: 1, pageSize: 50, includeStatic: true }));
    expect(shown.items.some((item) => "path" in item && item.path === "/catalog-feed")).toBe(true);
    const unknown = listed(await queryGameDiscovery(member, { grantId: grant.item.id, section: "games", page: 1, pageSize: 10, status: "UNKNOWN", q: "未知" }));
    expect(unknown.total).toBe(1);
    expect(unknown.items[0]).toMatchObject({ catalogStatus: "UNKNOWN", executable: true, confirmed: false });
    await confirmUnknownGame(member, { grantId: grant.item.id, gameKey: "mystery" });
    const confirmed = listed(await queryGameDiscovery(member, { grantId: grant.item.id, section: "games", page: 1, pageSize: 10, status: "UNKNOWN", q: "未知" }));
    expect(confirmed.items[0]).toMatchObject({ executable: true, confirmed: true });
    const copied = exported(await queryGameDiscovery(member, { grantId: grant.item.id, section: "games", format: "tsv", scope: "selected", keys: ["lucky|幸运轮"], page: 1, pageSize: 10 }));
    expect(copied.text).toContain("幸运轮");
    expect(copied.text).not.toContain("secret-value");
    const filtered = exported(await queryGameDiscovery(member, { grantId: grant.item.id, section: "games", format: "tsv", scope: "filtered", status: "OPEN", page: 1, pageSize: 10 }));
    expect(filtered.text).toContain("幸运轮");
    expect(filtered.text).not.toContain("未知游戏");
    await expect(queryGameDiscovery(teammate, { grantId: grant.item.id, section: "games", page: 1, pageSize: 10 })).rejects.toMatchObject({ status: 404 });
    await expect(queryGameDiscovery(member, { grantId: grant.item.id, section: "games", pageSize: 500 })).rejects.toMatchObject({ status: 400 });
  }, 60_000);

  it("遇到验证挑战时停止，不打开游戏", async () => {
    mode = "challenge";
    const { member, project, environment } = await fixture();
    const grant = await authorized(member, project.id, environment.id);
    const preview = await previewGameCatalog(member, { grantId: grant.item.id });
    expect(preview.needsHuman).toBe(true);
    await expect(createGameCheck(member, { snapshotId: await confirmedSnapshot(grant.item.id), grantId: grant.item.id, maxGames: 3 })).rejects.toMatchObject({ status: 400 });
    expect(hits["/games/lucky"] || 0).toBe(0);
  }, 60_000);

  it("没有目录标记时失败，不伪造通过", async () => {
    mode = "empty";
    const { member, project, environment } = await fixture();
    const grant = await authorized(member, project.id, environment.id);
    const preview = await previewGameCatalog(member, { grantId: grant.item.id });
    expect(preview.discovered).toBe(0);
    await expect(createGameCheck(member, { snapshotId: await confirmedSnapshot(grant.item.id), grantId: grant.item.id, maxGames: 3 })).rejects.toThrow(/目录解析失败/);
    expect(hasLiveLogin(grant.item.id)).toBe(true);
  }, 60_000);

  it("取消排队中的任务后不会打开游戏", async () => {
    const { member, project, environment } = await fixture();
    const grant = await authorized(member, project.id, environment.id);
    await previewGameCatalog(member, { grantId: grant.item.id });
    await observeGameSample(member, { grantId: grant.item.id, gameKey: "lucky" });
    await previewCriterionMatch(member, { grantId: grant.item.id });
    await confirmGameCriterion(member, { grantId: grant.item.id, confirm: true });
    hits["/games/lucky"] = 0;
    const created = await createGameCheck(member, { snapshotId: await confirmedSnapshot(grant.item.id), grantId: grant.item.id, maxGames: 3 });
    await cancelGameCheck(member, created.item.id);
    await processGameCheck(created.item.id);
    const report = await getGameCheck(member, created.item.id);
    expect(report.item.status).toBe("CANCELLED");
    expect(report.item.finishedAt).toBeTruthy();
    expect(report.item.items).toHaveLength(0);
    expect(hits["/games/lucky"] || 0).toBe(0);
  }, 60_000);

  it("从渲染卡片读取待验证候选，失败时只给一条诊断", async () => {
    const { member, project, environment } = await fixture();
    const grant = await authorized(member, project.id, environment.id);
    const preview = await previewGameCatalog(member, { grantId: grant.item.id, startPath: "/tiles" });
    expect(preview.discovered).toBe(35);
    expect(preview.counts).toMatchObject({ open: 0, maintenance: 2, closed: 0, unknown: 33 });
    expect(preview.notice).not.toContain("没有链接");
    expect(JSON.stringify(preview)).not.toContain("secret-value");
    expect(preview.observations.some((item) => item.path === "/tiles")).toBe(true);
    expect(preview.observations.some((item) => item.purpose === "static")).toBe(true);
    const nav = await previewGameCatalog(member, { grantId: grant.item.id, startPath: "/nav" });
    expect(nav.discovered).toBe(0);
    expect(nav.notice).toContain("目录发现失败");
    expect(nav.notice).not.toContain("没有链接");
    expect(nav.notice).not.toContain("[data-game-card]");
    const blank = await previewGameCatalog(member, { grantId: grant.item.id, startPath: "/blank" });
    expect(blank.discovered).toBe(0);
    expect(blank.notice).toContain("未加载完成");
    const one = await previewGameCatalog(member, { grantId: grant.item.id, startPath: "/one" });
    expect(one.counts).toMatchObject({ maintenance: 1, closed: 1, unknown: 1 });
    const created = await createGameCheck(member, { snapshotId: await confirmedSnapshot(grant.item.id), grantId: grant.item.id, startPath: "/one" });
    await processGameCheck(created.item.id);
    const report = await getGameCheck(member, created.item.id);
    const byKey = Object.fromEntries(report.item.items.map((item) => [item.gameKey, item]));
    expect(byKey.g01.checkStatus).toBe("PASSED");
    expect(byKey.g02.checkStatus).toBe("SKIPPED");
    expect(byKey.g03.checkStatus).toBe("SKIPPED");
    expect(byKey.g01.evidence).toContain("游戏画面");
  }, 60_000);

  it("支付方式不进游戏表，示教点击本身不能判成功", async () => {
    const { member, project, environment } = await fixture();
    const grant = await authorized(member, project.id, environment.id);
    const preview = await previewGameCatalog(member, { grantId: grant.item.id, startPath: "/mixed" });
    const names = preview.games.map((game) => game.name);
    expect(names).toContain("真实游戏");
    expect(names).toContain("维护样本");
    expect(names).toContain("未标注游戏");
    for (const brand of ["VISA", "Mastercard", "SPEI", "OXXO Pay", "7-Eleven", "限时广告", "体育", "客服"]) expect(names).not.toContain(brand);
    expect(preview.games.find((game) => game.gameKey === "ok")?.catalogStatus).toBe("OPEN");
    expect(preview.games.find((game) => game.gameKey === "maint2")?.catalogStatus).toBe("MAINTENANCE");
    expect(preview.games.find((game) => game.gameKey === "plain")?.catalogStatus).toBe("UNKNOWN");
    expect(preview.games.every((game) => game.recognition)).toBe(true);
    expect(preview.unclassified.some((card) => card.name === "VISA" && card.kind === "payment")).toBe(true);
    expect(preview.unclassified.some((card) => card.name === "限时广告")).toBe(true);
    expect(preview.observations.some((item) => item.path === "/mixed" && item.phase === "页面加载")).toBe(true);
    expect(preview.observations.every((item) => item.phase !== "手动示教")).toBe(true);
    const hidden = listed(await queryGameDiscovery(member, { grantId: grant.item.id, section: "requests", page: 1, pageSize: 50 }));
    expect(hidden.items.some((item) => item.path === "/wallet/balance" || item.path === "/promo/banner" || item.path === "/tile.png")).toBe(false);
    const emptyTeach = await finishGameTeaching(member, { grantId: grant.item.id }).catch((error: Error) => error);
    expect(emptyTeach).toBeInstanceOf(Error);
    await startGameTeaching(member, { grantId: grant.item.id });
    const noClick = await finishGameTeaching(member, { grantId: grant.item.id });
    expect(noClick.status).toBe("review");
    expect(noClick.notice).toContain("没有生成规则草稿");
    await startGameTeaching(member, { grantId: grant.item.id });
    const page = liveSession(grant.item.id)?.page;
    if (!page) throw new Error("授权浏览器不在");
    await page.click("img[alt='VISA']");
    const stopped = await finishGameTeaching(member, { grantId: grant.item.id });
    expect(stopped.status).toBe("needs-confirm");
    expect(stopped.notice).toContain("支付");
    expect(stopped.candidate).toBeNull();
    await startGameTeaching(member, { grantId: grant.item.id });
    await page.click("a[href='/games/ok']");
    await page.waitForSelector("canvas");
    const taught = await finishGameTeaching(member, { grantId: grant.item.id });
    expect(taught.candidate?.reliable).toBe(true);
    expect(taught.candidate?.clickEvidence).toContain("已尝试");
    expect(taught.candidate?.success.some((item: { id: string }) => item.id === "canvas")).toBe(true);
    expect(taught.network.some((item) => item.path === "/games/ok" && item.phase === "手动示教")).toBe(true);
    expect(await prisma.gameParserRule.count()).toBe(0);
    await correctCatalogCard(member, { grantId: grant.item.id, gameKey: "plain", name: "未标注游戏" });
    const games = listed(await queryGameDiscovery(member, { grantId: grant.item.id, section: "games", page: 1, pageSize: 20 }));
    expect(games.items.some((item) => item.gameKey === "plain")).toBe(false);
    expect(await prisma.gameParserRule.count()).toBe(0);
    expect(hits["/wallet/balance"]).toBe(1);
    expect(JSON.stringify(taught)).not.toContain("secret-value");
  }, 60_000);

  it("示教记录可回读，确认后规则才生效，失败和授权过期不会假装已保存", async () => {
    const { member, outsider, project, environment } = await fixture();
    const grant = await authorized(member, project.id, environment.id);
    await previewGameCatalog(member, { grantId: grant.item.id, startPath: "/mixed" });
    await startGameTeaching(member, { grantId: grant.item.id });
    const missed = await finishGameTeaching(member, { grantId: grant.item.id });
    expect(missed.record.reliable).toBe(false);
    expect(missed.record.reason).toContain("没有生成规则草稿");
    await expect(confirmGameCriterion(member, { recordId: missed.record.id, confirm: true })).rejects.toThrow(/没有生成规则草稿/);
    expect(await prisma.gameParserRule.count()).toBe(0);
    await startGameTeaching(member, { grantId: grant.item.id });
    const page = liveSession(grant.item.id)?.page;
    if (!page) throw new Error("授权浏览器不在");
    await page.click("a[href='/games/ok']");
    await page.waitForSelector("canvas");
    const taught = await finishGameTeaching(member, { grantId: grant.item.id });
    expect(taught.record.reliable).toBe(true);
    expect(taught.record.clickCount).toBeGreaterThan(0);
    await previewGameCatalog(member, { grantId: grant.item.id, startPath: "/mixed" });
    const listed = await listTeachingState(member, project.id, environment.id);
    expect(listed.phase).toBe("draft");
    expect(listed.records).toHaveLength(2);
    expect(listed.records.some((item) => item.id === missed.record.id)).toBe(true);
    expect(listed.blocker).toContain("确认并保存规则");
    expect(listed.blocker).not.toContain("请重新示教并确认规则");
    await expect(confirmGameCriterion(outsider, { recordId: taught.record.id, confirm: true })).rejects.toMatchObject({ status: 403 });
    await prisma.loginGrant.update({ where: { id: grant.item.id }, data: { expiresAt: new Date(Date.now() - 1000) } });
    await expect(startGameTeaching(member, { grantId: grant.item.id })).rejects.toThrow(/重新连接/);
    const saved = await confirmGameCriterion(member, { recordId: taught.record.id, confirm: true });
    expect(saved.notice).toBe("规则已确认");
    expect(saved.item.version).toBe(1);
    const reread = await listTeachingState(member, project.id, environment.id);
    expect(reread.phase).toBe("confirmed");
    expect(reread.rule?.confirmedBy).toBe(member.name);
    expect(reread.rule?.version).toBe(1);
    expect(reread.records).toHaveLength(2);
    expect(collectStartBlockers({ environmentId: environment.id, runnable: true, grantStatus: "AUTHORIZED", hasPreview: true, discovered: 3, candidates: 2, demo: false, phase: reread.phase, pending: false })).toEqual([]);
    expect(JSON.stringify(reread)).not.toContain("secret-value");
    expect(JSON.stringify(reread)).not.toContain("cookie");
  }, 60_000);

  it("删除示教记录后历史不再显示，已确认规则仍保留", async () => {
    const { member, outsider, project, environment } = await fixture();
    const created = await createManualDraft(member, { projectId: project.id, environmentId: environment.id });
    await saveObservedRule(member, {
      projectId: project.id,
      environmentId: environment.id,
      candidate: {
        vendor: "Acme",
        gameType: "slot",
        sampleName: "样本",
        reliable: true,
        success: [{ id: "canvas", status: "已观察" }, { id: "title", status: "已观察" }],
        notice: "已观察",
      },
    });
    await expect(deleteTeachingRecord(outsider, { recordId: created.record.id })).rejects.toMatchObject({ status: 403 });
    const removed = await deleteTeachingRecord(member, { recordId: created.record.id });
    expect(removed.notice).toContain("已删除这条示教记录");
    expect(await prisma.gameTeachingRecord.findUnique({ where: { id: created.record.id } })).toBeNull();
    const listed = await listTeachingState(member, project.id, environment.id);
    expect(listed.records.some((item) => item.id === created.record.id)).toBe(false);
    expect(listed.rule?.version).toBe(1);
    expect(await prisma.gameParserRule.count()).toBe(1);
  });

  it("目录卡片没有名称时，真实游戏路由和容器仍生成待确认草稿", async () => {
    const { member, project, environment } = await fixture();
    const grant = await authorized(member, project.id, environment.id);
    await previewGameCatalog(member, { grantId: grant.item.id, startPath: "/bare" });
    const page = liveSession(grant.item.id)?.page;
    if (!page) throw new Error("授权浏览器不在");
    await startGameTeaching(member, { grantId: grant.item.id });
    await page.click("img#idle");
    const idle = await finishGameTeaching(member, { grantId: grant.item.id });
    expect(idle.record.reliable).toBe(false);
    expect(idle.notice).toContain("缺少");
    expect(idle.notice).not.toContain("不是游戏入口");
    const origin = new URL(page.url()).origin;
    await page.goto(`${origin}/bare`);
    await startGameTeaching(member, { grantId: grant.item.id });
    await page.click("a[href='/game/9-broken']");
    await page.waitForURL("**/game/9-broken");
    const failed = await finishGameTeaching(member, { grantId: grant.item.id });
    expect(failed.record.reliable).toBe(false);
    expect(failed.notice).toContain("游戏打开失败");
    expect(failed.notice).not.toContain("不是游戏入口");
    expect(failed.notice).toContain("游戏打开失败");
    expect(failed.notice).not.toContain("不是游戏入口");
    await page.goto(`${origin}/bare`);
    await startGameTeaching(member, { grantId: grant.item.id });
    await page.click("a[href='/game/2340300-super-ace']");
    await page.waitForURL("**/game/2340300-super-ace");
    await page.waitForSelector("canvas");
    const taught = await finishGameTeaching(member, { grantId: grant.item.id });
    expect(taught.record.launchDraft).toBe(true);
    expect(taught.record.sampleName).toBe("Super Ace");
    expect(taught.notice).toContain("待确认");
    expect(taught.notice).not.toContain("不是游戏入口");
    expect(taught.record.clickEvidence).toContain("已尝试");
    expect(await prisma.gameParserRule.count()).toBe(0);
    const saved = await confirmGameCriterion(member, { recordId: taught.record.id, confirm: true });
    expect(saved.notice).toBe("规则已确认");
    const reread = await listTeachingState(member, project.id, environment.id);
    expect(reread.phase).toBe("confirmed");
    expect(reread.records.find((item) => item.id === taught.record.id)?.afterPath).toBe("/game/2340300-super-ace");
    expect(JSON.stringify(taught)).not.toMatch(/bet=|amount|balance|token|cookie/i);
  }, 60_000);

  it("环境未启用时不会打开浏览器", async () => {
    const disabled = await fixture(false);
    await expect(beginManualLogin(disabled.member, { projectId: disabled.project.id, environmentId: disabled.environment.id })).rejects.toMatchObject({ status: 400 });
    expect(hits["/"] || 0).toBe(0);
  });

  it("撤销或过期后不能再发起检查", async () => {
    const { member, project, environment } = await fixture();
    const grant = await authorized(member, project.id, environment.id);
    await revokeManualLogin(member, grant.item.id);
    const revoked = await prisma.loginGrant.findUniqueOrThrow({ where: { id: grant.item.id } });
    expect(revoked.status).toBe("REVOKED");
    expect(revoked.storageEnc).toBeNull();
    await expect(createGameCheck(member, { snapshotId: await confirmedSnapshot(grant.item.id), grantId: grant.item.id, maxGames: 1 })).rejects.toMatchObject({ status: 400 });

    const again = await authorized(member, project.id, environment.id);
    await prisma.loginGrant.update({ where: { id: again.item.id }, data: { expiresAt: new Date(Date.now() - 1000) } });
    await expect(createGameCheck(member, { grantId: again.item.id, maxGames: 1 })).rejects.toMatchObject({ status: 400 });
    const expired = await prisma.loginGrant.findUniqueOrThrow({ where: { id: again.item.id } });
    expect(expired.status).toBe("AUTHORIZED");
    expect(expired.storageEnc).not.toBeNull();
    expect(liveSession(again.item.id)?.browser.isConnected()).toBe(true);
  }, 60_000);

  it("当前进程没有窗口时，不会把仍可能开着的浏览器写成已关闭", async () => {
    const { member, project, environment } = await fixture();
    const grant = await authorized(member, project.id, environment.id);
    await previewGameCatalog(member, { grantId: grant.item.id });
    const created = await createGameCheck(member, { snapshotId: await confirmedSnapshot(grant.item.id), grantId: grant.item.id, maxGames: 2 });
    const parked = parkLiveForTest(grant.item.id);
    try {
      await processGameCheck(created.item.id);
      const report = await getGameCheck(member, created.item.id);
      expect(report.item.status).toBe("QUEUED");
      expect(report.item.errorMessage).not.toContain("浏览器已关闭");
      expect(report.item.progressText).toContain("目录总数");
      expect(report.item.progressText).toContain("抽查计划");
      expect(report.item.progressText).toContain("已检查 0 个");
      expect(report.item.progressText).toContain("未检查");
      await listGameChecks(member);
      const again = await getGameCheck(member, created.item.id);
      expect(again.item.status).toBe("QUEUED");
      expect(again.item.checkState).toBe("未开始");
      expect(again.item.catalogState).toBe("已完成");
      const results = await queryGameDiscovery(member, { taskId: created.item.id, section: "results", page: 1, pageSize: 10 });
      if (!("items" in results) || !results.items) throw new Error("没有结果页");
      expect(results.total).toBeGreaterThan(0);
      expect(results.items.every((item) => "resultLabel" in item && item.resultLabel === "未检查")).toBe(true);
      expect(results.items.every((item) => "checkedAt" in item && !item.checkedAt)).toBe(true);
      expect(results.items.some((item) => "resultLabel" in item && item.resultLabel === "进入失败")).toBe(false);
    } finally {
      restoreLiveForTest(parked);
    }
  }, 60_000);

  it("查看全部和分页会合并去重，资金链接不进入，发现完成也不等于检查通过", async () => {
    const { member, project, environment } = await fixture();
    const grant = await authorized(member, project.id, environment.id);
    const preview = await previewGameCatalog(member, { grantId: grant.item.id, startPath: "/shelf" });
    const keys = preview.games.map((game) => game.gameKey);
    expect(keys.filter((key) => key === "new-1")).toHaveLength(1);
    expect(keys).toEqual(expect.arrayContaining(["partial-1", "new-1", "new-2", "new-3", "new-4", "new-5"]));
    expect(preview.notice).toContain("分类页");
    expect(preview.notice).toContain("没有宣称覆盖整个站点");
    expect(preview.notice).toContain("加载更多");
    expect(preview.notice).toContain("/deposit/now");
    expect(preview.games.find((game) => game.gameKey === "new-1")?.catalogStatus).toBe("UNKNOWN");
    expect(hits["/deposit/now"] || 0).toBe(0);
    expect(hits["/casino/category/new"] || 0).toBeGreaterThan(0);
    const created = await createGameCheck(member, { snapshotId: await confirmedSnapshot(grant.item.id), grantId: grant.item.id, startPath: "/shelf", maxGames: 8 });
    await processGameCheck(created.item.id);
    const report = await getGameCheck(member, created.item.id);
    expect(report.item.executionMode).toBe("MOCK");
    expect(report.item.catalogState).toBe("已完成");
    const byKey = Object.fromEntries(report.item.items.map((item) => [item.gameKey, item]));
    expect(byKey["new-4"].checkStatus).toBe("PASSED");
    expect(byKey["new-4"].summary).toContain("未执行投注");
    expect(byKey["new-4"].summary).not.toContain("投注成功");
    expect(JSON.stringify(byKey["new-4"])).not.toContain("88.00");
    const confirmed = await confirmGameSurface(member, created.item.id, { itemId: byKey["new-4"].id, seen: true });
    expect(confirmed.betExecuted).toBe(false);
    expect(confirmed.evidence).toContain("不是投注成功");
    await expect(confirmGameSurface(member, created.item.id, { itemId: byKey["new-4"].id, seen: true, x: 3, y: 4 })).rejects.toThrow(/坐标/);
    expect(byKey["new-5"].checkStatus).toBe("FAILED");
    expect(byKey["new-2"].checkStatus).toBe("SKIPPED");
    expect(byKey["new-3"].checkStatus).toBe("SKIPPED");
    expect(hits["/deposit/now"] || 0).toBe(0);
    expect(JSON.stringify(report)).not.toContain("mock-session");
  }, 90_000);

  it("从第二页开始仍采集第一页和第三页，相同分页不重复打开", async () => {
    const { member, project, environment } = await fixture();
    const grant = await authorized(member, project.id, environment.id);
    const preview = await previewGameCatalog(member, { grantId: grant.item.id, startPath: "/seed-page-2" });
    const keys = preview.games.map((game) => game.gameKey);
    const visits = (raw: string) => catalogVisits.filter((item) => item === catalogPageKey(raw)).length;
    expect(keys.filter((key) => key === "new-1")).toHaveLength(1);
    expect(keys).toEqual(expect.arrayContaining(["new-1", "new-2", "new-3", "new-4", "new-5"]));
    expect(visits("/casino/category/new")).toBe(1);
    expect(visits("/casino/category/new?page=2")).toBe(1);
    expect(visits("/casino/category/new?sort=new&page=2")).toBe(1);
    expect(catalogPageKey("/casino/category/new?sort=new&page=2")).toBe(catalogPageKey("/casino/category/new?page=2&sort=new"));
    expect(visits("/casino/category/new?page=3")).toBe(1);
    expect(visits("/casino/category/new?lang=en&page=3")).toBe(1);
    expect(catalogPageKey("/casino/category/new?page=2")).not.toBe(catalogPageKey("/casino/category/new?page=2&sort=new"));
    expect(catalogPageKey("/casino/category/new?page=3")).not.toBe(catalogPageKey("/casino/category/new?lang=en&page=3"));
    expect(catalogPageKey("/casino/category/new?page=2")).not.toBe(catalogPageKey("/casino/category/new?page=3"));
  }, 60_000);

  it("相对分页链接按当前页解析，hash 不重复，斜杠不合并", async () => {
    const origin = "http://127.0.0.1:9";
    const here = `${origin}/casino/category/new?page=2`;
    const resolved = selectCatalogLinks(origin, [
      { text: "下一页", href: "?page=3" },
      { text: "下一页", href: "./?page=3" },
      { text: "下一页", href: "../category/new?page=3" },
      { text: "下一页", href: "/casino/category/new?page=3" },
      { text: "下一页", href: `${origin}/casino/category/new?page=3#section` },
      { text: "下一页", href: "?lang=en&page=3" },
      { text: "下一页", href: "?page=3&lang=en" },
      { text: "下一页", href: "?page=2#top" },
      { text: "下一页", href: "/casino/category/new/" },
    ], here);
    expect(resolved.links.map((item) => item.path)).toEqual([
      "/casino/category/new?page=3",
      "/casino/category/?page=3",
      "/casino/category/new?lang=en&page=3",
      "/casino/category/new/",
    ]);
    expect(catalogPageKey("?page=3", here)).toBe("/casino/category/new?page=3");
    expect(catalogPageKey("./?page=3", here)).toBe("/casino/category/?page=3");
    expect(catalogPageKey("../category/new?page=3", here)).toBe("/casino/category/new?page=3");
    expect(catalogPageKey(`${origin}/casino/category/new?page=3#section`, here)).toBe("/casino/category/new?page=3");
    expect(catalogPageKey("/casino/category/new?page=2#top", here)).toBe(catalogPageKey("/casino/category/new?page=2", here));
    expect(catalogPageKey("?page=3&lang=en", here)).toBe(catalogPageKey("?lang=en&page=3", here));
    expect(catalogPageKey("?page=2", here)).not.toBe(catalogPageKey("?page=3", here));
    expect(catalogPageKey("/casino/category/new", origin)).not.toBe(catalogPageKey("/casino/category/new/", origin));
  });

  it("相对分页和重定向落地页会进入目录，不请求站点根上的页码", async () => {
    const { member, project, environment } = await fixture();
    const grant = await authorized(member, project.id, environment.id);
    const preview = await previewGameCatalog(member, { grantId: grant.item.id, startPath: "/seed-rel" });
    const keys = preview.games.map((game) => game.gameKey);
    const visits = (raw: string) => catalogVisits.filter((item) => item === catalogPageKey(raw)).length;
    expect(keys.filter((key) => key === "rel-2")).toHaveLength(1);
    expect(keys.filter((key) => key === "rel-3")).toHaveLength(1);
    expect(keys.filter((key) => key === "rel-lang")).toHaveLength(1);
    expect(visits("/casino/category/rel?page=2")).toBe(1);
    expect(visits("/casino/category/rel?page=3")).toBe(1);
    expect(visits("/casino/category/rel?lang=en&page=3")).toBe(1);
    expect(visits("/casino/category/rel?page=go")).toBe(1);
    expect(catalogVisits.filter((item) => item === "/?page=3")).toHaveLength(0);
  }, 60_000);

  it("加载更多会按页面数量停住，未点完时不能写成完整目录", async () => {
    const { member, project, environment } = await fixture();
    const grant = await authorized(member, project.id, environment.id);
    const preview = await previewGameCatalog(member, { grantId: grant.item.id, startPath: "/hot" });
    const keys = preview.games.map((game) => game.gameKey);
    expect(keys.filter((key) => key === "hot-1")).toHaveLength(1);
    expect(keys).toEqual(expect.arrayContaining(["hot-1", "hot-2", "hot-3", "hot-4", "hot-5"]));
    expect(preview.notice).toContain("已采集 6/6");
    expect(preview.notice).toContain("加载更多");
    expect(preview.notice).toContain("已与页面总数对账");
    expect(preview.notice).not.toContain("未采集完");
    expect(hits["/deposit/now"] || 0).toBe(0);
    expect(preview.games.find((game) => game.gameKey === "hot-5")?.catalogStatus).toBe("UNKNOWN");
  }, 60_000);

  it("较长的进入成功判据可以保存，刷新后仍按厂商读取", async () => {
    const { member, project, environment } = await fixture();
    const successText = "进入成功必须同时满足：\n1. 路径进入该游戏详情。\n2. 页面名称或 ID 与候选一致。\n3. 看到不小于 160×120 的 canvas 或 iframe。不能只凭 URL 或 HTTP 200。";
    const created = await prisma.gameTeachingRecord.create({
      data: {
        projectId: project.id,
        environmentId: environment.id,
        userId: member.id,
        startedAt: new Date(),
        finishedAt: new Date(),
        outcome: "draft",
        reason: "待确认",
        hasContainer: true,
        hasLoadSignal: true,
        candidate: {
          reliable: true,
          notice: "样本",
          vendor: "TADA",
          gameType: "已开启",
          sampleName: "热门一",
          sampleKey: "hot-1",
          observedAt: new Date().toISOString(),
          beforePath: "/hot",
          afterPath: "/game/1-hot",
          locator: "",
          matchCount: 1,
          clickEvidence: "可访问名称",
          success: [{ id: "canvas", status: "已观察", label: "游戏画面", evidence: "canvas 320×240" }, { id: "title", status: "已观察", label: "名称", evidence: "热门一" }],
          failure: [],
          unverified: [],
        },
        summary: { before: { path: "/hot" }, after: { path: "/game/1-hot" } },
      },
    });
    const edited = await editTeachingRecord(member, { recordId: created.id, vendor: "TADA", gameType: "已开启", successText, failureText: "页面出现「游戏打开失败」", humanText: "验证码或证据不足时暂停", startPath: "/hot", targetText: "/game/", timeoutMs: "12000", locator: "", note: "只打开游戏，不下注。" });
    expect(edited.record.successText).toBe(successText);
    await confirmGameCriterion(member, { recordId: created.id, confirm: true });
    const loaded = await listTeachingState(member, project.id, environment.id);
    expect(loaded.rule?.label).toContain("已加载规则 v");
    expect(loaded.rule?.vendor).toBe("TADA");
    expect(loaded.rule?.successText).toBe(successText);
    expect(vendorRuleCovers(loaded.rule?.vendor || "", "PG")).toBe(false);
  });

  it("空白画面不能通过，先加载后稳定的画面可以通过，一直变化的画面待确认", async () => {
    process.env.GAME_CHECK_STABILITY_MS = "1200";
    process.env.GAME_CHECK_PER_GAME_MS = "8000";
    const { member, project, environment } = await fixture();
    const grant = await authorized(member, project.id, environment.id);
    await previewGameCatalog(member, { grantId: grant.item.id, startPath: "/vision" });
    const created = await createGameCheck(member, { snapshotId: await confirmedSnapshot(grant.item.id), grantId: grant.item.id, startPath: "/vision", maxGames: 3 });
    await processGameCheck(created.item.id);
    const report = await getGameCheck(member, created.item.id);
    const byKey = Object.fromEntries(report.item.items.map((item) => [item.gameKey, item]));
    expect(byKey.blank.checkStatus).toBe("FAILED");
    expect(byKey.blank.evidence).toContain("空白");
    expect(byKey.settle.checkStatus).toBe("PASSED");
    expect(byKey.spin.summary).toContain("加载超时");
    expect(byKey.spin.summary).not.toContain("进入成功");
  }, 60_000);

  it("白名单内的域名正常检查，白名单外只标当前游戏并继续", async () => {
    const extra = http.createServer((_request, response) => {
      response.setHeader("content-type", "text/html; charset=utf-8");
      response.end(painted("允许游戏"));
    });
    await new Promise<void>((resolve) => extra.listen(0, "127.0.0.1", () => resolve()));
    const port = (extra.address() as AddressInfo).port;
    allowedPort = port;
    process.env.GAME_CHECK_ALLOWED_HOSTS = `127.0.0.1:${port}`;
    try {
      const { member, project, environment } = await fixture();
      const grant = await authorized(member, project.id, environment.id);
      await previewGameCatalog(member, { grantId: grant.item.id, startPath: "/hosts" });
      const created = await createGameCheck(member, { snapshotId: await confirmedSnapshot(grant.item.id), grantId: grant.item.id, startPath: "/hosts", maxGames: 3 });
      await processGameCheck(created.item.id);
      const report = await getGameCheck(member, created.item.id);
      const byKey = Object.fromEntries(report.item.items.map((item) => [item.gameKey, item]));
      expect(byKey.allow.checkStatus).toBe("PASSED");
      expect(byKey.ext.checkStatus).toBe("NEEDS_HUMAN");
      expect(byKey.ext.summary).toContain("白名单");
      expect(byKey.ext.stopKind).toBe("NONE");
      expect(byKey.lucky.checkStatus).toBe("PASSED");
      expect(report.item.stopKind).toBe("NONE");
    } finally {
      allowedPort = 0;
      delete process.env.GAME_CHECK_ALLOWED_HOSTS;
      await new Promise<void>((resolve) => extra.close(() => resolve()));
    }
  }, 60_000);

  it("按分类接口跨页累计游戏清单，排除赢奖动态，并对账失败标 incomplete", async () => {
    const directory = await mkdtemp(path.join(tmpdir(), "games-"));
    process.env.GAME_CATALOG_DIR = directory;
    try {
      const { member, project, environment } = await fixture();
      const grant = await authorized(member, project.id, environment.id);
      const first = await previewGameCatalog(member, { grantId: grant.item.id, startPath: "/casino" });
      const savedPath = catalogSnapshotFile(environment.id, String(first.snapshotId || ""));
      expect(savedPath.includes(environment.id)).toBe(true);
      expect(savedPath.includes("127.0.0.1")).toBe(false);
      const saved = JSON.parse(await readFile(savedPath, "utf8")) as GameCatalogFile;
      const summary = catalogSummary(saved);
      expect(JSON.stringify(summary)).not.toContain("甲");
      expect(JSON.stringify(saved)).not.toContain("rtp");
      expect(JSON.stringify(saved)).not.toContain("player_amount");
      expect(JSON.stringify(saved)).not.toContain("奖金样本");
      expect(saved.notice).toContain("ganancias_recientes 已排除，未采用");
      const all = saved.categories.find((item) => item.slug === "all");
      const hot = saved.categories.find((item) => item.slug === "hot");
      const short = saved.categories.find((item) => item.slug === "short");
      expect(all?.apiKey).toBe("todos");
      expect(all?.collected).toBe(3);
      expect(all?.pages).toBe(2);
      expect(all?.complete).toBe(true);
      expect(hot?.apiKey).toBe("caliente");
      expect(short?.complete).toBe(false);
      expect(short?.incompleteReason).toContain("totalRecord");
      expect(saved.reconciliation.categoriesNotSubset.map((item) => item.slug)).toEqual(expect.arrayContaining(["extra", "short"]));
      expect(saved.reconciliation.providerSumNote).toContain("totalRecord 之和");
      expect(saved.reconciliation.providerSumNote).toContain("相同");
      expect(saved.reconciliation.allMatchesTotal).toBe(true);
      expect(saved.reconciliation.menuOnly).toContain("solo");
      expect(saved.reconciliation.pageOnly).toContain("/casino/category/extra");
      expect(saved.reconciliation.pageOnly).not.toContain("/casino/category/hot");
      expect(saved.games).toHaveLength(6);
      expect(saved.games.find((game) => game.gameId === "1")?.foundInCategories).toEqual(expect.arrayContaining(["all", "hot", "provider:ACME"]));
      expect(saved.games.find((game) => game.gameId === "1")?.entryPath).toBe("/casino/game/1-jia");
      expect(saved.games.find((game) => game.gameId === "2")?.maintenanceVisible).toBe(true);
      expect(saved.statusCensus.maintenanceCross.status.find((row) => row.value === "1")).toMatchObject({ maintained: 1, clear: 4 });
      expect(saved.statusCensus.maintenanceCross.providerStatus.find((row) => row.value === "1")).toMatchObject({ maintained: 1, clear: 4 });
      expect(saved.statusCensus.note).toContain("没有预先把某个取值当成维护");
      expect(saved.statusCensus.pageMaintenanceText).toBeGreaterThan(0);
      expect(all?.loadMoreLimit).toBe(1);
      expect(saved.categories.find((item) => item.slug === "blank")).toMatchObject({ complete: true, incompleteReason: "空分类，已确认" });
      expect(saved.categories.find((item) => item.slug === "blank")?.emptyStateCopy).toContain("暂无游戏");
      const providerCategory = summary.categories.find((item) => item.path === "/casino/category/provider/ACME");
      expect(providerCategory).toMatchObject({ depth: "first", totalRecord: 2, totalPage: 3, incompleteReason: "仅第一页", fullyScanned: false });
      expect(providerCategory && "collected" in providerCategory).toBe(false);
      expect(summary.providers).toEqual([
        { providerCode: "ACME", totalRecord: 2, lobbyGameCounts: 2, pageGameCounts: 2, consistent: true },
        { providerCode: "HIDDEN", totalRecord: 1, lobbyGameCounts: null, pageGameCounts: 1, consistent: false },
      ]);
      expect(summary.providers.some((item) => item.providerCode === "LOBBYONLY")).toBe(false);
      expect(saved.providers.find((item) => item.providerCode === "HIDDEN")?.recognition).toBe("全部厂商列表");
      expect(summary.providerCount).toBe(2);
      expect(summary.providerGameCountSum).toBe(3);
      expect(summary.providerCountDelta).toBe(0);
      expect(summary.allDedupedDelta).toBe(0);
      expect(summary.allAveragePageMs).toBeGreaterThan(0);
      expect(providerDeepPages).toBe(0);
      expect(summary.menu.find((item) => item.name === "仅菜单")).toMatchObject({ group: "其它", conclusion: "没有链接" });
      expect(summary.menu.find((item) => item.name === "帮助入口")?.conclusion).toBe("链接指向 /info/help");
      expect(JSON.stringify(summary.menu)).not.toContain("from=");
      expect(summary.elapsedMs).toBeGreaterThan(0);
      expect(hits["/game/api/v1/frontPage/casino/provider/ACME"] || 0).toBeGreaterThan(0);
      expect(hits["/game/api/v1/frontPage/casino/acme"] || 0).toBe(0);
      expect(hits["/info/help"] || 0).toBe(0);
      expect(hits["/casino/category/provider"] || 0).toBeGreaterThan(0);
      expect(hits["/casino/category/provider/ACME"] || 0).toBeGreaterThan(0);
      expect(hits["/casino/category/provider/HIDDEN"] || 0).toBeGreaterThan(0);
      expect(hits["/casino/category/provider/LOBBYONLY"] || 0).toBe(0);
      expect(first.notice).toContain("跨页累计");
      expect(first.notice).toContain("总耗时");
      expect(first.notice).toContain("平均每页");
      const seenAt = saved.games.find((game) => game.gameId === "1")?.firstSeenAt;
      saved.interrupted = true;
      await writeFile(savedPath, JSON.stringify(saved));
      const todos = "/game/api/v1/frontPage/casino/todos";
      const todosBefore = hits[todos] || 0;
      const second = await previewGameCatalog(member, { grantId: grant.item.id, startPath: "/casino" });
      expect(hits[todos] || 0).toBe(todosBefore);
      const resumed = JSON.parse(await readFile(catalogSnapshotFile(environment.id, String(second.snapshotId || "")), "utf8")) as GameCatalogFile;
      expect(resumed.games.some((game) => game.gameId === "3")).toBe(true);
      expect(resumed.interrupted).toBe(false);
      catalogShrink = true;
      const third = await previewGameCatalog(member, { grantId: grant.item.id, startPath: "/casino" });
      const next = JSON.parse(await readFile(catalogSnapshotFile(environment.id, String(third.snapshotId || "")), "utf8")) as GameCatalogFile;
      expect(next.games.find((game) => game.gameId === "1")?.firstSeenAt).toBe(seenAt);
      expect(next.games.some((game) => game.gameId === "3")).toBe(false);
      expect(next.notice).toContain("消失 丙");
      expect(catalogSummary(next).unionSize).toBe(5);
      const created = await createGameCheck(member, { snapshotId: await confirmedSnapshot(grant.item.id), grantId: grant.item.id, startPath: "/casino", maxGames: 1 });
      await processGameCheck(created.item.id);
      const report = await getGameCheck(member, created.item.id);
      expect(JSON.stringify(report.item.catalog)).toContain("检查清单来自 games.json");
      expect(report.item.items[0]?.gameKey).toBe("1");
    } finally {
      delete process.env.GAME_CATALOG_DIR;
    }
  }, 90_000);

  it("超过 100 张卡片仍保留，触顶时写明本遍被截断", async () => {
    const { member, project, environment } = await fixture();
    const grant = await authorized(member, project.id, environment.id);
    const many = await previewGameCatalog(member, { grantId: grant.item.id, startPath: "/many" });
    expect(many.games).toHaveLength(101);
    expect(many.notice).not.toContain("本遍被截断");
    process.env.GAME_CHECK_MAX_RECORDED = "2";
    try {
      const capped = await previewGameCatalog(member, { grantId: grant.item.id, startPath: "/capped" });
      expect(capped.games).toHaveLength(2);
      expect(capped.notice).toContain("本遍被截断");
    } finally {
      delete process.env.GAME_CHECK_MAX_RECORDED;
    }
  }, 60_000);

  it("一款失败后回到目录并继续下一款，且每款只点击一次", async () => {
    const { member, project, environment } = await fixture();
    const grant = await authorized(member, project.id, environment.id);
    await previewGameCatalog(member, { grantId: grant.item.id, startPath: "/patrol" });
    const created = await createGameCheck(member, { snapshotId: await confirmedSnapshot(grant.item.id), grantId: grant.item.id, startPath: "/patrol", maxGames: 2, launchTimeoutSec: 8, recheckFailed: false, skipPassed: true });
    const stored = await prisma.gameCheckTask.findUniqueOrThrow({ where: { id: created.item.id } });
    expect(JSON.stringify(stored.catalog)).toContain("8000");
    await processGameCheck(created.item.id);
    const report = await getGameCheck(member, created.item.id);
    const byKey = Object.fromEntries(report.item.items.map((item) => [item.gameKey, item]));
    expect(byKey.stuck.checkStatus).toBe("FAILED");
    expect(byKey.stuck.summary).not.toContain("画面已就绪");
    expect(byKey.next.checkStatus).toBe("PASSED");
    expect(byKey.next.summary).toContain("未执行投注");
    expect(hits["/patrol/stuck"] || 0).toBe(1);
    expect(report.item.patrol.passed).toBe(1);
    expect(report.item.patrol.failed).toBe(1);
    expect(report.item.patrol.passed + report.item.patrol.needsHuman).toBe(report.item.patrol.passed);
    expect(liveSession(grant.item.id)?.browser.isConnected()).toBe(true);
  }, 60_000);

  it("不在大厅时先进入娱乐场，再点厂商目录并点击游戏", async () => {
    const directory = await mkdtemp(path.join(tmpdir(), "games-"));
    process.env.GAME_CATALOG_DIR = directory;
    try {
      const { member, project, environment, baseUrl } = await fixture();
      const grant = await authorized(member, project.id, environment.id);
      await previewGameCatalog(member, { grantId: grant.item.id, startPath: "/casino" });
      const page = liveSession(grant.item.id)?.page;
      expect(page).toBeTruthy();
      await page?.goto(new URL("/nav", baseUrl).toString(), { waitUntil: "domcontentloaded" });
      const providerBefore = hits["/casino/category/provider/ACME"] || 0;
      const created = await createGameCheck(member, { snapshotId: await confirmedSnapshot(grant.item.id), grantId: grant.item.id, startPath: "/casino", perVendor: 1, launchTimeoutSec: 8 });
      await processGameCheck(created.item.id);
      const report = await getGameCheck(member, created.item.id);
      expect(hits["/casino/category/provider/ACME"] || 0).toBeGreaterThan(providerBefore);
      expect(report.item.items.some((item) => item.durationMs != null)).toBe(true);
      expect(hits["/deposit/now"] || 0).toBe(0);
      expect(page && new URL(page.url()).pathname).not.toBe("/nav");
    } finally {
      delete process.env.GAME_CATALOG_DIR;
    }
  }, 90_000);

  it("每个厂商随机抽一款并点击进入，不会把未抽中的游戏也点开", async () => {
    const { member, project, environment } = await fixture();
    const grant = await authorized(member, project.id, environment.id);
    await previewGameCatalog(member, { grantId: grant.item.id, startPath: "/vendors" });
    const created = await createGameCheck(member, { snapshotId: await confirmedSnapshot(grant.item.id), grantId: grant.item.id, startPath: "/vendors", perVendor: 1, launchTimeoutSec: 8 });
    await processGameCheck(created.item.id);
    const report = await getGameCheck(member, created.item.id);
    const vendors = report.item.items.map((item) => item.vendor).sort();
    expect(vendors).toEqual(["alpha", "beta"]);
    expect(report.item.items.every((item) => item.durationMs != null)).toBe(true);
    expect(hits["/games/lucky"] || 0).toBeGreaterThan(0);
    expect(liveSession(grant.item.id)?.browser.isConnected()).toBe(true);
  }, 60_000);

  it("登录等待超过 10 分钟只标记超时，不关闭浏览器", async () => {
    const { member, project, environment } = await fixture();
    const opened = await beginManualLogin(member, { projectId: project.id, environmentId: environment.id });
    const due = await applyLoginWaitIfDue(opened.item.id, Date.now() + 11 * 60 * 1000);
    expect(due.timedOut).toBe(true);
    expect(due.connected).toBe(true);
    const grant = await prisma.loginGrant.findUniqueOrThrow({ where: { id: opened.item.id } });
    expect(grant.status).toBe("PENDING");
    const session = await describeGrantSession(grant);
    expect(session.loginWaitTimedOut).toBe(true);
    expect(session.browserClosed).toBe(false);
    expect(session.message).toContain("浏览器仍打开");
    expect(await prisma.gameCheckTask.count({ where: { grantId: opened.item.id, status: "FAILED" } })).toBe(0);
  }, 60_000);

  it("检查进行时顺延授权，结束后闲置才要求重新连接", async () => {
    const { member, project, environment } = await fixture();
    const grant = await authorized(member, project.id, environment.id);
    await previewGameCatalog(member, { grantId: grant.item.id, startPath: "/patrol" });
    const created = await createGameCheck(member, { snapshotId: await confirmedSnapshot(grant.item.id), grantId: grant.item.id, startPath: "/patrol", maxGames: 1 });
    await prisma.loginGrant.update({ where: { id: grant.item.id }, data: { expiresAt: new Date(Date.now() - 1000) } });
    await previewGameCatalog(member, { grantId: grant.item.id, startPath: "/patrol" });
    const during = await prisma.loginGrant.findUniqueOrThrow({ where: { id: grant.item.id } });
    expect(during.status).toBe("AUTHORIZED");
    expect(during.expiresAt && during.expiresAt.getTime()).toBeGreaterThan(Date.now());
    await processGameCheck(created.item.id);
    await prisma.loginGrant.update({ where: { id: grant.item.id }, data: { expiresAt: new Date(Date.now() - 1000) } });
    await expect(createGameCheck(member, { snapshotId: await confirmedSnapshot(grant.item.id), grantId: grant.item.id, startPath: "/patrol", maxGames: 1 })).rejects.toThrow(/重新连接/);
    const idle = await prisma.loginGrant.findUniqueOrThrow({ where: { id: grant.item.id } });
    expect(idle.status).toBe("AUTHORIZED");
    expect(liveSession(grant.item.id)?.browser.isConnected()).toBe(true);
  }, 60_000);

  it("重新连接沿用已打开的浏览器，并重新计算授权时间", async () => {
    const { member, project, environment } = await fixture();
    const grant = await authorized(member, project.id, environment.id);
    await prisma.loginGrant.update({ where: { id: grant.item.id }, data: { expiresAt: new Date(Date.now() - 1000) } });
    await expect(createGameCheck(member, { snapshotId: await confirmedSnapshot(grant.item.id), grantId: grant.item.id, startPath: "/patrol", maxGames: 1 })).rejects.toThrow(/授权时间已到/);
    const again = await reconnectOwnedLogin(member, grant.item.id);
    expect(again.message).toContain("已重新连接");
    expect(again.item.status).toBe("AUTHORIZED");
    expect(again.item.expiresAt && new Date(again.item.expiresAt).getTime()).toBeGreaterThan(Date.now());
    expect(again.session.grant).toBe("AUTHORIZED");
    expect(again.session.browserNote).toBe("");
    expect(liveSession(grant.item.id)?.browser.isConnected()).toBe(true);
    await previewGameCatalog(member, { grantId: grant.item.id, startPath: "/patrol" });
    const created = await createGameCheck(member, { snapshotId: await confirmedSnapshot(grant.item.id), grantId: grant.item.id, startPath: "/patrol", maxGames: 1 });
    expect(created.item.status).toBe("QUEUED");
  }, 60_000);

  it("已授权任务超过 20 分钟仍不因会话计时关闭浏览器", async () => {
    const { member, project, environment } = await fixture();
    const grant = await authorized(member, project.id, environment.id);
    await previewGameCatalog(member, { grantId: grant.item.id, startPath: "/patrol" });
    const created = await createGameCheck(member, { snapshotId: await confirmedSnapshot(grant.item.id), grantId: grant.item.id, startPath: "/patrol", maxGames: 1 });
    await prisma.loginGrant.update({ where: { id: grant.item.id }, data: { expiresAt: new Date(Date.now() - 1000) } });
    const clock = await touchGrantClock(grant.item.id);
    expect(clock.connected).toBe(true);
    expect(clock.note).toBe("");
    const extended = await prisma.loginGrant.findUniqueOrThrow({ where: { id: grant.item.id } });
    expect(extended.expiresAt && extended.expiresAt.getTime()).toBeGreaterThan(Date.now());
    await processGameCheck(created.item.id);
    const report = await getGameCheck(member, created.item.id);
    expect(report.item.stopKind).not.toBe("AUTH");
    expect(report.item.errorMessage || "").not.toContain("登录等待");
    expect(liveSession(grant.item.id)?.browser.isConnected()).toBe(true);
  }, 60_000);

  it("第三款等待画面时，登录等待计时和授权时钟都不关闭浏览器", async () => {
    const { member, project, environment } = await fixture();
    const grant = await authorized(member, project.id, environment.id);
    await previewGameCatalog(member, { grantId: grant.item.id, startPath: "/patrol/three" });
    const created = await createGameCheck(member, { snapshotId: await confirmedSnapshot(grant.item.id), grantId: grant.item.id, startPath: "/patrol/three", maxGames: 3, launchTimeoutSec: 8 });
    await prisma.loginGrant.update({ where: { id: grant.item.id }, data: { expiresAt: new Date(Date.now() - 1000) } });
    await touchGrantClock(grant.item.id);
    const waited = await applyLoginWaitIfDue(grant.item.id, Date.now() + 11 * 60 * 1000);
    expect(waited.timedOut).toBe(false);
    expect(waited.connected).toBe(true);
    await processGameCheck(created.item.id);
    const report = await getGameCheck(member, created.item.id);
    expect(report.item.items.map((item) => item.gameKey).sort()).toEqual(["one", "three", "two"]);
    expect(report.item.items.find((item) => item.gameKey === "three")?.checkStatus).toBe("FAILED");
    expect(report.item.stopKind).not.toBe("AUTH");
    expect(liveSession(grant.item.id)?.browser.isConnected()).toBe(true);
  }, 60_000);

  it("用户主动关闭浏览器后，未完成任务暂停并保留已检查结果", async () => {
    process.env.GAME_CHECK_BATCH_SIZE = "1";
    try {
      const { member, project, environment } = await fixture();
      const grant = await authorized(member, project.id, environment.id);
      await previewGameCatalog(member, { grantId: grant.item.id, startPath: "/patrol" });
      const created = await createGameCheck(member, { snapshotId: await confirmedSnapshot(grant.item.id), grantId: grant.item.id, startPath: "/patrol", maxGames: 2 });
      await processGameCheck(created.item.id);
      const midway = await getGameCheck(member, created.item.id);
      expect(midway.item.items).toHaveLength(1);
      await closeOwnedBrowser(member, grant.item.id);
      const paused = await getGameCheck(member, created.item.id);
      expect(paused.item.status).toBe("NEEDS_HUMAN");
      expect(paused.item.stopKind).toBe("AUTH");
      expect(paused.item.items).toHaveLength(1);
      expect(paused.item.items[0]?.checkStatus).not.toBe("PASSED");
      expect(liveSession(grant.item.id)).toBeNull();
    } finally {
      delete process.env.GAME_CHECK_BATCH_SIZE;
    }
  }, 60_000);

  it("看到继续覆盖层时记等待确认，不点击继续或旋转", async () => {
    const { member, project, environment } = await fixture();
    const grant = await authorized(member, project.id, environment.id);
    await previewGameCatalog(member, { grantId: grant.item.id, startPath: "/continue-gate" });
    const created = await createGameCheck(member, { snapshotId: await confirmedSnapshot(grant.item.id), grantId: grant.item.id, startPath: "/continue-gate", maxGames: 1, launchTimeoutSec: 8 });
    await processGameCheck(created.item.id);
    const report = await getGameCheck(member, created.item.id);
    const item = report.item.items.find((row) => row.gameKey === "gate");
    expect(item?.summary).toContain("等待继续确认");
    expect(item?.summary).not.toContain("进入成功");
    expect(item?.summary).not.toContain("已点击继续");
    expect(item?.checkStatus).toBe("NEEDS_HUMAN");
    expect(item?.entryPath).toBe("/casino/game/continue-1");
    expect(classifyDisplayedResult({ checkStatus: item?.checkStatus, summary: item?.summary, durationMs: item?.durationMs }).resultLabel).toBe("需要人工继续");
  }, 60_000);

  it("正常画面记为进入成功，明确失败后继续下一款", async () => {
    const { member, project, environment } = await fixture();
    const grant = await authorized(member, project.id, environment.id);
    await previewGameCatalog(member, { grantId: grant.item.id, startPath: "/patrol" });
    const created = await createGameCheck(member, { snapshotId: await confirmedSnapshot(grant.item.id), grantId: grant.item.id, startPath: "/patrol", maxGames: 2, launchTimeoutSec: 8 });
    await processGameCheck(created.item.id);
    const report = await getGameCheck(member, created.item.id);
    const byKey = Object.fromEntries(report.item.items.map((item) => [item.gameKey, item]));
    expect(byKey.stuck.summary).toContain("进入失败");
    expect(byKey.stuck.summary).not.toContain("进入成功");
    expect(byKey.stuck.hasScreenshot).toBe(true);
    expect(byKey.next.summary).toContain("进入成功");
    expect(byKey.next.hasScreenshot).toBe(true);
    expect(report.item.tally.passed).toBeGreaterThan(0);
    expect(report.item.tally.failed).toBeGreaterThan(0);
  }, 60_000);

  it("站点自行离开游戏路由时保留离开前后地址，不记成巡检器恢复目录", async () => {
    const { member, project, environment } = await fixture();
    const grant = await authorized(member, project.id, environment.id);
    await previewGameCatalog(member, { grantId: grant.item.id, startPath: "/bounce" });
    const created = await createGameCheck(member, { snapshotId: await confirmedSnapshot(grant.item.id), grantId: grant.item.id, startPath: "/bounce", maxGames: 1, launchTimeoutSec: 8 });
    await processGameCheck(created.item.id);
    const report = await getGameCheck(member, created.item.id);
    const item = report.item.items.find((row) => row.gameKey === "leave");
    expect(item?.summary).toContain("站点已离开游戏路由");
    expect(item?.summary).not.toContain("巡检器没有再跳转");
    expect(item?.summary).not.toContain("加载超时");
    expect(item?.entryPath).toBe("/casino/game/leave-1");
    expect(item?.evidence).toContain("离开前 /casino/game/leave-1");
    expect(item?.evidence).toContain("离开后 /bounce");
    expect(item?.evidence).toContain("尚未恢复目录");
    expect(item?.evidence).toContain("M.apply is not a function");
    expect(item?.evidence).toContain("removeChild");
    expect(item?.evidence).toContain("performance is not defined");
    expect(item?.durationMs ?? 9_000).toBeLessThan(8_000);
    expect(item?.hasScreenshot).toBe(true);
    expect(liveSession(grant.item.id)?.browser.isConnected()).toBe(true);
  }, 60_000);

  it("灰色画布和损坏图标到期限后记为加载超时，并继续下一款", async () => {
    const { member, project, environment } = await fixture();
    const grant = await authorized(member, project.id, environment.id);
    await previewGameCatalog(member, { grantId: grant.item.id, startPath: "/deadline" });
    const created = await createGameCheck(member, { snapshotId: await confirmedSnapshot(grant.item.id), grantId: grant.item.id, startPath: "/deadline", maxGames: 2, launchTimeoutSec: 5 });
    const started = Date.now();
    await processGameCheck(created.item.id);
    expect(Date.now() - started).toBeLessThan(20_000);
    const report = await getGameCheck(member, created.item.id);
    const byKey = Object.fromEntries(report.item.items.map((item) => [item.gameKey, item]));
    expect(byKey.gray.summary).toContain("加载超时");
    expect(byKey.gray.summary).not.toContain("巡检器返回目录");
    expect(byKey.gray.summary).not.toContain("站点已离开游戏路由");
    expect(byKey.gray.summary).not.toContain("进入成功");
    expect(byKey.gray.hasScreenshot).toBe(true);
    expect(byKey.gray.durationMs).toBeGreaterThanOrEqual(4_500);
    expect(byKey.gray.durationMs).toBeLessThan(9_000);
    expect(byKey.after.summary).toContain("进入成功");
    expect(report.item.tally.timeout).toBeGreaterThan(0);
    expect(report.item.tally.passed).toBeGreaterThan(0);
    expect(report.item.status).not.toBe("RUNNING");
    const pages = liveSession(grant.item.id)?.page.context().pages().filter((page) => !page.isClosed()) || [];
    expect(pages).toHaveLength(1);
  }, 60_000);

  it("授权失效时停止整批，不把后续游戏记成进入失败", async () => {
    const { member, project, environment } = await fixture();
    const grant = await authorized(member, project.id, environment.id);
    await previewGameCatalog(member, { grantId: grant.item.id, startPath: "/auth-batch" });
    const before = hits["/games/after-auth"] || 0;
    const created = await createGameCheck(member, { snapshotId: await confirmedSnapshot(grant.item.id), grantId: grant.item.id, startPath: "/auth-batch", maxGames: 2, launchTimeoutSec: 8 });
    await processGameCheck(created.item.id);
    const report = await getGameCheck(member, created.item.id);
    expect(report.item.stopKind).toBe("AUTH");
    expect(report.item.status).toBe("NEEDS_HUMAN");
    expect(hits["/games/after-auth"] || 0).toBe(before);
    expect(report.item.items.some((item) => item.gameKey === "after-auth" && item.summary.includes("进入失败"))).toBe(false);
    expect(liveSession(grant.item.id)?.browser.isConnected()).toBe(true);
  }, 60_000);

  it("用户取消任务后浏览器仍然打开", async () => {
    const { member, project, environment } = await fixture();
    const grant = await authorized(member, project.id, environment.id);
    await previewGameCatalog(member, { grantId: grant.item.id, startPath: "/patrol" });
    const created = await createGameCheck(member, { snapshotId: await confirmedSnapshot(grant.item.id), grantId: grant.item.id, startPath: "/patrol", maxGames: 1 });
    await cancelGameCheck(member, created.item.id);
    const report = await getGameCheck(member, created.item.id);
    expect(report.item.status).toBe("CANCELLED");
    expect(liveSession(grant.item.id)?.browser.isConnected()).toBe(true);
    expect(report.item.session.browserNote).toContain("浏览器仍打开");
    expect(report.item.session.browserClosed).toBe(false);
  }, 60_000);

  it("71 款抽查计划在批次暂停后续跑，不会被全任务或单批数量上限终止", async () => {
    delete process.env.GAME_CHECK_MAX_GAMES;
    process.env.GAME_CHECK_BATCH_SIZE = "20";
    try {
      const { member, project, environment } = await fixture();
      const grant = await authorized(member, project.id, environment.id);
      await previewGameCatalog(member, { grantId: grant.item.id, startPath: "/plan71" });
      const created = await createGameCheck(member, { snapshotId: await confirmedSnapshot(grant.item.id), grantId: grant.item.id, startPath: "/plan71", perVendor: 5 });
      const opened = await getGameCheck(member, created.item.id);
      expect(opened.item.maxGames).toBe(2000);
      process.env.GAME_CHECK_MAX_GAMES = "20";
      let report = opened;
      for (let batch = 0; batch < 6; batch += 1) {
        await processGameCheck(created.item.id);
        report = await getGameCheck(member, created.item.id);
        expect(report.item.errorMessage || "").not.toContain("检查数量超出上限");
        expect(report.item.errorMessage || "").not.toContain("超过本次检查上限");
        if (report.item.finishedAt) break;
        expect(report.item.status).toBe("QUEUED");
        expect(report.item.counts?.planTotal).toBe(71);
        expect(report.item.counts?.checked).toBe(report.item.items.length);
        expect(report.item.counts?.unchecked).toBe(71 - report.item.items.length);
      }
      expect(report.item.finishedAt).not.toBeNull();
      expect(report.item.items).toHaveLength(71);
      expect(report.item.counts?.planTotal).toBe(71);
      expect(report.item.counts?.checked).toBe(71);
      expect(report.item.counts?.unchecked).toBe(0);
      expect(report.item.errorMessage || "").not.toContain("检查数量超出上限");
    } finally {
      delete process.env.GAME_CHECK_MAX_GAMES;
      delete process.env.GAME_CHECK_BATCH_SIZE;
    }
  }, 180_000);

  it("厂商抽查暂停后续跑，不因任务里保存的 2000 被数量上限终止", async () => {
    delete process.env.GAME_CHECK_MAX_GAMES;
    process.env.GAME_CHECK_BATCH_SIZE = "1";
    try {
      const { member, project, environment } = await fixture();
      const grant = await authorized(member, project.id, environment.id);
      await previewGameCatalog(member, { grantId: grant.item.id, startPath: "/resume" });
      const created = await createGameCheck(member, { snapshotId: await confirmedSnapshot(grant.item.id), grantId: grant.item.id, startPath: "/resume", perVendor: 3 });
      const opened = await getGameCheck(member, created.item.id);
      expect(opened.item.maxGames).toBe(2000);
      await processGameCheck(created.item.id);
      const paused = await getGameCheck(member, created.item.id);
      expect(paused.item.status).toBe("QUEUED");
      expect(paused.item.finishedAt).toBeNull();
      expect(paused.item.items).toHaveLength(1);
      expect(JSON.stringify(paused.item.catalog)).toContain("将从断点继续");
      process.env.GAME_CHECK_MAX_GAMES = "20";
      await processGameCheck(created.item.id);
      const resumed = await getGameCheck(member, created.item.id);
      expect(resumed.item.errorMessage || "").not.toContain("检查数量超出上限");
      expect(resumed.item.status).toBe("QUEUED");
      expect(resumed.item.finishedAt).toBeNull();
      expect(resumed.item.items).toHaveLength(2);
    } finally {
      delete process.env.GAME_CHECK_MAX_GAMES;
      delete process.env.GAME_CHECK_BATCH_SIZE;
    }
  }, 60_000);

  it("单批上限和时长用完后从断点继续，不把剩余游戏记成未启动", async () => {
    process.env.GAME_CHECK_BATCH_SIZE = "1";
    try {
      const { member, project, environment } = await fixture();
      const grant = await authorized(member, project.id, environment.id);
      await previewGameCatalog(member, { grantId: grant.item.id, startPath: "/resume" });
      const created = await createGameCheck(member, { snapshotId: await confirmedSnapshot(grant.item.id), grantId: grant.item.id, startPath: "/resume", maxGames: 3 });
      await processGameCheck(created.item.id);
      const first = await getGameCheck(member, created.item.id);
      expect(first.item.status).toBe("QUEUED");
      expect(first.item.finishedAt).toBeNull();
      expect(first.item.items).toHaveLength(1);
      expect(JSON.stringify(first.item.catalog)).toContain("将从断点继续");
      expect(first.item.items.some((item) => item.skipReason.includes("总时长") || item.skipReason.includes("超过本次检查上限"))).toBe(false);
      await processGameCheck(created.item.id);
      const second = await getGameCheck(member, created.item.id);
      expect(second.item.status).toBe("QUEUED");
      expect(second.item.items).toHaveLength(2);
      await processGameCheck(created.item.id);
      const done = await getGameCheck(member, created.item.id);
      expect(done.item.finishedAt).not.toBeNull();
      expect(done.item.status).toBe("FAILED");
      expect(done.item.items.map((item) => item.gameKey).sort()).toEqual(["r1", "r2", "r3"]);
      expect(done.item.items.some((item) => item.skipReason.includes("总时长") || item.skipReason.includes("超过本次检查上限"))).toBe(false);
    } finally {
      delete process.env.GAME_CHECK_BATCH_SIZE;
    }
  }, 90_000);
});

describe("启动元数据", () => {
  const gameUrl = "https://betbus.example/casino/game/2347369-1-reel-candy-spins?gameCode=Tower_1ReelCandySpins&gameName=1+Reel+-+Candy+Spins&gameId=2347369&providerCode=SG&token=secret&session=abc";

  it("目录 gameCode 进入游戏卡片", () => {
    const card = cardFromCatalogGame({
      gameId: "2347369",
      gameCode: "Tower_1ReelCandySpins",
      name: "1 Reel - Candy Spins",
      providerCode: "SG",
      entryPath: "/casino/game/2347369-1-reel-candy-spins",
      foundInCategories: ["all"],
      status: "1",
      providerStatus: "1",
    });
    expect(card.gameKey).toBe("2347369");
    expect(card.gameCode).toBe("Tower_1ReelCandySpins");
    expect(card.href).toBe("/casino/game/2347369-1-reel-candy-spins");
  });

  it("只保留白名单查询参数", () => {
    const read = readLaunchRoute(gameUrl);
    expect(read.pathGameId).toBe("2347369");
    expect(read.queryGameId).toBe("2347369");
    expect(read.routeGameCode).toBe("Tower_1ReelCandySpins");
    expect(read.routeGameName).toBe("1 Reel - Candy Spins");
    expect(read.routeProviderCode).toBe("SG");
    const text = JSON.stringify(read);
    expect(text).not.toContain("token");
    expect(text).not.toContain("secret");
    expect(text).not.toContain("session");
  });

  it("路径 ID 与目录一致时不冲突，查询参数 ID 不一致时单独标出", () => {
    const input = {
      catalogGameId: "2347369",
      catalogGameCode: "Tower_1ReelCandySpins",
      pathGameId: "2347369",
      queryGameId: "2347369",
      routeGameName: "1 Reel - Candy Spins",
      routeGameCode: "Tower_1ReelCandySpins",
      routeProviderCode: "SG",
      iframes: [],
    };
    const same = buildLaunchMeta(input);
    expect(same.idConflict).toBe(false);
    expect(same.queryIdConflict).toBe(false);
    expect(same.routeGameId).toBe("2347369");
    expect(same.queryGameId).toBe("2347369");

    const pathDiffers = buildLaunchMeta({ ...input, pathGameId: "999" });
    expect(pathDiffers.idConflict).toBe(true);
    expect(pathDiffers.queryIdConflict).toBe(false);
    expect(pathDiffers.routeGameId).toBe("999");
    expect(pathDiffers.queryGameId).toBe("2347369");

    const queryDiffers = buildLaunchMeta({ ...input, queryGameId: "888" });
    expect(queryDiffers.idConflict).toBe(false);
    expect(queryDiffers.queryIdConflict).toBe(true);
    expect(queryDiffers.routeGameId).not.toBe(queryDiffers.queryGameId);
  });

  it("没有路径 ID 时 idConflict 为 null", () => {
    const meta = buildLaunchMeta({
      catalogGameId: "2347369",
      catalogGameCode: null,
      pathGameId: null,
      queryGameId: null,
      routeGameName: null,
      routeGameCode: null,
      routeProviderCode: null,
      iframes: [],
    });
    expect(meta.idConflict).toBeNull();
    expect(meta.queryIdConflict).toBeNull();
    expect(meta.catalogGameCode).toBeNull();
    expect(meta.routeGameId).toBeNull();
    expect(meta.iframeCount).toBe(0);
  });

  it("iframe 地址按现有规则脱敏，加载状态不把出现当成成功", () => {
    const redacted = publicFrameUrl("https://vendor.example/launch/session/abc?token=secret");
    expect(redacted).not.toContain("token");
    expect(redacted).not.toContain("secret");
    expect(redacted).toContain("[已脱敏]");
    const endpoint = frameEndpoint(redacted);
    expect(endpoint.host).toBe("vendor.example");
    expect(endpoint.path).toContain("[已脱敏]");
    expect(frameEndpoint("about:blank")).toEqual({ host: null, path: null });
    expect(resolveIframeLoad({ observed: "UNKNOWN", budgetEnded: false })).toBe("UNKNOWN");
    expect(resolveIframeLoad({ observed: "UNKNOWN", budgetEnded: true })).toBe("TIMEOUT");
    expect(resolveIframeLoad({ observed: "SUCCESS", budgetEnded: true })).toBe("SUCCESS");
    expect(resolveIframeLoad({ observed: "FAILED", budgetEnded: false })).toBe("FAILED");
  });

  it("launch-meta 追加在原有记录之后，且只保留一条", () => {
    const request = { method: "GET", path: "/game/api/v1/frontPage/casino", status: 200, durationMs: 12 };
    const surface = { kind: "surface", note: "界面" };
    const evidence = { kind: "evidence", reason: "已记录" };
    const meta = buildLaunchMeta({
      catalogGameId: "1",
      catalogGameCode: "code",
      pathGameId: "1",
      queryGameId: null,
      routeGameName: null,
      routeGameCode: null,
      routeProviderCode: null,
      iframes: [{ host: "vendor.example", path: "/play", load: "SUCCESS" }, { host: null, path: null, load: "UNKNOWN" }],
    });
    const notes = appendLaunchMeta([request, surface, evidence], meta);
    expect(notes[0]).toBe(request);
    expect(notes[1]).toBe(surface);
    expect(notes[2]).toBe(evidence);
    expect(notes.filter((note) => note && typeof note === "object" && (note as { kind?: string }).kind === "launch-meta")).toHaveLength(1);
    expect(appendLaunchMeta(notes, meta)).toHaveLength(notes.length);
    expect(meta.iframeCount).toBe(2);
    const capped = buildLaunchMeta({
      catalogGameId: "1",
      pathGameId: "1",
      queryGameId: null,
      routeGameName: null,
      routeGameCode: null,
      routeProviderCode: null,
      iframes: Array.from({ length: 8 }, () => ({ host: "h", path: "/p", load: "UNKNOWN" as const })),
    });
    expect(capped.iframeCount).toBe(6);
    expect(capped.iframes).toHaveLength(6);
  });

  it("展示层跳过 launch-meta，旧记录没有它时仍显示原来的请求", () => {
    const request = { method: "POST", path: "/game/api/v1/frontPage/casino/provider/SG", status: 200, durationMs: 20 };
    const meta = { kind: "launch-meta", catalogGameCode: "Tower_1ReelCandySpins", routeGameId: "2347369", idConflict: false, iframeCount: 0, iframes: [] };
    expect(visibleStoredRequests([request, meta, { kind: "surface", frames: [] }])).toEqual([request]);
    expect(visibleStoredRequests([request])).toEqual([request]);
    const parsed = parseDiscoveryCommand({ section: "results", page: 1, pageSize: 10 });
    if ("error" in parsed) throw new Error(parsed.error);
    const view = presentCheckResults([
      { name: "1 Reel - Candy Spins", gameKey: "2347369", vendor: "SG", catalogStatus: "OPEN", checkStatus: "PASSED", summary: "进入成功，未执行投注", durationMs: 1000, network: [request, meta] },
    ], parsed.command);
    expect(view.items[0]?.requestSummary).toContain("/game/api/v1/frontPage/casino/provider/SG");
    expect(view.items[0]?.requestSummary).not.toContain("launch-meta");
    expect(view.items[0]?.requestSummary).not.toContain("Tower_1ReelCandySpins");
    const legacy = presentCheckResults([
      { name: "旧记录", gameKey: "1", vendor: "SG", catalogStatus: "OPEN", checkStatus: "FAILED", summary: "进入失败", durationMs: 10, network: [request] },
    ], parsed.command);
    expect(legacy.items[0]?.requestSummary).toContain("/game/api/v1/frontPage/casino/provider/SG");
    expect(legacy.items[0]?.resultLabel).toBe("进入失败");
  });

  it("iframe 加载轮次：再次导航不继承 SUCCESS，迟到的上一代 Promise 不能改写", () => {
    const first = frameEndpoint(publicFrameUrl("https://vendor.example/launch/first"));
    let note = beginIframeDocument(null, { host: null, path: null }, false);
    const blankGeneration = note.generation;
    note = completeIframeDocument(note, blankGeneration, { host: null, path: null }, false);
    expect(note.load).toBe("UNKNOWN");
    note = beginIframeDocument(note, first, true);
    const firstGeneration = note.generation;
    const blankLate = completeIframeDocument(note, blankGeneration, first, true);
    expect(blankLate.load).toBe("UNKNOWN");
    note = completeIframeDocument(blankLate, firstGeneration, first, true);
    expect(note.load).toBe("SUCCESS");
    expect(note.generation).toBe(firstGeneration);

    const second = frameEndpoint(publicFrameUrl("https://vendor.example/launch/second"));
    const navigating = beginIframeDocument(note, second, true);
    expect(navigating.generation).not.toBe(firstGeneration);
    expect(navigating.load).toBe("UNKNOWN");
    expect(navigating.host).toBe("vendor.example");
    expect(navigating.path).toBe("/launch/second");
    expect(publishIframeLoads([navigating], false)).toEqual([
      { host: "vendor.example", path: "/launch/second", load: "UNKNOWN" },
    ]);
    const sameFrame = beginIframeDocument(navigating, second, false);
    expect(sameFrame.generation).toBe(navigating.generation);
    expect(sameFrame.load).toBe("UNKNOWN");

    const stale = completeIframeDocument(sameFrame, firstGeneration, first, true);
    expect(stale.load).toBe("UNKNOWN");
    expect(stale.path).toBe("/launch/second");
    expect(stale.generation).toBe(navigating.generation);

    const ready = completeIframeDocument(stale, navigating.generation, second, true);
    expect(ready.load).toBe("SUCCESS");
    expect(ready.path).toBe("/launch/second");
    expect(publishIframeLoads([ready], true)).toEqual([
      { host: "vendor.example", path: "/launch/second", load: "SUCCESS" },
    ]);
  });

  it("iframe 加载轮次：异常出口沿用预算状态，文档失败保持 FAILED", () => {
    const pending = { host: "vendor.example", path: "/launch/pending", load: "UNKNOWN" as const };
    expect(publishIframeLoads([pending], true)[0]?.load).toBe("TIMEOUT");
    expect(publishIframeLoads([pending], false)[0]?.load).toBe("UNKNOWN");

    let note = beginIframeDocument(null, { host: "vendor.example", path: "/launch/pending" }, false);
    note = failIframeDocument(note, note.generation);
    expect(note.load).toBe("FAILED");
    expect(completeIframeDocument(note, note.generation, { host: "vendor.example", path: "/launch/pending" }, true).load).toBe("FAILED");
    expect(publishIframeLoads([note], true)[0]?.load).toBe("FAILED");
    expect(publishIframeLoads([note], false)[0]?.load).toBe("FAILED");

    const moved = beginIframeDocument(note, { host: "vendor.example", path: "/launch/next" }, true);
    expect(moved.load).toBe("UNKNOWN");
    expect(failIframeDocument(moved, note.generation).load).toBe("UNKNOWN");
    expect(iframeFailureApplies("https://vendor.example/launch/next", "https://vendor.example/launch/pending", true)).toBe(false);
    expect(iframeFailureApplies("https://vendor.example/launch/next", "https://vendor.example/launch/next", false)).toBe(true);
    expect(iframeFailureApplies("about:blank", "https://vendor.example/launch/next", false)).toBe(true);
  });
});
