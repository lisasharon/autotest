"use client";

import { PageFrame } from "@/components/page-frame";
import Link from "next/link";
import { useEffect, useState, type FormEvent } from "react";
import { Alert, Badge, Select } from "@/components/ui";
import { api } from "@/lib/client";

type Environment = { id: string; name: string; project: { id: string; name: string }; demo?: boolean };
type Finding = { id: string; method: string; path: string };
type Task = { id: string; kind: string; phase: string; targetPath: string; demo?: boolean; project: { name: string }; environment: { name: string }; startedBy: { name: string } };

const phaseLabel: Record<string, string> = { PLAN: "待确认", QUEUED: "排队中", RUNNING: "执行中", PASSED: "完成", FAILED: "失败", CANCELLED: "已停止", TIMEOUT: "超时" };

export default function PerformancePage() {
  const [environments, setEnvironments] = useState<Environment[]>([]);
  const [environmentId, setEnvironmentId] = useState("");
  const [findings, setFindings] = useState<Finding[]>([]);
  const [findingId, setFindingId] = useState("");
  const [kind, setKind] = useState("SMOKE");
  const [items, setItems] = useState<Task[] | null>(null);
  const [caps, setCaps] = useState<Record<string, { vus: number; durationSec: number; rps: number }>>({});
  const [error, setError] = useState("");

  function load() {
    void api<{ items: Task[]; caps: typeof caps }>("/api/performance/tasks").then((data) => {
      setItems(data.items);
      setCaps(data.caps);
    }).catch((err) => setError(err.message));
  }

  useEffect(() => {
    void api<{ environments: Environment[] }>("/api/discovery/tasks?catalog=1").then((data) => {
      setEnvironments(data.environments);
      setEnvironmentId(data.environments[0]?.id || "");
    }).catch((err) => setError(err.message));
    load();
  }, []);

  useEffect(() => {
    const environment = environments.find((item) => item.id === environmentId);
    if (!environment) return;
    void api<{ items: Finding[] }>(`/api/discovery/tasks?approved=1&projectId=${environment.project.id}&environmentId=${environment.id}`).then((data) => {
      setFindings(data.items);
      setFindingId(data.items[0]?.id || "");
    }).catch((err) => setError(err.message));
  }, [environmentId, environments]);

  async function onSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const environment = environments.find((item) => item.id === environmentId);
    if (!environment || !findingId) return;
    setError("");
    try {
      const created = await api<{ item: { id: string } }>("/api/performance/tasks", {
        method: "POST",
        body: JSON.stringify({ projectId: environment.project.id, environmentId, findingId, kind, vus: 1, durationSec: kind === "SMOKE" ? 10 : 30, rps: 1 }),
      });
      window.location.href = `/performance/tasks/${created.item.id}`;
    } catch (err) {
      setError(err instanceof Error ? err.message : "创建失败");
    }
  }

  const cap = caps[kind];

  return (
    <PageFrame header={(
      <>
        <div>
          <h1 className="text-xl font-semibold">性能测试</h1>
          <p className="mt-1 text-sm text-slate-500">只支持 Smoke、Baseline 和 Load。创建后先看计划，不会自动施压。生产环境不能运行，第三方域名不会加入。</p>
        </div>
        {error ? <Alert>{error}</Alert> : null}
      </>
    )}>
      <div className="space-y-4">
      <form onSubmit={onSubmit} className="grid gap-3 rounded-xl border border-[#e6e9f2] bg-white p-4 md:grid-cols-4">
        <label className="text-sm">环境
          <Select className="mt-1 w-full" value={environmentId} onChange={(event) => setEnvironmentId(event.target.value)}>
            {environments.map((item) => <option key={item.id} value={item.id}>{item.project.name} / {item.name}{item.demo ? "（演示数据）" : ""}</option>)}
          </Select>
        </label>
        <label className="text-sm">已确认接口
          <Select className="mt-1 w-full" value={findingId} onChange={(event) => setFindingId(event.target.value)}>
            {findings.length === 0 ? <option value="">还没有已确认接口</option> : findings.map((item) => <option key={item.id} value={item.id}>{item.method} {item.path}</option>)}
          </Select>
        </label>
        <label className="text-sm">类型
          <Select className="mt-1 w-full" value={kind} onChange={(event) => setKind(event.target.value)}>
            <option value="SMOKE">Smoke</option>
            <option value="BASELINE">Baseline</option>
            <option value="LOAD">Load</option>
          </Select>
        </label>
        <div className="flex items-end">
          <button className="rounded-md bg-[#4f46e5] px-3 py-2 text-sm text-white" type="submit">生成计划</button>
        </div>
        {cap ? <p className="text-xs text-slate-500 md:col-span-4">服务端硬上限：虚拟用户 {cap.vus}，时长 {cap.durationSec} 秒，速率 {cap.rps} rps。实际值不会超过这个上限。</p> : null}
      </form>
      <section className="rounded-xl border border-[#e6e9f2] bg-white">
        {!items ? <p className="p-4 text-sm">正在加载…</p> : items.length === 0 ? <p className="p-4 text-sm text-slate-500">还没有性能计划。</p> : (
          <table className="w-full text-left text-sm">
            <thead className="bg-[#f8f9fd] text-xs text-slate-500"><tr><th className="px-4 py-2">任务</th><th className="px-3 py-2">环境</th><th className="px-3 py-2">目标</th><th className="px-3 py-2">状态</th><th className="px-3 py-2">发起人</th></tr></thead>
            <tbody>
              {items.map((item) => (
                <tr key={item.id} className="border-t border-[#f1f3f8]">
                  <td className="px-4 py-2"><Link className="text-[#4338ca]" href={`/performance/tasks/${item.id}`}>{item.kind}</Link>{item.demo ? <span className="ml-2 text-[10px] text-amber-700">演示数据</span> : null}</td>
                  <td className="px-3 py-2">{item.environment.name}</td>
                  <td className="px-3 py-2">{item.targetPath}</td>
                  <td className="px-3 py-2"><Badge value={item.phase === "PLAN" ? "QUEUED" : item.phase}>{phaseLabel[item.phase] || item.phase}</Badge></td>
                  <td className="px-3 py-2">{item.startedBy.name}</td>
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
