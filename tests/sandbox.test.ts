import { describe, expect, it } from "vitest";
import { challengeMessage, isSandboxWrite, sandboxReadiness } from "@/lib/sandbox";

describe("沙箱准入", () => {
  it("已确认的沙箱不因缺少契约或账号变量而关闭", () => {
    expect(sandboxReadiness({ kind: "SANDBOX", contractRef: "", variableNames: [] })).toEqual([]);
  });

  it("生产环境不能执行", () => {
    expect(sandboxReadiness({ kind: "PRODUCTION", contractRef: "doc", variableNames: ["token"] })).toContain("生产环境禁止自动化和压测");
  });

  it("本地环境不要求沙箱契约", () => {
    expect(sandboxReadiness({ kind: "LOCAL", contractRef: "", variableNames: [] })).toEqual([]);
  });

  it("POST 查询接口不按写操作处理", () => {
    expect(isSandboxWrite({
      method: "POST",
      text: "活动接口 /act/api/v1/activityShow/activityInfoList",
    })).toBe(false);
    expect(isSandboxWrite({ method: "POST", text: "活动列表查询 /api/activity/list" })).toBe(false);
  });

  it("资金类和修改类请求仍按写操作处理", () => {
    expect(isSandboxWrite({ method: "POST", text: "领取奖励 /api/activity/claim" })).toBe(true);
    expect(isSandboxWrite({ method: "POST", text: "创建订单 /api/order/create" })).toBe(true);
    expect(isSandboxWrite({ method: "GET", text: "查询提款记录 /api/withdraw/list" })).toBe(true);
    expect(isSandboxWrite({ method: "DELETE", text: "删除草稿 /api/draft/info" })).toBe(true);
  });

  it("验证码和 OTP 只提示人工处理", () => {
    expect(challengeMessage(200, "{\"message\":\"请输入验证码\"}")).toContain("不会自动破解");
    expect(challengeMessage(401, "{\"otp\":true}")).toContain("OTP");
    expect(challengeMessage(200, "{\"ok\":true}")).toBe("");
  });
});
