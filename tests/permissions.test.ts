import { beforeEach, describe, expect, it } from "vitest";
import { ApiError } from "@/lib/errors";
import { createCase, listCases } from "@/server/cases";
import { createEnvironment } from "@/server/environments";
import { removeMember } from "@/server/members";
import { createUser, resetDatabase } from "./helpers";
import { prisma } from "@/lib/prisma";

beforeEach(resetDatabase);

describe("项目权限隔离", () => {
  it("非成员不能读取项目，离开项目后也不能再读取", async () => {
    const member = await createUser({ email: "member@test.local", name: "成员", password: "MemberPass1" });
    const outsider = await createUser({ email: "out@test.local", name: "外人", password: "OutsiderPass1" });
    const admin = await createUser({
      email: "admin@test.local",
      name: "管理员",
      password: "AdminPass12",
      platformRole: "PLATFORM_ADMIN",
    });
    const project = await prisma.project.create({
      data: { key: "ALPHA", name: "甲项目", members: { create: { userId: member.id, role: "MEMBER" } } },
    });
    const other = await prisma.project.create({ data: { key: "BETA", name: "乙项目" } });
    await createCase(member, project.id, {
      title: "甲项目用例",
      type: "MANUAL",
      steps: "检查",
      expectedResult: "通过",
    });

    await expect(listCases(outsider, project.id, { q: "", status: "", page: 1, pageSize: 20, skip: 0 })).rejects.toBeInstanceOf(ApiError);
    await expect(listCases(member, other.id, { q: "", status: "", page: 1, pageSize: 20, skip: 0 })).rejects.toMatchObject({ status: 403 });
    const allowed = await listCases(admin, other.id, { q: "", status: "", page: 1, pageSize: 20, skip: 0 });
    expect(allowed.total).toBe(0);

    const lead = await createUser({ email: "lead@test.local", name: "负责人", password: "LeadPass123" });
    await prisma.projectMember.create({ data: { projectId: project.id, userId: lead.id, role: "PROJECT_ADMIN" } });
    await removeMember(lead, project.id, member.id);
    await expect(listCases(member, project.id, { q: "", status: "", page: 1, pageSize: 20, skip: 0 })).rejects.toMatchObject({ status: 403 });
  });

  it("普通成员不能创建环境", async () => {
    const member = await createUser({ email: "member2@test.local", name: "成员", password: "MemberPass1" });
    const project = await prisma.project.create({
      data: { key: "GAMMA", name: "丙项目", members: { create: { userId: member.id, role: "MEMBER" } } },
    });
    await expect(createEnvironment(member, project.id, {
      name: "测试",
      baseUrl: "http://127.0.0.1:9",
    })).rejects.toMatchObject({ status: 403 });
  });
});
