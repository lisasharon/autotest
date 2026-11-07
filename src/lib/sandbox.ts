export type TargetKindName = "LOCAL" | "SANDBOX" | "PRODUCTION";

const CHALLENGE = /captcha|验证码|otp|one-time|二次验证|二步验证|风控|security check/i;
const CREDENTIAL = /account|username|user|token|password|auth|session/i;

export function isLoopbackHost(hostname: string) {
  const host = hostname.toLowerCase().replace(/^\[|\]$/g, "");
  return host === "localhost" || host === "127.0.0.1" || host === "::1";
}

export function isCredentialName(name: string) {
  return CREDENTIAL.test(name);
}

export function sandboxReadiness(input: { kind: TargetKindName; contractRef: string; variableNames: string[] }) {
  if (input.kind === "PRODUCTION") return ["生产环境禁止自动化和压测"];
  return [];
}

export function readinessReason(missing: string[]) {
  if (missing.length === 0) return "";
  if (missing.includes("生产环境禁止自动化和压测")) return "生产环境禁止写操作和压测";
  return `沙箱尚未备齐：${missing.join("、")}。真实执行保持关闭，不会伪造通过记录。`;
}

export function challengeMessage(status: number, body: string) {
  if (status === 429 || CHALLENGE.test(body.slice(0, 4000))) {
    return "遇到验证码、OTP、二次验证或风控挑战，执行已暂停。不会自动破解，请改用测试专用凭据或人工登录后再继续。";
  }
  return "";
}

const MONEY_ACTION = /存款|提款|提现|充值|下注|投注|上下分|资金调整|领取/;
const QUERY_SEGMENT = /(?:list|query|search|info|detail|page|find)$/i;

export function isSandboxWrite(input: { method?: string; text?: string }) {
  const method = (input.method || "").toUpperCase();
  const text = input.text || "";
  if (MONEY_ACTION.test(text)) return true;
  if (method === "" || method === "GET" || method === "HEAD") return false;
  if (method === "POST" && isQueryText(text)) return false;
  return true;
}

function isQueryText(text: string) {
  if (/查询|列表|详情/.test(text)) return true;
  const path = text.split(/[\s?#]/).find((part) => part.includes("/")) || "";
  const last = path.split("/").filter(Boolean).pop() || "";
  return QUERY_SEGMENT.test(last);
}
