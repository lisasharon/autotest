import Link from "next/link";
import { PageFrame } from "@/components/page-frame";
import { requireUser } from "@/server/access";
import { listProjects } from "@/server/projects";

export const dynamic = "force-dynamic";

export default async function GenerateHubPage() {
  const user = await requireUser();
  const projects = await listProjects(user, { q: "", page: 1, pageSize: 50, skip: 0 });
  return (
    <PageFrame
      header={(
        <div>
          <p className="text-sm text-slate-500">测试设计 / 原型/UI 用例生成</p>
          <h1 className="text-xl font-semibold">原型/UI 用例生成</h1>
          <p className="mt-1 text-sm text-slate-500">先选择测试项目。生成结果只保存到该项目的用例库，不会变成没有项目上下文的公共用例。</p>
        </div>
      )}
    >
      {projects.items.length === 0 ? <p className="text-sm text-slate-500">还没有可访问的项目。</p> : (
        <ul className="grid gap-3 md:grid-cols-2">
          {projects.items.map((project) => (
            <li key={project.id} className="rounded-xl border border-[#e6e9f2] bg-white p-4 shadow-sm">
              <div className="font-medium">{project.name}</div>
              <p className="mt-1 text-xs text-slate-400">{project.key} · 已有 {project._count.cases} 条用例</p>
              <Link href={`/projects/${project.id}/cases/generate`} className="mt-3 inline-block text-sm text-[#4f46e5]">进入生成</Link>
            </li>
          ))}
        </ul>
      )}
    </PageFrame>
  );
}
