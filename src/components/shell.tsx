"use client";

import { signOut } from "next-auth/react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { useEffect, useState } from "react";
import { platformRoleLabel } from "@/lib/labels";

export type ShellUser = {
  id: string;
  name: string;
  email: string;
  platformRole: "PLATFORM_ADMIN" | "USER";
};

type Item = { href: string; label: string; mark: string; soon?: boolean; admin?: boolean };
type Group = { title: string; items: Item[] };

const groups: Group[] = [
  { title: "", items: [{ href: "/", label: "首页", mark: "首" }] },
  { title: "", items: [{ href: "/projects", label: "测试项目", mark: "项" }] },
  {
    title: "测试执行",
    items: [
      { href: "/automation/browser", label: "授权浏览器", mark: "授" },
      { href: "/automation/games", label: "游戏接入检查", mark: "游" },
      { href: "/automation/game-bets", label: "游戏投注测试", mark: "注" },
      { href: "/automation/sports", label: "体育投注测试", mark: "体" },
      { href: "/performance/tasks", label: "性能测试", mark: "压" },
    ],
  },
  {
    title: "测试设计",
    items: [
      { href: "/design/cases", label: "用例库", mark: "库" },
      { href: "/design/generate", label: "原型/UI 用例生成", mark: "生" },
      { href: "/agent", label: "测试 Agent", mark: "智" },
    ],
  },
  {
    title: "",
    items: [
      { href: "/execution/manual", label: "手工测试", mark: "手" },
      { href: "/automation/api", label: "接口自动化", mark: "接" },
      { href: "/automation/ui", label: "UI 自动化", mark: "UI" },
    ],
  },
  {
    title: "平台管理",
    items: [
      { href: "/admin/users", label: "用户与角色", mark: "人", admin: true },
      { href: "/admin/settings", label: "系统设置", mark: "设", admin: true },
      { href: "/admin/agent-models", label: "Agent 模型", mark: "模", admin: true },
      { href: "/admin/agent-prompts", label: "Agent 提示词", mark: "词", admin: true },
    ],
  },
];

export function Shell({ user, children }: { user: ShellUser; children: React.ReactNode }) {
  const [collapsed, setCollapsed] = useState(false);
  useEffect(() => {
    setCollapsed(window.localStorage.getItem("sidebar-collapsed") === "1");
  }, []);
  function toggle() {
    setCollapsed((value) => {
      window.localStorage.setItem("sidebar-collapsed", value ? "0" : "1");
      return !value;
    });
  }
  return (
    <div className="h-dvh overflow-hidden bg-[#eef1f8] text-[#1e2433]">
      <aside className={`fixed inset-y-0 left-0 z-20 hidden h-dvh flex-col overflow-hidden bg-[#1c1740] text-white md:flex ${collapsed ? "w-16" : "w-60"}`}>
        <Brand collapsed={collapsed} />
        <Nav user={user} collapsed={collapsed} />
        <UserBox user={user} collapsed={collapsed} />
        <button type="button" className="border-t border-white/10 px-3 py-2 text-xs text-indigo-100/80 hover:bg-white/10" onClick={toggle} title={collapsed ? "展开侧栏" : "收起侧栏"}>
          {collapsed ? "»" : "« 收起"}
        </button>
      </aside>
      <div className={`flex h-full min-h-0 flex-col ${collapsed ? "md:pl-16" : "md:pl-60"}`}>
        <header className="flex shrink-0 items-center justify-between border-b border-[#e4e8f2] bg-white px-4 py-3 md:hidden">
          <Brand collapsed={false} compact />
          <button className="text-sm text-[#4f46e5]" onClick={() => signOut({ callbackUrl: "/login" })} type="button">退出</button>
        </header>
        <div className="shrink-0 border-b border-[#e4e8f2] bg-white px-3 py-2 md:hidden">
          <Nav user={user} horizontal />
        </div>
        <main className="flex min-h-0 flex-1 flex-col overflow-hidden px-4 py-5 sm:px-6">{children}</main>
      </div>
    </div>
  );
}

function Brand({ collapsed, compact = false }: { collapsed: boolean; compact?: boolean }) {
  return (
    <div className={compact ? "flex items-center gap-2" : `flex items-center gap-3 py-5 ${collapsed ? "justify-center px-2" : "px-4"}`}>
      <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-[#4f46e5] text-sm font-semibold text-white">AT</span>
      {collapsed ? null : (
        <span>
          <span className={`block font-semibold leading-tight ${compact ? "text-base text-[#1c1740]" : "text-white"}`}>AutoTest</span>
          <span className={`block text-[11px] ${compact ? "text-slate-500" : "text-indigo-100/70"}`}>测试平台</span>
        </span>
      )}
    </div>
  );
}

function Nav({ user, collapsed = false, horizontal = false }: { user: ShellUser; collapsed?: boolean; horizontal?: boolean }) {
  const pathname = usePathname();
  return (
    <nav className={horizontal ? "flex gap-3 overflow-x-auto text-sm" : "sidebar-scroll min-h-0 flex-1 space-y-3 overflow-y-auto px-2 pb-4"}>
      {groups.map((group) => {
        const items = group.items.filter((item) => !item.admin || user.platformRole === "PLATFORM_ADMIN");
        if (items.length === 0) return null;
        return (
          <div key={group.title || items[0].href}>
            {group.title && !horizontal && !collapsed ? <div className="px-3 pb-1 text-[11px] text-indigo-100/45">{group.title}</div> : null}
            <div className={horizontal ? "flex gap-2" : "space-y-0.5"}>
              {items.map((item) => {
                const active = item.href === "/" ? pathname === "/" : pathname === item.href || pathname.startsWith(`${item.href}/`);
                return (
                  <Link
                    key={item.href}
                    href={item.href}
                    title={item.label}
                    className={`flex items-center gap-2 rounded-lg px-3 py-2 text-sm ${collapsed ? "justify-center px-0" : ""} ${
                      active ? (horizontal ? "bg-[#ecebff] font-medium text-[#4338ca]" : "bg-[#4f46e5] font-medium text-white") : horizontal ? "text-slate-600" : "text-indigo-50/80 hover:bg-white/10"
                    }`}
                  >
                    {collapsed && !horizontal ? <span className="flex h-6 w-6 shrink-0 items-center justify-center rounded bg-white/10 text-[11px]">{item.mark}</span> : null}
                    {collapsed && !horizontal ? null : <span className="truncate">{item.label}</span>}
                    {item.soon && !collapsed && !horizontal ? <span className="ml-auto text-[10px] text-amber-200">建设中</span> : null}
                  </Link>
                );
              })}
            </div>
          </div>
        );
      })}
    </nav>
  );
}

function UserBox({ user, collapsed }: { user: ShellUser; collapsed: boolean }) {
  return (
    <div className={`relative z-30 shrink-0 border-t border-white/10 bg-[#1c1740] text-sm ${collapsed ? "px-2 py-3" : "px-4 py-3"}`}>
      {collapsed ? null : (
        <>
          <div className="truncate font-medium">{user.name}</div>
          <div className="truncate text-xs text-indigo-100/60">{user.email}</div>
          <div className="mt-1 text-xs text-indigo-100/80">{platformRoleLabel[user.platformRole]}</div>
        </>
      )}
      <button className="mt-3 w-full rounded-md px-2 py-1.5 text-left text-xs text-indigo-100 hover:bg-white/10" title="退出登录" onClick={() => signOut({ callbackUrl: "/login" })} type="button">
        {collapsed ? "退" : "退出登录"}
      </button>
    </div>
  );
}
