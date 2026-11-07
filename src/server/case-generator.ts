import { Prisma } from "@/generated/prisma/client";
import { ApiError } from "@/lib/errors";
import type { ApiSpec } from "@/lib/validators";
import { prisma, type AppUser } from "@/lib/prisma";
import { createCase } from "@/server/cases";
import { requireProjectRole } from "@/server/access";

const methods = ["GET", "POST", "PUT", "PATCH", "DELETE", "HEAD"] as const;
type Method = (typeof methods)[number];

export type GeneratedCase = {
  ruleKey: string;
  ruleName: string;
  title: string;
  module: string;
  type: "API" | "MANUAL";
  priority: "P0" | "P1" | "P2" | "P3";
  precondition: string;
  steps: string;
  expectedResult: string;
  attention: string;
  role: "运营" | "代理" | "会员" | "系统" | "通用";
  focus: boolean;
  status: "DRAFT";
  apiSpec: ApiSpec | null;
  originKey: string;
  sourceType: "原型图" | "UI 图" | "活动说明" | "人工补充";
  sourceUrl: string;
  evidence: string;
  confirmStatus: "已确认" | "待确认";
  confirmGap: string;
};

export type ActivityAnalysis = {
  title: string;
  summary: string;
  basedOnSource: boolean;
  points: Array<{ level: "重点" | "注意" | "待确认"; role: GeneratedCase["role"]; text: string }>;
  menus: Array<{ menu: string; address: string; note: string }>;
  questions: string[];
  cases: GeneratedCase[];
};

const writable = new Set<Method>(["POST", "PUT", "PATCH", "DELETE"]);

