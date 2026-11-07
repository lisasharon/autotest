import { z } from "zod";

const emailSchema = z
  .string()
  .trim()
  .toLowerCase()
  .max(200)
  .refine((value) => /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value), "邮箱格式不正确");

export const passwordSchema = z
  .string()
  .min(10, "密码至少 10 位")
  .max(200, "密码过长")
  .refine((value) => /[A-Za-z]/.test(value) && /\d/.test(value), "密码需要同时包含字母和数字");

export const projectKeySchema = z
  .string()
  .trim()
  .min(2)
  .max(20)
  .transform((value) => value.toUpperCase())
  .refine((value) => /^[A-Z][A-Z0-9_]+$/.test(value), "项目标识需以字母开头，只能包含大写字母、数字和下划线");

const assertionSchema = z.discriminatedUnion("type", [
  z.object({
    type: z.literal("status"),
    expect: z.number().int().min(100).max(599),
  }),
  z.object({
    type: z.literal("jsonPath"),
    path: z.string().min(1).max(200),
    expect: z.union([z.string(), z.number(), z.boolean(), z.null()]),
  }),
  z.object({
    type: z.literal("bodyContains"),
    expect: z.string().min(1).max(500),
  }),
  z.object({
    type: z.literal("header"),
    name: z.string().min(1).max(100),
    expect: z.string().max(500),
  }),
  z.object({
    type: z.literal("responseTime"),
    maxMs: z.number().int().min(1).max(120000),
  }),
]);

export const apiSpecSchema = z
  .object({
    method: z.enum(["GET", "POST", "PUT", "PATCH", "DELETE", "HEAD"]),
    url: z.string().max(2000).optional(),
    path: z.string().max(2000).optional(),
    headers: z.record(z.string().max(100), z.string().max(2000)).optional(),
    headerProfileId: z.string().trim().max(80).optional(),
    omitHeaders: z.array(z.string().trim().max(100)).max(40).optional(),
    query: z.record(z.string().max(100), z.string().max(2000)).optional(),
    body: z.unknown().optional(),
    timeoutMs: z.number().int().positive().max(120000).optional(),
    authRef: z.string().regex(/^[A-Za-z0-9_]+$/, "认证引用只能是环境变量名").optional(),
    cleanup: z.string().max(1000).optional(),
    assertions: z.array(assertionSchema).max(20).optional(),
  })
  .refine((value) => Boolean(value.url?.trim() || value.path?.trim()), "接口用例需要填写 url 或 path");

const uiStepSchema = z.discriminatedUnion("action", [
  z.object({ action: z.literal("goto"), path: z.string().min(1).max(500) }),
  z.object({
    action: z.literal("click"),
    by: z.enum(["testid", "role", "text"]),
    name: z.string().min(1).max(200),
    role: z.string().max(40).optional(),
  }),
  z.object({ action: z.literal("fill"), testid: z.string().min(1).max(100), value: z.string().max(500) }),
  z.object({
    action: z.literal("expectText"),
    by: z.enum(["testid", "text"]),
    name: z.string().min(1).max(200),
    expect: z.string().min(1).max(500),
  }),
]);

export const uiSpecSchema = z.object({
  path: z.string().min(1).max(500),
  timeoutMs: z.number().int().positive().max(120000).optional(),
  retries: z.number().int().min(0).max(1).optional(),
  accountRef: z.string().regex(/^[A-Za-z0-9_]+$/, "账号引用只能是环境变量名").optional(),
  cleanup: z.string().max(1000).optional(),
  steps: z.array(uiStepSchema).min(1).max(30),
});

export type UiSpec = z.infer<typeof uiSpecSchema>;

export type ApiSpec = z.infer<typeof apiSpecSchema>;

const httpUrl = z
  .string()
  .trim()
  .url("地址格式不正确")
  .refine((value) => {
    const url = new URL(value);
    return (url.protocol === "http:" || url.protocol === "https:") && !url.username && !url.password;
  }, "环境地址只允许不含账号密码的 http 或 https");

export const projectInputSchema = z.object({
  key: projectKeySchema,
  name: z.string().trim().min(1, "请填写项目名称").max(80),
  description: z.string().trim().max(2000).optional().default(""),
  templateProjectId: z.string().trim().max(80).optional(),
});

export const projectPatchSchema = z.object({
  name: z.string().trim().min(1).max(80).optional(),
  description: z.string().trim().max(2000).optional(),
});

export const memberInputSchema = z.object({
  email: emailSchema,
  role: z.enum(["PROJECT_ADMIN", "MEMBER"]),
});

export const environmentInputSchema = z.object({
  name: z.string().trim().min(1, "请填写环境名称").max(80),
  baseUrl: httpUrl,
  description: z.string().trim().max(2000).optional().default(""),
  variables: z.record(z.string().max(80), z.string().max(2000)).optional().default({}),
  headers: z.record(z.string().max(100), z.string().max(500)).optional(),
});

