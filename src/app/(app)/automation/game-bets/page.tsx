"use client";

import { useState, type ReactNode } from "react";
import { BrowserGrantStatus } from "@/components/browser-grant-status";
import { PageFrame } from "@/components/page-frame";
import { Field, Select } from "@/components/ui";
import { findGameBetPlaybook, GAME_BET_CATEGORIES, GAME_BET_VENDORS, gameBetCategoryLabel, gameBetVendorLabel } from "@/lib/slot-bet-script";

function FoldBlock({ title, children }: { title: string; children: ReactNode }) {
  const [open, setOpen] = useState(false);
  return (
    <section className="rounded-xl border border-[#e4e8f2] bg-white p-4">
      <div className="flex items-center justify-between gap-3">
        <h2 className="text-sm font-semibold">{title}</h2>
        <button type="button" className="rounded-md border border-[#d5d8e8] px-3 py-1 text-sm text-slate-600" aria-expanded={open} onClick={() => setOpen((value) => !value)}>
          {open ? "折叠" : "展开"}
        </button>
      </div>
      {open ? children : null}
    </section>
  );
}

export default function GameBetPage() {
  const [categoryId, setCategoryId] = useState("slots");
  const [vendorCode, setVendorCode] = useState("SG");
  const playbook = findGameBetPlaybook(categoryId, vendorCode);
  const category = gameBetCategoryLabel(categoryId);
  const vendor = gameBetVendorLabel(vendorCode);

  return (
    <PageFrame
      header={(
        <div>
          <h1 className="text-xl font-semibold">游戏投注测试</h1>
          <p className="mt-1 text-sm text-slate-500">按已记录的电子游戏类型和厂商分开显示步骤。类型目前只有老虎机，记下其他类型后再加。不同厂商的界面不共用步骤。不点存款、支付、立即刷新和 CANCEL。</p>
        </div>
      )}
    >
      <div className="space-y-4">
        <section className="rounded-xl border border-[#e4e8f2] bg-white p-4">
          <BrowserGrantStatus followSavedScope projectId="" environmentId="" />
          <p className="mt-2 text-sm text-slate-500">记录本身不下注。以后按这些步骤自动投注时，用的是同一个授权浏览器。</p>
        </section>
        <section className="rounded-xl border border-[#e4e8f2] bg-white p-4">
          <div className="grid gap-3 md:grid-cols-2">
            <Field label="电子游戏类型">
              <Select value={categoryId} onChange={(event) => setCategoryId(event.target.value)}>
                {GAME_BET_CATEGORIES.map((item) => <option key={item.id} value={item.id}>{item.label}</option>)}
              </Select>
            </Field>
            <Field label="厂商">
              <Select value={vendorCode} onChange={(event) => setVendorCode(event.target.value)}>
                {GAME_BET_VENDORS.map((item) => (
                  <option key={item.code} value={item.code}>{item.name === item.code ? item.code : `${item.code} · ${item.name}`}</option>
                ))}
              </Select>
            </Field>
          </div>
        </section>
        {playbook ? (
          <>
            <FoldBlock title={`${category} · ${vendor} 的记录`}>
              <p className="mt-2 text-sm text-slate-600">
                {playbook.sample.when}，娱乐场「{playbook.sample.category}」第一款 {playbook.sample.card}。游戏 {playbook.sample.game}，厂商 {playbook.sample.providerName}（{playbook.sample.providerCode}），{playbook.sample.path}。点 START 后，用 BET 上面的硬币图标打开下注框，把 {playbook.sample.defaultBet} 减到 {playbook.sample.targetBet}，点 CONFIRM。旋转 {playbook.sample.spinCount} 次，每次下注 {playbook.sample.stakeEach}。余额 {playbook.sample.balanceBefore} 变成 {playbook.sample.balanceAfter}，BANK 一直是 {playbook.sample.bank}。单号 {playbook.sample.tickets.join("、")}。
              </p>
            </FoldBlock>
            <FoldBlock title={`${category} · ${vendor} 的操作步骤`}>
              <ol className="mt-3 space-y-3">
                {playbook.steps.map((step, index) => (
                  <li key={step.id} className="text-sm">
                    <div className="font-medium">{index + 1}. {step.label}</div>
                    <p className="mt-1 text-slate-600">{step.detail}</p>
                  </li>
                ))}
              </ol>
            </FoldBlock>
          </>
        ) : (
          <section className="rounded-xl border border-[#e4e8f2] bg-white p-4">
            <p className="text-sm text-slate-600">{category} · {vendor} 还没有走通的操作记录。换到已经记录的类型和厂商，才能看到对应步骤。</p>
          </section>
        )}
      </div>
    </PageFrame>
  );
}
