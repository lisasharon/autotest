import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { ProjectCrumb, ProjectTabs } from "@/components/project-tabs";
import { ApiError } from "@/lib/errors";
import { requireProjectRole, requireUser } from "@/server/access";

export const dynamic = "force-dynamic";

export default async function ProjectLayout({
  children,
  params,
}: {
  children: React.ReactNode;
  params: Promise<{ projectId: string }>;
}) {
  const { projectId } = await params;
  let user;
  try {
    user = await requireUser();
  } catch {
    redirect("/login");
  }

  let access: Awaited<ReturnType<typeof requireProjectRole>> | null = null;
  let denied = false;
  try {
    access = await requireProjectRole(user, projectId, "MEMBER");
  } catch (error) {
    if (error instanceof ApiError && error.status === 404) notFound();
    if (error instanceof ApiError && error.status === 401) redirect("/login");
    denied = true;
  }

  if (denied || !access) {
    return (
      <p className="rounded-md border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-800">
        无权访问该项目。只有项目成员和平台管理员可以查看用例、执行记录和报告。
      </p>
    );
  }

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <div className="shrink-0">
        <ProjectCrumb name={access.project.name} />
        <Link href="/projects" className="mt-1 inline-block text-sm text-[#4f46e5]">返回测试项目</Link>
        <div className="mt-2 flex flex-wrap items-center gap-3">
          <h1 className="text-2xl font-semibold">{access.project.name}</h1>
          <span className="rounded bg-stone-200 px-2 py-0.5 text-xs text-stone-700">{access.project.key}</span>
          {access.project.isSeed ? (
            <span className="rounded bg-amber-100 px-2 py-0.5 text-xs text-amber-900">Seed 演示数据</span>
          ) : null}
          <span className="text-sm text-stone-500">
            {access.platformAdmin ? "平台管理员访问" : access.role === "PROJECT_ADMIN" ? "项目管理员" : "项目成员"}
          </span>
        </div>
        <div className="mt-4">
          <ProjectTabs projectId={projectId} />
        </div>
      </div>
      <div className="mt-4 flex min-h-0 flex-1 flex-col overflow-hidden">{children}</div>
    </div>
  );
}
