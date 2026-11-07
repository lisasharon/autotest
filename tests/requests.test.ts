import { beforeEach, describe, expect, it } from "vitest";
import { prisma } from "@/lib/prisma";
import { createCase } from "@/server/cases";
import { createRequest } from "@/server/requests";
import { createUser, resetDatabase } from "./helpers";

beforeEach(resetDatabase);

describe("提测单", () => {
  it("创建提测单时只关联本项目用例", async () => {
    const member = await createUser({ email: "member@test.local", name: "成员", password: "MemberPass1" });
    const project = await prisma.project.create({
      data: { key: "REQ", name: "提测项目", members: { create: { userId: member.id, role: "MEMBER" } } },
    });
    const other = await prisma.project.create({ data: { key: "OTHER", name: "其他项目" } });
    const own = await createCase(member, project.id, { title: "本项目用例", type: "MANUAL", steps: "一步", expectedResult: "成功" });
    const foreign = await prisma.testCase.create({
      data: { projectId: other.id, code: "TC-0001", title: "别人的用例", type: "MANUAL" },
    });
    const created = await createRequest(member, project.id, {
      title: "版本提测",
      version: "1.2.3",
      changeNotes: "修复登录",
      caseIds: [own.item.id],
    });
    expect(created.item.code).toBe("TR-0001");
    expect(created.item.ownerId).toBe(member.id);
    expect(created.item.cases).toHaveLength(1);
    const stored = await prisma.testRequest.findUniqueOrThrow({
      where: { id: created.item.id },
      include: { cases: true },
    });
    expect(stored.cases[0]?.testCaseId).toBe(own.item.id);
    await expect(createRequest(member, project.id, {
      title: "越权提测",
      version: "1.2.4",
      caseIds: [foreign.id],
    })).rejects.toThrow("包含不属于该项目的用例");
  });
});
