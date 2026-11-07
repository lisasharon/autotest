"use client";

import { useEffect, useState } from "react";
import { PageFrame } from "@/components/page-frame";
import { Alert, Button, Field, Select, TextInput } from "@/components/ui";
import { api } from "@/lib/client";

type Model = {
  id: string;
  label: string;
  provider: string;
  model: string;
  baseUrl: string;
  apiKeyEnv: string;
  configured: boolean;
  locationNote: string;
  source: "builtin" | "file";
};

const empty = { id: "", label: "", provider: "OPENAI", model: "", baseUrl: "https://", apiKeyEnv: "OPENAI_API_KEY" };

export default function AgentModelsPage() {
  const [models, setModels] = useState<Model[]>([]);
  const [warning, setWarning] = useState("");
  const [draft, setDraft] = useState(empty);
  const [error, setError] = useState("");
  const [pending, setPending] = useState(false);

  async function load() {
    const data = await api<{ models: Model[]; warning: string }>("/api/admin/agent-models");
    setModels(data.models);
    setWarning(data.warning);
  }

  useEffect(() => {
    void load().catch((err) => setError(err.message));
  }, []);

  async function save(next: Array<Omit<Model, "configured" | "locationNote" | "source">>) {
    setError("");
    setPending(true);
    try {
      const data = await api<{ models: Model[]; warning: string }>("/api/admin/agent-models", {
        method: "PUT",
        body: JSON.stringify({ models: next }),
      });
      setModels(data.models);
      setWarning(data.warning);
      setDraft(empty);
    } catch (err) {
      setError(err instanceof Error ? err.message : "保存失败");
    } finally {
      setPending(false);
    }
  }

  const custom = models.filter((item) => item.source === "file").map(({ id, label, provider, model, baseUrl, apiKeyEnv }) => ({ id, label, provider, model, baseUrl, apiKeyEnv }));

  return (
    <PageFrame
      header={(
        <>
          <div>
            <h1 className="text-2xl font-semibold">Agent 模型</h1>
            <p className="mt-1 max-w-3xl text-sm text-stone-600">这里配置的是模型服务，不是 Agent 的运行位置。Agent 一直在本机平台进程里运行。密钥只写在服务器环境变量中，配置里只填变量名。</p>
          </div>
          {error ? <Alert>{error}</Alert> : null}
          {warning ? <Alert tone="info">{warning}</Alert> : null}
        </>
      )}
    >
      <div className="space-y-4">
      <section className="rounded-lg border border-[#e4dccf] bg-white shadow-sm">
        <table className="w-full min-w-[760px] text-left text-sm">
          <thead className="text-stone-500"><tr><th className="px-3 py-2">名称</th><th>提供方</th><th>模型</th><th>地址</th><th>密钥来源</th><th>状态</th><th></th></tr></thead>
          <tbody>
            {models.map((item) => (
              <tr key={item.id} className="border-t border-[#f0e9de]">
                <td className="px-3 py-2">{item.label}</td>
                <td>{item.provider}</td>
                <td>{item.model}</td>
                <td className="max-w-[220px] truncate">{item.baseUrl || "—"}</td>
                <td>{item.apiKeyEnv || "不需要"}</td>
                <td>{item.configured ? "可选用" : "缺少环境变量"}</td>
                <td>{item.source === "file" ? <button className="text-red-700" type="button" onClick={() => void save(custom.filter((row) => row.id !== item.id))}>移除</button> : "内置"}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </section>
      <form className="grid gap-3 rounded-lg border border-[#e4dccf] bg-white p-4 md:grid-cols-2" onSubmit={(event) => { event.preventDefault(); void save([...custom, draft]); }}>
        <Field label="标识"><TextInput value={draft.id} onChange={(event) => setDraft({ ...draft, id: event.target.value })} placeholder="例如 team-openai" /></Field>
        <Field label="显示名"><TextInput value={draft.label} onChange={(event) => setDraft({ ...draft, label: event.target.value })} /></Field>
        <Field label="提供方">
          <Select value={draft.provider} onChange={(event) => {
            const provider = event.target.value;
            setDraft({
              ...draft,
              provider,
              apiKeyEnv: provider === "OLLAMA" ? "" : provider === "CURSOR" ? "CURSOR_API_KEY" : draft.apiKeyEnv,
              baseUrl: provider === "CURSOR" ? "" : provider === "OLLAMA" ? "http://127.0.0.1:11434" : draft.baseUrl || "https://",
            });
          }}>
            <option value="OPENAI">OpenAI 兼容</option>
            <option value="ANTHROPIC">Anthropic</option>
            <option value="OLLAMA">本机 Ollama</option>
            <option value="CURSOR">Cursor</option>
          </Select>
        </Field>
        <Field label="模型名称"><TextInput value={draft.model} onChange={(event) => setDraft({ ...draft, model: event.target.value })} placeholder="例如 gpt-4o-mini" /></Field>
        <Field label="API 地址"><TextInput value={draft.baseUrl} onChange={(event) => setDraft({ ...draft, baseUrl: event.target.value })} /></Field>
        <Field label="密钥环境变量名"><TextInput value={draft.apiKeyEnv} onChange={(event) => setDraft({ ...draft, apiKeyEnv: event.target.value })} placeholder="OLLAMA 留空" /></Field>
        <div className="md:col-span-2"><Button disabled={pending}>{pending ? "正在保存…" : "添加模型"}</Button></div>
      </form>
      </div>
    </PageFrame>
  );
}