export function generateCases(input: {
  name?: string;
  module?: string;
  method?: string;
  path?: string;
  successStatus?: number;
  fields?: string[];
  requiresAuth?: boolean;
  ruleKeys?: string[];
}) {
  const name = (input.name || "").trim();
  const moduleName = (input.module || "").trim();
  const method = (input.method || "GET").toUpperCase() as Method;
  const path = (input.path || "").trim();
  const successStatus = input.successStatus ?? 200;
  const fields = [...new Set((input.fields || []).map((item) => item.trim()).filter(Boolean))].slice(0, 20);
  const requiresAuth = input.requiresAuth !== false;
  const selected = new Set((input.ruleKeys || []).filter(Boolean));
  if (!name) throw new ApiError(400, "请填写接口名称");
  if (!methods.includes(method)) throw new ApiError(400, "请求方法不正确");
  if (!path.startsWith("/") || path.includes("://") || path.startsWith("//")) {
    throw new ApiError(400, "路径必须是以 / 开头的相对路径");
  }
  if (successStatus < 100 || successStatus > 599) throw new ApiError(400, "成功状态码不正确");
  const wants = (key: string) => selected.size === 0 || selected.has(key);
  const cases: GeneratedCase[] = [];
  const notes: string[] = [];

  if (wants("happy_path")) {
    cases.push(apiCase("happy_path", "正常路径", name, moduleName, "P0", method, path, successStatus, {
      headers: requiresAuth ? { Authorization: "{{token}}" } : undefined,
      body: bodyOf(method, Object.fromEntries(fields.map((field) => [field, sample(field)]))),
      precondition: requiresAuth ? "环境变量 token 已配置，且账号有权访问该接口。" : "接口不需要登录。",
      steps: `${method} ${path}`,
      expected: `返回 ${successStatus}。`,
    }));
  }
  if (wants("auth_fail")) {
    if (!requiresAuth) notes.push("鉴权失败未生成：已标明接口不需要登录。");
    else {
      cases.push(apiCase("auth_fail", "鉴权失败", name, moduleName, "P0", method, path, 401, {
        body: bodyOf(method, Object.fromEntries(fields.map((field) => [field, sample(field)]))),
        precondition: "不携带登录令牌。",
        steps: `${method} ${path}，不设置 Authorization。`,
        expected: "返回 401 或 403，不返回受保护数据。",
      }));
    }
  }
  for (const rule of paramRules(method, fields)) {
    if (!wants(rule.key)) continue;
    if (fields.length === 0) {
      notes.push(`${rule.name}未生成：请先填写字段名。`);
      continue;
    }
    cases.push(rule.build(name, moduleName, method, path, fields));
  }
  if (wants("idempotency")) {
    cases.push(manual("idempotency", "幂等", name, moduleName, "P1", "准备同一个 request_id。", `连续两次调用 ${method} ${path}，请求体保持一致。`, "副作用只发生一次，第二次不重复创建或重复变更。"));
  }
  if (wants("concurrent")) {
    cases.push(manual("concurrent", "并发", name, moduleName, "P1", "准备同一资源的两个会话。", `同时发起两次 ${method} ${path}。`, "最终状态一致，没有重复扣减或互相覆盖。"));
  }
  if (wants("rate_limit")) {
    cases.push(manual("rate_limit", "限流", name, moduleName, "P2", "知道接口的频率上限。", `在短时间内连续调用 ${method} ${path}。`, "超限时返回 429 或熔断响应，恢复后可以继续调用。"));
  }
  if (wants("ui_main_flow")) cases.push(manual("ui_main_flow", "主流程", name, moduleName, "P1", "测试账号可进入页面。", `按主路径完成「${name}」。`, "关键步骤可以走完，成功结果可见。"));
  if (wants("ui_empty_error")) cases.push(manual("ui_empty_error", "空态与错误态", name, moduleName, "P2", "可以构造无数据和失败响应。", "分别查看无数据、无权限和请求失败。", "每种状态都有说明，不能只显示空白。"));
  if (wants("ui_permission")) cases.push(manual("ui_permission", "权限", name, moduleName, "P1", "准备无权限账号。", "用无权限账号打开页面并直接访问地址。", "操作不可用，直接访问由服务端拒绝。"));
  if (wants("ui_reload")) cases.push(manual("ui_reload", "刷新", name, moduleName, "P2", "页面可以提交或筛选。", "完成一次操作后刷新浏览器。", "结果与服务端一致。"));
  if (wants("perf_baseline")) cases.push(manual("perf_baseline", "基线时延", name, moduleName, "P2", "已约定并发和时延基线。", `在约定并发下访问 ${path || name}。`, "响应时间不超过基线。本平台不发起压测。"));
  if (wants("perf_error_rate")) cases.push(manual("perf_error_rate", "错误率", name, moduleName, "P2", "已约定错误率阈值。", "查看压测期间的 5xx 和超时占比。", "错误率不超过约定阈值。"));
  if (wants("perf_recovery")) cases.push(manual("perf_recovery", "压力恢复", name, moduleName, "P2", "压测已经停止。", "停止施压后继续观察接口。", "响应时间恢复，没有持续积压。"));

  return { cases, notes };
}

