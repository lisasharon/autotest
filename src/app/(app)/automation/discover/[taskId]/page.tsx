"use client";

import Link from "next/link";
import { useParams } from "next/navigation";
import { useEffect, useRef, useState } from "react";
import { PageFrame } from "@/components/page-frame";
import { Alert, Badge } from "@/components/ui";
import { api } from "@/lib/client";
import { reportHeadline } from "@/lib/discovery-report";
import { formatTime, runStatusLabel } from "@/lib/labels";

const classLabel: Record<string, string> = {
  OBSERVED_READ_CANDIDATE: "已观察，未确认只读",
  OBSERVED_MUTATION: "观察到的写请求",
  INFERRED: "静态代码推测",
  UNKNOWN: "语义未知",
  APPROVED_READ_ONLY: "已确认只读",
};

type Finding = {
  id: string;
  method: string;
  path: string;
  queryNames: string[];
  sourcePage: string;
  requestType: string;
  statusCode: number | null;
  responseContentType: string;
  durationMs: number | null;
  schemaSummary: unknown;
  classification: string;
  hostNote: string;
  firstSeenAt: string;
};
type Summary = {
  pagesVisited?: number;
  pagesSkipped?: number;
  requests?: number;
  observedTotal?: number;
  staticFiltered?: number;
  displayed?: number;
  fetchCount?: number | null;
  phase?: string;
  emptyReason?: string;
  notice?: string;
  omitted?: string;
  limits?: { maxPages: number; maxDepth: number; maxDurationMs: number };
  externalHosts?: Array<{ host: string; note: string }>;
  byMethod?: Record<string, number>;
  byType?: Record<string, number>;
  byStatus?: Record<string, number>;
  byHost?: Record<string, number>;
};
type Report = {
  item: {
    id: string;
    status: keyof typeof runStatusLabel;
    demo?: boolean;
    errorMessage: string | null;
    project: { id: string; name: string };
    environment: { id: string; name: string };
    summary: Summary | null;
    pages: Array<{ id: string; path: string; visited: boolean; reason: string }>;
    findings: Finding[];
  };
};

const ACTIVE = new Set(["QUEUED", "RUNNING"]);

