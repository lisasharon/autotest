"use client";

import { useEffect, useState } from "react";
import { PageFrame } from "@/components/page-frame";
import { Alert, Button, Field, TextArea, TextInput } from "@/components/ui";
import { api } from "@/lib/client";
import { formatTime } from "@/lib/labels";

type Version = { id: string; version: number; body: string; note: string; status: "PUBLISHED" | "RETIRED"; publishedAt: string | null; createdBy: string };
type Suggestion = { id: string; baseVersion: number; body: string; note: string; createdAt: string; createdBy: string; projectName: string };

export default function AgentPromptsPage() {
  const [versions, setVersions] = useState<Version[]>([]);
  const [suggestions, setSuggestions] = useState<Suggestion[]>([]);
  const [body, setBody] = useState("");
  const [note, setNote] = useState("");
  const [drafts, setDrafts] = useState<Record<string, string>>({});
  const [error, setError] = useState("");
  const [pending, setPending] = useState("");

  async function load() {
    const data = await api<{ versions: Version[]; suggestions: Suggestion[] }>("/api/admin/agent-prompts");
    setVersions(data.versions);
    setSuggestions(data.suggestions);
    const current = data.versions.find((item) => item.status === "PUBLISHED");
    setBody((value) => value || current?.body || "");
    setDrafts((currentDrafts) => {
      const next = { ...currentDrafts };
      for (const item of data.suggestions) if (next[item.id] === undefined) next[item.id] = item.body;
      return next;
    });
  }

  useEffect(() => {
    void load().catch((err: Error) => setError(err.message));
  }, []);

  async function post(action: string, extra: Record<string, unknown>, key: string) {
    setPending(key);
    setError("");
    try {
      const data = await api<{ versions: Version[]; suggestions: Suggestion[] }>("/api/admin/agent-prompts", {
        method: "POST",
        body: JSON.stringify({ action, ...extra }),
      });
      setVersions(data.versions);
      setSuggestions(data.suggestions);
      if (action === "publish") setNote("");
    } catch (err) {
      setError(err instanceof Error ? err.message : "操作失败");
    } finally {
      setPending("");
    }
  }

  return (
    <PageFrame
      header={(
        <>
          <div>
            <h1 className="text-2xl font-semibold">Agent 提示词</h1>
            <p className="mt-1 max-w-3xl text-sm text-slate-600">这里只维护生成用例的提示词版本。发布和回退都由管理员确认。反馈不会自动扩大模型权限或工具范围，也不会训练模型。</p>
          </div>
          {error ? <Alert>{error}</Alert> : null}
        </>
      )}
    >
      <div className="space-y-4">
        <section className="rounded-xl border border-[#e6e9f2] bg-white p-4 shadow-sm">
          <h2 className="font-medium">发布新版本</h2>
          <div className="mt-3 grid gap-3">
            <Field label="提示词"><TextArea className="min-h-40 font-mono text-xs" value={body} onChange={(event) => setBody(event.target.value)} /></Field>
            <Field label="变更说明"><TextInput value={note} onChange={(event) => setNote(event.target.value)} placeholder="说明这次改了什么" /></Field>
            <div className="flex flex-wrap gap-2">
              <Button disabled={pending !== ""} onClick={() => void post("publish", { body, note }, "publish")}>{pending === "publish" ? "正在发布…" : "发布为当前版本"}</Button>
              <Button variant="secondary" disabled={pending !== ""} onClick={() => void post("suggest", {}, "suggest")}>{pending === "suggest" ? "正在整理…" : "根据反馈整理建议"}</Button>
            </div>
            <p className="text-xs text-slate-500">整理建议只摘录人工填写的退回和修改原因，不会调用模型，也不会直接发布。</p>
          </div>
        </section>
        {suggestions.length > 0 ? (
          <section className="space-y-3">
            {suggestions.map((item) => (
              <article key={item.id} className="rounded-xl border border-[#e6e9f2] bg-white p-4 text-sm shadow-sm">
                <h2 className="font-medium">待审核建议 · 基于版本 {item.baseVersion}</h2>
                <p className="mt-1 text-xs text-slate-500">{item.createdBy} · {formatTime(item.createdAt)}{item.projectName ? ` · ${item.projectName}` : ""}</p>
                <p className="mt-2 whitespace-pre-wrap text-slate-600">{item.note}</p>
                <TextArea className="mt-3 min-h-32 font-mono text-xs" value={drafts[item.id] ?? item.body} onChange={(event) => setDrafts({ ...drafts, [item.id]: event.target.value })} />
                <div className="mt-3 flex gap-2">
                  <Button disabled={pending !== ""} onClick={() => void post("publish", { body: drafts[item.id] ?? item.body, note: `采纳建议，基于版本 ${item.baseVersion}`, suggestionId: item.id }, item.id)}>发布这条建议</Button>
                  <Button variant="secondary" disabled={pending !== ""} onClick={() => void post("dismiss", { id: item.id }, `dismiss-${item.id}`)}>忽略</Button>
                </div>
              </article>
            ))}
          </section>
        ) : null}
        <section className="rounded-xl border border-[#e6e9f2] bg-white shadow-sm">
          <table className="w-full min-w-[720px] text-left text-sm">
            <thead className="bg-[#f8f9fd] text-xs text-slate-500">
              <tr>
                <th className="px-4 py-2 font-medium">版本</th>
                <th className="px-3 py-2 font-medium">状态</th>
                <th className="px-3 py-2 font-medium">说明</th>
                <th className="px-3 py-2 font-medium">发布</th>
                <th className="px-3 py-2 font-medium">操作</th>
              </tr>
            </thead>
            <tbody>
              {versions.map((item) => (
                <tr key={item.id} className="border-t border-[#f1f3f8] align-top">
                  <td className="px-4 py-2">v{item.version}</td>
                  <td className="px-3 py-2">{item.status === "PUBLISHED" ? "当前版本" : "已停用"}</td>
                  <td className="px-3 py-2">
                    <div>{item.note}</div>
                    <pre className="mt-2 max-h-32 overflow-auto whitespace-pre-wrap rounded bg-[#f8f9fd] p-2 text-xs text-slate-600">{item.body}</pre>
                  </td>
                  <td className="px-3 py-2 text-xs text-slate-500">{item.createdBy}<br />{formatTime(item.publishedAt)}</td>
                  <td className="px-3 py-2">
                    {item.status === "RETIRED" ? <Button variant="secondary" disabled={pending !== ""} onClick={() => void post("rollback", { id: item.id }, item.id)}>回退到此版本</Button> : "正在使用"}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </section>
      </div>
    </PageFrame>
  );
}
