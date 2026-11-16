"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import { useParams } from "next/navigation";
import { GameDiscoveryPanel } from "@/components/game-discovery-panel";
import { GameResultTable } from "@/components/game-result-table";
import { PageFrame } from "@/components/page-frame";
import { Alert, Button } from "@/components/ui";
import { api } from "@/lib/client";
import { catalogStatusLabel, formatDuration, formatTime, gameItemStatusLabel, gameStopLabel, gameTaskStatusLabel } from "@/lib/labels";

type Item = {
  id: string;
  name: string;
  gameKey: string;
  vendor: string;
  catalogStatus: keyof typeof catalogStatusLabel;
  statusText: string;
  source: string;
  checkStatus: keyof typeof gameItemStatusLabel;
  durationMs: number | null;
  summary: string;
  skipReason: string;
  stopKind: keyof typeof gameStopLabel;
  hasScreenshot: boolean;
  network: Array<{ method: string; path: string; status: number; durationMs: number }>;
  discoveredAt: string;
};
type Task = {
  id: string;
  status: keyof typeof gameTaskStatusLabel;
  resultKind: string;
  ruleVersion: number;
  executionMode: string;
  startPath: string;
  maxGames: number;
  stopKind: keyof typeof gameStopLabel;
  errorMessage: string;
  startedAt: string | null;
  finishedAt: string | null;
  source: string;
  project: { name: string };
  environment: { name: string; host: string };
  startedBy: { name: string };
  progressText?: string;
  catalogState?: string;
  checkState?: string;
  session?: { process: string; connection: string; grant: string; message: string; nextStep: string; lastHeartbeatAt: string | null; browserClosed: boolean };
  paused?: boolean;
  patrol?: { total: number; checked: number; passed: number; failed: number; needsHuman: number; unchecked: number };
  counts?: { catalogTotal: number; planTotal: number; checked: number; unchecked: number };
  tally?: { total: number; checked: number; passed: number; opened: number; failed: number; timeout: number; skipped: number; needsHuman: number; unchecked: number; checking: number; left?: number };
  tallyBasis?: "sample" | "catalog";
  perVendor?: number | null;
  selectionMode?: "vendor" | "selected";
  nextAction?: { text: string; href: string; label: string; action?: "resume" } | null;
  catalog: {
    open?: number;
    discovered?: number;
    eligible?: number;
    attempted?: number;
    passed?: number;
    failed?: number;
    skipped?: number;
    needsHuman?: number;
    notice?: string;
    ruleLabel?: string;
    maintenance?: number;
    closed?: number;
    unknown?: number;
    diagnostics?: { reason?: string };
    integrity?: { label?: string; complete?: boolean; expectedTotal?: number | null; unique?: number; receivedPages?: number; missingPages?: number[] } | null;
    observations?: Array<{ method: string; path: string; status: number; queryNames?: string[]; review?: string; contentType?: string }>;
  } | null;
  items: Item[];
};

function exportReport(task: Task) {
  const blob = new Blob([JSON.stringify({ exportedAt: new Date().toISOString(), redacted: true, task }, null, 2)], { type: "application/json" });
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = `game-check-${task.id}.json`;
  link.click();
  URL.revokeObjectURL(url);
}

