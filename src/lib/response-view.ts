export const RESPONSE_STORE_CHARS = 262_144;

const SECRET_KEY = /password|passwd|secret|token|authorization|cookie|api[-_]?key|credential|email|e-mail|phone|mobile|user[_-]?id|\buid\b|balance|order(?:no|id|_id)|trade[_-]?no|card(?:no)?|cvv|payment|pay[_-]?token|密码|邮箱|手机|余额|订单|支付|用户/i;

export type ResponseMeta = {
  truncated: boolean;
  originalChars: number | null;
  storedChars: number;
  complete: boolean;
};

export function redactResponse(value: unknown): unknown {
  if (typeof value === "string") return redactResponseText(value);
  if (Array.isArray(value)) return value.map((item) => redactResponse(item));
  if (!value || typeof value !== "object") return value;
  const output: Record<string, unknown> = {};
  for (const [key, item] of Object.entries(value)) {
    output[key] = SECRET_KEY.test(key) ? "[已隐藏]" : redactResponse(item);
  }
  return output;
}

export function redactResponseText(text: string) {
  const trimmed = text.length > 2_000_000 ? text.slice(0, 2_000_000) : text;
  try {
    const parsed = JSON.parse(trimmed) as unknown;
    if (parsed && typeof parsed === "object") return JSON.stringify(redactResponse(parsed));
  } catch {
    // 非 JSON 按文本规则打码。
  }
  return maskSensitiveText(trimmed);
}

export function prepareStoredResponse(input: { text: string; truncatedRead: boolean; contentLength: number | null }) {
  const redacted = redactResponseText(input.text);
  const cut = redacted.length > RESPONSE_STORE_CHARS;
  const text = cut ? redacted.slice(0, RESPONSE_STORE_CHARS) : redacted;
  const truncated = input.truncatedRead || cut;
  const originalChars = input.contentLength ?? (input.truncatedRead ? null : input.text.length);
  const meta: ResponseMeta = {
    truncated,
    originalChars,
    storedChars: text.length,
    complete: !truncated,
  };
  return { text, meta, summary: responseSummary(text, meta) };
}

export function responseSummary(text: string, meta?: ResponseMeta) {
  const pretty = prettyJson(text).slice(0, 1200);
  if (!meta?.truncated) return pretty;
  return `${pretty}\n…已截断，这不是完整响应`;
}

export function responseLimitNote(meta: ResponseMeta | null) {
  if (!meta) return "这次只保存了摘要，不能把它当作完整响应。";
  if (meta.complete) return `已保存完整脱敏响应，共 ${meta.storedChars} 字符。`;
  if (meta.originalChars !== null) return `已截断。原始约 ${meta.originalChars} 字节，只保存前 ${meta.storedChars} 字符的脱敏内容，这不是完整响应。`;
  return `已截断。原始长度超过读取上限，只保存前 ${meta.storedChars} 字符，这不是完整响应。`;
}

function prettyJson(text: string) {
  try {
    return JSON.stringify(JSON.parse(text), null, 2);
  } catch {
    return text;
  }
}

function maskSensitiveText(text: string) {
  const size = 2_000;
  if (text.length <= size) return maskChunk(text);
  let output = "";
  for (let index = 0; index < text.length; index += size) {
    const start = Math.max(0, index - 80);
    const masked = maskChunk(text.slice(start, index + size));
    output += index === 0 ? masked : masked.slice(index - start);
  }
  return output;
}

function maskChunk(text: string) {
  return text
    .replace(/[A-Z0-9._%+-]{1,80}@[A-Z0-9.-]{1,80}\.[A-Z]{2,24}/gi, "[已隐藏]")
    .replace(/(?<!\d)(?:\+?86[-\s]?)?1[3-9]\d{9}(?!\d)/g, "[已隐藏]")
    .replace(/((?:password|passwd|secret|token|authorization|api[-_]?key|cookie|email|phone|balance|order)"?\s*[:=]\s*"?)([^"',\s&]{1,200})/gi, "$1[已隐藏]")
    .replace(/(Bearer\s+)\S{1,200}/gi, "$1[已隐藏]");
}
