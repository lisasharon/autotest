"use client";

import { Fragment, useEffect, useState } from "react";
import { Alert, Badge, Button, Field, Pagination, Select, TextInput } from "@/components/ui";
import { api } from "@/lib/client";
import { copyText } from "@/lib/copy-text";
import { formatTime } from "@/lib/labels";

type Row = {
  id: string;
  name: string;
  gameKey: string;
  vendor: string;
  category: string;
  catalogStatus: string;
  preStatus: string;
  result: string;
  resultLabel: string;
  durationMs: number | null;
  evidence: string;
  requestSummary: string;
  failureReason: string;
  resultDetail: string;
  stage?: string;
  checkedAt: string;
  hasScreenshot: boolean;
};

const catalogLabel: Record<string, string> = {
  OPEN: "已开启",
  MAINTENANCE: "维护中",
  CLOSED: "关闭",
  UNKNOWN: "页面未标注",
};

function resultTone(label: string) {
  if (label === "进入成功" || label === "画面已就绪" || label === "启动成功" || label === "入口已打开" || label === "游戏入口已打开") return "PASSED";
  if (label === "进入失败" || label === "加载失败" || label === "站点已离开" || label === "定位失败" || label === "没找到卡片" || label === "启动失败") return "FAILED";
  if (label === "加载超时" || label === "超时" || label === "启动超时") return "TIMEOUT";
  if (label === "已跳过") return "SKIPPED";
  if (label === "待确认" || label === "待人工确认" || label === "需要人工继续" || label === "未确认") return "NEEDS_HUMAN";
  if (label === "检查中") return "CHECKING";
  return "UNCHECKED";
}

