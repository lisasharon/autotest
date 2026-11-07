"use client";

import { PageFrame } from "@/components/page-frame";
import Link from "next/link";
import { useParams } from "next/navigation";
import { useEffect, useState, type FormEvent } from "react";
import { ExecuteDialog } from "@/components/execute-dialog";
import { ResponseDrawer } from "@/components/response-drawer";
import { Alert, Badge, Button, Field, TextInput } from "@/components/ui";
import { api } from "@/lib/client";
import { formatTime, resultStatusLabel, runStatusLabel } from "@/lib/labels";

type Assertion = { type?: string; ok?: boolean; message?: string };
type Report = {
  item: {
    id: string;
    title: string;
    status: keyof typeof runStatusLabel;
    createdAt: string;
    startedAt: string | null;
    finishedAt: string | null;
    elapsedMs: number;
    errorMessage: string | null;
    project: { id: string; name: string; isSeed?: boolean };
    demo?: boolean;
    jiraKey?: string;
    jiraUrl?: string;
    jiraNote?: string;
    environment: { name: string; baseUrl: string };
    sourceRun: { id: string; title: string } | null;
    startedBy: { name: string };
    counts: { total: number; passed: number; failed: number; skipped: number; pending: number };
    results: Array<{
      id: string;
      caseCode: string;
      title: string;
      status: keyof typeof resultStatusLabel;
      statusCode: number | null;
      durationMs: number | null;
      errorMessage: string | null;
      assertions: Assertion[] | null;
      outputSummary: string | null;
      responseMeta: { complete?: boolean; truncated?: boolean; storedChars?: number; originalChars?: number | null } | null;
      hasBody?: boolean;
      log: string | null;
      artifacts?: Array<{ id: string; filename: string; contentType: string }>;
    }>;
  };
};

function elapsed(ms: number) {
  if (ms < 1000) return `${ms} ms`;
  return `${(ms / 1000).toFixed(1)} 秒`;
}

