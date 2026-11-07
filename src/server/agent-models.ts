import { mkdir, readFile, rename, writeFile } from "node:fs/promises";
import path from "node:path";
import { ApiError } from "@/lib/errors";
import { builtinModels, parseModelFile, toPublicModel, type ModelDraft, type PublicModel } from "@/lib/agent/catalog";

export function modelFilePath() {
  return process.env.AGENT_MODELS_FILE || path.join(process.cwd(), "data", "agent-models.json");
}

export async function loadAgentModels(): Promise<{ models: PublicModel[]; warning: string }> {
  const builtin = builtinModels().map((item) => toPublicModel(item, "builtin"));
  try {
    const custom = await readCustomModels();
    return { models: [...builtin, ...custom.map((item) => toPublicModel(item, "file"))], warning: "" };
  } catch (error) {
    const warning = error instanceof Error ? error.message : "自定义模型配置无法读取";
    return { models: builtin, warning };
  }
}

export async function findAgentModel(id: string) {
  const { models } = await loadAgentModels();
  return models.find((item) => item.id === id) || null;
}

export async function saveCustomModels(input: unknown) {
  const text = JSON.stringify(input);
  const models = parseModelFile(text);
  const file = modelFilePath();
  await mkdir(path.dirname(file), { recursive: true });
  const tmp = `${file}.${process.pid}.tmp`;
  await writeFile(tmp, JSON.stringify({ models }, null, 2));
  await rename(tmp, file);
  return loadAgentModels();
}

async function readCustomModels(): Promise<ModelDraft[]> {
  let text = "";
  try {
    text = await readFile(modelFilePath(), "utf8");
  } catch (error) {
    const code = error && typeof error === "object" && "code" in error ? String(error.code) : "";
    if (code === "ENOENT") return [];
    throw new ApiError(500, "模型配置文件无法读取");
  }
  if (!text.trim()) return [];
  return parseModelFile(text);
}
