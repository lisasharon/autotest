import path from "node:path";

const KEEP_VALUE = /^(page|pagenum|pageno|pageindex|pagesize|limit|offset|size|cursor|current|date|startdate|enddate|starttime|endtime|start|end|from|to|begintime|finishtime|time|range|type|gametype|biztype|ordertype|status|category|kind)$/i;
const BALANCE_KEY = /(balance|wallet|gold|chips)/i;
const TOTAL_KEY = /^(total|totalrecord|totalcount|totalpage|count|records)$/i;
const SECRET_VALUE = /token|cookie|password|passwd|secret|auth|session|bearer|otp/i;

export type LocationParts = { host: string; path: string; queryNames: string[] };
export type ResponseShape = { arrays: Array<{ path: string; fields: string[] }>; totals: string[]; balanceFields: string[] };
export type RequestShape = { names: string[]; kept: Array<{ name: string; value: string }> };

export function teachSnapshotRoot() {
  return process.env.TEACH_SNAPSHOT_DIR || path.join(process.cwd(), "data", "teach-snapshots");
}

export function snapshotFolderName(when = new Date()) {
  return when.toISOString().replace(/[:.]/g, "-");
}

export function redactDigits(value: string) {
  return String(value || "")
    .replace(/\d+(?:[.,]\d+)*/g, "[数]")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, 80);
}

export function redactError(value: string) {
  const hidden = String(value || "").replace(/([?&][^=\s#]+=)[^&\s#]+/g, "$1[已隐藏]");
  return redactDigits(hidden).slice(0, 180);
}

export function cleanStageNote(input: unknown) {
  const note = redactDigits(String(input || "").replace(/[\r\n\t]+/g, " "));
  if (!note) throw new Error("请选择阶段备注");
  return note.slice(0, 40);
}

export function publicLocation(raw: string): LocationParts {
  try {
    const url = new URL(raw);
    return {
      host: url.host.slice(0, 180),
      path: url.pathname.slice(0, 180) || "/",
      queryNames: [...url.searchParams.keys()].map((name) => name.slice(0, 40)).filter(Boolean).slice(0, 12),
    };
  } catch {
    return { host: "", path: (String(raw || "").split("?")[0] || "/").slice(0, 180), queryNames: [] };
  }
}

export function isGamesHistoryPath(pathname: string) {
  return pathname === "/member/history/games-history";
}

export function isNonGamePage(pathname: string) {
  return !/\/game\/[^/?#]+/.test(pathname);
}

export function requestShape(raw: string | null): RequestShape {
  if (!raw) return { names: [], kept: [] };
  const trimmed = raw.trim();
  if (!trimmed) return { names: [], kept: [] };
  if (trimmed.startsWith("{") || trimmed.startsWith("[")) {
    try {
      return fieldsFromValue(JSON.parse(trimmed));
    } catch {
      return { names: ["[非 JSON 对象]"], kept: [] };
    }
  }
  if (trimmed.includes("=")) return fieldsFromValue(Object.fromEntries(new URLSearchParams(trimmed)));
  return { names: ["[未解析的请求体]"], kept: [] };
}

function fieldsFromValue(value: unknown, prefix = ""): RequestShape {
  const names: string[] = [];
  const kept: Array<{ name: string; value: string }> = [];
  if (Array.isArray(value)) {
    names.push(prefix || "$");
    return { names, kept };
  }
  if (!value || typeof value !== "object") return { names, kept };
  for (const key of Object.keys(value).slice(0, 40)) {
    const name = prefix ? `${prefix}.${key}` : key;
    names.push(name);
    const child = (value as Record<string, unknown>)[key];
    if (child && typeof child === "object") {
      const nested = fieldsFromValue(child, name);
      names.push(...nested.names);
      kept.push(...nested.kept);
      continue;
    }
    if (!KEEP_VALUE.test(key) || SECRET_VALUE.test(key) || child == null) continue;
    const text = String(child).replace(/\s+/g, " ").trim();
    if (!text || text.length > 40 || SECRET_VALUE.test(text)) continue;
    kept.push({ name, value: text });
  }
  return { names: names.slice(0, 60), kept: kept.slice(0, 20) };
}

export function describeResponse(value: unknown): ResponseShape {
  const arrays: Array<{ path: string; fields: string[] }> = [];
  const totals: string[] = [];
  const balanceFields: string[] = [];
  const walk = (node: unknown, nodePath: string, depth: number) => {
    if (depth > 6 || node == null) return;
    if (Array.isArray(node)) {
      const first = node.find((item) => item && typeof item === "object" && !Array.isArray(item)) as Record<string, unknown> | undefined;
      arrays.push({ path: nodePath || "$", fields: first ? Object.keys(first).slice(0, 40) : [] });
      if (first) walk(first, `${nodePath}[]`, depth + 1);
      return;
    }
    if (typeof node !== "object") return;
    for (const key of Object.keys(node as Record<string, unknown>).slice(0, 40)) {
      const childPath = nodePath ? `${nodePath}.${key}` : key;
      const child = (node as Record<string, unknown>)[key];
      if (BALANCE_KEY.test(key) && !SECRET_VALUE.test(key)) balanceFields.push(childPath);
      if (TOTAL_KEY.test(key) && typeof child === "number") totals.push(childPath);
      walk(child, childPath, depth + 1);
    }
  };
  walk(value, "", 0);
  return { arrays: arrays.slice(0, 8), totals: totals.slice(0, 8), balanceFields: [...new Set(balanceFields)].slice(0, 20) };
}
