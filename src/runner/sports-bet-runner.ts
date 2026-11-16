import type { Locator, Page } from "playwright";
import { assertAllowedClick, extractLabeledAmount, extractTicketNo, looksLikeOddsSelection, myBetsHasTicket, nextSlipAction, pickRandomIndex, pickSportsTab, SPORTS_BET_PROBE_STAKE, stakeButtonAction, stakeLooksEmpty, type SportsBetStepId } from "@/lib/sports-bet-script";
import { dismissSportsOverlays } from "@/runner/sports-overlays";

export type SportsBetStepResult = {
  id: SportsBetStepId;
  ok: boolean;
  note: string;
};

export type SportsBetRunResult = {
  selection: string;
  stake: string;
  payout: string;
  ticketNo: string;
  steps: SportsBetStepResult[];
};

const STEP_MS = 12_000;

export async function runSportsBet(page: Page): Promise<SportsBetRunResult> {
  const steps: SportsBetStepResult[] = [];
  let selection = "";
  let stake = "";
  let payout = "";
  let ticketNo = "";

  const run = async (id: SportsBetStepId, action: () => Promise<string>) => {
    try {
      const note = await action();
      steps.push({ id, ok: true, note });
    } catch (error) {
      const note = error instanceof Error ? error.message : "这一步没有完成";
      steps.push({ id, ok: false, note });
      const failed = new Error(note) as Error & { steps: SportsBetStepResult[]; selection: string; stake: string; payout: string; ticketNo: string };
      failed.steps = steps;
      failed.selection = selection;
      failed.stake = stake;
      failed.payout = payout;
      failed.ticketNo = ticketNo;
      throw failed;
    }
  };

  await run("open-sports", async () => {
    const tab = pickSportsTab();
    await clickExact(page, tab);
    await dismissSportsOverlays(page);
    await page.getByText(/热门赛事|全场独赢|滚球|我的注单/).first().waitFor({ timeout: STEP_MS }).catch(() => undefined);
    return `已点顶部「${tab}」。活动弹层已关掉。没有点存款，也没有点立即刷新。`;
  });

  await run("pick-odds", async () => {
    await dismissSportsOverlays(page);
    if (await stakeField(page)) {
      selection = await readSlip(page);
      return selection ? `注单已经打开，沿用当前盘口：${selection}` : "注单已经打开，沿用当前盘口。";
    }
    selection = await clickRandomOdds(page);
    const field = await stakeField(page);
    if (!field) throw new Error("点了盘口，右侧没有出现投注金额。");
    const slip = await readSlip(page);
    if (slip) selection = slip;
    return `已随机点盘口：${selection || "已选盘口"}`;
  });

  await run("enter-stake", async () => {
    const notes: string[] = [];
    if (await acceptOddsChange(page)) notes.push("赔率已变化，已点「接受赔率变化」。");
    const field = await stakeField(page);
    if (!field) throw new Error("注单里没有投注金额输入框。");
    const current = await field.inputValue().catch(() => "");
    if (nextSlipAction({ oddsChanged: false, stakeEmpty: stakeLooksEmpty(current), button: "none" }) === "enter") {
      await field.click({ timeout: STEP_MS });
      await replaceStake(field);
      notes.push(`金额是空的，已输入 ${SPORTS_BET_PROBE_STAKE}。`);
    } else {
      notes.push("金额已有数字，没有重输。");
    }
    if (await acceptOddsChange(page)) notes.push("输入后又出现赔率变化，已点「接受赔率变化」。");
    return notes.join("");
  });

  await run("raise-minimum", async () => {
    const accepted = await acceptOddsChange(page);
    const button = await waitForStakeButton(page);
    if (!button) {
      const field = await stakeField(page);
      const empty = !field || stakeLooksEmpty(await field.inputValue().catch(() => ""));
      if (nextSlipAction({ oddsChanged: false, stakeEmpty: empty, button: "none" }) === "enter") {
        throw new Error("金额还是空的。先输入金额，才会出现更新投注金额。");
      }
      throw new Error("右侧没有出现「更新投注金额」，「投注」也还不能点。");
    }
    const prefix = accepted ? "已点「接受赔率变化」。" : "";
    if (button.action === "place") return `${prefix}金额已被接受，按钮直接是「投注」，没有出现更新投注金额。`;
    assertAllowedClick(button.name);
    await button.locator.click({ timeout: STEP_MS });
    const next = await waitForStakeButton(page, "place");
    if (!next || next.action !== "place") throw new Error("点了更新投注金额，按钮没有变回「投注」。");
    return `${prefix}已点「更新投注金额」。按钮现在是「${next.name}」。`;
  });

  await run("place", async () => {
    let accepted = false;
    for (let attempt = 0; attempt < 2; attempt += 1) {
      if (await acceptOddsChange(page)) accepted = true;
      const button = await waitForStakeButton(page, "place");
      if (!button) throw new Error("右侧没有可点的「投注」。");
      if (!(await button.locator.isEnabled().catch(() => false))) throw new Error("「投注」还是灰色的，没有提交。");
      assertAllowedClick(button.name);
      await button.locator.click({ timeout: STEP_MS });
      const success = page.getByText("投注成功").first();
      const appeared = await success.waitFor({ timeout: STEP_MS }).then(() => true).catch(() => false);
      const body = await page.locator("body").innerText().catch(() => "");
      if (appeared || body.includes("投注成功")) {
        ticketNo = extractTicketNo(body);
        stake = extractLabeledAmount(body, "提交金额") || extractLabeledAmount(body, "投注金额");
        payout = extractLabeledAmount(body, "预计返还");
        if (!ticketNo) throw new Error("看到了投注成功，没有读到注单号。");
        const prefix = accepted ? "已点「接受赔率变化」。" : "";
        return `${prefix}投注成功。注单号 ${ticketNo}。提交金额 ${stake || "未读到"}，预计返还 ${payout || "未读到"}。`;
      }
      if (attempt === 0 && /接受赔率变化|赔率已变化/.test(body)) continue;
      const problem = body.match(/余额不足|投注失败|未接受|无法投注/)?.[0];
      throw new Error(problem ? `投注没有成功：${problem}` : "点了投注，没有看到投注成功。");
    }
    throw new Error("接受赔率变化后仍没有投注成功。");
  });

  await run("done", async () => {
    assertAllowedClick("完成");
    const scoped = page.locator("div").filter({ hasText: "投注成功" }).getByRole("button", { name: "完成", exact: true }).last();
    if (await scoped.isVisible().catch(() => false)) await scoped.click({ timeout: STEP_MS });
    else await clickExact(page, "完成");
    await page.getByText("投注成功").first().waitFor({ state: "hidden", timeout: STEP_MS }).catch(() => undefined);
    return "已点「完成」。投注成功面板已关掉。";
  });

  await run("my-bets", async () => {
    await clickExact(page, "我的注单");
    await page.waitForURL(/\/mybets/, { timeout: STEP_MS }).catch(() => undefined);
    await openUnsettledTab(page);
    if (!(await waitForMyBetsTicket(page, ticketNo))) {
      throw new Error(`我的注单未结算里没有看到注单号 ${ticketNo}。`);
    }
    return `未结算里有注单号 ${ticketNo}。没有点提前结算。`;
  });

  return { selection, stake, payout, ticketNo, steps };
}

