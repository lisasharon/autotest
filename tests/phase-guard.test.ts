import { readFileSync, readdirSync, statSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { PHASE_GUARD, phaseGuard } from "@/lib/game-play/phase-guard";

const inputs = [
  undefined,
  {},
  { kind: "SLOT" },
  { kind: "UNKNOWN" },
  { kind: "LIVE_BACCARAT", evidenceSource: "shelf", fullyScanned: true },
  { kind: "SLOT", evidenceSource: "shelf", fullyScanned: true, providerCode: "BG" },
  { kind: "SLOT", evidenceSource: "none", complete: true },
  { evidence: { confirmed: true, text: "允许执行" } },
];

describe("阶段常量", () => {
  it("三个常量固定，任何输入都是拒绝执行", () => {
    expect(PHASE_GUARD).toEqual({
      executionPermission: "denied",
      technicalCapability: "unassessed",
      playability: "未验证",
    });
    for (const input of inputs) {
      const guard = phaseGuard(input);
      expect(guard).toBe(PHASE_GUARD);
      expect(guard.executionPermission).toBe("denied");
      expect(guard.technicalCapability).toBe("unassessed");
      expect(guard.playability).toBe("未验证");
      expect(JSON.stringify(guard)).not.toContain("允许执行");
    }
  });

  it("判定路径不读取厂商画像，画像也不参与这三个常量", () => {
    const root = process.cwd();
    const guard = readFileSync(path.join(root, "src/lib/game-play/phase-guard.ts"), "utf8");
    expect(guard).not.toContain("provider-profiles");
    expect(guard).not.toContain("允许执行");
    const watched = [
      "src/runner/game-check-runner.ts",
      "src/lib/game-catalog.ts",
      "src/lib/game-list-sync.ts",
      "src/server/game-check.ts",
      "src/app/(app)/automation/games/page.tsx",
      "src/app/(app)/automation/games/[taskId]/page.tsx",
    ];
    for (const file of watched) {
      expect(readFileSync(path.join(root, file), "utf8")).not.toContain("provider-profiles");
    }
    const hits = sourceFiles(path.join(root, "src")).filter((file) => readFileSync(file, "utf8").includes("provider-profiles"));
    expect(hits).toEqual([]);
  });
});

function sourceFiles(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const full = path.join(dir, name);
    if (statSync(full).isDirectory()) return sourceFiles(full);
    return full.endsWith(".ts") || full.endsWith(".tsx") ? [full] : [];
  });
}
