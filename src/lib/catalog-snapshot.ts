import { mkdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { catalogIntegrity, catalogSnapshotFile, catalogSnapshotMetaFile, catalogVersionFile, loadGameCatalog, type CatalogIntegrity } from "@/lib/game-list-sync";

export type SnapshotMeta = {
  snapshotId: string;
  version: number;
  projectId: string;
  environmentId: string;
  grantId: string;
  startPath: string;
  source: string;
  startedAt: string;
  finishedAt: string;
  status: "ready" | "failed" | "scanning";
  gameCount: number;
  integrityComplete: boolean | null;
};

export async function allocateSnapshotVersion(environmentId: string) {
  const file = catalogVersionFile(environmentId);
  await mkdir(path.dirname(file), { recursive: true });
  let current = 0;
  try {
    const parsed = JSON.parse(await readFile(file, "utf8")) as { version?: number };
    current = Number(parsed.version || 0);
  } catch {
    current = 0;
  }
  const version = Number.isFinite(current) && current > 0 ? Math.floor(current) + 1 : 1;
  await writeFile(file, JSON.stringify({ version }));
  return version;
}

export async function writeSnapshotMeta(meta: SnapshotMeta) {
  const file = catalogSnapshotMetaFile(meta.environmentId, meta.snapshotId);
  await mkdir(path.dirname(file), { recursive: true });
  await writeFile(file, JSON.stringify(meta));
}

export async function readSnapshotMeta(environmentId: string, snapshotId: string): Promise<SnapshotMeta | null> {
  try {
    const parsed = JSON.parse(await readFile(catalogSnapshotMetaFile(environmentId, snapshotId), "utf8")) as Partial<SnapshotMeta>;
    if (!parsed || parsed.snapshotId !== snapshotId) return null;
    return parsed as SnapshotMeta;
  } catch {
    return null;
  }
}

export const SNAPSHOT_CONFIRM_MESSAGE = "这次检查没有绑定当前目录快照。请在游戏接入检查页点「开始抽查进入」，再在弹窗里点「确认开始」。没有单独的确认页面。";

export async function verifyBoundSnapshot(input: {
  snapshotId: string;
  projectId: string;
  environmentId: string;
  grantId: string;
  startPath: string;
  casino: boolean;
}): Promise<{ ok: true; catalogPath: string; integrity: CatalogIntegrity | null } | { ok: false; message: string }> {
  if (!input.snapshotId) return { ok: false, message: SNAPSHOT_CONFIRM_MESSAGE };
  const meta = await readSnapshotMeta(input.environmentId, input.snapshotId);
  const same = meta
    && meta.status === "ready"
    && meta.snapshotId === input.snapshotId
    && meta.projectId === input.projectId
    && meta.environmentId === input.environmentId
    && meta.grantId === input.grantId
    && meta.startPath === input.startPath;
  if (!same || !meta) return { ok: false, message: "目录快照和任务不一致，没有改读其他目录" };
  if (!input.casino) return { ok: true, catalogPath: "", integrity: null };
  const catalogPath = catalogSnapshotFile(input.environmentId, input.snapshotId);
  const file = await loadGameCatalog(catalogPath);
  if (!file) return { ok: false, message: "确认的目录快照不存在，没有改读其他目录" };
  const integrity = catalogIntegrity(file);
  if (file.games.length !== meta.gameCount || integrity.complete !== meta.integrityComplete) {
    return { ok: false, message: "目录快照和任务不一致，没有改读其他目录" };
  }
  return { ok: true, catalogPath, integrity };
}
