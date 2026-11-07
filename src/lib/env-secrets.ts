import { createCipheriv, createDecipheriv, randomBytes, scryptSync } from "node:crypto";

function asStringRecord(value: unknown) {
  if (!value || typeof value !== "object" || Array.isArray(value)) return {};
  const output: Record<string, string> = {};
  for (const [key, item] of Object.entries(value)) {
    if (typeof item === "string") output[key] = item;
  }
  return output;
}

const SECRET_KEY = /password|passwd|secret|token|authorization|cookie|api[-_]?key|credential/i;

function encryptionKey() {
  const secret = process.env.ENV_ENCRYPTION_KEY || process.env.AUTH_SECRET;
  if (!secret || secret.length < 16) {
    throw new Error("缺少 ENV_ENCRYPTION_KEY 或 AUTH_SECRET，无法加密环境变量");
  }
  return scryptSync(secret, "autotest-env-variables-v1", 32);
}

export function encryptVariables(value: Record<string, string>) {
  const iv = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", encryptionKey(), iv);
  const encrypted = Buffer.concat([cipher.update(JSON.stringify(value), "utf8"), cipher.final()]);
  const tag = cipher.getAuthTag();
  return Buffer.concat([iv, tag, encrypted]).toString("base64");
}

export function decryptVariables(payload: string) {
  const buf = Buffer.from(payload, "base64");
  if (buf.length < 29) throw new Error("环境变量密文不完整");
  const iv = buf.subarray(0, 12);
  const tag = buf.subarray(12, 28);
  const data = buf.subarray(28);
  const decipher = createDecipheriv("aes-256-gcm", encryptionKey(), iv);
  decipher.setAuthTag(tag);
  const text = Buffer.concat([decipher.update(data), decipher.final()]).toString("utf8");
  return asStringRecord(JSON.parse(text) as unknown);
}

export function isSecretKey(key: string) {
  return SECRET_KEY.test(key);
}

export function maskVariables(value: Record<string, string>) {
  const variables: Record<string, string> = {};
  const secretKeys: string[] = [];
  for (const [key, item] of Object.entries(value)) {
    if (isSecretKey(key)) {
      secretKeys.push(key);
      variables[key] = "";
    } else {
      variables[key] = item;
    }
  }
  return { variables, secretKeys };
}

export function mergeVariables(previous: Record<string, string>, incoming: Record<string, string>) {
  const next: Record<string, string> = {};
  for (const [key, value] of Object.entries(incoming)) {
    if (isSecretKey(key) && value === "" && key in previous) {
      next[key] = previous[key];
    } else {
      next[key] = value;
    }
  }
  return next;
}
