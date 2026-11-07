const SECRET_HEADER = /authorization|cookie|token|secret|password|api-key|api_key/i;
const HEADER_NAME = /^[!#$%&'*+.^_`|~0-9A-Za-z-]{1,80}$/;

export type HeaderMap = Record<string, string>;

export function isSecretHeader(name: string) {
  return SECRET_HEADER.test(name);
}

export function sanitizeHeaderMap(input: unknown) {
  if (!input || typeof input !== "object" || Array.isArray(input)) throw new Error("请求头需要是对象");
  const headers: HeaderMap = {};
  for (const [rawName, rawValue] of Object.entries(input)) {
    const name = rawName.trim();
    if (!HEADER_NAME.test(name)) throw new Error(`请求头名称不合法：${name.slice(0, 40)}`);
    if (typeof rawValue !== "string") throw new Error(`${name} 的值必须是字符串`);
    const value = rawValue.trim();
    if (value.length > 500) throw new Error(`${name} 的值过长`);
    if (isSecretHeader(name) && !/^\{\{\s*[A-Za-z0-9_]+\s*\}\}$/.test(value)) {
      throw new Error(`${name} 只能引用环境变量，例如 {{API_TOKEN}}，不能保存明文`);
    }
    headers[name] = value;
  }
  if (Object.keys(headers).length > 40) throw new Error("请求头最多 40 项");
  return headers;
}

export function sanitizeRequired(input: unknown, headers: HeaderMap) {
  if (input === undefined) return [] as string[];
  if (!Array.isArray(input)) throw new Error("强制请求头需要是名称列表");
  const required = [...new Set(input.map((item) => String(item || "").trim()).filter(Boolean))];
  if (required.length > 40) throw new Error("强制请求头过多");
  for (const name of required) {
    if (isSecretHeader(name)) throw new Error("Cookie、Authorization 和 Token 不能设为强制头");
    if (!Object.keys(headers).some((key) => key.toLowerCase() === name.toLowerCase())) {
      throw new Error(`强制请求头 ${name} 不在配置中`);
    }
  }
  return required;
}

export function copyPublicHeaders(headers: HeaderMap) {
  const output: HeaderMap = {};
  for (const [name, value] of Object.entries(headers)) {
    if (isSecretHeader(name)) {
      if (/^\{\{\s*[A-Za-z0-9_]+\s*\}\}$/.test(value)) output[name] = value;
      continue;
    }
    output[name] = value;
  }
  return output;
}

export function mergeRequestHeaders(input: {
  project: HeaderMap;
  profile?: HeaderMap;
  environment: HeaderMap;
  caseHeaders: HeaderMap;
  omit?: string[];
  required?: string[];
  anonymous: boolean;
}) {
  const merged: HeaderMap = {
    ...input.project,
    ...(input.profile || {}),
    ...input.environment,
    ...input.caseHeaders,
  };
  const required = new Set((input.required || []).map((name) => name.toLowerCase()));
  for (const name of input.omit || []) {
    const key = Object.keys(merged).find((item) => item.toLowerCase() === name.toLowerCase());
    if (!key || required.has(key.toLowerCase())) continue;
    delete merged[key];
  }
  if (input.anonymous) {
    const explicit = new Set(Object.keys(input.caseHeaders).map((name) => name.toLowerCase()));
    for (const key of Object.keys(merged)) {
      if (isSecretHeader(key) && !explicit.has(key.toLowerCase())) delete merged[key];
    }
  }
  return merged;
}

export function maskHeaders(headers: HeaderMap) {
  const output: HeaderMap = {};
  for (const [name, value] of Object.entries(headers)) {
    output[name] = isSecretHeader(name) ? "{{已掩码}}" : value;
  }
  return output;
}

export function asHeaderMap(value: unknown) {
  if (!value || typeof value !== "object" || Array.isArray(value)) return {} as HeaderMap;
  const output: HeaderMap = {};
  for (const [key, item] of Object.entries(value)) {
    if (typeof item === "string") output[key] = item;
  }
  return output;
}

export function asNameList(value: unknown) {
  if (!Array.isArray(value)) return [] as string[];
  return value.map((item) => String(item || "").trim()).filter(Boolean);
}
