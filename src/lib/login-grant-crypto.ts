import { createCipheriv, createDecipheriv, randomBytes, scryptSync } from "node:crypto";

export type ScopedStorage = {
  cookies: Array<{ name?: string; value?: string; domain?: string; path?: string; expires?: number; httpOnly?: boolean; secure?: boolean; sameSite?: "Strict" | "Lax" | "None" }>;
  origins: Array<{ origin: string; localStorage: Array<{ name: string; value: string }> }>;
};

function encryptionKey() {
  const secret = process.env.ENV_ENCRYPTION_KEY || process.env.AUTH_SECRET;
  if (!secret || secret.length < 16) {
    throw new Error("缺少 ENV_ENCRYPTION_KEY 或 AUTH_SECRET，无法加密登录态");
  }
  return scryptSync(secret, "autotest-login-grant-v1", 32);
}

export function scopeStorage(state: { cookies?: ScopedStorage["cookies"]; origins?: ScopedStorage["origins"] }, origin: string): ScopedStorage {
  const host = new URL(origin).hostname.toLowerCase();
  const cookies = (state.cookies || []).filter((cookie) => cookieDomainMatches(cookie.domain || "", host));
  const origins = (state.origins || []).filter((item) => item.origin === origin);
  return { cookies, origins };
}

function cookieDomainMatches(domain: string, host: string) {
  const value = domain.toLowerCase().replace(/^\./, "");
  if (!value || value.includes("*")) return false;
  return host === value || host.endsWith(`.${value}`);
}

export function encryptLoginState(state: ScopedStorage) {
  const iv = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", encryptionKey(), iv);
  const encrypted = Buffer.concat([cipher.update(JSON.stringify(state), "utf8"), cipher.final()]);
  const tag = cipher.getAuthTag();
  return Buffer.concat([iv, tag, encrypted]).toString("base64");
}

export function decryptLoginState(payload: string): ScopedStorage {
  const buf = Buffer.from(payload, "base64");
  if (buf.length < 29) throw new Error("登录态密文不完整");
  const iv = buf.subarray(0, 12);
  const tag = buf.subarray(12, 28);
  const data = buf.subarray(28);
  const decipher = createDecipheriv("aes-256-gcm", encryptionKey(), iv);
  decipher.setAuthTag(tag);
  const text = Buffer.concat([decipher.update(data), decipher.final()]).toString("utf8");
  const parsed = JSON.parse(text) as ScopedStorage;
  return { cookies: parsed.cookies || [], origins: parsed.origins || [] };
}
