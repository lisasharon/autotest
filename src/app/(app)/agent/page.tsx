"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useState } from "react";
import { PageFrame } from "@/components/page-frame";
import { Alert, Button, Field, Select, TextArea, TextInput } from "@/components/ui";
import { api } from "@/lib/client";

type Model = { id: string; label: string; provider: string; model: string; configured: boolean; locationNote: string; toolCallNote: string; apiKeyEnv: string };
type Tool = { name: string; label: string; effect: "read" | "confirm"; description: string };
type Project = { id: string; name: string; key: string };
type Environment = { id: string; name: string; baseUrl: string };
type TaskRow = { id: string; title: string; status: string; modelLabel: string; createdAt: string; project: { name: string }; environmentName: string };

const tools: Tool[] = [
  { name: "read_project", label: "读取项目说明", effect: "read", description: "只读项目名称、说明和环境名称。" },
  { name: "read_design", label: "读取原型或说明链接", effect: "read", description: "沿用现有原型读取，读不到就不编造。" },
  { name: "query_reports", label: "查询近期报告", effect: "read", description: "只看本项目最近报告的数量摘要。" },
  { name: "draft_cases", label: "生成用例草稿", effect: "read", description: "只生成草稿，不写入用例库。" },
  { name: "save_cases", label: "保存用例", effect: "confirm", description: "允许后仍要在结果页确认，才会写入用例库。" },
  { name: "browser_check", label: "浏览器只读检查", effect: "confirm", description: "允许后仍要单独确认，才会用本机浏览器打开所选环境。" },
  { name: "create_api_task", label: "创建接口执行任务", effect: "confirm", description: "允许后仍要单独确认。只执行已启用的接口用例。" },
];

const defaultTools = ["read_project", "read_design", "query_reports", "draft_cases", "save_cases"];
const statusText: Record<string, string> = { DRAFTING: "生成中", AWAITING_CONFIRM: "待确认", DONE: "已保存", FAILED: "失败" };

