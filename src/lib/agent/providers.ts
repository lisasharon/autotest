import { ApiError } from "@/lib/errors";
import type { AgentProviderName } from "@/lib/agent/catalog";
import { redactSecrets } from "@/lib/agent/redact";

export type ChatRequest = {
  provider: Exclude<AgentProviderName, "RULES">;
  model: string;
  baseUrl: string;
  apiKey: string;
  system: string;
  user: string;
};

export type ChatResult = { text: string; note: string };

export async function completeJson(input: ChatRequest, fetchImpl: typeof fetch = fetch): Promise<ChatResult> {
  if (input.provider === "ANTHROPIC") return anthropic(input, fetchImpl);
  if (input.provider === "OLLAMA") return ollama(input, fetchImpl);
  if (input.provider === "CURSOR") return cursorChat(input);
  return openai(input, fetchImpl);
}

async function cursorChat(input: ChatRequest): Promise<ChatResult> {
  let sdk: typeof import("@cursor/sdk");
  try {
    sdk = await import("@cursor/sdk");
  } catch {
    throw new ApiError(500, "尚未安装 Cursor SDK。在项目目录执行 npm install 后再试。");
  }
  const cwd = `${process.cwd()}/data/agent-cursor`;
  const { mkdir } = await import("node:fs/promises");
  await mkdir(cwd, { recursive: true });
  try {
    const result = await sdk.Agent.prompt(`${input.system}\n\n${input.user}`, {
      apiKey: input.apiKey,
      model: { id: input.model },
      tools: [],
      local: { cwd, settingSources: [] },
    });
    if (result.status !== "finished") {
      const detail = result.error && "message" in result.error ? String(result.error.message || "") : "";
      throw new ApiError(502, `Cursor 没有完成：${redactSecrets(detail || result.status).slice(0, 300)}`);
    }
    const text = result.result || "";
    if (!text.trim()) throw new ApiError(502, "Cursor 没有返回文本");
    return { text, note: "通过 Cursor SDK 返回文本。未提供文件读写和命令工具。平台工具没有交给模型。" };
  } catch (error) {
    if (error instanceof ApiError) throw error;
    const message = error instanceof Error ? error.message : "Cursor 调用失败";
    throw new ApiError(502, `Cursor 调用失败：${redactSecrets(message).slice(0, 300)}`);
  }
}

async function openai(input: ChatRequest, fetchImpl: typeof fetch): Promise<ChatResult> {
  const url = joinUrl(input.baseUrl, "/chat/completions");
  const body = {
    model: input.model,
    temperature: 0.2,
    messages: [
      { role: "system", content: input.system },
      { role: "user", content: input.user },
    ],
  };
  let response = await request(url, {
    method: "POST",
    headers: { Authorization: `Bearer ${input.apiKey}`, "Content-Type": "application/json" },
    body: JSON.stringify({ ...body, response_format: { type: "json_object" } }),
  }, fetchImpl);
  let note = "通过 OpenAI 兼容对话接口返回 JSON。平台工具没有交给模型自行调用。";
  if (response.status === 400) {
    response = await request(url, {
      method: "POST",
      headers: { Authorization: `Bearer ${input.apiKey}`, "Content-Type": "application/json" },
      body: JSON.stringify(body),
    }, fetchImpl);
    note = "该服务不接受 response_format，已改为普通文本。平台工具没有交给模型自行调用。";
  }
  const payload = await readBody(response);
  const text = contentOf(payload);
  if (!text) throw new ApiError(502, "模型没有返回文本");
  return { text, note };
}

async function anthropic(input: ChatRequest, fetchImpl: typeof fetch): Promise<ChatResult> {
  const url = joinUrl(input.baseUrl, "/v1/messages");
  const response = await request(url, {
    method: "POST",
    headers: {
      "x-api-key": input.apiKey,
      "anthropic-version": "2023-06-01",
      "Content-Type": "application/json",
    },
    body: JSON.stringify({
      model: input.model,
      max_tokens: 4096,
      system: input.system,
      messages: [{ role: "user", content: input.user }],
    }),
  }, fetchImpl);
  const payload = await readBody(response);
  const content = payload && typeof payload === "object" ? (payload as { content?: unknown }).content : null;
  const text = Array.isArray(content)
    ? content.map((item) => (item && typeof item === "object" && "text" in item ? String((item as { text: unknown }).text || "") : "")).join("\n")
    : "";
  if (!text.trim()) throw new ApiError(502, "模型没有返回文本");
  return { text, note: "Anthropic 没有统一的 JSON 模式，本次要求模型直接返回 JSON 文本。平台工具没有交给模型自行调用。" };
}

async function ollama(input: ChatRequest, fetchImpl: typeof fetch): Promise<ChatResult> {
  const url = joinUrl(input.baseUrl, "/api/chat");
  let response = await request(url, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      model: input.model,
      stream: false,
      format: "json",
      messages: [
        { role: "system", content: input.system },
        { role: "user", content: input.user },
      ],
    }),
  }, fetchImpl);
  let note = "使用 Ollama 的 JSON 输出。平台工具没有交给模型自行调用。";
  if (response.status === 400) {
    response = await request(url, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        model: input.model,
        stream: false,
        messages: [
          { role: "system", content: input.system },
          { role: "user", content: input.user },
        ],
      }),
    }, fetchImpl);
    note = "本机 Ollama 不接受 format=json，已改为普通文本。若结果不是 JSON，会记为失败。";
  }
  const payload = await readBody(response);
  const message = payload && typeof payload === "object" ? (payload as { message?: { content?: unknown } }).message : null;
  const text = message ? String(message.content || "") : "";
  if (!text.trim()) throw new ApiError(502, "本机模型没有返回文本。请确认 Ollama 已启动，且模型名称已拉取。");
  return { text, note };
}

function joinUrl(base: string, suffix: string) {
  const root = base.replace(/\/$/, "");
  if (suffix === "/v1/messages" && root.endsWith("/v1")) return `${root}/messages`;
  if (suffix === "/chat/completions" && (root.endsWith("/v1") || root.endsWith("/v1beta"))) return `${root}/chat/completions`;
  return `${root}${suffix}`;
}

async function request(url: string, init: RequestInit, fetchImpl: typeof fetch) {
  try {
    const response = await fetchImpl(url, { ...init, redirect: "manual", signal: AbortSignal.timeout(45000) });
    if (response.status >= 300 && response.status < 400) {
      throw new ApiError(502, "模型服务返回了跳转，已中止，避免把密钥带到其他地址");
    }
    return response;
  } catch (error) {
    if (error instanceof ApiError) throw error;
    const message = error instanceof Error ? error.message : "模型服务不可达";
    throw new ApiError(502, `模型调用失败：${redactSecrets(message)}`);
  }
}

async function readBody(response: Response) {
  const raw = await response.text();
  if (!response.ok) {
    throw new ApiError(502, `模型服务返回 ${response.status}：${redactSecrets(raw).slice(0, 300) || "无正文"}`);
  }
  try {
    return JSON.parse(raw) as unknown;
  } catch {
    throw new ApiError(502, "模型服务返回的不是 JSON");
  }
}

function contentOf(payload: unknown) {
  if (!payload || typeof payload !== "object") return "";
  const choice = (payload as { choices?: Array<{ message?: { content?: unknown } }> }).choices?.[0]?.message?.content;
  if (typeof choice === "string") return choice;
  if (Array.isArray(choice)) {
    return choice.map((item) => (item && typeof item === "object" && "text" in item ? String((item as { text: unknown }).text || "") : "")).join("\n");
  }
  return "";
}
