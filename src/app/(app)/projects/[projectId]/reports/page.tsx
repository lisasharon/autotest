import Link from "next/link";
import { PageFrame } from "@/components/page-frame";
import { requireUser, requireProjectRole } from "@/server/access";
import { prisma } from "@/lib/prisma";

export const dynamic = "force-dynamic";

export default async function ProjectReportsPage({ params }: { params: Promise<{ projectId: string }> }) {
  const { projectId } = await params;
  const user = await requireUser();
  await requireProjectRole(user, projectId, "MEMBER");
  const runs = await prisma.testRun.findMany({
    where: { projectId },
    orderBy: { createdAt: "desc" },
    take: 20,
    include: { environment: { select: { name: true } }, results: { select: { status: true } } },
  });
  return (
    <PageFrame header={<h2 className="text-lg font-semibold">测试报告</h2>}>
      {runs.length === 0 ? <p className="text-sm text-slate-500">还没有可汇总的执行。完成执行后，这里显示通过、失败、跳过和未执行数量。</p> : (
        <section className="rounded-xl border border-[#e6e9f2] bg-white shadow-sm">
        <table className="w-full text-left text-sm">
          <thead className="text-xs text-slate-400"><tr><th className="py-2">报告</th><th>环境</th><th>通过</th><th>失败</th><th>跳过</th><th>未执行</th></tr></thead>
          <tbody>
            {runs.map((run) => {
              const passed = run.results.filter((item) => item.status === "PASSED").length;
              const failed = run.results.filter((item) => item.status === "FAILED").length;
              const skipped = run.results.filter((item) => item.status === "SKIPPED").length;
              const pending = run.results.filter((item) => item.status === "QUEUED" || item.status === "RUNNING").length;
              return (
                <tr key={run.id} className="border-t border-[#f1f3f8]">
                  <td className="py-2"><Link className="text-[#4338ca]" href={`/projects/${projectId}/runs/${run.id}`}>{run.title || "执行报告"}</Link><div className="text-xs text-slate-400">{run.environment.name}</div></td>
                  <td>{run.environment.name}</td>
                  <td>{passed}</td>
                  <td>{failed}</td>
                  <td>{skipped}</td>
                  <td>{pending}</td>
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
