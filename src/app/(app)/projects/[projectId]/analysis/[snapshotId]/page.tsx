"use client";

import Link from "next/link";
import { useParams } from "next/navigation";
import { useEffect, useState } from "react";
import { AnalysisBoard } from "@/components/analysis-board";
import { PageFrame } from "@/components/page-frame";
import { Alert, Button } from "@/components/ui";
import type { AnalysisPayload } from "@/lib/analysis-export";
import { api } from "@/lib/client";
import { absoluteUrl, copyText } from "@/lib/copy-text";

type Item = { id: string; title: string; payload: AnalysisPayload; createdAt: string; createdBy: { name: string } };

export default function AnalysisSnapshotPage() {
  const { projectId, snapshotId } = useParams<{ projectId: string; snapshotId: string }>();
  const [item, setItem] = useState<Item | null>(null);
  const [error, setError] = useState("");
  const [copyNote, setCopyNote] = useState<{ ok: boolean; text: string } | null>(null);

  useEffect(() => {
    void api<{ item: Item }>(`/api/projects/${projectId}/analysis-snapshots/${snapshotId}`)
      .then((data) => setItem(data.item))
      .catch((err) => setError(err instanceof Error ? err.message : "加载失败"));
  }, [projectId, snapshotId]);

  useEffect(() => {
    if (!copyNote) return;
    const timer = window.setTimeout(() => setCopyNote(null), 3000);
    return () => window.clearTimeout(timer);
  }, [copyNote]);

  async function copyLink() {
    const url = absoluteUrl(`/projects/${projectId}/analysis/${snapshotId}`);
    try {
      await copyText(url);
      setCopyNote({ ok: true, text: url });
    } catch (err) {
      setCopyNote({ ok: false, text: err instanceof Error ? err.message : "浏览器没有写入剪贴板" });
    }
  }

  if (error) return <Alert>{error}</Alert>;
  if (!item) return <p className="text-sm text-slate-500">正在打开线上记录…</p>;

  return (
    <PageFrame
      header={(
        <div className="flex flex-wrap items-end justify-between gap-3">
          <div>
            <h2 className="text-lg font-semibold">{item.title}</h2>
            <p className="mt-1 text-sm text-slate-500">{item.createdBy.name} 保存于 {new Date(item.createdAt).toLocaleString()}。这是线上查看页，分析和用例表都在这里。</p>
          </div>
          <div className="flex gap-2">
            <Button type="button" variant="secondary" onClick={() => void copyLink()}>复制查看链接</Button>
            <Link href={`/projects/${projectId}/cases/generate`} className="inline-flex items-center text-sm text-[#4f46e5]">返回生成</Link>
          </div>
        </div>
      )}
    >
      {copyNote ? (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-4">
          <div role="dialog" aria-modal="true" aria-labelledby="copy-notice-title" className="w-full max-w-md rounded-xl border border-[#e6e9f2] bg-white p-5 shadow-lg">
            <h2 id="copy-notice-title" className={`text-lg font-semibold ${copyNote.ok ? "text-emerald-800" : "text-red-700"}`}>
              {copyNote.ok ? "复制成功" : "复制失败"}
            </h2>
            <p className="mt-2 break-all text-sm text-slate-700">{copyNote.text}</p>
          </div>
        </div>
      ) : null}
      <AnalysisBoard payload={item.payload} persisted exported={false} onlinePath={windowPath(projectId, snapshotId)} />
    </PageFrame>
  );
}

function windowPath(projectId: string, snapshotId: string) {
  return `/projects/${projectId}/analysis/${snapshotId}`;
}
