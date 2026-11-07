"use client";

import { PageFrame } from "@/components/page-frame";
import Link from "next/link";
import { useParams } from "next/navigation";
import { useEffect, useState } from "react";
import { Alert, Badge } from "@/components/ui";
import { api } from "@/lib/client";

type Stage = { name: string; seconds: number; target: number };
type Detail = {
  item: {
    id: string;
    kind: string;
    phase: string;
    targetPath: string;
    demo?: boolean;
    stopReason: string;
    errorMessage: string | null;
    scriptVersion: string;
    environment: { name: string; baseUrl: string };
    startedBy: { name: string };
    plan: { vus: number; durationSec: number; rps: number; stages: Stage[] };
    summary: null | {
      requests: number | null;
      requestRate: number | null;
      successRate: number | null;
      failureRate: number | null;
      latency: { p50: number | null; p90: number | null; p95: number | null; p99: number | null; max: number | null };
      errors?: { connection: number | null; timeout: number | null; http: number | null };
      vusMax: number | null;
      thresholdsPassed: boolean | null;
      thresholdsConfigured: boolean;
      durationMs: number;
      stopReason: string;
    };
    caps: { vus: number; durationSec: number; rps: number } | null;
  };
};

const phaseLabel: Record<string, string> = { PLAN: "待确认", QUEUED: "排队中", RUNNING: "执行中", PASSED: "完成", FAILED: "失败", CANCELLED: "已停止", TIMEOUT: "超时" };

export default function PerformanceDetailPage() {
  const params = useParams<{ taskId: string }>();
  const [detail, setDetail] = useState<Detail | null>(null);
  const [error, setError] = useState("");
  const [confirm, setConfirm] = useState(false);

  function load() {
    void api<Detail>(`/api/performance/tasks/${params.taskId}`).then(setDetail).catch((err) => setError(err.message));
  }

  useEffect(() => {
    load();
    const timer = setInterval(load, 2000);
    return () => clearInterval(timer);
  }, [params.taskId]);

  const item = detail?.item;

  async function start() {
    setError("");
    try {
      await api(`/api/performance/tasks/${params.taskId}/start`, { method: "POST", body: JSON.stringify({ confirm: true }) });
      load();
    } catch (err) {
      setError(err instanceof Error ? err.message : "启动失败");
    }
  }

  async function stop() {
    setError("");
    try {
      await api(`/api/performance/tasks/${params.taskId}/cancel`, { method: "POST" });
      load();
    } catch (err) {
      setError(err instanceof Error ? err.message : "停止失败");
    }
  }

  return (
    <PageFrame
      header={(
        <>
      <div className="flex items-end justify-between">
        <h1 className="text-xl font-semibold">性能计划 {item?.kind || ""}</h1>
        <Link className="text-sm text-[#4338ca]" href="/performance/tasks">返回</Link>
      </div>
      {error ? <Alert>{error}</Alert> : null}
      {item?.demo ? <p className="text-sm text-amber-700">演示数据。目标是本地 Mock，不是 Betbus。</p> : null}
        </>
      )}
    >
      <div className="space-y-4">
      {item ? (
        <section className="space-y-3 rounded-xl border border-[#e6e9f2] bg-white p-4 text-sm">
          <p>状态 <Badge value={item.phase === "PLAN" ? "QUEUED" : item.phase}>{phaseLabel[item.phase] || item.phase}</Badge> · 发起人 {item.startedBy.name} · 脚本 {item.scriptVersion}</p>
          <p>目标 {item.environment.baseUrl}{item.targetPath}</p>
          <p>负载：虚拟用户 {item.plan.vus}，时长 {item.plan.durationSec} 秒，速率上限 {item.plan.rps} rps。服务端硬上限 {item.caps ? `${item.caps.vus} VU / ${item.caps.durationSec} 秒 / ${item.caps.rps} rps` : "已配置"}。</p>
          <ul>{item.plan.stages.map((stage) => <li key={stage.name}>{stage.name} {stage.seconds} 秒，目标 {stage.target} 个虚拟用户</li>)}</ul>
          {item.phase === "PLAN" ? (
            <div className="space-y-2">
              <label className="flex items-center gap-2"><input checked={confirm} onChange={(event) => setConfirm(event.target.checked)} type="checkbox" />我确认目标域名、场景、最大负载和持续时间</label>
              <button className="rounded-md bg-[#4f46e5] px-3 py-2 text-white disabled:opacity-50" disabled={!confirm} onClick={() => void start()} type="button">开始执行</button>
            </div>
          ) : null}
          {item.phase === "QUEUED" || item.phase === "RUNNING" ? <button className="rounded-md border border-red-200 px-3 py-2 text-red-700" onClick={() => void stop()} type="button">停止</button> : null}
          {item.errorMessage ? <Alert>{item.errorMessage}</Alert> : null}
          {item.summary ? (
            <div className="grid gap-2 md:grid-cols-2">
              <p>请求 {item.summary.requests ?? "-"}，速率 {item.summary.requestRate ?? "-"}</p>
              <p>成功率 {item.summary.successRate ?? "-"}，错误率 {item.summary.failureRate ?? "-"}</p>
              <p>延迟 p50 {item.summary.latency.p50 ?? "-"} / p90 {item.summary.latency.p90 ?? "-"} / p95 {item.summary.latency.p95 ?? "-"} / p99 {item.summary.latency.p99 ?? "-"} / 最大 {item.summary.latency.max ?? "-"}</p>
              <p>实际虚拟用户 {item.summary.vusMax ?? "-"}，持续时间 {item.summary.durationMs} ms</p>
              <p>连接错误 {item.summary.errors?.connection ?? 0}，超时 {item.summary.errors?.timeout ?? 0}，HTTP 错误 {item.summary.errors?.http ?? 0}</p>
              <p>阈值 {item.summary.thresholdsConfigured ? (item.summary.thresholdsPassed ? "通过" : "未通过") : "未配置，不代表达到 SLA"}</p>
              <p>停止原因 {item.summary.stopReason || item.stopReason || "-"}</p>
            </div>
          ) : null}
        </section>
      ) : <p className="text-sm text-slate-500">正在加载…</p>}
    </div>
    </PageFrame>
  );
}
