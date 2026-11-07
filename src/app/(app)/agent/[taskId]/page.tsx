"use client";

import Link from "next/link";
import { useParams } from "next/navigation";
import { useEffect, useState } from "react";
import { PageFrame } from "@/components/page-frame";
import { Alert, Button, TextArea } from "@/components/ui";
import { feedbackDecisionLabel, knowledgeKindLabel } from "@/lib/labels";
import { api } from "@/lib/client";

type CaseDraft = { title: string; type: string; priority: string; steps: string; expectedResult: string; precondition: string; confirmGap?: string };
type Feedback = { caseIndex: number; decision: keyof typeof feedbackDecisionLabel; reason: string; revision: string; promptVersion: number; modelLabel: string };
type UsedKnowledge = { id: string; kind: keyof typeof knowledgeKindLabel; title: string; excerpt: string };
type Saved = { id: string; code: string; title: string; status: string; type: string };
type EventRow = { id: string; name: string; summary: string; status: string; durationMs: number | null; createdAt: string };
type Task = {
  id: string;
  title: string;
  status: string;
  prompt: string;
  summary: string;
  questions: string[];
  cases: CaseDraft[];
  errorMessage: string | null;
  modelLabel: string;
  modelName: string;
  provider: string;
  modelBaseUrl: string;
  tools: string[];
  project: { id: string; name: string };
  environment: { id: string; name: string; baseUrl: string } | null;
  events: EventRow[];
  savedCases: Saved[];
  plan: { blockedReason: string; active: Saved[]; inactive: Saved[] };
  hasScreenshot: boolean;
  promptVersion: number;
  knowledge: UsedKnowledge[];
  feedbacks: Feedback[];
};

const statusText: Record<string, string> = { DRAFTING: "生成中", AWAITING_CONFIRM: "待确认", DONE: "已保存", FAILED: "失败" };