export default function ApiTaskReportPage() {
  const { taskId } = useParams<{ taskId: string }>();
  const [data, setData] = useState<Report | null>(null);
  const [error, setError] = useState("");
  const [rerunOpen, setRerunOpen] = useState(false);
  const [responseId, setResponseId] = useState("");

  useEffect(() => {
    let timer = 0;
    let stopped = false;
    async function load() {
      try {
        const next = await api<Report>(`/api/automation/tasks/${taskId}`);
        if (stopped) return;
        setData(next);
        if (next.item.status === "QUEUED" || next.item.status === "RUNNING") {
          timer = window.setTimeout(() => void load(), 2000);
        }
      } catch (err) {
        if (!stopped) setError(err instanceof Error ? err.message : "加载失败");
      }
    }
    void load();
    return () => {
      stopped = true;
      window.clearTimeout(timer);
    };
  }, [taskId]);

  if (error) return <Alert>{error}</Alert>;
  if (!data) return <p className="text-sm text-slate-500">正在加载报告…</p>;
  const item = data.item;
  const cards = [
    ["通过", item.counts.passed, "text-emerald-600"],
    ["失败", item.counts.failed, "text-red-600"],
    ["跳过", item.counts.skipped, "text-amber-600"],
    ["未执行", item.counts.pending, "text-slate-500"],
  ];
  return (
    <PageFrame
      header={(
      <div>
        <Link href="/automation/api" className="text-sm text-[#4f46e5]">返回任务列表</Link>
        <div className="mt-1 flex flex-wrap items-center gap-3">
          <h1 className="text-xl font-semibold">{item.title}</h1>
          <Badge value={item.status}>{runStatusLabel[item.status]}</Badge>
          {item.demo || item.project.isSeed ? <span className="rounded bg-amber-100 px-2 py-0.5 text-xs text-amber-900">演示数据</span> : null}
          <button type="button" className="rounded-md bg-[#4f46e5] px-3 py-2 text-sm font-medium text-white" onClick={() => setRerunOpen(true)}>再次执行</button>
        </div>
        {item.sourceRun ? (
          <p className="mt-1 text-sm text-slate-500">来源任务：<Link className="text-[#4338ca]" href={`/automation/api/${item.sourceRun.id}`}>{item.sourceRun.title}</Link></p>
        ) : null}
        <p className="mt-1 text-sm text-slate-500">
          {item.project.name} · {item.environment.name} · {item.environment.baseUrl} · {item.startedBy.name}
          {item.startedAt ? ` · 开始 ${formatTime(item.startedAt)}` : ""}
        </p>
      </div>
      )}
    >
      <div className="space-y-4">
      <section className="grid gap-3 md:grid-cols-5">
        <article className="rounded-xl border border-[#e6e9f2] bg-white p-4 shadow-sm">
          <div className="text-xs text-slate-500">执行时间</div>
          <div className="mt-1 text-2xl font-semibold text-[#312e81]">{item.startedAt ? elapsed(item.elapsedMs) : "—"}</div>
        </article>
        {cards.map(([label, value, tone]) => (
          <article key={label} className="rounded-xl border border-[#e6e9f2] bg-white p-4 shadow-sm">
            <div className="text-xs text-slate-500">{label}</div>
            <div className={`mt-1 text-2xl font-semibold ${tone}`}>{value}</div>
          </article>
        ))}
      </section>
      {item.errorMessage ? <Alert>{item.errorMessage}</Alert> : null}
      <p className="text-xs text-slate-400">响应里的 Token、密码、Cookie 和支付信息会脱敏。只有管理员启用且已备齐的沙箱可以执行写操作。</p>
      <section className="rounded-xl border border-[#e6e9f2] bg-white shadow-sm">
        <table className="w-full min-w-[1100px] text-left text-sm">
          <thead className="bg-[#f8f9fd] text-xs text-slate-500">
            <tr>
              <th className="px-4 py-2 font-medium">用例</th>
              <th className="px-3 py-2 font-medium">状态</th>
              <th className="px-3 py-2 font-medium">状态码</th>
              <th className="px-3 py-2 font-medium">耗时</th>
              <th className="px-3 py-2 font-medium">断言</th>
              <th className="w-[36%] px-3 py-2 font-medium">响应摘要</th>
              <th className="w-[36%] px-3 py-2 font-medium">执行日志</th>
            </tr>
          </thead>
          <tbody>
            {item.results.map((result) => (
              <tr key={result.id} className="border-t border-[#f1f3f8] align-top">
                <td className="px-4 py-2.5">
                  <div className="font-medium">{result.caseCode}</div>
                  <div className="text-xs text-slate-400">{result.title}</div>
                </td>
                <td className="px-3 py-2.5"><Badge value={result.status}>{result.status === "QUEUED" ? "未执行" : resultStatusLabel[result.status]}</Badge></td>
                <td className="px-3 py-2.5">{result.statusCode ?? "—"}</td>
                <td className="px-3 py-2.5">{result.durationMs === null ? "—" : `${result.durationMs} ms`}</td>
                <td className="px-3 py-2.5 text-xs text-slate-600">
                  <AssertionGroups assertions={result.assertions} />
                </td>
                <td className="w-[36%] px-3 py-2.5 align-top text-xs text-slate-500">
                  <pre className="max-h-40 overflow-auto whitespace-pre-wrap rounded bg-[#f8f9fd] p-2 font-mono text-[11px]">{result.outputSummary || "—"}</pre>
                  {result.hasBody || result.outputSummary ? (
                    <button type="button" className="mt-2 rounded-md bg-[#4f46e5] px-2 py-1 text-xs font-medium text-white" onClick={() => setResponseId(result.id)}>查看完整响应</button>
                  ) : null}
                </td>
                <td className="w-[36%] px-3 py-2.5 align-top text-xs text-slate-500">
                  {result.errorMessage ? <div className="mb-1 text-red-700">{result.errorMessage}</div> : null}
                  <pre className="max-h-40 overflow-auto whitespace-pre-wrap text-[11px] text-slate-400">{result.log || "—"}</pre>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </section>
      <JiraBox projectId={item.project.id} runId={item.id} jiraKey={item.jiraKey || ""} jiraUrl={item.jiraUrl || ""} jiraNote={item.jiraNote || ""} />
      <ExecuteDialog open={rerunOpen} taskId={item.id} onClose={() => setRerunOpen(false)} />
      <ResponseDrawer
        open={Boolean(responseId)}
        taskId={item.id}
        resultId={responseId}
        caseCode={item.results.find((result) => result.id === responseId)?.caseCode || ""}
        onClose={() => setResponseId("")}
      />
    </div>
    </PageFrame>
  );
}

function AssertionGroups({ assertions }: { assertions: Assertion[] | null }) {
  const rows = Array.isArray(assertions) ? assertions : [];
  const http = rows.filter((item) => item.type === "status");
  const business = rows.filter((item) => item.type !== "status");
  if (rows.length === 0) return <span>未配置断言</span>;
  return (
    <div className="space-y-2">
      <div>
        <div className="text-[11px] text-slate-400">HTTP 状态</div>
        {http.length === 0 ? <div>未单独断言</div> : http.map((item, index) => (
          <div key={`http-${index}`} className={item.ok ? "text-emerald-700" : "text-red-700"}>{item.message}</div>
        ))}
      </div>
      <div>
        <div className="text-[11px] text-slate-400">业务断言</div>
        {business.length === 0 ? <div className="text-amber-700">未配置。通过只表示 HTTP 状态符合期望。</div> : business.map((item, index) => (
          <div key={`biz-${index}`} className={item.ok ? "text-emerald-700" : "text-red-700"}>{item.message}</div>
        ))}
      </div>
    </div>
  );
}

function JiraBox({ projectId, runId, jiraKey, jiraUrl, jiraNote }: { projectId: string; runId: string; jiraKey: string; jiraUrl: string; jiraNote: string }) {
  const [key, setKey] = useState(jiraKey);
  const [url, setUrl] = useState(jiraUrl);
  const [note, setNote] = useState(jiraNote);
  const [message, setMessage] = useState("");
  async function save(event: FormEvent) {
    event.preventDefault();
    setMessage("");
    try {
      await api(`/api/projects/${projectId}/runs/${runId}`, { method: "PATCH", body: JSON.stringify({ jiraKey: key, jiraUrl: url, jiraNote: note }) });
      setMessage("已保存 Jira 引用");
    } catch (err) {
      setMessage(err instanceof Error ? err.message : "保存失败");
    }
  }
  return (
    <form className="grid gap-3 rounded-xl border border-[#e6e9f2] bg-white p-4 shadow-sm md:grid-cols-3" onSubmit={save}>
      <Field label="Jira issue key"><TextInput value={key} onChange={(event) => setKey(event.target.value)} placeholder="QA-123" /></Field>
      <Field label="链接"><TextInput value={url} onChange={(event) => setUrl(event.target.value)} placeholder="https://jira.example/browse/QA-123" /></Field>
      <Field label="说明"><TextInput value={note} onChange={(event) => setNote(event.target.value)} /></Field>
      <div className="md:col-span-3 flex items-center gap-3">
        <Button type="submit">保存引用</Button>
        <span className="text-xs text-slate-500">{message || "只记录外部 issue，不创建缺陷，也不调用 Jira。"}</span>
      </div>
    </form>
  );
}
