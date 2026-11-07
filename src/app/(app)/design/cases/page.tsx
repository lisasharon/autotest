import Link from "next/link";
import { PageFrame } from "@/components/page-frame";
import { Select } from "@/components/ui";
import { testDomains } from "@/lib/domains";
import { requireUser } from "@/server/access";
import { listCaseLibrary } from "@/server/workspace";

export const dynamic = "force-dynamic";

export default async function CaseLibraryPage({ searchParams }: { searchParams: Promise<{ q?: string; domain?: string; page?: string }> }) {
  const query = await searchParams;
  const user = await requireUser();
  const page = Math.max(1, Number(query.page || "1") || 1);
  const data = await listCaseLibrary(user, { q: query.q || "", domain: query.domain || "", page, pageSize: 20, skip: (page - 1) * 20 });
  return (
    <PageFrame
      header={(
        <>
          <div>
            <p className="text-sm text-slate-500">测试设计 / 用例库</p>
            <h1 className="text-xl font-semibold">用例库</h1>
            <p className="mt-1 text-sm text-slate-500">按包网测试业务域查看已入库用例。这里不提供运营后台功能。</p>
          </div>
          <form className="flex flex-wrap gap-2" action="/design/cases">
            <input name="q" defaultValue={query.q || ""} placeholder="搜索编号、标题或模块" className="w-64 rounded-md border border-[#e6e9f2] px-3 py-2 text-sm" />
            <Select name="domain" defaultValue={query.domain || ""} className="w-auto min-w-40">
              <option value="">全部业务域</option>
              {testDomains.map((item) => <option key={item.id} value={item.id}>{item.label}</option>)}
            </Select>
            <button className="rounded-md border border-[#d9d0c2] bg-white px-3 py-2 text-sm" type="submit">筛选</button>
          </form>
          <div className="flex flex-wrap gap-2 text-xs text-slate-500">
            {testDomains.map((item) => <span key={item.id} className="rounded bg-white px-2 py-1 ring-1 ring-[#e6e9f2]">{item.label}</span>)}
          </div>
        </>
      )}
      footer={<p className="text-sm text-slate-500">共 {data.total} 条</p>}
    >
      <section className="rounded-xl border border-[#e6e9f2] bg-white shadow-sm">
        {data.items.length === 0 ? <p className="p-4 text-sm text-slate-500">这个范围内没有用例。可以先到「原型/UI 用例生成」保存草稿，或在项目里新建测试用例。</p> : (
          <table className="w-full min-w-[760px] text-left text-sm">
            <thead className="bg-[#f8f9fd] text-xs text-slate-500"><tr><th className="px-4 py-2">用例</th><th className="px-3 py-2">项目</th><th className="px-3 py-2">模块</th><th className="px-3 py-2">类型</th><th className="px-3 py-2">优先级</th></tr></thead>
            <tbody>
              {data.items.map((item) => (
                <tr key={item.id} className="border-t border-[#f1f3f8]">
                  <td className="px-4 py-2"><Link className="text-[#4338ca]" href={`/projects/${item.projectId}/cases/${item.id}`}>{item.code} {item.title}</Link></td>
                  <td className="px-3 py-2">{item.project.name}</td>
                  <td className="px-3 py-2">{item.module || "—"}</td>
                  <td className="px-3 py-2">{item.type === "API" ? "接口" : "手工"}</td>
                  <td className="px-3 py-2">{item.priority}</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </section>
    </PageFrame>
  );
}
