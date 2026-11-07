"use client";

import { useParams } from "next/navigation";
import { useEffect, useState, type FormEvent } from "react";
import { PageFrame } from "@/components/page-frame";
import { Alert, Button, Field, Select, TextArea, TextInput } from "@/components/ui";
import { api } from "@/lib/client";
import { feedbackDecisionLabel, formatTime, knowledgeKindLabel } from "@/lib/labels";

type Knowledge = {
  id: string;
  kind: keyof typeof knowledgeKindLabel;
  title: string;
  body: string;
  status: "ACTIVE" | "SUGGESTED";
  createdBy: string;
  updatedAt: string;
};
type Summary = {
  accepted: number;
  revised: number;
  rejected: number;
  knowledge: number;
  saved: number;
  executed: number;
  passed: number;
  failed: number;
  failures: string[];
  reasons: Array<{ id: string; taskId: string; caseIndex: number; decision: keyof typeof feedbackDecisionLabel; caseTitle: string; reason: string; updatedAt: string }>;
  note: string;
};

const empty = { kind: "RULE", title: "", body: "" };

export default function LearningPage() {
  const { projectId } = useParams<{ projectId: string }>();
  const [items, setItems] = useState<Knowledge[]>([]);
  const [summary, setSummary] = useState<Summary | null>(null);
  const [form, setForm] = useState(empty);
  const [error, setError] = useState("");
  const [pending, setPending] = useState(false);

  async function load() {
    const [knowledge, stats] = await Promise.all([
      api<{ items: Knowledge[] }>(`/api/projects/${projectId}/knowledge`),
      api<Summary>(`/api/projects/${projectId}/learning`),
    ]);
    setItems(knowledge.items);
    setSummary(stats);
  }

  useEffect(() => {
    void load().catch((err: Error) => setError(err.message));
  }, [projectId]);

  async function createKnowledge(event: FormEvent) {
    event.preventDefault();
    setPending(true);
    setError("");
    try {
      await api(`/api/projects/${projectId}/knowledge`, { method: "POST", body: JSON.stringify({ ...form, status: "ACTIVE" }) });
      setForm(empty);
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : "保存失败");
    } finally {
      setPending(false);
    }
  }

  async function removeFeedback(taskId: string, caseIndex: number) {
    if (!window.confirm("确定删除这条反馈？")) return;
    setError("");
    try {
      await api(`/api/agent/tasks/${taskId}/feedback`, { method: "DELETE", body: JSON.stringify({ caseIndex }) });
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : "删除失败");
    }
  }

  async function act(id: string, method: "DELETE" | "POST") {
    if (method === "DELETE" && !window.confirm("确定删除这条项目知识？删除后不再参与生成。")) return;
    setError("");
    try {
      await api(`/api/projects/${projectId}/knowledge/${id}`, {
        method,
        body: method === "POST" ? JSON.stringify({ action: "confirm" }) : undefined,
      });
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : "操作失败");
    }
  }

  const cards = summary ? [
    ["采纳", summary.accepted],
    ["修改后采纳", summary.revised],
    ["退回", summary.rejected],
    ["已确认知识", summary.knowledge],
    ["已保存用例", summary.saved],
    ["已执行", summary.executed],
    ["执行通过", summary.passed],
    ["执行失败", summary.failed],
  ] : [];

  return (
    <PageFrame
      header={(
        <>
          <div>
            <h2 className="text-lg font-semibold">项目经验</h2>
            <p className="mt-1 text-sm text-slate-500">知识只属于当前项目。待审核内容不会参与生成，确认后才会被后续 Agent 任务检索。</p>
          </div>
          {error ? <Alert>{error}</Alert> : null}
        </>
      )}
    >
      <div className="space-y-4">
        <section className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
          {cards.map(([label, value]) => (
            <article key={label} className="rounded-xl border border-[#e6e9f2] bg-white px-4 py-3 shadow-sm">
              <div className="text-xs text-slate-500">{label}</div>
              <div className="mt-1 text-2xl font-semibold">{value}</div>
            </article>
          ))}
        </section>
        {summary ? <p className="text-xs text-slate-500">{summary.note}</p> : null}
        {summary && summary.reasons.length > 0 ? (
          <section className="rounded-xl border border-[#e6e9f2] bg-white p-4 text-sm shadow-sm">
            <h3 className="font-medium">最近需要人工修改的原因</h3>
            <ul className="mt-2 space-y-2">
              {summary.reasons.map((item) => (
                <li key={`${item.updatedAt}-${item.caseTitle}`}>
                  <span className="text-xs text-slate-400">{feedbackDecisionLabel[item.decision]} · {formatTime(item.updatedAt)}</span>
                  <span className="mt-1 block">{item.caseTitle}：{item.reason}</span>
                  <button type="button" className="mt-1 text-xs text-red-700" onClick={() => void removeFeedback(item.taskId, item.caseIndex)}>删除这条反馈</button>
                </li>
              ))}
            </ul>
          </section>
        ) : null}
        {summary && summary.failures.length > 0 ? (
          <section className="rounded-xl border border-[#e6e9f2] bg-white p-4 text-sm shadow-sm">
            <h3 className="font-medium">已保存用例的执行失败说明</h3>
            <ul className="mt-2 list-disc space-y-1 pl-5">{summary.failures.map((item) => <li key={item}>{item}</li>)}</ul>
          </section>
        ) : null}
        <section className="rounded-xl border border-[#e6e9f2] bg-white p-4 shadow-sm">
          <h3 className="font-medium">添加已确认知识</h3>
          <form className="mt-3 grid gap-3" onSubmit={createKnowledge}>
            <Field label="类型">
              <Select value={form.kind} onChange={(event) => setForm({ ...form, kind: event.target.value })}>
                {Object.entries(knowledgeKindLabel).map(([value, label]) => <option key={value} value={value}>{label}</option>)}
              </Select>
            </Field>
            <Field label="标题"><TextInput value={form.title} onChange={(event) => setForm({ ...form, title: event.target.value })} required /></Field>
            <Field label="内容"><TextArea value={form.body} onChange={(event) => setForm({ ...form, body: event.target.value })} required /></Field>
            <div><Button disabled={pending} type="submit">{pending ? "正在保存…" : "保存到当前项目"}</Button></div>
          </form>
        </section>
        <section className="rounded-xl border border-[#e6e9f2] bg-white shadow-sm">
          {items.length === 0 ? <p className="p-4 text-sm text-slate-500">还没有项目知识。</p> : (
            <table className="w-full min-w-[720px] text-left text-sm">
              <thead className="bg-[#f8f9fd] text-xs text-slate-500">
                <tr>
                  <th className="px-4 py-2 font-medium">类型</th>
                  <th className="px-3 py-2 font-medium">标题</th>
                  <th className="px-3 py-2 font-medium">状态</th>
                  <th className="px-3 py-2 font-medium">更新</th>
                  <th className="px-3 py-2 font-medium">操作</th>
                </tr>
              </thead>
              <tbody>
                {items.map((item) => (
                  <tr key={item.id} className="border-t border-[#f1f3f8]">
                    <td className="px-4 py-2">{knowledgeKindLabel[item.kind]}</td>
                    <td className="px-3 py-2">
                      <div className="font-medium">{item.title}</div>
                      <div className="mt-1 max-w-xl whitespace-pre-wrap text-xs text-slate-500">{item.body}</div>
                    </td>
                    <td className="px-3 py-2">{item.status === "ACTIVE" ? "已确认" : "待审核"}</td>
                    <td className="px-3 py-2 text-xs text-slate-500">{item.createdBy}<br />{formatTime(item.updatedAt)}</td>
                    <td className="px-3 py-2">
                      <div className="flex gap-2">
                        {item.status === "SUGGESTED" ? <Button type="button" variant="secondary" onClick={() => void act(item.id, "POST")}>确认</Button> : null}
                        <Button type="button" variant="danger" onClick={() => void act(item.id, "DELETE")}>删除</Button>
                      </div>
                    </td>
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