export async function saveGeneratedCases(user: AppUser, projectId: string, cases: GeneratedCase[]) {
  await requireProjectRole(user, projectId, "MEMBER");
  if (cases.length === 0) throw new ApiError(400, "没有可保存的用例");
  if (cases.length > 30) throw new ApiError(400, "一次最多保存 30 条用例");
  const saved = [];
  for (const item of cases) {
    const origin = item.originKey?.trim();
    const existing = origin
      ? await prisma.testCase.findFirst({ where: { projectId, originKey: origin } })
      : null;
    if (existing) {
      const changed = existing.title !== item.title || existing.steps !== item.steps || existing.expectedResult !== item.expectedResult || existing.precondition !== item.precondition;
      if (changed) {
        await prisma.testCase.update({
          where: { id: existing.id },
          data: {
            title: item.title,
            module: item.module,
            priority: item.priority,
            precondition: item.precondition,
            steps: item.steps,
            expectedResult: item.expectedResult,
            attention: item.attention.slice(0, 2000),
            trace: traceOf(item) as Prisma.InputJsonValue,
            version: { increment: 1 },
          },
        });
      }
      saved.push({ id: existing.id, code: existing.code, title: item.title, reused: true });
      continue;
    }
    try {
      const created = await createCase(user, projectId, {
        title: item.title,
        module: item.module,
        type: item.type,
        priority: item.priority,
        precondition: item.precondition,
        steps: item.steps,
        expectedResult: item.expectedResult,
        attention: item.attention,
        originKey: origin || null,
        trace: traceOf(item),
        status: "DRAFT",
        apiSpec: item.apiSpec,
      });
      saved.push({ id: created.item.id, code: created.item.code, title: created.item.title, reused: false });
    } catch (error) {
      const code = typeof error === "object" && error && "code" in error ? String((error as { code: unknown }).code) : "";
      if (code === "P2002" && origin) {
        const again = await prisma.testCase.findFirst({ where: { projectId, originKey: origin } });
        if (again) {
          saved.push({ id: again.id, code: again.code, title: again.title, reused: true });
          continue;
        }
      }
      throw error;
    }
  }
  return { items: saved };
}

function paramRules(method: Method, fields: string[]) {
  const field = fields[0] || "id";
  return [
    {
      key: "param_required",
      name: "必填参数缺失",
      build: (name: string, moduleName: string, methodName: Method, path: string, names: string[]) => apiCase("param_required", "必填参数缺失", name, moduleName, "P1", methodName, path, 400, {
        query: methodName === "GET" ? without(names) : undefined,
        body: bodyOf(methodName, without(names)),
        precondition: `字段 ${names[0]} 为必填。`,
        steps: `${methodName} ${path}，不传 ${names[0]}。`,
        expected: "返回 400，不写入业务数据。",
      }),
    },
    {
      key: "param_type",
      name: "参数类型错误",
      build: (name: string, moduleName: string, methodName: Method, path: string) => apiCase("param_type", "参数类型错误", name, moduleName, "P1", methodName, path, 400, {
        query: methodName === "GET" ? { [field]: "not-a-number" } : undefined,
        body: bodyOf(methodName, { [field]: "not-a-number" }),
        precondition: `字段 ${field} 有类型约束。`,
        steps: `${methodName} ${path}，${field} 传入不匹配的类型。`,
        expected: "返回 400，并指出字段类型错误。",
      }),
    },
    {
      key: "param_boundary",
      name: "参数边界",
      build: (name: string, moduleName: string, methodName: Method, path: string) => apiCase("param_boundary", "参数边界", name, moduleName, "P2", methodName, path, 400, {
        query: methodName === "GET" ? { [field]: "x".repeat(300) } : undefined,
        body: bodyOf(methodName, { [field]: "x".repeat(300) }),
        precondition: `字段 ${field} 有长度或范围限制。`,
        steps: `${methodName} ${path}，${field} 传入超长值。`,
        expected: "返回 400，或按约定处理边界值。",
      }),
    },
    {
      key: "param_injection",
      name: "特殊字符",
      build: (name: string, moduleName: string, methodName: Method, path: string) => apiCase("param_injection", "特殊字符", name, moduleName, "P1", methodName, path, 400, {
        query: methodName === "GET" ? { [field]: `"'<>` } : undefined,
        body: bodyOf(methodName, { [field]: `"'<>` }),
        precondition: `字段 ${field} 会进入查询或存储。`,
        steps: `${methodName} ${path}，${field} 传入引号和括号。`,
        expected: "返回 400 或安全的业务错误，响应仍是正常格式。",
      }),
    },
  ];
  void writable;
}

