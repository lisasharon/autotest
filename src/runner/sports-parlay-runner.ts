import type { Locator, Page } from "playwright";
import {
  assertAllowedClick,
  extractLabeledAmount,
  extractTicketNo,
  looksLikeOddsSelection,
  myBetsHasTicket,
  nextSlipAction,
  pickRandomIndex,
  pickSportsTab,
  stakeButtonAction,
  stakeLooksEmpty,
} from "@/lib/sports-bet-script";
import {
  parlayPlaceOutcome,
  parlaySlipRepairAction,
  pickParlayOddsCount,
  slipLooksAtSelectionLimit,
  slipLooksIncompatible,
  SPORTS_PARLAY_PROBE_STAKE,
  type SportsParlayStepId,
} from "@/lib/sports-parlay-script";
import { dismissSportsOverlays } from "@/runner/sports-overlays";

/** 串关失败回执后换盘重投；只因余额不足结束，不因单次「无法参与串关」停掉。 */
const PARLAY_PLACE_ROUNDS = 30;

export type SportsParlayStepResult = {
  id: SportsParlayStepId;
  ok: boolean;
  note: string;
};

export type SportsParlayRunResult = {
  selection: string;
  stake: string;
  payout: string;
  ticketNo: string;
  legs: number;
  steps: SportsParlayStepResult[];
};

const STEP_MS = 12_000;

