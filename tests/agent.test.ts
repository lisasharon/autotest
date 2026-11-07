import { describe, expect, it } from "vitest";
import { assertModelEndpoint, builtinModels, parseModelFile, toPublicModel } from "@/lib/agent/catalog";
import { casesFromModelText } from "@/lib/agent/draft";
import { completeJson } from "@/lib/agent/providers";
import { redactSecrets } from "@/lib/agent/redact";
import { normalizeToolNames, toolNeedsConfirm } from "@/lib/agent/tools";
import { resolveBrowserTarget } from "@/runner/agent-browser";
import { ApiError } from "@/lib/errors";

describe("agent", () => {
  it("hides secrets and keeps tool effects explicit", () => {
    expect(redactSecrets("token sk-supersecretvalue Bearer abc")).toContain("[已隐藏]");
    expect(redactSecrets("token sk-supersecretvalue Bearer abc")).not.toContain("sk-supersecretvalue");
    expect(toolNeedsConfirm("save_cases")).toBe(true);
    expect(toolNeedsConfirm("browser_check")).toBe(true);
    expect(toolNeedsConfirm("draft_cases")).toBe(false);
    expect(normalizeToolNames(["draft_cases", "shell", "save_cases"])).toEqual(["draft_cases", "save_cases"]);
  });

  it("rejects secret material, remote ollama, and non-https cloud endpoints", () => {
    expect(() => parseModelFile(JSON.stringify({
      models: [{ id: "bad-key", label: "坏", provider: "OPENAI", model: "gpt", baseUrl: "https://api.openai.com/v1", apiKeyEnv: "sk-realsecretvalue" }],
    }))).toThrow(/密钥/);
    expect(() => assertModelEndpoint("OLLAMA", "https://models.example.com")).toThrow(ApiError);
    expect(() => assertModelEndpoint("OPENAI", "http://127.0.0.1:11434")).toThrow(/https/);
    expect(assertModelEndpoint("CURSOR", "")).toBe("");
    expect(() => assertModelEndpoint("CURSOR", "https://api.example.com")).toThrow(/SDK/);
    expect(assertModelEndpoint("OLLAMA", "http://127.0.0.1:11434")).toBe("http://127.0.0.1:11434");
  });

  it("does not put an API key on the public model", () => {
    process.env.OPENAI_API_KEY = "sk-should-not-leak-value";
    const pub = toPublicModel(builtinModels()[1], "builtin");
    expect(pub.configured).toBe(true);
    expect(JSON.stringify(pub)).not.toContain("sk-should-not-leak-value");
    delete process.env.OPENAI_API_KEY;
  });

  it("turns model JSON into drafts and drops absolute URLs", () => {
    const parsed = casesFromModelText(JSON.stringify({
      summary: "只根据说明",
      questions: ["还缺入口"],
      cases: [
        { title: "查询健康", type: "API", method: "GET", path: "/health", steps: "GET /health", expectedResult: "200" },
        { title: "不要访问外站", type: "API", method: "GET", path: "https://evil.example/health", steps: "Authorization: Bearer sk-supersecretvalue" },
      ],
    }), "task1");
    expect(parsed.cases[0]?.type).toBe("API");
    expect(parsed.cases[0]?.apiSpec?.path).toBe("/health");
    expect(parsed.cases[1]?.type).toBe("MANUAL");
    expect(parsed.cases[1]?.apiSpec).toBeNull();
    expect(parsed.cases[1]?.steps).not.toContain("sk-supersecretvalue");
    expect(parsed.questions.some((item) => item.includes("相对路径"))).toBe(true);
  });

  it("keeps the browser inside the selected environment", () => {
    expect(resolveBrowserTarget("http://127.0.0.1:3099", "/health")).toBe("http://127.0.0.1:3099/health");
    expect(() => resolveBrowserTarget("http://127.0.0.1:3099", "https://evil.example/")).toThrow(/相对路径/);
    expect(() => resolveBrowserTarget("http://127.0.0.1:3099", "//evil.example")).toThrow(ApiError);
  });

  it("redacts a failed model response and retries when JSON mode is rejected", async () => {
    await expect(completeJson({
      provider: "OPENAI",
      model: "gpt",
      baseUrl: "https://api.openai.com/v1",
      apiKey: "sk-supersecretvalue",
      system: "json",
      user: "hi",
    }, async () => new Response("invalid sk-supersecretvalue", { status: 500 }))).rejects.toThrow(/已隐藏/);

    let calls = 0;
    const result = await completeJson({
      provider: "OPENAI",
      model: "gpt",
      baseUrl: "https://api.openai.com/v1",
      apiKey: "sk-supersecretvalue",
      system: "json",
      user: "hi",
    }, async (_url, init) => {
      calls += 1;
      const headers = new Headers(init?.headers);
      expect(headers.get("authorization")).toBe("Bearer sk-supersecretvalue");
      if (calls === 1) return new Response("unsupported", { status: 400 });
      return new Response(JSON.stringify({ choices: [{ message: { content: "{\"summary\":\"ok\",\"questions\":[],\"cases\":[]}" } }] }), { status: 200 });
    });
    expect(result.note).toContain("不接受 response_format");
    expect(result.text).toContain("summary");
    expect(JSON.stringify(result)).not.toContain("sk-supersecretvalue");
  });
});
