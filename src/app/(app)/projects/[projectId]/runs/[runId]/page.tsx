"use client";

import { PageFrame } from "@/components/page-frame";
import Link from "next/link";
import { useParams } from "next/navigation";
import { useEffect, useState } from "react";
import { Alert, Badge, Button, Panel, TextArea } from "@/components/ui";
import { api } from "@/lib/client";
import { formatTime, resultStatusLabel, runStatusLabel } from "@/lib/labels";

type Result = {
  id: string;
  caseCode: string;
  title: string;
  caseType: "API" | "MANUAL";
  caseVersion: number;
  status: keyof typeof resultStatusLabel;
  durationMs: number | null;
  errorMessage: string | null;
  outputSummary: string | null;
  log: string | null;
  artifacts: Array<{ id: string; filename: string }>;
};

type RunView = {
  item: {
    id: string;
    status: keyof typeof runStatusLabel;
    errorMessage: string | null;
    startedAt: string | null;
    finishedAt: string | null;
    createdAt: string;
    environment: { name: string; baseUrl: string };
    startedBy: { name: string };
    source?: "REQUEST" | "AUTOMATION";
    title?: string;
    jiraKey?: string;
    jiraUrl?: string;
    jiraNote?: string;
    testRequest: { id: string; code: string; title: string; version: string } | null;
    results: Result[];
  };
  progress: { total: number; passed: number; failed: number; skipped: number; cancelled: number; queued: number; running: number };
};

