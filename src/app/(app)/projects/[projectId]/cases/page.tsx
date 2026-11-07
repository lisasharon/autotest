"use client";

import Link from "next/link";
import { useParams } from "next/navigation";
import { useEffect, useState } from "react";
import { ExecuteDialog } from "@/components/execute-dialog";
import { PageFrame } from "@/components/page-frame";
import { Alert, Badge, Button, Empty, Pagination, Panel, Select, TextInput } from "@/components/ui";
import { api } from "@/lib/client";
import { caseStatusLabel, caseTypeLabel, priorityLabel } from "@/lib/labels";

type CaseItem = {
  id: string;
  code: string;
  title: string;
  module: string;
  type: keyof typeof caseTypeLabel;
  priority: keyof typeof priorityLabel;
  status: keyof typeof caseStatusLabel;
  version: number;
  maintainer: { name: string } | null;
};

export default function CasesPage() {
  const { projectId } = useParams<{ projectId: string }>();
  const [q, setQ] = useState("");
  const [status, setStatus] = useState("");
  const [page, setPage] = useState(1);
  const [total, setTotal] = useState(0);
  const [items, setItems] = useState<CaseItem[]>([]);
  const [error, setError] = useState("");
  const [executeCase, setExecuteCase] = useState<CaseItem | null>(null);
  const [canDelete, setCanDelete] = useState(false);
  const [deleteCase, setDeleteCase] = useState<CaseItem | null>(null);
  const [deleting, setDeleting] = useState(false);
  const [deleteError, setDeleteError] = useState("");

  async function load(nextPage = page, nextStatus = status, nextQ = q) {
    setError("");
    try {
      const data = await api<{ items: CaseItem[]; total: number }>(
        `/api/projects/${projectId}/cases?q=${encodeURIComponent(nextQ)}&status=${nextStatus}&page=${nextPage}`,
      );
      setItems(data.items);
      setTotal(data.total);
    } catch (err) {
      setError(err instanceof Error ? err.message : "加载失败");
    }
  }

  useEffect(() => {
    void load(1, "", "");
    void api<{ role: string }>(`/api/projects/${projectId}`)
      .then((data) => setCanDelete(data.role === "PROJECT_ADMIN" || data.role === "PLATFORM_ADMIN"))
      .catch(() => setCanDelete(false));
  }, [projectId]);

  async function confirmDelete() {
    if (!deleteCase || deleting) return;
    setDeleting(true);
    setDeleteError("");
    try {
      await api(`/api/projects/${projectId}/cases/${deleteCase.id}`, { method: "DELETE" });
      setDeleteCase(null);
      const nextPage = items.length === 1 && page > 1 ? page - 1 : page;
      setPage(nextPage);
      await load(nextPage, status, q);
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
          <div className="flex items-center justify-between gap-3">
            <h2 className="text-lg font-semibold">测试用例</h2>
            <div className="flex flex-wrap gap-2">
              <Link href={`/projects/${projectId}/cases/generate?source=prototype`}><Button type="button" variant="secondary">原型图链接</Button></Link>
              <Link href={`/projects/${projectId}/cases/generate?source=ui`}><Button type="button" variant="secondary">UI 图链接</Button></Link>
              <Link href={`/projects/${projectId}/cases/new`}><Button type="button">新建接口测试用例</Button></Link>
            </div>
          </div>
          {error ? <Alert>{error}</Alert> : null}
          <form className="grid gap-2 md:grid-cols-[1fr_180px_auto]" onSubmit={(event) => { event.preventDefault(); setPage(1); void load(1); }}>
            <TextInput placeholder="搜索编号、标题或模块" value={q} onChange={(event) => setQ(event.target.value)} />
            <Select value={status} onChange={(event) => { setStatus(event.target.value); setPage(1); void load(1, event.target.value, q); }}>
              <option value="">全部状态</option>
              <option value="DRAFT">草稿</option>
              <option value="ACTIVE">有效</option>
              <option value="DEPRECATED">废弃</option>
            </Select>
            <Button type="submit" variant="secondary">搜索</Button>
          </form>
        </>
      )}
    >
      <Panel>
        {items.length === 0 ? <Empty>没有匹配的用例。</Empty> : (
          <table className="w-full text-left text-sm">
            <thead className="text-stone-500"><tr><th className="py-2">编号</th><th>标题</th><th>模块</th><th>类型</th><th>优先级</th><th>状态</th><th>版本</th><th>维护人</th><th>操作</th></tr></thead>
            <tbody>
              {items.map((item) => (
                <tr key={item.id} className="border-t border-[#f0e9de]">
                  <td className="py-2"><Link className="text-[#0e6b4f]" href={`/projects/${projectId}/cases/${item.id}`}>{item.code}</Link></td>
                  <td>{item.title}</td>
                  <td>{item.module || "—"}</td>
                  <td>{caseTypeLabel[item.type]}</td>
                  <td><Badge value={item.priority}>{priorityLabel[item.priority]}</Badge></td>
                  <td><Badge value={item.status}>{caseStatusLabel[item.status]}</Badge></td>
                  <td>v{item.version}</td>
                  <td>{item.maintainer?.name || "—"}</td>
                  <td>
                    <div className="flex items-center gap-2">
                      {item.type === "API" ? (
                        <button type="button" className="rounded-md border border-[#d5d8e8] bg-white px-2 py-1 text-xs font-medium text-[#4338ca] disabled:cursor-not-allowed disabled:opacity-40" disabled={item.status !== "ACTIVE"} title={item.status === "ACTIVE" ? "选择环境后创建接口任务" : "只有有效的接口用例可以执行"} onClick={() => setExecuteCase(item)}>执行</button>
                      ) : null}
                      {canDelete ? (
                        <button
                          type="button"
                          className="rounded-md border border-red-200 bg-white px-2 py-1 text-xs font-medium text-red-700 hover:bg-red-50"
                          onClick={() => { setDeleteError(""); setDeleteCase(item); }}
                        >删除</button>
                      ) : null}
                      {item.type !== "API" && !canDelete ? "—" : null}
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
        <Pagination page={page} pageSize={20} total={total} onPage={(next) => { setPage(next); void load(next); }} />
      </Panel>
      <ExecuteDialog
        open={Boolean(executeCase)}
        projectId={projectId}
        cases={executeCase ? [{ id: executeCase.id, code: executeCase.code, title: executeCase.title }] : []}
        onClose={() => setExecuteCase(null)}
      />
      {deleteCase ? (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/40 p-4" onMouseDown={(event) => { if (event.target === event.currentTarget && !deleting) setDeleteCase(null); }}>
          <section role="dialog" aria-modal="true" aria-labelledby="delete-case-title" className="w-full max-w-md rounded-xl border border-[#e6e9f2] bg-white p-5 shadow-xl">
            <h2 id="delete-case-title" className="text-lg font-semibold text-slate-900">确认删除测试用例</h2>
            <p className="mt-2 text-sm text-slate-600">确定永久删除 <span className="font-medium text-slate-900">{deleteCase.code} · {deleteCase.title}</span> 吗？此操作无法撤销；已有执行报告会保留。</p>
            {deleteError ? <div className="mt-3"><Alert>{deleteError}</Alert></div> : null}
            <div className="mt-5 flex justify-end gap-2">
              <Button type="button" variant="secondary" disabled={deleting} onClick={() => setDeleteCase(null)}>取消</Button>
              <Button type="button" variant="danger" disabled={deleting} onClick={() => void confirmDelete()}>{deleting ? "正在删除…" : "确认删除"}</Button>
            </div>
          </section>
        </div>
      ) : null}
    </PageFrame>
  );
}
