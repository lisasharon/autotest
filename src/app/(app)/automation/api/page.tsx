"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import { ExecuteDialog } from "@/components/execute-dialog";
import { PageFrame } from "@/components/page-frame";
import { Alert, Badge, Button, Pagination } from "@/components/ui";
import { api } from "@/lib/client";
import { formatTime, runStatusLabel } from "@/lib/labels";

type Task = {
  id: string;
  title: string;
  status: keyof typeof runStatusLabel;
  createdAt: string;
  project: { id: string; name: string; isSeed?: boolean };
  demo?: boolean;
  environment: { name: string };
  startedBy: { name: string };
  counts: { total: number; passed: number; failed: number; skipped: number; pending: number };
};

export default function ApiTasksPage() {
  const [items, setItems] = useState<Task[] | null>(null);
  const [total, setTotal] = useState(0);
  const [page, setPage] = useState(1);
  const [error, setError] = useState("");
  const [rerunId, setRerunId] = useState("");
  const [revision, setRevision] = useState(0);
  const [pendingDelete, setPendingDelete] = useState<Task | null>(null);
  const [deleting, setDeleting] = useState(false);
  const [deleteError, setDeleteError] = useState("");

  useEffect(() => {
    let stopped = false;
    void api<{ items: Task[]; total: number }>(`/api/automation/tasks?page=${page}&pageSize=20`)
      .then((data) => {
        if (stopped) return;
        setItems(data.items);
        setTotal(data.total);
      })
      .catch((err) => {
        if (!stopped) setError(err instanceof Error ? err.message : "加载失败");
      });
    return () => {
      stopped = true;
    };
  }, [page, revision]);

  async function confirmDelete() {
    if (!pendingDelete || deleting) return;
    setDeleting(true);
    setDeleteError("");
    try {
      await api(`/api/automation/tasks/${pendingDelete.id}`, { method: "DELETE" });
      const nextPage = items && items.length === 1 && page > 1 ? page - 1 : page;
      setPendingDelete(null);
      if (nextPage !== page) setPage(nextPage);
      else setRevision((value) => value + 1);
    } catch (err) {
      setDeleteError(err instanceof Error ? err.message : "删除失败，请稍后重试");
    } finally {
      setDeleting(false);
    }
  }

  return (
    <PageFrame
      header={(
        <>
          <div className="flex flex-wrap items-end justify-between gap-3">
            <div>
              <h1 className="text-xl font-semibold">接口自动化任务</h1>
              <p className="mt-1 text-sm text-slate-500">任务只访问管理员已启用的本地或沙箱环境。沙箱写操作还要有接口契约、专用测试账号和模拟数据。生产环境不能执行。</p>
            </div>
            <div className="flex items-center gap-3 text-sm">
              <Link href="/automation/discover" className="inline-flex items-center rounded-md border border-[#d5d8e8] bg-white px-3 py-2 font-medium text-[#4338ca]">未登录接口发现</Link>
              <Link href="/automation/api/new" className="inline-flex items-center rounded-md bg-[#4f46e5] px-3 py-2 font-medium text-white">新建任务</Link>
            </div>
          </div>
          {error ? <Alert>{error}</Alert> : null}
        </>
      )}
      footer={items && total > 20 ? <Pagination page={page} pageSize={20} total={total} onPage={setPage} /> : null}
    >
      <section className="rounded-xl border border-[#e6e9f2] bg-white shadow-sm">
        {!items ? <p className="p-4 text-sm text-slate-500">正在加载任务…</p> : items.length === 0 ? (
          <p className="p-4 text-sm text-slate-500">还没有接口自动化任务。可以先配置本地 mock，再新建一条任务。</p>
        ) : (
          <table className="w-full min-w-[860px] text-left text-sm">
            <thead className="bg-[#f8f9fd] text-xs text-slate-500">
              <tr>
                <th className="px-4 py-2 font-medium">任务</th>
                <th className="px-3 py-2 font-medium">项目</th>
                <th className="px-3 py-2 font-medium">环境</th>
                <th className="px-3 py-2 font-medium">结果</th>
                <th className="px-3 py-2 font-medium">发起人</th>
                <th className="px-3 py-2 font-medium">状态</th>
                <th className="px-3 py-2 font-medium">时间</th>
                <th className="px-3 py-2 font-medium">操作</th>
              </tr>
            </thead>
            <tbody>
              {items.map((item) => (
                <tr key={item.id} className="border-t border-[#f1f3f8]">
                  <td className="px-4 py-2.5">
                    <Link className="font-medium text-[#4338ca]" href={`/automation/api/${item.id}`}>{item.title}</Link>
                  </td>
                  <td className="px-3 py-2.5">{item.project.name}{item.demo || item.project.isSeed ? <span className="ml-1 text-[10px] text-amber-700">演示数据</span> : null}</td>
                  <td className="px-3 py-2.5">{item.environment.name}</td>
                  <td className="px-3 py-2.5 text-xs text-slate-500">通过 {item.counts.passed} · 失败 {item.counts.failed} · 未执行 {item.counts.pending}</td>
                  <td className="px-3 py-2.5">{item.startedBy.name}</td>
                  <td className="px-3 py-2.5"><Badge value={item.status}>{runStatusLabel[item.status]}</Badge></td>
                  <td className="px-3 py-2.5 text-xs text-slate-500">{formatTime(item.createdAt)}</td>
                  <td className="px-3 py-2.5">
                    <div className="flex items-center gap-2">
                      <button type="button" className="rounded-md border border-[#d5d8e8] bg-white px-2 py-1 text-xs font-medium text-[#4338ca]" onClick={() => setRerunId(item.id)}>复制并执行</button>
                      <button
                        type="button"
                        className="rounded-md border border-red-200 bg-white px-2 py-1 text-xs font-medium text-red-700 hover:bg-red-50"
                        onClick={() => { setDeleteError(""); setPendingDelete(item); }}
                      >删除</button>
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </section>
      <ExecuteDialog open={Boolean(rerunId)} taskId={rerunId} onClose={() => setRerunId("")} />
      {pendingDelete ? (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/40 p-4" onMouseDown={(event) => { if (event.target === event.currentTarget && !deleting) setPendingDelete(null); }}>
          <section role="dialog" aria-modal="true" aria-labelledby="delete-task-title" className="w-full max-w-md rounded-xl border border-[#e6e9f2] bg-white p-5 shadow-xl">
            <h2 id="delete-task-title" className="text-lg font-semibold text-slate-900">确认删除接口任务</h2>
            <p className="mt-2 text-sm text-slate-600">确定删除 <span className="font-medium text-slate-900">{pendingDelete.title}</span> 吗？任务结果和已保存的响应会一起删除，此操作无法撤销。</p>
            {deleteError ? <div className="mt-3"><Alert>{deleteError}</Alert></div> : null}
            <div className="mt-5 flex justify-end gap-2">
              <Button type="button" variant="secondary" disabled={deleting} onClick={() => setPendingDelete(null)}>取消</Button>
              <Button type="button" variant="danger" disabled={deleting} onClick={() => void confirmDelete()}>{deleting ? "正在删除…" : "确认删除"}</Button>
            </div>
          </section>
        </div>
      ) : null}
    </PageFrame>
  );
}
