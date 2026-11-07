import Link from "next/link";
import { PageFrame } from "@/components/page-frame";
import { Badge } from "@/components/ui";
import { formatTime, runStatusLabel } from "@/lib/labels";
import { prisma } from "@/lib/prisma";
import { requireProjectRole, requireUser } from "@/server/access";

export const dynamic = "force-dynamic";

export default async function ProjectRunsPage({ params }: { params: Promise<{ projectId: string }> }) {
  const { projectId } = await params;
  const user = await requireUser();
  await requireProjectRole(user, projectId, "MEMBER");
  const items = await prisma.testRun.findMany({
    where: { projectId },
    orderBy: { createdAt: "desc" },
    take: 50,
    include: { environment: { select: { name: true } }, startedBy: { select: { name: true } }, testRequest: { select: { code: true } } },
  });
  return (
    <PageFrame
      header={(
        <div className="flex items-center justify-between">
          <h2 className="text-lg font-semibold">执行记录</h2>
          <Link href="/automation/api/new" className="text-sm text-[#4f46e5]">新建接口执行</Link>
        </div>
      )}
    >
      {items.length === 0 ? <p className="text-sm text-slate-500">这个项目还没有执行。接口用例可以从接口自动化发起，手工用例在用例页维护。</p> : (
        <section className="rounded-xl border border-[#e6e9f2] bg-white shadow-sm">
        <table className="w-full text-left text-sm">
          <thead className="text-xs text-slate-400"><tr><th className="py-2">记录</th><th>环境</th><th>发起人</th><th>状态</th><th>时间</th></tr></thead>
          <tbody>
            {items.map((run) => (
              <tr key={run.id} className="border-t border-[#f1f3f8]">
                <td className="py-2"><Link className="text-[#4338ca]" href={run.source === "AUTOMATION" ? `/automation/api/${run.id}` : `/projects/${projectId}/runs/${run.id}`}>{run.title || run.testRequest?.code || "执行"}</Link></td>
                <td>{run.environment.name}</td>
                <td>{run.startedBy.name}</td>
                <td><Badge value={run.status}>{runStatusLabel[run.status]}</Badge></td>
                <td className="text-xs text-slate-500">{formatTime(run.createdAt)}</td>
              </tr>
            ))}
          </tbody>
        </table>
        </section>
      )}
    </PageFrame>
  );
}
