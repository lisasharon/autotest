import Link from "next/link";
import { PageFrame } from "@/components/page-frame";
import { Badge } from "@/components/ui";
import { formatTime, runStatusLabel } from "@/lib/labels";
import { requireUser } from "@/server/access";
import { listWorkspaceRuns } from "@/server/workspace";

export const dynamic = "force-dynamic";

export default async function ReportsPage() {
  const user = await requireUser();
  const runs = await listWorkspaceRuns(user);
  return (
    <PageFrame
      header={(
        <div>
          <p className="text-sm text-slate-500">测试报告</p>
          <h1 className="text-xl font-semibold">测试报告</h1>
          <p className="mt-1 text-sm text-slate-500">汇总当前账号可见项目的执行结果。没有提测审批，也没有发布门禁。</p>
        </div>
      )}
    >
      {runs.items.length === 0 ? <p className="text-sm text-slate-500">还没有报告。完成一次接口执行或补录手工结论后，记录会出现在这里。</p> : (
        <section className="rounded-xl border border-[#e6e9f2] bg-white shadow-sm">
          <table className="w-full min-w-[860px] text-left text-sm">
            <thead className="bg-[#f8f9fd] text-xs text-slate-500"><tr><th className="px-4 py-2">报告</th><th className="px-3 py-2">项目</th><th className="px-3 py-2">环境</th><th className="px-3 py-2">通过</th><th className="px-3 py-2">失败</th><th className="px-3 py-2">跳过</th><th className="px-3 py-2">状态</th><th className="px-3 py-2">时间</th></tr></thead>
            <tbody>
              {runs.items.map((run) => {
                const passed = run.results.filter((item) => item.status === "PASSED").length;
                const failed = run.results.filter((item) => item.status === "FAILED").length;
                const skipped = run.results.filter((item) => item.status === "SKIPPED").length;
                return (
                  <tr key={run.id} className="border-t border-[#f1f3f8]">
                    <td className="px-4 py-2"><Link className="text-[#4338ca]" href={run.source === "AUTOMATION" ? `/automation/api/${run.id}` : `/projects/${run.project.id}/runs/${run.id}`}>{run.title || run.testRequest?.code || "执行报告"}</Link></td>
                    <td className="px-3 py-2">{run.project.name}{run.project.isSeed ? <span className="ml-1 text-[10px] text-amber-700">演示数据</span> : null}</td>
                    <td className="px-3 py-2">{run.environment.name}</td>
                    <td className="px-3 py-2">{passed}</td>
                    <td className="px-3 py-2">{failed}</td>
                    <td className="px-3 py-2">{skipped}</td>
                    <td className="px-3 py-2"><Badge value={run.status}>{runStatusLabel[run.status]}</Badge></td>
                    <td className="px-3 py-2 text-xs text-slate-500">{formatTime(run.createdAt)}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </section>
      )}
    </PageFrame>
  );
}
