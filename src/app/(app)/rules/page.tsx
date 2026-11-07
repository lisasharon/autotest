"use client";

import { useEffect, useState } from "react";
import { PageFrame } from "@/components/page-frame";
import { Alert } from "@/components/ui";
import { api } from "@/lib/client";

const categories = [
  { id: "API", label: "接口" },
  { id: "UI", label: "UI" },
  { id: "PERFORMANCE", label: "性能" },
] as const;

type Rule = {
  id: string;
  category: "API" | "UI" | "PERFORMANCE";
  sortOrder: number;
  ruleKey: string;
  name: string;
  meaning: string;
  scenario: string;
};

export default function RulesPage() {
  const [category, setCategory] = useState<(typeof categories)[number]["id"]>("API");
  const [items, setItems] = useState<Rule[] | null>(null);
  const [error, setError] = useState("");

  useEffect(() => {
    void api<{ items: Rule[] }>("/api/rules").then((data) => setItems(data.items)).catch((err) => setError(err.message));
  }, []);

  const rows = (items || []).filter((item) => item.category === category);
  return (
    <PageFrame
      header={(
        <>
          <div>
            <h1 className="text-xl font-semibold">覆盖规则库</h1>
            <p className="mt-1 text-sm text-slate-500">全局共享的必测视角。这是内置规则，不绑定某个项目，也不会因为删除项目而消失。</p>
          </div>
          {error ? <Alert>{error}</Alert> : null}
          <div className="flex gap-2">
            {categories.map((item) => (
              <button
                key={item.id}
                type="button"
                className={`rounded-full px-3 py-1.5 text-sm ${category === item.id ? "bg-[#ecebff] text-[#4338ca]" : "bg-white text-slate-600 ring-1 ring-[#e6e9f2]"}`}
                onClick={() => setCategory(item.id)}
              >
                {item.label} {items ? items.filter((rule) => rule.category === item.id).length : ""}
              </button>
            ))}
          </div>
        </>
      )}
    >
      <section className="rounded-xl border border-[#e6e9f2] bg-white shadow-sm">
        {!items ? <p className="p-4 text-sm text-slate-500">正在加载规则…</p> : (
          <table className="w-full min-w-[760px] text-left text-sm">
            <thead className="bg-[#f8f9fd] text-xs text-slate-500">
              <tr>
                <th className="px-4 py-2 font-medium">排序</th>
                <th className="px-3 py-2 font-medium">rule_key</th>
                <th className="px-3 py-2 font-medium">名称</th>
                <th className="px-3 py-2 font-medium">含义</th>
                <th className="px-3 py-2 font-medium">适用场景</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((rule) => (
                <tr key={rule.id} className="border-t border-[#f1f3f8] align-top">
                  <td className="px-4 py-2.5">{rule.sortOrder}</td>
                  <td className="px-3 py-2.5 font-mono text-xs text-slate-600">{rule.ruleKey}</td>
                  <td className="px-3 py-2.5 font-medium">{rule.name}</td>
                  <td className="px-3 py-2.5 text-slate-600">{rule.meaning}</td>
                  <td className="px-3 py-2.5 text-slate-500">{rule.scenario}</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </section>
    </PageFrame>
  );
}
