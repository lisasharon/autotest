import { describe, expect, it } from "vitest";
import { clampPerfPlan, PERF_CAPS, schemaSummary } from "../src/lib/task-limits";

describe("性能和发现上限", () => {
  it("把超过硬上限的负载压回服务端上限", () => {
    const plan = clampPerfPlan("SMOKE", { vus: 100, durationSec: 3600, rps: 500 });
    expect(plan.vus).toBe(PERF_CAPS.SMOKE.vus);
    expect(plan.durationSec).toBe(PERF_CAPS.SMOKE.durationSec);
    expect(plan.rps).toBe(PERF_CAPS.SMOKE.rps);
    expect(plan.stages.map((stage) => stage.name)).toEqual(["爬升", "稳定", "降载"]);
  });

  it("结构摘要只保留字段名和类型", () => {
    const summary = schemaSummary({ ok: true, token: "secret-value", items: [{ id: "demo-1" }] });
    expect(JSON.stringify(summary)).not.toContain("secret-value");
    expect(JSON.stringify(summary)).not.toContain("demo-1");
    expect(summary).toMatchObject({ ok: "boolean", "[已隐藏]": "redacted" });
  });
});
