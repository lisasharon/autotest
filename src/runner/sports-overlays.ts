import type { Page } from "playwright";

/** 关掉挡盘口的活动弹层（如专属回归礼），不点领取/存款。 */
export async function dismissSportsOverlays(page: Page) {
  for (let round = 0; round < 4; round += 1) {
    const promoVisible = await page.getByText("专属回归礼").first().isVisible().catch(() => false);
    const countdownVisible = await page.getByText("领取倒计时").first().isVisible().catch(() => false);
    const headingVisible = await page.getByRole("heading", { name: "活动优惠" }).first().isVisible().catch(() => false);
    if (!promoVisible && !countdownVisible && !headingVisible) break;

    const scoped = page.locator("body").filter({ hasText: /专属回归礼|领取倒计时|活动优惠/ });
    const close = scoped.locator("[aria-description='关闭'], [aria-label='关闭']").or(scoped.getByRole("button", { name: /^关闭$/ })).last();
    if (!(await close.isVisible().catch(() => false))) break;
    await close.click({ timeout: 4_000 }).catch(() => undefined);
    await page.waitForTimeout(250).catch(() => undefined);
  }
  await page.getByText("加载中…").first().waitFor({ state: "hidden", timeout: 12_000 }).catch(() => undefined);
}