function apiCase(
  ruleKey: string,
  ruleName: string,
  name: string,
  moduleName: string,
  priority: GeneratedCase["priority"],
  method: Method,
  path: string,
  expect: number,
  extra: {
    headers?: Record<string, string>;
    query?: Record<string, string>;
    body?: Record<string, string>;
    precondition: string;
    steps: string;
    expected: string;
  },
): GeneratedCase {
  const spec: ApiSpec = {
    method,
    path,
    timeoutMs: 10000,
    ...(extra.headers ? { headers: extra.headers } : {}),
    ...(extra.query ? { query: extra.query } : {}),
    ...(extra.body ? { body: extra.body } : {}),
    assertions: [{ type: "status", expect }],
  };
  return {
    ruleKey,
    ruleName,
    title: `${name} · ${ruleName}`,
    module: moduleName,
    type: "API",
    priority,
    precondition: extra.precondition,
    steps: extra.steps,
    expectedResult: extra.expected,
    attention: extra.expected,
    role: "通用",
    focus: priority === "P0",
    status: "DRAFT",
    apiSpec: spec,
    originKey: originKey(name, ruleKey),
    sourceType: "人工补充",
    sourceUrl: "",
    evidence: "接口名称、路径和字段由页面手工填写，不是从原型正文摘出的。",
    confirmStatus: "待确认",
    confirmGap: "需要对照接口文档确认字段和成功结果。",
  };
}

function manual(
  ruleKey: string,
  ruleName: string,
  name: string,
  moduleName: string,
  priority: GeneratedCase["priority"],
  precondition: string,
  steps: string,
  expected: string,
): GeneratedCase {
  return {
    ruleKey,
    ruleName,
    title: `${name} · ${ruleName}`,
    module: moduleName,
    type: "MANUAL",
    priority,
    precondition,
    steps,
    expectedResult: expected,
    attention: expected,
    role: "通用",
    focus: priority === "P0" || priority === "P1",
    status: "DRAFT",
    apiSpec: null,
    originKey: originKey(name, ruleKey),
    sourceType: "人工补充",
    sourceUrl: "",
    evidence: "这条规则来自手工选择的覆盖项。",
    confirmStatus: "待确认",
    confirmGap: "需要确认测试环境和通过标准。",
  };
}

function bodyOf(method: Method, value: Record<string, string> | undefined) {
  if (!value || method === "GET" || method === "HEAD") return undefined;
  return value;
}

function without(fields: string[]) {
  return Object.fromEntries(fields.slice(1).map((field) => [field, sample(field)]));
}

function sample(field: string) {
  if (/id$/i.test(field)) return "1";
  if (/page|num|size/i.test(field)) return "1";
  return "demo";
}

const checkpoints: Array<{ pattern: RegExp; level: "重点" | "注意"; role: GeneratedCase["role"]; title: string; text: string }> = [
  { pattern: /黑名单/, level: "重点", role: "会员", title: "黑名单不可领取", text: "黑名单会员不能领取。直接调用接口也要被服务端拒绝。" },
  { pattern: /每日|次数|上限/, level: "重点", role: "会员", title: "次数上限", text: "达到每日或活动次数上限后必须拒绝，不能多发奖励。" },
  { pattern: /并发|重复/, level: "重点", role: "系统", title: "重复与并发", text: "同一资格并发或重复提交只能成功一次，不能重复入账。" },
  { pattern: /过期|有效期/, level: "重点", role: "会员", title: "过期失效", text: "超过有效期后不能再领取，提示要说明已过期。" },
  { pattern: /银行卡|提现方式|绑定/, level: "重点", role: "会员", title: "领取条件", text: "未满足绑定条件时按开关拒绝；开关关闭时不应误拦。" },
  { pattern: /打码|倍数/, level: "注意", role: "系统", title: "打码倍数", text: "入账类型和打码倍数要与参数配置一致，刷新后仍一致。" },
  { pattern: /余额不足|红包余额/, level: "注意", role: "代理", title: "余额不足", text: "余额不足时不能创建或发出，已发出的记录不被改写。" },
  { pattern: /没有创建|无创建/, level: "注意", role: "运营", title: "无创建入口", text: "说明里没有创建入口的后台，页面上不应出现创建，直接访问地址也要拒绝。" },
  { pattern: /权限|无权限/, level: "重点", role: "运营", title: "权限隔离", text: "运营、代理、会员只能看到自己的入口。越权地址由服务端拒绝。" },
];