export default function AgentPage() {
  const router = useRouter();
  const [projects, setProjects] = useState<Project[]>([]);
  const [models, setModels] = useState<Model[]>([]);
  const [warning, setWarning] = useState("");
  const [environments, setEnvironments] = useState<Environment[]>([]);
  const [tasks, setTasks] = useState<TaskRow[]>([]);
  const [projectId, setProjectId] = useState("");
  const [environmentId, setEnvironmentId] = useState("");
  const [modelId, setModelId] = useState("platform-rules");
  const [selected, setSelected] = useState<string[]>(defaultTools);
  const [prompt, setPrompt] = useState("");
  const [prototypeUrl, setPrototypeUrl] = useState("");
  const [error, setError] = useState("");
  const [pending, setPending] = useState(false);

  useEffect(() => {
    void api<{ items: Project[] }>("/api/projects?pageSize=100").then((data) => {
      setProjects(data.items);
      setProjectId((current) => current || data.items[0]?.id || "");
    }).catch((err) => setError(err.message));
    void api<{ models: Model[]; warning: string }>("/api/agent/models").then((data) => {
      setModels(data.models);
      setWarning(data.warning);
    }).catch((err) => setError(err.message));
    void api<{ items: TaskRow[] }>("/api/agent/tasks").then((data) => setTasks(data.items)).catch(() => undefined);
  }, []);

  useEffect(() => {
    if (!projectId) return;
    setEnvironmentId("");
    void api<{ items: Environment[] }>(`/api/projects/${projectId}/environments`).then((data) => setEnvironments(data.items)).catch((err) => setError(err.message));
  }, [projectId]);

  const model = models.find((item) => item.id === modelId) || models[0];

  function toggle(name: string) {
    setSelected((current) => current.includes(name) ? current.filter((item) => item !== name) : [...current, name]);
  }

  async function submit(event: React.FormEvent) {
    event.preventDefault();
    setError("");
    setPending(true);
    try {
      const data = await api<{ item: { id: string } }>("/api/agent/tasks", {
        method: "POST",
        body: JSON.stringify({ projectId, environmentId, modelId, tools: selected, prompt, prototypeUrl }),
      });
      router.push(`/agent/${data.item.id}`);
    } catch (err) {
      setError(err instanceof Error ? err.message : "生成失败");
      setPending(false);
    }
  }

  return (
    <PageFrame
      header={(
        <>
          <div>
            <p className="text-sm text-slate-500">测试设计 / 测试 Agent</p>
            <h1 className="text-xl font-semibold">测试 Agent</h1>
            <p className="mt-1 max-w-3xl text-sm text-slate-500">Agent 在本机平台进程里运行。模型可以是远程 API，也可以是本机 Ollama，两者不是一回事。这一步只生成草稿；保存、打开浏览器和创建执行任务都要在结果页另行确认。</p>
          </div>
          {error ? <Alert>{error}</Alert> : null}
          {warning ? <Alert tone="info">{warning}。内置模型仍可使用。</Alert> : null}
        </>
      )}
    >
      <form className="space-y-4 rounded-xl border border-[#e6e9f2] bg-white p-4 shadow-sm" onSubmit={submit}>
        <div className="grid gap-3 md:grid-cols-2">
          <Field label="测试项目">
            <Select value={projectId} onChange={(event) => setProjectId(event.target.value)}>
              {projects.map((project) => <option key={project.id} value={project.id}>{project.name}（{project.key}）</option>)}
            </Select>
          </Field>
          <Field label="目标环境">
            <Select value={environmentId} onChange={(event) => setEnvironmentId(event.target.value)}>
              <option value="">暂不选择</option>
              {environments.map((item) => <option key={item.id} value={item.id}>{item.name}</option>)}
            </Select>
          </Field>
          <Field label="本次使用的模型">
            <Select value={modelId} onChange={(event) => setModelId(event.target.value)}>
              {models.map((item) => <option key={item.id} value={item.id}>{item.label}{item.configured ? "" : "（未配置密钥）"}</option>)}
            </Select>
          </Field>
          <Field label="原型或说明链接">
            <TextInput value={prototypeUrl} onChange={(event) => setPrototypeUrl(event.target.value)} placeholder="可选。读不到正文时不会编造页面内容" />
          </Field>
        </div>
        {model ? <p className="text-xs text-slate-500">{model.locationNote} {model.toolCallNote}{model.configured ? "" : ` 缺少环境变量 ${model.apiKeyEnv}。`}</p> : null}
        <fieldset>
          <legend className="mb-2 text-sm text-stone-600">本次允许使用的工具</legend>
          <div className="grid gap-2 md:grid-cols-2">
            {tools.map((tool) => (
              <label key={tool.name} className="flex gap-2 rounded-lg border border-[#e6e9f2] px-3 py-2 text-sm">
                <input type="checkbox" className="mt-1" checked={selected.includes(tool.name)} onChange={() => toggle(tool.name)} />
                <span>
                  <span className="font-medium">{tool.label}</span>
                  <span className="ml-2 text-xs text-slate-400">{tool.effect === "confirm" ? "需确认" : "只读"}</span>
                  <span className="mt-0.5 block text-xs text-slate-500">{tool.description}</span>
                </span>
              </label>
            ))}
          </div>
        </fieldset>
        <Field label="测试需求、活动说明（可选）">
          <TextArea value={prompt} onChange={(event) => setPrompt(event.target.value)} placeholder="可选。已提供原型图时可以不填，说明以原型为准。" />
        </Field>
        <Button disabled={pending || !projectId}>{pending ? "正在生成草稿…" : "生成用例草稿"}</Button>
      </form>
      <section className="rounded-xl border border-[#e6e9f2] bg-white shadow-sm">
        <h2 className="px-4 py-3 text-sm font-medium">最近的 Agent 任务</h2>
        {tasks.length === 0 ? <p className="px-4 pb-4 text-sm text-slate-500">还没有任务。</p> : (
          <ul className="divide-y divide-[#f1f3f8] text-sm">
            {tasks.map((task) => (
              <li key={task.id} className="flex flex-wrap items-center gap-3 px-4 py-2">
                <Link className="text-[#4338ca]" href={`/agent/${task.id}`}>{task.title}</Link>
                <span className="text-slate-500">{task.project.name}</span>
                <span className="text-slate-500">{task.modelLabel}</span>
                <span className="text-slate-500">{statusText[task.status] || task.status}</span>
              </li>
            ))}
          </ul>
        )}
      </section>
    </PageFrame>
  );
}
