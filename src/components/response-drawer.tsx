"use client";

import { useEffect, useMemo, useState } from "react";
import { api } from "@/lib/client";

type Payload = {
  text: string;
  summary: string;
  note: string;
  source: "stored" | "summary";
  meta: { truncated: boolean; originalChars: number | null; storedChars: number; complete: boolean } | null;
};

const LINE = 20;
const WINDOW = 80;

function segmentLines(text: string) {
  const output: string[] = [];
  for (const line of text.split("\n")) {
    if (line.length <= 160) {
      output.push(line);
      continue;
    }
    for (let index = 0; index < line.length; index += 160) output.push(line.slice(index, index + 160));
  }
  return output;
}

export function ResponseDrawer({
  open,
  onClose,
  taskId,
  resultId,
  caseCode,
}: {
  open: boolean;
  onClose: () => void;
  taskId: string;
  resultId: string;
  caseCode: string;
}) {
  const [data, setData] = useState<Payload | null>(null);
  const [error, setError] = useState("");
  const [query, setQuery] = useState("");
  const [expanded, setExpanded] = useState(true);
  const [start, setStart] = useState(0);
  const [copied, setCopied] = useState("");

  useEffect(() => {
    if (!open) return;
    let ignore = false;
    setData(null);
    setError("");
    setQuery("");
    setStart(0);
    void api<Payload>(`/api/automation/tasks/${taskId}/results/${resultId}/response`)
      .then((payload) => { if (!ignore) setData(payload); })
      .catch((err) => { if (!ignore) setError(err instanceof Error ? err.message : "加载失败"); });
    return () => { ignore = true; };
  }, [open, taskId, resultId]);

  const lines = useMemo(() => segmentLines(data?.text || ""), [data]);
  const shown = useMemo(() => {
    const needle = query.trim().toLowerCase();
    if (!needle) return lines;
    return lines.filter((line) => line.toLowerCase().includes(needle));
  }, [lines, query]);
  const visible = shown.slice(start, start + WINDOW);

  async function copy() {
    try {
      await navigator.clipboard.writeText(data?.text || "");
      setCopied("已复制脱敏内容");
    } catch {
      setCopied("复制失败");
    }
  }

  if (!open) return null;
  return (
    <div className="fixed inset-0 z-50 flex justify-end bg-black/40" onClick={onClose}>
      <aside role="dialog" aria-modal="true" aria-labelledby="response-drawer-title" className="flex h-full w-full max-w-2xl flex-col bg-white shadow-xl" onClick={(event) => event.stopPropagation()}>
        <div className="flex items-center justify-between border-b border-[#e6e9f2] px-4 py-3">
          <h2 id="response-drawer-title" className="font-semibold">完整响应 · {caseCode}</h2>
          <button type="button" className="rounded-md border border-[#d5d8e8] px-3 py-1 text-sm" onClick={onClose}>关闭</button>
        </div>
        <div className="space-y-3 overflow-hidden p-4">
          {error ? <p className="rounded-md border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-800">{error}</p> : null}
          {!data && !error ? <p className="text-sm text-slate-500">正在从服务端读取脱敏响应…</p> : null}
          {data ? (
            <>
              <p className="text-sm text-slate-600">{data.note}</p>
              <div className="flex flex-wrap gap-2">
                <button type="button" className="rounded-md border border-[#d5d8e8] px-3 py-1 text-sm" onClick={() => setExpanded((value) => !value)}>{expanded ? "折叠" : "展开"}</button>
                <button type="button" className="rounded-md border border-[#d5d8e8] px-3 py-1 text-sm" onClick={() => void copy()}>复制脱敏内容</button>
                <span className="text-xs text-slate-500">{copied}</span>
              </div>
              <input className="w-full rounded-md border border-[#e6e9f2] px-3 py-2 text-sm" placeholder="搜索脱敏后的内容" value={query} onChange={(event) => { setQuery(event.target.value); setStart(0); }} />
              {expanded ? (
                <div
                  className="h-96 overflow-auto rounded-md bg-[#0f172a] font-mono text-xs leading-5 text-slate-100"
                  onScroll={(event) => setStart(Math.floor(event.currentTarget.scrollTop / LINE))}
                >
                  <div style={{ height: shown.length * LINE, position: "relative" }}>
                    <div style={{ position: "absolute", top: start * LINE, left: 0, right: 0 }}>
                      {visible.map((line, index) => (
                        <div key={`${start + index}`} className="whitespace-pre px-3">{line || " "}</div>
                      ))}
                    </div>
                  </div>
                </div>
              ) : <pre className="max-h-24 overflow-auto rounded-md bg-[#f8f9fd] p-3 text-xs">{data.summary}</pre>}
              <p className="text-xs text-slate-400">共 {shown.length} 行。页面只渲染可见片段。内容来自服务端保存的脱敏文本。</p>
            </>
          ) : null}
        </div>
      </aside>
    </div>
  );
}
