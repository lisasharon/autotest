import Link from "next/link";
import { PageFrame } from "@/components/page-frame";
import { requireUser } from "@/server/access";
import { listCaseLibrary } from "@/server/workspace";

export const dynamic = "force-dynamic";

export default async function ManualTestingPage() {
  const user = await requireUser();
  const data = await listCaseLibrary(user, { q: "", domain: "", page: 1, pageSize: 30, skip: 0, type: "MANUAL" });
  return (
    <PageFrame
      header={(
        <div>
          <p className="text-sm text-slate-500">测试执行 / 手工测试</p>
          <h1 className="text-xl font-semibold">手工测试</h1>
          <p className="mt-1 text-sm text-slate-500">这里列出手工用例。资金类自动执行只发生在管理员启用的沙箱；没有契约或测试账号时，这些检查仍由人工完成。</p>
        </div>
      )}
    >
      {data.items.length === 0 ? (
        <p className="rounded-xl border border-dashed border-[#d9d0c2] bg-white p-6 text-sm text-slate-500">还没有手工用例。先在项目里生成或新建手工用例，再回到这里执行检查。</p>
      ) : (
        <section className="rounded-xl border border-[#e6e9f2] bg-white shadow-sm">
          <table className="w-full min-w-[720px] text-left text-sm">
            <thead className="bg-[#f8f9fd] text-xs text-slate-500"><tr><th className="px-4 py-2">用例</th><th className="px-3 py-2">项目</th><th className="px-3 py-2">优先级</th></tr></thead>
            <tbody>
              {data.items.map((item) => (
                <tr key={item.id} className="border-t border-[#f1f3f8]">
                  <td className="px-4 py-2"><Link className="text-[#4338ca]" href={`/projects/${item.projectId}/cases/${item.id}`}>{item.code} {item.title}</Link></td>
                  <td className="px-3 py-2"><Link href={`/projects/${item.projectId}`}>{item.project.name}</Link></td>
                  <td className="px-3 py-2">{item.priority}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </section>
      )}
    </PageFrame>
  );
}
