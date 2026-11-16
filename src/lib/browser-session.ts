export const BROWSER_GRANT_HREF = "/automation/browser";
export const BROWSER_GRANT_POLL_MS = 2000;
export const BROWSER_GRANT_REFRESH_EVENT = "autotest-browser-grant-refresh";
export const HEARTBEAT_FRESH_MS = 30_000;

export function browserGrantLabel(input: { pollFailed?: boolean; grantStatus?: string; sessionGrant?: string; loginWaitTimedOut?: boolean }) {
  if (input.pollFailed) return { code: "UNKNOWN", text: "状态未知/正在重连" };
  const sessionGrant = input.sessionGrant || "";
  const grantStatus = input.grantStatus || "";
  const code = sessionGrant === "EXPIRED" || sessionGrant === "REVOKED" ? sessionGrant : grantStatus || (sessionGrant && sessionGrant !== "NONE" ? sessionGrant : "");
  const text = input.loginWaitTimedOut ? "登录等待超时" : code === "AUTHORIZED" ? "已授权" : code === "PENDING" ? "待确认" : code === "EXPIRED" ? "授权时间已到" : code === "REVOKED" ? "已撤销" : "未授权";
  return { code: code || "UNKNOWN", text };
}

export function browserConnectionLabel(input: { pollFailed?: boolean; connection?: string }) {
  if (input.pollFailed) return { code: "UNKNOWN", text: "状态未知" };
  if (input.connection === "owned") return { code: "CONNECTED", text: "已连接" };
  if (input.connection === "reconnecting") return { code: "CHECKING", text: "正在重连" };
  if (input.connection === "not-owner") return { code: "EXPIRED", text: "连不上" };
  if (input.connection === "failed") return { code: "FAILED", text: "连接失败" };
  return { code: "UNKNOWN", text: "未连接" };
}
export const IDLE_GRANT_MESSAGE = "授权时间已到。这一轮已经结束，浏览器仍打开。点「重新连接」后才能开始新的检查，不必重新登录。";

export type ProcessState = "open" | "exited" | "unknown";
export type ConnectionState = "owned" | "reconnecting" | "not-owner" | "failed";
export type GrantViewState = "PENDING" | "AUTHORIZED" | "EXPIRED" | "REVOKED" | "NONE";
export type PageAuthState = "unknown" | "present" | "challenge" | "logged-out";
export type ClosedReason = "" | "process-exit" | "user-close" | "revoked" | "expired";

export type SessionFacts = {
  now: number;
  grantStatus: string;
  expiresAt: number | null;
  localOwned: boolean;
  heartbeatAt: number | null;
  closedReason: ClosedReason;
  pageAuth: PageAuthState;
  boundTaskId: string;
  loginWaitTimedOut?: boolean;
  browserNote?: string;
};

export type SessionView = {
  process: ProcessState;
  connection: ConnectionState;
  grant: GrantViewState;
  pageAuth: PageAuthState;
  remainingMs: number | null;
  lastHeartbeatAt: string | null;
  boundTaskId: string;
  message: string;
  nextStep: string;
  browserClosed: boolean;
  loginWaitTimedOut: boolean;
  browserNote: string;
};

export type SessionRecord = {
  beat: number;
  closed: ClosedReason;
  pageAuth: PageAuthState;
  boundTaskId: string;
  loginWaitTimedOut: boolean;
  browserNote: string;
};

const CLOSED = new Set<ClosedReason>(["", "process-exit", "user-close", "revoked", "expired"]);
const PAGE_AUTH = new Set<PageAuthState>(["unknown", "present", "challenge", "logged-out"]);

export function acceptsRemoteBrowserEndpoint(value: unknown) {
  void value;
  return false;
}

