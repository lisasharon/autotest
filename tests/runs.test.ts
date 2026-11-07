import http from "node:http";
import type { AddressInfo } from "node:net";
import { afterAll, beforeEach, describe, expect, it } from "vitest";
import { prisma } from "@/lib/prisma";
import { createCase } from "@/server/cases";
import { processTestRun } from "@/server/execute-run";
import { createRequest, updateRequest } from "@/server/requests";
import { cancelRun, createTestRun, recordManualResult } from "@/server/runs";
import { createUser, resetDatabase } from "./helpers";

const server = http.createServer((request, response) => {
  if (request.url === "/slow") {
    setTimeout(() => {
      response.end("slow");
    }, 2500);
    return;
  }
  response.setHeader("content-type", "application/json");
  response.end(JSON.stringify({ ok: true }));
});

beforeEach(async () => {
  await resetDatabase();
  if (!server.listening) {
    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", () => resolve()));
  }
});

afterAll(async () => {
  if (server.listening) await new Promise<void>((resolve) => server.close(() => resolve()));
});

async function fixture() {
  const address = server.address() as AddressInfo;
  const member = await createUser({ email: "runner@test.local", name: "执行人", password: "RunnerPass1" });
  const outsider = await createUser({ email: "outsider@test.local", name: "外人", password: "OutsiderPass1" });
  const project = await prisma.project.create({
    data: { key: "RUN", name: "执行项目", members: { create: { userId: member.id, role: "MEMBER" } } },
  });
  const environment = await prisma.environment.create({
    data: { projectId: project.id, name: "本地", baseUrl: `http://127.0.0.1:${address.port}` },
  });
  return { member, outsider, project, environment };
}

describe("测试执行", () => {
  it("非成员不能发起执行", async () => {
    const { outsider, project, environment, member } = await fixture();
    const testCase = await createCase(member, project.id, {
      title: "健康检查",
      type: "API",
      apiSpec: { method: "GET", path: "/", assertions: [{ type: "status", expect: 200 }] },
    });
    const request = await createRequest(member, project.id, {
      title: "提测",
      version: "1",
      caseIds: [testCase.item.id],
    });
    await updateRequest(member, project.id, request.item.id, { status: "SUBMITTED" });
    await expect(createTestRun(outsider, project.id, request.item.id, environment.id)).rejects.toMatchObject({ status: 403 });
    expect(await prisma.testRun.count()).toBe(0);
  });

  it("执行后更新通过结果，并保留用例版本快照", async () => {
    const { member, project, environment } = await fixture();
    const testCase = await createCase(member, project.id, {
      title: "健康检查",
      type: "API",
      apiSpec: {
        method: "GET",
        path: "/",
        assertions: [
          { type: "status", expect: 200 },
          { type: "jsonPath", path: "$.ok", expect: true },
        ],
      },
    });
    const request = await createRequest(member, project.id, {
      title: "提测",
      version: "1.0.0",
      caseIds: [testCase.item.id],
    });
    await updateRequest(member, project.id, request.item.id, { status: "SUBMITTED" });
    const run = await createTestRun(member, project.id, request.item.id, environment.id);
    expect(run.status).toBe("QUEUED");
    await processTestRun(run.id);
    const stored = await prisma.testRun.findUniqueOrThrow({ where: { id: run.id }, include: { results: true } });
    expect(stored.status).toBe("PASSED");
    expect(stored.results[0]?.status).toBe("PASSED");
    expect(stored.results[0]?.caseVersion).toBe(1);
    expect(stored.startedAt).toBeTruthy();
    expect(stored.finishedAt).toBeTruthy();
    const snapshot = stored.caseSnapshot as { cases: Array<{ version: number }> };
    expect(snapshot.cases[0]?.version).toBe(1);
  });

  it("断言失败会写成失败结果", async () => {
    const { member, project, environment } = await fixture();
    const testCase = await createCase(member, project.id, {
      title: "错误断言",
      type: "API",
      apiSpec: { method: "GET", path: "/", assertions: [{ type: "status", expect: 500 }] },
    });
    const request = await createRequest(member, project.id, { title: "失败提测", version: "2", caseIds: [testCase.item.id] });
    await updateRequest(member, project.id, request.item.id, { status: "SUBMITTED" });
    const run = await createTestRun(member, project.id, request.item.id, environment.id);
    await processTestRun(run.id);
    const stored = await prisma.caseResult.findFirstOrThrow({ where: { testRunId: run.id } });
    expect(stored.status).toBe("FAILED");
    expect(stored.errorMessage).toContain("状态码");
  });

  it("超时和取消会保留对应状态", async () => {
    const { member, project, environment } = await fixture();
    const slow = await createCase(member, project.id, {
      title: "慢接口",
      type: "API",
      apiSpec: { method: "GET", path: "/slow", timeoutMs: 1000, assertions: [{ type: "status", expect: 200 }] },
    });
    const request = await createRequest(member, project.id, { title: "超时提测", version: "3", caseIds: [slow.item.id] });
    await updateRequest(member, project.id, request.item.id, { status: "SUBMITTED" });
    const timed = await createTestRun(member, project.id, request.item.id, environment.id);
    await prisma.testRun.update({ where: { id: timed.id }, data: { timeoutMs: 1000 } });
    await processTestRun(timed.id);
    const timedResult = await prisma.caseResult.findFirstOrThrow({ where: { testRunId: timed.id } });
    expect(timedResult.status).toBe("TIMEOUT");
    expect(timedResult.errorMessage).toContain("超时");

    const another = await createCase(member, project.id, {
      title: "可取消",
      type: "API",
      apiSpec: { method: "GET", path: "/", assertions: [{ type: "status", expect: 200 }] },
    });
    const second = await createRequest(member, project.id, { title: "取消提测", version: "4", caseIds: [another.item.id] });
    await updateRequest(member, project.id, second.item.id, { status: "SUBMITTED" });
    const queued = await createTestRun(member, project.id, second.item.id, environment.id);
    await cancelRun(member, project.id, queued.id);
    await processTestRun(queued.id);
    const cancelled = await prisma.testRun.findUniqueOrThrow({ where: { id: queued.id }, include: { results: true } });
    expect(cancelled.status).toBe("CANCELLED");
    expect(cancelled.results[0]?.status).toBe("CANCELLED");
  });

  it("手工用例跳过后保持测试中，补录通过才结束执行", async () => {
    const { member, project, environment } = await fixture();
    const manual = await createCase(member, project.id, { title: "人工核对", type: "MANUAL" });
    const request = await createRequest(member, project.id, { title: "手工提测", version: "5", caseIds: [manual.item.id] });
    await updateRequest(member, project.id, request.item.id, { status: "SUBMITTED" });
    const run = await createTestRun(member, project.id, request.item.id, environment.id);
    await processTestRun(run.id);
    const pending = await prisma.testRun.findUniqueOrThrow({
      where: { id: run.id },
      include: { results: true, testRequest: true },
    });
    expect(pending.results[0]?.status).toBe("SKIPPED");
    expect(pending.status).toBe("RUNNING");
    expect(pending.testRequest?.status).toBe("IN_TESTING");
    const resultId = pending.results[0]?.id;
    if (!resultId) throw new Error("缺少用例结果");
    await recordManualResult(member, project.id, run.id, resultId, { status: "PASSED", note: "人工核对通过" });
    const done = await prisma.testRun.findUniqueOrThrow({ where: { id: run.id }, include: { testRequest: true, results: true } });
    expect(done.results[0]?.status).toBe("PASSED");
    expect(done.status).toBe("PASSED");
    expect(done.testRequest?.status).toBe("PASSED");
  });
});
