"use client";

import { PageFrame } from "@/components/page-frame";
import Link from "next/link";
import { useEffect, useState } from "react";
import { useSearchParams } from "next/navigation";
import { Suspense } from "react";
import { Alert, Badge, Button, Pagination, Select } from "@/components/ui";
import { api } from "@/lib/client";
import { formatTime, requestStatusLabel } from "@/lib/labels";

const filters = [
  { id: "", label: "全部" },
  { id: "SUBMITTED", label: "待测试" },
  { id: "IN_TESTING", label: "测试中" },
  { id: "PASSED", label: "已通过" },
  { id: "RELEASED", label: "已发布" },
  { id: "REJECTED", label: "已驳回" },
] as const;

type Row = {
  id: string;
  code: string;
  title: string;
  version: string;
  status: keyof typeof requestStatusLabel;
  updatedAt: string;
  project: { id: string; name: string; key: string };
  owner: { id: string; name: string };
  _count: { cases: number; runs: number };
};

type Payload = {
  items: Row[];
  total: number;
  page: number;
  pageSize: number;
  counts: Record<string, number>;
  projects: Array<{ id: string; name: string }>;
  owners: Array<{ id: string; name: string }>;
};

function RequestBoard() {
  const params = useSearchParams();
  const [status, setStatus] = useState(params.get("status") || "");
  const [projectId, setProjectId] = useState("");
  const [ownerId, setOwnerId] = useState("");
  const [q, setQ] = useState("");
  const [page, setPage] = useState(1);
  const [data, setData] = useState<Payload | null>(null);
  const [error, setError] = useState("");

  async function load(next: { status?: string; projectId?: string; ownerId?: string; q?: string; page?: number }) {
    const query = {
      status: next.status ?? status,
      projectId: next.projectId ?? projectId,
      ownerId: next.ownerId ?? ownerId,
      q: next.q ?? q,
      page: next.page ?? page,
    };
    setError("");
    try {
      const result = await api<Payload>(
        `/api/workspace/requests?q=${encodeURIComponent(query.q)}&status=${query.status}&projectId=${query.projectId}&ownerId=${query.ownerId}&page=${query.page}&pageSize=20`,
      );
      setData(result);
    } catch (err) {
      setError(err instanceof Error ? err.message : "加载失败");
    }
  }

  useEffect(() => {
    void load({ status: params.get("status") || "", page: 1 });
  }, []);

  return (
    <PageFrame
      header={(
        <>
      <div>
        <p className="mb-3 rounded-md border border-amber-200 bg-amber-50 px-3 py-2 text-sm text-amber-950">提测单已退出日常导航。历史数据仍可从这条旧地址查看，新的测试请使用用例库、执行记录和测试报告。缺陷流程在 Jira。</p>
        <h1 className="text-xl font-semibold">历史提测单</h1>
        <p className="mt-1 text-sm text-slate-500">汇总当前账号可访问项目中的提测单。</p>
      </div>
      {error ? <Alert>{error}</Alert> : null}
      <div className="flex flex-wrap gap-2">
        {filters.map((item) => {
          const count = item.id
            ? data?.counts[item.id] || 0
            : data
              ? Object.values(data.counts).reduce((sum, value) => sum + value, 0)
              : undefined;
          const active = status === item.id;
          return (
            <button
              key={item.id || "all"}
              type="button"
              className={`rounded-full px-3 py-1.5 text-sm ${active ? "bg-[#ecebff] text-[#4338ca]" : "bg-white text-slate-600 ring-1 ring-[#e6e9f2]"}`}
              onClick={() => {
                setStatus(item.id);
                setPage(1);
                void load({ status: item.id, page: 1 });
              }}
            >
              {item.label}{count === undefined ? "" : ` ${count}`}
            </button>
          );
        })}
      </div>
      <form
        className="flex flex-wrap gap-2 rounded-xl border border-[#e6e9f2] bg-white p-3"
        onSubmit={(event) => {
          event.preventDefault();
          setPage(1);
          void load({ page: 1 });
        }}
      >
        <Select className="w-auto min-w-40" value={projectId} onChange={(event) => setProjectId(event.target.value)}>
          <option value="">全部项目</option>
          {data?.projects.map((project) => <option key={project.id} value={project.id}>{project.name}</option>)}
        </Select>
        <Select className="w-auto min-w-40" value={ownerId} onChange={(event) => setOwnerId(event.target.value)}>
          <option value="">全部负责人</option>
          {data?.owners.map((owner) => <option key={owner.id} value={owner.id}>{owner.name}</option>)}
        </Select>
        <input className="w-full max-w-xs rounded-md border border-[#d9d0c2] px-3 py-2 text-sm" placeholder="搜索编号、标题或版本" value={q} onChange={(event) => setQ(event.target.value)} />
        <Button type="submit" variant="secondary">筛选</Button>
      </form>
        </>
      )}
      footer={data ? <Pagination page={data.page} pageSize={data.pageSize} total={data.total} onPage={(next) => { setPage(next); void load({ page: next }); }} /> : null}
    >
      <section className="rounded-xl border border-[#e6e9f2] bg-white shadow-sm">
        {!data ? <p className="p-4 text-sm text-slate-500">正在加载提测单…</p> : data.items.length === 0 ? (
          <p className="p-4 text-sm text-slate-500">没有符合条件的提测单。</p>
        ) : (
          <table className="w-full min-w-[860px] text-left text-sm">
            <thead className="bg-[#f8f9fd] text-xs text-slate-500">
              <tr>
                <th className="px-4 py-2 font-medium">提测单</th>
                <th className="px-3 py-2 font-medium">项目</th>
                <th className="px-3 py-2 font-medium">版本</th>
                <th className="px-3 py-2 font-medium">负责人</th>
                <th className="px-3 py-2 font-medium">状态</th>
                <th className="px-3 py-2 font-medium">用例</th>
                <th className="px-3 py-2 font-medium">更新</th>
              </tr>
            </thead>
            <tbody>
              {data.items.map((item) => (
                <tr key={item.id} className="border-t border-[#f1f3f8]">
                  <td className="px-4 py-2.5">
                    <Link href={`/projects/${item.project.id}/requests/${item.id}`} className="font-medium text-[#4338ca]">{item.code}</Link>
                    <div className="max-w-md truncate text-xs text-slate-400">{item.title}</div>
                  </td>
                  <td className="px-3 py-2.5">{item.project.name}</td>
                  <td className="px-3 py-2.5">{item.version}</td>
                  <td className="px-3 py-2.5">{item.owner.name}</td>
                  <td className="px-3 py-2.5"><Badge value={item.status}>{requestStatusLabel[item.status]}</Badge></td>
                  <td className="px-3 py-2.5">{item._count.cases}</td>
                  <td className="px-3 py-2.5 text-xs text-slate-500">{formatTime(item.updatedAt)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </section>
    </PageFrame>
  );
}

export default function Page() {
  return (
    <Suspense fallback={<p className="text-sm text-slate-500">正在加载提测单…</p>}>
      <RequestBoard />
    </Suspense>
  );
}
