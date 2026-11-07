const SECRET_KEY = /password|passwd|secret|token|authorization|cookie|api[-_]?key|credential/i;

export function redactText(text: string) {
  const trimmed = text.slice(0, 20000);
  try {
    const parsed = JSON.parse(trimmed) as unknown;
    if (parsed && typeof parsed === "object") return JSON.stringify(redact(parsed));
  } catch {
    // 非 JSON 响应按文本规则打码。
  }
  return trimmed
    .replace(/((?:password|passwd|secret|token|authorization|api[-_]?key|cookie)"?\s*[:=]\s*"?)([^"',\s&]+)/gi, "$1[已隐藏]")
    .replace(/(Bearer\s+)\S+/gi, "$1[已隐藏]");
}

export function redact(value: unknown): unknown {
  if (Array.isArray(value)) return value.map((item) => redact(item));
  if (!value || typeof value !== "object") return value;
  const output: Record<string, unknown> = {};
  for (const [key, item] of Object.entries(value)) {
    output[key] = SECRET_KEY.test(key) ? "[已隐藏]" : redact(item);
  }
  return output;
}

function write(level: "info" | "warn" | "error", message: string, fields?: Record<string, unknown>) {
  const line = JSON.stringify({
    level,
    time: new Date().toISOString(),
    message,
    ...(fields ? (redact(fields) as Record<string, unknown>) : {}),
  });
  if (level === "error") console.error(line);
  else if (level === "warn") console.warn(line);
  else console.log(line);
}

export function logInfo(message: string, fields?: Record<string, unknown>) {
  write("info", message, fields);
}

export function logWarn(message: string, fields?: Record<string, unknown>) {
  write("warn", message, fields);
}

export function logError(message: string, error?: unknown, fields?: Record<string, unknown>) {
  const err =
    error instanceof Error
      ? { name: error.name, message: error.message }
      : error
        ? { message: "非 Error 异常" }
        : undefined;
  write("error", message, { ...fields, err });
}
