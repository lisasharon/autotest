"use client";

import { PageFrame } from "@/components/page-frame";
import Link from "next/link";
import { useParams, useRouter } from "next/navigation";
import { useEffect, useState } from "react";
import { Alert, Badge, Button, Field, Select } from "@/components/ui";
import { api } from "@/lib/client";
import { caseTypeLabel, formatTime, priorityLabel, requestStatusLabel, resultStatusLabel, runStatusLabel } from "@/lib/labels";

type Detail = {
  item: {
    id: string;
    code: string;
    title: string;
    version: string;
    changeNotes: string;
    status: keyof typeof requestStatusLabel;
    owner: { name: string; email: string };
    cases: Array<{ testCase: { id: string; code: string; title: string; type: string; version: number; priority?: string } }>;
    runs: Array<{ id: string; status: keyof typeof runStatusLabel; createdAt: string }>;
  };
};

type Report = {
  summary: {
    total: number;
    passed: number;
    failed: number;
    skipped: number;
    pending: number;
    done: number;
    completion: number;
    adviseRelease: boolean;
    blockers: number;
  };
  rows: Array<{
    caseId: string;
    code: string;
    title: string;
    module: string;
    type: "API" | "MANUAL";
    priority: keyof typeof priorityLabel;
    status: keyof typeof resultStatusLabel;
    durationMs: number | null;
    errorMessage: string | null;
  }>;
  run: { id: string; status: string } | null;
};

const tabs = ["提测明细", "测试计划", "测试用例", "工具库", "测试进度", "Bug 进度", "测试报告", "遗留问题"] as const;

