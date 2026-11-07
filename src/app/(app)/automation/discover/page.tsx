"use client";

import Link from "next/link";
import { useEffect, useState, type FormEvent } from "react";
import { Alert, Badge, Select } from "@/components/ui";
import { PageFrame } from "@/components/page-frame";
import { api } from "@/lib/client";
import { formatTime, runStatusLabel } from "@/lib/labels";

type Environment = { id: string; name: string; baseUrl: string; demo?: boolean; project: { id: string; name: string } };
type Task = {
  id: string;
  status: keyof typeof runStatusLabel;
  startPath: string;
  createdAt: string;
  pagesVisited: number;
  requestCount: number;
  errorMessage?: string | null;
  summary?: { emptyReason?: string; phase?: string } | null;
  demo?: boolean;
  project: { name: string };
  environment: { name: string };
  startedBy: { name: string };
};

const ACTIVE = new Set(["QUEUED", "RUNNING"]);

export default function DiscoverPage() {
  const [environments, setEnvironments] = useState<Environment[]>([]);
  const [items, setItems] = useState<Task[] | null>(null);
  const [listState, setListState] = useState<"loading" | "ready" | "error">("loading");
  const [listError, setListError] = useState("");
  const [formError, setFormError] = useState("");
  const [environmentId, setEnvironmentId] = useState("");

  async function loadList(initial = false) {
    if (initial) setListState("loading");
    try {
      const data = await api<{ items: Task[] }>("/api/discovery/tasks");
      setItems(data.items);
      setListState("ready");
      setListError("");
    } catch (err) {
      setListState("error");
      setListError(err instanceof Error ? err.message : "任务列表读取失败");
    }
  }

  useEffect(() => {
    void api<{ environments: Environment[] }>("/api/discovery/tasks?catalog=1").then((data) => {
      setEnvironments(data.environments);
      setEnvironmentId(data.environments[0]?.id || "");
    }).catch((err) => setFormError(err instanceof Error ? err.message : "环境列表读取失败"));
    void loadList(true);
  }, []);

  useEffect(() => {
    if (!items?.some((item) => ACTIVE.has(item.status))) return;
    const timer = setInterval(() => void loadList(false), 2000);
    return () => clearInterval(timer);
  }, [items]);

  async function onSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const environment = environments.find((item) => item.id === environmentId);
    if (!environment) return;
    setFormError("");
    try {
      const created = await api<{ item: { id: string } }>("/api/discovery/tasks", {
        method: "POST",
        body: JSON.stringify({ projectId: environment.project.id, environmentId, startPath: "/ui/home", maxPages: 5, maxDepth: 1, maxDurationMs: 20000 }),
      });
      window.location.href = `/automation/discover/${created.item.id}`;
    } catch (err) {
      setFormError(err instanceof Error ? err.message : "创建失败");
    }
  }

  return (
    <PageFrame
      header={(
        <>
          <div>
            <h1 className="text-xl font-semibold">未登录接口发现</h1>
            <p className="mt-1 text-sm text-slate-500">只从管理员启用的环境首页跟随真实同源链接。不登录、不猜测路径，写请求只记录不重放。结果不是完整 API 文档。浏览器开发者工具里的请求是这个平台页面自己的请求，不是 Worker 采集结果。</p>
          </div>
          {formError ? <Alert>{formError}</Alert> : null}
          <form onSubmit={onSubmit} className="flex flex-wrap items-end gap-3 rounded-xl border border-[#e6e9f2] bg-white p-4">
            <label className="text-sm">
              <span className="mb-1 block text-slate-500">环境</span>
              <Select className="w-auto min-w-64" value={environmentId} onChange={(event) => setEnvironmentId(event.target.value)}>
                {environments.map((item) => <option key={item.id} value={item.id}>{item.project.name} / {item.name}{item.demo ? "（本地 Mock）" : "（沙箱环境）"}</option>)}
              </Select>
            </label>
            <button className="rounded-md bg-[#4f46e5] px-3 py-2 text-sm text-white" type="submit">开始发现</button>
          </form>
        </>
      )}
    >
      <section className="rounded-xl border border-[#e6e9f2] bg-white">
        {listState === "loading" && !items ? (
          <div className="p-4" role="status">
            <p className="text-sm text-slate-500">正在读取任务列表</p>
            <div className="mt-3 h-3 w-1/2 animate-pulse rounded bg-slate-200" />
          </div>
        ) : null}
        {listState === "error" ? (
          <Alert>
            <span>任务列表读取失败：{listError}</span>
            <button className="ml-3 underline" onClick={() => void loadList(!items)} type="button">重试加载</button>
          </Alert>
        ) : null}
        {items && items.length === 0 ? <p className="p-4 text-sm text-slate-500">还没有发现任务。</p> : null}
        {items && items.length > 0 ? (
          <table className="w-full min-w-[860px] text-left text-sm">
            <thead className="bg-[#f8f9fd] text-xs text-slate-500"><tr><th className="px-4 py-2">任务</th><th className="px-3 py-2">环境</th><th className="px-3 py-2">页面</th><th className="px-3 py-2">请求</th><th className="px-3 py-2">状态</th><th className="px-3 py-2">时间</th></tr></thead>
            <tbody>
              {items.map((item) => (
                <tr key={item.id} className="border-t border-[#f1f3f8]">
                  <td className="px-4 py-2">
                    <Link className="text-[#4338ca]" href={`/automation/discover/${item.id}`}>{item.startPath}</Link>
                    {item.demo ? <span className="ml-2 text-[10px] text-amber-700">本地 Mock</span> : <span className="ml-2 text-[10px] text-slate-500">沙箱环境</span>}
                    {item.errorMessage || item.summary?.emptyReason ? <p className="text-xs text-slate-500">{item.summary?.phase ? `${item.summary.phase} · ` : ""}{item.summary?.emptyReason || item.errorMessage}</p> : null}
                  </td>
                  <td className="px-3 py-2">{item.environment.name}</td>
                  <td className="px-3 py-2">{item.pagesVisited}</td>
                  <td className="px-3 py-2">{item.requestCount}</td>
                  <td className="px-3 py-2"><Badge value={item.status}>{runStatusLabel[item.status]}</Badge></td>
                  <td className="px-3 py-2 text-xs text-slate-500">{formatTime(item.createdAt)} · {item.startedBy.name}</td>
                </tr>
              ))}
            </tbody>
          </table>
        ) : null}
      </section>
    </PageFrame>
  );
}
