import { describe, expect, it } from "vitest";
import { prepareStoredResponse, redactResponseText, RESPONSE_STORE_CHARS } from "@/lib/response-view";

describe("响应脱敏和截断", () => {
  it("隐藏 token、邮箱、手机号、余额和订单号", () => {
    const text = redactResponseText(JSON.stringify({
      token: "mock-token-value",
      email: "person@example.com",
      phone: "13800138000",
      balance: 100,
      orderNo: "ORD-10001",
      ok: true,
    }));
    expect(text).not.toContain("mock-token-value");
    expect(text).not.toContain("person@example.com");
    expect(text).not.toContain("13800138000");
    expect(text).not.toContain("ORD-10001");
    expect(text).not.toContain("100");
    expect(text).toContain("\"ok\":true");
  });

  it("超过保存上限时标明截断和原始长度，不称为完整响应", () => {
    const stored = prepareStoredResponse({
      text: "a".repeat(RESPONSE_STORE_CHARS + 20),
      truncatedRead: false,
      contentLength: RESPONSE_STORE_CHARS + 20,
    });
    expect(stored.meta.complete).toBe(false);
    expect(stored.meta.truncated).toBe(true);
    expect(stored.meta.originalChars).toBe(RESPONSE_STORE_CHARS + 20);
    expect(stored.text.length).toBe(RESPONSE_STORE_CHARS);
    expect(stored.summary).toContain("不是完整响应");
  });
});
