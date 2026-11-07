import { ApiError } from "@/lib/errors";

const BLOCKED_HOSTS = new Set(["metadata.google.internal", "metadata.google.com"]);

export function isForbiddenHost(hostname: string) {
  const host = hostname.toLowerCase().replace(/^\[|\]$/g, "").replace(/\.$/, "");
  return BLOCKED_HOSTS.has(host);
}

export function isBlockedAddress(address: string) {
  const ip = address.toLowerCase().replace(/^\[|\]$/g, "");
  if (ip === "0.0.0.0" || ip === "::" || ip === "169.254.169.254") return true;
  if (ip.startsWith("169.254.")) return true;
  if (ip.startsWith("fe80:")) return true;
  if (process.env.RUNNER_BLOCK_PRIVATE === "true" && isPrivateOrLocal(ip)) return true;
  return false;
}

function isPrivateOrLocal(ip: string) {
  return (
    ip === "127.0.0.1" ||
    ip === "::1" ||
    ip.startsWith("10.") ||
    ip.startsWith("192.168.") ||
    /^172\.(1[6-9]|2\d|3[0-1])\./.test(ip) ||
    ip.startsWith("fc") ||
    ip.startsWith("fd")
  );
}

export function assertUrlShape(raw: string) {
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    throw new ApiError(400, "目标地址不合法");
  }
  if (url.protocol !== "http:" && url.protocol !== "https:") {
    throw new ApiError(400, "只允许访问 http 或 https");
  }
  if (url.username || url.password) throw new ApiError(400, "目标地址不能包含账号或密码");
  const hostname = url.hostname.toLowerCase().replace(/^\[|\]$/g, "");
  if (hostname === "169.254.169.254" || hostname.endsWith(".169.254.169.254")) {
    throw new ApiError(400, "禁止访问云元数据地址");
  }
  if (isForbiddenHost(hostname)) throw new ApiError(400, "该地址不在当前阶段允许的测试范围内");
  const allowlist = (process.env.RUNNER_HOST_ALLOWLIST || "")
    .split(",")
    .map((item) => item.trim().toLowerCase())
    .filter(Boolean);
  if (allowlist.length > 0 && !allowlist.includes(hostname)) {
    throw new ApiError(400, "目标主机不在允许列表中");
  }
  return url;
}
