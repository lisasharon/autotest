import { beforeEach, describe, expect, it } from "vitest";
import { prisma } from "@/lib/prisma";
import { analyzeActivity, saveGeneratedCases } from "@/server/case-generator";
import { createAnalysisSnapshot, getAnalysisSnapshot } from "@/server/analysis-snapshots";
import { createProjectWithMember, createUser, resetDatabase } from "./helpers";

beforeEach(async () => {
  await resetDatabase();
});

describe("分析与用例保存", () => {
  it("重试保存不新增相同用例，同一 clientKey 不新增分析记录", async () => {
    const user = await createUser({ email: "owner@example.com", name: "创建者" });
    const member = await createProjectWithMember(user.id, "MEMBER", "TRACE");
    const [activity] = analyzeActivity({ name: "签到", description: "会员每日签到领取奖励。黑名单不能领取。" });
    const first = await saveGeneratedCases(user, member.id, activity.cases);
    const second = await saveGeneratedCases(user, member.id, activity.cases);
    expect(second.items.every((item) => item.reused)).toBe(true);
    expect(second.items.map((item) => item.id).sort()).toEqual(first.items.map((item) => item.id).sort());
    expect(await prisma.testCase.count({ where: { projectId: member.id } })).toBe(first.items.length);

    const payload = { activities: [activity] };
    const saved = await createAnalysisSnapshot(user, member.id, { title: "签到", clientKey: "same-key", payload });
    const again = await createAnalysisSnapshot(user, member.id, { title: "签到", clientKey: "same-key", payload });
    expect(again.id).toBe(saved.id);
    expect(await prisma.analysisSnapshot.count({ where: { projectId: member.id } })).toBe(1);
  });

  it("项目成员可以读取，非成员不能读取", async () => {
    const owner = await createUser({ email: "owner2@example.com", name: "创建者" });
    const member = await createUser({ email: "member2@example.com", name: "成员" });
    const outsider = await createUser({ email: "outsider@example.com", name: "外人" });
    const project = await createProjectWithMember(owner.id, "PROJECT_ADMIN", "TRACE2");
    await prisma.projectMember.create({ data: { projectId: project.id, userId: member.id, role: "MEMBER" } });
    const [activity] = analyzeActivity({ name: "签到", description: "会员每日签到领取奖励。" });
    const saved = await createAnalysisSnapshot(owner, project.id, { title: "签到", clientKey: "view-key", payload: { activities: [activity] } });
    const visible = await getAnalysisSnapshot(member, project.id, saved.id);
    expect(visible?.id).toBe(saved.id);
    await expect(getAnalysisSnapshot(outsider, project.id, saved.id)).rejects.toThrow(/无权/);
  });
});