export function GameResultTable({ taskId }: { taskId: string }) {
  const [query, setQuery] = useState({ page: 1, pageSize: 20, q: "", status: "", result: "", vendor: "" });
  const [rows, setRows] = useState<Row[]>([]);
  const [gameKeys, setGameKeys] = useState<string[]>([]);
  const [vendors, setVendors] = useState<string[]>([]);
  const [total, setTotal] = useState(0);
  const [copied, setCopied] = useState("");
  const [openId, setOpenId] = useState("");
  const [message, setMessage] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [queryReady, setQueryReady] = useState(false);

  useEffect(() => {
    void load(query);
  }, [taskId]);

  async function load(next: typeof query) {
    setBusy(true);
    setError("");
    setCopied("");
    try {
      const data = await api<{ total: number; items: Row[]; gameKeys?: string[]; vendors?: string[] }>("/api/automation/games/discovery", {
        method: "POST",
        body: JSON.stringify({ taskId, section: "results", ...next }),
      });
      setRows(data.items);
      setGameKeys(data.gameKeys || []);
      setVendors(data.vendors || []);
      setTotal(data.total);
    } catch (err) {
      setRows([]);
      setGameKeys([]);
      setVendors([]);
      setTotal(0);
      setError(err instanceof Error ? err.message : "结果没有加载");
    } finally {
      setBusy(false);
    }
  }

  async function copy(scope: "filtered" | "all", format: "tsv" | "json") {
    setMessage("");
    try {
      const data = await api<{ text: string; count: number }>("/api/automation/games/discovery", {
        method: "POST",
        body: JSON.stringify({ taskId, section: "results", format, scope, ...query }),
      });
      await copyText(data.text);
      setMessage(`已复制 ${data.count} 行${format === "json" ? " JSON" : ""}`);
    } catch (err) {
      setMessage(err instanceof Error ? err.message : "复制失败");
    }
  }

  async function confirmSeen(itemId: string) {
    setMessage("");
    setError("");
    try {
      await api("/api/automation/games/" + taskId, { method: "POST", body: JSON.stringify({ itemId, seen: true }) });
      setMessage("已记录人工确认看见画面。没有代点，也不是投注成功。");
      await load(query);
    } catch (err) {
      setError(err instanceof Error ? err.message : "没有保存确认");
    }
  }

  return (
    <section id="results" className="min-w-0 rounded-xl border border-[#e6e9f2] bg-white p-4">
      <h2 className="text-sm font-medium">游戏结果</h2>
      {error ? <Alert>{error}</Alert> : null}
      {message ? <Alert tone={message.startsWith("已复制") || message.startsWith("已记录") ? "info" : "error"}>{message}</Alert> : null}
      <form className="mt-3 flex flex-wrap items-end gap-2" autoComplete="off" onSubmit={(event) => event.preventDefault()}>
        <Field label="厂商">
          <div className="w-36">
            <Select value={query.vendor} onChange={(event) => { const next = { ...query, vendor: event.target.value, page: 1 }; setQuery(next); void load(next); }}>
              <option value="">全部</option>
              {vendors.map((vendor) => <option key={vendor} value={vendor}>{vendor}</option>)}
            </Select>
          </div>
        </Field>
        <Field label="名称 / ID">
          <div className="w-52">
            <TextInput name="game-result-query" inputMode="text" autoComplete="off" autoCorrect="off" spellCheck={false} readOnly={!queryReady} placeholder="游戏名称或 ID" value={query.q} onMouseDown={(event) => { event.currentTarget.readOnly = false; setQueryReady(true); }} onFocus={(event) => { event.currentTarget.readOnly = false; setQueryReady(true); }} onChange={(event) => setQuery({ ...query, q: event.target.value })} onKeyDown={(event) => { if (event.key === "Enter") void load({ ...query, page: 1 }); }} />
          </div>
        </Field>
        <Field label="目录状态">
          <div className="w-36">
            <Select value={query.status} onChange={(event) => { const next = { ...query, status: event.target.value, page: 1 }; setQuery(next); void load(next); }}>
              <option value="">全部</option>
              <option value="OPEN">已开启</option>
              <option value="UNKNOWN">页面未标注</option>
              <option value="MAINTENANCE">维护中</option>
              <option value="CLOSED">关闭</option>
            </Select>
          </div>
        </Field>
        <Field label="检查结果">
          <div className="w-36">
          <Select value={query.result} onChange={(event) => { const next = { ...query, result: event.target.value, page: 1 }; setQuery(next); void load(next); }}>
            <option value="">全部</option>
            <option value="NOT_PASSED">未成功进入</option>
            <option value="PASSED">进入成功</option>
            <option value="FAILED">进入失败</option>
            <option value="LEFT">站点已离开</option>
            <option value="TIMEOUT">加载超时</option>
            <option value="SKIPPED">已跳过</option>
            <option value="NEEDS_HUMAN">待确认</option>
            <option value="UNCHECKED">未检查</option>
            <option value="CHECKING">检查中</option>
          </Select>
          </div>
        </Field>
        <Button type="button" variant="secondary" disabled={busy} onClick={() => void load({ ...query, page: 1 })}>筛选</Button>
        <Button type="button" variant="secondary" disabled={busy} onClick={() => { const next = { page: 1, pageSize: 20, q: "", status: "", result: "", vendor: "" }; setQuery(next); void load(next); }}>重置</Button>
      </form>
      <div className="mt-2 flex flex-wrap items-center justify-between gap-2 text-xs text-slate-500">
        <span>{busy ? "正在读取结果" : `当前筛选 ${total} 条，每页 20 条`}</span>
        <span className="flex gap-2">
          <button type="button" className="text-[#4338ca]" onClick={() => void copy("filtered", "tsv")}>复制筛选</button>
          <button type="button" className="text-[#4338ca]" onClick={() => void copy("all", "json")}>复制全部 JSON</button>
        </span>
      </div>
      <div className="mt-3 max-w-full overflow-x-auto">
        <table className="w-full min-w-[640px] text-left text-sm [&_td]:align-middle [&_th]:align-middle">
          <thead className="text-xs text-slate-400">
            <tr>
              <th className="py-2">游戏名称</th>
              <th>游戏 ID</th>
              <th>厂商</th>
              <th>分类</th>
              <th>目录状态</th>
              <th>检查结果</th>
              <th>检查时间</th>
              <th>操作</th>
            </tr>
          </thead>
          <tbody>
            {rows.length === 0 ? <tr><td className="py-3 text-slate-500" colSpan={8}>{error ? "结果没有加载" : busy ? "正在读取结果" : "这个筛选条件下没有结果。"}</td></tr> : rows.map((row) => (
              <Fragment key={row.id}>
                <tr className="border-t border-[#f1f3f8]">
                  <td className="max-w-40 truncate py-2">{row.name}</td>
                  <td className="font-mono text-xs">{row.gameKey || "无标识"}</td>
                  <td>{row.vendor || "—"}</td>
                  <td className="text-xs">{row.category || "—"}</td>
                  <td><Badge value={row.catalogStatus}>{catalogLabel[row.catalogStatus] || "页面未标注"}</Badge></td>
                  <td>
                    <Badge value={resultTone(row.resultLabel)}>{row.resultLabel}</Badge>
                  </td>
                  <td className="text-xs text-slate-500">{row.checkedAt ? formatTime(row.checkedAt) : "—"}</td>
                  <td><button type="button" className="text-[#4338ca]" onClick={() => setOpenId(openId === row.id ? "" : row.id)}>{openId === row.id ? "收起" : "查看详情"}</button></td>
                </tr>
                {openId === row.id ? (
                  <tr key={`${row.id}-detail`} className="border-t border-[#f6f7fb] bg-[#f8f9fc]">
                    <td className="px-2 py-3 text-xs text-slate-700" colSpan={8}>
                      <p>目录状态和检查结果分开记录。目录状态来自页面文字，检查结果只在实际点击进入后才有。</p>
                      {row.durationMs != null ? <p className="mt-1">等待时长 {row.durationMs} ms</p> : null}
                      {row.evidence ? <p className="mt-1">判定依据：{row.evidence}</p> : <p className="mt-1">没有判定依据。</p>}
                      {row.failureReason ? <p className="mt-1">说明：{row.failureReason}</p> : null}
                      {row.requestSummary ? <p className="mt-1">相关请求：{row.requestSummary}</p> : null}
                      {row.hasScreenshot ? <a className="mt-1 inline-block text-[#4338ca]" href={`/api/automation/games/${taskId}/items/${row.id}/screenshot`}>诊断截图</a> : null}
                      {row.stage?.includes("需要人工确认") ? <button className="mt-1 block text-[#4338ca]" type="button" onClick={() => void confirmSeen(row.id)}>确认看见画面，不投注</button> : null}
                    </td>
                  </tr>
                ) : null}
              </Fragment>
            ))}
          </tbody>
        </table>
      </div>
      <Pagination align="end" page={query.page} pageSize={query.pageSize} total={total} onPage={(page) => { const next = { ...query, page }; setQuery(next); void load(next); }} />
      {query.result && query.result !== "PASSED" ? (
        <div className="mt-3 rounded-lg border border-[#e6e9f2] bg-[#f8f9fc] p-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <p className="text-sm font-medium text-slate-700">筛选出的游戏 ID（{gameKeys.length}）</p>
            <Button type="button" variant="secondary" disabled={gameKeys.length === 0} onClick={() => {
              void copyText(gameKeys.join(" ")).then(() => setCopied(`已复制 ${gameKeys.length} 个游戏 ID`)).catch((err: Error) => setCopied(err.message || "复制失败"));
            }}>复制</Button>
          </div>
          <p className="mt-2 break-all font-mono text-xs text-slate-600">{gameKeys.length > 0 ? gameKeys.join(" ") : "这个筛选下没有游戏 ID。"}</p>
          {copied ? <p className="mt-2 text-xs text-slate-500">{copied}</p> : null}
        </div>
      ) : null}
    </section>
  );
}
