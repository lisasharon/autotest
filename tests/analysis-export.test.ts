import { describe, expect, it } from "vitest";
import { analysisMarkdown, caseRows, casesCsv } from "@/lib/analysis-export";

const payload = {
  name: "VIP发放记录",
  activities: [
    {
      title: "VIP发放记录",
      summary: "会员查看发放记录。",
      points: [{ level: "重点" as const, role: "会员" as const, text: "黑名单不能查看奖励明细。" }],
      menus: [],
      cases: [
        {
          title: "VIP发放记录 · 主路径",
          attention: "从入口到成功结果可以走完。",
          role: "会员" as const,
          focus: true,
          priority: "P0",
          precondition: "使用会员角色。",
          steps: "打开发放记录。",
          expectedResult: "列表与金额一致。",
        },
      ],
    },
  ],
};

describe("分析导出", () => {
  it("分析稿包含重点，表格有编号和预期", () => {
    expect(analysisMarkdown(payload)).toContain("重点 / 会员");
    expect(analysisMarkdown(payload)).not.toContain("/Admin");
    const [row] = caseRows(payload.activities);
    expect(row.no).toBe("TC-001");
    expect(row.focus).toBe("重点");
    expect(casesCsv(payload).split("\n")[1]).toContain("列表与金额一致");
  });
});