"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import { PageFrame } from "@/components/page-frame";
import { Alert, Badge } from "@/components/ui";
import { api } from "@/lib/client";
import { formatTime, runStatusLabel } from "@/lib/labels";

type Task = {
  id: string;
  title: string;
  status: keyof typeof runStatusLabel;
  createdAt: string;
  demo?: boolean;
  project: { name: string; isSeed?: boolean };
  environment: { name: string };
  counts: { passed: number; failed: number; pending: number };
};

export default function UiTasksPage() {
  const [items, setItems] = useState<Task[] | null>(null);
  const [error, setError] = useState("");
  useEffect(() => {
    void api<{ items: Task[] }>("/api/automation/ui?page=1&pageSize=20")
      .then((data) => setItems(data.items))
      .catch((err) => setError(err.message));
  }, []);
  return (
    <PageFrame
      header={(
        <>
          <div className="flex flex-wrap items-end justify-between gap-3">
            <div>
              <h1 className="text-xl font-semibold">UI 自动化</h1>
              <p className="mt-1 max-w-3xl text-sm text-slate-500">Playwright 在后台 Worker 里启动 Chromium。本地 mock 冒烟可以执行。沙箱上的活动、投注、存款和提款只在管理员启用、专用测试账号和模拟数据齐全后执行。验证码、OTP 和风控会暂停并等待人工处理，不会绕过。</p>
            </div>
            <Link href="/automation/ui/new" className="inline-flex rounded-md bg-[#4f46e5] px-3 py-2 text-sm font-medium text-white">新建冒烟</Link>
          </div>
          {error ? <Alert>{error}</Alert> : null}
        </>
      )}
    >
      <div className="space-y-4">
      <section className="rounded-xl border border-[#e6e9f2] bg-white p-4 text-sm text-slate-600 shadow-sm">
        <div className="font-medium text-slate-800">沙箱场景清单</div>
        <ul className="mt-2 list-disc space-y-1 pl-5">
          <li>打开体育首页，确认赛事列表出现</li>
          <li>切换语言后，标题和空状态文案变化</li>
          <li>游戏搜索无结果时出现空状态</li>
          <li>未登录访问需要登录的页面时被拒绝</li>
        </ul>
      </section>
      {!items ? <p className="text-sm text-slate-500">正在加载…</p> : items.length === 0 ? (
        <p className="text-sm text-slate-500">还没有 UI 任务。先在项目里建立界面用例，再选择已启用的 mock 环境执行。</p>
      ) : (
        <table className="w-full text-left text-sm">
          <thead className="text-xs text-slate-400"><tr><th className="py-2">任务</th><th>项目</th><th>环境</th><th>状态</th><th>时间</th></tr></thead>
          <tbody>
            {items.map((item) => (
              <tr key={item.id} className="border-t border-[#f1f3f8]">
                <td className="py-2"><Link className="text-[#4338ca]" href={`/automation/ui/${item.id}`}>{item.title}</Link></td>
                <td>{item.project.name}{item.demo || item.project.isSeed ? <span className="ml-1 text-[10px] text-amber-700">演示数据</span> : null}</td>
                <td>{item.environment.name}</td>
                <td><Badge value={item.status}>{runStatusLabel[item.status]}</Badge></td>
                <td className="text-xs text-slate-500">{formatTime(item.createdAt)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
      </div>
    </PageFrame>
  );
}