export default function GameCheckReportPage() {
  const params = useParams<{ taskId: string }>();
  const [task, setTask] = useState<Task | null>(null);
  const [reportState, setReportState] = useState<"loading" | "ready" | "error">("loading");
  const [error, setError] = useState("");
  const [stopping, setStopping] = useState(false);

  useEffect(() => {
    let ignore = false;
    async function load() {
      try {
        const data = await api<{ item: Task }>(`/api/automation/games/${params.taskId}`);
        if (!ignore) {
          setTask(data.item);
          setReportState("ready");
          setError("");
        }
      } catch (err) {
        if (!ignore) {
          setReportState("error");
          setError(err instanceof Error ? err.message : "报告没有加载");
        }
      }
    }
    void load();
    const timer = window.setInterval(() => void load(), 2000);
    return () => {
      ignore = true;
      window.clearInterval(timer);
    };
  }, [params.taskId]);

  async function resume() {
    if (!task || stopping) return;
    setStopping(true);
    setError("");
    try {
      await api(`/api/automation/games/${task.id}`, { method: "POST", body: JSON.stringify({ action: "resume" }) });
      const data = await api<{ item: Task }>(`/api/automation/games/${task.id}`);
      setTask(data.item);
    } catch (err) {
      setError(err instanceof Error ? err.message : "没有继续巡检");
    } finally {
      setStopping(false);
    }
  }

  async function stop() {
    if (!task || stopping) return;
    setStopping(true);
    try {
      await api(`/api/automation/games/${task.id}/cancel`, { method: "POST" });
      const data = await api<{ item: Task }>(`/api/automation/games/${task.id}`);
      setTask(data.item);
    } catch (err) {
      setError(err instanceof Error ? err.message : "停止失败");
    } finally {
      setStopping(false);
    }
  }

  const running = task?.status === "QUEUED" || task?.status === "RUNNING";
  const tally = task?.tally;
  const elapsed = task?.startedAt && task.finishedAt ? Math.max(0, Math.round((new Date(task.finishedAt).getTime() - new Date(task.startedAt).getTime()) / 1000)) : null;
  const sum = tally ? tally.passed + tally.opened + tally.failed + (tally.left || 0) + tally.timeout + tally.skipped + tally.needsHuman + tally.unchecked + tally.checking : 0;
  return (
    <PageFrame
      header={(
        <>
          <Link href="/automation/games" className="text-sm text-[#4f46e5]">返回上一页</Link>
          <div className="flex flex-wrap items-end justify-between gap-3">
            <div>
              <h1 className="text-xl font-semibold">游戏接入报告</h1>
              {task ? <p className="mt-1 text-sm text-slate-500">{task.project.name} · {task.environment.name} · {task.environment.host}</p> : null}
            </div>
            <div className="flex gap-2">
              {task ? <Button type="button" variant="secondary" onClick={() => exportReport(task)}>导出脱敏报告</Button> : null}
              {task?.paused ? <Button type="button" variant="secondary" disabled={stopping} onClick={() => void resume()}>{stopping ? "正在继续…" : "继续巡检"}</Button> : null}
              {running ? <Button type="button" variant="danger" disabled={stopping} onClick={() => void stop()}>{stopping ? "正在停止…" : "停止检查"}</Button> : null}
            </div>
          </div>
          {error && reportState !== "error" ? <Alert>{error}</Alert> : null}
        </>
      )}
    >
      {!task && reportState === "loading" ? <p className="text-sm text-slate-500">正在读取报告</p> : null}
      {reportState === "error" ? <Alert>报告读取失败：{error} <button className="underline" type="button" onClick={() => window.location.reload()}>重试加载</button></Alert> : null}
      {task ? (
        <div className="min-w-0 space-y-4">
          <section className="rounded-xl border border-[#e6e9f2] bg-white p-4 text-sm">
            <p className="text-slate-700">{task.project.name} · {task.environment.name}</p>
            <p className="mt-1 text-slate-500">发起人 {task.startedBy.name} · 开始 {formatTime(task.startedAt)} · 结束 {running ? "进行中" : formatTime(task.finishedAt)}{elapsed != null ? ` · 耗时 ${formatDuration(elapsed)}` : ""}</p>
            <div className="mt-3 flex flex-wrap gap-2">
              <span className="rounded-full bg-slate-100 px-2 py-0.5 text-xs text-slate-700">目录：{task.catalogState || "未知"}</span>
              <span className={`rounded-full px-2 py-0.5 text-xs ${task.checkState === "已完成" ? "bg-emerald-50 text-emerald-800" : task.checkState === "未开始" ? "bg-amber-50 text-amber-800" : "bg-slate-100 text-slate-700"}`}>检查：{task.checkState || gameTaskStatusLabel[task.status]}</span>
            </div>
            {running ? <p className="mt-3 text-slate-700">检查正在进行。请看授权浏览器里的点击，这份页面只显示已经记下来的结果。</p> : null}
            {task.nextAction ? (
              <div className="mt-3 flex flex-wrap items-center gap-3 rounded-md bg-amber-50 px-3 py-2 text-amber-950">
                <p>{task.nextAction.text}</p>
                {task.nextAction.action === "resume" ? (
                  <button type="button" className="rounded-md bg-white px-3 py-1 text-sm text-slate-800 disabled:opacity-50" disabled={stopping} onClick={() => void resume()}>{stopping ? "正在继续…" : task.nextAction.label}</button>
                ) : (
                  <Link href={task.nextAction.href} className="rounded-md bg-white px-3 py-1 text-sm text-slate-800">{task.nextAction.label}</Link>
                )}
              </div>
            ) : null}
          </section>
          {task.counts ? (
            <section className="grid gap-2 sm:grid-cols-2 lg:grid-cols-4">
              {([
                ["目录总数", task.counts.catalogTotal],
                ["抽查计划", task.counts.planTotal],
                ["已检查", task.counts.checked],
                ["未检查", task.counts.unchecked],
              ] as const).map(([label, value]) => (
                <div key={label} className="rounded-xl border border-[#e6e9f2] bg-white px-3 py-3">
                  <div className="text-xs text-slate-500">{label}</div>
                  <div className="text-xl font-semibold">{value}</div>
                </div>
              ))}
            </section>
          ) : null}
          {tally ? (
            <section className="grid gap-2 sm:grid-cols-3 lg:grid-cols-6">
              {task.selectionMode === "selected" ? <p className="sm:col-span-3 lg:col-span-6 text-sm text-slate-600">这次只检查计划中的指定游戏，不会随机抽取。计划里还没点到的游戏算未检查。</p> : null}
              {task.perVendor ? <p className="sm:col-span-3 lg:col-span-6 text-sm text-slate-600">每个厂商抽查 {task.perVendor} 个。目录总数和抽查计划分开计。计划里还没点到的游戏算未检查。</p> : null}
              {[
                [task.tallyBasis === "sample" ? "计划抽查" : "目录游戏总数", tally.total],
                ["已检查", tally.checked],
                ["进入成功", tally.passed],
                ["进入失败", tally.failed],
                ["加载超时", tally.timeout],
                ["已跳过", tally.skipped],
                ["未检查", tally.unchecked],
              ].map(([label, value]) => (
                <div key={String(label)} className="rounded-xl border border-[#e6e9f2] bg-white px-3 py-3">
                  <div className="text-xs text-slate-500">{label}</div>
                  <div className="text-xl font-semibold">{value}</div>
                </div>
              ))}
              {tally.left ? <div className="rounded-xl border border-[#e6e9f2] bg-white px-3 py-3"><div className="text-xs text-slate-500">站点已离开</div><div className="text-xl font-semibold">{tally.left}</div></div> : null}
              {tally.opened > 0 ? <div className="rounded-xl border border-[#e6e9f2] bg-white px-3 py-3"><div className="text-xs text-slate-500">游戏入口已打开</div><div className="text-xl font-semibold">{tally.opened}</div></div> : null}
              {tally.needsHuman > 0 ? <div className="rounded-xl border border-[#e6e9f2] bg-white px-3 py-3"><div className="text-xs text-slate-500">待人工确认</div><div className="text-xl font-semibold">{tally.needsHuman}</div></div> : null}
            </section>
          ) : null}
          {tally && sum !== tally.total ? <p className="text-xs text-amber-800">统计没有对齐：分类合计 {sum}，结果范围 {tally.total}。</p> : null}
          <GameResultTable key={`${task.status}-${task.items.length}`} taskId={task.id} />
          <details className="rounded-xl border border-[#e6e9f2] bg-white p-4 text-sm">
            <summary className="cursor-pointer font-medium">技术诊断</summary>
            <div className="mt-3 space-y-2 text-xs text-slate-600">
              <p>规则 {task.catalog?.ruleLabel || (task.ruleVersion ? `已确认判据 v${task.ruleVersion}` : "未确认")} · 目录来源 {task.source} {task.startPath}</p>
              {task.catalog?.integrity ? <p>totalRecord {task.catalog.integrity.expectedTotal ?? "无"} · 已收到 {task.catalog.integrity.receivedPages ?? "无"} 页 · 去重 {task.catalog.integrity.unique ?? "无"} · 缺少 {(task.catalog.integrity.missingPages || []).join("、") || "无"} 页 · {task.catalog.integrity.label || ""}</p> : null}
              {task.catalog ? <p>目录计数：已开启 {task.catalog.open || 0} · 维护中 {task.catalog.maintenance || 0} · 已关闭 {task.catalog.closed || 0} · 页面未标注 {task.catalog.unknown || 0} · 采集 {task.catalog.discovered || 0}</p> : null}
              {task.errorMessage ? <p>任务记录：{task.errorMessage}</p> : null}
              {task.stopKind !== "NONE" ? <p>停止原因：{gameStopLabel[task.stopKind]}</p> : null}
              {task.progressText ? <p>{task.progressText}</p> : null}
              {task.session ? <p>会话：{task.session.message}</p> : null}
              {task.catalog?.notice ? <p>{task.catalog.notice}</p> : null}
            </div>
            <div className="mt-3">
              <GameDiscoveryPanel
                quiet
                key={`${task.status}-${task.items.length}`}
                taskId={task.id}
                meta={{ catalogSource: task.source, ruleLabel: task.catalog?.ruleLabel, ruleConfirmed: task.ruleVersion > 0, scannedAt: task.startedAt || undefined, startPath: task.startPath, environmentName: task.environment.name, notice: task.catalog?.notice }}
              />
            </div>
          </details>
        </div>
      ) : null}
    </PageFrame>
  );
}
