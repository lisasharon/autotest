import Link from "next/link";
import { PageFrame } from "@/components/page-frame";
import { requireUser } from "@/server/access";
import { listWorkspaceRuns } from "@/server/workspace";

export const dynamic = "force-dynamic";

export default async function JiraLinksPage() {
  const user = await requireUser();
  const runs = await listWorkspaceRuns(user);
  const linked = runs.items.filter((item) => item.jiraKey);
  return (
    <PageFrame
      header={(
        <div>
          <p className="text-sm text-slate-500">Jira 关联</p>
          <h1 className="text-xl font-semibold">Jira 引用</h1>
          <p className="mt-1 text-sm text-slate-500">只手工记录 issue key 和链接。本平台不创建缺陷、不审批，也不调用 Jira API。</p>
        </div>
      )}
    >
      {linked.length === 0 ? <p className="text-sm text-slate-500">还没有 Jira 引用。打开一份执行报告，填写 issue key 和链接后再回到这里查看。</p> : (
        <ul className="space-y-2 text-sm">
          {linked.map((run) => (
            <li key={run.id} className="rounded-xl border border-[#e6e9f2] bg-white px-4 py-3">
              <Link className="font-medium text-[#4338ca]" href={`/projects/${run.project.id}/runs/${run.id}`}>{run.jiraKey}</Link>
              <span className="ml-2 text-slate-500">{run.project.name}</span>
              {run.jiraUrl ? <div className="mt-1 truncate text-xs text-slate-400">{run.jiraUrl}</div> : null}
              {run.jiraNote ? <div className="mt-1 text-slate-600">{run.jiraNote}</div> : null}
            </li>
          ))}
        </ul>
      )}
    </PageFrame>
  );
}
