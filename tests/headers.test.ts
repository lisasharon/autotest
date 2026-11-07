import { describe, expect, it } from "vitest";
import { copyPublicHeaders, mergeRequestHeaders, sanitizeHeaderMap } from "@/lib/headers";

describe("请求头合并", () => {
  it("按项目、配置档、环境、用例的顺序覆盖同名头", () => {
    const merged = mergeRequestHeaders({
      project: { "X-Api-Lang": "zh", "X-From": "project" },
      profile: { "X-Api-Lang": "profile" },
      environment: { "X-Api-Lang": "env", "X-Env": "1" },
      caseHeaders: { "X-Api-Lang": "case" },
      anonymous: true,
    });
    expect(merged["X-Api-Lang"]).toBe("case");
    expect(merged["X-From"]).toBe("project");
    expect(merged["X-Env"]).toBe("1");
  });

  it("匿名用例去掉继承的认证头，但保留用例自己写的变量引用", () => {
    const merged = mergeRequestHeaders({
      project: { Authorization: "{{API_TOKEN}}", Cookie: "{{SESSION}}", "X-Api-Lang": "zh" },
      environment: { "X-Api-Client": "web" },
      caseHeaders: { "X-Token": "{{API_TOKEN}}" },
      anonymous: true,
    });
    expect(merged.Authorization).toBeUndefined();
    expect(merged.Cookie).toBeUndefined();
    expect(merged["X-Api-Lang"]).toBe("zh");
    expect(merged["X-Token"]).toBe("{{API_TOKEN}}");
  });

  it("不能把明文密钥存进普通请求头", () => {
    expect(() => sanitizeHeaderMap({ Authorization: "Bearer secret" })).toThrow(/环境变量/);
    expect(sanitizeHeaderMap({ Authorization: "{{API_TOKEN}}", "X-Api-Lang": "zh" }).Authorization).toBe("{{API_TOKEN}}");
  });

  it("复制模板时丢掉明文密钥，只保留占位和非秘密头", () => {
    expect(copyPublicHeaders({
      Authorization: "Bearer secret",
      "X-Token": "{{API_TOKEN}}",
      "X-Api-Lang": "zh",
    })).toEqual({ "X-Token": "{{API_TOKEN}}", "X-Api-Lang": "zh" });
  });

  it("强制头不能被用例移除", () => {
    const merged = mergeRequestHeaders({
      project: { "Content-Type": "application/json", "X-Api-Lang": "zh" },
      environment: {},
      caseHeaders: {},
      omit: ["Content-Type", "X-Api-Lang"],
      required: ["Content-Type"],
      anonymous: true,
    });
    expect(merged["Content-Type"]).toBe("application/json");
    expect(merged["X-Api-Lang"]).toBeUndefined();
  });
});