export default function AgentTaskPage() {
  const params = useParams<{ taskId: string }>();
  const [task, setTask] = useState<Task | null>(null);
  const [picked, setPicked] = useState<number[]>([]);
  const [path, setPath] = useState("/");
  const [error, setError] = useState("");
  const [note, setNote] = useState("");
  const [pending, setPending] = useState("");
  const [feedbackIndex, setFeedbackIndex] = useState<number | null>(null);
  const [feedbackDecision, setFeedbackDecision] = useState<keyof typeof feedbackDecisionLabel>("ACCEPTED");
  const [feedbackReason, setFeedbackReason] = useState("");
  const [feedbackSteps, setFeedbackSteps] = useState("");
  const [feedbackExpected, setFeedbackExpected] = useState("");

  useEffect(() => {
    let cancelled = false;
    void api<{ item: Task }>(`/api/agent/tasks/${params.taskId}`).then((data) => {
      if (cancelled) return;
      setTask(data.item);
      setPicked(data.item.cases.map((_, index) => index));
    }).catch((err: Error) => {
      if (!cancelled) setError(err.message);
    });
    return () => {
      cancelled = true;
    };
  }, [params.taskId]);

  async function reload() {
    const data = await api<{ item: Task }>(`/api/agent/tasks/${params.taskId}`);
    setTask(data.item);
  }

  async function removeFeedback(index: number) {
    if (!window.confirm("确定删除这条反馈？")) return;
    setPending("feedback");
    setError("");
    try {
      const data = await api<{ item: Task }>(`/api/agent/tasks/${params.taskId}/feedback`, {
        method: "DELETE",
        body: JSON.stringify({ caseIndex: index }),
      });
      setTask(data.item);
      setFeedbackIndex(null);
    } catch (err) {
      setError(err instanceof Error ? err.message : "删除失败");
    } finally {
      setPending("");
    }
  }

  async function sendFeedback(index: number) {
    setError("");
    setPending("feedback");
    try {
      const item = task?.cases[index];
      const data = await api<{ item: Task }>(`/api/agent/tasks/${params.taskId}/feedback`, {
        method: "POST",
        body: JSON.stringify({
          caseIndex: index,
          decision: feedbackDecision,
          reason: feedbackReason,
          revision: {
            title: item?.title || "",
            steps: feedbackSteps,
            expectedResult: feedbackExpected,
            precondition: item?.precondition || "",
          },
        }),
      });
      setTask(data.item);
      setFeedbackIndex(null);
    } catch (err) {
      setError(err instanceof Error ? err.message : "反馈失败");
    } finally {
      setPending("");
    }
  }

  async function suggestKnowledge() {
    if (!task?.summary) return;
    setError("");
    setPending("knowledge");
    try {
      await api(`/api/projects/${task.project.id}/knowledge`, {
        method: "POST",
        body: JSON.stringify({ kind: "RULE", title: task.title.slice(0, 80) || "本次摘要", body: task.summary, status: "SUGGESTED" }),
      });
      setNote("已记为待审核知识。确认前不会参与后续生成。");
      await reload();
    } catch (err) {
      setError(err instanceof Error ? err.message : "记录失败");
    } finally {
      setPending("");
    }
  }

  async function confirm(action: string, message: string, extra?: Record<string, unknown>) {
    if (!window.confirm(message)) return;
    setError("");
    setPending(action);
    try {
      const data = await api<{ item: Task }>(`/api/agent/tasks/${params.taskId}/confirm`, {
        method: "POST",
        body: JSON.stringify({ action, caseIndexes: picked, path, ...extra }),
      });
      setTask(data.item);
    } catch (err) {
      setError(err instanceof Error ? err.message : "操作失败");
    } finally {
      setPending("");
    }
  }

  if (error && !task) return <Alert>{error}</Alert>;
  if (!task) return <p className="text-sm text-slate-500">正在加载 Agent 任务…</p>;
  const canAct = task.status === "AWAITING_CONFIRM" || task.status === "DONE";
  const allowed = new Set(task.tools);
  return (
    <PageFrame
      header={(
        <>
          <div>
            <p className="text-sm text-slate-500">测试设计 / 测试 Agent</p>
            <h1 className="text-xl font-semibold">{task.title}</h1>
            <p className="mt-1 text-sm text-slate-500">
              {task.project.name} · {task.modelLabel}（{task.modelName}）· {statusText[task.status] || task.status}
              {task.environment ? ` · 环境 ${task.environment.name}` : " · 未选环境"}
            </p>
            <p className="mt-1 text-xs text-slate-400">Agent 在本机平台进程运行。{task.provider === "OLLAMA" ? "模型在本机 Ollama。" : task.provider === "RULES" ? "本次没有调用大模型。" : task.provider === "CURSOR" ? "模型由 Cursor SDK 调用，只取回文本。" : `模型服务：${task.modelBaseUrl || "未记录"}。`}</p>
          </div>
          {error ? <Alert>{error}</Alert> : null}
          {note ? <Alert tone="info">{note}</Alert> : null}
          {task.errorMessage ? <Alert>{task.errorMessage}</Alert> : null}
        </>
      )}
    >
      <div className="space-y-4">
      <section className="rounded-xl border border-[#e6e9f2] bg-white p-4 shadow-sm">
        <h2 className="font-medium">执行记录</h2>
        <ul className="mt-3 space-y-2 text-sm">
          {task.events.map((event) => (
            <li key={event.id} className="rounded-lg bg-[#f8f9fd] px-3 py-2">
              <div className="flex flex-wrap gap-2 text-xs text-slate-500"><span>{event.name}</span><span>{event.status}</span>{event.durationMs != null ? <span>{event.durationMs} ms</span> : null}</div>
              <p className="mt-1 whitespace-pre-wrap">{event.summary}</p>
            </li>
          ))}
        </ul>
      </section>
      {task.summary ? (
        <section className="rounded-xl border border-[#e6e9f2] bg-white p-4 text-sm shadow-sm">
          <h2 className="font-medium">分析摘要</h2>
          <p className="mt-2 whitespace-pre-wrap">{task.summary}</p>
          <Button className="mt-3" variant="secondary" disabled={pending !== ""} onClick={() => void suggestKnowledge()}>{pending === "knowledge" ? "正在记录…" : "把本次摘要记为待审核知识"}</Button>
          <p className="mt-1 text-xs text-slate-500">摘要来自本次生成，只进入当前项目的待审核列表，确认后才会被后续任务使用。</p>
        </section>
      ) : null}
      <section className="rounded-xl border border-[#e6e9f2] bg-white p-4 text-sm shadow-sm">
        <h2 className="font-medium">本次使用的项目知识</h2>
        <p className="mt-1 text-xs text-slate-500">提示词版本 {task.promptVersion || "代码默认"}。只检索当前项目里已确认的知识。</p>
        {task.knowledge.length === 0 ? <p className="mt-2 text-slate-500">这次没有使用已确认的项目知识。</p> : (
          <ul className="mt-2 space-y-2">
            {task.knowledge.map((item) => (
              <li key={item.id || item.title}>
                <span className="font-medium">[{knowledgeKindLabel[item.kind]}] {item.title}</span>
                <span className="mt-1 block text-slate-600">{item.excerpt}</span>
              </li>
            ))}
          </ul>
        )}
        <Link className="mt-2 inline-block text-[#4338ca]" href={`/projects/${task.project.id}/learning`}>管理项目经验</Link>
      </section>
      {task.questions.length > 0 ? (
        <section className="rounded-xl border border-[#e6e9f2] bg-white p-4 text-sm shadow-sm">
          <h2 className="font-medium">待确认</h2>
          <ul className="mt-2 list-disc space-y-1 pl-5">{task.questions.map((item) => <li key={item}>{item}</li>)}</ul>
        </section>
      ) : null}
      <section className="rounded-xl border border-[#e6e9f2] bg-white p-4 shadow-sm">
        <h2 className="font-medium">用例草稿</h2>
        <p className="mt-1 text-xs text-slate-500">勾选后点确认才会写入「{task.project.name}」的用例库，状态为草稿，不会自动执行。</p>
        {task.cases.length === 0 ? <p className="mt-3 text-sm text-slate-500">没有可保存的草稿。</p> : (
          <ul className="mt-3 space-y-2">
            {task.cases.map((item, index) => {
              const feedback = task.feedbacks.find((row) => row.caseIndex === index);
              const open = feedbackIndex === index;
              return (
              <li key={`${item.title}-${index}`} className="rounded-lg border border-[#eef1f8] px-3 py-2 text-sm">
                <label className="flex gap-2">
                  <input type="checkbox" className="mt-1" checked={picked.includes(index)} onChange={() => setPicked((current) => current.includes(index) ? current.filter((value) => value !== index) : [...current, index])} />
                  <span>
                    <span className="font-medium">{item.title}</span>
                    <span className="ml-2 text-xs text-slate-400">{item.type} · {item.priority}</span>
                    {feedback ? <span className="ml-2 text-xs text-[#4338ca]">{feedbackDecisionLabel[feedback.decision]}</span> : null}
                    {item.confirmGap ? <span className="mt-1 block text-xs text-amber-700">{item.confirmGap}</span> : null}
                    <span className="mt-1 block text-slate-600">步骤：{item.steps || "—"}</span>
                    <span className="block text-slate-600">预期：{item.expectedResult || "—"}</span>
                  </span>
                </label>
                <div className="mt-2 flex flex-wrap gap-2">
                  {(["ACCEPTED", "REVISED", "REJECTED"] as const).map((decision) => (
                    <button
                      key={decision}
                      type="button"
                      className="rounded-md border border-[#d5d8e8] bg-white px-2 py-1 text-xs font-medium text-[#4338ca]"
                      onClick={() => {
                        setFeedbackIndex(index);
                        setFeedbackDecision(decision);
                        setFeedbackReason(feedback?.reason || "");
                        setFeedbackSteps(item.steps || "");
                        setFeedbackExpected(item.expectedResult || "");
                      }}
                    >{feedbackDecisionLabel[decision]}</button>
                  ))}
                </div>
                {feedback ? (
                  <button type="button" className="mt-2 text-xs text-red-700" onClick={() => void removeFeedback(index)}>删除这条反馈</button>
                ) : null}
                {open ? (
                  <div className="mt-2 space-y-2">
                    {feedbackDecision === "REVISED" ? (
                      <>
                        <TextArea value={feedbackSteps} onChange={(event) => setFeedbackSteps(event.target.value)} placeholder="修改后的步骤" />
                        <TextArea value={feedbackExpected} onChange={(event) => setFeedbackExpected(event.target.value)} placeholder="修改后的预期" />
                      </>
                    ) : null}
                    {feedbackDecision !== "ACCEPTED" ? (
                      <TextArea value={feedbackReason} onChange={(event) => setFeedbackReason(event.target.value)} placeholder={feedbackDecision === "REJECTED" ? "退回原因" : "修改原因，可选"} />
                    ) : null}
                    <Button type="button" disabled={pending !== ""} onClick={() => void sendFeedback(index)}>{pending === "feedback" ? "正在提交…" : "提交反馈"}</Button>
                  </div>
                ) : null}
              </li>
              );
            })}
          </ul>
        )}
        <div className="mt-3">
          <Button disabled={!canAct || !allowed.has("save_cases") || pending !== "" || picked.length === 0} onClick={() => confirm("save_cases", `将把 ${picked.length} 条草稿写入项目「${task.project.name}」的用例库。状态为草稿，不会自动执行。`)}>
            {pending === "save_cases" ? "正在保存…" : "确认保存所选草稿"}
          </Button>
        </div>
      </section>
      {task.savedCases.length > 0 ? (
        <section className="rounded-xl border border-[#e6e9f2] bg-white p-4 text-sm shadow-sm">
          <h2 className="font-medium">已保存</h2>
          <p className="mt-2">{task.savedCases.map((item) => `${item.code} ${item.title}（${item.status}）`).join("；")}</p>
          <Link className="mt-2 inline-block text-[#4338ca]" href={`/projects/${task.project.id}/cases`}>打开用例库</Link>
        </section>
      ) : null}
      <section className="rounded-xl border border-[#e6e9f2] bg-white p-4 text-sm shadow-sm">
        <h2 className="font-medium">后续动作</h2>
        <p className="mt-1 text-xs text-slate-500">下面的动作不会在生成草稿时自动发生。创建任务时没有勾选的工具不能使用。</p>
        {task.plan.blockedReason ? <p className="mt-2 text-amber-800">{task.plan.blockedReason}</p> : null}
        <div className="mt-3 flex flex-wrap items-end gap-3">
          <label className="text-sm">
            <span className="mb-1 block text-stone-600">相对路径</span>
            <input className="rounded-md border border-[#d9d0c2] px-3 py-2" value={path} onChange={(event) => setPath(event.target.value)} />
          </label>
          <Button variant="secondary" disabled={!canAct || !allowed.has("browser_check") || pending !== "" || !task.environment} onClick={() => confirm("browser_check", `将用本机 Playwright 打开环境「${task.environment?.name}」的 ${path || "/"}。只读取页面，不登录、不提交表单。`)}>
            {pending === "browser_check" ? "正在打开…" : "确认后做只读页面检查"}
          </Button>
          <Button variant="secondary" disabled={!canAct || !allowed.has("create_api_task") || pending !== "" || task.plan.active.length === 0} onClick={() => confirm("create_api_task", `将在环境「${task.environment?.name || "未选择"}」创建接口自动化任务，并交给现有执行器运行 ${task.plan.active.length} 条已启用用例。草稿不会被自动启用。`)}>
            {pending === "create_api_task" ? "正在创建…" : "确认创建接口任务"}
          </Button>
        </div>
        {task.plan.inactive.length > 0 ? <p className="mt-2 text-xs text-slate-500">尚未启用、因此不会执行：{task.plan.inactive.map((item) => item.code).join("、")}</p> : null}
        {task.plan.active.length > 0 ? <p className="mt-1 text-xs text-slate-500">确认后会执行：{task.plan.active.map((item) => item.code).join("、")}</p> : null}
        {task.hasScreenshot ? <img alt="页面截图" className="mt-3 max-h-80 rounded border border-[#e6e9f2]" src={`/api/agent/tasks/${task.id}/screenshot`} /> : null}
      </section>
      </div>
    </PageFrame>
  );
}
