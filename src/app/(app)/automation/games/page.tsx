"use client";

import Link from "next/link";
import { useEffect, useRef, useState } from "react";
import { GameDiscoveryPanel, type DiscoveryInitial } from "@/components/game-discovery-panel";
import { GameRulePanel } from "@/components/game-rule-panel";
import { PageFrame } from "@/components/page-frame";
import { Alert, Badge, Button, Field, Menu, Pagination, Select, TextInput } from "@/components/ui";
import { api } from "@/lib/client";
import { catalogStatusLabel, gameTaskStatusLabel } from "@/lib/labels";
import { describePreviewView } from "@/lib/catalog-snapshot-view";
import { SHELF_SCAN_EXPLANATION, shelfScanLabel } from "@/lib/shelf-scan-view";
import { collectStartBlockers, teachingUiPhase, type TeachingPhase, type TeachingRecordView } from "@/lib/game-rule-state";
import { readGamePageState, writeGamePageState, type GameListQuery, type GamePageTab, type GameTeachingView, type RequestListQuery } from "@/lib/game-page-state";
import { canStartSelectedSpot, clearSpotGames, selectShownGames, spotSelectAllGate, spotSelectionCount, switchSpotMode, toggleSpotGame, type SpotGame, type SpotMode } from "@/lib/spot-check-selection";

type Project = { id: string; name: string; key: string; isSeed: boolean };
type Environment = { id: string; name: string; host: string; runnable: boolean; reason: string; kind: string; demo: boolean; project: Project };
type RecentTask = { id: string; status: string; startPath: string; createdAt: string; environment: { name: string } };
type Catalog = { projects: Project[]; environments: Environment[]; limits: { defaultGames: number; maxGames: number }; recent?: RecentTask[] };
type Grant = { id: string; status: string; host: string; expiresAt: string | null };
type BrowserSession = {
  process: "open" | "exited" | "unknown";
  connection: "owned" | "reconnecting" | "not-owner" | "failed";
  grant: "PENDING" | "AUTHORIZED" | "EXPIRED" | "REVOKED" | "NONE";
  pageAuth: "unknown" | "present" | "challenge" | "logged-out";
  remainingMs: number | null;
  lastHeartbeatAt: string | null;
  boundTaskId: string;
  message: string;
  nextStep: string;
  browserClosed: boolean;
  loginWaitTimedOut?: boolean;
  browserNote?: string;
};
type Counts = { open: number; maintenance: number; closed: number; unknown: number; total: number };
type GameRow = { name: string; gameKey: string; vendor: string; statusText: string; catalogStatus: keyof typeof catalogStatusLabel; source?: string; discoveredAt?: string };
type Diagnostic = { pagePath: string; selector: string; anchorCount: number; matched: number; samples: Array<{ tag: string; text: string; path: string }>; reason: string };
type Observation = { method: string; path: string; queryNames: string[]; status: number; contentType: string; review: string };
type Integrity = { complete: boolean; label: string; expectedTotal: number | null; receivedPages: number; expectedPages: number | null; missingPages: number[]; collected: number; unique: number; investigations: Array<{ providerCode: string; totalRecord: number | null; lobbyGameCounts: number | null; pageGameCounts: number | null; note: string }> };
type ShelfScan = { slug: string; path: string; kind: "all" | "category" | "provider"; totalRecord: number | null; collected: number | null; depth: string; complete: boolean; fullyScanned: boolean; firstPageOnly: boolean; note: string };
type Preview = { startPath?: string; needsHuman: boolean; notice: string; discovered: number; counts: Counts; diagnostics: Diagnostic | null; ruleLabel: string; ruleConfirmed?: boolean; scannedAt?: string; games: GameRow[]; observations?: Observation[]; catalogSource?: string; warning?: string; discovery?: DiscoveryInitial | null; integrity?: Integrity | null; shelves?: ShelfScan[]; snapshotId?: string; version?: number; startedAt?: string; finishedAt?: string; snapshotSource?: string; viewKind?: string; failureNote?: string; failureAt?: string; grantId?: string };

function ShelfScanNote({ shelves }: { shelves?: ShelfScan[] }) {
  const rows = (shelves || []).filter((item) => item.kind !== "provider");
  const providerFirstPage = (shelves || []).filter((item) => item.kind === "provider" && item.firstPageOnly).length;
  if (!rows.length && !providerFirstPage) return null;
  return (
    <div className="mt-2 rounded-md border border-[#e6e9f2] bg-white p-2 text-xs text-slate-600">
      <p>{SHELF_SCAN_EXPLANATION}</p>
      {rows.map((item) => (
        <p key={`${item.kind}-${item.slug}`} className="mt-1">{shelfScanLabel(item)}</p>
      ))}
      {providerFirstPage ? <p className="mt-1">厂商目录里有 {providerFirstPage} 个只读了第一页，读取可以通过，货架没有收齐。</p> : null}
    </div>
  );
}
type ConfirmedRule = { version: number; label: string; vendor: string; gameType: string; sampleName: string; confirmedAt: string; confirmedBy: string; requireCanvas: boolean; requireTitle: boolean; successText?: string; failureText?: string; locator?: string; locatorSource?: string; timeoutMs?: string };
type TeachingState = { phase: TeachingPhase; label: string; reason: string; blocker: string; records: TeachingRecordView[]; rule: ConfirmedRule | null };

