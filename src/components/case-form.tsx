"use client";

import { useRouter } from "next/navigation";
import { useEffect, useState } from "react";
import { ExecuteDialog } from "@/components/execute-dialog";
import { Button, Field, Select, TextArea, TextInput } from "@/components/ui";
import { api } from "@/lib/client";

type Member = { user: { id: string; name: string; email: string } };
type CaseData = {
  title: string;
  module: string;
  type: "API" | "MANUAL" | "UI";
  priority: "P0" | "P1" | "P2" | "P3";
  precondition: string;
  steps: string;
  expectedResult: string;
  attention?: string;
  trace?: { sourceType?: string; sourceUrl?: string; evidence?: string; confirmStatus?: string; confirmGap?: string; role?: string } | null;
  maintainerId: string | null;
  status: "DRAFT" | "ACTIVE" | "DEPRECATED";
  apiSpec: unknown;
  code?: string;
  version?: number;
};
type Pair = { key: string; value: string };
type Assertion =
  | { type: "status"; expect: string }
  | { type: "jsonPath"; path: string; expect: string }
  | { type: "responseTime"; maxMs: string }
  | { type: "header"; name: string; expect: string }
  | { type: "bodyContains"; expect: string };
type UiStep = { action: "goto" | "click" | "fill" | "expectText"; target: string; value: string };

const API_CASE_PRECONDITION = "Betbus 沙箱环境；未登录；请求不带 Cookie、Authorization 或 Token；接口已确认是只读查询。";
const API_CASE_EXPECTED = "返回 HTTP 200，响应为 JSON；业务码等于浏览器成功响应中的值；响应数据结构符合接口契约。";
const API_CASE_CLEANUP = "只读查询，不修改数据，无需清理。";

const emptySpec = {
  method: "GET",
  path: "/health",
  timeoutMs: "5000",
  authRef: "",
  needsLogin: false,
  cleanup: API_CASE_CLEANUP,
  headers: [] as Pair[],
  headerProfileId: "",
  omitText: "",
  query: [] as Pair[],
  body: "",
  assertions: [{ type: "status", expect: "200" }] as Assertion[],
};

const emptyUi = {
  path: "/ui/home",
  timeoutMs: "15000",
  needsLogin: false,
  accountRef: "",
  steps: [
    { action: "goto", target: "/ui/home", value: "" },
    { action: "click", target: "nav-games", value: "" },
    { action: "expectText", target: "page-title", value: "游戏列表" },
  ] as UiStep[],
};

function pairs(value: unknown) {
  if (!value || typeof value !== "object" || Array.isArray(value)) return [] as Pair[];
  return Object.entries(value).map(([key, item]) => ({ key, value: String(item ?? "") }));
}

function specFromUnknown(value: unknown) {
  const spec = value && typeof value === "object" && !Array.isArray(value) ? value as Record<string, unknown> : {};
  const assertions: Assertion[] = [];
  if (Array.isArray(spec.assertions)) {
    for (const item of spec.assertions) {
      if (!item || typeof item !== "object") continue;
      const row = item as Record<string, unknown>;
      if (row.type === "status") assertions.push({ type: "status", expect: String(row.expect ?? "") });
      if (row.type === "jsonPath") assertions.push({ type: "jsonPath", path: String(row.path ?? ""), expect: String(row.expect ?? "") });
      if (row.type === "responseTime") assertions.push({ type: "responseTime", maxMs: String(row.maxMs ?? "1000") });
      if (row.type === "header") assertions.push({ type: "header", name: String(row.name ?? ""), expect: String(row.expect ?? "") });
      if (row.type === "bodyContains") assertions.push({ type: "bodyContains", expect: String(row.expect ?? "") });
    }
  }
  return {
    method: typeof spec.method === "string" ? spec.method : "GET",
    path: typeof spec.path === "string" ? spec.path : "",
    authRef: typeof spec.authRef === "string" ? spec.authRef : "",
    needsLogin: typeof spec.authRef === "string" && spec.authRef.trim() !== "",
    cleanup: typeof spec.cleanup === "string" ? spec.cleanup : "",
    timeoutMs: spec.timeoutMs ? String(spec.timeoutMs) : "5000",
    headers: pairs(spec.headers),
    headerProfileId: typeof spec.headerProfileId === "string" ? spec.headerProfileId : "",
    omitText: Array.isArray(spec.omitHeaders) ? spec.omitHeaders.map(String).join(",") : "",
    query: pairs(spec.query),
    body: spec.body === undefined ? "" : JSON.stringify(spec.body, null, 2),
    assertions: assertions.length > 0 ? assertions : [{ type: "status" as const, expect: "200" }],
  };
}