export default function RunPage() {
  const { projectId, runId } = useParams<{ projectId: string; runId: string }>();
  const [data, setData] = useState<RunView | null>(null);
  const [error, setError] = useState("");
  const [note, setNote] = useState<Record<string, string>>({});
  const [jiraKey, setJiraKey] = useState("");
  const [jiraUrl, setJiraUrl] = useState("");
  const [jiraNote, setJiraNote] = useState("");

  async function load() {
    const next = await api<RunView>(`/api/projects/${projectId}/runs/${runId}`);
    setData(next);
    setJiraKey(next.item.jiraKey || "");
    setJiraUrl(next.item.jiraUrl || "");
    setJiraNote(next.item.jiraNote || "");
  }

  useEffect(() => {
    void load().catch((err) => setError(err.message));
  }, [projectId, runId]);

  const awaitingManual = Boolean(
    data &&
      data.progress.skipped > 0 &&
      data.progress.failed === 0 &&
      data.progress.queued === 0 &&
      data.progress.running === 0 &&
      data.item.status !== "CANCELLED" &&
      data.item.status !== "FAILED",
  );

  useEffect(() => {
    if (!data) return;
    if (awaitingManual) return;
    if (data.item.status !== "QUEUED" && data.item.status !== "RUNNING") return;
    const timer = window.setInterval(() => {
      void load().catch((err) => setError(err.message));
    }, 2000);
    return () => window.clearInterval(timer);
  }, [awaitingManual, data?.item.status, projectId, runId]);

  async function cancel() {
    setError("");
    try {
      await api(`/api/projects/${projectId}/runs/${runId}/cancel`, { method: "POST" });
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : "取消失败");
    }
  }

  async function saveManual(resultId: string, status: "PASSED" | "FAILED") {
    setError("");
    const text = (note[resultId] || "").trim();
    if (!text) {
      setError("请填写人工结论");
      return;
    }
    try {
      const next = await api<RunView>(`/api/projects/${projectId}/runs/${runId}/results/${resultId}/manual`, {
        method: "POST",
        body: JSON.stringify({ status, note: text }),
      });
      setData(next);
    } catch (err) {
      setError(err instanceof Error ? err.message : "保存失败");
    }
  }

  if (!data && !error) return <p className="text-sm text-stone-500">正在加载报告…</p>;
  if (!data) return <Alert>{error}</Alert>;
  const run = data.item;
  const done = data.progress.total - data.progress.queued - data.progress.running;
  const percent = data.progress.total === 0 ? 0 : Math.round((done / data.progress.total) * 100);
  return (
    <PageFrame>
    <div className="space-y-4">
      {error ? <Alert>{error}</Alert> : null}
      <Panel>
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h2 className="text-xl font-semibold">执行报告</h2>
            <p className="mt-1 text-sm text-stone-600">
              {run.testRequest ? (
                <>
                  <Link className="text-[#0e6b4f]" href={`/projects/${projectId}/requests/${run.testRequest.id}`}>{run.testRequest.code} {run.testRequest.title}</Link>
                  <span className="ml-2">版本 {run.testRequest.version}</span>
                </>
              ) : <Link className="text-[#0e6b4f]" href={`/automation/api/${run.id}`}>{run.title || "接口任务"}</Link>}
            </p>
            <form className="mt-3 grid gap-2 md:grid-cols-[140px_1fr]" onSubmit={(event) => { event.preventDefault(); void api(`/api/projects/${projectId}/runs/${runId}`, { method: "PATCH", body: JSON.stringify({ jiraKey, jiraUrl, jiraNote }) }).then(() => load()).catch((err) => setError(err.message)); }}>
              <input className="rounded-md border border-[#e6e9f2] px-2 py-1.5 text-sm" value={jiraKey} onChange={(event) => setJiraKey(event.target.value)} placeholder="Jira issue key" />
              <input className="rounded-md border border-[#e6e9f2] px-2 py-1.5 text-sm" value={jiraUrl} onChange={(event) => setJiraUrl(event.target.value)} placeholder="https://jira.../browse/KEY" />
              <input className="rounded-md border border-[#e6e9f2] px-2 py-1.5 text-sm md:col-span-2" value={jiraNote} onChange={(event) => setJiraNote(event.target.value)} placeholder="简短说明，不替代 Jira 缺陷流程" />
              <Button type="submit" variant="secondary">保存 Jira 引用</Button>
            </form>
          </div>
          <Badge value={awaitingManual ? "SKIPPED" : run.status}>{awaitingManual ? "待人工确认" : runStatusLabel[run.status]}</Badge>
        </div>
        <dl className="mt-4 grid gap-3 text-sm md:grid-cols-4">
          <div><dt className="text-stone-500">环境</dt><dd>{run.environment.name}</dd><dd className="truncate text-xs text-stone-400">{run.environment.baseUrl}</dd></div>
          <div><dt className="text-stone-500">发起人</dt><dd>{run.startedBy.name}</dd></div>
          <div><dt className="text-stone-500">开始</dt><dd>{formatTime(run.startedAt || run.createdAt)}</dd></div>
          <div><dt className="text-stone-500">结束</dt><dd>{formatTime(run.finishedAt)}</dd></div>
        </dl>
        <div className="mt-4">
          <div className="mb-1 flex justify-between text-xs text-stone-500"><span>进度 {done}/{data.progress.total}</span><span>{percent}%</span></div>
          <div className="h-2 overflow-hidden rounded bg-stone-200"><div className="h-full bg-[#0e6b4f]" style={{ width: `${percent}%` }} /></div>
          <div className="mt-2 flex flex-wrap gap-3 text-xs text-stone-600">
            <span>通过 {data.progress.passed}</span>
            <span>失败 {data.progress.failed}</span>
            <span>跳过 {data.progress.skipped}</span>
            <span>取消 {data.progress.cancelled}</span>
            <span>排队 {data.progress.queued}</span>
          </div>
        </div>
        {run.errorMessage ? <p className="mt-3 text-sm text-red-700">{run.errorMessage}</p> : null}
        {!awaitingManual && (run.status === "QUEUED" || run.status === "RUNNING") ? (
          <Button className="mt-4" variant="danger" type="button" onClick={cancel}>取消执行</Button>
        ) : null}
      </Panel>
      {run.results.map((result) => (
        <Panel key={result.id}>
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <span className="text-sm text-stone-500">{result.caseCode} · v{result.caseVersion} · {result.caseType === "API" ? "接口" : "手工"}</span>
              <h3 className="font-medium">{result.title}</h3>
            </div>
            <div className="flex items-center gap-3">
              <span className="text-xs text-stone-500">{result.durationMs === null ? "—" : `${result.durationMs} ms`}</span>
              <Badge value={result.status}>{resultStatusLabel[result.status]}</Badge>
            </div>
          </div>
          {result.errorMessage ? <p className="mt-2 text-sm text-red-700">{result.errorMessage}</p> : null}
          {result.outputSummary ? <pre className="mt-3 max-h-40 overflow-auto whitespace-pre-wrap rounded bg-stone-50 p-3 text-xs">{result.outputSummary}</pre> : null}
          <details className="mt-3">
            <summary className="cursor-pointer text-sm text-[#0e6b4f]">日志</summary>
            <pre className="mt-2 max-h-64 overflow-auto whitespace-pre-wrap rounded bg-[#1c2430] p-3 text-xs text-stone-100">{result.log || "暂无日志"}</pre>
          </details>
          {result.artifacts.length > 0 ? (
            <div className="mt-3 flex gap-3 text-sm">
              {result.artifacts.map((artifact) => (
                <a key={artifact.id} className="text-[#0e6b4f]" href={`/api/projects/${projectId}/runs/${runId}/results/${result.id}/artifacts/${artifact.id}`}>
                  下载{artifact.filename}
                </a>
              ))}
            </div>
          ) : null}
          {result.caseType === "MANUAL" && result.status !== "QUEUED" && result.status !== "RUNNING" ? (
            <div className="mt-3 space-y-2">
              <TextArea placeholder="记录人工测试结论" value={note[result.id] || ""} onChange={(event) => setNote({ ...note, [result.id]: event.target.value })} />
              <div className="flex gap-2">
                <Button type="button" onClick={() => saveManual(result.id, "PASSED")}>记为通过</Button>
                <Button type="button" variant="danger" onClick={() => saveManual(result.id, "FAILED")}>记为失败</Button>
              </div>
            </div>
          ) : null}
        </Panel>
      ))}
    </div>
    </PageFrame>
  );
}
