"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import { PageFrame } from "@/components/page-frame";
import { Alert, Button, Field, Panel, Select, TextInput } from "@/components/ui";
import { api } from "@/lib/client";
import { formatTime } from "@/lib/labels";

type Settings = {
  item: {
    registration: string;
    oidcEnabled: boolean;
    oidcIssuerHost: string;
    runnerMaxTimeoutMs: number;
    runDefaultTimeoutMs: number;
    artifactDirConfigured: boolean;
  };
  logs: Array<{ id: string; action: string; resource: string; detail: string; ip: string | null; createdAt: string; user: { email: string; name: string } | null }>;
};

export default function SettingsPage() {
  const [data, setData] = useState<Settings | null>(null);
  const [error, setError] = useState("");

  useEffect(() => {
    void api<Settings>("/api/admin/settings").then(setData).catch((err) => setError(err.message));
  }, []);

  if (error) return <Alert>{error}</Alert>;
  if (!data) return <p className="text-sm text-stone-500">正在加载设置…</p>;
  const rows = [
    ["公开注册", "关闭"],
    ["公司 SSO", data.item.oidcEnabled ? `已配置 ${data.item.oidcIssuerHost}` : "未配置"],
    ["单次执行默认超时", `${data.item.runDefaultTimeoutMs} ms`],
    ["单条用例超时上限", `${data.item.runnerMaxTimeoutMs} ms`],
    ["附件目录", data.item.artifactDirConfigured ? "已通过环境变量指定" : "使用默认目录"],
  ];
  return (
    <PageFrame
      header={(
        <div>
          <h1 className="text-2xl font-semibold">系统设置</h1>
          <p className="mt-1 text-sm text-stone-600">密钥只存在于服务器环境变量中，页面不展示密码、Token 或客户端密钥。测试 Agent 的模型清单在 <Link className="text-[#4f46e5]" href="/admin/agent-models">Agent 模型</Link>，那里只保存变量名。</p>
        </div>
      )}
    >
      <div className="space-y-4">
      <ExecutionTargets />
      <Panel>
        <dl className="grid gap-3 text-sm md:grid-cols-2">
          {rows.map(([label, value]) => (
            <div key={label}><dt className="text-stone-500">{label}</dt><dd className="mt-1">{value}</dd></div>
          ))}
        </dl>
      </Panel>
      <Panel>
        <h2 className="font-semibold">安全日志</h2>
        <table className="mt-3 w-full text-left text-sm">
          <thead className="text-stone-500"><tr><th className="py-2">时间</th><th>操作者</th><th>动作</th><th>说明</th></tr></thead>
          <tbody>
            {data.logs.map((log) => (
              <tr key={log.id} className="border-t border-[#f0e9de]">
                <td className="py-2">{formatTime(log.createdAt)}</td>
                <td>{log.user?.email || "系统"}</td>
                <td>{log.action}</td>
                <td>{log.detail}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </Panel>
      </div>
    </PageFrame>
  );
}

type Target = { id: string; name: string; baseUrl: string; enabled: boolean; kind: "LOCAL" | "SANDBOX" | "PRODUCTION"; contractRef: string };
type EnvRow = { id: string; name: string; baseUrl: string; automationEnabled: boolean; canEnable: boolean; reason: string; project: { name: string } };

function ExecutionTargets() {
  const [targets, setTargets] = useState<Target[]>([]);
  const [environments, setEnvironments] = useState<EnvRow[]>([]);
  const [name, setName] = useState("本地 Mock");
  const [baseUrl, setBaseUrl] = useState("http://127.0.0.1:3099");
  const [kind, setKind] = useState("LOCAL");
  const [contractRef, setContractRef] = useState("");
  const [error, setError] = useState("");

  async function load() {
    const data = await api<{ targets: Target[]; environments: EnvRow[] }>("/api/admin/execution-targets");
    setTargets(data.targets);
    setEnvironments(data.environments);
  }

  useEffect(() => {
    void load().catch((err) => setError(err.message));
  }, []);

  async function add(event: React.FormEvent) {
    event.preventDefault();
    setError("");
    try {
      await api("/api/admin/execution-targets", { method: "POST", body: JSON.stringify({ name, baseUrl, kind, contractRef }) });
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : "保存失败");
    }
  }

  async function toggleTarget(item: Target) {
    setError("");
    try {
      await api(`/api/admin/execution-targets/${item.id}`, { method: "PATCH", body: JSON.stringify({ enabled: !item.enabled }) });
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : "更新失败");
    }
  }

  async function toggleEnvironment(item: EnvRow) {
    setError("");
    try {
      await api(`/api/admin/execution-targets/environments/${item.id}`, {
        method: "PATCH",
        body: JSON.stringify({ automationEnabled: !item.automationEnabled }),
      });
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : "更新失败");
    }
  }

  return (
    <Panel>
      <h2 className="font-semibold">接口自动化可执行地址</h2>
      <p className="mt-1 text-sm text-stone-600">只有管理员在这里启用的地址才能执行。沙箱启用后可以跑接口任务。生产地址不能启用。验证码、OTP 和风控不会自动绕过。</p>
      {error ? <div className="mt-3"><Alert>{error}</Alert></div> : null}
      <form className="mt-3 grid gap-3 md:grid-cols-[1fr_1.4fr_auto]" onSubmit={add}>
        <Field label="名称"><TextInput value={name} onChange={(event) => setName(event.target.value)} required /></Field>
        <Field label="基础地址"><TextInput value={baseUrl} onChange={(event) => setBaseUrl(event.target.value)} required /></Field>
        <Field label="类型"><Select value={kind} onChange={(event) => setKind(event.target.value)}><option value="LOCAL">本地</option><option value="SANDBOX">沙箱</option><option value="PRODUCTION">生产（不可执行）</option></Select></Field>
        <Field label="接口契约（不要填密钥）"><TextInput value={contractRef} onChange={(event) => setContractRef(event.target.value)} placeholder="文档编号或位置" /></Field>
        <div className="self-end"><Button type="submit">添加</Button></div>
      </form>
      <table className="mt-4 w-full text-left text-sm">
        <thead className="text-stone-500"><tr><th className="py-2">名称</th><th>地址</th><th>状态</th><th></th></tr></thead>
        <tbody>
          {targets.length === 0 ? <tr><td className="py-3 text-stone-500" colSpan={4}>还没有可执行地址。</td></tr> : targets.map((item) => (
            <tr key={item.id} className="border-t border-[#f0e9de]">
              <td className="py-2">{item.name}</td>
              <td className="py-2">{item.baseUrl}</td>
              <td className="py-2">{item.kind === "SANDBOX" ? "沙箱" : item.kind === "PRODUCTION" ? "生产" : "本地"} · {item.enabled ? "已启用" : "未启用"}{item.contractRef ? ` · 契约 ${item.contractRef}` : ""}</td>
              <td className="py-2 text-right"><Button type="button" variant="secondary" onClick={() => toggleTarget(item)}>{item.enabled ? "停用" : "启用"}</Button></td>
            </tr>
          ))}
        </tbody>
      </table>
      <h3 className="mt-5 font-medium">允许执行的环境</h3>
      <p className="mt-1 text-xs text-stone-500">地址启用后，还要单独允许某个项目环境。两项都打开，接口任务的执行按钮才会可用。</p>
      <table className="mt-3 w-full text-left text-sm">
        <thead className="text-stone-500"><tr><th className="py-2">项目</th><th>环境</th><th>地址</th><th></th></tr></thead>
        <tbody>
          {environments.map((item) => (
            <tr key={item.id} className="border-t border-[#f0e9de]">
              <td className="py-2">{item.project.name}</td>
              <td className="py-2">{item.name}</td>
              <td className="py-2">
                <div>{item.baseUrl}</div>
                <div className="text-xs text-stone-500">{item.automationEnabled ? "已允许自动化" : item.reason || "未允许"}</div>
              </td>
              <td className="py-2 text-right">
                <Button type="button" variant="secondary" disabled={!item.canEnable && !item.automationEnabled} onClick={() => toggleEnvironment(item)}>
                  {item.automationEnabled ? "关闭" : "允许"}
                </Button>
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </Panel>
  );
}
