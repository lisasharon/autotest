"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import { PageFrame } from "@/components/page-frame";
import { Alert } from "@/components/ui";
import { api } from "@/lib/client";

type Item = {
  id: string;
  name: string;
  baseUrl: string;
  description: string;
  runs: number;
  project: { id: string; name: string; key: string };
};

export default function EnvironmentsPage() {
  const [items, setItems] = useState<Item[] | null>(null);
  const [error, setError] = useState("");

  useEffect(() => {
    void api<{ items: Item[] }>("/api/workspace/environments")
      .then((data) => setItems(data.items))
      .catch((err) => setError(err.message));
  }, []);

  return (
    <PageFrame
      header={(
        <>
          <div>
            <h1 className="text-xl font-semibold">环境列表</h1>
            <p className="mt-1 text-sm text-slate-500">来自当前账号可访问项目的测试环境。变量不会显示在这里。</p>
          </div>
          {error ? <Alert>{error}</Alert> : null}
        </>
      )}
    >
      <section className="rounded-xl border border-[#e6e9f2] bg-white shadow-sm">
        {!items ? <p className="p-4 text-sm text-slate-500">正在加载环境…</p> : items.length === 0 ? (
          <p className="p-4 text-sm text-slate-500">还没有环境。请到项目里添加。</p>
        ) : (
          <table className="w-full min-w-[720px] text-left text-sm">
            <thead className="bg-[#f8f9fd] text-xs text-slate-500">
              <tr>
                <th className="px-4 py-2 font-medium">环境</th>
                <th className="px-3 py-2 font-medium">项目</th>
                <th className="px-3 py-2 font-medium">地址</th>
                <th className="px-3 py-2 font-medium">执行次数</th>
              </tr>
            </thead>
            <tbody>
              {items.map((item) => (
                <tr key={item.id} className="border-t border-[#f1f3f8]">
                  <td className="px-4 py-2.5">
                    <div className="font-medium">{item.name}</div>
                    <div className="text-xs text-slate-400">{item.description}</div>
                  </td>
                  <td className="px-3 py-2.5"><Link className="text-[#4338ca]" href={`/projects/${item.project.id}/environments`}>{item.project.name}</Link></td>
                  <td className="px-3 py-2.5 text-slate-500">{item.baseUrl}</td>
                  <td className="px-3 py-2.5">{item.runs}</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </section>
    </PageFrame>
  );
}
