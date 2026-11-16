"use client";

import Link from "next/link";
import { useEffect, useRef, useState } from "react";
import { GameDiscoveryPanel, vendorOptionLabel, type DiscoveryInitial } from "@/components/game-discovery-panel";
import { PageFrame } from "@/components/page-frame";
import { Alert, Badge, Button, Field, Pagination, Select, TextInput } from "@/components/ui";
import { api } from "@/lib/client";
import { catalogStatusLabel } from "@/lib/labels";
import { describePreviewView } from "@/lib/catalog-snapshot-view";
import { SHELF_SCAN_EXPLANATION, shelfScanLabel } from "@/lib/shelf-scan-view";
import { collectStartBlockers, teachingUiPhase, type TeachingPhase, type TeachingRecordView } from "@/lib/game-rule-state";
import { readGamePageState, writeGamePageState, type GameListQuery, type GamePageTab, type GameTeachingView, type RequestListQuery } from "@/lib/game-page-state";
import { gameIdList, historyReportLabel, type HistoryReportPhase } from "@/lib/game-discovery-view";
import { watchBrowserGrant } from "@/components/browser-grant-status";
import { BROWSER_GRANT_HREF, browserConnectionLabel, browserGrantLabel } from "@/lib/browser-session";
import { canStartSelectedSpot, clearSpotGames, selectShownGames, spotSelectAllGate, spotSelectionCount, switchSpotMode, toggleSpotGame, type SpotGame, type SpotMode } from "@/lib/spot-check-selection";
import type { DiscoveryVendor } from "@/lib/game-discovery-view";

type Project = { id: string; name: string; key: string; isSeed: boolean };
type Environment = { id: string; name: string; host: string; runnable: boolean; reason: string; kind: string; demo: boolean; project: Project };
type RecentTask = { id: string; status: string; startPath: string; createdAt: string; environment: { name: string }; reportPhase?: HistoryReportPhase };

function reportPhaseOf(task: RecentTask): HistoryReportPhase {
  if (task.reportPhase) return task.reportPhase;
  if (task.status === "QUEUED" || task.status === "RUNNING") return "running";
  if (task.status === "PASSED") return "done";
  return "interrupted";
}

function RecentReports({ tasks }: { tasks: RecentTask[] }) {
  if (tasks.length === 0) return <p className="mt-2 text-sm text-slate-500">还没有检查报告。</p>;
  return (
    <ul className="mt-3 space-y-2">
      {tasks.map((task) => {
        const phase = reportPhaseOf(task);
        const badge = phase === "running" ? "RUNNING" : phase === "done" ? "PASSED" : "INTERRUPTED";
        return (
          <li key={task.id} className="flex flex-wrap items-center gap-2">
            <Link className="text-[#4f46e5]" href={`/automation/games/${task.id}`}>查看报告</Link>
            <span className="text-slate-700">{task.environment.name} · {task.startPath}</span>
            <Badge value={badge}>{historyReportLabel[phase]}</Badge>
            <span className="text-xs text-slate-500">{new Date(task.createdAt).toLocaleString()}</span>
          </li>
        );
      })}
    </ul>
  );
}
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

function hasShelfDetail(shelves?: ShelfScan[]) {
  const rows = (shelves || []).filter((item) => item.kind !== "provider");
  return rows.length > 0 || (shelves || []).some((item) => item.kind === "provider" && item.firstPageOnly);
}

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