function isStaticAsset(path: string, contentType: string) {
  return /\.(css|js|mjs|map|woff2?|ttf|otf|eot|png|jpe?g|gif|webp|svg|ico|avif)(?:$|[?#])/i.test(path) || /css|javascript|font|image\//i.test(contentType);
}

export default function GameChecksPage() {
  const [restored] = useState(() => readGamePageState());
  const [perVendor, setPerVendor] = useState(restored?.perVendor || "10");
  const [startedId, setStartedId] = useState(restored?.startedId || "");
  const [catalog, setCatalog] = useState<Catalog | null>(null);
  const [projectId, setProjectId] = useState(restored?.projectId || "");
  const [environmentId, setEnvironmentId] = useState(restored?.environmentId || "");
  const [startPath, setStartPath] = useState(restored?.startPath || "/casino");
  const [ruleState, setRuleState] = useState<TeachingState>({ phase: "none", label: "未示教", reason: "还没有示教记录。", blocker: "", records: [], rule: null });
  const [selectedRecordId, setSelectedRecordId] = useState(restored?.selectedRecordId || "");
  const [compareRecordId, setCompareRecordId] = useState(restored?.compareRecordId || "");
  const [ruleNonce, setRuleNonce] = useState(0);
  const [grant, setGrant] = useState<Grant | null>(null);
  const [session, setSession] = useState<BrowserSession | null>(null);
  const [loginMessage, setLoginMessage] = useState("");
  const [preview, setPreview] = useState<Preview | null>(null);
  const [error, setError] = useState("");
  const [pending, setPending] = useState("");
  const [confirming, setConfirming] = useState(false);
  const [spotHint, setSpotHint] = useState("");
  const [previewNotice, setPreviewNotice] = useState(false);
  const [launchTimeoutSec, setLaunchTimeoutSec] = useState(restored?.launchTimeoutSec || "60");
  const [recheckFailed, setRecheckFailed] = useState(restored?.recheckFailed === true);
  const [skipPassed, setSkipPassed] = useState(restored ? restored.skipPassed : true);
  const [spotMode, setSpotMode] = useState<SpotMode>("vendor");
  const [spotQuery, setSpotQuery] = useState("");
  const [spotSubmittedQuery, setSpotSubmittedQuery] = useState("");
  const [spotResultQuery, setSpotResultQuery] = useState<string | null>(null);
  const [spotPage, setSpotPage] = useState(1);
  const [spotRows, setSpotRows] = useState<SpotGame[]>([]);
  const [spotTotal, setSpotTotal] = useState(0);
  const [spotBusy, setSpotBusy] = useState(false);
  const [spotError, setSpotError] = useState("");
  const [selectedIds, setSelectedIds] = useState<string[]>([]);
  const [spotChosen, setSpotChosen] = useState<Record<string, SpotGame>>({});
  const [teaching, setTeaching] = useState<GameTeachingView>(restored?.teaching || "idle");
  const [tab, setTab] = useState<GamePageTab>(restored?.tab || "check");
  const [gameQuery, setGameQuery] = useState<GameListQuery>(restored?.gameQuery || { page: 1, pageSize: 10, q: "", status: "" });
  const [requestQuery, setRequestQuery] = useState<RequestListQuery>(restored?.requestQuery || { page: 1, pageSize: 10, purpose: "", includeStatic: false, includeSensitive: false, includeMarketing: false, method: "", statusCode: "", host: "", path: "", originClass: "" });
  const [copyNote, setCopyNote] = useState("");
  const [pollFailed, setPollFailed] = useState(false);
  const holdAuthRef = useRef(false);

  useEffect(() => {
    let ignore = false;
    const query = projectId ? `?catalog=1&projectId=${projectId}` : "?catalog=1";
    void api<Catalog>(`/api/automation/games${query}`).then((data) => {
      if (ignore) return;
      setCatalog(data);
      setProjectId((current) => current || data.projects[0]?.id || "");
    }).catch((err) => {
      if (!ignore) setError(err.message);
    });
    return () => {
      ignore = true;
    };
  }, [projectId]);

  const environment = catalog?.environments.find((item) => item.id === environmentId);
  const startPathRef = useRef(startPath);
  startPathRef.current = startPath;

  useEffect(() => {
    if (!projectId || !environmentId) {
      setSession(null);
      return;
    }
    let ignore = false;
    async function load() {
      if (holdAuthRef.current) return;
      try {
        const data = await api<{ item: Grant | null; session: BrowserSession; preview: (Preview & { startPath?: string }) | null }>(`/api/automation/games/login?projectId=${projectId}&environmentId=${environmentId}`);
        if (ignore || holdAuthRef.current) return;
        setPollFailed(false);
        setSession(data.session);
        setGrant(data.item);
        setPreview((current) => {
          if (!data.preview) return current;
          if (current) {
            if (current.shelves?.length || !data.preview.shelves?.length) return current;
            if (data.preview.snapshotId && current.snapshotId && data.preview.snapshotId !== current.snapshotId) return current;
            return { ...current, shelves: data.preview.shelves };
          }
          if (data.preview.startPath && data.preview.startPath !== startPathRef.current) return current;
          return data.preview;
        });
      } catch {
        if (!ignore) setPollFailed(true);
      }
    }
    void load();
    const timer = window.setInterval(() => void load(), 8000);
    return () => {
      ignore = true;
      window.clearInterval(timer);
    };
  }, [projectId, environmentId]);

  useEffect(() => {
    if (!projectId || !environmentId) {
      setRuleState({ phase: "none", label: "未示教", reason: "还没有示教记录。", blocker: "", records: [], rule: null });
      return;
    }
    let ignore = false;
    void api<{ teaching?: TeachingState }>(`/api/automation/games/rules?projectId=${projectId}&environmentId=${environmentId}`).then((data) => {
      if (!ignore && data.teaching) {
        setRuleState(data.teaching);
        setSelectedRecordId((current) => current && data.teaching?.records.some((item) => item.id === current) ? current : data.teaching?.records[0]?.id || "");
      }
    }).catch((err) => {
      if (!ignore) setError(err instanceof Error ? err.message : "规则状态没有读到");
    });
    return () => {
      ignore = true;
    };
  }, [projectId, environmentId, ruleNonce]);

  useEffect(() => {
    const tabName = new URLSearchParams(window.location.search).get("tab");
    if (tabName === "check" || tabName === "catalog" || tabName === "rules" || tabName === "history") setTab(tabName);
  }, []);

  useEffect(() => {
    if (!session || teaching !== "observing") return;
    if (session.grant === "AUTHORIZED" && session.connection === "owned") return;
    setTeaching("idle");
  }, [session, teaching]);

  useEffect(() => {
    writeGamePageState({ projectId, environmentId, startPath, tab, perVendor, launchTimeoutSec, recheckFailed, skipPassed, startedId, selectedRecordId, compareRecordId, teaching, gameQuery, requestQuery });
  }, [projectId, environmentId, startPath, tab, perVendor, launchTimeoutSec, recheckFailed, skipPassed, startedId, selectedRecordId, compareRecordId, teaching, gameQuery, requestQuery]);

  async function openLogin() {
    if (!environment?.runnable || pending) return;
    holdAuthRef.current = false;
    setPending("login");
    setError("");
    setPreview(null);
    setPollFailed(false);
    try {
      const data = await api<{ item: Grant; message: string }>("/api/automation/games/login", {
        method: "POST",
        body: JSON.stringify({ projectId, environmentId }),
      });
      setGrant(data.item);
      setLoginMessage(data.message);
    } catch (err) {
      setError(err instanceof Error ? err.message : "无法打开登录浏览器");
    } finally {
      setPending("");
    }
  }

  async function authorize() {
    if (pending) return;
    if (!grant || grant.status !== "PENDING") {
      setError("请先点「登录并授权」打开浏览器。登录完成后，再点这里确认。");
      return;
    }
    setPending("authorize");
    setError("");
    try {
      const data = await api<{ item: Grant; warning: string }>(`/api/automation/games/login/${grant.id}`, {
        method: "POST",
        body: JSON.stringify({ action: "authorize" }),
      });
      setGrant(data.item);
      setLoginMessage(data.warning || "已授权。检查、预览或示教进行时会顺延；一轮结束后闲置 20 分钟，再开新任务要点「重新连接」。");
    } catch (err) {
      setError(err instanceof Error ? err.message : "授权失败");
    } finally {
      setPending("");
    }
  }

  async function reconnect() {
    if (!grant || pending) return;
    setPending("reconnect");
    setError("");
    try {
      const data = await api<{ item: Grant; session: BrowserSession; message: string }>(`/api/automation/games/login/${grant.id}`, {
        method: "POST",
        body: JSON.stringify({ action: "reconnect" }),
      });
      setGrant(data.item);
      setSession(data.session);
      setLoginMessage(data.message);
    } catch (err) {
      setError(err instanceof Error ? err.message : "没有连上现有窗口");
    } finally {
      setPending("");
    }
  }

  async function closeBrowser() {
    if (!grant || pending) return;
    setPending("close-browser");
    setError("");
    try {
      const data = await api<{ message: string }>(`/api/automation/games/login/${grant.id}`, { method: "POST", body: JSON.stringify({ action: "close-browser" }) });
      setLoginMessage(data.message || "浏览器已关闭。");
    } catch (err) {
      setError(err instanceof Error ? err.message : "没有关闭浏览器");
    } finally {
      setPending("");
    }
  }

  async function revoke() {
    if (!grant || pending) return;
    setPending("revoke");
    setError("");
    try {
      await api(`/api/automation/games/login/${grant.id}`, { method: "POST", body: JSON.stringify({ action: "revoke" }) });
      setGrant(null);
      setPreview(null);
      setLoginMessage("已撤销并清除登录态。");
    } catch (err) {
      setError(err instanceof Error ? err.message : "撤销失败");
    } finally {
      setPending("");
    }
  }

  function forgetScope(holdAuth: boolean) {
    holdAuthRef.current = holdAuth;
    setPreview(null);
    setStartedId("");
    setGrant(null);
    setSession(null);
    setRecheckFailed(false);
    setSkipPassed(true);
    setConfirming(false);
    setSpotHint("");
    setPollFailed(false);
    setLoginMessage("");
  }

  async function loadPreview() {
    if (!grant || grant.status !== "AUTHORIZED" || pending) return;
    const previous = preview;
    setPending("preview");
    setError("");
    setSpotHint("");
    try {
      setPreview(await api<Preview>("/api/automation/games/preview", { method: "POST", body: JSON.stringify({ grantId: grant.id, startPath }) }));
    } catch (err) {
      const message = err instanceof Error ? err.message : "预览失败";
      if (previous?.snapshotId && previous.viewKind !== "failed") {
        setPreview({ ...previous, viewKind: "failed-old", failureNote: "本次预览失败，以下为旧快照", failureAt: new Date().toISOString() });
        setError(`${message}。本次预览失败，以下为旧快照。`);
      } else {
        setPreview(previous?.viewKind === "failed-old" ? previous : null);
        setError(message || "扫描失败");
      }
    } finally {
      setPending("");
    }
  }

  async function startTeaching() {
    if (!grant) {
      setError("请先人工登录并授权，再开始示教。");
      return;
    }
    if (pending) return;
    setPending("teach-start");
    setError("");
    try {
      const data = await api<{ notice: string }>(`/api/automation/games/sample`, { method: "POST", body: JSON.stringify({ action: "start-teaching", grantId: grant.id }) });
      setTeaching("observing");
      setTab("rules");
      setLoginMessage(data.notice);
    } catch (err) {
      setError(err instanceof Error ? err.message : "没有开始示教");
    } finally {
      setPending("");
    }
  }

  async function recordTeachingState(note: string) {
    if (!grant || pending) return;
    setPending("teach-record");
    setError("");
    try {
      const data = await api<{ notice: string }>(`/api/automation/games/sample`, { method: "POST", body: JSON.stringify({ action: "record-teaching-state", grantId: grant.id, note }) });
      setLoginMessage(data.notice);
    } catch (err) {
      setError(err instanceof Error ? err.message : "没有记录当前状态");
    } finally {
      setPending("");
    }
  }

  async function finishTeaching() {
    if (!grant || pending) return;
    setPending("teach-finish");
    setError("");
    try {
      const data = await api<{ notice: string; record?: TeachingRecordView }>(`/api/automation/games/sample`, { method: "POST", body: JSON.stringify({ action: "finish-teaching", grantId: grant.id }) });
      setTeaching("finished");
      if (data.record) setSelectedRecordId(data.record.id);
      setRuleNonce((value) => value + 1);
      setTab("rules");
      setLoginMessage(data.notice);
    } catch (err) {
      setError(err instanceof Error ? err.message : "示教没有结束");
    } finally {
      setPending("");
    }
  }

  async function generateDraft(recordId: string) {
    if (!recordId || pending) return;
    setPending("generate");
    setError("");
    try {
      const data = await api<{ notice: string }>("/api/automation/games/rules", { method: "POST", body: JSON.stringify({ action: "generate-draft", recordId }) });
      setRuleNonce((value) => value + 1);
      setLoginMessage(data.notice);
    } catch (err) {
      setError(err instanceof Error ? err.message : "草稿没有生成");
    } finally {
      setPending("");
    }
  }

  async function confirmRule(recordId: string) {
    if (!recordId || pending) return;
    setPending("rule");
    setError("");
    try {
      const saved = await api<{ item: { label: string; confirmedBy?: string }; notice?: string }>("/api/automation/games/rules", {
        method: "POST",
        body: JSON.stringify({ action: "confirm", recordId, confirm: true }),
      });
      setRuleNonce((value) => value + 1);
      setLoginMessage(saved.notice || `规则已确认。${saved.item.label}${saved.item.confirmedBy ? `，确认人 ${saved.item.confirmedBy}` : ""}。`);
    } catch (err) {
      setError(err instanceof Error ? err.message : "规则没有保存，页面状态保持为未确认");
    } finally {
      setPending("");
    }
  }

  async function deleteTeaching(recordId: string) {
    if (!recordId || pending) return;
    if (!window.confirm("确定删除这条示教记录？已确认的规则会保留。")) return;
    setPending("delete-record");
    setError("");
    try {
      const data = await api<{ notice: string }>("/api/automation/games/rules", { method: "POST", body: JSON.stringify({ action: "delete-record", recordId }) });
      if (selectedRecordId === recordId) setSelectedRecordId("");
      if (compareRecordId === recordId) setCompareRecordId("");
      setRuleNonce((value) => value + 1);
      setLoginMessage(data.notice);
    } catch (err) {
      setError(err instanceof Error ? err.message : "示教记录没有删除");
    } finally {
      setPending("");
    }
  }

  async function discardRule(recordId: string) {
    if (!recordId || pending) return;
    setPending("discard");
    setError("");
    try {
      const data = await api<{ notice: string }>("/api/automation/games/rules", { method: "POST", body: JSON.stringify({ action: "discard", recordId }) });
      setRuleNonce((value) => value + 1);
      setLoginMessage(data.notice);
    } catch (err) {
      setError(err instanceof Error ? err.message : "草稿没有放弃");
    } finally {
      setPending("");
    }
  }

  async function editRule(recordId: string, patch: { vendor: string; gameType: string; locator: string; note: string; successText: string; failureText: string; humanText: string; startPath: string; targetText: string; timeoutMs: string }) {
    if (!recordId || pending) return;
    setPending("edit");
    setError("");
    try {
      const data = await api<{ notice: string }>("/api/automation/games/rules", { method: "POST", body: JSON.stringify({ action: "edit", recordId, ...patch }) });
      setRuleNonce((value) => value + 1);
      setLoginMessage(data.notice);
    } catch (err) {
      setError(err instanceof Error ? err.message : "草稿没有保存");
    } finally {
      setPending("");
    }
  }

  async function manualRule() {
    if (!projectId || !environmentId || pending) return;
    setPending("manual");
    setError("");
    try {
      const data = await api<{ record: TeachingRecordView; notice: string }>("/api/automation/games/rules", { method: "POST", body: JSON.stringify({ action: "manual", projectId, environmentId }) });
      setSelectedRecordId(data.record.id);
      setRuleNonce((value) => value + 1);
      setTab("rules");
      setLoginMessage(data.notice);
    } catch (err) {
      setError(err instanceof Error ? err.message : "没有打开手动草稿");
    } finally {
      setPending("");
    }
  }

  const shownPhase: TeachingPhase = teachingUiPhase({
    local: teaching,
    serverPhase: ruleState.phase,
    grant: session?.grant || "",
    connection: session?.connection || "",
  });
  const previewView = describePreviewView({
    pollFailed,
    scanning: pending === "preview" || preview?.viewKind === "scanning",
    failed: preview?.viewKind === "failed" || preview?.viewKind === "failed-old",
    hasReady: Boolean(preview?.snapshotId) && preview?.viewKind !== "failed",
    pathMatches: !preview?.startPath || preview.startPath === startPath,
    sessionGrant: session?.grant || grant?.status || "",
    connection: session?.connection || "",
    browserClosed: Boolean(session?.browserClosed) || session?.process === "exited",
    sameGrant: !preview?.grantId || preview.grantId === grant?.id,
  });
  const showPreview = Boolean(preview) && previewView.kind !== "reconnecting" && previewView.kind !== "scanning" && previewView.kind !== "none" && previewView.kind !== "failed";
  const blockers = collectStartBlockers({
    environmentId,
    runnable: Boolean(environment?.runnable),
    runnableReason: environment?.reason,
    grantStatus: session?.grant === "EXPIRED" || session?.grant === "REVOKED" ? session.grant : grant?.status,
    hasPreview: showPreview,
    needsHuman: preview?.needsHuman,
    catalogNotice: preview?.notice,
    discovered: preview?.discovered,
    candidates: preview ? preview.counts.open + preview.counts.unknown : 0,
    demo: !environment || environment.demo,
    phase: shownPhase,
    draftReason: ruleState.reason,
    pending: pending !== "",
    connection: pollFailed ? "reconnecting" : session?.connection,
    catalogReady: preview?.integrity ? preview.integrity.complete : true,
    catalogLabel: preview?.integrity?.label,
    snapshotCurrent: previewView.asCurrent,
  });
  useEffect(() => {
    if (previewView.asCurrent) setSpotHint("");
  }, [previewView.asCurrent]);
  const spotListReady = useRef(false);
  useEffect(() => {
    if (!confirming || spotMode !== "selected") {
      spotListReady.current = false;
      return;
    }
    if (!grant?.id || spotListReady.current) return;
    spotListReady.current = true;
    const keyword = spotQuery.trim();
    setSpotSubmittedQuery(keyword);
    setSpotResultQuery(null);
    void loadSpotPage(grant.id, keyword, spotPage, setSpotBusy, setSpotError, setSpotRows, setSpotTotal, setSpotPage, setSpotResultQuery);
  }, [confirming, spotMode, grant?.id, spotQuery, spotPage]);

  function requestSpotCheck() {
    if (!previewView.asCurrent) {
      setConfirming(false);
      setPreviewNotice(true);
      return;
    }
    if (blockers.length > 0) {
      setConfirming(false);
      const text = blockers[0]?.text;
      if (!text) {
        setPreviewNotice(true);
        return;
      }
      setSpotHint(text);
      return;
    }
    setSpotHint("");
    setConfirming(true);
  }

  async function correctCard(gameKey: string, name: string) {
    if (!grant || pending) return;
    setPending("correct");
    setError("");
    try {
      const data = await api<{ notice: string }>("/api/automation/games/discovery", { method: "POST", body: JSON.stringify({ action: "correct-card", grantId: grant.id, gameKey, name, actionKind: "remove" }) });
      setLoginMessage(data.notice);
      setPreview(await api<Preview>("/api/automation/games/preview", { method: "POST", body: JSON.stringify({ grantId: grant.id, startPath }) }));
    } catch (err) {
      setError(err instanceof Error ? err.message : "没有移出这张卡片");
    } finally {
      setPending("");
    }
  }

  async function start() {
    if (!grant || grant.status !== "AUTHORIZED" || pending || !previewView.asCurrent) return;
    if (spotMode === "selected" && !canStartSelectedSpot(selectedIds)) return;
    setPending("start");
    setError("");
    try {
      const selectedCount = spotSelectionCount(selectedIds);
      const created = await api<{ item: { id: string } }>("/api/automation/games", {
        method: "POST",
        body: JSON.stringify({
          grantId: grant.id,
          startPath,
          snapshotId: preview?.snapshotId || "",
          launchTimeoutSec: Number(launchTimeoutSec) || 60,
          recheckFailed,
          skipPassed,
          ...(spotMode === "selected"
            ? { mode: "selected", gameIds: selectedIds }
            : { mode: "vendor", perVendor: Math.max(1, Math.min(100, Number(perVendor) || 10)) }),
        }),
      });
      setConfirming(false);
      setStartedId(created.item.id);
      setLoginMessage(spotMode === "selected"
        ? `抽查已开始。这次只检查选中的 ${selectedCount} 款，不会混入随机游戏。`
        : "抽查已开始。请看授权浏览器：它会先进入娱乐场大厅，点厂商的「查看全部」，再按全部厂商列表点击游戏卡片。");
    } catch (err) {
      setError(err instanceof Error ? err.message : "任务没有创建");
      setPending("");
    }
  }

  const authCode = session?.grant === "EXPIRED" || session?.grant === "REVOKED" ? session.grant : grant?.status || (session && session.grant !== "NONE" ? session.grant : "");
  const authText = session?.loginWaitTimedOut ? "登录等待超时" : authCode === "AUTHORIZED" ? "已授权" : authCode === "PENDING" ? "待确认" : authCode === "EXPIRED" ? "授权时间已到" : authCode === "REVOKED" ? "已撤销" : "未授权";
  const catalogStale = !pollFailed && grant?.status === "AUTHORIZED" && (!preview || preview.integrity?.complete === false);
  const primary = !environment?.runnable ? null
    : !grant || authCode === "" ? { label: pending === "login" ? "正在打开…" : "登录并授权", run: () => void openLogin() }
    : grant.status === "PENDING" ? { label: pending === "authorize" ? "正在保存…" : "登录完成，授权本次检查", run: () => void authorize() }
    : authCode === "EXPIRED" && session?.process === "open" ? { label: pending === "reconnect" ? "正在确认…" : "重新连接", run: () => void reconnect() }
    : authCode === "EXPIRED" || authCode === "REVOKED" ? { label: pending === "login" ? "正在打开…" : "重新授权", run: () => void openLogin() }
    : catalogStale ? { label: pending === "preview" ? "正在读取…" : "刷新目录", run: () => void loadPreview() }
    : blockers.length === 0 ? { label: "开始抽查进入", run: () => setConfirming(true) }
    : null;
  const reconnectIsPrimary = authCode === "EXPIRED" && session?.process === "open";
  const moreItems = [
    ...(grant && !reconnectIsPrimary ? [{ id: "reconnect", label: pending === "reconnect" ? "正在确认…" : "重新连接", onClick: () => void reconnect() }] : []),
    ...(grant ? [{ id: "revoke", label: "撤销授权", onClick: () => void revoke(), tone: "danger" as const }] : []),
    ...(grant?.status === "AUTHORIZED" ? [{ id: "preview", label: pending === "preview" ? "正在读取…" : "预览目录", onClick: () => void loadPreview() }] : []),
    ...(environment ? [{ id: "spot-check", label: "开始抽查进入", onClick: requestSpotCheck }] : []),
    ...(session?.process === "open" || session?.connection === "owned" ? [{ id: "close-browser", label: pending === "close-browser" ? "正在关闭…" : "关闭浏览器", onClick: () => void closeBrowser() }] : []),
  ];
  const teachingRecord = ruleState.records.find((item) => item.id === selectedRecordId) || ruleState.records[0] || null;
  const observed = (preview?.observations || []).filter((item) => !isStaticAsset(item.path, item.contentType));
  const staticCount = (preview?.observations || []).length - observed.length;
  const evidenceRequests = (teachingRecord?.requests || []).filter((item) => !isStaticAsset(item.path, ""));

  async function copyDiagnostics() {
    const lines = [
      `浏览器进程：${session ? (session.process === "open" ? "仍打开" : session.process === "exited" ? "已退出" : "未知") : "无会话"}`,
      `执行连接：${session ? (session.connection === "owned" ? "当前服务已连上" : session.connection === "not-owner" ? "窗口仍开，当前进程连不上" : session.connection === "failed" ? "连接失败" : "未知，正在重连") : "无"}`,
      `最近心跳：${session?.lastHeartbeatAt ? new Date(session.lastHeartbeatAt).toLocaleString() : "还没有"}`,
      `观察到的请求：${observed.map((item) => `${item.method} ${item.path} ${item.status}`).join("；") || "无"}`,
      `静态资源：${staticCount} 条已收起`,
      "待确认域名：预览未带回",
      `选择器：${preview?.diagnostics ? `${preview.diagnostics.selector || "无"} · 匹配 ${preview.diagnostics.matched}/${preview.diagnostics.anchorCount} · ${preview.diagnostics.reason || "无报错"}` : "无"}`,
      `页面链接：${preview?.diagnostics?.samples?.map((item) => `${item.tag} ${item.path} ${item.text}`).join("；") || "无"}`,
      `示教请求：${evidenceRequests.map((item) => `${item.method} ${item.path} ${item.status || ""}`).join("；") || "无"}`,
    ];
    try {
      await navigator.clipboard.writeText(lines.join("\n"));
      setCopyNote("已复制诊断信息");
    } catch {
      setCopyNote("没有复制成功");
    }
  }

  return (
    <PageFrame
      header={(
        <>
          <div>
            <h1 className="text-xl font-semibold">游戏接入检查</h1>
            <p className="mt-1 flex flex-wrap items-center gap-2 text-sm text-slate-500">
              <span title="只观察手动浏览。确认后才启用规则。进入游戏必须看到游戏主体。不会下注、存款、提款或领取活动。" className="rounded-full bg-emerald-50 px-2 py-0.5 text-xs font-medium text-emerald-800">安全模式</span>
              <span>只观察手动操作，确认后才启用规则，不点击资金操作。</span>
            </p>
          </div>
          {error ? <Alert>{error}</Alert> : null}
        </>
      )}
    >
      {!catalog ? <p className="text-sm text-slate-500">正在加载…</p> : (
        <div className="space-y-4">
          <section className="rounded-xl border border-[#e6e9f2] bg-white p-4">
            <div className="flex flex-wrap items-start justify-between gap-3">
              <dl className="grid flex-1 gap-3 text-sm sm:grid-cols-2 lg:grid-cols-4">
                <div><dt className="text-xs text-slate-500">环境</dt><dd>{environment ? environment.name : "未选择"}</dd></div>
                <div>
                  <dt className="text-xs text-slate-500">授权状态</dt>
                  <dd className="mt-1 flex flex-wrap items-center gap-2">
                    <Badge value={pollFailed ? "UNKNOWN" : authCode || "UNKNOWN"}>{pollFailed ? "状态未知/正在重连" : authText}</Badge>
                    {pollFailed ? null : session?.boundTaskId ? <span className="text-xs text-slate-500">检查进行中，授权会顺延</span> : session?.remainingMs != null ? <span className="text-xs text-slate-500">未操作剩余 {Math.ceil(session.remainingMs / 60000)} 分钟</span> : null}
                  </dd>
                </div>
                <div><dt className="text-xs text-slate-500">目录</dt><dd>{pollFailed ? "状态未知/正在重连" : previewView.label || (preview ? `${preview.discovered} 个` : "尚未扫描")}</dd></div>
                <div><dt className="text-xs text-slate-500">规则版本</dt><dd>{ruleState.rule ? `v${ruleState.rule.version}` : "未确认"}</dd></div>
              </dl>
              <div className="flex flex-wrap items-center justify-end gap-2">
                {environment ? <Button type="button" variant={grant?.status === "PENDING" || grant?.status === "AUTHORIZED" ? "secondary" : "primary"} disabled={pending === "authorize"} onClick={() => void openLogin()}>{pending === "login" ? "正在打开…" : grant?.status === "PENDING" || grant?.status === "AUTHORIZED" ? "重新打开登录" : "登录并授权"}</Button> : null}
                {environment ? <Button type="button" variant={grant?.status === "PENDING" ? "primary" : "secondary"} disabled={grant?.status !== "PENDING" || pending === "login"} className={grant?.status === "AUTHORIZED" ? "border-emerald-300 bg-emerald-50 text-emerald-800 disabled:opacity-100" : ""} onClick={() => void authorize()}>{pending === "authorize" ? "正在保存…" : grant?.status === "AUTHORIZED" ? "已授权本次检查" : "登录完成，授权本次检查"}</Button> : null}
                {primary && primary.label !== "开始抽查进入" && primary.label !== "登录并授权" && primary.label !== "登录完成，授权本次检查" && primary.label !== "正在打开…" && primary.label !== "正在保存…" ? <Button type="button" onClick={primary.run}>{primary.label}</Button> : null}
                <Menu label="更多" items={moreItems} />
              </div>
            </div>
            {startedId && !pollFailed ? <p className="mt-3 text-sm text-slate-700">授权浏览器正在按厂商点击游戏卡片。进度和结果在 <Link href={`/automation/games/${startedId}`} className="text-[#4f46e5] underline">抽查报告</Link>。</p> : null}
            {previewView.label ? <p className="mt-3 text-sm text-slate-700">{previewView.label}{previewView.kind !== "reconnecting" && previewView.kind !== "scanning" && preview?.finishedAt ? ` · ${new Date(preview.finishedAt).toLocaleString()}` : ""}{previewView.kind !== "reconnecting" && previewView.kind !== "scanning" && preview?.version ? ` · 版本 ${preview.version}` : ""}{previewView.kind !== "reconnecting" && previewView.kind !== "scanning" && preview?.snapshotSource ? ` · 来源 ${preview.snapshotSource}` : ""}</p> : null}
            {spotHint ? <p className="mt-3 text-sm text-amber-800">{spotHint}</p> : null}
            {loginMessage ? <p className="mt-3 text-sm text-slate-700">{loginMessage}</p> : null}
            {session?.browserNote && session.browserNote !== loginMessage ? <p className="mt-3 text-sm text-amber-800">{session.browserNote}</p> : null}
          </section>
          <section className="grid gap-3 rounded-xl border border-[#e6e9f2] bg-white p-4 md:grid-cols-3">
            <Field label="项目">
              <Select value={projectId} onChange={(event) => { setProjectId(event.target.value); setEnvironmentId(""); forgetScope(false); }}>
                {catalog.projects.map((item) => <option key={item.id} value={item.id}>{item.name}</option>)}
              </Select>
            </Field>
            <Field label="环境">
              <Select value={environmentId} onChange={(event) => { setEnvironmentId(event.target.value); forgetScope(false); }}>
                <option value="">请选择</option>
                {catalog.environments.filter((item) => item.project.id === projectId).map((item) => (
                  <option key={item.id} value={item.id}>{item.name} · {item.host}{item.runnable ? "" : " · 不可执行"}</option>
                ))}
              </Select>
            </Field>
            <Field label="目录页面">
              <TextInput value={startPath} placeholder="/casino" onChange={(event) => { setStartPath(event.target.value); forgetScope(true); }} />
            </Field>
            {environment ? <p className={`md:col-span-3 text-sm ${environment.runnable ? "text-emerald-700" : "text-amber-700"}`}>{environment.runnable ? (environment.demo ? "本地 Mock，可以验证流程。" : "沙箱环境已启用。点击登录后才会打开浏览器。") : environment.reason}</p> : null}
          </section>
          <div className="flex flex-wrap gap-2 border-b border-[#e6e9f2]">
            {(["check", "catalog", "rules", "history"] as const).map((item) => (
              <button key={item} type="button" className={`border-b-2 px-3 py-2 text-sm ${tab === item ? "border-[#0e6b4f] font-medium text-slate-900" : "border-transparent text-slate-500"}`} onClick={() => setTab(item)}>
                {item === "check" ? "检查" : item === "catalog" ? "游戏目录" : item === "rules" ? "示教与规则" : "历史任务"}
              </button>
            ))}
          </div>
          {tab === "check" ? (
            <section className="space-y-3 rounded-xl border border-[#e6e9f2] bg-white p-4 text-sm">
              <details>
                <summary className="cursor-pointer text-sm font-medium text-slate-900">使用说明</summary>
                <div className="mt-2 space-y-1 text-sm text-slate-600">
                  <p>开始示教后，同一个授权浏览器只观察你的手动浏览。示教中可以选择阶段备注并记录当前状态，只读取页面，不会点击游戏内控件。学习是保存这次会话的页面、导航和交互证据，并生成可审阅草稿；确认后才启用。</p>
                  <p>进入游戏必须看到详情页和游戏主体。页面出现「游戏打开失败，请重试」记为失败。只看到厂商加载图、还没有游戏画面时记为仍在加载。</p>
                  <p>预览目录只读取清单和数量，不会进入游戏。厂商以大厅里「查看全部」打开的全部厂商列表为准，不以大厅上直接露出的部分厂商为准。开始抽查进入之后，授权浏览器会先回到娱乐场大厅，进入该厂商列表后再随机点击游戏卡片。数量可以改，默认每个厂商 10 款；不够 10 款就全部点击。不会点击重试、下注、存款、提款或领取。</p>
                </div>
              </details>
              {blockers.length ? (
                <div className="flex flex-wrap gap-2">
                  {blockers.map((item) => item.target === "rule" ? (
                    <button key={item.text} type="button" className="text-left text-xs text-amber-800 underline" onClick={() => setTab("rules")}>{item.text}</button>
                  ) : (
                    <span key={item.text} className="text-xs text-amber-800">{item.text}</span>
                  ))}
                </div>
              ) : <p className="text-xs text-slate-500">可以开始检查。维护中和关闭的游戏只记录并跳过。</p>}
              <ShelfScanNote shelves={preview?.shelves} />
              <details>
                <summary className="cursor-pointer text-sm font-medium text-slate-900">诊断详情</summary>
                <div className="mt-2 space-y-2 text-xs text-slate-700">
                  <p>浏览器进程：{session ? (session.process === "open" ? "仍打开" : session.process === "exited" ? "已退出" : "未知") : "无会话"} · 执行连接：{session ? (session.connection === "owned" ? "当前服务已连上" : session.connection === "not-owner" ? "窗口仍开，当前进程连不上" : session.connection === "failed" ? "连接失败" : "未知，正在重连") : "无"} · 页面认证：{session?.pageAuth === "challenge" ? "需要人工处理验证" : session?.pageAuth === "present" ? "页面可访问" : session?.pageAuth === "logged-out" ? "页面未登录" : "未知"}</p>
                  <p>最近心跳：{session?.lastHeartbeatAt ? new Date(session.lastHeartbeatAt).toLocaleString() : "还没有"} · 当前绑定任务：{session?.boundTaskId || "无"}</p>
                  {session ? <p>{session.message} {session.nextStep}</p> : null}
                  <p>观察到的请求：{observed.length ? observed.map((item) => `${item.method} ${item.path} ${item.status}`).join("；") : "无"}</p>
                  <p>静态资源：{staticCount} 条已收起</p>
                  <p>待确认域名：预览未带回</p>
                  <p>选择器：{preview?.diagnostics ? `${preview.diagnostics.selector || "无"} · 匹配 ${preview.diagnostics.matched}/${preview.diagnostics.anchorCount} · ${preview.diagnostics.reason || "无报错"}` : "无"}</p>
                  {preview?.diagnostics?.samples?.length ? (
                    <ul className="space-y-1">
                      {preview.diagnostics.samples.map((item, index) => <li key={`${item.path}-${index}`}>页面链接 · {item.tag} · {item.path} · {item.text}</li>)}
                    </ul>
                  ) : <p>页面链接：无</p>}
                  <p>示教请求：{evidenceRequests.length ? evidenceRequests.map((item) => `${item.method} ${item.path} ${item.status || "无状态码"}`).join("；") : "无"}</p>
                  <Button type="button" variant="secondary" onClick={() => void copyDiagnostics()}>复制诊断信息</Button>
                  {copyNote ? <p>{copyNote}</p> : null}
                </div>
              </details>
            </section>
          ) : null}
          {tab === "rules" ? (
            <GameRulePanel
              phase={shownPhase}
              label={shownPhase === "observing" ? "示教中" : ruleState.phase === "observing" ? "未示教" : ruleState.label}
              reason={ruleState.reason}
              records={ruleState.records}
              rule={ruleState.rule}
              selectedId={selectedRecordId}
              compareId={compareRecordId}
              pending={pending}
              onSelect={(id) => { setSelectedRecordId(id); setCompareRecordId(""); }}
              onCompare={(id) => setCompareRecordId(id)}
              onConfirm={(id) => void confirmRule(id)}
              onGenerate={(id) => void generateDraft(id)}
              onDiscard={(id) => void discardRule(id)}
              onDelete={(id) => void deleteTeaching(id)}
              onEdit={(id, patch) => void editRule(id, patch)}
              onManual={() => void manualRule()}
              onReteach={() => void startTeaching()}
              onFinish={() => void finishTeaching()}
              onRecord={(note) => void recordTeachingState(note)}
            />
          ) : null}
          {tab === "history" ? (
            <section className="rounded-xl border border-[#e6e9f2] bg-white p-4 text-sm">
              <h2 className="font-medium text-slate-900">历史任务</h2>
              {catalog.recent?.length ? (
                <ul className="mt-3 space-y-2">
                  {catalog.recent.map((task) => (
                    <li key={task.id} className="flex flex-wrap items-center gap-2">
                      <Link className="text-[#4f46e5]" href={`/automation/games/${task.id}`}>{task.environment.name} · {task.startPath}</Link>
                      <Badge value={task.status}>{gameTaskStatusLabel[task.status as keyof typeof gameTaskStatusLabel] || task.status}</Badge>
                      <span className="text-xs text-slate-500">{new Date(task.createdAt).toLocaleString()}</span>
                    </li>
                  ))}
                </ul>
              ) : <p className="mt-2 text-sm text-slate-500">还没有检查任务。</p>}
            </section>
          ) : null}
          {tab === "catalog" ? (
            pollFailed || previewView.kind === "scanning" || previewView.kind === "failed" ? (
              <p className="rounded-xl border border-[#e6e9f2] bg-white p-4 text-sm text-slate-700">{previewView.label || "扫描失败"}</p>
            ) : showPreview && preview ? (
              <div className="rounded-lg bg-[#f6f7fb] p-3 text-sm">
                <p>{previewView.label}{preview.finishedAt ? ` · ${new Date(preview.finishedAt).toLocaleString()}` : ""} · 版本 {preview.version || "无"} · 来源 {preview.snapshotSource || preview.catalogSource || "页面渲染"} · 目录发现 {preview.discovered} 个</p>
                {previewView.kind === "failed-old" ? <p className="mt-1 text-amber-800">本次预览失败，以下为旧快照{preview.finishedAt ? ` · ${new Date(preview.finishedAt).toLocaleString()}` : ""}</p> : null}
                {preview.integrity ? (
                  <div className="mt-2 rounded-md border border-[#e6e9f2] bg-white p-2 text-xs">
                    <p className={preview.integrity.complete ? "text-emerald-700" : "text-amber-800"}>{preview.integrity.label}</p>
                    <p className="mt-1 text-slate-600">预期 totalRecord {preview.integrity.expectedTotal ?? "无"} · 已收到 {preview.integrity.receivedPages}{preview.integrity.expectedPages != null ? `/${preview.integrity.expectedPages}` : ""} 页 · 已收集 {preview.integrity.collected} 条 · 去重 {preview.integrity.unique} · 缺少 {preview.integrity.missingPages.length ? preview.integrity.missingPages.join("、") : "无"} 页</p>
                    <p className="mt-1 text-slate-600">本次候选 {preview.counts.open + preview.counts.unknown} 个，维护中和关闭的会跳过。开始后串行打开，一次只进一款。不会下注、旋转、购买、存款、提款或领取活动。</p>
                    <ShelfScanNote shelves={preview.shelves} />
                    {preview.integrity.investigations.length ? preview.integrity.investigations.map((item) => (
                      <p key={item.providerCode} className="mt-1 text-amber-800">{item.providerCode} 待调查：厂商页 totalRecord {item.totalRecord ?? "无"}，大厅 game_counts {item.lobbyGameCounts ?? "无"}，厂商页 game_counts {item.pageGameCounts ?? "无"}。两处计数都保留，不会互相覆盖。</p>
                    )) : null}
                  </div>
                ) : null}
                <p className="mt-2">目录发现 {preview.discovered} · 已开启 {preview.counts.open} · 维护中 {preview.counts.maintenance} · 已关闭 {preview.counts.closed} · 页面未标注 {preview.counts.unknown}</p>
                {preview.discovered === 0 ? null : <p className="mt-1 text-slate-500">维护中和已关闭的游戏会在检查后显示已跳过。检查前，每一行都是未检查，不会显示成进入成功。</p>}
                {preview.diagnostics?.samples?.length ? (
                  <ul className="mt-2 space-y-1 text-xs text-slate-500">
                    {preview.diagnostics.samples.map((item, index) => <li key={`${item.path}-${index}`}>{item.tag} · {item.path} · {item.text}</li>)}
                  </ul>
                ) : null}
                <div className="mt-3">
                  <GameDiscoveryPanel
                    grantId={grant?.id}
                    compact
                    initial={preview.discovery || null}
                    initialGameQuery={gameQuery}
                    initialRequestQuery={requestQuery}
                    onQueryChange={(next) => { setGameQuery(next.games); setRequestQuery(next.requests); }}
                    meta={{ catalogSource: preview.catalogSource, ruleLabel: preview.ruleLabel, ruleConfirmed: preview.ruleConfirmed, scannedAt: preview.scannedAt, startPath, notice: preview.notice }}
                    onCorrect={(gameKey, name) => void correctCard(gameKey, name)}
                  />
                </div>
                {preview.needsHuman ? <p className="mt-2 text-amber-700">遇到验证挑战，请先人工处理，不会自动继续。</p> : null}
              </div>
            ) : <p className="rounded-xl border border-[#e6e9f2] bg-white p-4 text-sm text-slate-600">尚未扫描目录。授权完成后，用顶部的刷新目录读取。</p>
          ) : null}
        </div>
      )}
      {previewNotice ? (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/40 p-4">
          <section role="dialog" aria-modal="true" aria-labelledby="preview-required-title" className="w-full max-w-md rounded-xl border border-[#e6e9f2] bg-white p-5 shadow-xl">
            <p id="preview-required-title" className="text-sm text-slate-700">需要先进行目录预览后才能开始抽查</p>
            <div className="mt-5 flex justify-end">
              <Button type="button" onClick={() => setPreviewNotice(false)}>确认</Button>
            </div>
          </section>
        </div>
      ) : null}
      {confirming ? (
        <SpotCheckDialog
          mode={spotMode}
          perVendor={perVendor}
          launchTimeoutSec={launchTimeoutSec}
          recheckFailed={recheckFailed}
          skipPassed={skipPassed}
          query={spotQuery}
          page={spotPage}
          rows={spotRows}
          total={spotTotal}
          busy={spotBusy}
          error={spotError}
          selectedIds={selectedIds}
          chosen={spotChosen}
          pending={pending === "start"}
          grantId={grant?.id || ""}
          onClose={() => { if (pending === "") setConfirming(false); }}
          onMode={(mode) => setSpotMode(switchSpotMode(mode, selectedIds).mode)}
          onPerVendor={setPerVendor}
          onTimeout={setLaunchTimeoutSec}
          onRecheck={setRecheckFailed}
          onSkip={setSkipPassed}
          onQuery={setSpotQuery}
          selectAll={spotSelectAllGate({ draftQuery: spotQuery, submittedQuery: spotSubmittedQuery, resultQuery: spotResultQuery, total: spotTotal, busy: spotBusy, rowCount: spotRows.length })}
          onSearch={() => {
            if (!grant) return;
            const keyword = spotQuery.trim();
            setSpotSubmittedQuery(keyword);
            setSpotResultQuery(null);
            void loadSpotPage(grant.id, keyword, 1, setSpotBusy, setSpotError, setSpotRows, setSpotTotal, setSpotPage, setSpotResultQuery);
          }}
          onPage={(page) => {
            if (!grant) return;
            setSpotResultQuery(null);
            void loadSpotPage(grant.id, spotSubmittedQuery, page, setSpotBusy, setSpotError, setSpotRows, setSpotTotal, setSpotPage, setSpotResultQuery);
          }}
          onToggle={(game) => {
            setSelectedIds((ids) => toggleSpotGame(ids, game.gameKey));
            setSpotChosen((current) => ({ ...current, [game.gameKey]: game }));
          }}
          onSelectShown={(games) => {
            setSelectedIds((ids) => selectShownGames(ids, games));
            setSpotChosen((current) => ({ ...current, ...Object.fromEntries(games.map((game) => [game.gameKey, game])) }));
          }}
          onClear={() => setSelectedIds(clearSpotGames())}
          onStart={() => void start()}
        />
      ) : null}
    </PageFrame>
  );
}

type SpotSetter<T> = (value: T) => void;

async function loadSpotPage(grantId: string, query: string, page: number, setBusy: SpotSetter<boolean>, setError: SpotSetter<string>, setRows: SpotSetter<SpotGame[]>, setTotal: SpotSetter<number>, setPage: SpotSetter<number>, setResultQuery: SpotSetter<string | null>) {
  setBusy(true);
  setError("");
  try {
    const keyword = query.trim();
    const data = await api<{ total: number; items: Array<{ gameKey: string; name: string; vendor: string; checkResult?: string }> }>("/api/automation/games/discovery", {
      method: "POST",
      body: JSON.stringify({ grantId, section: "games", q: keyword, page, pageSize: 20, status: "" }),
    });
    setRows((data.items || []).map((item) => ({ gameKey: item.gameKey, name: item.name, vendor: item.vendor, checkResult: item.checkResult || "未检查" })));
    setTotal(data.total || 0);
    setPage(page);
    setResultQuery(keyword);
  } catch (err) {
    setError(err instanceof Error ? err.message : "游戏列表没有加载");
  } finally {
    setBusy(false);
  }
}

function SpotCheckDialog(props: {
  mode: SpotMode;
  perVendor: string;
  launchTimeoutSec: string;
  recheckFailed: boolean;
  skipPassed: boolean;
  query: string;
  page: number;
  rows: SpotGame[];
  total: number;
  busy: boolean;
  error: string;
  selectedIds: string[];
  chosen: Record<string, SpotGame>;
  pending: boolean;
  grantId: string;
  onClose: () => void;
  onMode: (mode: SpotMode) => void;
  onPerVendor: (value: string) => void;
  onTimeout: (value: string) => void;
  onRecheck: (value: boolean) => void;
  onSkip: (value: boolean) => void;
  onQuery: (value: string) => void;
  selectAll: { enabled: boolean; tooMany: boolean; stale: boolean; label: string; query: string | null };
  onSearch: () => void;
  onPage: (page: number) => void;
  onToggle: (game: SpotGame) => void;
  onSelectShown: (games: SpotGame[]) => void;
  onClear: () => void;
  onStart: () => void;
}) {
  const selectedCount = spotSelectionCount(props.selectedIds);
  async function selectCurrent() {
    const query = props.selectAll.query;
    if (!props.selectAll.enabled || query === null) return;
    if (!query) {
      props.onSelectShown(props.rows);
      return;
    }
    if (!props.grantId) return;
    try {
      const data = await api<{ text: string }>("/api/automation/games/discovery", {
        method: "POST",
        body: JSON.stringify({ grantId: props.grantId, section: "games", q: query, page: 1, pageSize: 20, status: "", format: "json", scope: "filtered" }),
      });
      const parsed = JSON.parse(data.text) as Array<{ gameKey?: string; name?: string; vendor?: string; checkResult?: string }>;
      props.onSelectShown(parsed.flatMap((item) => item.gameKey ? [{ gameKey: item.gameKey, name: item.name || item.gameKey, vendor: item.vendor || "", checkResult: item.checkResult || "未检查" }] : []));
    } catch {
      props.onSelectShown([]);
    }
  }
  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/40 p-4" onMouseDown={(event) => { if (event.target === event.currentTarget) props.onClose(); }}>
      <section role="dialog" aria-modal="true" aria-labelledby="start-game-check" className="flex h-[min(40rem,90vh)] w-full max-w-2xl flex-col overflow-hidden rounded-xl border border-[#e6e9f2] bg-white p-5 shadow-xl">
        <div className="shrink-0">
          <h2 id="start-game-check" className="text-lg font-semibold text-slate-900">开始抽查</h2>
          <p className="mt-2 text-sm text-slate-600">使用刚才授权的同一个浏览器。点击页面上的游戏卡片进入游戏。这一步不是预览目录。不会用地址跳进游戏，也不会下注、旋转、购买、存款、提款或领取。</p>
        </div>
        <div className="pane-scroll mt-4 min-h-0 flex-1 overflow-y-auto">
        <div className="grid gap-3">
          <Field label="抽查模式">
            <Select value={props.mode} onChange={(event) => props.onMode(event.target.value === "selected" ? "selected" : "vendor")}>
              <option value="vendor">按厂商随机抽查</option>
              <option value="selected">指定游戏抽查</option>
            </Select>
          </Field>
          {props.mode === "vendor" ? (
            <Field label="每个厂商抽查数量">
              <TextInput type="number" min={1} max={100} value={props.perVendor} onChange={(event) => props.onPerVendor(event.target.value)} />
            </Field>
          ) : (
            <div className="grid gap-2">
              <Field label="搜索游戏名称、游戏 ID 或厂商">
                <TextInput value={props.query} placeholder="例如游戏名、2347369 或厂商" onChange={(event) => props.onQuery(event.target.value)} onKeyDown={(event) => { if (event.key === "Enter") props.onSearch(); }} />
              </Field>
              <div className="flex flex-wrap items-center gap-2">
                <Button type="button" variant="secondary" disabled={props.busy} onClick={props.onSearch}>{props.busy ? "正在搜索…" : "搜索"}</Button>
                <Button type="button" variant="secondary" disabled={!props.selectAll.enabled} onClick={() => void selectCurrent()}>{props.selectAll.label}</Button>
                <Button type="button" variant="secondary" disabled={selectedCount === 0} onClick={props.onClear}>取消全部选择</Button>
                <span className="text-sm text-slate-600">已选择 {selectedCount} 款</span>
              </div>
              {props.selectAll.stale ? <p className="text-sm text-slate-500">搜索词已变化，请先点击搜索。全选不会沿用上一次的结果数量。</p> : null}
              {props.selectAll.tooMany ? <p className="text-sm text-amber-700">搜索结果超过 100 款。全选只应覆盖当前结果，请先缩小搜索，或使用「全选本页」留空搜索词后只选当前页。</p> : null}
              {props.error ? <p className="text-sm text-red-600">{props.error}</p> : null}
              <div className="overflow-x-auto rounded-lg border border-slate-200">
                <table className="min-w-full text-left text-sm">
                  <thead className="bg-slate-50 text-slate-500">
                    <tr>
                      <th className="px-3 py-2">选择</th>
                      <th className="px-3 py-2">游戏名称</th>
                      <th className="px-3 py-2">gameId</th>
                      <th className="px-3 py-2">厂商</th>
                      <th className="px-3 py-2">状态</th>
                    </tr>
                  </thead>
                  <tbody>
                    {props.rows.map((game) => (
                      <tr key={game.gameKey} className="border-t border-slate-100">
                        <td className="px-3 py-2"><input type="checkbox" aria-label={`选择 ${game.name}`} checked={props.selectedIds.includes(game.gameKey)} onChange={() => props.onToggle(game)} /></td>
                        <td className="px-3 py-2">{game.name}</td>
                        <td className="px-3 py-2">{game.gameKey}</td>
                        <td className="px-3 py-2">{game.vendor}</td>
                        <td className="px-3 py-2">{game.checkResult || "未检查"}</td>
                      </tr>
                    ))}
                    {props.rows.length === 0 ? <tr><td className="px-3 py-4 text-slate-500" colSpan={5}>{props.busy ? "正在加载游戏…" : "没有匹配的游戏"}</td></tr> : null}
                  </tbody>
                </table>
              </div>
              <Pagination page={props.page} pageSize={20} total={props.total} onPage={props.onPage} />
              {selectedCount > 0 ? (
                <div className="flex flex-wrap gap-2">
                  {props.selectedIds.map((id) => {
                    const game = props.chosen[id];
                    return <button key={id} type="button" className="rounded-full border border-slate-200 px-2 py-1 text-xs text-slate-700" onClick={() => props.onToggle(game || { gameKey: id, name: id, vendor: "" })}>取消 {game ? `${game.name}（${game.gameKey}）` : id}</button>;
                  })}
                </div>
              ) : null}
            </div>
          )}
          <Field label="单款启动超时（秒）">
            <TextInput type="number" min={5} max={120} value={props.launchTimeoutSec} onChange={(event) => props.onTimeout(event.target.value)} />
          </Field>
          <Field label="重新检测已失败的游戏">
            <Select value={props.recheckFailed ? "yes" : "no"} onChange={(event) => props.onRecheck(event.target.value === "yes")}>
              <option value="no">否，跳过已失败</option>
              <option value="yes">是，再测一次</option>
            </Select>
          </Field>
          <Field label="跳过已成功的游戏">
            <Select value={props.skipPassed ? "yes" : "no"} onChange={(event) => props.onSkip(event.target.value === "yes")}>
              <option value="yes">是，跳过已成功</option>
              <option value="no">否，重新检测</option>
            </Select>
          </Field>
        </div>
        </div>
        <div className="mt-5 flex shrink-0 justify-end gap-2">
          <Button type="button" variant="secondary" disabled={props.pending} onClick={props.onClose}>取消</Button>
          <Button type="button" disabled={props.pending || (props.mode === "selected" && !canStartSelectedSpot(props.selectedIds))} onClick={props.onStart}>{props.pending ? "正在提交…" : props.mode === "selected" ? `确认开始（${selectedCount} 款）` : "确认开始"}</Button>
        </div>
      </section>
    </div>
  );
}
