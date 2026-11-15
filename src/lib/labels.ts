export const platformRoleLabel = {
  PLATFORM_ADMIN: "平台管理员",
  USER: "普通用户",
} as const;

export const projectRoleLabel = {
  PROJECT_ADMIN: "项目管理员",
  MEMBER: "成员",
} as const;

export const caseTypeLabel = {
  API: "接口",
  MANUAL: "手工",
  UI: "界面",
} as const;

export const priorityLabel = {
  P0: "P0",
  P1: "P1",
  P2: "P2",
  P3: "P3",
} as const;

export const caseStatusLabel = {
  DRAFT: "草稿",
  ACTIVE: "有效",
  DEPRECATED: "废弃",
} as const;

export const requestStatusLabel = {
  DRAFT: "草稿",
  SUBMITTED: "待测试",
  IN_TESTING: "测试中",
  PASSED: "已通过",
  FAILED: "失败",
  CANCELLED: "已取消",
  RELEASED: "已发布",
  REJECTED: "已驳回",
} as const;

export const runStatusLabel = {
  QUEUED: "排队中",
  RUNNING: "执行中",
  PASSED: "通过",
  FAILED: "失败",
  CANCELLED: "已取消",
  TIMEOUT: "超时",
} as const;

export const resultStatusLabel = {
  QUEUED: "排队中",
  RUNNING: "执行中",
  PASSED: "通过",
  FAILED: "失败",
  SKIPPED: "跳过",
  CANCELLED: "已取消",
  TIMEOUT: "超时",
} as const;

export const knowledgeKindLabel = {
  TERM: "术语",
  RULE: "业务规则",
  CONVENTION: "测试约定",
  BOUNDARY: "边界条件",
  CASE_STYLE: "用例写法",
  ENVIRONMENT: "环境说明",
  LIMIT: "已知限制",
} as const;

export const gameTaskStatusLabel = {
  QUEUED: "排队中",
  RUNNING: "执行中",
  PASSED: "通过",
  FAILED: "失败",
  CANCELLED: "已取消",
  TIMEOUT: "超时",
  NEEDS_HUMAN: "待人工处理",
} as const;

export const gameItemStatusLabel = {
  PASSED: "进入成功",
  FAILED: "进入失败",
  SKIPPED: "已跳过",
  NEEDS_HUMAN: "待人工确认",
} as const;

export const catalogStatusLabel = {
  OPEN: "已开启",
  MAINTENANCE: "维护中",
  CLOSED: "已关闭/不可用",
  UNKNOWN: "页面未标注状态",
} as const;

export const gameStopLabel = {
  NONE: "",
  AUTH: "会话需要处理",
  CHALLENGE: "验证挑战",
  CROSS_ORIGIN: "跨域待确认",
  CANCEL: "已停止",
} as const;

export const feedbackDecisionLabel = {
  ACCEPTED: "采纳",
  REVISED: "修改后采纳",
  REJECTED: "退回",
} as const;

export function formatDuration(totalSeconds: number) {
  const seconds = Math.max(0, Math.floor(totalSeconds));
  const hours = Math.floor(seconds / 3600);
  const minutes = Math.floor((seconds % 3600) / 60);
  const rest = seconds % 60;
  const parts: string[] = [];
  if (hours > 0) parts.push(`${hours}小时`);
  if (minutes > 0) parts.push(`${minutes}分`);
  if (rest > 0 || parts.length === 0) parts.push(`${rest}秒`);
  return parts.join("");
}

export function formatTime(value?: string | Date | null) {
  if (!value) return "—";
  const date = value instanceof Date ? value : new Date(value);
  if (Number.isNaN(date.getTime())) return "—";
  return new Intl.DateTimeFormat("zh-CN", {
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
    hour12: false,
  }).format(date);
}
