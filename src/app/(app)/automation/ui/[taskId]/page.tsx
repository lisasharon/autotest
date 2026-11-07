"use client";

import { PageFrame } from "@/components/page-frame";
import Link from "next/link";
import { useParams } from "next/navigation";
import { useEffect, useState } from "react";
import { Alert, Badge } from "@/components/ui";
import { api } from "@/lib/client";
import { resultStatusLabel, runStatusLabel } from "@/lib/labels";

type Report = {
  item: {
    id: string;
    title: string;
    status: keyof typeof runStatusLabel;
    demo?: boolean;
    project: { id: string; name: string; isSeed?: boolean };
    environment: { name: string; baseUrl: string };
    results: Array<{
      id: string;
      caseCode: string;
      title: string;
      status: keyof typeof resultStatusLabel;
      durationMs: number | null;
      errorMessage: string | null;
      log: string | null;
      outputSummary: string | null;
      artifacts?: Array<{ id: string; filename: string; contentType: string }>;
    }>;
  };
};

export default function UiTaskPage() {
  const { taskId } = useParams<{ taskId: string }>();
  const [data, setData] = useState<Report | null>(null);
  const [error, setError] = useState("");
  useEffect(() => {
    let timer = 0;
    let stopped = false;
    async function load() {
      try {
        const next = await api<Report>(`/api/automation/ui/${taskId}`);
        if (stopped) return;
        setData(next);
        if (next.item.status === "QUEUED" || next.item.status === "RUNNING") timer = window.setTimeout(() => void load(), 2000);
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
  return (
    <PageFrame
      header={(
        <>
      <Link href="/automation/ui" className="text-sm text-[#4f46e5]">返回 UI 任务</Link>
      <div className="flex flex-wrap items-center gap-2">
        <h1 className="text-xl font-semibold">{item.title}</h1>
        <Badge value={item.status}>{runStatusLabel[item.status]}</Badge>
        {item.demo || item.project.isSeed ? <span className="rounded bg-amber-100 px-2 py-0.5 text-xs text-amber-900">演示数据</span> : null}
      </div>
      <p className="text-sm text-slate-500">{item.project.name} · {item.environment.name} · {item.environment.baseUrl}</p>
        </>
      )}
    >
      <div className="space-y-4">
      {item.results.map((result) => (
        <section key={result.id} className="space-y-3 rounded-xl border border-[#e6e9f2] bg-white p-4 shadow-sm">
          <div className="flex items-center gap-2">
            <span className="font-medium">{result.caseCode} {result.title}</span>
            <Badge value={result.status}>{resultStatusLabel[result.status]}</Badge>
            <span className="text-xs text-slate-400">{result.durationMs === null ? "" : `${result.durationMs} ms`}</span>
          </div>
          {result.errorMessage ? <Alert>{result.errorMessage}</Alert> : null}
          {result.outputSummary ? <pre className="whitespace-pre-wrap text-xs text-slate-500">{result.outputSummary}</pre> : null}
          {result.log ? <pre className="max-h-48 overflow-auto whitespace-pre-wrap text-xs text-slate-400">{result.log}</pre> : null}
          <div className="flex flex-wrap gap-4">
            {(result.artifacts || []).map((file) => {
              const href = `/api/projects/${item.project.id}/runs/${item.id}/results/${result.id}/artifacts/${file.id}`;
              return file.contentType.startsWith("image/") ? (
                <img key={file.id} src={href} alt={file.filename} className="max-h-64 rounded border border-[#e6e9f2]" />
              ) : (
                <a key={file.id} className="text-sm text-[#4f46e5]" href={href}>{file.filename}</a>
              );
            })}
          </div>
        </section>
      ))}
    </div>
    </PageFrame>
  );
}
