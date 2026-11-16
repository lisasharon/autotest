"use client";

import { useEffect, useState } from "react";
import { requestBrowserGrantRefresh, watchBrowserGrant } from "@/components/browser-grant-status";
import { PageFrame } from "@/components/page-frame";
import { Alert, Badge, Button, Field, Select } from "@/components/ui";
import { api } from "@/lib/client";
import { browserConnectionLabel, browserGrantLabel } from "@/lib/browser-session";
import { readGamePageState, rememberBrowserScope } from "@/lib/game-page-state";

type Project = { id: string; name: string };
type Environment = { id: string; name: string; host: string; runnable: boolean; reason: string; demo: boolean; project: { id: string } };
type Catalog = { projects: Project[]; environments: Environment[] };
type Grant = { id: string; status: string };
type BrowserSession = {
  process: "open" | "exited" | "unknown";
  connection: "owned" | "reconnecting" | "not-owner" | "failed";
  grant: "PENDING" | "AUTHORIZED" | "EXPIRED" | "REVOKED" | "NONE";
  remainingMs: number | null;
  boundTaskId: string;
  message: string;
  nextStep: string;
  loginWaitTimedOut?: boolean;
  browserNote?: string;
};

export default function BrowserGrantPage() {
  const [restored] = useState(() => readGamePageState());
  const [catalog, setCatalog] = useState<Catalog | null>(null);
  const [projectId, setProjectId] = useState(restored?.projectId || "");
  const [environmentId, setEnvironmentId] = useState(restored?.environmentId || "");
  const [grant, setGrant] = useState<Grant | null>(null);
  const [session, setSession] = useState<BrowserSession | null>(null);
  const [message, setMessage] = useState("");
  const [error, setError] = useState("");
  const [pending, setPending] = useState("");
  const [pollFailed, setPollFailed] = useState(false);

  useEffect(() => {
    let ignore = false;
    const query = projectId ? `?catalog=1&projectId=${projectId}` : "?catalog=1";
    void api<Catalog>(`/api/automation/games${query}`).then((data) => {
      if (ignore) return;
      setCatalog(data);
      setProjectId((current) => current || data.projects[0]?.id || "");
    }).catch((err: Error) => {
      if (!ignore) setError(err.message);
    });
    return () => {
      ignore = true;
    };
  }, [projectId]);

  useEffect(() => {
    if (projectId) rememberBrowserScope(projectId, environmentId);
  }, [projectId, environmentId]);

  useEffect(() => {
    if (!projectId || !environmentId) {
      setSession(null);
      setGrant(null);
      return;
    }
    let ignore = false;
    async function load() {
      try {
        const data = await api<{ item: Grant | null; session: BrowserSession }>(`/api/automation/games/login?projectId=${projectId}&environmentId=${environmentId}`);
        if (ignore) return;
        setPollFailed(false);
        setSession(data.session);
        setGrant(data.item);
      } catch {
        if (!ignore) setPollFailed(true);
      }
    }
    void load();
    const stop = watchBrowserGrant(() => void load());
    return () => {
      ignore = true;
      stop();
    };
  }, [projectId, environmentId]);

  const environment = catalog?.environments.find((item) => item.id === environmentId) || null;
  const auth = browserGrantLabel({ pollFailed, grantStatus: grant?.status, sessionGrant: session?.grant, loginWaitTimedOut: session?.loginWaitTimedOut });
  const connection = browserConnectionLabel({ pollFailed, connection: session?.connection });

  async function openLogin() {
    if (!environment?.runnable || pending) return;
    setPending("login");
    setError("");
    setPollFailed(false);
    try {
      const data = await api<{ item: Grant; message: string }>("/api/automation/games/login", {
        method: "POST",
        body: JSON.stringify({ projectId, environmentId }),
      });
      setGrant(data.item);
      setMessage(data.message);
      requestBrowserGrantRefresh();
    } catch (err) {
      setError(err instanceof Error ? err.message : "无法打开登录浏览器");
    } finally {
      setPending("");
    }
  }

  async function authorize() {
    if (pending) return;
    if (!grant || grant.status !== "PENDING") {
      setError("请先点「登录并授权」打开浏览器。登录完成后，再点这里确认。");
      return;
    }
    setPending("authorize");
    setError("");
    try {
      const data = await api<{ item: Grant; warning: string }>(`/api/automation/games/login/${grant.id}`, {
        method: "POST",
        body: JSON.stringify({ action: "authorize" }),
      });
      setGrant(data.item);
      setMessage(data.warning || "已授权。检查、预览或示教进行时会顺延；一轮结束后闲置 20 分钟，再开新任务要点「重新连接」。");
      requestBrowserGrantRefresh();
    } catch (err) {
      setError(err instanceof Error ? err.message : "授权失败");
    } finally {
      setPending("");
    }
  }

  async function reconnect() {
    if (!grant || pending) return;
    setPending("reconnect");
    setError("");
    try {
      const data = await api<{ item: Grant; session: BrowserSession; message: string }>(`/api/automation/games/login/${grant.id}`, {
        method: "POST",
        body: JSON.stringify({ action: "reconnect" }),
      });
      setGrant(data.item);
      setSession(data.session);
      setMessage(data.message);
      requestBrowserGrantRefresh();
    } catch (err) {
      setError(err instanceof Error ? err.message : "没有连上现有窗口");
    } finally {
      setPending("");
    }
  }

  async function revoke() {
    if (!grant || pending) return;
    setPending("revoke");
    setError("");
    try {
      await api(`/api/automation/games/login/${grant.id}`, { method: "POST", body: JSON.stringify({ action: "revoke" }) });
      setGrant(null);
      setMessage("已撤销并清除登录态。");
      requestBrowserGrantRefresh();
    } catch (err) {
      setError(err instanceof Error ? err.message : "撤销失败");
    } finally {
      setPending("");
    }
  }

  async function closeBrowser() {
    if (!grant || pending) return;
    setPending("close-browser");
    setError("");
    try {
      const data = await api<{ message: string }>(`/api/automation/games/login/${grant.id}`, { method: "POST", body: JSON.stringify({ action: "close-browser" }) });
      setMessage(data.message || "浏览器已关闭。");
      requestBrowserGrantRefresh();
    } catch (err) {
      setError(err instanceof Error ? err.message : "没有关闭浏览器");
    } finally {
      setPending("");
    }
  }

  const browserOpen = session?.process === "open" || session?.connection === "owned";

  return (
    <PageFrame
      header={(
        <div>
          <h1 className="text-xl font-semibold">授权浏览器</h1>
          <p className="mt-1 text-sm text-slate-500">游戏接入检查、体育投注测试和游戏投注测试共用这一个浏览器。先选项目和环境，本人登录后再确认授权。</p>
        </div>
      )}
    >
      {!catalog ? <p className="text-sm text-slate-500">正在加载…</p> : (
        <div className="space-y-4">
          {error ? <Alert>{error}</Alert> : null}
          <section className="grid gap-3 rounded-xl border border-[#e6e9f2] bg-white p-4 md:grid-cols-2">
            <Field label="项目">
              <Select value={projectId} onChange={(event) => { setProjectId(event.target.value); setEnvironmentId(""); setGrant(null); setSession(null); setMessage(""); }}>
                {catalog.projects.map((item) => <option key={item.id} value={item.id}>{item.name}</option>)}
              </Select>
            </Field>
            <Field label="环境">
              <Select value={environmentId} onChange={(event) => { setEnvironmentId(event.target.value); setGrant(null); setSession(null); setMessage(""); }}>
                <option value="">请选择</option>
                {catalog.environments.filter((item) => item.project.id === projectId).map((item) => (
                  <option key={item.id} value={item.id}>{item.name} · {item.host}{item.runnable ? "" : " · 不可执行"}</option>
                ))}
              </Select>
            </Field>
            {environment ? <p className={`md:col-span-2 text-sm ${environment.runnable ? "text-emerald-700" : "text-amber-700"}`}>{environment.runnable ? (environment.demo ? "本地 Mock，可以验证流程。" : "沙箱环境已启用。点登录后才会打开浏览器。") : environment.reason}</p> : <p className="md:col-span-2 text-sm text-slate-500">选择环境后才能登录。</p>}
          </section>
          <section className="rounded-xl border border-[#e6e9f2] bg-white p-4">
            <div className="flex flex-wrap items-center gap-2 text-sm">
              <span className="text-xs text-slate-500">授权状态</span>
              <Badge value={auth.code}>{auth.text}</Badge>
              <span className="text-xs text-slate-500">连接状态</span>
              <Badge value={connection.code}>{connection.text}</Badge>
              {pollFailed ? null : session?.boundTaskId ? <span className="text-xs text-slate-500">检查进行中，授权会顺延</span> : session?.remainingMs != null ? <span className="text-xs text-slate-500">未操作剩余 {Math.ceil(session.remainingMs / 60000)} 分钟</span> : null}
            </div>
            <div className="mt-4 flex flex-wrap gap-2">
              <Button type="button" variant={grant?.status === "PENDING" || grant?.status === "AUTHORIZED" ? "secondary" : "primary"} disabled={!environment?.runnable || pending === "authorize"} onClick={() => void openLogin()}>
                {pending === "login" ? "正在打开…" : grant?.status === "PENDING" || grant?.status === "AUTHORIZED" ? "重新打开登录" : "登录并授权"}
              </Button>
              <Button type="button" variant={grant?.status === "PENDING" ? "primary" : "secondary"} disabled={grant?.status !== "PENDING" || pending === "login"} className={grant?.status === "AUTHORIZED" ? "border-emerald-300 bg-emerald-50 text-emerald-800 disabled:opacity-100" : ""} onClick={() => void authorize()}>
                {pending === "authorize" ? "正在保存…" : grant?.status === "AUTHORIZED" ? "已授权" : "登录完成，确认授权"}
              </Button>
              <Button type="button" variant="secondary" disabled={!grant || pending === "reconnect"} onClick={() => void reconnect()}>
                {pending === "reconnect" ? "正在确认…" : "重新连接"}
              </Button>
              <Button type="button" variant="secondary" disabled={!browserOpen || pending === "close-browser"} onClick={() => void closeBrowser()}>
                {pending === "close-browser" ? "正在关闭…" : "关闭浏览器"}
              </Button>
              <Button type="button" variant="danger" disabled={!grant || pending === "revoke"} onClick={() => void revoke()}>
                {pending === "revoke" ? "正在撤销…" : "撤销授权"}
              </Button>
            </div>
            {message ? <p className="mt-3 text-sm text-slate-700">{message}</p> : null}
            {session?.browserNote && session.browserNote !== message ? <p className="mt-3 text-sm text-amber-800">{session.browserNote}</p> : null}
            {session && !pollFailed ? <p className="mt-3 text-sm text-slate-600">{session.message} {session.nextStep}</p> : null}
            <p className="mt-3 text-xs text-slate-500">重新连接沿用当前窗口，不必重新登录。撤销授权会清除登录态。关闭浏览器只关掉窗口。</p>
          </section>
        </div>
      )}
    </PageFrame>
  );
}