export default function RequestDetailPage() {
  const { projectId, requestId } = useParams<{ projectId: string; requestId: string }>();
  const router = useRouter();
  const [tab, setTab] = useState<(typeof tabs)[number]>("提测明细");
  const [data, setData] = useState<Detail | null>(null);
  const [report, setReport] = useState<Report | null>(null);
  const [role, setRole] = useState("");
  const [environments, setEnvironments] = useState<Array<{ id: string; name: string }>>([]);
  const [environmentId, setEnvironmentId] = useState("");
  const [error, setError] = useState("");
  const [pending, setPending] = useState(false);

  async function load() {
    const [detail, reportData, project] = await Promise.all([
      api<Detail>(`/api/projects/${projectId}/requests/${requestId}`),
      api<Report>(`/api/projects/${projectId}/requests/${requestId}/report`),
      api<{ role: string }>(`/api/projects/${projectId}`),
    ]);
    setData(detail);
    setReport(reportData);
    setRole(project.role);
  }

  useEffect(() => {
    void load().catch((err) => setError(err.message));
    void api<{ items: Array<{ id: string; name: string }> }>(`/api/projects/${projectId}/environments`).then((result) => {
      setEnvironments(result.items);
      setEnvironmentId(result.items[0]?.id || "");
    }).catch(() => undefined);
  }, [projectId, requestId]);

  async function updateStatus(status: "SUBMITTED" | "DRAFT" | "CANCELLED" | "RELEASED" | "REJECTED") {
    setError("");
    try {
      await api(`/api/projects/${projectId}/requests/${requestId}`, { method: "PATCH", body: JSON.stringify({ status }) });
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : "更新失败");
    }
  }

  async function start() {
    setError("");
    if (!environmentId) {
      setError("请选择测试环境");
      return;
    }
    setPending(true);
    try {
      const result = await api<{ item: { id: string } }>(`/api/projects/${projectId}/requests/${requestId}/runs`, {
        method: "POST",
        body: JSON.stringify({ environmentId }),
      });
      router.push(`/projects/${projectId}/runs/${result.item.id}`);
    } catch (err) {
      setError(err instanceof Error ? err.message : "发起失败");
      setPending(false);
    }
  }

  if (!data && !error) return <p className="text-sm text-slate-500">正在加载提测单…</p>;
  if (!data) return <Alert>{error}</Alert>;
  const item = data.item;
  const canManage = role === "PROJECT_ADMIN" || role === "PLATFORM_ADMIN";
  const leftovers = report?.rows.filter((row) => row.status === "FAILED" || row.status === "SKIPPED" || row.status === "QUEUED") ?? [];
  return (
    <PageFrame
      header={(
        <>
      {error ? <Alert>{error}</Alert> : null}
      <section className="rounded-xl border border-[#e6e9f2] bg-white p-4 shadow-sm">
        <div className="flex flex-wrap items-center gap-3">
          <Link href="/testing/requests" className="text-sm text-slate-500">返回</Link>
          <h2 className="text-lg font-semibold">{item.code}</h2>
          <span className="text-sm text-slate-500">{item.title}</span>
          <Badge value={item.status}>{requestStatusLabel[item.status]}</Badge>
        </div>
        <dl className="mt-3 grid gap-2 text-sm text-slate-600 sm:grid-cols-4">
          <div>版本 {item.version}</div>
          <div>负责人 {item.owner.name}</div>
          <div>用例 {item.cases.length}</div>
          <div>执行 {item.runs.length}</div>
        </dl>
        <div className="mt-4 flex gap-1 overflow-x-auto border-b border-[#eef0f6]">
          {tabs.map((name) => (
            <button
              key={name}
              type="button"
              className={`border-b-2 px-3 py-2 text-sm ${tab === name ? "border-[#4f46e5] font-medium text-[#4338ca]" : "border-transparent text-slate-500"}`}
              onClick={() => setTab(name)}
            >
              {name}
            </button>
          ))}
        </div>
      </section>
        </>
      )}
    >
      <div className="space-y-4">
      {tab === "提测明细" ? (
        <section className="space-y-4 rounded-xl border border-[#e6e9f2] bg-white p-4 shadow-sm">
          <p className="whitespace-pre-wrap text-sm text-slate-700">{item.changeNotes || "没有变更说明。"}</p>
          <div className="flex flex-wrap gap-2">
            {item.status === "DRAFT" ? <Button type="button" onClick={() => updateStatus("SUBMITTED")}>提交提测</Button> : null}
            {item.status === "SUBMITTED" ? <Button type="button" variant="secondary" onClick={() => updateStatus("DRAFT")}>退回草稿</Button> : null}
            {item.status !== "CANCELLED" && item.status !== "RELEASED" ? <Button type="button" variant="danger" onClick={() => updateStatus("CANCELLED")}>取消提测单</Button> : null}
            {canManage && item.status === "PASSED" ? <Button type="button" variant="secondary" onClick={() => updateStatus("RELEASED")}>标记已发布</Button> : null}
            {canManage && ["SUBMITTED", "IN_TESTING", "FAILED"].includes(item.status) ? <Button type="button" variant="danger" onClick={() => updateStatus("REJECTED")}>驳回</Button> : null}
          </div>
          <div className="grid gap-3 border-t border-[#f1f3f8] pt-4 md:grid-cols-[240px_auto] md:items-end">
            <Field label="测试环境">
              <Select value={environmentId} onChange={(event) => setEnvironmentId(event.target.value)}>
                {environments.map((environment) => <option key={environment.id} value={environment.id}>{environment.name}</option>)}
              </Select>
            </Field>
            <Button type="button" disabled={pending || item.status === "DRAFT" || item.status === "CANCELLED" || item.status === "REJECTED"} onClick={start}>
              {pending ? "正在入队…" : "开始执行"}
            </Button>
          </div>
          {item.status === "DRAFT" ? <p className="text-sm text-slate-500">草稿需要先提交，才能开始执行。</p> : null}
        </section>
      ) : null}

      {tab === "测试计划" || tab === "测试用例" ? (
        <section className="rounded-xl border border-[#e6e9f2] bg-white shadow-sm">
          <table className="w-full min-w-[640px] text-left text-sm">
            <thead className="bg-[#f8f9fd] text-xs text-slate-500">
              <tr>
                <th className="px-4 py-2 font-medium">编号</th>
                <th className="px-3 py-2 font-medium">标题</th>
                <th className="px-3 py-2 font-medium">类型</th>
                <th className="px-3 py-2 font-medium">版本</th>
              </tr>
            </thead>
            <tbody>
              {item.cases.map((link) => (
                <tr key={link.testCase.id} className="border-t border-[#f1f3f8]">
                  <td className="px-4 py-2"><Link className="text-[#4338ca]" href={`/projects/${projectId}/cases/${link.testCase.id}`}>{link.testCase.code}</Link></td>
                  <td className="px-3 py-2">{link.testCase.title}</td>
                  <td className="px-3 py-2">{link.testCase.type === "API" ? "接口" : "手工"}</td>
                  <td className="px-3 py-2">v{link.testCase.version}</td>
                </tr>
              ))}
            </tbody>
          </table>
          {tab === "测试计划" ? <p className="px-4 py-3 text-xs text-slate-400">当前计划就是本提测单关联的用例。调整关联只允许在草稿状态进行。</p> : null}
        </section>
      ) : null}

      {tab === "工具库" ? (
        <section className="rounded-xl border border-[#e6e9f2] bg-white p-6 shadow-sm">
          <div className="text-sm font-medium text-[#4f46e5]">建设中</div>
          <p className="mt-2 text-sm text-slate-600">还没有独立的测试工具库。接口用例的请求定义保存在用例本身。</p>
        </section>
      ) : null}

      {tab === "测试进度" ? (
        <section className="rounded-xl border border-[#e6e9f2] bg-white p-4 shadow-sm">
          {item.runs.length === 0 ? <p className="text-sm text-slate-500">还没有执行。</p> : (
            <ul className="divide-y divide-[#f1f3f8] text-sm">
              {item.runs.map((run) => (
                <li key={run.id} className="flex items-center justify-between py-2">
                  <Link className="text-[#4338ca]" href={`/projects/${projectId}/runs/${run.id}`}>{formatTime(run.createdAt)}</Link>
                  <Badge value={run.status}>{runStatusLabel[run.status]}</Badge>
                </li>
              ))}
            </ul>
          )}
        </section>
      ) : null}

      {tab === "Bug 进度" ? (
        <section className="rounded-xl border border-[#e6e9f2] bg-white p-6 shadow-sm">
          <div className="text-sm font-medium text-[#4f46e5]">建设中</div>
          <p className="mt-2 text-sm text-slate-600">没有缺陷单。失败和未完成的用例列在“遗留问题”。</p>
        </section>
      ) : null}

      {tab === "测试报告" && report ? <ReportPanel report={report} /> : null}
      {tab === "遗留问题" ? (
        <section className="rounded-xl border border-[#e6e9f2] bg-white shadow-sm">
          {leftovers.length === 0 ? <p className="p-4 text-sm text-slate-500">没有未通过或未执行的用例。</p> : (
            <ResultTable rows={leftovers} />
          )}
        </section>
      ) : null}
    </div>
    </PageFrame>
  );
}

