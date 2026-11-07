"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";

const tabs = [
  { href: "", label: "概览" },
  { href: "/cases", label: "测试用例" },
  { href: "/runs", label: "执行记录" },
  { href: "/reports", label: "测试报告" },
  { href: "/environments", label: "环境" },
  { href: "/members", label: "成员" },
  { href: "/learning", label: "经验" },
];

export function ProjectCrumb({ name }: { name: string }) {
  const pathname = usePathname();
  const label = pathname.includes("/cases/generate") ? "原型/UI 用例生成"
    : pathname.includes("/analysis") ? "分析记录"
    : pathname.includes("/cases") ? "测试用例"
    : pathname.includes("/runs") ? "执行记录"
    : pathname.includes("/reports") ? "测试报告"
    : pathname.includes("/environments") ? "环境"
    : pathname.includes("/members") ? "成员"
    : pathname.includes("/learning") ? "经验"
    : "概览";
  return <p className="text-sm text-slate-500">测试项目 / {name} / {label}</p>;
}

export function ProjectTabs({ projectId }: { projectId: string }) {
  const pathname = usePathname();
  const base = `/projects/${projectId}`;
  return (
    <div className="flex gap-1 overflow-x-auto border-b border-[#e6e9f2]">
      {tabs.map((tab) => {
        const href = `${base}${tab.href}`;
        const active = tab.href === ""
          ? pathname === base
          : tab.href === "/cases"
            ? pathname.startsWith(`${base}/cases`) || pathname.startsWith(`${base}/analysis`)
            : pathname === href || pathname.startsWith(`${href}/`);
        return (
          <Link key={tab.href} href={href} className={`shrink-0 border-b-2 px-3 py-2 text-sm ${active ? "border-[#4f46e5] font-medium text-[#4338ca]" : "border-transparent text-slate-500"}`}>
            {tab.label}
          </Link>
        );
      })}
    </div>
  );
}
