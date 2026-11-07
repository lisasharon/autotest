import { describe, expect, it } from "vitest";
import { describeRerunCase } from "@/lib/rerun";

describe("再次执行用例状态", () => {
  it("版本变化时按最新用例执行，并说明旧快照不会被拿来执行", () => {
    const state = describeRerunCase({
      snapshotVersion: 1,
      current: { status: "ACTIVE", type: "API", version: 2 },
    });
    expect(state.executable).toBe(true);
    expect(state.changed).toBe(true);
    expect(state.reason).toContain("最新内容");
    expect(state.reason).toContain("不使用旧报告");
  });

  it("停用、草稿、删除和非接口用例不能执行", () => {
    expect(describeRerunCase({ snapshotVersion: 1, current: { status: "DEPRECATED", type: "API", version: 1 } }).reason).toBe("用例已停用");
    expect(describeRerunCase({ snapshotVersion: 1, current: { status: "DRAFT", type: "API", version: 1 } }).executable).toBe(false);
    expect(describeRerunCase({ snapshotVersion: 1, current: null }).reason).toContain("已删除");
    expect(describeRerunCase({ snapshotVersion: 1, current: { status: "ACTIVE", type: "MANUAL", version: 1 } }).executable).toBe(false);
  });

  it("未修改的有效接口用例可以直接重跑", () => {
    expect(describeRerunCase({
      snapshotVersion: 3,
      current: { status: "ACTIVE", type: "API", version: 3 },
    })).toEqual({ executable: true, changed: false, reason: "" });
  });
});