function record(rows: Pair[]) {
  const output: Record<string, string> = {};
  for (const row of rows) {
    if (row.key.trim()) output[row.key.trim()] = row.value;
  }
  return output;
}

function expectValue(raw: string) {
  const text = raw.trim();
  if (text === "true") return true;
  if (text === "false") return false;
  if (text === "null") return null;
  if (/^-?\d+(\.\d+)?$/.test(text)) return Number(text);
  return raw;
}

export function CaseForm({ projectId, caseId }: { projectId: string; caseId?: string }) {
  const router = useRouter();
  const [members, setMembers] = useState<Member[]>([]);
  const [form, setForm] = useState<CaseData>({
    title: "",
    module: "",
    type: "API",
    priority: "P2",
    precondition: API_CASE_PRECONDITION,
    steps: "",
    expectedResult: API_CASE_EXPECTED,
    maintainerId: null,
    status: "ACTIVE",
    apiSpec: null,
  });
  const [spec, setSpec] = useState(emptySpec);
  const [ui, setUi] = useState(emptyUi);
  const [notice, setNotice] = useState<{ tone: "error" | "success"; title: string; message: string; next?: string } | null>(null);
  const [executeOpen, setExecuteOpen] = useState(false);
  const [profiles, setProfiles] = useState<Array<{ id: string; name: string }>>([]);
  const [previewEnv, setPreviewEnv] = useState("");
  const [environments, setEnvironments] = useState<Array<{ id: string; name: string; secretKeys?: string[] }>>([]);
  const [headerPreview, setHeaderPreview] = useState("");
  const accountNames = [...new Set(environments.flatMap((item) => item.secretKeys || []))];
  const [canDelete, setCanDelete] = useState(false);

  useEffect(() => {
    if (!notice) return;
    function onKey(event: KeyboardEvent) {
      if (event.key === "Escape") closeNotice();
    }
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [notice]);

  function closeNotice() {
    const next = notice?.tone === "success" ? notice.next : undefined;
    setNotice(null);
    if (next) {
      router.push(next);
      router.refresh();
    }
  }

  useEffect(() => {
    void api<{ items: Member[] }>(`/api/projects/${projectId}/members`).then((data) => setMembers(data.items)).catch(() => undefined);
    void api<{ profiles: Array<{ id: string; name: string }> }>(`/api/projects/${projectId}/headers`).then((data) => setProfiles(data.profiles || [])).catch(() => undefined);
    void api<{ items: Array<{ id: string; name: string; secretKeys?: string[] }> }>(`/api/projects/${projectId}/environments`).then((data) => setEnvironments(data.items || [])).catch(() => undefined);
    void api<{ role: string }>(`/api/projects/${projectId}`).then((data) => {
      setCanDelete(data.role === "PROJECT_ADMIN" || data.role === "PLATFORM_ADMIN");
    }).catch(() => undefined);
    if (!caseId) return;
    void api<{ item: CaseData }>(`/api/projects/${projectId}/cases/${caseId}`).then((data) => {
      setForm(data.item);
      if (data.item.apiSpec) setSpec(specFromUnknown(data.item.apiSpec));
      const rawUi = (data.item as CaseData & { uiSpec?: { path?: string; timeoutMs?: number; accountRef?: string; steps?: Array<Record<string, string>> } }).uiSpec;
      if (rawUi?.path) {
        setUi({
          path: rawUi.path,
          timeoutMs: String(rawUi.timeoutMs || 15000),
          needsLogin: typeof rawUi.accountRef === "string" && rawUi.accountRef.trim() !== "",
          accountRef: typeof rawUi.accountRef === "string" ? rawUi.accountRef : "",
          steps: (rawUi.steps || []).map((step) => ({
            action: (step.action as UiStep["action"]) || "click",
            target: step.path || step.testid || step.name || "",
            value: step.expect || step.value || step.role || "",
          })),
        });
      }
    }).catch((err) => setNotice({ tone: "error", title: "加载失败", message: err instanceof Error ? err.message : "加载失败" }));
  }, [projectId, caseId]);

  function updatePair(kind: "headers" | "query", index: number, field: "key" | "value", value: string) {
    const next = spec[kind].map((row, rowIndex) => rowIndex === index ? { ...row, [field]: value } : row);
    setSpec({ ...spec, [kind]: next });
  }

  async function save(event: React.FormEvent) {
    event.preventDefault();
    setNotice(null);
    if (!form.title.trim()) {
      setNotice({ tone: "error", title: "保存失败", message: "请填写标题" });
      return;
    }
    let apiSpec: unknown = null;
    let uiSpec: unknown = null;
    if (form.type === "UI") {
      if (ui.needsLogin && !/^[A-Za-z0-9_]+$/.test(ui.accountRef.trim())) {
        setNotice({ tone: "error", title: "保存失败", message: "需要登录时请填写测试账号的环境变量名，不要填写密码或 Token" });
        return;
      }
      uiSpec = {
        path: ui.path.trim(),
        timeoutMs: Math.min(120000, Math.max(1000, Number(ui.timeoutMs) || 15000)),
        retries: 0,
        ...(ui.needsLogin ? { accountRef: ui.accountRef.trim() } : {}),
        steps: ui.steps.map((step) => {
          if (step.action === "goto") return { action: "goto", path: step.target.trim() };
          if (step.action === "fill") return { action: "fill", testid: step.target.trim(), value: step.value };
          if (step.action === "expectText") return { action: "expectText", by: "testid", name: step.target.trim(), expect: step.value };
          return { action: "click", by: "testid", name: step.target.trim() };
        }),
      };
    } else if (form.type === "API") {
      const path = spec.path.trim();
      if (!path.startsWith("/") || path.includes("://") || path.startsWith("//")) {
        setNotice({ tone: "error", title: "保存失败", message: "路径必须是以 / 开头的相对路径，不能填写完整 URL" });
        return;
      }
      if (spec.needsLogin && !/^[A-Za-z0-9_]+$/.test(spec.authRef.trim())) {
        setNotice({ tone: "error", title: "保存失败", message: "需要登录时请填写测试账号的环境变量名，不要填写密码或 Token" });
        return;
      }
      let body: unknown;
      if (spec.body.trim()) {
        try {
          body = JSON.parse(spec.body);
        } catch {
          setNotice({ tone: "error", title: "保存失败", message: "请求体不是合法 JSON" });
          return;
        }
      }
      apiSpec = {
        method: spec.method,
        path,
        headers: record(spec.headers),
        ...(spec.headerProfileId ? { headerProfileId: spec.headerProfileId } : {}),
        ...(spec.omitText.trim() ? { omitHeaders: spec.omitText.split(",").map((item) => item.trim()).filter(Boolean) } : {}),
        query: record(spec.query),
        timeoutMs: Math.min(120000, Math.max(1000, Number(spec.timeoutMs) || 5000)),
        ...(spec.needsLogin ? { authRef: spec.authRef.trim() } : {}),
        ...(spec.cleanup.trim() ? { cleanup: spec.cleanup.trim() } : {}),
        ...(body === undefined ? {} : { body }),
        assertions: spec.assertions.map((item) => {
          if (item.type === "status") return { type: "status", expect: Number(item.expect) };
          if (item.type === "responseTime") return { type: "responseTime", maxMs: Number(item.maxMs) };
          if (item.type === "header") return { type: "header", name: item.name.trim(), expect: item.expect };
          if (item.type === "bodyContains") return { type: "bodyContains", expect: item.expect };
          return { type: "jsonPath", path: item.path.trim(), expect: expectValue(item.expect) };
        }),
      };
    }
    const payload = { ...form, maintainerId: form.maintainerId || null, apiSpec, uiSpec };
    try {
      if (caseId) {
        await api(`/api/projects/${projectId}/cases/${caseId}`, { method: "PATCH", body: JSON.stringify(payload) });
        setNotice({ tone: "success", title: "保存成功", message: "用例已保存", next: `/projects/${projectId}/cases` });
      } else {
        const created = await api<{ item: { id: string } }>(`/api/projects/${projectId}/cases`, { method: "POST", body: JSON.stringify(payload) });
        setNotice({ tone: "success", title: "保存成功", message: "用例已保存", next: `/projects/${projectId}/cases/${created.item.id}` });
      }
    } catch (err) {
      setNotice({ tone: "error", title: "保存失败", message: err instanceof Error ? err.message : "保存失败" });
    }
  }

  async function remove() {
    if (!caseId || !window.confirm("确定删除这条用例？")) return;
    setNotice(null);
    try {
      await api(`/api/projects/${projectId}/cases/${caseId}`, { method: "DELETE" });
      router.push(`/projects/${projectId}/cases`);
    } catch (err) {
      setNotice({ tone: "error", title: "删除失败", message: err instanceof Error ? err.message : "删除失败" });
    }
  }

  return (
    <>
      <div className="flex min-h-0 flex-1 flex-col overflow-hidden rounded-xl border border-[#e6e9f2] bg-white shadow-sm">
        <div className="flex shrink-0 items-center justify-between gap-3 border-b border-[#e6e9f2] px-4 py-4">
        <div>
          <h2 className="text-lg font-semibold">{caseId ? `${form.code || "用例"} · v${form.version || 1}` : "新建测试用例"}</h2>
          {caseId ? null : <p className="mt-1 text-xs text-stone-500">保存到当前项目的用例库，不会马上执行。要跑接口，请到「接口自动化」新建任务。</p>}
        </div>
        <div className="flex gap-2">
          {caseId && form.type === "API" ? (
            <button type="button" className="rounded-md bg-[#4f46e5] px-3 py-2 text-sm font-medium text-white disabled:cursor-not-allowed disabled:opacity-50" disabled={form.status !== "ACTIVE"} title={form.status === "ACTIVE" ? "选择环境后创建接口任务" : "只有有效的接口用例可以执行"} onClick={() => setExecuteOpen(true)}>执行</button>
          ) : null}
          {caseId && canDelete ? <Button variant="danger" type="button" onClick={remove}>删除</Button> : null}
        </div>
      </div>
      <form className="grid min-h-0 flex-1 gap-3 overflow-auto p-4" onSubmit={save}>
        {form.attention ? <div className="rounded-md border border-rose-200 bg-rose-50 px-3 py-2 text-sm text-rose-900"><span className="font-medium">重点 </span>{form.attention}</div> : null}
        {form.trace ? <div className="rounded-md border border-[#e6e9f2] bg-[#f7f8fc] px-3 py-2 text-sm text-slate-700">来源 {form.trace.sourceType || "未记录"} {form.trace.confirmStatus || ""}。{form.trace.evidence || ""}{form.trace.confirmGap ? ` 待确认：${form.trace.confirmGap}` : ""}</div> : null}
        <div className="grid gap-3 md:grid-cols-2">
          <Field label="标题"><TextInput value={form.title} onChange={(event) => setForm({ ...form, title: event.target.value })} required /></Field>
          <Field label="模块"><TextInput value={form.module} onChange={(event) => setForm({ ...form, module: event.target.value })} /></Field>
          <Field label="类型">
            <Select value={form.type} onChange={(event) => setForm({ ...form, type: event.target.value as CaseData["type"] })}>
              <option value="API">接口</option>
              <option value="UI">界面</option>
              <option value="MANUAL">手工</option>
            </Select>
          </Field>
          <Field label="优先级">
            <Select value={form.priority} onChange={(event) => setForm({ ...form, priority: event.target.value as CaseData["priority"] })}>
              <option value="P0">P0</option><option value="P1">P1</option><option value="P2">P2</option><option value="P3">P3</option>
            </Select>
          </Field>
          <Field label="状态">
            <Select value={form.status} onChange={(event) => setForm({ ...form, status: event.target.value as CaseData["status"] })}>
              <option value="DRAFT">草稿</option><option value="ACTIVE">有效</option><option value="DEPRECATED">废弃</option>
            </Select>
          </Field>
          <Field label="维护人">
            <Select value={form.maintainerId || ""} onChange={(event) => setForm({ ...form, maintainerId: event.target.value || null })}>
              <option value="">未指定</option>
              {members.map((member) => <option key={member.user.id} value={member.user.id}>{member.user.name} · {member.user.email}</option>)}
            </Select>
          </Field>
        </div>
        <Field label="前置条件"><TextArea value={form.precondition} onChange={(event) => setForm({ ...form, precondition: event.target.value })} /></Field>
        <Field label="步骤"><TextArea value={form.steps} onChange={(event) => setForm({ ...form, steps: event.target.value })} /></Field>
        <Field label="预期结果"><TextArea value={form.expectedResult} onChange={(event) => setForm({ ...form, expectedResult: event.target.value })} /></Field>
        {form.type === "API" ? (
          <div className="space-y-3 rounded-md border border-[#e6e9f2] p-3">
            <div>
              <h3 className="text-sm font-medium">接口定义</h3>
              <p className="mt-1 text-xs text-stone-500">只描述这条用例怎么调用接口。执行环境和结果在接口自动化任务里查看。</p>
            </div>
            <div className="grid gap-3 md:grid-cols-3">
              <Field label="方法">
                <Select value={spec.method} onChange={(event) => setSpec({ ...spec, method: event.target.value })}>
                  {["GET", "POST", "PUT", "PATCH", "DELETE", "HEAD"].map((method) => <option key={method}>{method}</option>)}
                </Select>
              </Field>
              <Field label="相对路径"><TextInput value={spec.path} onChange={(event) => setSpec({ ...spec, path: event.target.value })} placeholder="/health" required /></Field>
              <Field label="超时（毫秒）"><TextInput type="number" min={1000} max={120000} value={spec.timeoutMs} onChange={(event) => setSpec({ ...spec, timeoutMs: event.target.value })} /></Field>
            </div>
            <LoginChoice
              required={spec.needsLogin}
              account={spec.authRef}
              accountNames={accountNames}
              onRequired={(needsLogin) => setSpec({ ...spec, needsLogin })}
              onAccount={(authRef) => setSpec({ ...spec, authRef })}
            />
            <Field label="清理方式（沙箱写操作必填）"><TextArea value={spec.cleanup} onChange={(event) => setSpec({ ...spec, cleanup: event.target.value })} placeholder="用测试账号取消订单或回滚模拟数据" /></Field>
            <PairEditor label="请求头" rows={spec.headers} onChange={(headers) => setSpec({ ...spec, headers })} onEdit={(index, field, value) => updatePair("headers", index, field, value)} />
            <Field label="复用配置档">
              <Select value={spec.headerProfileId} onChange={(event) => setSpec({ ...spec, headerProfileId: event.target.value })}>
                <option value="">使用项目默认头</option>
                {profiles.map((item) => <option key={item.id} value={item.id}>{item.name}</option>)}
              </Select>
            </Field>
            <Field label="移除继承的非强制头，逗号分隔"><TextInput value={spec.omitText} onChange={(event) => setSpec({ ...spec, omitText: event.target.value })} placeholder="X-Api-Lang" /></Field>
            <p className="text-xs text-stone-500">合并顺序：项目默认头 → 所选配置档 → 环境覆盖 → 本用例请求头。同名以后者为准。Cookie、Authorization 和 Token 不会自动加到未填写认证引用的用例上。</p>
            <div className="grid gap-2 md:grid-cols-[1fr_auto]">
              <Select value={previewEnv} onChange={(event) => setPreviewEnv(event.target.value)}>
                <option value="">预览时不带环境头</option>
                {environments.map((item) => <option key={item.id} value={item.id}>{item.name}</option>)}
              </Select>
              <Button type="button" variant="secondary" onClick={() => {
                void api<{ headers: Record<string, string>; order: string }>(`/api/projects/${projectId}/headers/preview`, {
                  method: "POST",
                  body: JSON.stringify({
                    environmentId: previewEnv,
                    headerProfileId: spec.headerProfileId,
                    headers: record(spec.headers),
                    omitHeaders: spec.omitText.split(",").map((item) => item.trim()).filter(Boolean),
                    authRef: spec.needsLogin ? spec.authRef : "",
                  }),
                }).then((data) => setHeaderPreview(`${data.order}\n${JSON.stringify(data.headers, null, 2)}`)).catch((err) => setHeaderPreview(err instanceof Error ? err.message : "预览失败"));
              }}>预览最终请求头</Button>
            </div>
            {headerPreview ? <pre className="max-h-40 overflow-auto rounded bg-[#f8f9fd] p-3 text-xs">{headerPreview}</pre> : null}
            <PairEditor label="Query" rows={spec.query} onChange={(query) => setSpec({ ...spec, query })} onEdit={(index, field, value) => updatePair("query", index, field, value)} />
            <Field label="请求体 JSON，可留空"><TextArea className="min-h-24 font-mono text-xs" value={spec.body} onChange={(event) => setSpec({ ...spec, body: event.target.value })} /></Field>
            <div className="space-y-2">
              <div className="flex items-center justify-between text-sm text-stone-600">
                <span>断言</span>
                <Button type="button" variant="secondary" onClick={() => setSpec({ ...spec, assertions: [...spec.assertions, { type: "jsonPath", path: "$.ok", expect: "true" }] })}>添加断言</Button>
              </div>
              {spec.assertions.map((assertion, index) => (
                <div key={`${assertion.type}-${index}`} className="grid gap-2 md:grid-cols-[140px_1fr_1fr_auto]">
                  <Select value={assertion.type} onChange={(event) => {
                    const type = event.target.value as Assertion["type"];
                    const next = spec.assertions.slice();
                    next[index] = type === "status" ? { type, expect: "200" }
                      : type === "responseTime" ? { type, maxMs: "1000" }
                      : type === "header" ? { type, name: "content-type", expect: "" }
                      : type === "bodyContains" ? { type, expect: "" }
                      : { type: "jsonPath", path: "$.ok", expect: "true" };
                    setSpec({ ...spec, assertions: next });
                  }}>
                    <option value="status">状态码</option>
                    <option value="jsonPath">响应字段</option>
                    <option value="responseTime">响应时间</option>
                    <option value="header">响应头</option>
                    <option value="bodyContains">正文包含</option>
                  </Select>
                  {assertion.type === "jsonPath" ? <TextInput value={assertion.path} onChange={(event) => {
                    const next = spec.assertions.slice();
                    next[index] = { ...assertion, path: event.target.value };
                    setSpec({ ...spec, assertions: next });
                  }} placeholder="$.ok" /> : assertion.type === "header" ? <TextInput value={assertion.name} onChange={(event) => {
                    const next = spec.assertions.slice();
                    next[index] = { ...assertion, name: event.target.value };
                    setSpec({ ...spec, assertions: next });
                  }} placeholder="content-type" /> : <span className="self-center text-xs text-stone-500">{assertion.type === "responseTime" ? "上限毫秒" : assertion.type === "bodyContains" ? "期望文本" : "HTTP 状态码"}</span>}
                  <TextInput value={"expect" in assertion ? assertion.expect : assertion.maxMs} onChange={(event) => {
                    const next = spec.assertions.slice();
                    next[index] = assertion.type === "responseTime" ? { type: "responseTime", maxMs: event.target.value } : { ...assertion, expect: event.target.value };
                    setSpec({ ...spec, assertions: next });
                  }} />
                  <Button type="button" variant="ghost" onClick={() => setSpec({ ...spec, assertions: spec.assertions.filter((_, row) => row !== index) })}>移除</Button>
                </div>
              ))}
              <p className="text-xs text-stone-500">认证密钥只放在环境变量里，用例里写变量名或 {"{{变量名}}"}。请求地址只使用环境基础地址加相对路径。沙箱写操作还要填写清理方式，并只能在已备齐的沙箱执行。遇到验证码或 OTP 会暂停。</p>
            </div>
          </div>
        ) : form.type === "UI" ? (
          <div className="space-y-3 rounded-md border border-[#e6e9f2] p-3">
            <p className="text-xs text-stone-500">定位使用 data-testid、角色名或可见文字。不要写绝对 CSS 或 XPath。密码用 {"{{变量名}}"}，不要写明文。活动、投注、存款和提款只在已备齐的沙箱执行，并要写清前置条件、预期状态和清理方式。</p>
            <LoginChoice
              required={ui.needsLogin}
              account={ui.accountRef}
              accountNames={accountNames}
              onRequired={(needsLogin) => setUi({ ...ui, needsLogin })}
              onAccount={(accountRef) => setUi({ ...ui, accountRef })}
            />
            <div className="grid gap-3 md:grid-cols-2">
              <Field label="起始路径"><TextInput value={ui.path} onChange={(event) => setUi({ ...ui, path: event.target.value })} /></Field>
              <Field label="超时（毫秒）"><TextInput value={ui.timeoutMs} onChange={(event) => setUi({ ...ui, timeoutMs: event.target.value })} /></Field>
            </div>
            {ui.steps.map((step, index) => (
              <div key={`${step.action}-${index}`} className="grid gap-2 md:grid-cols-[140px_1fr_1fr_auto]">
                <Select value={step.action} onChange={(event) => {
                  const steps = ui.steps.slice();
                  steps[index] = { ...step, action: event.target.value as UiStep["action"] };
                  setUi({ ...ui, steps });
                }}>
                  <option value="goto">打开路径</option>
                  <option value="click">点击 testid</option>
                  <option value="fill">填写 testid</option>
                  <option value="expectText">核对文字</option>
                </Select>
                <TextInput value={step.target} placeholder={step.action === "goto" ? "/ui/home" : "data-testid"} onChange={(event) => {
                  const steps = ui.steps.slice();
                  steps[index] = { ...step, target: event.target.value };
                  setUi({ ...ui, steps });
                }} />
                <TextInput value={step.value} placeholder={step.action === "expectText" ? "期望文字" : "填写内容，可留空"} onChange={(event) => {
                  const steps = ui.steps.slice();
                  steps[index] = { ...step, value: event.target.value };
                  setUi({ ...ui, steps });
                }} />
                <Button type="button" variant="ghost" onClick={() => setUi({ ...ui, steps: ui.steps.filter((_, row) => row !== index) })}>移除</Button>
              </div>
            ))}
            <Button type="button" variant="secondary" onClick={() => setUi({ ...ui, steps: [...ui.steps, { action: "click", target: "", value: "" }] })}>添加步骤</Button>
          </div>
        ) : <p className="text-sm text-stone-500">手工用例会在自动执行时记为跳过，之后可以在报告里补录结论。</p>}
        <div><Button type="submit">保存</Button></div>
      </form>
      </div>
      {notice ? (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-4" onClick={closeNotice}>
          <div
            role="dialog"
            aria-modal="true"
            aria-labelledby="case-notice-title"
            className="w-full max-w-sm rounded-xl border border-[#e6e9f2] bg-white p-5 shadow-lg"
            onClick={(event) => event.stopPropagation()}
          >
            <h2 id="case-notice-title" className={`text-lg font-semibold ${notice.tone === "error" ? "text-red-700" : "text-emerald-800"}`}>
              {notice.title}
            </h2>
            <p className="mt-2 text-sm text-slate-700">{notice.message}</p>
            <div className="mt-4 flex justify-end">
              <Button type="button" onClick={closeNotice}>确定</Button>
            </div>
          </div>
        </div>
      ) : null}
      {caseId ? (
        <ExecuteDialog
          open={executeOpen}
          projectId={projectId}
          cases={[{ id: caseId, code: form.code || "用例", title: form.title || "接口用例" }]}
          onClose={() => setExecuteOpen(false)}
        />
      ) : null}
    </>
  );
}

function LoginChoice({
  required,
  account,
  accountNames,
  onRequired,
  onAccount,
}: {
  required: boolean;
  account: string;
  accountNames: string[];
  onRequired: (required: boolean) => void;
  onAccount: (account: string) => void;
}) {
  const [open, setOpen] = useState(false);
  const matches = accountNames.filter((name) => name.toLowerCase().includes(account.trim().toLowerCase())).slice(0, 8);
  return (
    <div className="space-y-2">
      <fieldset>
        <legend className="text-sm text-stone-600">是否需要登录</legend>
        <div className="mt-1 flex gap-4 text-sm">
          <label className="flex items-center gap-1"><input type="radio" name="needs-login" checked={!required} onChange={() => onRequired(false)} />不需要</label>
          <label className="flex items-center gap-1"><input type="radio" name="needs-login" checked={required} onChange={() => onRequired(true)} />需要</label>
        </div>
      </fieldset>
      {required ? (
        <Field label="测试账号">
          <div className="relative">
            <TextInput
              value={account}
              onChange={(event) => onAccount(event.target.value)}
              onFocus={() => setOpen(true)}
              onBlur={() => setOpen(false)}
              placeholder="环境变量名，例如 API_TOKEN"
            />
            {open && matches.length > 0 ? (
              <ul className="absolute left-0 right-0 top-full z-50 mt-1 max-h-48 overflow-auto rounded-md border border-[#d9d0c2] bg-white py-1 shadow-lg">
                {matches.map((name) => (
                  <li key={name}>
                    <button
                      type="button"
                      className="block w-full px-3 py-2 text-left text-sm hover:bg-[#eef1f8]"
                      onMouseDown={(event) => {
                        event.preventDefault();
                        onAccount(name);
                        setOpen(false);
                      }}
                    >
                      {name}
                    </button>
                  </li>
                ))}
              </ul>
            ) : null}
          </div>
          <p className="mt-1 text-xs text-stone-500">填写环境里已经配置的变量名。密码和 Token 只保存在环境变量中，这里不能填写明文。</p>
        </Field>
      ) : null}
    </div>
  );
}

function PairEditor({
  label,
  rows,
  onChange,
  onEdit,
}: {
  label: string;
  rows: Pair[];
  onChange: (rows: Pair[]) => void;
  onEdit: (index: number, field: "key" | "value", value: string) => void;
}) {
  return (
    <div className="space-y-2">
      <div className="flex items-center justify-between text-sm text-stone-600">
        <span>{label}</span>
        <Button type="button" variant="secondary" onClick={() => onChange([...rows, { key: "", value: "" }])}>添加</Button>
      </div>
      {rows.map((row, index) => (
        <div key={`${label}-${index}`} className="grid gap-2 md:grid-cols-[1fr_1fr_auto]">
          <TextInput value={row.key} placeholder="名称" onChange={(event) => onEdit(index, "key", event.target.value)} />
          <TextInput value={row.value} placeholder="值，可用 {{变量名}}" onChange={(event) => onEdit(index, "value", event.target.value)} />
          <Button type="button" variant="ghost" onClick={() => onChange(rows.filter((_, rowIndex) => rowIndex !== index))}>移除</Button>
        </div>
      ))}
    </div>
  );
}
