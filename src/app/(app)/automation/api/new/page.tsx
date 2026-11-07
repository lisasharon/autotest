"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useMemo, useState } from "react";
import { Alert, Button, Field, Select, TextInput } from "@/components/ui";
import { PageFrame } from "@/components/page-frame";
import { api } from "@/lib/client";

type Project = { id: string; name: string; key: string };
type Environment = { id: string; name: string; baseUrl: string; automationEnabled: boolean; runnable: boolean; reason: string };
type CaseRow = {
  id: string;
  code: string;
  title: string;
  selectable: boolean;
  reason: string;
  method: string;
  path: string;
  timeoutMs: number | null;
  assertions: string[];
};
type Catalog = { projects: Project[]; targetsEnabled: number; environments: Environment[]; cases: CaseRow[] };

export default function NewApiTaskPage() {
  const router = useRouter();
  const [catalog, setCatalog] = useState<Catalog | null>(null);
  const [projectId, setProjectId] = useState("");
  const [environmentId, setEnvironmentId] = useState("");
  const [title, setTitle] = useState("接口自动化任务");
  const [selected, setSelected] = useState<string[]>([]);
  const [error, setError] = useState("");
  const [pending, setPending] = useState(false);

  useEffect(() => {
    let ignore = false;
    void api<Catalog>("/api/automation/tasks?catalog=1")
      .then((data) => {
        if (ignore) return;
        setProjectId((current) => current || data.projects[0]?.id || "");
        setCatalog((current) => current && (current.cases.length > 0 || current.environments.length > 0) ? current : data);
      })
      .catch((err) => {
        if (!ignore) setError(err.message);
      });
    return () => {
      ignore = true;
    };
  }, []);

  useEffect(() => {
    if (!projectId) return;
    let ignore = false;
    setEnvironmentId("");
    setSelected([]);
    void api<Catalog>(`/api/automation/tasks?catalog=1&projectId=${projectId}`)
      .then((data) => {
        if (!ignore) setCatalog(data);
      })
      .catch((err) => {
        if (!ignore) setError(err.message);
      });
    return () => {
      ignore = true;
    };
  }, [projectId]);

  const environment = catalog?.environments.find((item) => item.id === environmentId);
  const chosen = useMemo(
    () => (catalog?.cases || []).filter((item) => selected.includes(item.id) && item.selectable),
    [catalog, selected],
  );
  const blockedReason = !catalog
    ? ""
    : catalog.targetsEnabled === 0
      ? "平台管理员还没有启用任何可执行地址"
      : !environment
        ? "请选择测试环境"
        : !environment.runnable
          ? environment.reason
          : chosen.length === 0
            ? "请至少选择一条可执行的接口用例"
            : "";

  function toggle(id: string) {
    setSelected((current) => current.includes(id) ? current.filter((item) => item !== id) : [...current, id]);
  }

  async function execute() {
    if (blockedReason || pending) return;
    setPending(true);
    setError("");
    try {
      const created = await api<{ item: { id: string } }>("/api/automation/tasks", {
        method: "POST",
        body: JSON.stringify({ projectId, environmentId, caseIds: chosen.map((item) => item.id), title }),
      });
      router.push(`/automation/api/${created.item.id}`);
    } catch (err) {
      setError(err instanceof Error ? err.message : "创建失败");
      setPending(false);
    }
  }

  return (
    <PageFrame
      header={(
        <>
          <div>
            <Link href="/automation/api" className="text-sm text-[#4f46e5]">返回任务列表</Link>
            <h1 className="mt-1 text-xl font-semibold">新建接口任务</h1>
            <p className="mt-1 text-sm text-slate-500">执行只访问管理员已启用的环境。普通用户不能填写任意 URL。服务端和 Worker 都会再次校验域名。遇到验证码、OTP 或风控时会暂停，不会绕过。</p>
          </div>
          {error ? <Alert>{error}</Alert> : null}
        </>
      )}
    >
      {!catalog ? <p className="text-sm text-slate-500">正在加载项目和用例…</p> : (
        <>
          <section className="grid gap-3 rounded-xl border border-[#e6e9f2] bg-white p-4 shadow-sm md:grid-cols-3">
            <Field label="任务名称"><TextInput value={title} onChange={(event) => setTitle(event.target.value)} /></Field>
            <Field label="项目">
              <Select value={projectId} onChange={(event) => setProjectId(event.target.value)}>
                {catalog.projects.length === 0 ? <option value="">没有可访问的项目</option> : null}
                {catalog.projects.map((item) => <option key={item.id} value={item.id}>{item.name}</option>)}
              </Select>
            </Field>
            <Field label="环境">
              <Select value={environmentId} onChange={(event) => setEnvironmentId(event.target.value)}>
                <option value="">请选择</option>
                {catalog.environments.map((item) => (
                  <option key={item.id} value={item.id}>{item.name}{item.runnable ? "" : " · 不可执行"}</option>
                ))}
              </Select>
            </Field>
          </section>
          {environment ? (
            <p className={`text-sm ${environment.runnable ? "text-emerald-700" : "text-amber-700"}`}>
              {environment.baseUrl} · {environment.runnable ? "管理员已启用，可以执行" : environment.reason}
            </p>
          ) : null}
          <section className="rounded-xl border border-[#e6e9f2] bg-white shadow-sm">
            <div className="border-b border-[#e6e9f2] px-4 py-3">
              <div className="text-sm font-medium">选择已有接口用例</div>
              <p className="mt-1 text-xs text-slate-500">只列出当前项目里类型为「接口」、状态为「有效」的用例。用例库中的手工用例、界面用例和草稿不会出现在这里。</p>
            </div>
            {catalog.cases.length === 0 ? <p className="p-4 text-sm text-slate-500">这个项目没有有效的接口用例。</p> : (
              <table className="w-full min-w-[760px] text-left text-sm">
                <thead className="bg-[#f8f9fd] text-xs text-slate-500">
                  <tr>
                    <th className="px-4 py-2 font-medium"></th>
                    <th className="px-3 py-2 font-medium">用例</th>
                    <th className="px-3 py-2 font-medium">方法</th>
                    <th className="px-3 py-2 font-medium">路径</th>
                    <th className="px-3 py-2 font-medium">说明</th>
                  </tr>
                </thead>
                <tbody>
                  {catalog.cases.map((item) => (
                    <tr key={item.id} className="border-t border-[#f1f3f8]">
                      <td className="px-4 py-2.5">
                        <input type="checkbox" disabled={!item.selectable} checked={selected.includes(item.id)} onChange={() => toggle(item.id)} />
                      </td>
                      <td className="px-3 py-2.5">
                        <div className="font-medium">{item.code}</div>
                        <div className="text-xs text-slate-400">{item.title}</div>
                      </td>
                      <td className="px-3 py-2.5">{item.method || "—"}</td>
                      <td className="px-3 py-2.5 font-mono text-xs">{item.path || "—"}</td>
                      <td className="px-3 py-2.5 text-xs text-slate-500">{item.selectable ? item.assertions.join("、") : item.reason}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
          </section>
          <section className="rounded-xl border border-[#e6e9f2] bg-white p-4 shadow-sm">
            <h2 className="font-medium">执行计划</h2>
            {chosen.length === 0 ? <p className="mt-2 text-sm text-slate-500">勾选用例后，这里显示将要请求的方法和路径。</p> : (
              <table className="mt-3 w-full text-left text-sm">
                <thead className="text-xs text-slate-500">
                  <tr><th className="pb-2 font-medium">顺序</th><th className="pb-2 font-medium">用例</th><th className="pb-2 font-medium">请求</th><th className="pb-2 font-medium">超时</th><th className="pb-2 font-medium">断言</th></tr>
                </thead>
                <tbody>
                  {chosen.map((item, index) => (
                    <tr key={item.id} className="border-t border-[#f1f3f8]">
                      <td className="py-2">{index + 1}</td>
                      <td className="py-2">{item.code} {item.title}</td>
                      <td className="py-2 font-mono text-xs">{item.method} {item.path}</td>
                      <td className="py-2">{item.timeoutMs ?? "—"} ms</td>
                      <td className="py-2 text-xs text-slate-500">{item.assertions.join("、") || "无"}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
            <div className="mt-4 flex items-center gap-3">
              <Button type="button" disabled={Boolean(blockedReason) || pending} onClick={execute}>{pending ? "正在创建…" : "执行"}</Button>
              {blockedReason ? <span className="text-sm text-amber-700">{blockedReason}</span> : <span className="text-sm text-slate-500">创建后立即返回，由 Worker 在后台执行。</span>}
            </div>
          </section>
        </>
      )}
    </PageFrame>
  );
}
