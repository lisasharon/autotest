import Link from "next/link";
import { PageFrame } from "@/components/page-frame";
import { Badge } from "@/components/ui";
import { formatTime, runStatusLabel } from "@/lib/labels";
import { requireUser } from "@/server/access";
import { listProjects } from "@/server/projects";
import { listFailedResults, listRecentSnapshots, listWorkspaceRuns, workspaceSummary } from "@/server/workspace";

export const dynamic = "force-dynamic";

export default async function HomePage() {
  const user = await requireUser();
  const [summary, projects, runs, failures, snapshots] = await Promise.all([
    workspaceSummary(user),
    listProjects(user, { q: "", page: 1, pageSize: 6, skip: 0 }),
    listWorkspaceRuns(user),
    listFailedResults(user),
    listRecentSnapshots(user),
  ]);
  const recent = runs.items.slice(0, 6);
  const jira = runs.items.filter((item) => item.jiraKey);
  return (
    <PageFrame
      header={(
        <>
          <div>
            <h1 className="text-xl font-semibold">测试工作台</h1>
            <p className="mt-1 text-sm text-slate-500">从项目进入用例、执行和报告。提测和缺陷流程在公司 Jira，不在本平台处理。</p>
          </div>
          <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
            <Stat href="/projects" label="可访问项目" value={summary.projectCount} />
            <Stat href="/design/cases" label="进入用例库" value="用例" />
            <Stat href="/reports" label="失败结果" value={summary.failedResults} />
            <Stat href="/automation/api" label="最近执行" value={recent.length} />
          </div>
          <div className="flex flex-wrap gap-2">
            <Link href="/design/generate" className="rounded-full bg-white px-3 py-1.5 text-sm text-[#4338ca] ring-1 ring-[#e0e4f5]">原型/UI 生成用例</Link>
            <Link href="/automation/api/new" className="rounded-full bg-white px-3 py-1.5 text-sm text-[#4338ca] ring-1 ring-[#e0e4f5]">新建接口执行</Link>
            <Link href="/execution/manual" className="rounded-full bg-white px-3 py-1.5 text-sm text-[#4338ca] ring-1 ring-[#e0e4f5]">手工测试</Link>
          </div>
        </>
      )}
    >
      <div className="grid gap-4 xl:grid-cols-2">
        <section className="rounded-xl border border-[#e6e9f2] bg-white p-4 shadow-sm">
          <div className="mb-3 flex items-center justify-between"><h2 className="font-semibold">项目</h2><Link href="/projects" className="text-sm text-[#4f46e5]">全部</Link></div>
          {projects.items.length === 0 ? <p className="text-sm text-slate-500">还没有可访问的项目。平台管理员可以在测试项目里创建。</p> : (
            <table className="w-full text-left text-sm">
              <thead className="text-xs text-slate-400"><tr><th className="pb-2">项目</th><th>用例</th><th>执行</th></tr></thead>
              <tbody>
                {projects.items.map((project) => (
                  <tr key={project.id} className="border-t border-[#f1f3f8]">
                    <td className="py-2"><Link href={`/projects/${project.id}`} className="font-medium text-[#312e81]">{project.name}</Link>{project.isSeed ? <span className="ml-2 rounded bg-amber-100 px-1.5 py-0.5 text-[10px] text-amber-900">演示数据</span> : null}<div className="text-xs text-slate-400">{project.key}</div></td>
                    <td><Link href={`/projects/${project.id}/cases`}>{project._count.cases}</Link></td>
                    <td><Link href={`/projects/${project.id}/runs`}>{project._count.runs}</Link></td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </section>
        <section className="rounded-xl border border-[#e6e9f2] bg-white p-4 shadow-sm">
          <div className="mb-3 flex items-center justify-between"><h2 className="font-semibold">最近执行</h2><Link href="/reports" className="text-sm text-[#4f46e5]">报告</Link></div>
          {recent.length === 0 ? <p className="text-sm text-slate-500">还没有执行。可以先生成用例，再从接口自动化发起一次测试环境上的执行。</p> : (
            <table className="w-full text-left text-sm">
              <thead className="text-xs text-slate-400"><tr><th className="pb-2">任务</th><th>项目</th><th>状态</th></tr></thead>
              <tbody>
                {recent.map((run) => (
                  <tr key={run.id} className="border-t border-[#f1f3f8]">
                    <td className="py-2"><Link className="text-[#4338ca]" href={runHref(run)}>{run.title || run.testRequest?.code || "执行"}</Link><div className="text-xs text-slate-400">{formatTime(run.createdAt)}</div></td>
                    <td>{run.project.name}{run.project.isSeed ? <span className="ml-1 text-[10px] text-amber-700">演示数据</span> : null}</td>
                    <td><Badge value={run.status}>{runStatusLabel[run.status]}</Badge></td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </section>
        <section className="rounded-xl border border-[#e6e9f2] bg-white p-4 shadow-sm">
          <h2 className="font-semibold">最近失败</h2>
          {failures.length === 0 ? <p className="mt-3 text-sm text-slate-500">当前没有失败用例。执行完成后，失败项会出现在这里。</p> : (
            <ul className="mt-3 space-y-2 text-sm">
              {failures.map((item) => (
                <li key={item.id}><Link className="text-[#4338ca]" href={`/projects/${item.testRun.projectId}/runs/${item.testRun.id}`}>{item.caseCode} {item.title}</Link><span className="ml-2 text-xs text-slate-400">{item.testRun.project.name}</span></li>
              ))}
            </ul>
          )}
        </section>
        <section className="rounded-xl border border-[#e6e9f2] bg-white p-4 shadow-sm">
          <h2 className="font-semibold">最近活动</h2>
          {snapshots.length === 0 ? <p className="mt-3 text-sm text-slate-500">还没有保存到平台的分析。从原型/UI 用例生成进入。</p> : (
            <ul className="mt-3 space-y-2 text-sm">
              {snapshots.map((item) => (
                <li key={item.id}><Link className="text-[#4338ca]" href={`/projects/${item.projectId}/analysis/${item.id}`}>{item.title}</Link><span className="ml-2 text-xs text-slate-400">{item.project.name}</span></li>
              ))}
            </ul>
          )}
          {jira.length > 0 ? (
            <p className="mt-4 text-sm text-slate-600">已记录 {jira.length} 条 Jira 引用。<Link className="text-[#4f46e5]" href="/reports/jira">查看</Link></p>
          ) : null}
        </section>
      </div>
    </PageFrame>
  );
}

function Stat({ href, label, value }: { href: string; label: string; value: string | number }) {
  return (
    <Link href={href} className="rounded-xl border border-[#e6e9f2] bg-white px-4 py-3 shadow-sm hover:border-[#c7c9f5]">
      <div className="text-xs text-slate-500">{label}</div>
      <div className="mt-1 text-2xl font-semibold text-[#312e81]">{value}</div>
    </Link>
  );
}

function runHref(run: { id: string; source: string; project: { id: string } }) {
  if (run.source === "AUTOMATION") return `/automation/api/${run.id}`;
  if (run.source === "UI") return `/automation/ui/${run.id}`;
  return `/projects/${run.project.id}/runs/${run.id}`;
}
