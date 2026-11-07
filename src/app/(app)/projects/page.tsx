"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import { PageFrame } from "@/components/page-frame";
import { Alert, Button, Field, Select, TextArea, TextInput } from "@/components/ui";
import { api } from "@/lib/client";
import { projectRoleLabel } from "@/lib/labels";

type Project = {
  id: string;
  key: string;
  name: string;
  description: string;
  isSeed: boolean;
  myRole: string | null;
  _count: { members: number; cases: number; requests: number; environments: number; runs: number };
};

export default function ProjectListPage() {
  const [role, setRole] = useState("");
  const [q, setQ] = useState("");
  const [mine, setMine] = useState(false);
  const [items, setItems] = useState<Project[]>([]);
  const [ready, setReady] = useState(false);
  const [error, setError] = useState("");
  const [formError, setFormError] = useState("");
  const [open, setOpen] = useState(false);
  const [name, setName] = useState("");
  const [key, setKey] = useState("");
  const [description, setDescription] = useState("");
  const [templateProjectId, setTemplateProjectId] = useState("");

  async function load(nextQ = q, nextMine = mine) {
    setError("");
    try {
      const data = await api<{ items: Project[] }>(`/api/projects?q=${encodeURIComponent(nextQ)}&mine=${nextMine ? "1" : "0"}&pageSize=50`);
      setItems(data.items);
    } catch (err) {
      setError(err instanceof Error ? err.message : "加载失败");
    } finally {
      setReady(true);
    }
  }

  useEffect(() => {
    void api<{ item: { platformRole: string } }>("/api/me").then((data) => setRole(data.item.platformRole)).catch(() => undefined);
    void load("", false);
  }, []);

  async function createProject(event: React.FormEvent) {
    event.preventDefault();
    setFormError("");
    if (!name.trim() || !key.trim()) {
      setFormError("请填写项目名称和标识");
      return;
    }
    try {
      await api("/api/projects", { method: "POST", body: JSON.stringify({ name, key, description, templateProjectId: templateProjectId || undefined }) });
      setName("");
      setKey("");
      setDescription("");
      setTemplateProjectId("");
      setOpen(false);
      await load();
    } catch (err) {
      setFormError(err instanceof Error ? err.message : "创建失败");
    }
  }

  return (
    <PageFrame
      header={(
        <>
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <h1 className="text-xl font-semibold">项目列表</h1>
              <p className="mt-1 text-sm text-slate-500">只显示当前账号有权限的项目。平台管理员可以看到全部项目。</p>
            </div>
            {role === "PLATFORM_ADMIN" ? <Button type="button" onClick={() => setOpen((value) => !value)}>新建项目</Button> : null}
          </div>
          {error ? <Alert>{error}</Alert> : null}
          <form
            className="flex flex-wrap items-center gap-2 rounded-xl border border-[#e6e9f2] bg-white p-3"
            onSubmit={(event) => {
              event.preventDefault();
              void load(q, mine);
            }}
          >
            <TextInput className="max-w-sm" placeholder="搜索项目名称或标识" value={q} onChange={(event) => setQ(event.target.value)} />
            <button
              type="button"
              className={`rounded-full px-3 py-1.5 text-sm ${mine ? "bg-[#ecebff] text-[#4338ca]" : "bg-slate-100 text-slate-600"}`}
              onClick={() => {
                const next = !mine;
                setMine(next);
                void load(q, next);
              }}
            >
              只看我负责的
            </button>
            <Button type="submit" variant="secondary">搜索</Button>
          </form>
        </>
      )}
    >
      <div className="space-y-4">
      {open ? (
        <form className="grid gap-3 rounded-xl border border-[#e6e9f2] bg-white p-4 md:grid-cols-2" onSubmit={createProject}>
          {formError ? <div className="md:col-span-2"><Alert>{formError}</Alert></div> : null}
          <Field label="项目名称"><TextInput value={name} onChange={(event) => setName(event.target.value)} required /></Field>
          <Field label="项目标识"><TextInput value={key} onChange={(event) => setKey(event.target.value.toUpperCase())} placeholder="BETBUS" required /></Field>
          <div className="md:col-span-2"><Field label="说明"><TextArea value={description} onChange={(event) => setDescription(event.target.value)} /></Field></div>
          <div className="md:col-span-2">
            <Field label="复制公共请求头">
              <Select value={templateProjectId} onChange={(event) => setTemplateProjectId(event.target.value)}>
                <option value="">不复制</option>
                {items.map((item) => <option key={item.id} value={item.id}>{item.name}</option>)}
              </Select>
            </Field>
            <p className="mt-1 text-xs text-slate-500">只复制非秘密请求头和 {"{{变量名}}"} 占位。不会复制任何环境密钥。</p>
          </div>
          <div><Button type="submit">创建</Button></div>
        </form>
      ) : null}
      <section className="rounded-xl border border-[#e6e9f2] bg-white shadow-sm">
        {!ready ? <p className="p-4 text-sm text-slate-500">正在加载项目…</p> : items.length === 0 ? (
          <p className="p-4 text-sm text-slate-500">没有符合条件的项目。</p>
        ) : (
          <table className="w-full min-w-[760px] text-left text-sm">
            <thead className="bg-[#f8f9fd] text-xs text-slate-500">
              <tr>
                <th className="px-4 py-2 font-medium">项目</th>
                <th className="px-3 py-2 font-medium">标识</th>
                <th className="px-3 py-2 font-medium">角色</th>
                <th className="px-3 py-2 font-medium">成员</th>
                <th className="px-3 py-2 font-medium">环境</th>
                <th className="px-3 py-2 font-medium">用例</th>
                <th className="px-3 py-2 font-medium">执行</th>
              </tr>
            </thead>
            <tbody>
              {items.map((project) => (
                <tr key={project.id} className="border-t border-[#f1f3f8]">
                  <td className="px-4 py-2.5">
                    <Link href={`/projects/${project.id}`} className="font-medium text-[#312e81]">{project.name}</Link>
                    {project.isSeed ? <span className="ml-2 text-xs text-amber-700">Seed</span> : null}
                    <div className="max-w-md truncate text-xs text-slate-400">{project.description || "暂无说明"}</div>
                  </td>
                  <td className="px-3 py-2.5 text-slate-500">{project.key}</td>
                  <td className="px-3 py-2.5">{project.myRole === "PLATFORM_ADMIN" ? "平台管理员" : project.myRole ? projectRoleLabel[project.myRole as "PROJECT_ADMIN" | "MEMBER"] : "—"}</td>
                  <td className="px-3 py-2.5">{project._count.members}</td>
                  <td className="px-3 py-2.5">{project._count.environments}</td>
                  <td className="px-3 py-2.5">{project._count.cases}</td>
                  <td className="px-3 py-2.5">{project._count.runs}</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </section>
      </div>
    </PageFrame>
  );
}