export async function runSportsParlay(page: Page): Promise<SportsParlayRunResult> {
  const steps: SportsParlayStepResult[] = [];
  let selection = "";
  let stake = "";
  let payout = "";
  let ticketNo = "";
  let legs = 0;

  const run = async (id: SportsParlayStepId, action: () => Promise<string>) => {
    try {
      const note = await action();
      steps.push({ id, ok: true, note });
    } catch (error) {
      const note = error instanceof Error ? error.message : "这一步没有完成";
      steps.push({ id, ok: false, note });
      const failed = new Error(note) as Error & { steps: SportsParlayStepResult[]; selection: string; stake: string; payout: string; ticketNo: string; legs: number };
      failed.steps = steps;
      failed.selection = selection;
      failed.stake = stake;
      failed.payout = payout;
      failed.ticketNo = ticketNo;
      failed.legs = legs;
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
    await clearParlayCart(page);
    const count = pickParlayOddsCount();
    legs = count;
    selection = await clickRandomParlayOdds(page, count);
    if (!(await expandBetSlip(page))) {
      throw new Error("底部已有投注选项计数，但购物车仍是收起的。需要点右侧向上箭头「展开投注选项」。");
    }
    await acceptOddsChange(page);
    const repair = await repairParlaySlip(page);
    const remaining = await countSlipLegs(page);
    if (remaining >= 2) legs = remaining;
    if (legs < 2) throw new Error("修完购物车后串关不足两关。");
    const field = await stakeField(page);
    if (!field) throw new Error("购物车已展开，但仍没有串关金额输入框。");
    const slip = await readSlip(page);
    if (slip) selection = slip;
    const parts = [`已随机点 ${count} 个盘口，已展开购物车，现留 ${legs} 关：${selection || "已选盘口"}`];
    if (repair) parts.push(repair);
    return parts.join(" ");
  });

  await run("enter-stake", async () => fillParlayStake(page));

  await run("raise-minimum", async () => raiseParlayMinimum(page));

  await run("place", async () => {
    const retries: string[] = [];
    for (let round = 1; round <= PARLAY_PLACE_ROUNDS; round += 1) {
      try {
        if (round > 1) {
          await dismissFailedParlayReceipt(page).catch(() => undefined);
          const rebuilt = await rebuildParlaySlip(page);
          legs = rebuilt.legs;
          selection = rebuilt.selection || selection;
          retries.push(`第 ${round - 1} 次未成功，已点「完成」、全部清除购物车并换盘口重选（现 ${legs} 关）。`);
          await fillParlayStake(page);
          await raiseParlayMinimum(page);
        }

        let accepted = false;
        let raised = false;
        let body = "";
        let rejected = false;
        for (let oddsTry = 0; oddsTry < 3; oddsTry += 1) {
          const prep = await resolvePlaceCta(page);
          accepted = accepted || prep.accepted;
          raised = raised || prep.raised;
          const button = prep.button;
          if (!button || !(await button.locator.isEnabled().catch(() => false))) {
            retries.push(`第 ${round} 次「投注」不可点，换盘口再试。`);
            break;
          }
          assertAllowedClick(button.name);
          await button.locator.click({ timeout: STEP_MS });
          await page.getByText(/投注成功|投注完成|余额不足/).first().waitFor({ timeout: STEP_MS }).catch(() => undefined);
          body = await page.locator("body").innerText().catch(() => "");
          const outcome = parlayPlaceOutcome(body);
          if (outcome === "success") {
            ticketNo = extractTicketNo(body);
            stake = extractLabeledAmount(body, "提交金额") || extractLabeledAmount(body, "投注金额");
            payout = extractLabeledAmount(body, "预计返还");
            if (!ticketNo) throw new Error("看到了投注成功，没有读到注单号。");
            const prefix = [
              ...retries,
              accepted ? "已点「接受赔率变化」。" : "",
              raised ? "已点「更新投注金额」。" : "",
              round > 1 ? `第 ${round} 次投注成功。` : "投注成功。",
            ].filter(Boolean).join("");
            return `${prefix}注单号 ${ticketNo}。提交金额 ${stake || "未读到"}，预计返还 ${payout || "未读到"}。`;
          }
          if (outcome === "insufficient") {
            await dismissInsufficientBalance(page);
            throw new Error("投注没有成功：余额不足");
          }
          if (outcome === "rejected") {
            rejected = true;
            break;
          }
          if (oddsTry < 2 && /接受赔率变化|赔率已变化|更新投注金额|最低投注金额/.test(body)) continue;
          retries.push(`第 ${round} 次点投注后无明确回执，换盘口再试。`);
          break;
        }

        if (rejected) {
          await dismissFailedParlayReceipt(page).catch(() => undefined);
          retries.push(`第 ${round} 次回执未成功（无法参与串关），已点「完成」。`);
        }
      } catch (error) {
        const note = error instanceof Error ? error.message : "这一轮没有完成";
        if (/余额不足/.test(note)) throw error;
        retries.push(`第 ${round} 次异常：${note}，换盘口再试。`);
        await dismissFailedParlayReceipt(page).catch(() => undefined);
      }
    }
    throw new Error(`连续 ${PARLAY_PLACE_ROUNDS} 次仍未投注成功（已每次失败后点「完成」换盘口）。`);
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

  return { selection, stake, payout, ticketNo, legs, steps };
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

/** 关掉大赢家「投注单 / 立即游戏」弹层，不点「立即游戏」 */
async function dismissWinnerTicketPopup(page: Page) {
  const dialog = page.locator("div").filter({ hasText: /投注单/ }).filter({ has: page.getByRole("button", { name: /立即游戏/ }) }).last();
  if (!(await dialog.isVisible().catch(() => false))) return false;
  const close = dialog.locator("[aria-description='关闭'], [aria-label='关闭']").last();
  if (await close.isVisible().catch(() => false)) {
    await close.click({ timeout: 4_000 }).catch(() => undefined);
    return true;
  }
  return false;
}

async function acceptOddsChange(page: Page) {
  await dismissWinnerTicketPopup(page);
  const named = page.getByRole("button", { name: /接受赔率变化/ }).last();
  const text = page.getByText("接受赔率变化", { exact: true }).last();
  const target = (await named.isVisible().catch(() => false)) ? named : (await text.isVisible().catch(() => false)) ? text : null;
  if (!target) return false;
  assertAllowedClick("接受赔率变化");
  await target.click({ timeout: STEP_MS });
  await text.waitFor({ state: "hidden", timeout: 4_000 }).catch(() => undefined);
  return true;
}

/**
 * 投注前把主按钮理顺：可能先是「接受赔率变化」→再变「更新投注金额」→最后才是「投注」。
 * 采通过程：绿条「所选投注项的赔率已变化」点接受后，常因最低额变成「更新投注金额」（如 MX$13），点完才回到「投注」。
 */
async function resolvePlaceCta(page: Page) {
  let accepted = false;
  let raised = false;
  for (let step = 0; step < 5; step += 1) {
    await dismissWinnerTicketPopup(page);
    if (await acceptOddsChange(page)) accepted = true;
    const button = await waitForStakeButton(page);
    if (!button) break;
    if (button.action === "raise") {
      assertAllowedClick(button.name);
      await button.locator.click({ timeout: STEP_MS });
      raised = true;
      await page.waitForTimeout(300).catch(() => undefined);
      continue;
    }
    if (button.action === "place") return { accepted, raised, button };
  }
  const button = await waitForStakeButton(page, "place");
  return { accepted, raised, button };
}

/** 串关失败回执：点「完成」，不点「复用投注选项」 */
async function dismissFailedParlayReceipt(page: Page) {
  assertAllowedClick("完成");
  const scoped = page.locator("[aria-description='投注回执'], div").filter({ hasText: /投注完成|笔未成功|无法参与串关/ }).getByRole("button", { name: /^完成$/ }).last();
  if (await scoped.isVisible().catch(() => false)) await scoped.click({ timeout: STEP_MS });
  else await clickExact(page, "完成");
  await page.getByText(/笔未成功|无法参与串关玩法|投注完成/).first().waitFor({ state: "hidden", timeout: STEP_MS }).catch(() => undefined);
}

async function dismissInsufficientBalance(page: Page) {
  const dialog = page.locator("div").filter({ hasText: /余额不足/ });
  const byDesc = dialog.locator("[aria-description='关闭']").last();
  if (await byDesc.isVisible().catch(() => false)) {
    await byDesc.click({ timeout: 4_000 }).catch(() => undefined);
    return;
  }
  const byName = dialog.getByRole("button", { name: /关闭/ }).last();
  if (await byName.isVisible().catch(() => false)) await byName.click({ timeout: 4_000 }).catch(() => undefined);
}

/** 失败后先「全部清除」购物车，再重新随机选盘；不够两关就再选一轮，不因此结束整次串关。 */
async function rebuildParlaySlip(page: Page) {
  let lastError = "";
  for (let attempt = 1; attempt <= 4; attempt += 1) {
    await dismissWinnerTicketPopup(page);
    await clearParlayCart(page);
    const count = pickParlayOddsCount();
    let selection = await clickRandomParlayOdds(page, count);
    if (!(await expandBetSlip(page))) {
      lastError = "换盘口后购物车仍是收起的。需要点右侧向上箭头「展开投注选项」。";
      continue;
    }
    await acceptOddsChange(page);
    await repairParlaySlip(page).catch((error) => {
      lastError = error instanceof Error ? error.message : "修购物车失败";
    });
    const remaining = await countSlipLegs(page);
    if (remaining < 2) {
      lastError = "换盘口修完购物车后串关不足两关。";
      continue;
    }
    const slip = await readSlip(page);
    if (slip) selection = slip;
    return { legs: remaining, selection };
  }
  throw new Error(lastError || "多次换盘口后仍组不成串关。");
}

async function fillParlayStake(page: Page) {
  const notes: string[] = [];
  if (!(await expandBetSlip(page))) {
    throw new Error("购物车是收起的，只看到「投注选项」和数量。先点右侧向上箭头「展开投注选项」。");
  }
  if (await acceptOddsChange(page)) notes.push("赔率已变化，已点「接受赔率变化」。");
  const repair = await repairParlaySlip(page);
  if (repair) notes.push(repair);
  const field = await stakeField(page);
  if (!field) throw new Error("注单里没有投注金额输入框。");
  const current = await field.inputValue().catch(() => "");
  if (nextSlipAction({ oddsChanged: false, stakeEmpty: stakeLooksEmpty(current), button: "none" }) === "enter") {
    await field.click({ timeout: STEP_MS });
    await replaceStake(field);
    notes.push(`金额是空的，已输入 ${SPORTS_PARLAY_PROBE_STAKE}。`);
  } else {
    notes.push("金额已有数字，没有重输。");
  }
  if (await acceptOddsChange(page)) notes.push("输入后又出现赔率变化，已点「接受赔率变化」。");
  return notes.join("") || "已处理投注金额。";
}

async function raiseParlayMinimum(page: Page) {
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
}

/** 购物车是否已展开（能看到金额/移除/收起，而不是底部「投注选项 · N」条） */
async function slipLooksExpanded(page: Page) {
  if (await page.getByRole("button", { name: /收起投注选项|隐藏选项/ }).first().isVisible().catch(() => false)) return true;
  if (await page.locator("[aria-description='收起投注选项'], [aria-label='收起投注选项']").first().isVisible().catch(() => false)) return true;
  if (await page.getByRole("button", { name: /移除选项/ }).first().isVisible().catch(() => false)) return true;
  if (await page.getByText("部分选项无法进行组合").first().isVisible().catch(() => false)) return true;
  if (await stakeField(page)) return true;
  return false;
}

/** 底部只显示「投注选项」+ 数字时，点右侧向上箭头「展开投注选项」打开购物车 */
async function expandBetSlip(page: Page) {
  if (await slipLooksExpanded(page)) return true;

  const expanders = [
    // 收起态：AX description=「展开投注选项」，accessible name 常是「投注选项 3 客胜…」
    page.locator("[aria-description='展开投注选项'], [aria-label='展开投注选项']").first(),
    page.getByRole("button", { name: /展开投注选项/ }).first(),
    page.getByRole("button", { name: /投注选项/ }).last(),
  ];

  for (const locator of expanders) {
    if (!(await locator.isVisible().catch(() => false))) continue;
    await locator.click({ timeout: 4_000 });
    await page.waitForTimeout(350).catch(() => undefined);
    if (await slipLooksExpanded(page)) return true;
  }

  // 再等一拍：有的机子点完动画慢
  for (let i = 0; i < 8; i += 1) {
    if (await slipLooksExpanded(page)) return true;
    await page.waitForTimeout(200).catch(() => undefined);
  }
  return false;
}

async function countSlipLegs(page: Page) {
  const removes = page.getByRole("button", { name: /移除选项/ });
  const count = await removes.count().catch(() => 0);
  let visible = 0;
  for (let index = 0; index < count; index += 1) {
    if (await removes.nth(index).isVisible().catch(() => false)) visible += 1;
  }
  return visible;
}

async function repairParlaySlip(page: Page) {
  const removed: string[] = [];
  const deadline = Date.now() + STEP_MS * 2;

  while (Date.now() < deadline) {
    await expandBetSlip(page);
    await acceptOddsChange(page);

    const body = await page.locator("body").innerText().catch(() => "");
    if (slipLooksAtSelectionLimit(body) || (await countSlipLegs(page)) >= 10) {
      await clearParlayCart(page);
      throw new Error("购物车提示最多只能选择 10 个投注项，已点「全部清除」，需重新选盘。");
    }
    const incompatible = slipLooksIncompatible(body);
    const legsNow = await countSlipLegs(page);
    const unavailable = await listUnavailableRemoveButtons(page);
    const action = parlaySlipRepairAction({
      incompatible,
      remaining: legsNow || 0,
      unavailableCount: unavailable.length,
    });

    if (action === "ready") {
      if (!removed.length) return "";
      return `购物车曾提示无法组合，已关闭 ${removed.length} 项（${removed.join("、")}），现可串关。`;
    }
    if (action === "fail") {
      throw new Error(incompatible
        ? "购物车提示部分选项无法组合，删到只剩两关仍不行。"
        : "串关购物车选项不足两个。");
    }

    const target = action === "remove-unavailable"
      ? unavailable[0]
      : await pickRemovableSlipOption(page);
    if (!target) {
      throw new Error("购物车提示无法组合，但没有找到可点的关闭按钮。");
    }
    assertAllowedClick(target.name);
    await target.locator.click({ timeout: 4_000 });
    removed.push(target.name.replace(/^移除选项\s*[·.]\s*/, "").slice(0, 20) || "选项");
    await page.waitForTimeout(320).catch(() => undefined);
  }

  const body = await page.locator("body").innerText().catch(() => "");
  if (slipLooksIncompatible(body)) {
    throw new Error("多次关闭冲突选项后，购物车仍提示无法组合。");
  }
  return removed.length
    ? `购物车曾提示无法组合，已关闭 ${removed.length} 项（${removed.join("、")}），现可串关。`
    : "";
}

async function listUnavailableRemoveButtons(page: Page) {
  const body = await page.locator("body").innerText().catch(() => "");
  // 绿条/灰框「一个或多个选项暂不可用，请等待或移除」：直接点右上角「移除选项」
  const bannerUnavailable = /一个或多个选项暂不可用/.test(body.replace(/\s+/g, ""));
  const removes = page.getByRole("button", { name: /移除选项/ });
  const count = await removes.count().catch(() => 0);
  const items: Array<{ locator: Locator; name: string }> = [];
  for (let index = 0; index < count; index += 1) {
    const locator = removes.nth(index);
    if (!(await locator.isVisible().catch(() => false))) continue;
    const name = ((await locator.getAttribute("aria-label").catch(() => ""))
      || (await locator.innerText().catch(() => ""))
      || "移除选项").replace(/\s+/g, " ").trim();
    if (bannerUnavailable) {
      items.push({ locator, name });
      continue;
    }
    const unavailable = await locator.evaluate((node) => {
      let current = (node as HTMLElement).parentElement;
      for (let depth = 0; depth < 5 && current; depth += 1) {
        const text = (current.innerText || "").replace(/\s+/g, " ");
        if (/—|暂不可用|赔率下降/.test(text) && /投注金额/.test(text)) {
          const field = current.querySelector("input,textarea");
          if (field && (field as HTMLInputElement).disabled) return true;
          if (/—/.test(text)) return true;
        }
        // 金额框禁用也算不可用
        const disabled = current.querySelector("input:disabled,textarea:disabled");
        if (disabled && /投注金额/.test(text)) return true;
        current = current.parentElement;
      }
      return false;
    }).catch(() => false);
    if (unavailable) items.push({ locator, name });
  }
  return items;
}

async function pickRemovableSlipOption(page: Page) {
  const removes = page.getByRole("button", { name: /移除选项/ });
  const count = await removes.count().catch(() => 0);
  const visible: Array<{ locator: Locator; name: string }> = [];
  for (let index = 0; index < count; index += 1) {
    const locator = removes.nth(index);
    if (!(await locator.isVisible().catch(() => false))) continue;
    const name = ((await locator.getAttribute("aria-label").catch(() => ""))
      || (await locator.innerText().catch(() => ""))
      || "移除选项").replace(/\s+/g, " ").trim();
    visible.push({ locator, name });
  }
  if (visible.length <= 2) return null;
  // 从末尾删，尽量保住先点上的盘口
  return visible[visible.length - 1] || null;
}

async function replaceStake(field: Locator) {
  await field.press("Meta+A");
  await field.press("Backspace");
  await field.pressSequentially(SPORTS_PARLAY_PROBE_STAKE, { delay: 60 });
  const value = (await field.inputValue().catch(() => "")).replace(/[^\d.]/g, "");
  if (/^10(?:\.0+)?$/.test(value)) return;
  await field.press("Meta+A");
  await field.press("Backspace");
  await field.pressSequentially(SPORTS_PARLAY_PROBE_STAKE, { delay: 60 });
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

/** 点购物车「全部清除」；点不到再逐个移除 / 取消已勾选盘口。 */
async function clearParlayCart(page: Page) {
  await expandBetSlip(page).catch(() => false);

  for (let guard = 0; guard < 4; guard += 1) {
    const body = await page.locator("body").innerText().catch(() => "");
    const atLimit = slipLooksAtSelectionLimit(body);
    const legs = await countSlipLegs(page);
    if (!atLimit && legs === 0) {
      await clearOddsSelections(page);
      if ((await countSlipLegs(page)) === 0) return;
    }

    const clearButtons = [
      page.getByRole("button", { name: /^全部清除$/ }).first(),
      page.getByRole("button", { name: /全部清除/ }).first(),
      page.locator("[aria-description='全部清除'], [aria-label='全部清除']").first(),
      page.getByText("全部清除", { exact: true }).first(),
    ];
    let clickedClear = false;
    for (const locator of clearButtons) {
      if (!(await locator.isVisible().catch(() => false))) continue;
      assertAllowedClick("全部清除");
      await locator.click({ timeout: STEP_MS }).catch(() => undefined);
      clickedClear = true;
      await page.waitForTimeout(350).catch(() => undefined);
      break;
    }

    if (!clickedClear) {
      const removes = page.getByRole("button", { name: /移除选项/ });
      const count = await removes.count().catch(() => 0);
      for (let index = count - 1; index >= 0; index -= 1) {
        const item = removes.nth(index);
        if (!(await item.isVisible().catch(() => false))) continue;
        await item.click({ timeout: STEP_MS }).catch(() => undefined);
        await page.waitForTimeout(120).catch(() => undefined);
      }
      await clearOddsSelections(page);
    } else {
      await clearOddsSelections(page);
    }

    if ((await countSlipLegs(page)) === 0 && !slipLooksAtSelectionLimit(await page.locator("body").innerText().catch(() => ""))) {
      return;
    }
  }
}

async function clearOddsSelections(page: Page) {
  for (let guard = 0; guard < 12; guard += 1) {
    const checked = page.getByRole("checkbox", { checked: true });
    const count = await checked.count().catch(() => 0);
    let cleared = false;
    for (let index = 0; index < count; index += 1) {
      const item = checked.nth(index);
      if (!(await item.isVisible().catch(() => false))) continue;
      const name = await readOddsName(item);
      if (!name || !looksLikeOddsSelection(name)) continue;
      await item.click({ timeout: STEP_MS }).catch(() => undefined);
      await page.waitForTimeout(150).catch(() => undefined);
      cleared = true;
      break;
    }
    if (!cleared) break;
  }
}

async function clickRandomParlayOdds(page: Page, want: number) {
  const picked: string[] = [];
  const usedMatches = new Set<string>();
  const deadline = Date.now() + STEP_MS * 3;
  let scrolled = false;

  while (picked.length < want && Date.now() < deadline) {
    const body = await page.locator("body").innerText().catch(() => "");
    if (slipLooksAtSelectionLimit(body) || (await countSlipLegs(page)) >= 10) {
      await clearParlayCart(page);
      picked.length = 0;
      usedMatches.clear();
      scrolled = false;
      continue;
    }

    let candidates = await collectOddsCandidates(page);
    if (uniqueMatchCount(candidates) < Math.max(2, want - picked.length) && !scrolled) {
      await page.mouse.wheel(0, 1400).catch(() => undefined);
      await page.waitForTimeout(400).catch(() => undefined);
      candidates = await collectOddsCandidates(page);
      scrolled = true;
    }
    const byMatch = new Map<string, Array<{ locator: Locator; name: string; matchKey: string }>>();
    for (const item of candidates) {
      const key = item.matchKey || `solo:${item.name}`;
      if (usedMatches.has(key)) continue;
      const rows = byMatch.get(key) || [];
      rows.push(item);
      byMatch.set(key, rows);
    }
    const matchKeys = shuffleList([...byMatch.keys()]);
    if (!matchKeys.length) break;

    let clicked = false;
    for (const key of matchKeys.slice(0, 8)) {
      const options = shuffleList(byMatch.get(key) || []);
      for (const item of options.slice(0, 3)) {
        if (!(await item.locator.isVisible().catch(() => false))) continue;
        if (!(await item.locator.isEnabled().catch(() => true))) continue;
        assertAllowedClick(item.name);
        try {
          await item.locator.scrollIntoViewIfNeeded().catch(() => undefined);
          await item.locator.click({ timeout: 4_000 });
        } catch {
          continue;
        }
        picked.push(item.name.slice(0, 40));
        usedMatches.add(key);
        clicked = true;
        await page.waitForTimeout(280).catch(() => undefined);
        break;
      }
      if (clicked) break;
    }
    if (!clicked) {
      if (!scrolled) {
        scrolled = true;
        await page.mouse.wheel(0, 1400).catch(() => undefined);
        await page.waitForTimeout(400).catch(() => undefined);
        continue;
      }
      break;
    }
  }

  if (picked.length < 2) {
    throw new Error(picked.length === 1
      ? "只点到 1 个盘口就卡住了，串关至少需要两场不同比赛。"
      : "随机点盘口不足两个，无法组成串关。");
  }
  const field = await stakeField(page);
  if (!field) throw new Error("点了盘口，右侧没有出现投注金额。");
  return picked.join("；");
}

async function collectOddsCandidates(page: Page) {
  // 不要用裸 \d+\.\d{2} 扫 button，会把娱乐场卡片价格扫进来
  const match = /主胜|客胜|和局|平局|[大小]\s*\d|[单双]|[+-]\d{2,}/;
  const groups = [page.getByRole("checkbox", { name: match }), page.getByRole("radio", { name: match }), page.getByRole("button", { name: match })];
  const candidates: Array<{ locator: Locator; name: string; matchKey: string }> = [];
  for (const group of groups) {
    const count = await group.count().catch(() => 0);
    for (let index = 0; index < Math.min(count, 60); index += 1) {
      const locator = group.nth(index);
      if (!(await locator.isVisible().catch(() => false))) continue;
      if (!(await locator.isEnabled().catch(() => true))) continue;
      const name = await readOddsName(locator);
      if (!name || !looksLikeOddsSelection(name)) continue;
      const matchKey = await readMatchKey(locator);
      candidates.push({ locator, name: name.slice(0, 80), matchKey });
    }
  }
  return candidates;
}

async function readOddsName(locator: Locator) {
  return ((await locator.evaluate((node) => {
    const el = node as HTMLElement;
    return el.getAttribute("aria-label") || el.getAttribute("aria-description") || el.innerText || "";
  }).catch(() => "")) || "").replace(/\s+/g, " ").trim();
}

async function readMatchKey(locator: Locator) {
  return ((await locator.evaluate((node) => {
    let current = (node as HTMLElement).parentElement;
    for (let depth = 0; depth < 8 && current; depth += 1) {
      const buttons = current.querySelectorAll("button");
      for (const button of buttons) {
        const text = (button.innerText || "").replace(/\s+/g, " ").trim();
        if (text && text.length < 120 && /周|星期|\d{1,2}:\d{2}/.test(text)) return text.slice(0, 80);
      }
      current = current.parentElement;
    }
    return "";
  }).catch(() => "")) || "").trim();
}

function uniqueMatchCount(candidates: Array<{ matchKey: string; name: string }>) {
  return new Set(candidates.map((item, index) => item.matchKey || `solo:${item.name}:${index}`)).size;
}

function shuffleList<T>(items: T[]) {
  const copy = [...items];
  for (let i = copy.length - 1; i > 0; i -= 1) {
    const j = pickRandomIndex(i + 1);
    const left = copy[i]!;
    copy[i] = copy[j]!;
    copy[j] = left;
  }
  return copy;
}

async function stakeField(page: Page) {
  // 串关浏览：优先填「投注金额 · N 串 1」，不要落到各单关行金额框
  const parlay = page.getByRole("textbox", { name: /投注金额\s*·\s*\d+\s*串\s*1|\d+\s*串\s*1/ }).first();
  if (await parlay.isVisible().catch(() => false)) return parlay;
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
