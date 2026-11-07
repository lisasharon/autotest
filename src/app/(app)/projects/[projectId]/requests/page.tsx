"use client";

import { PageFrame } from "@/components/page-frame";
import Link from "next/link";
import { useParams } from "next/navigation";
import { useEffect, useState } from "react";
import { Alert, Badge, Button, Empty, Pagination, Panel, Select, TextInput } from "@/components/ui";
import { api } from "@/lib/client";
import { formatTime, requestStatusLabel } from "@/lib/labels";

type RequestItem = {
  id: string;
  code: string;
  title: string;
  version: string;
  status: keyof typeof requestStatusLabel;
  updatedAt: string;
  owner: { name: string };
  _count: { cases: number; runs: number };
};

export default function RequestsPage() {
  const { projectId } = useParams<{ projectId: string }>();
  const [q, setQ] = useState("");
  const [status, setStatus] = useState("");
  const [page, setPage] = useState(1);
  const [total, setTotal] = useState(0);
  const [items, setItems] = useState<RequestItem[]>([]);
  const [error, setError] = useState("");

  async function load(nextPage = page, nextStatus = status, nextQ = q) {
    try {
      const data = await api<{ items: RequestItem[]; total: number }>(
        `/api/projects/${projectId}/requests?q=${encodeURIComponent(nextQ)}&status=${nextStatus}&page=${nextPage}`,
      );
      setItems(data.items);
      setTotal(data.total);
      setError("");
    } catch (err) {
      setError(err instanceof Error ? err.message : "加载失败");
    }
  }

  useEffect(() => { void load(1, "", ""); }, [projectId]);

  return (
    <PageFrame
      header={(
        <>
      <div className="flex items-center justify-between">
        <h2 className="text-lg font-semibold">提测单</h2>
        <Link href={`/projects/${projectId}/requests/new`}><Button type="button">新建提测单</Button></Link>
      </div>
      {error ? <Alert>{error}</Alert> : null}
      <form className="grid gap-2 md:grid-cols-[1fr_180px_auto]" onSubmit={(event) => { event.preventDefault(); setPage(1); void load(1); }}>
        <TextInput placeholder="搜索编号、标题或版本" value={q} onChange={(event) => setQ(event.target.value)} />
        <Select value={status} onChange={(event) => { setStatus(event.target.value); setPage(1); void load(1, event.target.value, q); }}>
          <option value="">全部状态</option>
          {Object.entries(requestStatusLabel).map(([value, label]) => <option key={value} value={value}>{label}</option>)}
        </Select>
        <Button variant="secondary" type="submit">搜索</Button>
      </form>
        </>
      )}
      footer={<Pagination page={page} pageSize={20} total={total} onPage={(next) => { setPage(next); void load(next); }} />}
    >
      <Panel>
        {items.length === 0 ? <Empty>没有匹配的提测单。</Empty> : (
          <table className="w-full text-left text-sm">
            <thead className="text-stone-500"><tr><th className="py-2">编号</th><th>标题</th><th>版本</th><th>负责人</th><th>用例</th><th>状态</th><th>更新时间</th></tr></thead>
            <tbody>
              {items.map((item) => (
                <tr key={item.id} className="border-t border-[#f0e9de]">
                  <td className="py-2"><Link className="text-[#0e6b4f]" href={`/projects/${projectId}/requests/${item.id}`}>{item.code}</Link></td>
                  <td>{item.title}</td>
                  <td>{item.version}</td>
                  <td>{item.owner.name}</td>
                  <td>{item._count.cases}</td>
                  <td><Badge value={item.status}>{requestStatusLabel[item.status]}</Badge></td>
                  <td>{formatTime(item.updatedAt)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </Panel>
    </PageFrame>
  );
}
