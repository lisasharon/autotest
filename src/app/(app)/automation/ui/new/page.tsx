"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useState } from "react";
import { PageFrame } from "@/components/page-frame";
import { Alert, Button, Field, Select, TextInput } from "@/components/ui";
import { api } from "@/lib/client";

type Project = { id: string; name: string; key: string };
type Environment = { id: string; name: string; runnable: boolean; reason: string; baseUrl: string };
type CaseRow = { id: string; code: string; title: string; selectable: boolean; path: string; reason: string };
type Catalog = { projects: Project[]; environments: Environment[]; cases: CaseRow[] };

export default function NewUiTaskPage() {
  const router = useRouter();
  const [catalog, setCatalog] = useState<Catalog | null>(null);
  const [projectId, setProjectId] = useState("");
  const [environmentId, setEnvironmentId] = useState("");
  const [caseId, setCaseId] = useState("");
  const [error, setError] = useState("");
  const [pending, setPending] = useState(false);

  useEffect(() => {
    let ignore = false;
    void api<Catalog>("/api/automation/tasks?catalog=1&kind=ui")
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
    setCaseId("");
    void api<Catalog>(`/api/automation/tasks?catalog=1&kind=ui&projectId=${projectId}`)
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
  const chosen = catalog?.cases.find((item) => item.id === caseId && item.selectable);
  const blocked = !environment?.runnable || !chosen;

  async function execute() {
    if (blocked || pending || !chosen) return;
    setPending(true);
    setError("");
    try {
      const created = await api<{ item: { id: string } }>("/api/automation/ui", {
        method: "POST",
        body: JSON.stringify({ projectId, environmentId, caseIds: [chosen.id], title: "本地页面冒烟" }),
      });
      router.push(`/automation/ui/${created.item.id}`);
    } catch (err) {
      setError(err instanceof Error ? err.message : "创建失败");
      setPending(false);
    }
  }

  return (
    <PageFrame
      header={(
        <>
          <Link href="/automation/ui" className="text-sm text-[#4f46e5]">返回 UI 任务</Link>
          <h1 className="text-xl font-semibold">新建 UI 冒烟</h1>
          <p className="text-sm text-slate-500">只能选择管理员已启用的环境。浏览器步骤在 Worker 中执行，并发默认 1，失败最多再试 1 次。</p>
          {error ? <Alert>{error}</Alert> : null}
        </>
      )}
    >
      {!catalog ? <p className="text-sm text-slate-500">正在加载…</p> : (
        <section className="grid gap-3 rounded-xl border border-[#e6e9f2] bg-white p-4 md:grid-cols-3">
          <Field label="项目">
            <Select value={projectId} onChange={(event) => setProjectId(event.target.value)}>
              {catalog.projects.map((item) => <option key={item.id} value={item.id}>{item.name}{item.key === "SEED_DEMO" ? " · 演示" : ""}</option>)}
            </Select>
          </Field>
          <Field label="环境">
            <Select value={environmentId} onChange={(event) => setEnvironmentId(event.target.value)}>
              <option value="">请选择</option>
              {catalog.environments.map((item) => <option key={item.id} value={item.id}>{item.name}{item.runnable ? "" : " · 不可执行"}</option>)}
            </Select>
          </Field>
          <Field label="界面用例">
            <Select value={caseId} onChange={(event) => setCaseId(event.target.value)}>
              <option value="">请选择</option>
              {catalog.cases.map((item) => <option key={item.id} value={item.id}>{item.code} {item.title}{item.selectable ? "" : " · 不可执行"}</option>)}
            </Select>
          </Field>
          <div className="md:col-span-3">
            {environment ? <p className={`mb-3 text-sm ${environment.runnable ? "text-emerald-700" : "text-amber-700"}`}>{environment.baseUrl} · {environment.runnable ? "可以执行" : environment.reason}</p> : null}
            <Button type="button" disabled={blocked || pending} onClick={execute}>{pending ? "提交中" : "交给 Worker 执行"}</Button>
            {projectId ? <Link className="ml-4 text-sm text-[#4f46e5]" href={`/projects/${projectId}/cases/new`}>新建界面用例</Link> : null}
          </div>
        </section>
      )}
    </PageFrame>
  );
}