async function openUnsettledTab(page: Page) {
  const tab = page.getByRole("tab", { name: /^未结算$/ }).first();
  if (await tab.isVisible().catch(() => false)) {
    await tab.click({ timeout: STEP_MS }).catch(() => undefined);
    return;
  }
  const text = page.getByText("未结算", { exact: true }).first();
  if (await text.isVisible().catch(() => false)) await text.click({ timeout: STEP_MS }).catch(() => undefined);
}

async function waitForMyBetsTicket(page: Page, ticketNo: string) {
  if (!ticketNo) return false;
  const deadline = Date.now() + STEP_MS;
  while (Date.now() < deadline) {
    const body = await page.locator("body").innerText().catch(() => "");
    if (myBetsHasTicket(body, ticketNo)) return true;
    const visible = page.getByText(ticketNo).first();
    if (await visible.isVisible().catch(() => false) && /\/mybets/.test(page.url())) return true;
    await page.waitForTimeout(400).catch(() => undefined);
  }
  const body = await page.locator("body").innerText().catch(() => "");
  return myBetsHasTicket(body, ticketNo);
}

async function acceptOddsChange(page: Page) {
  const named = page.getByRole("button", { name: /接受赔率变化/ }).last();
  const text = page.getByText("接受赔率变化", { exact: true }).last();
  const target = (await named.isVisible().catch(() => false)) ? named : (await text.isVisible().catch(() => false)) ? text : null;
  if (!target) return false;
  assertAllowedClick("接受赔率变化");
  await target.click({ timeout: STEP_MS });
  await text.waitFor({ state: "hidden", timeout: 4_000 }).catch(() => undefined);
  return true;
}

async function replaceStake(field: Locator) {
  await field.press("Meta+A");
  await field.press("Backspace");
  await field.pressSequentially(SPORTS_BET_PROBE_STAKE, { delay: 60 });
  const value = (await field.inputValue().catch(() => "")).replace(/[^\d.]/g, "");
  if (/^10(?:\.0+)?$/.test(value)) return;
  await field.press("Meta+A");
  await field.press("Backspace");
  await field.pressSequentially(SPORTS_BET_PROBE_STAKE, { delay: 60 });
}

