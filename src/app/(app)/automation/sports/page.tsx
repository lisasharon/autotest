"use client";

import { useEffect, useState, type ReactNode } from "react";
import { PageFrame } from "@/components/page-frame";
import { Alert, Badge, Button, Field, Select } from "@/components/ui";
import { BrowserGrantStatus } from "@/components/browser-grant-status";
import { api } from "@/lib/client";
import { copyText } from "@/lib/copy-text";
import { gameTaskStatusLabel } from "@/lib/labels";
import { readGamePageState, rememberBrowserScope } from "@/lib/game-page-state";
import { SPORTS_BET_SAMPLE, SPORTS_BET_STEPS } from "@/lib/sports-bet-script";
import { SPORTS_PARLAY_SAMPLE, SPORTS_PARLAY_STEPS } from "@/lib/sports-parlay-script";

type Project = { id: string; name: string; key: string; isSeed: boolean };
type Environment = { id: string; name: string; host: string; runnable: boolean; reason: string; project: Project };
type Recent = { id: string; status: string; ticketNo: string; legs?: number; createdAt: string; environment: { name: string }; kind: "single" | "parlay" };
type Catalog = { projects: Project[]; environments: Environment[]; recent: Recent[] };
type Mode = "single" | "parlay";

function FoldChevron({ open }: { open: boolean }) {
  return (
    <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" aria-hidden="true" className={`transition-transform ${open ? "rotate-180" : ""}`}>
      <path d="M6 9l6 6 6-6" />
    </svg>
  );
}

function FoldBlock({ title, children, plain = false, defaultOpen = false }: { title: string; children: ReactNode; plain?: boolean; defaultOpen?: boolean }) {
  const [open, setOpen] = useState(defaultOpen);
  return (
    <section className={plain ? "" : "rounded-xl border border-[#e4e8f2] bg-white p-4"}>
      <div className="flex items-center justify-between gap-3">
        <h2 className="text-sm font-semibold">{title}</h2>
        <button
          type="button"
          className="inline-flex h-8 w-8 items-center justify-center rounded-md border border-[#d5d8e8] text-slate-600 hover:bg-slate-50"
          aria-expanded={open}
          aria-label={open ? "折叠" : "展开"}
          title={open ? "折叠" : "展开"}
          onClick={() => setOpen((value) => !value)}
        >
          <FoldChevron open={open} />
        </button>
      </div>
      {open ? children : null}
    </section>
  );
}

type StepNote = { id: string; ok: boolean; note: string };
type Run = {
  id: string;
  status: string;
  selection: string;
  ticketNo: string;
  stake: string;
  payout: string;
  legs?: number;
  summary: string;
  errorMessage: string;
  steps: StepNote[];
  environment: string;
  kind: Mode;
};