export const caseInputSchema = z.object({
  title: z.string().trim().min(1, "请填写标题").max(200),
  module: z.string().trim().max(100).optional().default(""),
  type: z.enum(["API", "MANUAL", "UI"]).optional().default("API"),
  priority: z.enum(["P0", "P1", "P2", "P3"]).optional().default("P2"),
  precondition: z.string().max(5000).optional().default(""),
  steps: z.string().max(10000).optional().default(""),
  expectedResult: z.string().max(5000).optional().default(""),
  attention: z.string().max(2000).optional().default(""),
  originKey: z.string().trim().max(160).optional().nullable(),
  trace: z.record(z.string(), z.unknown()).optional().nullable(),
  maintainerId: z.string().min(1).nullable().optional(),
  status: z.enum(["DRAFT", "ACTIVE", "DEPRECATED"]).optional().default("DRAFT"),
  apiSpec: z.unknown().nullable().optional(),
  uiSpec: z.unknown().nullable().optional(),
});

export const casePatchSchema = z.object({
  title: z.string().trim().min(1, "请填写标题").max(200).optional(),
  module: z.string().trim().max(100).optional(),
  type: z.enum(["API", "MANUAL", "UI"]).optional(),
  priority: z.enum(["P0", "P1", "P2", "P3"]).optional(),
  precondition: z.string().max(5000).optional(),
  steps: z.string().max(10000).optional(),
  expectedResult: z.string().max(5000).optional(),
  attention: z.string().max(2000).optional(),
  maintainerId: z.string().min(1).nullable().optional(),
  status: z.enum(["DRAFT", "ACTIVE", "DEPRECATED"]).optional(),
  apiSpec: z.unknown().nullable().optional(),
  uiSpec: z.unknown().nullable().optional(),
});

export const requestInputSchema = z.object({
  title: z.string().trim().min(1, "请填写提测标题").max(200),
  version: z.string().trim().min(1, "请填写版本").max(80),
  changeNotes: z.string().max(10000).optional().default(""),
  kind: z.enum(["REGULAR", "GAME", "MERCHANT"]).optional().default("REGULAR"),
  caseIds: z.array(z.string().min(1)).min(1, "请至少关联一条用例").max(200),
});

export const requestPatchSchema = z.object({
  title: z.string().trim().min(1).max(200).optional(),
  version: z.string().trim().min(1).max(80).optional(),
  changeNotes: z.string().max(10000).optional(),
  caseIds: z.array(z.string().min(1)).min(1).max(200).optional(),
  status: z.enum(["DRAFT", "SUBMITTED", "CANCELLED", "RELEASED", "REJECTED"]).optional(),
});

export const runInputSchema = z.object({
  environmentId: z.string().min(1, "请选择测试环境"),
});

export const manualResultSchema = z.object({
  status: z.enum(["PASSED", "FAILED"]),
  note: z.string().trim().min(1, "请填写人工结论").max(2000),
});

export const userInputSchema = z.object({
  email: emailSchema,
  name: z.string().trim().min(1, "请填写姓名").max(80),
  password: passwordSchema,
  platformRole: z.enum(["PLATFORM_ADMIN", "USER"]).optional().default("USER"),
});

export const userPatchSchema = z.object({
  name: z.string().trim().min(1).max(80).optional(),
  password: passwordSchema.optional(),
  platformRole: z.enum(["PLATFORM_ADMIN", "USER"]).optional(),
  disabled: z.boolean().optional(),
});

export function formatZodError(error: z.ZodError) {
  return error.issues.map((issue) => issue.message).filter(Boolean).join("；") || "输入不合法";
}

export function parseApiSpec(value: unknown) {
  const parsed = apiSpecSchema.safeParse(value);
  if (!parsed.success) throw new Error(formatZodError(parsed.error));
  assertSecretHeaders(parsed.data);
  return parsed.data;
}

export function parseUiSpec(value: unknown) {
  const parsed = uiSpecSchema.safeParse(value);
  if (!parsed.success) throw new Error(formatZodError(parsed.error));
  return parsed.data;
}

const SECRET_HEADER = /authorization|cookie|token|secret|password|api-key/i;

export function assertSecretHeaders(spec: { headers?: Record<string, string>; authRef?: string }) {
  for (const [key, value] of Object.entries(spec.headers || {})) {
    if (SECRET_HEADER.test(key) && !/^\{\{\s*[A-Za-z0-9_]+\s*\}\}$/.test(value.trim())) {
      throw new Error("认证请求头只能引用环境变量，例如 {{token}}，不能保存明文密钥");
    }
  }
}
