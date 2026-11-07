"use client";

import { useRouter } from "next/navigation";
import { useEffect, useMemo, useState } from "react";
import { Select } from "@/components/ui";
import { api } from "@/lib/client";

type Environment = { id: string; name: string; baseUrl: string; runnable: boolean; reason: string };
type RerunCase = {
  id: string;
  code: string;
  title: string;
  previousStatus: string;
  executable: boolean;
  changed: boolean;
  reason: string;
};
type Preview = {
  source: { id: string; title: string; project: { id: string; name: string }; environmentId: string };
  title: string;
  environments: Environment[];
  cases: RerunCase[];
  failedCount: number;
};
type Catalog = { projects: Array<{ id: string; name: string }>; environments: Environment[] };

export function ExecuteDialog({
  open,
  onClose,
  taskId,
  projectId,
  cases,
}: {
  open: boolean;
  onClose: () => void;
  taskId?: string;
  projectId?: string;
  cases?: Array<{ id: string; code: string; title: string }>;
}) {
  const router = useRouter();
  const [preview, setPreview] = useState<Preview | null>(null);
  const [catalog, setCatalog] = useState<Catalog | null>(null);
  const [scope, setScope] = useState<"all" | "failed">("all");
  const [environmentId, setEnvironmentId] = useState("");
  const [title, setTitle] = useState("");
  const [error, setError] = useState("");
  const [pending, setPending] = useState(false);
  const [loading, setLoading] = useState(false);
  const caseKey = (cases || []).map((item) => `${item.id}:${item.code}:${item.title}`).join("|");

  useEffect(() => {
    if (!open) return;
    let ignore = false;
    setError("");
    setPending(false);
    setScope("all");
    setPreview(null);
    setCatalog(null);
    setLoading(true);
    const request = taskId
      ? api<Preview>(`/api/automation/tasks/${taskId}/rerun`)
      : api<Catalog>(`/api/automation/tasks?catalog=1&projectId=${projectId || ""}`);
    void request
      .then((data) => {
        if (ignore) return;
        if (taskId) {
          const next = data as Preview;
          setPreview(next);
          setTitle(next.title);
          const current = next.environments.find((item) => item.id === next.source.environmentId);
          setEnvironmentId(current?.runnable ? current.id : next.environments.find((item) => item.runnable)?.id || "");
        } else {
          const next = data as Catalog;
          setCatalog(next);
          const first = cases?.[0];
          setTitle(cases?.length === 1 && first ? `${first.code} ${first.title}`.slice(0, 120) : "接口自动化任务");
          setEnvironmentId(next.environments.find((item) => item.runnable)?.id || "");
        }
      })
      .catch((err) => {
        if (!ignore) setError(err instanceof Error ? err.message : "加载失败");
      })
      .finally(() => {
        if (!ignore) setLoading(false);
      });
    return () => {
      ignore = true;
    };
  }, [open, taskId, projectId, caseKey]);

  useEffect(() => {
    if (!open) return;
    function onKey(event: KeyboardEvent) {
      if (event.key === "Escape" && !pending) onClose();
    }
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [open, pending, onClose]);

  const environments = preview?.environments || catalog?.environments || [];
  const environment = environments.find((item) => item.id === environmentId);
  const original = preview?.environments.find((item) => item.id === preview.source.environmentId);
  const pool = useMemo(() => {
    if (!preview) return (cases || []).map((item) => ({ ...item, executable: true, changed: false, reason: "", previousStatus: "" }));
    return scope === "failed" ? preview.cases.filter((item) => item.previousStatus === "FAILED") : preview.cases;
  }, [preview, cases, scope]);
  const chosen = pool.filter((item) => item.executable);
  const skipped = pool.filter((item) => !item.executable);
  const projectName = preview?.source.project.name || catalog?.projects.find((item) => item.id === projectId)?.name || "";
  const blocked = !environment?.runnable
    ? (environment ? environment.reason : "请选择已获准执行的环境")
    : chosen.length === 0
      ? "没有可执行的用例"
      : "";

  async function confirm() {
    if (pending || blocked || loading) return;
    setPending(true);
    setError("");
    try {
      const created = await api<{ item: { id: string } }>("/api/automation/tasks", {
        method: "POST",
        body: JSON.stringify({
          projectId: preview?.source.project.id || projectId,
          environmentId,
          caseIds: chosen.map((item) => item.id),
          title,
          sourceRunId: taskId || undefined,
        }),
      });
      onClose();
      router.push(`/automation/api/${created.item.id}`);
    } catch (err) {
      setError(err instanceof Error ? err.message : "创建失败");
      setPending(false);
    }
  }

  if (!open) return null;
  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-4" onClick={() => { if (!pending) onClose(); }}>
      <div role="dialog" aria-modal="true" aria-labelledby="execute-dialog-title" className="max-h-[90vh] w-full max-w-lg overflow-auto rounded-xl border border-[#e6e9f2] bg-white p-5 shadow-lg" onClick={(event) => event.stopPropagation()}>
        <h2 id="execute-dialog-title" className="text-lg font-semibold">{taskId ? "再次执行" : "执行接口用例"}</h2>
        <p className="mt-1 text-sm text-slate-500">确认后会新建一条任务。原报告保持不变，执行内容取对应用例的当前版本。</p>
        {loading ? <p className="mt-4 text-sm text-slate-500">正在准备执行摘要…</p> : null}
        {error ? <p className="mt-3 rounded-md border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-800">{error}</p> : null}
        {!loading && (preview || catalog) ? (
          <div className="mt-4 space-y-3 text-sm">
            <label className="block">
              <span className="text-slate-500">任务名称</span>
              <input className="mt-1 w-full rounded-md border border-[#e6e9f2] px-3 py-2" value={title} onChange={(event) => setTitle(event.target.value)} />
            </label>
            {preview ? (
              <fieldset className="space-y-1">
                <legend className="text-slate-500">执行范围</legend>
                <label className="flex items-center gap-2"><input type="radio" checked={scope === "all"} onChange={() => setScope("all")} />执行全部用例</label>
                <label className={`flex items-center gap-2 ${preview.failedCount === 0 ? "text-slate-400" : ""}`}>
                  <input type="radio" checked={scope === "failed"} disabled={preview.failedCount === 0} onChange={() => setScope("failed")} />
                  仅重跑失败用例{preview.failedCount === 0 ? "（这次报告没有失败用例）" : `（${preview.failedCount} 条）`}
                </label>
              </fieldset>
            ) : null}
            <label className="block">
              <span className="text-slate-500">环境</span>
              <Select className="mt-1 w-full" value={environmentId} onChange={(event) => setEnvironmentId(event.target.value)}>
                <option value="">请选择</option>
                {environments.map((item) => (
                  <option key={item.id} value={item.id} disabled={!item.runnable}>{item.name}{item.runnable ? "" : " · 不可执行"}</option>
                ))}
              </Select>
            </label>
            {original && !original.runnable ? <p className="rounded-md bg-amber-50 px-3 py-2 text-amber-800">原环境当前不可执行：{original.reason}。请改选其他已获准环境。</p> : null}
            <div className="rounded-md bg-[#f8f9fd] px-3 py-2 text-slate-700">
              <div>项目：{projectName}</div>
              <div>环境地址：{environment?.baseUrl || "未选择"}</div>
              <div>用例数量：{chosen.length}</div>
              <div>用例编号：{chosen.map((item) => item.code).join("、") || "无"}</div>
            </div>
            {chosen.filter((item) => item.changed).map((item) => (
              <p key={item.id} className="rounded-md bg-amber-50 px-3 py-2 text-amber-800">{item.code}：{item.reason}</p>
            ))}
            {skipped.map((item) => (
              <p key={item.id} className="rounded-md bg-stone-100 px-3 py-2 text-stone-700">{item.code} 本次不执行：{item.reason}</p>
            ))}
            {blocked ? <p className="text-amber-700">{blocked}</p> : null}
          </div>
        ) : null}
        <div className="mt-4 flex justify-end gap-2">
          <button type="button" className="rounded-md border border-[#d5d8e8] bg-white px-3 py-2 text-sm" disabled={pending} onClick={onClose}>取消</button>
          <button type="button" className="rounded-md bg-[#4f46e5] px-3 py-2 text-sm font-medium text-white disabled:cursor-not-allowed disabled:opacity-50" disabled={pending || loading || Boolean(blocked)} onClick={() => void confirm()}>{pending ? "正在创建…" : "确认执行"}</button>
        </div>
      </div>
    </div>
  );
}
