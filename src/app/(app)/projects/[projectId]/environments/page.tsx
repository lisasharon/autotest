"use client";

import { PageFrame } from "@/components/page-frame";
import { useParams } from "next/navigation";
import { useEffect, useState } from "react";
import { Alert, Button, Empty, Field, Panel, Select, TextArea, TextInput } from "@/components/ui";
import { api } from "@/lib/client";

type Environment = { id: string; name: string; baseUrl: string; description: string; automationEnabled: boolean; variables: Record<string, string>; headers?: Record<string, string>; secretKeys?: string[] };
type Allowed = { id: string; name: string; baseUrl: string; enabled: boolean };

const empty = { id: "", name: "", baseUrl: "", description: "", variablesText: "{}", headersText: "{}" };

export default function EnvironmentsPage() {
  const { projectId } = useParams<{ projectId: string }>();
  const [items, setItems] = useState<Environment[]>([]);
  const [allowed, setAllowed] = useState<Allowed[]>([]);
  const [form, setForm] = useState(empty);
  const [error, setError] = useState("");
  const [canManage, setCanManage] = useState(false);

  async function load() {
    const data = await api<{ items: Environment[]; allowedBaseUrls: Allowed[] }>(`/api/projects/${projectId}/environments`);
    setItems(data.items);
    setAllowed(data.allowedBaseUrls);
  }

  useEffect(() => {
    void load().catch((err) => setError(err.message));
    void api<{ role: string }>(`/api/projects/${projectId}`)
      .then((data) => setCanManage(data.role === "PROJECT_ADMIN" || data.role === "PLATFORM_ADMIN"))
      .catch(() => undefined);
  }, [projectId]);

  async function save(event: React.FormEvent) {
    event.preventDefault();
    setError("");
    let variables: Record<string, string> = {};
    try {
      const parsed = JSON.parse(form.variablesText || "{}") as unknown;
      if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) throw new Error("环境变量需要是 JSON 对象");
      for (const value of Object.values(parsed)) {
        if (typeof value !== "string") throw new Error("环境变量的值必须是字符串");
      }
      variables = parsed as Record<string, string>;
    } catch (err) {
      setError(err instanceof Error ? err.message : "环境变量不是合法 JSON");
      return;
    }
    let headers: Record<string, string> = {};
    try {
      headers = parseStringRecord(form.headersText, "环境请求头");
    } catch (err) {
      setError(err instanceof Error ? err.message : "环境请求头不是合法 JSON");
      return;
    }
    const payload = { name: form.name, baseUrl: form.baseUrl, description: form.description, variables, headers };
    try {
      if (form.id) {
        await api(`/api/projects/${projectId}/environments/${form.id}`, { method: "PATCH", body: JSON.stringify(payload) });
      } else {
        await api(`/api/projects/${projectId}/environments`, { method: "POST", body: JSON.stringify(payload) });
      }
      setForm(empty);
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : "保存失败");
    }
  }

  async function remove(id: string) {
    if (!window.confirm("确定删除这个环境？")) return;
    setError("");
    try {
      await api(`/api/projects/${projectId}/environments/${id}`, { method: "DELETE" });
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : "删除失败");
    }
  }

  return (
    <PageFrame header={<HeaderPanel projectId={projectId} canManage={canManage} />}>
    <div className="grid gap-4 lg:grid-cols-[1.2fr_0.8fr]">
      <Panel>
        {error ? <div className="mb-3"><Alert>{error}</Alert></div> : null}
        {items.length === 0 ? <Empty>还没有测试环境。</Empty> : (
          <table className="w-full text-left text-sm">
            <thead className="text-stone-500"><tr><th className="py-2">名称</th><th>地址</th><th></th></tr></thead>
            <tbody>
              {items.map((item) => (
                <tr key={item.id} className="border-t border-[#f0e9de]">
                  <td className="py-2">
                    <div className="font-medium">{item.name}</div>
                    <div className="text-xs text-stone-500">{item.description}</div>
                    <div className="text-xs text-slate-400">{item.automationEnabled ? "已允许接口自动化" : "接口自动化未启用"}</div>
                  </td>
                  <td className="max-w-64 truncate">{item.baseUrl}</td>
                  <td className="text-right">
                    {canManage ? (
                      <span className="inline-flex gap-2">
                        <Button variant="ghost" type="button" onClick={() => setForm({ ...item, variablesText: JSON.stringify(item.variables || {}, null, 2), headersText: JSON.stringify(item.headers || {}, null, 2) })}>编辑</Button>
                        <Button variant="danger" type="button" onClick={() => remove(item.id)}>删除</Button>
                      </span>
                    ) : null}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </Panel>
      {canManage ? (
        <Panel>
          <h2 className="font-semibold">{form.id ? "编辑环境" : "新建环境"}</h2>
          <form className="mt-4 space-y-3" onSubmit={save}>
            <Field label="名称"><TextInput value={form.name} onChange={(event) => setForm({ ...form, name: event.target.value })} required /></Field>
            <Field label="基础地址">
              <Select value={form.baseUrl} onChange={(event) => setForm({ ...form, baseUrl: event.target.value })} required>
                <option value="">请选择管理员已配置的地址</option>
                {form.baseUrl && !allowed.some((item) => item.baseUrl === form.baseUrl) ? <option value={form.baseUrl}>保持当前地址</option> : null}
                {allowed.map((item) => <option key={item.id} value={item.baseUrl}>{item.name} · {item.baseUrl}{item.enabled ? "" : " · 未启用"}</option>)}
              </Select>
            </Field>
            {allowed.length === 0 ? <p className="text-xs text-amber-700">平台管理员还没有配置可执行地址，新建环境暂时不能保存。</p> : <p className="text-xs text-stone-500">沙箱地址需要管理员启用，并登记接口契约和测试账号后才能执行。生产地址不能执行。</p>}
            <Field label="说明"><TextArea value={form.description} onChange={(event) => setForm({ ...form, description: event.target.value })} /></Field>
            <Field label="变量 JSON"><TextArea className="min-h-32 font-mono text-xs" value={form.variablesText} onChange={(event) => setForm({ ...form, variablesText: event.target.value })} /></Field>
            <p className="text-xs text-stone-500">Token、密码等变量会加密保存。编辑时这些值留空表示保持原值，页面和日志不会显示明文。</p>
            <Field label="环境请求头 JSON"><TextArea className="min-h-24 font-mono text-xs" value={form.headersText} onChange={(event) => setForm({ ...form, headersText: event.target.value })} /></Field>
            <p className="text-xs text-stone-500">这里覆盖项目默认头。Cookie、Authorization、Token 只能写 {"{{变量名}}"}，不能写明文。匿名用例不会自动带上这些秘密头。</p>
            <div className="flex gap-2">
              <Button type="submit">保存</Button>
              {form.id ? <Button type="button" variant="secondary" onClick={() => setForm(empty)}>取消编辑</Button> : null}
            </div>
          </form>
        </Panel>
      ) : <p className="text-sm text-stone-500">成员可以查看环境，创建和修改需要项目管理员。</p>}
    </div>
    </PageFrame>
  );
}

function parseStringRecord(text: string, label: string) {
  const parsed = JSON.parse(text || "{}") as unknown;
  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) throw new Error(`${label}需要是 JSON 对象`);
  const output: Record<string, string> = {};
  for (const [key, value] of Object.entries(parsed)) {
    if (typeof value !== "string") throw new Error(`${label}的值必须是字符串`);
    output[key] = value;
  }
  return output;
}

function HeaderPanel({ projectId, canManage }: { projectId: string; canManage: boolean }) {
  const [headersText, setHeadersText] = useState("{}");
  const [requiredText, setRequiredText] = useState("");
  const [profiles, setProfiles] = useState<Array<{ id: string; name: string; headers: Record<string, string> }>>([]);
  const [name, setName] = useState("");
  const [profileText, setProfileText] = useState("{}");
  const [message, setMessage] = useState("");

  async function load() {
    const data = await api<{ defaultHeaders: Record<string, string>; requiredHeaders: string[]; profiles: Array<{ id: string; name: string; headers: Record<string, string> }> }>(`/api/projects/${projectId}/headers`);
    setHeadersText(JSON.stringify(data.defaultHeaders || {}, null, 2));
    setRequiredText((data.requiredHeaders || []).join(","));
    setProfiles(data.profiles || []);
  }

  useEffect(() => {
    void load().catch((err) => setMessage(err.message));
  }, [projectId]);

  async function saveDefaults(event: React.FormEvent) {
    event.preventDefault();
    setMessage("");
    try {
      await api(`/api/projects/${projectId}/headers`, {
        method: "PUT",
        body: JSON.stringify({
          headers: parseStringRecord(headersText, "项目默认请求头"),
          required: requiredText.split(",").map((item) => item.trim()).filter(Boolean),
        }),
      });
      setMessage("已保存项目默认请求头");
      await load();
    } catch (err) {
      setMessage(err instanceof Error ? err.message : "保存失败");
    }
  }

  async function addProfile(event: React.FormEvent) {
    event.preventDefault();
    setMessage("");
    try {
      await api(`/api/projects/${projectId}/headers/profiles`, {
        method: "POST",
        body: JSON.stringify({ name, headers: parseStringRecord(profileText, "配置档") }),
      });
      setName("");
      setProfileText("{}");
      await load();
    } catch (err) {
      setMessage(err instanceof Error ? err.message : "保存失败");
    }
  }

  async function removeProfile(id: string) {
    setMessage("");
    try {
      await api(`/api/projects/${projectId}/headers/profiles/${id}`, { method: "DELETE" });
      await load();
    } catch (err) {
      setMessage(err instanceof Error ? err.message : "删除失败");
    }
  }

  return (
    <Panel>
      <h2 className="font-semibold">请求头</h2>
      <p className="mt-1 text-xs text-stone-500">合并顺序：项目默认头 → 所选配置档 → 环境覆盖 → 用例覆盖。同名以后者为准。秘密只放环境变量，请求头里写 {"{{变量名}}"}。新建项目可以复制这里的公共头和变量名，不会复制密钥值。</p>
      {message ? <p className="mt-2 text-sm text-slate-600">{message}</p> : null}
      {canManage ? (
        <form className="mt-3 grid gap-3 md:grid-cols-2" onSubmit={saveDefaults}>
          <Field label="项目默认请求头 JSON"><TextArea className="min-h-24 font-mono text-xs" value={headersText} onChange={(event) => setHeadersText(event.target.value)} /></Field>
          <Field label="不可移除的头，逗号分隔"><TextInput value={requiredText} onChange={(event) => setRequiredText(event.target.value)} placeholder="Content-Type" /></Field>
          <div><Button type="submit">保存项目默认头</Button></div>
        </form>
      ) : <pre className="mt-3 max-h-32 overflow-auto rounded bg-[#f8f9fd] p-3 text-xs">{headersText}</pre>}
      <div className="mt-4">
        <h3 className="text-sm font-medium">配置档</h3>
        {profiles.length === 0 ? <p className="mt-1 text-xs text-stone-500">还没有配置档。用例可以选择一份，在项目默认头之后、环境头之前套用。</p> : (
          <ul className="mt-2 space-y-1 text-sm">
            {profiles.map((item) => (
              <li key={item.id} className="flex items-center justify-between gap-2 rounded border border-[#f0e9de] px-2 py-1">
                <span>{item.name}</span>
                {canManage ? <Button type="button" variant="ghost" onClick={() => void removeProfile(item.id)}>删除</Button> : null}
              </li>
            ))}
          </ul>
        )}
        {canManage ? (
          <form className="mt-3 grid gap-2 md:grid-cols-[160px_1fr_auto]" onSubmit={addProfile}>
            <TextInput value={name} onChange={(event) => setName(event.target.value)} placeholder="配置档名称" required />
            <TextInput value={profileText} onChange={(event) => setProfileText(event.target.value)} placeholder='{"X-Api-Lang":"zh"}' />
            <Button type="submit" variant="secondary">添加</Button>
          </form>
        ) : null}
      </div>
    </Panel>
  );
}
