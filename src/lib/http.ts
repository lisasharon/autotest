import { NextResponse } from "next/server";
import { ZodError } from "zod";
import { ApiError } from "@/lib/errors";
import { logError } from "@/lib/logger";
import { formatZodError } from "@/lib/validators";

type RouteContext<P extends Record<string, string>> = { params: Promise<P> };

export function handle<P extends Record<string, string>>(
  fn: (request: Request, context: RouteContext<P>) => Promise<unknown>,
) {
  return async (request: Request, context: RouteContext<P>) => {
    try {
      const result = await fn(request, context);
      if (result instanceof Response) return result;
      return NextResponse.json(result ?? { ok: true });
    } catch (error) {
      return toErrorResponse(error);
    }
  };
}

export async function readJson(request: Request) {
  const text = await request.text();
  if (text.length > 200_000) throw new ApiError(413, "请求体过大");
  if (!text) return {};
  try {
    return JSON.parse(text) as unknown;
  } catch {
    throw new ApiError(400, "请求体不是合法 JSON");
  }
}

export function pageParams(url: URL) {
  const page = Math.max(1, Number(url.searchParams.get("page") || "1") || 1);
  const rawSize = Number(url.searchParams.get("pageSize") || "20") || 20;
  const pageSize = Math.min(100, Math.max(1, rawSize));
  const q = (url.searchParams.get("q") || "").trim().slice(0, 100);
  const status = (url.searchParams.get("status") || "").trim();
  return { page, pageSize, skip: (page - 1) * pageSize, q, status };
}

export function clientIp(request: Request) {
  const forwarded = request.headers.get("x-forwarded-for");
  if (forwarded) return forwarded.split(",")[0]?.trim().slice(0, 64) || null;
  return request.headers.get("x-real-ip")?.slice(0, 64) || null;
}

export function toErrorResponse(error: unknown) {
  if (error instanceof ApiError) {
    if (error.status >= 500) logError(error.message, error);
    return NextResponse.json({ error: error.message }, { status: error.status });
  }
  if (error instanceof ZodError) {
    return NextResponse.json({ error: formatZodError(error) }, { status: 400 });
  }
  const code =
    typeof error === "object" && error && "code" in error ? String((error as { code: unknown }).code) : "";
  if (code === "P2002") return NextResponse.json({ error: "数据已存在，请检查唯一字段" }, { status: 409 });
  if (code === "P2025") return NextResponse.json({ error: "数据不存在" }, { status: 404 });
  if (code === "P2003") return NextResponse.json({ error: "数据仍被其他记录引用，不能删除" }, { status: 409 });
  logError("未处理的请求错误", error);
  return NextResponse.json({ error: "服务器内部错误" }, { status: 500 });
}
