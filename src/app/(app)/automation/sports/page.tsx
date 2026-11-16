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

type Project = { id: string; name: string; key: string; isSeed: boolean };
type Environment = { id: string; name: string; host: string; runnable: boolean; reason: string; project: Project };
type Recent = { id: string; status: string; ticketNo: string; createdAt: string; environment: { name: string } };
type Catalog = { projects: Project[]; environments: Environment[]; recent: Recent[] };
function FoldBlock({ title, children }: { title: string; children: ReactNode }) {
  const [open, setOpen] = useState(false);
  return (
    <section className="rounded-xl border border-[#e4e8f2] bg-white p-4">
      <div className="flex items-center justify-between gap-3">
        <h2 className="text-sm font-semibold">{title}</h2>
        <button type="button" className="rounded-md border border-[#d5d8e8] px-3 py-1 text-sm text-slate-600" aria-expanded={open} onClick={() => setOpen((value) => !value)}>
          {open ? "折叠" : "展开"}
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
  summary: string;
  errorMessage: string;
  steps: StepNote[];
  environment: string;
};

export default function SportsBetPage() {
  const [restored] = useState(() => readGamePageState());
  const [catalog, setCatalog] = useState<Catalog | null>(null);
  const [projectId, setProjectId] = useState(restored?.projectId || "");
  const [environmentId, setEnvironmentId] = useState(restored?.environmentId || "");
  const [run, setRun] = useState<Run | null>(null);
  const [error, setError] = useState("");
  const [pending, setPending] = useState(false);
  const [copied, setCopied] = useState("");

  useEffect(() => {
    if (!copied) return;
    const timer = window.setTimeout(() => setCopied(""), 1800);
    return () => window.clearTimeout(timer);
  }, [copied]);

  useEffect(() => {
    let ignore = false;
    void api<Catalog>("/api/automation/sports").then((data) => {
      if (ignore) return;
      setCatalog(data);
      setProjectId((current) => current || data.projects[0]?.id || "");
    }).catch((err: Error) => {
      if (!ignore) setError(err.message);
    });
    return () => {
      ignore = true;
    };
  }, []);

  const environments = (catalog?.environments || []).filter((item) => item.project.id === projectId);
  const environment = environments.find((item) => item.id === environmentId) || null;

  useEffect(() => {
    if (projectId) rememberBrowserScope(projectId, environmentId);
  }, [projectId, environmentId]);

  async function start() {
    setError("");
    setCopied("");
    setPending(true);
    try {
      const data = await api<{ item: Run }>("/api/automation/sports", {
        method: "POST",
        body: JSON.stringify({ projectId, environmentId }),
      });
      setRun(data.item);
      const fresh = await api<Catalog>(`/api/automation/sports?projectId=${projectId}`);
      setCatalog(fresh);
    } catch (err) {
      setError(err instanceof Error ? err.message : "体育投注测试没有完成");
    } finally {
      setPending(false);
    }
  }

  async function openRun(id: string) {
    setError("");
    setCopied("");
    try {
      const data = await api<{ item: Run }>(`/api/automation/sports/${id}`);
      setRun(data.item);
    } catch (err) {
      setError(err instanceof Error ? err.message : "没有读到这条记录");
    }
  }

  return (
    <PageFrame
      header={(
        <div>
          <h1 className="text-xl font-semibold">体育投注测试</h1>
          <p className="mt-1 text-sm text-slate-500">按授权浏览器里走通的注单步骤再跑一遍。会提交一笔最低额投注。不点存款、立即刷新和提前结算。</p>
        </div>
      )}
    >
      <div className="space-y-4">
        {error ? <Alert>{error}</Alert> : null}
        <FoldBlock title="这次人工走通的记录">
          <p className="mt-2 text-sm text-slate-600">
            {SPORTS_BET_SAMPLE.when}，{SPORTS_BET_SAMPLE.league}，{SPORTS_BET_SAMPLE.match}，{SPORTS_BET_SAMPLE.kickoff}。{SPORTS_BET_SAMPLE.market} {SPORTS_BET_SAMPLE.pick} {SPORTS_BET_SAMPLE.oddsShown}（注单里显示 {SPORTS_BET_SAMPLE.decimalOdds}）。先输入 {SPORTS_BET_SAMPLE.typedStake}，提示「{SPORTS_BET_SAMPLE.minimumNotice}」，点更新投注金额后提交 {SPORTS_BET_SAMPLE.placedStake}，预计返还 {SPORTS_BET_SAMPLE.expectedReturn}。注单号 {SPORTS_BET_SAMPLE.ticketNo}，{SPORTS_BET_SAMPLE.status}。完成后在「我的注单 / {SPORTS_BET_SAMPLE.myBetsTab}」对上同一单。
          </p>
        </FoldBlock>
        <FoldBlock title="操作步骤">
          <ol className="mt-3 space-y-3">
            {SPORTS_BET_STEPS.map((step, index) => {
              const note = run?.steps.find((item) => item.id === step.id);
              return (
                <li key={step.id} className="text-sm">
                  <div className="font-medium">{index + 1}. {step.label}</div>
                  <p className="mt-1 text-slate-600">{step.detail}</p>
                  {note ? <p className={`mt-1 ${note.ok ? "text-emerald-700" : "text-red-700"}`}>{note.ok ? "通过" : "未通过"}：{note.note}</p> : null}
                </li>
              );
            })}
          </ol>
        </FoldBlock>
        <section className="rounded-xl border border-[#e4e8f2] bg-white p-4">
          <div className="grid gap-3 md:grid-cols-2">
            <Field label="项目">
              <Select value={projectId} onChange={(event) => { setProjectId(event.target.value); setEnvironmentId(""); }}>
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
          <div className="mt-4">
            <Button type="button" disabled={pending || !environment?.runnable} onClick={() => void start()}>
              {pending ? "正在走注单…" : "开始体育投注测试"}
            </Button>
          </div>
        </section>
        {run ? (
          <section className="rounded-xl border border-[#e4e8f2] bg-white p-4">
            <div className="flex items-center gap-2">
              <h2 className="text-sm font-semibold">这次结果</h2>
              <Badge value={run.status}>{gameTaskStatusLabel[run.status as keyof typeof gameTaskStatusLabel] || run.status}</Badge>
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
                <li key={item.id}>
                  <button type="button" className="text-left text-[#4f46e5]" onClick={() => void openRun(item.id)}>
                    {item.environment.name} · {gameTaskStatusLabel[item.status as keyof typeof gameTaskStatusLabel] || item.status} · {item.ticketNo || "无注单号"}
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