export function analyzeActivity(input: {
  name?: string;
  description?: string;
  sourceText?: string;
  extracts?: Array<{ label: "原型图" | "UI 图"; url: string; ok: boolean; text?: string; note: string }>;
}) {
  const extracts = input.extracts || [];
  const failed = extracts.filter((item) => !item.ok);
  const usable = extracts.filter((item) => item.ok && (item.text || "").trim().length >= 40);
  const description = (input.description || "").trim();
  const source = [description, ...usable.map((item) => item.text || "")].filter(Boolean).join("\n");
  if (!source) {
    const title = (input.name || "").trim() || "未命名活动";
    return [{
      title,
      summary: "没有可分析的正文。这次没有根据原型或 UI 图得出结论。",
      basedOnSource: false,
      points: [],
      menus: [],
      questions: [
        ...failed.map((item) => item.note.includes("可以在浏览器打开") ? `${item.label}：${item.note}` : `${item.label}读取失败：${item.note}`),
        ...(extracts.length > 0 ? [] : ["可以粘贴活动说明，或提供原型图、UI 图链接。活动说明不是必填。"]),
      ],
      cases: [],
    }];
  }
  const activities = splitActivities(source, (input.name || "").trim() || "未命名活动");
  const primary = usable[0];
  return activities.map((activity) => buildActivity(activity.title, activity.body, {
    sourceType: description ? "活动说明" : (primary?.label || "活动说明"),
    sourceUrl: description ? "" : (primary?.url || ""),
    questions: failed.map((item) => item.note.includes("可以在浏览器打开")
      ? `${item.label}：${item.note}`
      : `${item.label}读取失败：${item.note}。下面的用例只依据已贴上的说明，不包含该链接里的内容。`),
  }));
}