async function clickExact(page: Page, label: string) {
  assertAllowedClick(label);
  const candidates = [
    page.getByRole("link", { name: label, exact: true }),
    page.getByRole("button", { name: label, exact: true }),
    page.getByRole("tab", { name: label, exact: true }),
    page.getByText(label, { exact: true }),
  ];
  for (const locator of candidates) {
    const item = locator.first();
    if (await item.isVisible().catch(() => false)) {
      await item.click({ timeout: STEP_MS });
      return;
    }
  }
  throw new Error(`页面上没有「${label}」。`);
}

async function clickRandomOdds(page: Page) {
  const candidates = await collectOddsCandidates(page);
  if (!candidates.length) throw new Error("当前列表里没有找到可点的盘口。");
  const order = shuffledIndexes(candidates.length);
  for (const index of order.slice(0, Math.min(order.length, 8))) {
    const item = candidates[index];
    if (!item) continue;
    if (!(await item.locator.isVisible().catch(() => false))) continue;
    if (!(await item.locator.isEnabled().catch(() => true))) continue;
    assertAllowedClick(item.name);
    try {
      await item.locator.scrollIntoViewIfNeeded().catch(() => undefined);
      await item.locator.click({ timeout: 4_000 });
    } catch {
      continue;
    }
    const field = await stakeField(page);
    if (field) return item.name.slice(0, 80);
  }
  throw new Error("随机点了盘口，右侧没有出现投注金额。");
}

async function collectOddsCandidates(page: Page) {
  const match = /主胜|客胜|和局|平局|[大小]\s*\d|[单双]|[+-]\d{2,}/;
  const groups = [page.getByRole("checkbox", { name: match }), page.getByRole("radio", { name: match }), page.getByRole("button", { name: match })];
  const candidates: Array<{ locator: Locator; name: string }> = [];
  for (const group of groups) {
    const count = await group.count().catch(() => 0);
    for (let index = 0; index < Math.min(count, 40); index += 1) {
      const locator = group.nth(index);
      if (!(await locator.isVisible().catch(() => false))) continue;
      if (!(await locator.isEnabled().catch(() => true))) continue;
      const name = ((await locator.innerText().catch(() => "")) || (await locator.getAttribute("aria-label").catch(() => "")) || "").replace(/\s+/g, " ").trim();
      if (!name || !looksLikeOddsSelection(name)) continue;
      candidates.push({ locator, name: name.slice(0, 80) });
    }
  }
  return candidates;
}

function shuffledIndexes(length: number) {
  const indexes = Array.from({ length }, (_, index) => index);
  for (let i = indexes.length - 1; i > 0; i -= 1) {
    const j = pickRandomIndex(i + 1);
    const left = indexes[i]!;
    indexes[i] = indexes[j]!;
    indexes[j] = left;
  }
  return indexes;
}

async function stakeField(page: Page) {
  const labeled = page.getByRole("textbox", { name: /投注金额/ }).first();
  if (await labeled.isVisible().catch(() => false)) return labeled;
  const placeholder = page.getByPlaceholder(/投注金额|设置投注金额/).first();
  if (await placeholder.isVisible().catch(() => false)) return placeholder;
  return null;
}

async function readSlip(page: Page) {
  const field = await stakeField(page);
  if (!field) return "";
  const text = await field.evaluate((node) => {
    let current = node.parentElement;
    for (let depth = 0; depth < 8 && current; depth += 1) {
      const value = (current.innerText || "").replace(/\s+/g, " ").trim();
      if (value.includes("投注") && value.length > 8) return value.slice(0, 180);
      current = current.parentElement;
    }
    return "";
  }).catch(() => "");
  return text;
}

async function waitForStakeButton(page: Page, prefer?: "raise" | "place") {
  const deadline = Date.now() + 5_000;
  let found: { action: "raise" | "place"; locator: Locator; name: string } | null = null;
  while (Date.now() < deadline) {
    found = await findStakeButton(page);
    if (found && (!prefer || found.action === prefer)) return found;
    if (found && !prefer) return found;
    await page.waitForTimeout(250);
  }
  return found && (!prefer || found.action === prefer) ? found : null;
}

async function findStakeButton(page: Page) {
  const buttons = page.getByRole("button");
  const count = await buttons.count().catch(() => 0);
  let raise: { action: "raise"; locator: Locator; name: string } | null = null;
  let place: { action: "place"; locator: Locator; name: string } | null = null;
  const start = Math.max(0, count - 80);
  for (let index = start; index < count; index += 1) {
    const locator = buttons.nth(index);
    if (!(await locator.isVisible().catch(() => false))) continue;
    const name = ((await locator.innerText().catch(() => "")) || "").replace(/\s+/g, " ").trim();
    const action = stakeButtonAction(name);
    if (action === "raise") raise = { action, locator, name };
    if (action === "place" && (await locator.isEnabled().catch(() => false))) place = { action, locator, name };
  }
  if (raise || place) return raise || place;
  const raiseText = page.getByText("更新投注金额", { exact: true }).last();
  if (await raiseText.isVisible().catch(() => false)) return { action: "raise" as const, locator: raiseText, name: "更新投注金额" };
  return null;
}
