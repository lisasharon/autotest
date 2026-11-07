export const DISCOVERY_LIMITS = {
  maxPages: 8,
  maxDepth: 2,
  maxDurationMs: 60_000,
  maxResponseBytes: 32_768,
  gapMs: 500,
} as const;

export const PERF_CAPS = {
  SMOKE: { vus: 2, durationSec: 15, rps: 2 },
  BASELINE: { vus: 10, durationSec: 60, rps: 10 },
  LOAD: { vus: 20, durationSec: 120, rps: 20 },
} as const;

export type PerfKindName = keyof typeof PERF_CAPS;

const SECRET_NAME = /password|passwd|token|secret|cookie|authorization|otp|captcha|phone|email|mobile|userid|user_id|balance|amount|order|card|cvv/i;

export function clampDiscovery(input: { maxPages?: number; maxDepth?: number; maxDurationMs?: number }) {
  return {
    maxPages: clamp(input.maxPages, 1, DISCOVERY_LIMITS.maxPages, 5),
    maxDepth: clamp(input.maxDepth, 0, DISCOVERY_LIMITS.maxDepth, 1),
    maxDurationMs: clamp(input.maxDurationMs, 5000, DISCOVERY_LIMITS.maxDurationMs, 20000),
  };
}

export function clampPerfPlan(kind: PerfKindName, input: { vus?: number; durationSec?: number; rps?: number }) {
  const cap = PERF_CAPS[kind];
  const plan = {
    kind,
    vus: clamp(input.vus, 1, cap.vus, 1),
    durationSec: clamp(input.durationSec, 5, cap.durationSec, kind === "SMOKE" ? 10 : 30),
    rps: clamp(input.rps, 1, cap.rps, 1),
    stages: [] as Array<{ name: string; seconds: number; target: number }>,
  };
  const ramp = Math.max(1, Math.floor(plan.durationSec * 0.2));
  const down = Math.max(1, Math.floor(plan.durationSec * 0.2));
  const steady = Math.max(1, plan.durationSec - ramp - down);
  plan.stages = [
    { name: "爬升", seconds: ramp, target: plan.vus },
    { name: "稳定", seconds: steady, target: plan.vus },
    { name: "降载", seconds: down, target: 0 },
  ];
  return plan;
}

export function redactName(name: string) {
  return SECRET_NAME.test(name) ? "[已隐藏]" : name.slice(0, 80);
}

export function safePath(raw: string) {
  const path = raw.split("?")[0]?.slice(0, 300) || "/";
  if (/[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/i.test(path)) return "/[已隐藏]";
  return path;
}

export function schemaSummary(value: unknown, depth = 0): unknown {
  if (depth > 3) return "truncated";
  if (Array.isArray(value)) return { type: "array", items: value.length > 0 ? schemaSummary(value[0], depth + 1) : "empty" };
  if (value && typeof value === "object") {
    const output: Record<string, unknown> = {};
    for (const [key, item] of Object.entries(value).slice(0, 30)) {
      const name = redactName(key);
      output[name] = SECRET_NAME.test(key) ? "redacted" : schemaSummary(item, depth + 1);
    }
    return output;
  }
  return typeof value;
}

function clamp(value: number | undefined, min: number, max: number, fallback: number) {
  const parsed = Number(value);
  if (!Number.isFinite(parsed)) return fallback;
  return Math.min(max, Math.max(min, Math.floor(parsed)));
}
