import { ApiError } from "@/lib/errors";
import { isForbiddenHost } from "@/runner/ssrf";
import { containsSecretMaterial } from "@/lib/agent/redact";

export type AgentProviderName = "RULES" | "OPENAI" | "ANTHROPIC" | "OLLAMA" | "CURSOR";

export type ModelDraft = {
  id: string;
  label: string;
  provider: AgentProviderName;
  model: string;
  baseUrl: string;
  apiKeyEnv: string;
};

export type PublicModel = ModelDraft & {
  configured: boolean;
  locationNote: string;
  toolCallNote: string;
  source: "builtin" | "file";
};

const idPattern = /^[a-z0-9][a-z0-9-]{1,39}$/;
const envPattern = /^[A-Z][A-Z0-9_]{1,63}$/;

export function builtinModels(): ModelDraft[] {
  return [
    {
      id: "platform-rules",
      label: "平台规则（不调用大模型）",
      provider: "RULES",
      model: "rules",
      baseUrl: "",
      apiKeyEnv: "",
    },
    {
      id: "openai-default",
      label: "OpenAI 兼容",
      provider: "OPENAI",
      model: "gpt-4o-mini",
      baseUrl: "https://api.openai.com/v1",
      apiKeyEnv: "OPENAI_API_KEY",
    },
    {
      id: "anthropic-default",
      label: "Anthropic",
      provider: "ANTHROPIC",
      model: "claude-3-5-haiku-latest",
      baseUrl: "https://api.anthropic.com",
      apiKeyEnv: "ANTHROPIC_API_KEY",
    },
    {
      id: "ollama-local",
      label: "本机 Ollama",
      provider: "OLLAMA",
      model: "qwen2.5",
      baseUrl: process.env.OLLAMA_BASE_URL || "http://127.0.0.1:11434",
      apiKeyEnv: "",
    },
    {
      id: "cursor-default",
      label: "Cursor",
      provider: "CURSOR",
      model: "composer-2.5",
      baseUrl: "",
      apiKeyEnv: "CURSOR_API_KEY",
    },
  ];
}

export function assertModelEndpoint(provider: AgentProviderName, raw: string) {
  if (provider === "RULES") {
    if (raw) throw new ApiError(400, "平台规则不使用模型地址");
    return "";
  }
  if (provider === "CURSOR") {
    if (raw) throw new ApiError(400, "Cursor 使用官方 SDK，不填写 API 地址");
    return "";
  }
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    throw new ApiError(400, "模型地址不合法");
  }
  if (url.username || url.password) throw new ApiError(400, "模型地址不能包含账号或密钥");
  if (isForbiddenHost(url.hostname)) throw new ApiError(400, "不能使用该模型地址");
  const loopback = url.hostname === "localhost" || url.hostname === "127.0.0.1" || url.hostname === "::1";
  if (provider === "OLLAMA") {
    if (url.protocol !== "http:" && url.protocol !== "https:") throw new ApiError(400, "Ollama 地址只允许 http 或 https");
    if (!loopback) throw new ApiError(400, "Ollama 只允许本机地址。远程模型请改用 OpenAI 兼容或 Anthropic，并使用 https。");
  } else if (url.protocol !== "https:") {
    throw new ApiError(400, "云端模型地址必须是 https");
  }
  return url.toString().replace(/\/$/, "");
}

export function parseModelFile(text: string): ModelDraft[] {
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch {
    throw new ApiError(400, "模型配置不是合法 JSON");
  }
  const rows = parsed && typeof parsed === "object" && Array.isArray((parsed as { models?: unknown }).models)
    ? (parsed as { models: unknown[] }).models
    : null;
  if (!rows) throw new ApiError(400, "模型配置需要 models 数组");
  if (rows.length > 20) throw new ApiError(400, "自定义模型最多 20 个");
  const builtinIds = new Set(builtinModels().map((item) => item.id));
  const seen = new Set<string>();
  return rows.map((row) => {
    if (containsSecretMaterial(JSON.stringify(row))) throw new ApiError(400, "模型配置不能写入密钥，请只填写环境变量名");
    if (!row || typeof row !== "object") throw new ApiError(400, "模型配置有空项");
    const item = row as Record<string, unknown>;
    const id = String(item.id || "").trim();
    const label = String(item.label || "").trim().slice(0, 40);
    const provider = String(item.provider || "") as AgentProviderName;
    const model = String(item.model || "").trim().slice(0, 80);
    const apiKeyEnv = String(item.apiKeyEnv || "").trim();
    if (!idPattern.test(id) || builtinIds.has(id) || seen.has(id)) throw new ApiError(400, "模型标识不可用或与内置模型重复");
    seen.add(id);
    if (!label || !model) throw new ApiError(400, "请填写模型显示名和模型名称");
    if (provider !== "OPENAI" && provider !== "ANTHROPIC" && provider !== "OLLAMA" && provider !== "CURSOR") {
      throw new ApiError(400, "自定义模型只支持 OPENAI、ANTHROPIC、OLLAMA 或 CURSOR");
    }
    if (provider === "OLLAMA") {
      if (apiKeyEnv) throw new ApiError(400, "本机 Ollama 不填写密钥变量");
    } else if (!envPattern.test(apiKeyEnv)) {
      throw new ApiError(400, "密钥来源必须是环境变量名，例如 OPENAI_API_KEY");
    }
    const baseUrl = assertModelEndpoint(provider, String(item.baseUrl || "").trim());
    return { id, label, provider, model, baseUrl, apiKeyEnv };
  });
}

export function toPublicModel(item: ModelDraft, source: "builtin" | "file"): PublicModel {
  return {
    ...item,
    baseUrl: item.baseUrl,
    configured: isConfigured(item),
    locationNote: locationNote(item.provider),
    toolCallNote: toolCallNote(item.provider),
    source,
  };
}

export function isConfigured(item: ModelDraft) {
  if (item.provider === "RULES" || item.provider === "OLLAMA") return true;
  return Boolean(item.apiKeyEnv && process.env[item.apiKeyEnv]);
}

export function locationNote(provider: AgentProviderName) {
  if (provider === "RULES") return "不调用大模型。生成在本机平台进程内完成。";
  if (provider === "OLLAMA") return "Agent 在本机平台进程运行，模型在本机 Ollama 运行。";
  if (provider === "CURSOR") return "Agent 在本机平台进程运行。模型调用走 Cursor SDK，模型在 Cursor 服务上运行。";
  return "Agent 在本机平台进程运行，模型在所选的远程服务运行。";
}

export function toolCallNote(provider: AgentProviderName) {
  if (provider === "RULES") return "不使用模型工具调用。";
  if (provider === "ANTHROPIC") return "该接口没有统一的 JSON 模式。本版要求模型返回 JSON 文本，不把平台工具交给模型自行调用。";
  if (provider === "OLLAMA") return "使用 Ollama 的 JSON 输出。若服务不支持，会明确记为失败，不改走别的模型。";
  if (provider === "CURSOR") return "通过 Cursor SDK 取回文本。不向 Cursor 提供文件读写和命令工具，平台里的工具仍要在页面确认。";
  return "通过对话接口要求 JSON。本版不把平台工具交给模型自行调用；有副作用的动作仍由页面确认。";
}

export function modelSecret(item: ModelDraft) {
  if (!item.apiKeyEnv) return "";
  return process.env[item.apiKeyEnv] || "";
}