export default function DiscoveryReportPage() {
  const params = useParams<{ taskId: string }>();
  const [report, setReport] = useState<Report | null>(null);
  const [reportState, setReportState] = useState<"loading" | "ready" | "error">("loading");
  const [reportError, setReportError] = useState("");
  const [actionError, setActionError] = useState("");
  const [checkId, setCheckId] = useState("");
  const statusRef = useRef("");

  async function load(initial = false) {
    if (initial) setReportState("loading");
    try {
      const data = await api<Report>(`/api/discovery/tasks/${params.taskId}`);
      setReport(data);
      setReportState("ready");
      setReportError("");
      statusRef.current = data.item.status;
    } catch (err) {
      setReportState("error");
      setReportError(err instanceof Error ? err.message : "报告读取失败");
    }
  }

  useEffect(() => {
    let stop = false;
    void load(true);
    const timer = setInterval(() => {
      if (stop || (statusRef.current && !ACTIVE.has(statusRef.current))) return;
      void load(false);
    }, 2000);
    return () => {
      stop = true;
      clearInterval(timer);
    };
  }, [params.taskId]);

  const item = report?.item;
  const summary = item?.summary;
  const headline = reportHeadline({ reportState: report && reportState === "loading" ? "ready" : reportState, taskStatus: item?.status });
  const approved = item?.findings.filter((finding) => finding.classification === "APPROVED_READ_ONLY").map((finding) => finding.id) || [];
  const terminal = item ? !ACTIVE.has(item.status) : false;

  async function approve(id: string) {
    setActionError("");
    try {
      await api(`/api/discovery/findings/${id}/approve`, { method: "POST" });
      await load(false);
    } catch (err) {
      setActionError(err instanceof Error ? err.message : "确认失败");
    }
  }

  async function readCheck() {
    if (!item || approved.length === 0) return;
    setActionError("");
    try {
      const created = await api<{ item: { id: string } }>("/api/read-checks", {
        method: "POST",
        body: JSON.stringify({ projectId: item.project.id, environmentId: item.environment.id, findingIds: approved }),
      });
      setCheckId(created.item.id);
    } catch (err) {
      setActionError(err instanceof Error ? err.message : "检查失败");
    }
  }

  return (
    <PageFrame
      header={(
        <>
          <div className="flex flex-wrap items-end justify-between gap-3">
            <div>
              <h1 className="text-xl font-semibold">接口发现报告</h1>
              <p className="mt-1 text-sm text-slate-500">请求记录只来自 Worker 里的未登录浏览器，不是当前这个平台页面发出的请求。</p>
            </div>
            <div className="flex gap-3 text-sm">
              <a className="text-[#4338ca]" href={`/api/discovery/tasks/${params.taskId}/export?format=json`}>导出 JSON</a>
              <a className="text-[#4338ca]" href={`/api/discovery/tasks/${params.taskId}/export?format=csv`}>导出 CSV</a>
              <Link className="text-[#4338ca]" href="/automation/discover">返回</Link>
            </div>
          </div>
          {reportState === "loading" && !report ? <ReportSkeleton /> : null}
          {reportState === "error" ? (
            <Alert>
              <span>报告读取失败：{reportError}</span>
              <button className="ml-3 underline" onClick={() => void load(!report)} type="button">重试加载</button>
            </Alert>
          ) : null}
          {actionError ? <Alert>{actionError}</Alert> : null}
          {item?.demo ? <p className="text-sm text-amber-700">本地 Mock / 演示数据。这个结果不是 Betbus。</p> : <p className="text-sm text-slate-500">沙箱环境任务。历史记录不会被这次修复覆盖。</p>}
        </>
      )}
    >
      <div className="space-y-4">
        {item ? (
          <>
            <section className="rounded-xl border border-[#e6e9f2] bg-white p-4 text-sm">
              <div className="flex flex-wrap items-center gap-3">
                <p>任务状态 <Badge value={item.status}>{runStatusLabel[item.status]}</Badge></p>
                <p className="text-slate-500">{headline.kind === "running" ? "任务仍在执行，报告已读取。" : terminal ? `${headline.text}。报告读取状态与任务状态是分开的。` : "报告已读取。"}</p>
              </div>
              <div className="mt-3 grid gap-3 md:grid-cols-4">
                <p>环境 {item.environment.name}{item.demo ? " · 本地 Mock" : " · 沙箱环境"}</p>
                <p>阶段 {summary?.phase || "—"}</p>
                <p>已打开 {summary?.pagesVisited ?? item.pages.filter((page) => page.visited).length} 页，跳过 {summary?.pagesSkipped ?? item.pages.filter((page) => !page.visited).length} 页</p>
                <p>观察到 {summary?.observedTotal ?? item.findings.length} 条，展示 {summary?.displayed ?? item.findings.length} 条，静态资源过滤 {summary?.staticFiltered ?? 0} 条</p>
              </div>
              {summary?.fetchCount != null ? <p className="mt-2 text-slate-600">其中 Fetch/XHR {summary.fetchCount} 条。GET 和 HEAD 只表示观察到，没有当成只读接口。</p> : null}
              {summary?.emptyReason ? <Alert tone="info">{summary.emptyReason}{summary.notice ? `。${summary.notice}` : ""}</Alert> : summary?.notice ? <p className="mt-2 text-slate-600">{summary.notice}</p> : null}
              {item.errorMessage ? <Alert>{item.errorMessage}</Alert> : null}
            </section>
            <Counts summary={summary} />
            <p className="text-xs text-slate-500">范围上限：页面 {summary?.limits?.maxPages ?? "-"}，深度 {summary?.limits?.maxDepth ?? "-"}，时长 {summary?.limits?.maxDurationMs ?? "-"} ms。{summary?.omitted}</p>
            <section className="rounded-xl border border-[#e6e9f2] bg-white p-4 text-sm">
              <h2 className="font-medium">页面</h2>
              <ul className="mt-2 space-y-1">
                {item.pages.length === 0 ? <li>没有页面记录。</li> : item.pages.map((page) => <li key={page.id}>{page.visited ? "已打开" : "跳过"} {page.path} {page.reason}</li>)}
              </ul>
              <h2 className="mt-4 font-medium">待管理员确认的其他域名</h2>
              <ul className="mt-2 space-y-1">
                {(summary?.externalHosts || []).length === 0 ? <li>没有发现其他域名。</li> : summary?.externalHosts?.map((host) => <li key={host.host}>{host.host} · {host.note}</li>)}
              </ul>
            </section>
            <section className="rounded-xl border border-[#e6e9f2] bg-white">
              <div className="flex items-center justify-between p-4">
                <h2 className="font-medium">接口清单</h2>
                <button className="rounded-md bg-[#4f46e5] px-3 py-2 text-sm text-white disabled:opacity-50" disabled={approved.length === 0} onClick={() => void readCheck()} type="button">检查已确认的只读接口</button>
              </div>
              {checkId ? <p className="px-4 pb-2 text-sm"><Link className="text-[#4338ca]" href={`/automation/discover/${params.taskId}?check=${checkId}`}>只读检查已创建：{checkId}</Link></p> : null}
              <div className="pane-scroll">
                <table className="w-full min-w-[1100px] text-left text-sm">
                  <thead className="bg-[#f8f9fd] text-xs text-slate-500"><tr><th className="px-4 py-2">方法</th><th className="px-3 py-2">路径</th><th className="px-3 py-2">参数名</th><th className="px-3 py-2">类型</th><th className="px-3 py-2">状态</th><th className="px-3 py-2">Content-Type</th><th className="px-3 py-2">耗时</th><th className="px-3 py-2">来源页面</th><th className="px-3 py-2">观察时间</th><th className="px-3 py-2">分类</th><th className="px-3 py-2">操作</th></tr></thead>
                  <tbody>
                    {item.findings.length === 0 ? <tr><td className="px-4 py-3 text-slate-500" colSpan={11}>没有可展示的目标站点请求。</td></tr> : item.findings.map((finding) => (
                      <tr key={finding.id} className="border-t border-[#f1f3f8]">
                        <td className="px-4 py-2">{finding.method}</td>
                        <td className="px-3 py-2">{finding.path}</td>
                        <td className="px-3 py-2">{finding.queryNames.join(", ") || "-"}</td>
                        <td className="px-3 py-2">{finding.requestType || "-"}</td>
                        <td className="px-3 py-2">{finding.statusCode ?? "-"}</td>
                        <td className="px-3 py-2">{finding.responseContentType || "-"}</td>
                        <td className="px-3 py-2">{finding.durationMs ?? "-"}</td>
                        <td className="px-3 py-2">{finding.sourcePage || "-"}</td>
                        <td className="px-3 py-2">{formatTime(finding.firstSeenAt)}</td>
                        <td className="px-3 py-2">{classLabel[finding.classification] || finding.classification}<p className="text-xs text-slate-500">{finding.hostNote}</p><p className="text-xs text-slate-400">{schemaText(finding.schemaSummary)}</p></td>
                        <td className="px-3 py-2">{finding.classification === "OBSERVED_READ_CANDIDATE" ? <button className="text-[#4338ca]" onClick={() => void approve(finding.id)} type="button">确认只读</button> : "只记录"}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </section>
          </>
        ) : null}
        <CheckPanel checkId={checkId} />
      </div>
    </PageFrame>
  );
}

function Counts({ summary }: { summary: Summary | null | undefined }) {
  const groups = [
    ["方法", summary?.byMethod],
    ["类型", summary?.byType],
    ["状态", summary?.byStatus],
    ["域名", summary?.byHost],
  ] as const;
  if (!groups.some(([, value]) => value && Object.keys(value).length > 0)) return null;
  return (
    <section className="grid gap-3 md:grid-cols-4">
      {groups.map(([label, value]) => (
        <div key={label} className="rounded-xl border border-[#e6e9f2] bg-white p-4 text-sm">
          <h2 className="font-medium">{label}</h2>
          <ul className="mt-2 space-y-1 text-slate-600">
            {Object.entries(value || {}).map(([key, count]) => <li key={key}>{key} · {count}</li>)}
          </ul>
        </div>
      ))}
    </section>
  );
}

function schemaText(value: unknown) {
  if (value == null || value === "") return "";
  if (value === "未生成摘要") return "未生成摘要";
  try {
    return `结构 ${JSON.stringify(value).slice(0, 160)}`;
  } catch {
    return "未生成摘要";
  }
}

function ReportSkeleton() {
  return (
    <div className="rounded-xl border border-[#e6e9f2] bg-white p-4" role="status">
      <p className="text-sm text-slate-500">正在读取报告</p>
      <div className="mt-3 h-3 w-2/3 animate-pulse rounded bg-slate-200" />
      <div className="mt-2 h-3 w-1/2 animate-pulse rounded bg-slate-100" />
    </div>
  );
}

function CheckPanel({ checkId }: { checkId: string }) {
  const [item, setItem] = useState<{ status?: string; results?: { label?: string; omitted?: string; endpoints?: Array<{ method?: string; path?: string; called?: boolean; statusCode?: number; error?: string }> } } | null>(null);
  const [state, setState] = useState<"idle" | "loading" | "ready" | "error">("idle");
  useEffect(() => {
    if (!checkId) return;
    let stop = false;
    const load = async (initial: boolean) => {
      if (initial) setState("loading");
      try {
        const data = await api<{ item: NonNullable<typeof item> }>(`/api/read-checks/${checkId}`);
        if (stop) return;
        setItem(data.item);
        setState("ready");
      } catch {
        if (!stop) setState("error");
      }
    };
    void load(true);
    const timer = setInterval(() => {
      if (item?.status && !ACTIVE.has(item.status)) return;
      void load(false);
    }, 2000);
    return () => {
      stop = true;
      clearInterval(timer);
    };
  }, [checkId]);
  if (!checkId) return null;
  if (state === "loading" && !item) return <p className="text-sm text-slate-500">正在读取只读检查。</p>;
  if (state === "error" && !item) return <Alert>只读检查读取失败。</Alert>;
  if (!item) return null;
  return (
    <section className="rounded-xl border border-[#e6e9f2] bg-white p-4 text-sm">
      <h2 className="font-medium">{item.results?.label || "未登录、只读检查"} · {item.status}</h2>
      <p className="mt-1 text-xs text-slate-500">{item.results?.omitted}</p>
      <ul className="mt-2 space-y-1">
        {(item.results?.endpoints || []).map((endpoint) => <li key={`${endpoint.method}${endpoint.path}`}>{endpoint.method} {endpoint.path} · {endpoint.called ? `已调用 ${endpoint.statusCode ?? ""}` : "未调用"} {endpoint.error}</li>)}
      </ul>
    </section>
  );
}
