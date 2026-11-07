import { beforeEach, describe, expect, it } from "vitest";
import { prisma } from "@/lib/prisma";
import { confirmAgentTask } from "@/server/agent";
import { activeKnowledgeForPrompt, createProjectKnowledge, deleteProjectKnowledge, listProjectKnowledge, projectLearningSummary, publishPromptVersion, rollbackPromptVersion, submitCaseFeedback } from "@/server/agent-learning";
import { createProjectWithMember, createUser, resetDatabase } from "./helpers";

beforeEach(async () => {
  await resetDatabase();
});

async function fixture() {
  const member = await createUser({ email: "learn@test.local", name: "成员", password: "LearnPass123" });
  const outsider = await createUser({ email: "learn-out@test.local", name: "外人", password: "OutsiderPass1" });
  const admin = await createUser({ email: "learn-admin@test.local", name: "管理员", password: "AdminPass123", platformRole: "PLATFORM_ADMIN" });
  const project = await createProjectWithMember(member.id, "MEMBER", "LEARN");
  const task = await prisma.agentTask.create({
    data: {
      projectId: project.id,
      createdById: member.id,
      title: "签到",
      prompt: "为签到活动设计用例",
      provider: "RULES",
      modelName: "rules",
      modelLabel: "规则",
      tools: ["draft_cases", "save_cases"],
      status: "AWAITING_CONFIRM",
      promptVersion: 1,
      draft: {
        cases: [{
          ruleKey: "agent_draft",
          ruleName: "Agent 草稿",
          title: "签到主流程",
          module: "签到",
          type: "MANUAL",
          priority: "P2",
          precondition: "未登录",
          steps: "打开签到",
          expectedResult: "显示成功",
          attention: "",
          role: "通用",
          focus: true,
          status: "DRAFT",
          apiSpec: null,
          originKey: "agent:learn:0",
          sourceType: "活动说明",
          sourceUrl: "",
          evidence: "草稿",
          confirmStatus: "待确认",
          confirmGap: "",
        }],
      },
    },
  });
  return { member, outsider, admin, project, task };
}

describe("项目经验", () => {
  it("只检索当前项目已确认的知识，外人不能查看", async () => {
    const { member, outsider, project } = await fixture();
    await createProjectKnowledge(member, project.id, { kind: "TERM", title: "签到", body: "每日一次", status: "ACTIVE" });
    await createProjectKnowledge(member, project.id, { kind: "RULE", title: "待审核", body: "模型摘要", status: "SUGGESTED" });
    const used = await activeKnowledgeForPrompt(project.id);
    expect(used.map((item) => item.title)).toEqual(["签到"]);
    await expect(listProjectKnowledge(outsider, project.id)).rejects.toMatchObject({ status: 403 });
    const listed = await listProjectKnowledge(member, project.id);
    expect(listed.items).toHaveLength(2);
    await deleteProjectKnowledge(member, project.id, listed.items[0].id);
    expect((await listProjectKnowledge(member, project.id)).items).toHaveLength(1);
  });

  it("记录采纳、修改和退回，退回的草稿不能保存", async () => {
    const { member, outsider, project, task } = await fixture();
    await expect(submitCaseFeedback(outsider, task.id, { caseIndex: 0, decision: "ACCEPTED" })).rejects.toMatchObject({ status: 404 });
    await expect(submitCaseFeedback(member, task.id, { caseIndex: 0, decision: "REJECTED", reason: "" })).rejects.toMatchObject({ status: 400 });
    const rejected = await submitCaseFeedback(member, task.id, { caseIndex: 0, decision: "REJECTED", reason: "步骤和活动说明不一致" });
    expect(rejected.item.promptVersion).toBe(1);
    expect(rejected.item.modelLabel).toBe("规则");
    await expect(confirmAgentTask(member, task.id, { action: "save_cases", caseIndexes: [0] })).rejects.toMatchObject({ status: 400 });
    const revised = await submitCaseFeedback(member, task.id, {
      caseIndex: 0,
      decision: "REVISED",
      reason: "补充次数上限",
      revision: { title: "签到主流程", steps: "打开签到并确认次数", expectedResult: "显示成功", precondition: "未登录" },
    });
    expect(revised.item.decision).toBe("REVISED");
    await confirmAgentTask(member, task.id, { action: "save_cases", caseIndexes: [0] });
    const saved = await prisma.testCase.findFirstOrThrow({ where: { projectId: project.id } });
    expect(saved.steps).toContain("次数");
    const summary = await projectLearningSummary(member, project.id);
    expect(summary.revised).toBe(1);
    expect(summary.saved).toBe(1);
    expect(summary.reasons[0]?.reason).toContain("次数上限");
  });

  it("提示词只能由平台管理员发布和回退", async () => {
    const { member, admin } = await fixture();
    await expect(publishPromptVersion(member, { body: "这是一段足够长的新提示词，用于验证权限。", note: "成员尝试发布" })).rejects.toMatchObject({ status: 403 });
    const published = await publishPromptVersion(admin, { body: "这是一段足够长的新提示词，用于验证发布。不要编造接口。", note: "补充边界" });
    expect(published.versions[0]?.status).toBe("PUBLISHED");
    expect(published.versions[0]?.version).toBe(2);
    const previous = published.versions.find((item) => item.version === 1);
    expect(previous?.status).toBe("RETIRED");
    const rolled = await rollbackPromptVersion(admin, { id: previous?.id });
    expect(rolled.versions.find((item) => item.version === 1)?.status).toBe("PUBLISHED");
    expect(rolled.versions.find((item) => item.version === 2)?.status).toBe("RETIRED");
  });
});
