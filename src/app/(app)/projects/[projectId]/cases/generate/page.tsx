"use client";

import Link from "next/link";
import { useParams, useSearchParams } from "next/navigation";
import { useEffect, useRef, useState } from "react";
import { AnalysisBoard } from "@/components/analysis-board";
import { PageFrame } from "@/components/page-frame";
import { Alert, Button, Field, TextArea, TextInput } from "@/components/ui";
import type { AnalysisActivity, AnalysisCase, AnalysisPayload } from "@/lib/analysis-export";
import { api } from "@/lib/client";

type Result = AnalysisPayload;
type SnapshotItem = { id: string; title: string; createdAt: string };

export default function GenerateCasesPage() {
  const { projectId } = useParams<{ projectId: string }>();
  const source = useSearchParams().get("source");
  const prototypeRef = useRef<HTMLTextAreaElement>(null);
  const uiRef = useRef<HTMLTextAreaElement>(null);
  const [name, setName] = useState("");
  const [description, setDescription] = useState("");
  const [prototypeUrl, setPrototypeUrl] = useState("");
  const [uiUrl, setUiUrl] = useState("");
  const [result, setResult] = useState<Result | null>(null);
  const [clientKey, setClientKey] = useState("");
  const [projectName, setProjectName] = useState("");
  const [onlinePath, setOnlinePath] = useState("");
  const [snapshots, setSnapshots] = useState<SnapshotItem[]>([]);
  const [persisted, setPersisted] = useState(false);
  const [exported, setExported] = useState(false);
  const [caseNote, setCaseNote] = useState("");
  const [error, setError] = useState("");
  const [pending, setPending] = useState(false);
  const [publishing, setPublishing] = useState(false);
  const [savingCases, setSavingCases] = useState(false);

  useEffect(() => {
    const node = source === "ui" ? uiRef.current : source === "prototype" ? prototypeRef.current : null;
    node?.focus();
  }, [source]);

  useEffect(() => {
    void api<{ items: SnapshotItem[] }>(`/api/projects/${projectId}/analysis-snapshots`)
      .then((data) => setSnapshots(data.items))
      .catch(() => undefined);
    void api<{ item: { name: string } }>(`/api/projects/${projectId}`)
      .then((data) => setProjectName(data.item.name))
      .catch(() => undefined);
  }, [projectId]);

  useEffect(() => {
    const onLeave = (event: BeforeUnloadEvent) => {
      if (!result || persisted) return;
      event.preventDefault();
    };
    window.addEventListener("beforeunload", onLeave);
    return () => window.removeEventListener("beforeunload", onLeave);
  }, [result, persisted]);

  async function run(save: boolean, onlyFocus: boolean) {
    setPending(true);
    setError("");
    try {
      const data = await api<Result>(`/api/projects/${projectId}/cases/generate`, {
        method: "POST",
        body: JSON.stringify({ name, description, prototypeUrls: lines(prototypeUrl), uiUrls: lines(uiUrl), save, onlyFocus }),
      });
      setResult({ ...data, name: name || data.name });
      setClientKey(newClientKey());
      setPersisted(false);
      setExported(false);
      setOnlinePath("");
      setCaseNote("");
      return data;
    } catch (err) {
      setError(err instanceof Error ? err.message : "生成失败");
      return null;
    } finally {
      setPending(false);
    }
  }

  async function analyze() {
    await run(false, false);
  }

  async function makeTable() {
    const data = result ?? await run(false, false);
    if (!data) return;
    window.setTimeout(() => document.getElementById("case-table")?.scrollIntoView({ behavior: "smooth", block: "start" }), 50);
  }

  function markDirty() {
    setPersisted(false);
    setCaseNote("");
  }

  async function publish() {
    if (!result) return;
    setPublishing(true);
    setError("");
    try {
      const saved = await api<{ item: SnapshotItem }>(`/api/projects/${projectId}/analysis-snapshots`, {
        method: "POST",
        body: JSON.stringify({
          title: name.trim() || result.activities[0]?.title || "活动分析",
          clientKey,
          payload: {
            name,
            description,
            prototypeUrls: lines(prototypeUrl),
            uiUrls: lines(uiUrl),
            sources: result.sources,
            activities: result.activities,
          },
        }),
      });
      const path = `/projects/${projectId}/analysis/${saved.item.id}`;
      setOnlinePath(path);
      setPersisted(true);
      setSnapshots((items) => [saved.item, ...items.filter((item) => item.id !== saved.item.id)].slice(0, 20));
    } catch (err) {
      setError(err instanceof Error ? err.message : "线上保存失败");
    } finally {
      setPublishing(false);
    }
  }

  async function saveCases(cases: AnalysisCase[], label: string) {
    if (!result || savingCases || publishing) return;
    if (cases.length === 0) {
      setError("没有可保存的用例");
      return;
    }
    setSavingCases(true);
    setError("");
    try {
      const saved = await api<{ created: number; reused: number; failed: number }>(`/api/projects/${projectId}/cases/generated`, {
        method: "POST",
        body: JSON.stringify({ cases }),
      });
      setCaseNote(`${label}已写入项目「${projectName || "当前项目"}」的用例库：新建 ${saved.created} 条，重复跳过 ${saved.reused} 条，失败 ${saved.failed} 条。`);
      setPersisted(true);
    } catch (err) {
      setError(err instanceof Error ? err.message : "用例保存失败，生成结果还在，可以重试");
    } finally {
      setSavingCases(false);
    }
  }

  return (
    <PageFrame
      header={(
        <>
          <div className="flex flex-wrap items-end justify-between gap-3">
            <div>
              <h2 className="text-lg font-semibold">生成测试用例</h2>
              <p className="mt-1 text-sm text-slate-500">原型图和 UI 图是两个入口，各自可以贴多条链接，一行一条。活动说明可以不填，原型里已有说明时不用再贴一遍。</p>
            </div>
            <Link href={`/projects/${projectId}/cases`} className="text-sm text-[#4f46e5]">返回用例列表</Link>
          </div>
          {error ? <Alert>{error}</Alert> : null}
        </>
      )}
    >
      <div className="space-y-4">
      <section className="grid gap-3 rounded-xl border border-[#e6e9f2] bg-white p-4 shadow-sm">
        <Field label="活动名称"><TextInput value={name} onChange={(event) => setName(event.target.value)} placeholder="红包兑换" /></Field>
        <div className="grid gap-3 md:grid-cols-2">
          <div id="prototype-links" className={`rounded-lg border p-3 ${source === "prototype" ? "border-[#4f46e5] bg-[#f7f6ff]" : "border-[#e6e9f2]"}`}>
            <Field label="原型图链接">
              <TextArea ref={prototypeRef} className="min-h-28" value={prototypeUrl} onChange={(event) => setPrototypeUrl(event.target.value)} placeholder={"一行一条原型地址\nhttps://..."} />
            </Field>
          </div>
          <div id="ui-links" className={`rounded-lg border p-3 ${source === "ui" ? "border-[#4f46e5] bg-[#f7f6ff]" : "border-[#e6e9f2]"}`}>
            <Field label="UI 图链接">
              <TextArea ref={uiRef} className="min-h-28" value={uiUrl} onChange={(event) => setUiUrl(event.target.value)} placeholder={"一行一条 UI 图地址\nhttps://..."} />
            </Field>
          </div>
        </div>
        <Field label="活动说明（可选）">
          <TextArea className="min-h-36" value={description} onChange={(event) => setDescription(event.target.value)} placeholder="可选。原型图里已有说明时可以留空。" />
        </Field>
        <div className="md:col-span-2 flex flex-wrap gap-2">
          <Button type="button" disabled={pending} onClick={() => void analyze()}>{pending ? "正在生成…" : "生成分析"}</Button>
          <Button type="button" variant="secondary" disabled={pending} onClick={() => void makeTable()}>生成测试用例表格</Button>
          <Button type="button" variant="secondary" disabled={savingCases || !result} onClick={() => void saveCases((result?.activities.flatMap((item) => item.cases) || []).filter((item) => item.focus), "重点用例")}>保存重点用例到平台</Button>
          <Button type="button" variant="secondary" disabled={savingCases || !result} onClick={() => void saveCases(result?.activities.flatMap((item) => item.cases) || [], "全部用例")}>保存全部用例到平台</Button>
        </div>
      </section>
      {snapshots.length > 0 ? (
        <section className="rounded-xl border border-[#e6e9f2] bg-white p-4 shadow-sm">
          <h3 className="text-sm font-medium">已保存在线上</h3>
          <ul className="mt-2 space-y-1 text-sm">
            {snapshots.map((item) => (
              <li key={item.id}>
                <Link className="text-[#4f46e5]" href={`/projects/${projectId}/analysis/${item.id}`}>{item.title}</Link>
                <span className="ml-2 text-xs text-slate-400">{new Date(item.createdAt).toLocaleString()}</span>
              </li>
            ))}
          </ul>
        </section>
      ) : null}
      {result ? (
        <AnalysisBoard
          payload={{ ...result, name: name || result.name, prototypeUrls: lines(prototypeUrl), uiUrls: lines(uiUrl) }}
          projectName={projectName}
          persisted={persisted}
          exported={exported}
          saving={publishing || savingCases}
          onlinePath={onlinePath}
          caseNote={caseNote ? `${caseNote} 可前往用例列表查看。` : ""}
          editable
          onChange={(activities: AnalysisActivity[]) => { setResult({ ...result, activities }); markDirty(); }}
          onSaveAnalysis={() => void publish()}
          onSaveCases={(cases, label) => void saveCases(cases, label)}
          onExported={() => setExported(true)}
        />
      ) : null}
      </div>
    </PageFrame>
  );
}

function newClientKey() {
  const cryptoApi = globalThis.crypto;
  if (cryptoApi && typeof cryptoApi.randomUUID === "function") return cryptoApi.randomUUID();
  const bytes = new Uint8Array(16);
  if (cryptoApi && typeof cryptoApi.getRandomValues === "function") cryptoApi.getRandomValues(bytes);
  else for (let index = 0; index < bytes.length; index += 1) bytes[index] = Math.floor(Math.random() * 256);
  bytes[6] = (bytes[6] & 0x0f) | 0x40;
  bytes[8] = (bytes[8] & 0x3f) | 0x80;
  const hex = [...bytes].map((item) => item.toString(16).padStart(2, "0")).join("");
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
}

function lines(value: string) {
  return value.split(/\n/).map((item) => item.trim()).filter(Boolean);
}
