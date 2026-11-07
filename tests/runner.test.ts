import { describe, expect, it, vi } from "vitest";
import { readJsonPath } from "@/runner/json-path";
import { runApiCase } from "@/runner/api-runner";

const context = {
  runId: "run",
  timeoutMs: 2000,
  shouldCancel: async () => false,
};

describe("API Runner", () => {
  it("解析受限的 JSON 路径", () => {
    const data = { ok: true, items: [{ name: "登录" }] };
    expect(readJsonPath(data, "$.ok")).toEqual({ ok: true, value: true });
    expect(readJsonPath(data, "$.items[0].name")).toEqual({ ok: true, value: "登录" });
    expect(readJsonPath(data, "$.missing").ok).toBe(false);
  });

  it("拒绝元数据地址和 shell 协议，且不会发起请求", async () => {
    const fetchSpy = vi.spyOn(globalThis, "fetch");
    const metadata = await runApiCase(
      { method: "GET", url: "http://169.254.169.254/latest/meta-data" },
      { baseUrl: "http://127.0.0.1", variables: {} },
      context,
    );
    const fileUrl = await runApiCase(
      { method: "GET", url: "file:///etc/passwd" },
      { baseUrl: "http://127.0.0.1", variables: {} },
      context,
    );
    expect(metadata.status).toBe("FAILED");
    expect(metadata.errorMessage).toContain("禁止");
    expect(fileUrl.status).toBe("FAILED");
    expect(fileUrl.errorMessage).toContain("http");
    expect(fetchSpy).not.toHaveBeenCalled();
    fetchSpy.mockRestore();
  });

  it("拒绝真实站点地址，且不会发起请求", async () => {
    const fetchSpy = vi.spyOn(globalThis, "fetch");
    const outcome = await runApiCase(
      { method: "GET", path: "/api" },
      { baseUrl: "https://betbus-web.71j6cw89o01y.com", variables: {} },
      context,
    );
    expect(outcome.status).toBe("FAILED");
    expect(outcome.errorMessage).toContain("沙箱");
    expect(fetchSpy).not.toHaveBeenCalled();
    fetchSpy.mockRestore();
  });
});
