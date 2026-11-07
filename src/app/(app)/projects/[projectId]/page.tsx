"use client";

import { PageFrame } from "@/components/page-frame";
import Link from "next/link";
import { useParams } from "next/navigation";
import { useEffect, useState } from "react";
import { Alert, Badge, Empty, Panel } from "@/components/ui";
import { api } from "@/lib/client";
import { formatTime, runStatusLabel } from "@/lib/labels";

type Overview = {
  item: {
    description: string;
    _count: { members: number; environments: number; cases: number; requests: number; runs: number };
  };
  role: string;
  recentRuns: Array<{
    id: string;
    status: keyof typeof runStatusLabel;
    createdAt: string;
    source?: "REQUEST" | "AUTOMATION";
    title?: string;
    testRequest: { code: string; title: string } | null;
    environment: { name: string };
    startedBy: { name: string };
  }>;
};

export default function ProjectOverviewPage() {
  const { projectId } = useParams<{ projectId: string }>();
  const [data, setData] = useState<Overview | null>(null);
  const [error, setError] = useState("");

  useEffect(() => {
    void api<Overview>(`/api/projects/${projectId}`).then(setData).catch((err) => setError(err.message));
  }, [projectId]);

  if (error) return <Alert>{error}</Alert>;
  if (!data) return <p className="text-sm text-stone-500">正在加载项目…</p>;
  const counts = [
    ["成员", data.item._count.members],
    ["环境", data.item._count.environments],
    ["用例", data.item._count.cases],
    ["执行", data.item._count.runs],
  ];
  return (
    <PageFrame>
    <div className="space-y-4">
      <p className="text-sm text-stone-600">{data.item.description || "这个项目还没有说明。"}</p>
      <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
        {counts.map(([label, value]) => (
          <Panel key={label}>
            <div className="text-xs text-stone-500">{label}</div>
            <div className="mt-1 text-2xl font-semibold">{value}</div>
          </Panel>
        ))}
      </div>
      <Panel>
        <h2 className="font-semibold">最近执行</h2>
        <div className="mt-3">
          {data.recentRuns.length === 0 ? <Empty>还没有执行记录。可以从接口自动化发起执行，或先维护手工用例。</Empty> : (
            <table className="w-full text-left text-sm">
              <thead className="text-stone-500">
                <tr><th className="py-2">执行</th><th>环境</th><th>发起人</th><th>状态</th><th>时间</th></tr>
              </thead>
              <tbody>
                {data.recentRuns.map((run) => (
                  <tr key={run.id} className="border-t border-[#f0e9de]">
                    <td className="py-2"><Link className="text-[#0e6b4f]" href={run.source === "AUTOMATION" ? `/automation/api/${run.id}` : `/projects/${projectId}/runs/${run.id}`}>{run.testRequest ? `${run.testRequest.code} ${run.testRequest.title}` : run.title || "接口任务"}</Link></td>
                    <td>{run.environment.name}</td>
                    <td>{run.startedBy.name}</td>
                    <td><Badge value={run.status}>{runStatusLabel[run.status]}</Badge></td>
                    <td>{formatTime(run.createdAt)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </div>
      </Panel>
    </div>
    </PageFrame>
  );
}
