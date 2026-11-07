"use client";

import { useEffect, useState } from "react";
import { Button } from "@/components/ui";
import { absoluteUrl } from "@/lib/copy-text";
import { analysisMarkdown, caseRows, casesCsv, downloadText, type AnalysisActivity, type AnalysisCase, type AnalysisPayload, type AnalysisRole } from "@/lib/analysis-export";

const roleClass: Record<AnalysisRole, string> = {
  运营: "bg-blue-100 text-blue-800",
  代理: "bg-emerald-100 text-emerald-800",
  会员: "bg-orange-100 text-orange-800",
  系统: "bg-purple-100 text-purple-800",
  通用: "bg-slate-100 text-slate-700",
};

export function AnalysisBoard({
  payload,
  projectName,
  persisted,
  exported,
  saving,
  onlinePath,
  caseNote,
  editable,
  onChange,
  onSaveAnalysis,
  onSaveCases,
  onExported,
}: {
  payload: AnalysisPayload;
  projectName?: string;
  persisted: boolean;
  exported: boolean;
  saving?: boolean;
  onlinePath?: string;
  caseNote?: string;
  editable?: boolean;
  onChange?: (activities: AnalysisActivity[]) => void;
  onSaveAnalysis?: () => void;
  onSaveCases?: (cases: AnalysisCase[], label: string) => void;
  onExported?: (kind: "分析 Markdown" | "用例表 CSV") => void;
}) {
  const [index, setIndex] = useState(0);
  const [filter, setFilter] = useState<"all" | "focus" | "pending">("all");
  const [picked, setPicked] = useState<string[]>([]);
  const [viewUrl, setViewUrl] = useState(onlinePath || "");
  useEffect(() => {
    setViewUrl(onlinePath ? absoluteUrl(onlinePath) : "");
  }, [onlinePath]);
  const activity = payload.activities[index];
  const base = fileBase(payload.name || activity?.title || "活动分析");
  const rows = caseRows(payload.activities);
  const visible = rows.filter((row) => filter === "all" || (filter === "focus" ? row.focus === "重点" : row.confirmStatus === "待确认"));

  function exportAnalysis() {
    downloadText(`${base}-分析.md`, analysisMarkdown(payload), "text/markdown;charset=utf-8");
    onExported?.("分析 Markdown");
  }
  function exportTable() {
    downloadText(`${base}-用例表.csv`, casesCsv(payload), "text/csv;charset=utf-8");
    onExported?.("用例表 CSV");
  }
  function patchCase(originKey: string, patch: Partial<AnalysisCase>) {
    if (!onChange) return;
    onChange(payload.activities.map((item) => ({
      ...item,
      cases: item.cases.map((row) => row.originKey === originKey ? { ...row, ...patch } : row),
    })));
  }
  function removeCase(originKey: string) {
    if (!onChange) return;
    onChange(payload.activities.map((item) => ({ ...item, cases: item.cases.filter((row) => row.originKey !== originKey) })));
  }

  return (
    <div className="space-y-4">
      <div className={`rounded-md border px-3 py-2 text-sm ${persisted ? "border-emerald-200 bg-emerald-50 text-emerald-900" : "border-amber-200 bg-amber-50 text-amber-950"}`}>
        {persisted ? "已保存到平台" : "未保存"}
        {exported ? "。分析或表格已导出到浏览器默认下载目录，这不等于写入平台用例库。" : ""}
        {viewUrl ? <span> 查看链接：<a className="break-all font-medium underline" href={viewUrl}>{viewUrl}</a></span> : null}
      </div>
      {activity ? (
        <section className="space-y-4 rounded-xl border border-[#e6e9f2] bg-white p-4 shadow-sm">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="text-sm text-slate-500">第 {index + 1} 个 · 共 {payload.activities.length} 个</div>
            <div className="flex flex-wrap gap-2">
              <Button type="button" variant="secondary" disabled={index === 0} onClick={() => setIndex(index - 1)}>上一个</Button>
              <Button type="button" variant="secondary" disabled={index >= payload.activities.length - 1} onClick={() => setIndex(index + 1)}>下一个</Button>
              <Button type="button" variant="secondary" onClick={exportAnalysis}>导出分析 Markdown</Button>
              {onSaveAnalysis ? <Button type="button" disabled={saving} onClick={onSaveAnalysis}>{saving ? "正在保存…" : `保存分析到平台${projectName ? ` · ${projectName}` : ""}`}</Button> : null}
            </div>
          </div>
          <p className="text-xs text-slate-500">导出分析会下载 .md 文件，不会写入平台。</p>
          <h3 className="text-lg font-semibold">{activity.title}</h3>
          <p className="text-sm leading-6 text-slate-700">{activity.basedOnSource === false ? "没有读取到来源正文，下面不是基于原型生成的分析。" : activity.summary}</p>
          <div>
            <h4 className="text-sm font-medium">依据来源</h4>
            {payload.sources && payload.sources.length > 0 ? (
              <ul className="mt-2 space-y-1 text-sm">
                {payload.sources.map((item, sourceIndex) => (
                  <li key={`${item.url}-${sourceIndex}`} className={item.ok ? "text-slate-700" : "text-rose-700"}>
                    {item.label}：{item.ok || item.note.includes("可以在浏览器打开") ? item.note : `读取失败。${item.note}`}
                    {item.ok && item.text ? <span className="mt-1 block text-xs text-slate-500">提取到：{item.text.slice(0, 180)}</span> : null}
                  </li>
                ))}
              </ul>
            ) : <p className="mt-2 text-sm text-slate-500">没有填写原型或 UI 链接。分析只依据活动说明。</p>}
          </div>
          <div>
            <h4 className="text-sm font-medium">待确认问题</h4>
            <ul className="mt-2 list-disc space-y-1 pl-5 text-sm text-slate-700">
              {(activity.questions || []).map((item) => <li key={item}>{item}</li>)}
              {(activity.questions || []).length === 0 ? <li>当前说明没有额外的待确认问题。</li> : null}
            </ul>
          </div>
          {activity.points.length > 0 ? (
            <ul className="space-y-2 text-sm">
              {activity.points.map((point, pointIndex) => (
                <li key={`${point.text}-${pointIndex}`}><span className="mr-2 rounded bg-rose-100 px-1.5 py-0.5 text-xs text-rose-800">{point.level}</span><span className={`mr-2 rounded px-1.5 py-0.5 text-xs ${roleClass[point.role]}`}>{point.role}</span>{point.text}</li>
              ))}
            </ul>
          ) : null}
        </section>
      ) : null}
      <section id="case-table" className="rounded-xl border border-[#e6e9f2] bg-white p-4 shadow-sm">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h3 className="text-base font-semibold">测试用例</h3>
          <div className="flex flex-wrap gap-2">
            <Button type="button" variant="secondary" onClick={() => setFilter("all")}>全部</Button>
            <Button type="button" variant="secondary" onClick={() => setFilter("focus")}>重点</Button>
            <Button type="button" variant="secondary" onClick={() => setFilter("pending")}>待确认</Button>
            <Button type="button" variant="secondary" onClick={exportTable}>导出用例表 CSV</Button>
            {onSaveCases ? <Button type="button" disabled={saving || visible.length === 0} onClick={() => onSaveCases(casesFor(payload, visible.map((row) => row.no)), `当前筛选 ${visible.length} 条`)}>{saving ? "正在保存…" : `保存筛选结果到平台（${visible.length} 条）`}</Button> : null}
            {onSaveCases ? <Button type="button" disabled={saving || picked.length === 0} onClick={() => onSaveCases(casesFor(payload, picked), `已选 ${picked.length} 条`)}>{`保存所选 ${picked.length} 条`}</Button> : null}
          </div>
        </div>
        <p className="mt-1 text-xs text-slate-500">导出 CSV 只下载到浏览器默认下载目录。保存到平台会写入{projectName ? `项目「${projectName}」` : "当前项目"}的用例库。</p>
        {caseNote ? <p className="mt-2 text-sm text-emerald-700">{caseNote}</p> : null}
        <div className="mt-3 overflow-x-auto">
          <table className="w-full min-w-[1100px] border-collapse text-left text-sm">
            <thead className="bg-[#f6f7fb] text-xs text-slate-500">
              <tr>
                {["选", "编号", "重点", "状态", "角色", "来源", "依据", "步骤", "预期", ""].map((label) => <th key={label || "ops"} className="border border-[#e6e9f2] px-2 py-2 font-medium">{label}</th>)}
              </tr>
            </thead>
            <tbody>
              {visible.map((row) => {
                const item = findCase(payload, row.no);
                return (
                  <tr key={row.no} className="align-top">
                    <td className="border border-[#e6e9f2] px-2 py-2"><input type="checkbox" checked={picked.includes(row.no)} onChange={(event) => setPicked(event.target.checked ? [...picked, row.no] : picked.filter((id) => id !== row.no))} /></td>
                    <td className="border border-[#e6e9f2] px-2 py-2 font-mono text-xs">{row.no}</td>
                    <td className="border border-[#e6e9f2] px-2 py-2">{row.focus || "—"}</td>
                    <td className="border border-[#e6e9f2] px-2 py-2">{row.confirmStatus || "待确认"}{row.evidence && item?.confirmGap ? `：${item.confirmGap}` : ""}</td>
                    <td className="border border-[#e6e9f2] px-2 py-2">{row.role}</td>
                    <td className="border border-[#e6e9f2] px-2 py-2">{row.sourceType}{item?.sourceUrl ? ` ${item.sourceUrl}` : ""}</td>
                    <td className="border border-[#e6e9f2] px-2 py-2">{row.evidence}</td>
                    <td className="border border-[#e6e9f2] px-2 py-2">
                      {editable && item?.originKey ? <textarea className="min-h-20 w-64 rounded border border-[#e6e9f2] p-1" value={item.steps || ""} onChange={(event) => patchCase(item.originKey || "", { steps: event.target.value })} /> : row.steps}
                    </td>
                    <td className="border border-[#e6e9f2] px-2 py-2">
                      {editable && item?.originKey ? <textarea className="min-h-20 w-64 rounded border border-[#e6e9f2] p-1" value={item.expectedResult || ""} onChange={(event) => patchCase(item.originKey || "", { expectedResult: event.target.value })} /> : row.expected}
                    </td>
                    <td className="border border-[#e6e9f2] px-2 py-2">{editable && item?.originKey ? <button type="button" className="text-xs text-rose-700" onClick={() => removeCase(item.originKey || "")}>删除</button> : null}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </section>
    </div>
  );
}

function findCase(payload: AnalysisPayload, no: string) {
  return caseRows(payload.activities).flatMap((row, index) => {
    const item = payload.activities.flatMap((activity) => activity.cases)[index];
    return row.no === no && item ? [item] : [];
  })[0];
}

function casesFor(payload: AnalysisPayload, nos: string[]) {
  const all = payload.activities.flatMap((activity) => activity.cases);
  const wanted = new Set(caseRows(payload.activities).filter((row) => nos.includes(row.no)).map((row) => row.no));
  return caseRows(payload.activities).flatMap((row, index) => wanted.has(row.no) && all[index] ? [all[index]] : []);
}

function fileBase(name: string) {
  return name.replace(/[\\/:*?"<>|]/g, "").trim().slice(0, 40) || "活动分析";
}
