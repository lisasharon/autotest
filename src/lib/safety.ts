const RISKY = /存款|提款|提现|充值|下注|投注|上下分|资金调整/;

export function riskyAutomationText(value: string) {
  return RISKY.test(value);
}

export function assertRelativePath(path: string) {
  const text = path.trim();
  if (!text.startsWith("/") || text.includes("://") || text.startsWith("//")) {
    throw new Error("只能填写以 / 开头的相对路径");
  }
  return text;
}