export default function SportsBetPage() {
  const [catalog, setCatalog] = useState<Catalog | null>(null);
  // 项目/环境从 sessionStorage 恢复，必须挂载后再读，避免 hydration 对不上
  const [projectId, setProjectId] = useState("");
  const [environmentId, setEnvironmentId] = useState("");
  const [mode, setMode] = useState<Mode>("single");
  const [run, setRun] = useState<Run | null>(null);
  const [error, setError] = useState("");
  const [pending, setPending] = useState<"" | Mode>("");
  const [copied, setCopied] = useState("");

  useEffect(() => {
    if (!copied) return;
    const timer = window.setTimeout(() => setCopied(""), 1800);
    return () => window.clearTimeout(timer);
  }, [copied]);

  async function loadCatalog(nextProjectId = projectId) {
    const query = nextProjectId ? `?projectId=${nextProjectId}` : "";
    const single = await api<Omit<Catalog, "recent"> & { recent: Array<Omit<Recent, "kind">> }>(`/api/automation/sports${query}`);
    let parlayRecent: Recent[] = [];
    try {
      const parlay = await api<Omit<Catalog, "recent"> & { recent: Array<Omit<Recent, "kind"> & { legs?: number }> }>(`/api/automation/sports-parlay${query}`);
      parlayRecent = (parlay.recent || []).map((item) => ({ ...item, kind: "parlay" as const }));
    } catch {
      parlayRecent = [];
    }
    const recent = [
      ...(single.recent || []).map((item) => ({ ...item, kind: "single" as const })),
      ...parlayRecent,
    ].sort((left, right) => +new Date(right.createdAt) - +new Date(left.createdAt)).slice(0, 12);
    return {
      projects: single.projects || [],
      environments: single.environments || [],
      recent,
    } satisfies Catalog;
  }

  const [scopeReady, setScopeReady] = useState(false);

  useEffect(() => {
    const saved = readGamePageState();
    let ignore = false;
    void loadCatalog("").then((data) => {
      if (ignore) return;
      setError("");
      setCatalog(data);
      const nextProjectId = saved?.projectId && data.projects.some((item) => item.id === saved.projectId)
        ? saved.projectId
        : (data.projects[0]?.id || "");
      const envs = (data.environments || []).filter((item) => item.project.id === nextProjectId);
      const savedEnvOk = Boolean(saved?.environmentId && envs.some((item) => item.id === saved.environmentId));
      const nextEnvironmentId = savedEnvOk
        ? saved!.environmentId
        : (envs.find((item) => item.runnable)?.id || envs[0]?.id || "");
      setProjectId(nextProjectId);
      setEnvironmentId(nextEnvironmentId);
      setScopeReady(true);
    }).catch((err: Error) => {
      if (!ignore) {
        setError(err.message);
        setScopeReady(true);
      }
    });
    return () => {
      ignore = true;
    };
  }, []);

  const environments = (catalog?.environments || []).filter((item) => item.project.id === projectId);
  const environment = environments.find((item) => item.id === environmentId) || null;
  const guideSteps = mode === "parlay" ? SPORTS_PARLAY_STEPS : SPORTS_BET_STEPS;
  const guideNotes = run?.kind === mode ? run.steps : [];

  useEffect(() => {
    if (!scopeReady || !projectId) return;
    rememberBrowserScope(projectId, environmentId);
  }, [scopeReady, projectId, environmentId]);

  useEffect(() => {
    if (!scopeReady || !projectId || !catalog) return;
    const envs = catalog.environments.filter((item) => item.project.id === projectId);
    if (!envs.length) {
      if (environmentId) setEnvironmentId("");
      return;
    }
    if (envs.some((item) => item.id === environmentId)) return;
    setEnvironmentId(envs.find((item) => item.runnable)?.id || envs[0]?.id || "");
  }, [scopeReady, catalog, projectId, environmentId]);

  async function start(next: Mode) {
    setError("");
    setCopied("");
    setMode(next);
    setPending(next);
    try {
      const path = next === "parlay" ? "/api/automation/sports-parlay" : "/api/automation/sports";
      const data = await api<{ item: Omit<Run, "kind"> }>(path, {
        method: "POST",
        body: JSON.stringify({ projectId, environmentId }),
      });
      setRun({ ...data.item, kind: next });
      setCatalog(await loadCatalog(projectId));
    } catch (err) {
      setError(err instanceof Error ? err.message : next === "parlay" ? "串关投注测试没有完成" : "单关投注测试没有完成");
    } finally {
      setPending("");
    }
  }

  async function openRun(item: Recent) {
    setError("");
    setCopied("");
    setMode(item.kind);
    try {
      const path = item.kind === "parlay" ? `/api/automation/sports-parlay/${item.id}` : `/api/automation/sports/${item.id}`;
      const data = await api<{ item: Omit<Run, "kind"> }>(path);
      setRun({ ...data.item, kind: item.kind });
    } catch (err) {
      setError(err instanceof Error ? err.message : "没有读到这条记录");
    }
  }

  return (
    <PageFrame
      header={(
        <div>
          <h1 className="text-xl font-semibold">体育投注测试</h1>
          <p className="mt-1 text-sm text-slate-500">单关随机选一个盘口；串关多点 2、3 或 4 个不同场次盘口，展开购物车修好组合后，在「N 串 1」行填金额再投注。不点存款、立即刷新和提前结算。</p>
        </div>
      )}
    >
      <div className="space-y-4">
        {error ? <Alert>{error}</Alert> : null}
        <section className="rounded-xl border border-[#e4e8f2] bg-white p-4">
          <div className="grid gap-3 md:grid-cols-2">
            <Field label="项目">
              <Select value={projectId} onChange={(event) => {
                const nextProjectId = event.target.value;
                const envs = (catalog?.environments || []).filter((item) => item.project.id === nextProjectId);
                setProjectId(nextProjectId);
                setEnvironmentId(envs.find((item) => item.runnable)?.id || envs[0]?.id || "");
              }}>
                {(catalog?.projects || []).map((item) => <option key={item.id} value={item.id}>{item.name}</option>)}
              </Select>
            </Field>
            <Field label="环境">
              <Select value={environmentId} onChange={(event) => setEnvironmentId(event.target.value)}>
                <option value="">请选择</option>
                {environments.map((item) => (
                  <option key={item.id} value={item.id}>{item.name} · {item.host}{item.runnable ? "" : " · 不可执行"}</option>
                ))}
              </Select>
            </Field>
          </div>
          <BrowserGrantStatus className="mt-3" projectId={projectId} environmentId={environmentId} />
          <p className="mt-2 text-sm text-slate-500">开始后使用上面这个授权浏览器走注单。</p>
          {environment && !environment.runnable ? <p className="mt-2 text-sm text-red-700">{environment.reason}</p> : null}
          {scopeReady && !environment ? <p className="mt-2 text-sm text-amber-700">先选好项目和环境，单关/串关才能点。</p> : null}
          <div className="mt-4 flex flex-wrap gap-2">
            <Button type="button" disabled={pending !== "" || !environment?.runnable} onClick={() => void start("single")}>
              {pending === "single" ? "正在走注单…" : "单关投注测试"}
            </Button>
            <Button type="button" variant="secondary" disabled={pending !== "" || !environment?.runnable} onClick={() => void start("parlay")}>
              {pending === "parlay" ? "正在走串关…" : "串关投注测试"}
            </Button>
          </div>
        </section>
        <section className="overflow-hidden rounded-xl border border-[#e4e8f2] bg-white">
          <div className="border-b border-[#e4e8f2] px-4">
            <div className="flex gap-1" role="tablist" aria-label="投注类型说明">
              {([
                { id: "single" as const, label: "单关" },
                { id: "parlay" as const, label: "串关" },
              ]).map((item) => (
                <button
                  key={item.id}
                  type="button"
                  role="tab"
                  aria-selected={mode === item.id}
                  className={`border-b-2 px-3 py-3 text-sm ${mode === item.id ? "border-[#0e6b4f] font-medium text-slate-900" : "border-transparent text-slate-500 hover:text-slate-700"}`}
                  onClick={() => setMode(item.id)}
                >
                  {item.label}
                </button>
              ))}
            </div>
          </div>
          <div className="space-y-4 p-4" role="tabpanel">
            <FoldBlock title="人工记录" plain>
              <p className="mt-2 text-sm text-slate-600">
                {mode === "parlay"
                  ? `${SPORTS_PARLAY_SAMPLE.note} ${SPORTS_PARLAY_SAMPLE.when} 在授权浏览器里点过不同场次${SPORTS_PARLAY_SAMPLE.market}，注单出现「${SPORTS_PARLAY_SAMPLE.slipLabel}」。`
                  : `${SPORTS_BET_SAMPLE.when}，${SPORTS_BET_SAMPLE.league}，${SPORTS_BET_SAMPLE.match}，${SPORTS_BET_SAMPLE.kickoff}。${SPORTS_BET_SAMPLE.market} ${SPORTS_BET_SAMPLE.pick} ${SPORTS_BET_SAMPLE.oddsShown}（注单里显示 ${SPORTS_BET_SAMPLE.decimalOdds}）。先输入 ${SPORTS_BET_SAMPLE.typedStake}，提示「${SPORTS_BET_SAMPLE.minimumNotice}」，点更新投注金额后提交 ${SPORTS_BET_SAMPLE.placedStake}，预计返还 ${SPORTS_BET_SAMPLE.expectedReturn}。注单号 ${SPORTS_BET_SAMPLE.ticketNo}，${SPORTS_BET_SAMPLE.status}。完成后在「我的注单 / ${SPORTS_BET_SAMPLE.myBetsTab}」对上同一单。`}
              </p>
            </FoldBlock>
            <div className="border-t border-[#eef1f7] pt-4">
              <FoldBlock title="操作步骤" plain defaultOpen>
                <ol className="mt-3 space-y-3">
                  {guideSteps.map((step, index) => {
                    const note = guideNotes.find((item) => item.id === step.id);
                    return (
                      <li key={`${mode}-${step.id}`} className="text-sm">
                        <div className="font-medium">{index + 1}. {step.label}</div>
                        <p className="mt-1 text-slate-600">{step.detail}</p>
                        {note ? <p className={`mt-1 ${note.ok ? "text-emerald-700" : "text-red-700"}`}>{note.ok ? "通过" : "未通过"}：{note.note}</p> : null}
                      </li>
                    );
                  })}
                </ol>
              </FoldBlock>
            </div>
          </div>
        </section>
        {run ? (
          <section className="rounded-xl border border-[#e4e8f2] bg-white p-4">
            <div className="flex items-center gap-2">
              <h2 className="text-sm font-semibold">结果</h2>
              <Badge value={run.status}>{gameTaskStatusLabel[run.status as keyof typeof gameTaskStatusLabel] || run.status}</Badge>
              <span className="text-sm text-slate-500">{run.kind === "parlay" ? `串关${run.legs ? ` · ${run.legs}关` : ""}` : "单关"}</span>
            </div>
            {run.status === "PASSED" && run.ticketNo ? (
              <div className="mt-3 flex flex-wrap items-center gap-2 text-sm">
                <span className="text-slate-500">注单号</span>
                <span className="font-medium text-slate-900">{run.ticketNo}</span>
                <Button
                  type="button"
                  variant="secondary"
                  className="px-2 py-1 text-xs"
                  onClick={() => {
                    void copyText(run.ticketNo)
                      .then(() => setCopied("复制成功"))
                      .catch(() => setCopied("复制失败"));
                  }}
                >
                  复制
                </Button>
              </div>
            ) : null}
          </section>
        ) : null}
        {copied ? (
          <div role="status" className="pointer-events-none fixed bottom-8 left-1/2 z-[60] -translate-x-1/2 rounded-md bg-slate-900 px-4 py-2 text-sm text-white shadow-lg">
            {copied}
          </div>
        ) : null}
        <section className="rounded-xl border border-[#e4e8f2] bg-white p-4">
          <h2 className="text-sm font-semibold">最近记录</h2>
          {(catalog?.recent || []).length === 0 ? <p className="mt-2 text-sm text-slate-500">还没有跑过。</p> : (
            <ul className="mt-2 space-y-2 text-sm">
              {(catalog?.recent || []).map((item) => (
                <li key={`${item.kind}-${item.id}`}>
                  <button type="button" className="flex flex-wrap items-center gap-2 text-left text-sm text-slate-700 hover:text-slate-900" onClick={() => void openRun(item)}>
                    <span className="text-slate-500">{new Date(item.createdAt).toLocaleString()}</span>
                    <span className={`inline-flex rounded-full px-2 py-0.5 text-xs font-medium ${item.kind === "parlay" ? "bg-sky-100 text-sky-800" : "bg-emerald-100 text-emerald-800"}`}>
                      {item.kind === "parlay" ? "串关" : "单关"}
                    </span>
                    <span>
                      {item.environment.name} · {gameTaskStatusLabel[item.status as keyof typeof gameTaskStatusLabel] || item.status}
                      {item.legs ? ` · ${item.legs}关` : ""} · {item.ticketNo || "无注单号"}
                    </span>
                  </button>
                </li>
              ))}
            </ul>
          )}
        </section>
      </div>
    </PageFrame>
  );
}