function splitActivities(source: string, fallbackName: string) {
  if (!source) return [{ title: fallbackName, body: "" }];
  const blocks: Array<{ title: string; body: string[] }> = [];
  let current: { title: string; body: string[] } | null = null;
  for (const line of source.split(/\r?\n/)) {
    const trimmed = line.trim();
    if (!trimmed && !current) continue;
    const heading = /^(?:#{1,3}\s+)?(\d{1,2})[.、\s]+(\S.{0,40})$/.exec(trimmed);
    if (heading && !trimmed.includes("|")) {
      if (current) blocks.push(current);
      current = { title: heading[2].trim(), body: [] };
    } else if (!current) current = { title: fallbackName, body: [line] };
    else current.body.push(line);
  }
  if (current) blocks.push(current);
  const activities = blocks.map((item) => ({ title: item.title, body: item.body.join("\n") }));
  return activities.length > 0 ? activities : [{ title: fallbackName, body: source }];
}

function buildActivity(title: string, body: string, meta: { sourceType: GeneratedCase["sourceType"]; sourceUrl: string; questions: string[] }): ActivityAnalysis {
  const quote = firstParagraph(body);
  const summary = quote || "说明里没有可摘录的活动简介。";
  const menus = parseMenus(body);
  const points: ActivityAnalysis["points"] = [];
  const cases: GeneratedCase[] = [];
  const questions = [...meta.questions];
  if (quote) cases.push(scenarioCase(title, "会员", "主流程", quote, true, meta, "已确认", ""));
  for (const item of checkpoints) {
    const evidence = evidenceLine(body, item.pattern);
    if (!evidence) continue;
    points.push({ level: item.level, role: item.role, text: `${item.title}：${evidence}` });
    cases.push(scenarioCase(title, item.role, item.title, evidence, item.level === "重点", meta, "已确认", ""));
  }
  if (menus.length === 0) questions.push("说明里没有菜单路径和地址。需要补充入口后再测深链，本次不编造地址。");
  for (const menu of menus) {
    const evidence = [menu.menu, menu.address, menu.note].filter(Boolean).join(" / ");
    const gap = menu.address ? "" : "说明给出了菜单名，但没有地址。";
    points.push({ level: "待确认", role: roleFromMenu(menu.note + menu.menu), text: evidence });
    cases.push(scenarioCase(title, roleFromMenu(menu.note + menu.menu), menu.menu, evidence, true, meta, gap ? "待确认" : "已确认", gap));
  }
  if (/空|无数据/.test(body)) cases.push(scenarioCase(title, "会员", "空状态", evidenceLine(body, /空|无数据/) || quote, false, meta, "已确认", ""));
  else questions.push("说明没有描述无数据时的页面。需要确认空状态文案后再补用例。");
  if (/失败|错误|拒绝/.test(body)) cases.push(scenarioCase(title, "会员", "失败提示", evidenceLine(body, /失败|错误|拒绝/) || quote, false, meta, "已确认", ""));
  else questions.push("说明没有描述失败时的提示。需要确认失败文案后再补用例。");
  if (/权限|无权限/.test(body)) cases.push(scenarioCase(title, "运营", "权限差异", evidenceLine(body, /权限|无权限/) || quote, true, meta, "已确认", ""));
  else questions.push("说明没有描述不同角色的可见范围。需要确认权限差异后再补用例。");
  if (/刷新/.test(body)) cases.push(scenarioCase(title, "会员", "刷新后的数据", evidenceLine(body, /刷新/) || quote, false, meta, "已确认", ""));
  else questions.push("说明没有描述刷新后的数据。需要确认是否与服务端一致后再补用例。");
  return { title, summary, basedOnSource: true, points, menus, questions, cases: uniqueCases(cases) };
}

function scenarioCase(
  activity: string,
  role: GeneratedCase["role"],
  title: string,
  evidence: string,
  focus: boolean,
  meta: { sourceType: GeneratedCase["sourceType"]; sourceUrl: string },
  confirmStatus: GeneratedCase["confirmStatus"],
  confirmGap: string,
): GeneratedCase {
  const risky = /登录|注册|支付|存款|充值|提款|提现|下注|投注/.test(`${activity}\n${title}\n${evidence}`);
  const risk = risky ? "资金类操作只允许在管理员启用的沙箱、专用测试账号和模拟数据下自动执行。没有接口契约时保持手工。遇到验证码、OTP 或风控会暂停，不会绕过。" : "";
  const written = scenarioText(title, role, evidence, Boolean(meta.sourceUrl));
  return {
    ruleKey: "activity",
    ruleName: title,
    title: `${activity} · ${title}`,
    module: activity,
    type: "MANUAL",
    priority: focus ? "P0" : "P2",
    precondition: [`使用${role}角色的测试账号。`, risk].filter(Boolean).join(""),
    steps: written.steps,
    expectedResult: written.expected,
    attention: [risk, confirmGap].filter(Boolean).join(" ") || written.expected,
    role,
    focus,
    status: "DRAFT",
    apiSpec: null,
    originKey: originKey(activity, title),
    sourceType: meta.sourceType,
    sourceUrl: meta.sourceUrl,
    evidence: evidence.slice(0, 500),
    confirmStatus: confirmGap ? "待确认" : confirmStatus,
    confirmGap,
  };
}

function scenarioText(title: string, role: GeneratedCase["role"], evidence: string, hasUrl: boolean) {
  const entry = hasUrl ? "打开来源链接中对应的页面。" : "从来源说明写出的入口进入。说明没写入口时，先把入口补上，不要猜地址。";
  if (title === "主流程") {
    return {
      steps: `1. ${entry}\n2. 按这段说明操作：${evidence}\n3. 完成后刷新页面，再核对同一次操作的结果。`,
      expected: "每一步的可见结果与说明原文一致。说明没写的金额、次数和跳转，页面上也不要自行当成通过。",
    };
  }
  if (/黑名单/.test(title + evidence)) {
    return {
      steps: `1. ${entry}\n2. 用非黑名单的${role}按说明完成一次操作，记下结果。\n3. 换说明里的黑名单账号重复同一步。`,
      expected: "非黑名单账号得到说明中的结果。黑名单账号被拒绝，并出现明确失败提示，记录或余额不增加。",
    };
  }
  if (/次数|每日|上限/.test(title)) {
    return {
      steps: `1. ${entry}\n2. 按说明重复操作，直到达到原文里的次数或上限。\n3. 再操作一次。`,
      expected: "未达上限时按说明成功。达到上限后再操作被拒绝，并提示已达上限，不产生多出的记录。",
    };
  }
  if (/并发|重复/.test(title)) {
    return {
      steps: "1. 准备同一资格的两次提交。\n2. 先后各提交一次，再同时提交一次。\n3. 刷新记录列表。",
      expected: "只保留一次成功结果。第二次和并发的另一次被拒绝或合并，刷新后仍只有一条。",
    };
  }
  return {
    steps: `1. ${entry}\n2. 按依据操作：${evidence}\n3. 用无该入口权限的账号再打开同一位置。`,
    expected: "有权限时看到依据里写明的内容。无权限时被拒绝。依据没写的成功结果记为待确认，不能算通过。",
  };
}

function uniqueCases(cases: GeneratedCase[]) {
  const seen = new Set<string>();
  return cases.filter((item) => {
    if (seen.has(item.originKey)) return false;
    seen.add(item.originKey);
    return true;
  });
}

function evidenceLine(body: string, pattern: RegExp) {
  const line = body.split(/\r?\n/).map((item) => item.trim()).find((item) => item && pattern.test(item) && !item.includes("---"));
  return (line || "").replace(/\|/g, " ").replace(/\s+/g, " ").slice(0, 300);
}

function originKey(activity: string, rule: string) {
  return `gen:${activity}:${rule}`.replace(/\s+/g, "").slice(0, 160);
}

function traceOf(item: GeneratedCase) {
  return {
    originKey: item.originKey,
    sourceType: item.sourceType,
    sourceUrl: item.sourceUrl,
    evidence: item.evidence,
    confirmStatus: item.confirmStatus,
    confirmGap: item.confirmGap,
    role: item.role,
  };
}

function firstParagraph(body: string) {
  const text = body.replace(/\|/g, " ").split(/\n{2,}/).map((item) => item.trim()).find((item) => item && !item.startsWith("|") && !item.includes("---"));
  return (text || "").replace(/\s+/g, " ").slice(0, 500);
}

function parseMenus(body: string) {
  const menus: ActivityAnalysis["menus"] = [];
  for (const line of body.split(/\r?\n/)) {
    const cells = line.split("|").map((item) => item.trim()).filter((item) => item && item !== "---" && !/^-+$/.test(item));
    if (cells.length < 2) continue;
    if (/菜单路径|地址|说明/.test(cells[0])) continue;
    const address = cells.find((item) => item.startsWith("/")) || "";
    const menu = cells[0];
    const note = cells.filter((item) => item !== menu && item !== address).join(" ");
    if (menu.length > 60) continue;
    menus.push({ menu, address, note: note.slice(0, 300) });
  }
  return menus.slice(0, 20);
}

function roleFromMenu(text: string): GeneratedCase["role"] {
  if (/代理/.test(text)) return "代理";
  if (/会员|前台/.test(text)) return "会员";
  if (/系统|自动/.test(text)) return "系统";
  if (/运营|总后台|后台/.test(text)) return "运营";
  return "通用";
}
