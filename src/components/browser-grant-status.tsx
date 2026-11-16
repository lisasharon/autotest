"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import { Badge } from "@/components/ui";
import { api } from "@/lib/client";
import { BROWSER_GRANT_HREF, BROWSER_GRANT_POLL_MS, BROWSER_GRANT_REFRESH_EVENT, browserConnectionLabel, browserGrantLabel } from "@/lib/browser-session";
import { readGamePageState } from "@/lib/game-page-state";

type Grant = { status: string };
type Session = { grant: string; connection: string; remainingMs: number | null; boundTaskId: string; loginWaitTimedOut?: boolean };

export function requestBrowserGrantRefresh() {
  window.dispatchEvent(new Event(BROWSER_GRANT_REFRESH_EVENT));
}

export function watchBrowserGrant(reload: () => void) {
  const timer = window.setInterval(reload, BROWSER_GRANT_POLL_MS);
  const onVisible = () => {
    if (document.visibilityState === "visible") reload();
  };
  window.addEventListener("focus", reload);
  document.addEventListener("visibilitychange", onVisible);
  window.addEventListener(BROWSER_GRANT_REFRESH_EVENT, reload);
  return () => {
    window.clearInterval(timer);
    window.removeEventListener("focus", reload);
    document.removeEventListener("visibilitychange", onVisible);
    window.removeEventListener(BROWSER_GRANT_REFRESH_EVENT, reload);
  };
}

export function BrowserGrantStatus({ projectId, environmentId, followSavedScope = false, className = "" }: { projectId: string; environmentId: string; followSavedScope?: boolean; className?: string }) {
  // 不要在 useState 初值里读 sessionStorage：服务端没有、客户端有，会 hydration 对不上
  const [savedProjectId, setSavedProjectId] = useState("");
  const [savedEnvironmentId, setSavedEnvironmentId] = useState("");
  const [scopeReady, setScopeReady] = useState(!followSavedScope);
  const [grant, setGrant] = useState<Grant | null>(null);
  const [session, setSession] = useState<Session | null>(null);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    if (!followSavedScope) {
      setScopeReady(true);
      return;
    }
    const sync = () => {
      const saved = readGamePageState();
      setSavedProjectId(saved?.projectId || "");
      setSavedEnvironmentId(saved?.environmentId || "");
      setScopeReady(true);
    };
    sync();
    return watchBrowserGrant(sync);
  }, [followSavedScope]);

  const activeProjectId = followSavedScope ? savedProjectId : projectId;
  const activeEnvironmentId = followSavedScope ? savedEnvironmentId : environmentId;
  const ready = scopeReady && Boolean(activeProjectId && activeEnvironmentId);

  useEffect(() => {
    if (!activeProjectId || !activeEnvironmentId) {
      setGrant(null);
      setSession(null);
      setFailed(false);
      return;
    }
    let ignore = false;
    async function load() {
      try {
        const data = await api<{ item: Grant | null; session: Session }>(`/api/automation/games/login?projectId=${activeProjectId}&environmentId=${activeEnvironmentId}`);
        if (ignore) return;
        setFailed(false);
        setGrant(data.item);
        setSession(data.session);
      } catch {
        if (!ignore) setFailed(true);
      }
    }
    void load();
    return watchBrowserGrant(() => void load());
  }, [activeProjectId, activeEnvironmentId]);

  const label = browserGrantLabel({ pollFailed: failed, grantStatus: grant?.status, sessionGrant: session?.grant, loginWaitTimedOut: session?.loginWaitTimedOut });
  const connection = browserConnectionLabel({ pollFailed: failed, connection: session?.connection });
  const connected = label.code === "AUTHORIZED" && session?.connection === "owned";
  return (
    <p className={`flex flex-wrap items-center gap-2 text-sm text-slate-600 ${className}`}>
      {!scopeReady ? null : ready ? (
        <>
          <span className="text-xs text-slate-500">授权状态</span>
          <Badge value={label.code}>{label.text}</Badge>
          <span className="text-xs text-slate-500">连接状态</span>
          <Badge value={connection.code}>{connection.text}</Badge>
        </>
      ) : <span>还没有选择项目和环境。</span>}
      {ready && !failed && session?.boundTaskId ? <span className="text-xs text-slate-500">检查进行中，授权会顺延</span> : null}
      {ready && !failed && !session?.boundTaskId && session?.remainingMs != null ? <span className="text-xs text-slate-500">未操作剩余 {Math.ceil(session.remainingMs / 60000)} 分钟</span> : null}
      <Link href={BROWSER_GRANT_HREF} className="text-[#4f46e5]">{connected ? "授权浏览器" : "去授权浏览器"}</Link>
    </p>
  );
}
