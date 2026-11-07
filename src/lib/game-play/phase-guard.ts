/** 本阶段写死的三个常量。不按游戏保存，也不因类型或证据改变。 */
export const PHASE_GUARD = {
  executionPermission: "denied",
  technicalCapability: "unassessed",
  playability: "未验证",
} as const;

export type PhaseGuard = typeof PHASE_GUARD;

/** 任何类型、任何证据都返回同一组常量。 */
export function phaseGuard(_input?: unknown): PhaseGuard {
  return PHASE_GUARD;
}