export function sessionRecordFromStorage(raw: string | null): SessionRecord | null {
  if (!raw || /wss?:\/\//i.test(raw) || /https?:\/\//i.test(raw)) return null;
  try {
    const parsed = JSON.parse(raw) as { beat?: unknown; closed?: unknown; pageAuth?: unknown; boundTaskId?: unknown; loginWaitTimedOut?: unknown; browserNote?: unknown };
    const closed = typeof parsed.closed === "string" && CLOSED.has(parsed.closed as ClosedReason) ? parsed.closed as ClosedReason : "";
    const pageAuth = typeof parsed.pageAuth === "string" && PAGE_AUTH.has(parsed.pageAuth as PageAuthState) ? parsed.pageAuth as PageAuthState : "unknown";
    return {
      beat: Math.max(0, Number(parsed.beat) || 0),
      closed,
      pageAuth,
      boundTaskId: String(parsed.boundTaskId || "").slice(0, 40),
      loginWaitTimedOut: parsed.loginWaitTimedOut === true,
      browserNote: typeof parsed.browserNote === "string" ? parsed.browserNote.slice(0, 120) : "",
    };
  } catch {
    return null;
  }
}

export function interpretBrowserSession(facts: SessionFacts): SessionView {
  const grant = grantState(facts);
  const remainingMs = grant === "AUTHORIZED" && facts.expiresAt ? Math.max(0, facts.expiresAt - facts.now) : null;
  let process: ProcessState = "unknown";
  let connection: ConnectionState = "reconnecting";
  let browserClosed = false;
  if (facts.localOwned) {
    process = "open";
    connection = "owned";
  } else if (facts.closedReason === "process-exit" || facts.closedReason === "user-close") {
    process = "exited";
    connection = "failed";
    browserClosed = true;
  } else if (facts.heartbeatAt && facts.now - facts.heartbeatAt <= HEARTBEAT_FRESH_MS) {
    process = "open";
    connection = "not-owner";
  }
  const pageAuth = facts.pageAuth;
  const loginWaitTimedOut = facts.loginWaitTimedOut === true;
  const browserNote = facts.browserNote || "";
  const message = browserNote || sessionMessage({ process, connection, grant, pageAuth, browserClosed, closedReason: facts.closedReason, loginWaitTimedOut });
  return {
    process,
    connection,
    grant,
    pageAuth,
    remainingMs,
    lastHeartbeatAt: facts.heartbeatAt ? new Date(facts.heartbeatAt).toISOString() : null,
    boundTaskId: facts.boundTaskId,
    message,
    nextStep: nextStep({ process, connection, grant, pageAuth, browserClosed }),
    browserClosed,
    loginWaitTimedOut,
    browserNote,
  };
}

export function taskStopForSession(view: SessionView) {
  if (view.grant === "REVOKED") return { finish: true, message: "授权已撤销。" };
  if (view.browserClosed) return { finish: true, message: view.message };
  if (view.grant === "EXPIRED" && view.process !== "open") return { finish: true, message: "登录授权已失效，请重新授权。不会另开浏览器。" };
  if (view.grant === "EXPIRED") return { finish: false, message: "授权时间已到，浏览器仍打开。进行中的巡检不会因此关闭。" };
  return { finish: false, message: view.message };
}

function grantState(facts: SessionFacts): GrantViewState {
  if (facts.grantStatus === "REVOKED" || facts.closedReason === "revoked") return "REVOKED";
  if (facts.grantStatus === "EXPIRED" || facts.closedReason === "expired") return "EXPIRED";
  if (facts.grantStatus === "AUTHORIZED") {
    if (facts.expiresAt && facts.expiresAt <= facts.now) return "EXPIRED";
    return "AUTHORIZED";
  }
  if (facts.grantStatus === "PENDING") return "PENDING";
  return "NONE";
}

function sessionMessage(input: { process: ProcessState; connection: ConnectionState; grant: GrantViewState; pageAuth: PageAuthState; browserClosed: boolean; closedReason: ClosedReason; loginWaitTimedOut: boolean }) {
  const challenge = input.pageAuth === "challenge" ? "页面上有验证码、OTP 或风控，请本人处理，系统不会代点。" : "";
  if (input.loginWaitTimedOut && !input.browserClosed) return "登录等待已超过 10 分钟，浏览器仍打开。登录完成后仍可点「登录完成，授权本次检查」。";
  if (input.grant === "REVOKED") return "授权已撤销。";
  if (input.grant === "EXPIRED" && input.process === "open") return IDLE_GRANT_MESSAGE;
  if (input.grant === "EXPIRED") return "登录授权已失效，请重新授权。浏览器窗口不一定已经关闭。";
  if (input.browserClosed && input.closedReason === "user-close") return "登录窗口已关闭。";
  if (input.browserClosed) return "浏览器进程已退出。请重新打开登录窗口。不会另开浏览器。";
  if (input.connection === "not-owner") return `浏览器窗口仍开着，但当前进程连不上这个会话。请在打开窗口的服务上点重新连接，不需要重新登录。${challenge}`;
  if (input.connection === "reconnecting") return "连接状态未知，正在重连。不能据此判断浏览器已关闭。";
  if (input.grant === "PENDING") return "浏览器已打开，等待本人登录后点「登录完成，授权本次检查」。";
  if (input.pageAuth === "logged-out") return "浏览器进程仍在，页面上看起来未登录。请在原窗口完成登录，不要换一个新会话。";
  return challenge || "当前服务持有这个浏览器，授权仍有效。";
}

function nextStep(input: { process: ProcessState; connection: ConnectionState; grant: GrantViewState; pageAuth: PageAuthState; browserClosed: boolean }) {
  if (input.grant === "REVOKED") return "需要时重新人工登录。不会自动恢复已撤销的授权。";
  if (input.grant === "EXPIRED") return "授权时间已到。窗口还开着时点「重新连接」，不必重新登录。";
  if (input.browserClosed) return "重新打开登录窗口，由本人完成登录后再授权。";
  if (input.pageAuth === "challenge") return "在已打开的窗口里本人完成验证码、OTP 或风控。";
  if (input.connection === "not-owner") return "点「重新连接」。这只确认现有窗口，不会要求重新登录。";
  if (input.connection === "reconnecting") return "稍等心跳恢复。不要把这段空白当成浏览器已关闭。若窗口确实已经不在，再重新打开登录窗口。";
  if (input.grant === "PENDING") return "在打开的窗口完成登录，然后点「登录完成，授权本次检查」。";
  return "可以预览目录。确认规则、授权仍有效且有候选游戏后，才能开始检查。";
}
