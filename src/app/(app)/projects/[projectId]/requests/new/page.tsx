"use client";

import { useParams, useRouter } from "next/navigation";
import { useEffect, useState } from "react";
import { Alert, Button, Field, TextArea, TextInput } from "@/components/ui";
import { api } from "@/lib/client";

type CaseItem = { id: string; code: string; title: string; module: string };

export default function NewRequestPage() {
  const { projectId } = useParams<{ projectId: string }>();
  const router = useRouter();
  const [cases, setCases] = useState<CaseItem[]>([]);
  const [selected, setSelected] = useState<string[]>([]);
  const [title, setTitle] = useState("");
  const [version, setVersion] = useState("");
  const [changeNotes, setChangeNotes] = useState("");
  const [error, setError] = useState("");

  useEffect(() => {
    void api<{ items: CaseItem[] }>(`/api/projects/${projectId}/cases?pageSize=100`).then((data) => setCases(data.items)).catch((err) => setError(err.message));
  }, [projectId]);

  function toggle(id: string) {
    setSelected((current) => current.includes(id) ? current.filter((item) => item !== id) : [...current, id]);
  }

  async function submit(event: React.FormEvent) {
    event.preventDefault();
    setError("");
    if (!title.trim() || !version.trim()) {
      setError("请填写标题和版本");
      return;
    }
    if (selected.length === 0) {
      setError("请至少选择一条用例");
      return;
    }
    try {
      const data = await api<{ item: { id: string } }>(`/api/projects/${projectId}/requests`, {
        method: "POST",
        body: JSON.stringify({ title, version, changeNotes, caseIds: selected }),
      });
      router.push(`/projects/${projectId}/requests/${data.item.id}`);
    } catch (err) {
      setError(err instanceof Error ? err.message : "创建失败");
    }
  }

  return (
    <div className="flex min-h-0 flex-1 flex-col overflow-hidden rounded-xl border border-[#e6e9f2] bg-white shadow-sm">
      <h2 className="shrink-0 border-b border-[#f0e9de] px-4 py-4 text-lg font-semibold">新建提测单</h2>
      <form className="min-h-0 flex-1 space-y-4 overflow-auto p-4" onSubmit={submit}>
        {error ? <Alert>{error}</Alert> : null}
        <div className="grid gap-3 md:grid-cols-2">
          <Field label="标题"><TextInput value={title} onChange={(event) => setTitle(event.target.value)} required /></Field>
          <Field label="版本"><TextInput value={version} onChange={(event) => setVersion(event.target.value)} placeholder="1.4.0" required /></Field>
        </div>
        <Field label="变更说明"><TextArea value={changeNotes} onChange={(event) => setChangeNotes(event.target.value)} /></Field>
        <fieldset>
          <legend className="mb-2 text-sm text-stone-600">关联用例</legend>
          <div className="space-y-2 rounded-md border border-[#e4dccf] p-3">
            {cases.map((item) => (
              <label key={item.id} className="flex items-start gap-2 text-sm">
                <input type="checkbox" checked={selected.includes(item.id)} onChange={() => toggle(item.id)} />
                <span><span className="text-stone-500">{item.code}</span> {item.title} <span className="text-stone-400">{item.module}</span></span>
              </label>
            ))}
            {cases.length === 0 ? <p className="text-sm text-stone-500">项目里还没有用例。</p> : null}
          </div>
        </fieldset>
        <Button type="submit">创建草稿</Button>
      </form>
    </div>
  );
}
