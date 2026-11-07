import http from "node:http";
import type { AddressInfo } from "node:net";
import { afterAll, beforeEach, describe, expect, it } from "vitest";
import { decryptVariables, encryptVariables, maskVariables } from "@/lib/env-secrets";
import { prisma } from "@/lib/prisma";
import { createAutomationTask, deleteAutomationTask } from "@/server/automation";
import { createCase } from "@/server/cases";
import { processTestRun } from "@/server/execute-run";
import { createUser, resetDatabase } from "./helpers";

const hits = { count: 0 };
const server = http.createServer((request, response) => {
  hits.count += 1;
  response.setHeader("content-type", "application/json");
  response.end(JSON.stringify({ ok: true, token: "saved-token-should-hide", password: "pw-hide" }));
  void request;
});

beforeEach(async () => {
  await resetDatabase();
  hits.count = 0;
  if (!server.listening) {
    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", () => resolve()));
  }
});

afterAll(async () => {
  if (server.listening) await new Promise<void>((resolve) => server.close(() => resolve()));
});

async function fixture(enabled = true) {
  const address = server.address() as AddressInfo;
  const baseUrl = `http://127.0.0.1:${address.port}`;
  const member = await createUser({ email: "auto@test.local", name: "自动化", password: "AutoPass123" });
  const outsider = await createUser({ email: "auto-out@test.local", name: "外人", password: "OutsiderPass1" });
  const project = await prisma.project.create({
    data: { key: "AUTO", name: "自动化项目", members: { create: { userId: member.id, role: "MEMBER" } } },
  });
  await prisma.allowedBaseUrl.create({ data: { name: "本地", baseUrl, enabled } });
  const environment = await prisma.environment.create({
    data: { projectId: project.id, name: "本地 Mock", baseUrl, automationEnabled: enabled, variables: { token: "stored-secret" } },
  });
  const testCase = await createCase(member, project.id, {
    title: "健康检查",
    type: "API",
    status: "ACTIVE",
    apiSpec: {
      method: "GET",
      path: "/health",
      assertions: [
        { type: "status", expect: 200 },
        { type: "jsonPath", path: "$.ok", expect: true },
      ],
    },
  });
  return { member, outsider, project, environment, testCase, baseUrl };
}

describe("接口自动化", () => {
  it("环境未启用时不能创建任务，也不会发出请求", async () => {
    const { member, project, environment, testCase } = await fixture(false);
    await expect(createAutomationTask(member, {
      projectId: project.id,
      environmentId: environment.id,
      caseIds: [testCase.item.id],
    })).rejects.toMatchObject({ status: 400 });
    expect(await prisma.testRun.count()).toBe(0);
    expect(hits.count).toBe(0);
  });

  it("非成员不能创建任务", async () => {
    const { outsider, project, environment, testCase } = await fixture();
    await expect(createAutomationTask(outsider, {
      projectId: project.id,
      environmentId: environment.id,
      caseIds: [testCase.item.id],
    })).rejects.toMatchObject({ status: 403 });
  });

  it("创建任务只入队，执行后记录状态码、断言，并脱敏响应", async () => {
    const { member, project, environment, testCase } = await fixture();
    const created = await createAutomationTask(member, {
      projectId: project.id,
      environmentId: environment.id,
      caseIds: [testCase.item.id],
      title: "本地健康检查",
    });
    expect(created.item.status).toBe("QUEUED");
    expect(hits.count).toBe(0);
    const queued = await prisma.caseResult.findMany({ where: { testRunId: created.item.id } });
    expect(queued.every((item) => item.status === "QUEUED")).toBe(true);

    await processTestRun(created.item.id);
    const result = await prisma.caseResult.findFirstOrThrow({ where: { testRunId: created.item.id } });
    expect(result.status).toBe("PASSED");
    expect(result.statusCode).toBe(200);
    expect(JSON.stringify(result.assertions)).toContain("符合期望");
    expect(result.outputSummary).not.toContain("saved-token-should-hide");
    expect(result.outputSummary).not.toContain("pw-hide");
    expect(result.errorMessage || "").not.toContain("stored-secret");
    const stored = await prisma.environment.findUniqueOrThrow({ where: { id: environment.id } });
    expect(JSON.stringify(stored.variables)).not.toContain("stored-secret");
    expect(stored.variablesEnc).toBeTruthy();
    expect(decryptVariables(stored.variablesEnc || "").token).toBe("stored-secret");
  });

  it("成员可以删除已结束的接口任务，排队中的任务和外人都不能删", async () => {
    const { member, outsider, project, environment, testCase } = await fixture();
    const created = await createAutomationTask(member, {
      projectId: project.id,
      environmentId: environment.id,
      caseIds: [testCase.item.id],
      title: "待删除任务",
    });
    await expect(deleteAutomationTask(member, created.item.id)).rejects.toMatchObject({ status: 409 });
    expect(await prisma.testRun.count()).toBe(1);
    await prisma.testRun.update({
      where: { id: created.item.id },
      data: { status: "PASSED", finishedAt: new Date() },
    });
    await expect(deleteAutomationTask(outsider, created.item.id)).rejects.toMatchObject({ status: 404 });
    await deleteAutomationTask(member, created.item.id);
    expect(await prisma.testRun.findUnique({ where: { id: created.item.id } })).toBeNull();
    expect(await prisma.caseResult.count({ where: { testRunId: created.item.id } })).toBe(0);
  });

  it("环境变量加密后可以还原，接口响应不返回密钥明文", () => {
    const encoded = encryptVariables({ token: "abc", region: "local" });
    expect(encoded).not.toContain("abc");
    expect(decryptVariables(encoded)).toEqual({ token: "abc", region: "local" });
    expect(maskVariables({ token: "abc", region: "local" }).variables).toEqual({ token: "", region: "local" });
  });
});
