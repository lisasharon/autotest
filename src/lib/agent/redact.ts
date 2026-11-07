import { redactText } from "@/lib/logger";

export function redactSecrets(text: string) {
  return redactText(text)
    .replace(/\bsk-ant-[A-Za-z0-9_-]{6,}\b/g, "[已隐藏]")
    .replace(/\bsk-[A-Za-z0-9_-]{6,}\b/g, "[已隐藏]")
    .replace(/\bcursor_[A-Za-z0-9_-]{6,}\b/g, "[已隐藏]")
    .slice(0, 4000);
}

export function containsSecretMaterial(text: string) {
  return /sk-ant-|sk-[A-Za-z0-9_-]{8,}|Bearer\s+\S+|api[_-]?key\s*[:=]|password\s*[:=]/i.test(text);
}
