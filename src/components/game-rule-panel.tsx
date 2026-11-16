"use client";

import { useState } from "react";
import type { TeachingPhase, TeachingRecordView } from "@/lib/game-rule-state";
import { formatTime } from "@/lib/labels";
import { Button, Field, Select, TextArea, TextInput } from "@/components/ui";

type ConfirmedRule = {
  version: number;
  label: string;
  vendor: string;
  gameType: string;
  sampleName: string;
  confirmedAt: string;
  confirmedBy: string;
  timeoutMs?: string;
  locator?: string;
  locatorSource?: string;
  successText?: string;
};

function recordLocator(record: TeachingRecordView) {
  if (!record.locator) return "待确认，定位器留空";
  return record.locatorSource || "已填写";
}

function isStaticRequest(path: string) {
  return /\.(css|js|mjs|map|woff2?|ttf|otf|eot|png|jpe?g|gif|webp|svg|ico|avif)(?:$|[?#])/i.test(path);
}

export function GameRulePanel({
  phase,
  label,
  reason,
  records,
  rule,
  selectedId,
  compareId,
  pending,
  onSelect,
  onCompare,
  onConfirm,
  onGenerate,
  onDiscard,
  onDelete,
  onEdit,
  onManual,
  onReteach,
  onFinish,
  onRecord,
}: {
  phase: TeachingPhase;
  label: string;
  reason: string;
  records: TeachingRecordView[];
  rule: ConfirmedRule | null;
  selectedId: string;
  compareId: string;
  pending: string;
  onSelect: (id: string) => void;
  onCompare: (id: string) => void;
  onConfirm: (id: string) => void;
  onGenerate: (id: string) => void;
  onDiscard: (id: string) => void;
  onDelete: (id: string) => void;
  onEdit: (id: string, patch: { vendor: string; gameType: string; locator: string; note: string; successText: string; failureText: string; humanText: string; startPath: string; targetText: string; timeoutMs: string }) => void;
  onManual: () => void;
  onReteach: () => void;
  onFinish: () => void;
  onRecord: (note: string) => void;
}) {
  const selected = records.find((item) => item.id === selectedId) || records[0] || null;
  const compared = records.find((item) => item.id === compareId && item.id !== selected?.id) || null;
  const [editing, setEditing] = useState(false);
  const [evidenceOpen, setEvidenceOpen] = useState(true);
  const [vendor, setVendor] = useState("");
  const [gameType, setGameType] = useState("");
  const [locator, setLocator] = useState("");
  const [note, setNote] = useState("");
  const [successText, setSuccessText] = useState("");
  const [failureText, setFailureText] = useState("");
  const [humanText, setHumanText] = useState("");
  const [startPath, setStartPath] = useState("");
  const [targetText, setTargetText] = useState("");
  const [timeoutMs, setTimeoutMs] = useState("");
  const [locatorOpen, setLocatorOpen] = useState(false);
  const [historyOpen, setHistoryOpen] = useState(false);
  const [stageNote, setStageNote] = useState("");
  const draft = Boolean(selected?.reliable && !selected.discardedAt);
  const visibleRecords = historyOpen ? records : records.slice(0, 3);
  const evidenceRequests = (selected?.requests || []).filter((item) => !isStaticRequest(item.path));

  function beginEdit(record: TeachingRecordView) {
    setVendor(record.vendor);
    setGameType(record.gameType);
    setLocator(record.locator);
    setNote(record.note);
    setSuccessText(record.successText || record.success.filter((item) => item.status === "已观察").map((item) => item.label).join("\n"));
    setFailureText(record.failureText || record.failure.filter((item) => item.status === "已观察").map((item) => item.label).join("\n"));
    setHumanText(record.humanText || "验证码、OTP、风控或证据不足时暂停，记为待人工处理。");
    setStartPath(record.startPath || record.beforePath);
    setTargetText(record.targetText || record.afterPath);
    setTimeoutMs(record.timeoutMs);
    setLocatorOpen(false);
    setEditing(true);
    onSelect(record.id);
  }

  return (
    <section id="rule-confirm" className="rounded-lg border border-[#e6e9f2] bg-white p-3">
      <div className="flex flex-wrap items-center gap-2">
        <h2 className="text-sm font-medium text-slate-900">规则确认</h2>
        <span className="rounded-full bg-slate-100 px-2 py-0.5 text-xs text-slate-700">{label}</span>
      </div>
      <div className="mt-3 flex flex-wrap gap-2">
        {phase === "observing" ? (
          <Button type="button" disabled={pending !== ""} onClick={onFinish}>{pending === "teach-finish" ? "正在结束…" : "结束示教"}</Button>
        ) : (
          <Button type="button" variant="secondary" disabled={pending !== ""} onClick={onReteach}>{pending === "teach-start" ? "正在开始…" : "开始示教"}</Button>
        )}
      </div>
      {phase === "observing" ? (
        <div className="mt-3 flex flex-wrap items-end gap-2">
          <div className="min-w-48 flex-1">
            <Field label="阶段备注">
              <Select value={stageNote} onChange={(event) => setStageNote(event.target.value)}>
                <option value="">请选择</option>
                <option value="启动页">启动页</option>
                <option value="PLAY">PLAY</option>
                <option value="可玩">可玩</option>
                <option value="旋转后">旋转后</option>
              </Select>
            </Field>
          </div>
          <Button type="button" variant="secondary" disabled={pending !== "" || !stageNote.trim()} onClick={() => onRecord(stageNote.trim())}>{pending === "teach-record" ? "正在记录…" : "记录当前状态"}</Button>
          <p className="basis-full text-xs text-slate-500">只读取你当前打开的页面。不会点击游戏内控件。手动打开注单页时，只保存接口字段名和表格列名。</p>
        </div>
      ) : null}
      {rule ? (
        <div className="mt-3 rounded-lg border border-[#e6e9f2] bg-[#f8f9fd] p-3">
          <p className="text-sm font-medium text-slate-900">当前规则</p>
          <dl className="mt-2 grid gap-2 text-sm sm:grid-cols-4">
            <div><dt className="text-xs text-slate-500">版本</dt><dd>v{rule.version}</dd></div>
            <div><dt className="text-xs text-slate-500">确认人</dt><dd>{rule.confirmedBy || "未记录"}</dd></div>
            <div><dt className="text-xs text-slate-500">时间</dt><dd>{formatTime(rule.confirmedAt)}</dd></div>
            <div><dt className="text-xs text-slate-500">适用范围</dt><dd>本项目环境 · {rule.vendor || "厂商未填写"} · {rule.gameType || "类型未填写"}</dd></div>
          </dl>
          {rule.successText ? <p className="mt-2 whitespace-pre-wrap text-sm text-slate-700">进入成功判据：{rule.successText}</p> : null}
        </div>
      ) : <p className="mt-3 text-sm text-slate-600">无可用规则。示教草稿确认保存后才会生效。</p>}
      <p className="mt-2 text-sm">{draft ? "本次示教草稿，尚未确认，不能代替已加载规则。" : selected && !selected.discardedAt ? "本次示教没有生成进入规则草稿。原因只写在下方，已保存的规则不会因此被替换。" : "还没有本次示教草稿。"}</p>
      {phase === "inapplicable" && rule ? <p className="mt-2 text-sm text-amber-800">规则不适用。{rule.label} 已保存，但缺少游戏画面或标题证据，不能用于批量检查。</p> : null}
      {selected ? (
        <div className="mt-3 rounded-lg bg-[#f6f7fb] p-3 text-sm">
          <p className="font-medium">本次示教结果</p>
          <p className="mt-1">{selected.launchDraft ? "待确认的启动流程草稿。" : draft ? "已生成规则草稿，尚未确认。" : "未生成规则草稿。"} {selected.reason || reason}</p>
          <ul className="mt-2 space-y-1 text-xs text-slate-600">
            <li>捕获的手动操作数：{selected.clickCount}</li>
            <li>观察到的页面变化数：{selected.pageChangeCount}</li>
            <li>观察到的相关请求数：{selected.requestCount}</li>
            <li>游戏容器或加载信号：{selected.hasContainer || selected.hasLoadSignal ? "有" : "没有"}{selected.hasLoadSignal ? "，页面有变化或出现画面" : ""}</li>
            <li>成功证据：{selected.hasSuccess ? "有" : "没有"} · 失败证据：{selected.hasFailure ? "有" : "没有"}</li>
            <li>路径 {selected.beforePath || "未知"} → {selected.afterPath || "未知"} · {formatTime(selected.finishedAt)} · {selected.author}</li>
          </ul>
          {(draft || selected.launchDraft) && evidenceOpen ? (
            <div className="mt-3">
              <p>样本 {selected.sampleName || "未命名"} · 厂商 {selected.vendor || "未知"}</p>
              <p className="mt-1 text-xs text-slate-600">定位器 {selected.locator || "未形成"} · 页面上匹配 {selected.matchCount} 个 · {selected.clickEvidence || "点击只记为已尝试。"}</p>
              {selected.matchNotice ? <p className="mt-1 text-xs text-slate-600">匹配预览：{selected.matchNotice}{selected.missing.length ? ` ${selected.missing.join("；")}` : ""}{selected.matchedCards.length ? ` 可覆盖 ${selected.matchedCards.map((item) => item.name).join("、")}` : ""}</p> : null}
              <ul className="mt-2 space-y-1 text-xs text-slate-600">
                {selected.success.map((item) => <li key={`success-${item.id}`}>成功 · {item.status} · {item.label} · {item.evidence}</li>)}
                {selected.failure.map((item) => <li key={`failure-${item.id}`}>失败 · {item.status} · {item.label} · {item.evidence}</li>)}
                {selected.unverified.map((item) => <li key={`unverified-${item.id}`}>未经验证 · {item.status} · {item.label} · {item.evidence}</li>)}
                {evidenceRequests.map((item, index) => <li key={`request-${index}-${item.method}-${item.path}-${item.status}`}>请求 · {item.method} {item.path} · {item.status || "无状态码"}</li>)}
                {selected.requests.length > evidenceRequests.length ? <li>样式、脚本、字体和图片请求已收起。</li> : null}
              </ul>
            </div>
          ) : null}
          {editing ? (
            <div className="mt-3 grid gap-3">
              <div className="grid gap-2 md:grid-cols-2">
                <Field label="厂商"><TextInput value={vendor} onChange={(event) => setVendor(event.target.value)} /></Field>
                <Field label="游戏类型"><TextInput value={gameType} onChange={(event) => setGameType(event.target.value)} /></Field>
                <Field label="起始页面"><TextInput value={startPath} onChange={(event) => setStartPath(event.target.value)} /></Field>
                <Field label="目标页面条件"><TextInput value={targetText} onChange={(event) => setTargetText(event.target.value)} /></Field>
                <Field label="超时（毫秒）"><TextInput value={timeoutMs} onChange={(event) => setTimeoutMs(event.target.value)} /></Field>
              </div>
              <Field label="进入成功判据"><TextArea rows={6} value={successText} onChange={(event) => setSuccessText(event.target.value)} placeholder="游戏详情路径、与候选匹配的名称或 ID，以及游戏主体已加载。不能只写 URL 或 HTTP 200。" /></Field>
              <Field label="失败条件"><TextArea rows={4} value={failureText} onChange={(event) => setFailureText(event.target.value)} /></Field>
              <Field label="待人工处理条件"><TextArea rows={3} value={humanText} onChange={(event) => setHumanText(event.target.value)} /></Field>
              <Field label="规则说明"><TextArea rows={4} value={note} onChange={(event) => setNote(event.target.value)} placeholder="补充说明。成功条件请写在上方的进入成功判据。" /></Field>
              <div>
                <Button type="button" variant="secondary" onClick={() => setLocatorOpen((open) => !open)}>{locatorOpen ? "收起定位器" : "高级：定位器（可选）"}</Button>
                {locatorOpen ? (
                  <div className="mt-2">
                    <p className="mb-2 text-xs text-slate-600">优先使用角色和名称、可访问文本或 data-testid。没有这些证据时留空并标待确认，不必手工猜 CSS。CSS 或 XPath 只作为已经实测过的备用。</p>
                    <p className="mb-2 text-xs text-slate-600">来源 {recordLocator(selected)} · {selected.locatorEvidence || "没有命中证据。"}</p>
                    <Field label="定位器"><TextArea rows={3} value={locator} onChange={(event) => setLocator(event.target.value)} /></Field>
                  </div>
                ) : null}
              </div>
              <div className="flex items-end gap-2">
                <Button type="button" variant="secondary" disabled={pending !== ""} onClick={() => { onEdit(selected.id, { vendor, gameType, locator, note, successText, failureText, humanText, startPath, targetText, timeoutMs }); setEditing(false); }}>保存编辑</Button>
                <Button type="button" variant="secondary" onClick={() => setEditing(false)}>取消编辑</Button>
              </div>
            </div>
          ) : null}
          <div className="mt-3 flex flex-wrap gap-2">
            {draft || selected.launchDraft ? (
              <>
                <Button type="button" variant="secondary" onClick={() => setEvidenceOpen((open) => !open)}>{evidenceOpen ? "收起证据" : "查看证据"}</Button>
                <Button type="button" variant="secondary" disabled={pending !== ""} onClick={() => onGenerate(selected.id)}>生成草稿</Button>
                <Button type="button" variant="secondary" disabled={pending !== ""} onClick={() => beginEdit(selected)}>编辑规则</Button>
                <Button type="button" disabled={pending !== ""} onClick={() => onConfirm(selected.id)}>确认并保存规则</Button>
                <Button type="button" variant="danger" disabled={pending !== ""} onClick={() => onDiscard(selected.id)}>放弃草稿</Button>
              </>
            ) : (
              <>
                <Button type="button" variant="secondary" disabled={pending !== ""} onClick={onReteach}>重新示教</Button>
                <Button type="button" variant="secondary" disabled={pending !== ""} onClick={() => beginEdit(selected)}>手动编辑规则</Button>
              </>
            )}
          </div>
        </div>
      ) : (
        <div className="mt-3 text-sm text-slate-600">
          <p>{phase === "observing" ? "正在观察。结束后会在这里显示本次示教结果。" : "还没有示教记录。结束后如果没有草稿，这里会说明原因。"}</p>
          <div className="mt-3 flex flex-wrap gap-2">
            <Button type="button" variant="secondary" disabled={pending !== ""} onClick={onManual}>手动编辑规则</Button>
          </div>
        </div>
      )}
      {selected && records.length > 1 ? (
        <div className="mt-3 max-w-sm">
          <Field label="和另一次比较">
            <Select value={compareId} onChange={(event) => onCompare(event.target.value)}>
              <option value="">不比较</option>
              {records.filter((item) => item.id !== selected.id).map((item) => (
                <option key={item.id} value={item.id}>{formatTime(item.finishedAt)} · {item.author}</option>
              ))}
            </Select>
          </Field>
        </div>
      ) : null}
      {compared && selected ? (
        <div className="mt-3 grid gap-2 text-xs text-slate-600 md:grid-cols-2">
          <p>当前：操作 {selected.clickCount} · 页面变化 {selected.pageChangeCount} · 请求 {selected.requestCount} · {selected.reliable ? "有草稿" : "无草稿"}</p>
          <p>对比：操作 {compared.clickCount} · 页面变化 {compared.pageChangeCount} · 请求 {compared.requestCount} · {compared.reliable ? "有草稿" : "无草稿"} · {compared.reason}</p>
        </div>
      ) : null}
      {records.length > 0 ? (
        <div id="teaching-history" className="mt-3">
          <p className="text-sm font-medium text-slate-900">示教历史</p>
          <ul className="mt-2 space-y-2">
            {visibleRecords.map((item) => (
              <li key={item.id} className={`rounded-md border px-3 py-2 text-xs ${item.id === selected?.id ? "border-[#0e6b4f] bg-emerald-50" : "border-[#e6e9f2]"}`}>
                <p>{formatTime(item.finishedAt)} · {item.author} · {item.discardedAt ? "已放弃" : item.reliable ? "草稿待确认" : "未生成草稿"} · 操作 {item.clickCount} · 变化 {item.pageChangeCount} · 请求 {item.requestCount}</p>
                <p className="mt-1 text-slate-600">{item.reason}</p>
                <div className="mt-2 flex flex-wrap gap-2">
                  <Button type="button" variant="secondary" className="px-2 py-1 text-xs" onClick={() => onSelect(item.id)}>查看</Button>
                  <Button type="button" variant="danger" className="px-2 py-1 text-xs" disabled={pending !== ""} onClick={() => onDelete(item.id)}>删除</Button>
                </div>
              </li>
            ))}
          </ul>
          {records.length > 3 ? (
            <button type="button" className="mt-2 text-xs text-[#4f46e5]" onClick={() => setHistoryOpen((open) => !open)}>{historyOpen ? "只看最近 3 条" : `查看更早的 ${records.length - 3} 条`}</button>
          ) : null}
        </div>
      ) : null}
    </section>
  );
}