function ReportPanel({ report }: { report: Report }) {
  const cards = [
    { label: "完成度", value: `${report.summary.completion}%`, hint: `${report.summary.done}/${report.summary.total} 已有结果` },
    { label: "通过", value: `${report.summary.passed} 条`, hint: "" },
    { label: "失败", value: `${report.summary.failed} 条`, hint: "" },
    { label: "跳过", value: `${report.summary.skipped} 条`, hint: "手工用例待补录时会计入" },
    { label: "未执行", value: `${report.summary.pending} 条`, hint: "" },
  ];
  return (
    <div className="space-y-4">
      <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-5">
        {cards.map((card) => (
          <div key={card.label} className="rounded-xl border border-[#e6e9f2] bg-white px-4 py-3 shadow-sm">
            <div className="text-xs text-slate-500">{card.label}</div>
            <div className="mt-1 text-xl font-semibold">{card.value}</div>
            {card.hint ? <div className="mt-1 text-xs text-slate-400">{card.hint}</div> : null}
          </div>
        ))}
      </div>
      <section className={`rounded-xl border px-4 py-3 text-sm ${report.summary.adviseRelease ? "border-emerald-200 bg-emerald-50 text-emerald-900" : "border-red-200 bg-red-50 text-red-800"}`}>
        <div className="font-semibold">{report.summary.adviseRelease ? "可以评估上线" : "不建议上线"}</div>
        <p className="mt-1">
          {report.summary.adviseRelease
            ? "最近一次执行没有失败或未执行用例，完成度达到 80%。"
            : `完成度 ${report.summary.completion}% ，失败 ${report.summary.failed} 条，未执行 ${report.summary.pending} 条。最终上线仍由业务确认。`}
        </p>
      </section>
      <section className="rounded-xl border border-[#e6e9f2] bg-white shadow-sm">
        <ResultTable rows={report.rows} />
      </section>
      {report.run ? <p className="text-xs text-slate-400">报告取最近一次执行。打开执行详情可以看日志和附件。</p> : <p className="text-xs text-slate-400">还没有执行，用例都算未执行。</p>}
    </div>
  );
}

function ResultTable({ rows }: { rows: Report["rows"] }) {
  return (
    <table className="w-full min-w-[760px] text-left text-sm">
      <thead className="bg-[#f8f9fd] text-xs text-slate-500">
        <tr>
          <th className="px-4 py-2 font-medium">编号</th>
          <th className="px-3 py-2 font-medium">模块</th>
          <th className="px-3 py-2 font-medium">用例</th>
          <th className="px-3 py-2 font-medium">类型</th>
          <th className="px-3 py-2 font-medium">优先级</th>
          <th className="px-3 py-2 font-medium">结果</th>
          <th className="px-3 py-2 font-medium">耗时</th>
        </tr>
      </thead>
      <tbody>
        {rows.map((row) => (
          <tr key={row.caseId} className="border-t border-[#f1f3f8]">
            <td className="px-4 py-2">{row.code}</td>
            <td className="px-3 py-2">{row.module || "—"}</td>
            <td className="px-3 py-2">{row.title}</td>
            <td className="px-3 py-2">{caseTypeLabel[row.type]}</td>
            <td className="px-3 py-2">{priorityLabel[row.priority]}</td>
            <td className="px-3 py-2"><Badge value={row.status}>{row.status === "QUEUED" ? "未执行" : resultStatusLabel[row.status]}</Badge></td>
            <td className="px-3 py-2">{row.durationMs === null ? "—" : `${row.durationMs} ms`}</td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}