export default function GameChecksPage() {
  const [restored] = useState(() => readGamePageState());
  const [perVendor, setPerVendor] = useState(restored?.perVendor || "10");
  const [startedId, setStartedId] = useState(restored?.startedId || "");
  const [runningTaskId, setRunningTaskId] = useState("");
  const [catalog, setCatalog] = useState<Catalog | null>(null);
  const [projectId, setProjectId] = useState(restored?.projectId || "");
  const [environmentId, setEnvironmentId] = useState(restored?.environmentId || "");
  const [startPath, setStartPath] = useState(restored?.startPath || "/casino");
  const [ruleState, setRuleState] = useState<TeachingState>({ phase: "none", label: "未示教", reason: "还没有示教记录。", blocker: "", records: [], rule: null });
  const [selectedRecordId, setSelectedRecordId] = useState(restored?.selectedRecordId || "");
  const compareRecordId = restored?.compareRecordId || "";
  const [grant, setGrant] = useState<Grant | null>(null);
  const [session, setSession] = useState<BrowserSession | null>(null);
  const [loginMessage, setLoginMessage] = useState("");
  const [preview, setPreview] = useState<Preview | null>(null);
  const [error, setError] = useState("");
  const [pending, setPending] = useState("");
  const [confirming, setConfirming] = useState(false);
  const [spotHint, setSpotHint] = useState("");
  const [runningNotice, setRunningNotice] = useState(false);
  const [previewNotice, setPreviewNotice] = useState(false);
  const [launchTimeoutSec, setLaunchTimeoutSec] = useState(restored?.launchTimeoutSec || "60");
  const [recheckFailed, setRecheckFailed] = useState(restored?.recheckFailed === true);
  const [skipPassed, setSkipPassed] = useState(restored ? restored.skipPassed : true);
  const [spotMode, setSpotMode] = useState<SpotMode>("vendor");
  const [spotProvider, setSpotProvider] = useState("");
  const [spotProviderCount, setSpotProviderCount] = useState("10");
  const [spotProviders, setSpotProviders] = useState<DiscoveryVendor[]>([]);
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
  const [tab, setTab] = useState<GamePageTab>(restored?.tab === "history" ? "history" : "catalog");
  const [gameQuery, setGameQuery] = useState<GameListQuery>(restored?.gameQuery || { page: 1, pageSize: 10, q: "", status: "", vendor: "" });
  const [requestQuery, setRequestQuery] = useState<RequestListQuery>(restored?.requestQuery || { page: 1, pageSize: 10, purpose: "", includeStatic: false, includeSensitive: false, includeMarketing: false, method: "", statusCode: "", host: "", path: "", originClass: "" });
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
        const data = await api<{ item: Grant | null; session: BrowserSession; preview: (Preview & { startPath?: string }) | null; runningTaskId?: string }>(`/api/automation/games/login?projectId=${projectId}&environmentId=${environmentId}`);
        if (ignore || holdAuthRef.current) return;
        setPollFailed(false);
        setRunningTaskId(data.runningTaskId || "");
        setSession(data.session);
        setGrant(data.item);
        setPreview((current) => {
          if (!data.preview) {
            if (data.item?.id && current?.grantId && current.grantId !== data.item.id) return null;
            return current;
          }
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
    const stop = watchBrowserGrant(() => void load());
    return () => {
      ignore = true;
      stop();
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
  }, [projectId, environmentId]);

  useEffect(() => {
    const tabName = new URLSearchParams(window.location.search).get("tab");
    if (tabName === "history") setTab("history");
    else if (tabName === "catalog" || tabName === "check" || tabName === "rules") setTab("catalog");
  }, []);

  useEffect(() => {
    if (!session || teaching !== "observing") return;
    if (session.grant === "AUTHORIZED" && session.connection === "owned") return;
    setTeaching("idle");
  }, [session, teaching]);

  useEffect(() => {
    writeGamePageState({ projectId, environmentId, startPath, tab, perVendor, launchTimeoutSec, recheckFailed, skipPassed, startedId, selectedRecordId, compareRecordId, teaching, gameQuery, requestQuery });
  }, [projectId, environmentId, startPath, tab, perVendor, launchTimeoutSec, recheckFailed, skipPassed, startedId, selectedRecordId, compareRecordId, teaching, gameQuery, requestQuery]);

  function forgetScope(holdAuth: boolean) {
    holdAuthRef.current = holdAuth;
    setPreview(null);
    setStartedId("");
    setRunningTaskId("");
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
    setPreview((current) => (current ? { ...current, integrity: null, viewKind: "scanning" } : current));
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
  useEffect(() => {
    if (!confirming || (spotMode !== "one-vendor" && spotMode !== "vendor") || !grant?.id) return;
    let ignore = false;
    void api<{ vendors?: DiscoveryVendor[] }>("/api/automation/games/discovery", {
      method: "POST",
      body: JSON.stringify({ grantId: grant.id, section: "games", q: "", page: 1, pageSize: 20, status: "", vendor: "" }),
    }).then((data) => {
      if (!ignore) setSpotProviders((data.vendors || []).flatMap((item) => item?.code ? [item] : []));
    }).catch(() => {
      if (!ignore) setSpotProviders([]);
    });
    return () => { ignore = true; };
  }, [confirming, spotMode, grant?.id]);

  function openBlockers() {
    return blockers.filter((item) => !(pending === "start" && item.text === "正在处理上一步"));
  }

  function requestSpotCheck() {
    if (!previewView.asCurrent) {
      setConfirming(false);
      setPreviewNotice(true);
      return;
    }
    const blocking = openBlockers();
    if (blocking.length > 0) {
      setConfirming(false);
      const text = blocking[0]?.text;
      if (!text) {
        setPreviewNotice(true);
        return;
      }
      setSpotHint(text);
      return;
    }
    setSpotHint("");
    if (pending === "start") setPending("");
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

  function showRunningCheck() {
    setConfirming(false);
    setSpotHint("");
    setRunningNotice(true);
  }

  async function start() {
    if (!grant || grant.status !== "AUTHORIZED" || !previewView.asCurrent) return;
    if (pending && pending !== "start") return;
    if (spotMode === "selected" && !canStartSelectedSpot(selectedIds)) return;
    const providerCount = Math.max(1, Math.min(100, Number(spotProviderCount) || 10));
    if (spotMode === "one-vendor" && !spotProvider) return;
    if (spotMode === "vendor" && preview?.integrity && preview.integrity.complete === false) {
      setError(preview.integrity.label || "目录不完整，不能开始全量检查。指定厂商或指定游戏仍可抽查。");
      return;
    }
    if (runningTaskId) {
      showRunningCheck();
      return;
    }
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
            : spotMode === "one-vendor"
              ? { mode: "one-vendor", provider: spotProvider, perVendor: providerCount }
              : { mode: "vendor", perVendor: Math.max(1, Math.min(100, Number(perVendor) || 10)) }),
        }),
      });
      setConfirming(false);
      setStartedId(created.item.id);
      setRunningTaskId(created.item.id);
      setLoginMessage(spotMode === "selected"
        ? `抽查已开始。这次只检查选中的 ${selectedCount} 款，不会混入随机游戏。`
        : spotMode === "one-vendor"
          ? `抽查已开始。请看授权浏览器：它会先打开全部厂商列表，点开 ${spotProvider}，再随机抽查 ${providerCount} 款。`
          : "抽查已开始。请看授权浏览器：它会先进入娱乐场大厅，点厂商的「查看全部」，再按全部厂商列表点击游戏卡片。");
    } catch (err) {
      const message = err instanceof Error ? err.message : "任务没有创建";
      if (message.includes("进行中的游戏检查")) showRunningCheck();
      else setError(message);
    } finally {
      setPending("");
    }
  }

  const auth = browserGrantLabel({ pollFailed, grantStatus: grant?.status, sessionGrant: session?.grant, loginWaitTimedOut: session?.loginWaitTimedOut });
  const connection = browserConnectionLabel({ pollFailed, connection: session?.connection });
  const catalogReady = !pollFailed && previewView.asCurrent && preview?.integrity?.complete !== false;
  const previewLabel = pending === "preview" ? "正在读取目录" : catalogReady ? "已刷新目录" : "刷新目录";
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
              <dl className="grid flex-1 gap-3 text-sm sm:grid-cols-2 xl:grid-cols-5">
                <div><dt className="text-xs text-slate-500">环境</dt><dd>{environment ? environment.name : "未选择"}</dd></div>
                <div>
                  <dt className="text-xs text-slate-500">授权状态</dt>
                  <dd className="mt-1 flex flex-wrap items-center gap-2">
                    <Badge value={auth.code}>{auth.text}</Badge>
                    {pollFailed ? null : session?.boundTaskId ? <span className="text-xs text-slate-500">检查进行中，授权会顺延</span> : session?.remainingMs != null ? <span className="text-xs text-slate-500">未操作剩余 {Math.ceil(session.remainingMs / 60000)} 分钟</span> : null}
                    <Link href={BROWSER_GRANT_HREF} className="text-xs text-[#4f46e5]">{auth.code === "AUTHORIZED" && session?.connection === "owned" ? "授权浏览器" : "去授权浏览器"}</Link>
                  </dd>
                </div>
                <div>
                  <dt className="text-xs text-slate-500">连接状态</dt>
                  <dd className="mt-1"><Badge value={connection.code}>{connection.text}</Badge></dd>
                </div>
                <div><dt className="text-xs text-slate-500">目录</dt><dd>{pollFailed ? "状态未知/正在重连" : previewView.label || (preview ? `${preview.discovered} 个` : "尚未扫描")}</dd></div>
                <div><dt className="text-xs text-slate-500">规则版本</dt><dd>{ruleState.rule ? `v${ruleState.rule.version}` : "未确认"}</dd></div>
              </dl>
              <div className="flex flex-wrap items-center justify-end gap-2">
                {grant?.status === "AUTHORIZED" ? <Button type="button" variant="secondary" className="min-w-[8.5rem]" disabled={pending === "preview"} onClick={() => void loadPreview()}>{previewLabel}</Button> : null}
                {environment ? <Button type="button" onClick={requestSpotCheck}>开始抽查进入</Button> : null}
              </div>
            </div>
            {runningTaskId && !pollFailed ? <p className="mt-3 text-sm text-slate-700">授权浏览器正在按厂商点击游戏卡片。进度和结果在 <Link href={`/automation/games/${runningTaskId}`} className="text-[#4f46e5] underline">抽查报告</Link>。</p> : null}
            {previewView.label ? <p className="mt-3 text-sm text-slate-700">{previewView.label}{previewView.kind !== "reconnecting" && previewView.kind !== "scanning" && preview?.finishedAt ? ` · ${new Date(preview.finishedAt).toLocaleString()}` : ""}{previewView.kind !== "reconnecting" && previewView.kind !== "scanning" && preview?.version ? ` · 版本 ${preview.version}` : ""}{previewView.kind !== "reconnecting" && previewView.kind !== "scanning" && preview?.snapshotSource ? ` · 来源 ${preview.snapshotSource}` : ""}</p> : null}
            {pending !== "preview" && previewView.kind !== "scanning" && preview?.integrity && preview.integrity.complete === false ? <p className="mt-3 text-sm text-amber-800">{preview.integrity.label} 指定厂商或指定游戏仍可抽查。</p> : null}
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
            {environment && !environment.runnable ? <p className="md:col-span-3 text-sm text-amber-700">{environment.reason}</p> : null}
            {environment?.runnable && environment.demo ? <p className="md:col-span-3 text-sm text-emerald-700">本地 Mock，可以验证流程。</p> : null}
          </section>
          <div className="flex flex-wrap gap-2 border-b border-[#e6e9f2]">
            {(["catalog", "history"] as const).map((item) => (
              <button
                key={item}
                type="button"
                className={`border-b-2 px-3 py-2 text-sm ${tab === item ? "border-[#0e6b4f] font-medium text-slate-900" : "border-transparent text-slate-500"}`}
                onClick={() => {
                  setTab(item);
                  if (item === "history") {
                    const query = projectId ? `?catalog=1&projectId=${projectId}` : "?catalog=1";
                    void api<Catalog>(`/api/automation/games${query}`).then(setCatalog).catch((err) => setError(err instanceof Error ? err.message : "历史报告没有刷新"));
                  }
                }}
              >
                {item === "catalog" ? "游戏目录" : "历史报告"}
              </button>
            ))}
          </div>
          {tab === "history" ? (
            <section className="rounded-xl border border-[#e6e9f2] bg-white p-4 text-sm">
              <h2 className="font-medium text-slate-900">历史报告</h2>
              <RecentReports tasks={catalog.recent || []} />
            </section>
          ) : null}
          {tab === "catalog" ? (
            pollFailed || previewView.kind === "scanning" || previewView.kind === "failed" ? (
              <p className="rounded-xl border border-[#e6e9f2] bg-white p-4 text-sm text-slate-700">{previewView.label || "扫描失败"}</p>
            ) : showPreview && preview ? (
              <div className="rounded-lg bg-[#f6f7fb] p-3 text-sm">
                {previewView.kind === "failed-old" ? <p className="mb-3 text-amber-800">本次预览失败，以下为旧快照{preview.finishedAt ? ` · ${new Date(preview.finishedAt).toLocaleString()}` : ""}</p> : null}
                <div>
                  <GameDiscoveryPanel
                    grantId={grant?.id}
                    compact
                    initial={preview.discovery || null}
                    initialGameQuery={gameQuery}
                    initialRequestQuery={requestQuery}
                    onQueryChange={(next) => { setGameQuery(next.games); setRequestQuery(next.requests); }}
                    meta={{ catalogSource: preview.catalogSource, ruleLabel: preview.ruleLabel, ruleConfirmed: preview.ruleConfirmed, scannedAt: preview.scannedAt, startPath, notice: preview.notice }}
                    detail={preview.integrity || preview.shelves?.length ? (
                      <>
                        {preview.integrity ? <p>预期 totalRecord {preview.integrity.expectedTotal ?? "无"} · 已收到 {preview.integrity.receivedPages}{preview.integrity.expectedPages != null ? `/${preview.integrity.expectedPages}` : ""} 页 · 已收集 {preview.integrity.collected} 条 · 去重 {preview.integrity.unique} · 缺少 {preview.integrity.missingPages.length ? preview.integrity.missingPages.join("、") : "无"} 页</p> : null}
                        <p>本次候选 {preview.counts.open + preview.counts.unknown} 个，维护中和关闭的会跳过。开始后串行打开，一次只进一款。不会下注、旋转、购买、存款、提款或领取活动。</p>
                        <ShelfScanNote shelves={preview.shelves} />
                        {preview.integrity?.investigations.length ? preview.integrity.investigations.map((item) => (
                          <p key={item.providerCode}>{item.providerCode} 待调查：厂商页 totalRecord {item.totalRecord ?? "无"}，大厅 game_counts {item.lobbyGameCounts ?? "无"}，厂商页 game_counts {item.pageGameCounts ?? "无"}。两处计数都保留，不会互相覆盖。</p>
                        )) : null}
                      </>
                    ) : null}
                    onCorrect={(gameKey, name) => void correctCard(gameKey, name)}
                  />
                </div>
                {preview.needsHuman ? <p className="mt-2 text-amber-700">遇到验证挑战，请先人工处理，不会自动继续。</p> : null}
              </div>
            ) : <p className="rounded-xl border border-[#e6e9f2] bg-white p-4 text-sm text-slate-600">尚未扫描目录。授权完成后，用顶部的刷新目录读取。</p>
          ) : null}
        </div>
      )}
      {runningNotice ? (
        <div className="fixed inset-0 z-[60] flex items-center justify-center bg-slate-950/40 p-4">
          <section role="dialog" aria-modal="true" aria-labelledby="running-check-title" className="w-full max-w-md rounded-xl border border-[#e6e9f2] bg-white p-5 shadow-xl">
            <p id="running-check-title" className="text-sm text-slate-700">当前正在进行抽查。</p>
            <div className="mt-5 flex justify-end">
              <Button type="button" onClick={() => setRunningNotice(false)}>确认</Button>
            </div>
          </section>
        </div>
      ) : null}
      {previewNotice ? (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/40 p-4">
          <section role="dialog" aria-modal="true" aria-labelledby="preview-required-title" className="w-full max-w-md rounded-xl border border-[#e6e9f2] bg-white p-5 shadow-xl">
            <p id="preview-required-title" className="text-sm text-slate-700">需要先刷新目录后才能开始抽查</p>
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
          provider={spotProvider}
          providerCount={spotProviderCount}
          providers={spotProviders}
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
          onProvider={setSpotProvider}
          onProviderCount={setSpotProviderCount}
          onTimeout={setLaunchTimeoutSec}
          onRecheck={setRecheckFailed}
          onSkip={setSkipPassed}
          onQuery={setSpotQuery}
          submittedQuery={spotSubmittedQuery}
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

function VendorGameTable({ grantId, provider }: { grantId: string; provider: string }) {
  const [total, setTotal] = useState(0);
  const [rows, setRows] = useState<Array<{ gameKey: string; name: string; catalogStatus: keyof typeof catalogStatusLabel }>>([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  useEffect(() => {
    if (!grantId || !provider) return;
    let ignore = false;
    setBusy(true);
    setError("");
    setRows([]);
    setTotal(0);
    void (async () => {
      const collected: Array<{ gameKey: string; name: string; catalogStatus: keyof typeof catalogStatusLabel }> = [];
      let seen = 0;
      let page = 1;
      while (!ignore && page <= 40) {
        const data = await api<{ total: number; items: Array<{ gameKey: string; name: string; catalogStatus: keyof typeof catalogStatusLabel }> }>("/api/automation/games/discovery", {
          method: "POST",
          body: JSON.stringify({ grantId, section: "games", q: "", page, pageSize: 50, status: "", vendor: provider }),
        });
        if (ignore) return;
        seen = data.total || 0;
        collected.push(...(data.items || []));
        if (!data.items?.length || collected.length >= seen) break;
        page += 1;
      }
      if (ignore) return;
      setRows(collected);
      setTotal(seen);
    })().catch((err: unknown) => {
      if (!ignore) setError(err instanceof Error ? err.message : "这个厂商的游戏没有加载");
    }).finally(() => {
      if (!ignore) setBusy(false);
    });
    return () => { ignore = true; };
  }, [grantId, provider]);
  return (
    <div className="sm:col-span-2">
      <p className="text-sm text-slate-700">{busy ? "正在读取这个厂商的游戏…" : `这个厂商共 ${total} 款`}</p>
      {error ? <p className="mt-1 text-sm text-red-600">{error}</p> : null}
      <div className="mt-2 max-h-64 overflow-auto rounded-lg border border-slate-200">
        <table className="min-w-full text-left text-sm">
          <thead className="sticky top-0 bg-slate-50 text-slate-500">
            <tr>
              <th className="px-3 py-2">游戏名称</th>
              <th className="px-3 py-2">游戏 ID</th>
              <th className="px-3 py-2">目录状态</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((game) => (
              <tr key={game.gameKey} className="border-t border-slate-100">
                <td className="px-3 py-2">{game.name}</td>
                <td className="px-3 py-2">{game.gameKey}</td>
                <td className="px-3 py-2">{catalogStatusLabel[game.catalogStatus] || game.catalogStatus}</td>
              </tr>
            ))}
            {rows.length === 0 ? <tr><td className="px-3 py-4 text-slate-500" colSpan={3}>{busy ? "正在加载…" : "这个厂商没有游戏"}</td></tr> : null}
          </tbody>
        </table>
      </div>
    </div>
  );
}

function SpotCheckDialog(props: {
  mode: SpotMode;
  perVendor: string;
  provider: string;
  providerCount: string;
  providers: DiscoveryVendor[];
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
  onProvider: (value: string) => void;
  onProviderCount: (value: string) => void;
  onTimeout: (value: string) => void;
  onRecheck: (value: boolean) => void;
  onSkip: (value: boolean) => void;
  onQuery: (value: string) => void;
  submittedQuery: string;
  selectAll: { enabled: boolean; tooMany: boolean; stale: boolean; label: string; query: string | null };
  onSearch: () => void;
  onPage: (page: number) => void;
  onToggle: (game: SpotGame) => void;
  onSelectShown: (games: SpotGame[]) => void;
  onClear: () => void;
  onStart: () => void;
}) {
  const selectedCount = spotSelectionCount(props.selectedIds);
  const listedIds = gameIdList(props.submittedQuery);
  const missingIds = listedIds ? listedIds.filter((id) => !props.rows.some((game) => game.gameKey === id)) : [];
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
      <section role="dialog" aria-modal="true" aria-labelledby="start-game-check" className="flex h-[min(40rem,90vh)] w-[80%] flex-col overflow-hidden rounded-xl border border-[#e6e9f2] bg-white p-5 shadow-xl">
        <div className="shrink-0">
          <h2 id="start-game-check" className="text-lg font-semibold text-slate-900">开始抽查</h2>
          <p className="mt-2 text-sm text-slate-600">使用刚才授权的同一个浏览器。点击页面上的游戏卡片进入游戏。这一步不是预览目录。不会用地址跳进游戏，也不会下注、旋转、购买、存款、提款或领取。</p>
        </div>
        <div className="pane-scroll mt-4 min-h-0 flex-1 overflow-y-auto">
        <div className="grid gap-3">
          <Field label="抽查模式">
            <Select value={props.mode} onChange={(event) => {
              const value = event.target.value;
              props.onMode(value === "selected" ? "selected" : value === "one-vendor" ? "one-vendor" : "vendor");
            }}>
              <option value="vendor">按厂商随机抽查</option>
              <option value="one-vendor">指定厂商抽查</option>
              <option value="selected">指定游戏抽查</option>
            </Select>
          </Field>
          {props.mode === "vendor" ? (
            <div className="grid gap-3">
              <p className="text-sm text-slate-700">厂商总数 {props.providers.length}</p>
              {props.providers.length ? (
                <div className="max-h-48 overflow-y-auto rounded-md border border-[#e6e9f2] bg-[#f8f9fc] p-3">
                  <ul className="flex flex-wrap gap-2">
                    {props.providers.map((vendor) => (
                      <li key={vendor.code} className="max-w-full break-words rounded-md border border-[#d9d0c2] bg-white px-2 py-1 text-sm text-slate-800">
                        {vendorOptionLabel(vendor)}
                      </li>
                    ))}
                  </ul>
                </div>
              ) : (
                <p className="text-sm text-slate-500">正在读取厂商列表…</p>
              )}
              <Field label="每个厂商抽查数量">
                <TextInput type="number" min={1} max={100} value={props.perVendor} onChange={(event) => props.onPerVendor(event.target.value)} />
              </Field>
              <p className="text-sm text-slate-600">授权浏览器会按这份厂商列表逐个点开，每个厂商随机抽查上面填的数量。</p>
            </div>
          ) : props.mode === "one-vendor" ? (
            <div className="grid gap-3 sm:grid-cols-2">
              <Field label="厂商">
                <Select menuHeightRatio={0.5} value={props.provider} onChange={(event) => props.onProvider(event.target.value)}>
                  <option value="">{props.providers.length ? "请选择厂商" : "当前目录里没有厂商"}</option>
                  {props.providers.map((vendor) => <option key={vendor.code} value={vendor.code}>{vendorOptionLabel(vendor)}</option>)}
                </Select>
              </Field>
              <Field label="抽查数量">
                <TextInput type="number" min={1} max={100} value={props.providerCount} onChange={(event) => props.onProviderCount(event.target.value)} />
              </Field>
              <p className="sm:col-span-2 text-sm text-slate-600">授权浏览器会先打开全部厂商列表，点开这个厂商，再随机抽查这么多款。不够就全部点击。</p>
              {props.provider ? <VendorGameTable key={props.provider} grantId={props.grantId} provider={props.provider} /> : null}
            </div>
          ) : (
            <div className="grid gap-2">
              <Field label="搜索游戏名称、游戏 ID 或厂商">
                <TextInput value={props.query} placeholder="多个游戏 ID 用空格、逗号或换行分开，例如 2347369,2347518" onChange={(event) => props.onQuery(event.target.value)} onKeyDown={(event) => { if (event.key === "Enter") props.onSearch(); }} />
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
              {listedIds ? <p className="text-sm text-slate-600">按 {listedIds.length} 个游戏 ID 搜索，找到 {props.rows.length} 款。{missingIds.length > 0 ? `没有找到：${missingIds.join("、")}` : ""}</p> : <Pagination page={props.page} pageSize={20} total={props.total} onPage={props.onPage} />}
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
          <Button type="button" disabled={props.pending || (props.mode === "selected" && !canStartSelectedSpot(props.selectedIds)) || (props.mode === "one-vendor" && !props.provider)} onClick={props.onStart}>{props.pending ? "正在提交…" : props.mode === "selected" ? `确认开始（${selectedCount} 款）` : props.mode === "one-vendor" ? `确认开始（${vendorOptionLabel(props.providers.find((item) => item.code === props.provider) || { code: props.provider, name: props.provider })} ${Math.max(1, Math.min(100, Number(props.providerCount) || 10))} 款）` : "确认开始"}</Button>
        </div>
      </section>
    </div>
  );
}
