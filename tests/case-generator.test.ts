import { describe, expect, it } from "vitest";
import { analyzeActivity } from "@/server/case-generator";
import { assertDesignUrl } from "@/server/design-source";

const sample = `
1 红包兑换
代理用红包余额创建红包。会员输入红包码兑换。总后台没有创建入口。

| 菜单路径 | 地址 | 说明 |
| 活动管理-红包领取记录 | /Admin/RedPacketLog | 黑名单会员领不了红包，每日领取次数有上限 |
`;

describe("活动用例生成", () => {
  it("从说明里标出重点，并保留菜单", () => {
    const [activity] = analyzeActivity({ name: "活动", description: sample });
    expect(activity.title).toContain("红包兑换");
    expect(activity.menus[0]?.address).toBe("/Admin/RedPacketLog");
    expect(activity.points.some((item) => item.level === "重点" && item.text.includes("黑名单"))).toBe(true);
    expect(activity.cases.some((item) => item.focus && item.evidence.includes("每日"))).toBe(true);
    expect(activity.cases.every((item) => !item.steps.includes("按原型核对"))).toBe(true);
    expect(activity.cases.every((item) => item.originKey && item.confirmStatus)).toBe(true);
  });

  it("没有菜单时标成待确认，不编造地址", () => {
    const [activity] = analyzeActivity({ name: "签到", description: "会员每日签到领取奖励。" });
    expect(activity.menus).toHaveLength(0);
    expect(activity.questions.some((item) => item.includes("菜单"))).toBe(true);
    expect(JSON.stringify(activity)).not.toContain("/Admin");
  });

  it("来源读取失败时不生成看似基于原型的用例", () => {
    const [activity] = analyzeActivity({
      name: "VIP发放记录",
      extracts: [{ label: "原型图", url: "https://example.com/proto", ok: false, note: "页面没有足够正文", text: "Axure" }],
    });
    expect(activity.basedOnSource).toBe(false);
    expect(activity.cases).toHaveLength(0);
    expect(activity.questions.join("")).toContain("读取失败");
    expect(activity.summary).not.toContain("已读取");
  });

  it("拒绝内网和未允许的站点地址", () => {
    expect(() => assertDesignUrl("http://127.0.0.1/proto")).toThrow(/内网|不能/);
    expect(() => assertDesignUrl("https://betbus-web.71j6cw89o01y.com/proto")).toThrow(/不能/);
  });
});
