"use client";

import { useEffect, useRef, useState, type ReactNode } from "react";
import { Alert, Badge, Button, Field, Pagination, Select, TextInput } from "@/components/ui";
import type { GameListQuery, RequestListQuery } from "@/lib/game-page-state";
import { api } from "@/lib/client";
import { copyText } from "@/lib/copy-text";
import { catalogStatusLabel, formatTime } from "@/lib/labels";
import type { DiscoveryVendor } from "@/lib/game-discovery-view";

type Summary = {
  discovered: number;
  open: number;
  maintenance: number;
  closed: number;
  unknown: number;
  observedRequests: number;
  staticRequests: number;
  pendingHosts: number;
};
type GameItem = {
  id: string;
  name: string;
  gameKey: string;
  vendor: string;
  vendorName?: string;
  catalogStatus: keyof typeof catalogStatusLabel;
  statusBasis: string;
  foundVia: string;
  recognition?: string;
  discoveredAt: string;
  checkResult?: string;
  checkedAt?: string;
  executable: boolean;
  confirmed: boolean;
};
type RequestItem = {
  id: string;
  method: string;
  path: string;
  queryNames: string[];
  resourceType: string;
  purposeLabel: string;
  phase: string;
  groupLabel: string;
  groupNote: string;
  status: number;
  contentType: string;
  durationMs: number;
  pagePath: string;
  host: string;
  firstSeen: string;
  lastSeen: string;
  originClass: string;
  originLabel: string;
  review: string;
  writeNote: string;
};
type Page<T> = { total: number; items: T[] };
export type DiscoveryInitial = { summary: Summary; games: Page<GameItem>; requests: Page<RequestItem>; unclassified?: Page<GameItem>; vendors?: DiscoveryVendor[] } | null;
type Meta = { catalogSource?: string; ruleLabel?: string; ruleConfirmed?: boolean; scannedAt?: string; startPath?: string; notice?: string; environmentName?: string };

const statusOptions = [
  { value: "", label: "全部状态" },
  { value: "OPEN", label: "已开启" },
  { value: "MAINTENANCE", label: "维护中" },
  { value: "CLOSED", label: "已关闭/不可用" },
  { value: "UNKNOWN", label: "页面未标注状态" },
];
const purposeOptions = [
  { value: "", label: "文档导航和接口" },
  { value: "navigation", label: "页面导航" },
  { value: "api", label: "API/XHR/Fetch" },
  { value: "cross", label: "待管理员确认的跨域请求" },
  { value: "other", label: "其他请求" },
  { value: "static", label: "静态资源" },
];
const originOptions = [
  { value: "", label: "全部来源" },
  { value: "OBSERVED", label: "浏览器实际观察到" },
  { value: "INFERRED", label: "静态代码推测" },
  { value: "APPROVED", label: "管理员已批准只读" },
];

const defaultGameQuery: GameListQuery = { page: 1, pageSize: 10, q: "", status: "", vendor: "" };

export function vendorOptionLabel(vendor: DiscoveryVendor) {
  const name = vendor.name.trim();
  if (!name || name === vendor.code) return vendor.code;
  return name;
}

export function ObservedRequests({ count, children }: { count: number; children?: ReactNode }) {
  const [open, setOpen] = useState(false);
  return (
    <div className="rounded-md border border-[#e6e9f2] bg-white p-3 text-sm">
      <div className="flex flex-wrap items-center gap-3">
        <span className="font-medium text-slate-900">观察到的请求</span>
        <span className="text-slate-700">{count}</span>
        {children ? <Button type="button" variant="secondary" onClick={() => setOpen((value) => !value)}>{open ? "收起" : "点击查看"}</Button> : null}
      </div>
      {open && children ? <div className="mt-2 space-y-1 text-xs text-slate-600">{children}</div> : null}
    </div>
  );
}
const defaultRequestQuery: RequestListQuery = { page: 1, pageSize: 10, purpose: "", includeStatic: false, includeSensitive: false, includeMarketing: false, method: "", statusCode: "", host: "", path: "", originClass: "" };

export function GameDiscoveryPanel({
  grantId,
  taskId,
  initial,
  initialGameQuery,
  initialRequestQuery,
  onQueryChange,
  meta,
  compact = false,
  quiet = false,
  detail,
}: {
  grantId?: string;
  taskId?: string;
  initial?: DiscoveryInitial;
  initialGameQuery?: GameListQuery;
  initialRequestQuery?: RequestListQuery;
  onQueryChange?: (next: { games: GameListQuery; requests: RequestListQuery }) => void;
  meta?: Meta;
  onObserve?: (gameKey: string) => void;
  observePending?: boolean;
  onCorrect?: (gameKey: string, name: string) => void;
  compact?: boolean;
  quiet?: boolean;
  detail?: ReactNode;
}) {
  const [summary, setSummary] = useState<Summary | null>(initial?.summary || null);
  const [games, setGames] = useState<Page<GameItem>>(initial?.games || { total: 0, items: [] });
  const [requests, setRequests] = useState<Page<RequestItem>>(initial?.requests || { total: 0, items: [] });
  const [unclassified, setUnclassified] = useState<Page<GameItem>>(initial?.unclassified || { total: 0, items: [] });
  const [gameQuery, setGameQuery] = useState<GameListQuery>(initialGameQuery || defaultGameQuery);
  const [requestQuery, setRequestQuery] = useState<RequestListQuery>(initialRequestQuery || defaultRequestQuery);
  const onQueryChangeRef = useRef(onQueryChange);
  onQueryChangeRef.current = onQueryChange;
  const [selectedRequests, setSelectedRequests] = useState<string[]>([]);
  const [copyMessage, setCopyMessage] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState("");
  const [vendors, setVendors] = useState<DiscoveryVendor[]>(initial?.vendors || []);

  useEffect(() => {
    if (!initial) return;
    setSummary(initial.summary);
    setGames(initial.games);
    setRequests(initial.requests);
    setUnclassified(initial.unclassified || { total: 0, items: [] });
    if (initial.vendors) setVendors(initial.vendors);
    setSelectedRequests([]);
  }, [initial]);

  useEffect(() => {
    onQueryChangeRef.current?.({ games: gameQuery, requests: requestQuery });
  }, [gameQuery, requestQuery]);

  useEffect(() => {
    if (!initial) return;
    const gamesDirty = Boolean(gameQuery.q || gameQuery.status || gameQuery.vendor || gameQuery.page !== 1 || gameQuery.pageSize !== 10);
    const requestsDirty = Boolean(requestQuery.purpose || requestQuery.method || requestQuery.statusCode || requestQuery.host || requestQuery.path || requestQuery.originClass || requestQuery.includeStatic || requestQuery.includeSensitive || requestQuery.includeMarketing || requestQuery.page !== 1);
    if (gamesDirty) void reload("games", gameQuery);
    if (requestsDirty) void reload("requests", requestQuery);
  }, [grantId]);

  useEffect(() => {
    if (initial || !taskId) return;
    void reload("games", gameQuery);
    void reload("requests", requestQuery);
  }, [taskId]);

  async function reload(section: "games" | "requests", query: object) {
    setBusy(section);
    setError("");
    try {
      const data = await api<{ summary: Summary; total: number; items: GameItem[] | RequestItem[]; vendors?: DiscoveryVendor[] }>("/api/automation/games/discovery", {
        method: "POST",
        body: JSON.stringify({ grantId, taskId, section, ...query }),
      });
      setSummary(data.summary);
      if (section === "games") {
        setGames({ total: data.total, items: data.items as GameItem[] });
        if (data.vendors) setVendors(data.vendors);
      }
      else setRequests({ total: data.total, items: data.items as RequestItem[] });
    } catch (err) {
      setError(err instanceof Error ? err.message : "清单没有加载");
    } finally {
      setBusy("");
    }
  }

  async function copy(section: "games" | "requests", scope: "selected" | "filtered" | "all", format: "tsv" | "json") {
    const keys = section === "requests" ? selectedRequests : [];
    if (scope === "selected" && keys.length === 0) return;
    setBusy("copy");
    setCopyMessage("");
    try {
      const query = section === "games" ? gameQuery : requestQuery;
      const data = await api<{ text: string; count: number }>("/api/automation/games/discovery", {
        method: "POST",
        body: JSON.stringify({ grantId, taskId, section, format, scope, keys, ...query }),
      });
      await copyText(data.text);
      setCopyMessage(`已复制 ${data.count} 行${format === "json" ? " JSON" : "，可粘贴到 Excel"}`);
    } catch (err) {
      setCopyMessage(err instanceof Error ? err.message : "复制失败");
    } finally {
      setBusy("");
    }
  }

  function toggle(list: string[], id: string, setList: (value: string[]) => void) {
    setList(list.includes(id) ? list.filter((item) => item !== id) : [...list, id]);
  }

  const showUnclassified = unclassified.total > 0 || unclassified.items.length > 0;
  const showRequests = requests.total > 0 || (summary?.staticRequests || 0) > 0 || (summary?.observedRequests || 0) > 0;
  return (
    <div className="space-y-3">
      {quiet ? null : <div className="grid gap-2 text-sm sm:grid-cols-4 lg:grid-cols-7">
        <Stat label="发现游戏" value={summary?.discovered ?? 0} />
        <Stat label="已开启" value={summary?.open ?? 0} />
        <Stat label="维护中" value={summary?.maintenance ?? 0} />
        <Stat label="关闭" value={summary?.closed ?? 0} />
        <Stat label="页面未标注" value={summary?.unknown ?? 0} />
        <Stat label="静态资源" value={summary?.staticRequests ?? 0} />
        <Stat label="待确认域名" value={summary?.pendingHosts ?? 0} />
      </div>}
      {quiet ? null : <ObservedRequests count={summary?.observedRequests ?? 0}>{detail}</ObservedRequests>}
      {error ? <Alert>{error}</Alert> : null}
      {copyMessage ? <Alert tone={copyMessage.startsWith("已复制") ? "info" : "error"}>{copyMessage}</Alert> : null}
      {quiet ? null : <section className="rounded-lg border border-[#e6e9f2] bg-white p-3">
        <div className="flex flex-wrap items-end gap-2">
          <Field label="厂商">
            <Select fitOptions menuHeightRatio={0.5} value={gameQuery.vendor} onChange={(event) => { const vendor = event.target.value; const next = { ...gameQuery, vendor, page: 1 }; setGameQuery(next); void reload("games", next); }}>
              <option value="">全部厂商</option>
              {vendors.map((vendor) => <option key={vendor.code} value={vendor.code}>{vendorOptionLabel(vendor)}</option>)}
            </Select>
          </Field>
          <Field label="名称 / ID">
            <TextInput value={gameQuery.q} onChange={(event) => setGameQuery({ ...gameQuery, q: event.target.value })} onKeyDown={(event) => { if (event.key === "Enter") void reload("games", { ...gameQuery, page: 1 }); }} />
          </Field>
          <Field label="目录状态">
            <Select fitOptions value={gameQuery.status} onChange={(event) => { const status = event.target.value; const next = { ...gameQuery, status, page: 1 }; setGameQuery(next); void reload("games", next); }}>
              {statusOptions.map((item) => <option key={item.value} value={item.value}>{item.label}</option>)}
            </Select>
          </Field>
          <Field label="每页条数">
            <Select value={String(gameQuery.pageSize)} onChange={(event) => { const pageSize = Number(event.target.value); const next = { ...gameQuery, pageSize, page: 1 }; setGameQuery(next); void reload("games", next); }}>
              <option value="10">10</option>
              <option value="20">20</option>
              <option value="50">50</option>
            </Select>
          </Field>
          <Button type="button" variant="secondary" disabled={busy !== ""} onClick={() => void reload("games", { ...gameQuery, page: 1 })}>筛选</Button>
          <Button type="button" variant="secondary" disabled={busy !== ""} onClick={() => { const next = { page: 1, pageSize: 10, q: "", status: "", vendor: "" }; setGameQuery(next); void reload("games", next); }}>重置</Button>
        </div>
        <div className="mt-3 overflow-x-auto">
          <table className="w-full min-w-[760px] text-left text-sm [&_td]:align-middle [&_th]:align-middle">
            <thead className="text-xs text-slate-400">
              <tr>
                <th className="py-2">游戏名称</th>
                <th>游戏 ID</th>
                <th>厂商</th>
                <th>目录状态</th>
                <th>检查结果</th>
                <th>检查时间</th>
              </tr>
            </thead>
            <tbody>
              {games.items.length === 0 ? <tr><td className="py-3 text-slate-500" colSpan={6}>{(summary?.discovered ?? 0) === 0 ? (meta?.notice || "目录发现失败，未发现游戏入口。") : "这个筛选条件下没有游戏。"}</td></tr> : games.items.map((game) => (
                <tr key={game.id} className="border-t border-[#f1f3f8]">
                  <td className="py-2">{game.name}</td>
                  <td className="font-mono text-xs">{game.gameKey || "无标识"}</td>
                  <td>{vendorOptionLabel({ code: game.vendor, name: game.vendorName || game.vendor })}</td>
                  <td><Badge value={game.catalogStatus}>{catalogStatusLabel[game.catalogStatus]}</Badge></td>
                  <td><Badge value={checkBadge(game.checkResult)}>{game.checkResult || "未检查"}</Badge></td>
                  <td className="text-xs text-slate-500">{game.checkedAt ? formatTime(game.checkedAt) : "—"}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <Pagination align="end" page={gameQuery.page} pageSize={gameQuery.pageSize} total={games.total} onPage={(page) => { const next = { ...gameQuery, page }; setGameQuery(next); void reload("games", next); }} />
      </section>}
      {compact ? null : (
      <>
      {showUnclassified ? <section className="rounded-lg border border-[#e6e9f2] bg-white p-3">
        <h3 className="text-sm font-medium">未分类页面卡片</h3>
        <p className="mt-1 text-xs text-slate-500">支付方式、广告、导航和证据不足的图片不会进入游戏表。这里只说明为什么没有当成游戏。</p>
        <div className="mt-3 overflow-x-auto">
          <table className="w-full min-w-[720px] text-left text-sm [&_td]:align-middle [&_th]:align-middle">
            <thead className="text-xs text-slate-400"><tr><th className="py-2">名称</th><th>分类</th><th>为什么不是游戏</th></tr></thead>
            <tbody>
              {unclassified.items.length === 0 ? <tr><td className="py-3 text-slate-500" colSpan={3}>没有未分类卡片。</td></tr> : unclassified.items.map((item) => (
                <tr key={item.id} className="border-t border-[#f1f3f8]">
                  <td className="py-2">{item.name}</td>
                  <td>{item.foundVia}</td>
                  <td className="text-xs text-slate-600">{item.recognition || item.statusBasis}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section> : null}
      {showRequests ? <details className="rounded-lg border border-[#e6e9f2] bg-white p-3">
        <summary className="cursor-pointer text-sm font-medium">请求清单</summary>
        <p className="mt-2 text-xs text-slate-500">这些请求来自授权浏览器里的目标站点，不是当前平台页面。默认隐藏 CSS、JS、字体、图片和 source map，过滤数量见上方「静态资源」。</p>
        <div className="mt-3 flex flex-wrap items-end gap-2">
          <Field label="用途">
            <Select value={requestQuery.purpose} onChange={(event) => { const purpose = event.target.value; const next = { ...requestQuery, purpose, page: 1 }; setRequestQuery(next); void reload("requests", next); }}>
              {purposeOptions.map((item) => <option key={item.value} value={item.value}>{item.label}</option>)}
            </Select>
          </Field>
          <Field label="来源">
            <Select value={requestQuery.originClass} onChange={(event) => { const originClass = event.target.value; const next = { ...requestQuery, originClass, page: 1 }; setRequestQuery(next); void reload("requests", next); }}>
              {originOptions.map((item) => <option key={item.value} value={item.value}>{item.label}</option>)}
            </Select>
          </Field>
          <Field label="方法">
            <TextInput value={requestQuery.method} placeholder="GET" onChange={(event) => setRequestQuery({ ...requestQuery, method: event.target.value })} />
          </Field>
          <Field label="状态码">
            <TextInput value={requestQuery.statusCode} placeholder="200" onChange={(event) => setRequestQuery({ ...requestQuery, statusCode: event.target.value })} />
          </Field>
          <Field label="域名">
            <TextInput value={requestQuery.host} onChange={(event) => setRequestQuery({ ...requestQuery, host: event.target.value })} />
          </Field>
          <Field label="路径">
            <TextInput value={requestQuery.path} onChange={(event) => setRequestQuery({ ...requestQuery, path: event.target.value })} />
          </Field>
          <Button type="button" variant="secondary" disabled={busy !== ""} onClick={() => { const next = { ...requestQuery, includeStatic: !requestQuery.includeStatic, page: 1 }; setRequestQuery(next); void reload("requests", next); }}>{requestQuery.includeStatic ? "隐藏静态资源" : "显示静态资源"}</Button>
          <Button type="button" variant="secondary" disabled={busy !== ""} onClick={() => { const next = { ...requestQuery, includeSensitive: !requestQuery.includeSensitive, page: 1 }; setRequestQuery(next); void reload("requests", next); }}>{requestQuery.includeSensitive ? "隐藏账户资金摘要" : "显示账户资金摘要"}</Button>
          <Button type="button" variant="secondary" disabled={busy !== ""} onClick={() => { const next = { ...requestQuery, includeMarketing: !requestQuery.includeMarketing, page: 1 }; setRequestQuery(next); void reload("requests", next); }}>{requestQuery.includeMarketing ? "隐藏营销请求" : "显示营销请求"}</Button>
          <Button type="button" variant="secondary" disabled={busy !== ""} onClick={() => void reload("requests", { ...requestQuery, page: 1 })}>筛选</Button>
        </div>
        <p className="mt-2 text-xs text-slate-500">当前筛选 {requests.total} 条。静态资源 {summary?.staticRequests ?? 0} 条已折叠。表格保留文档和接口，来源只作简短说明。</p>
        <div className="mt-2 flex flex-wrap gap-2">
          <Button type="button" variant="secondary" disabled={selectedRequests.length === 0 || busy !== ""} onClick={() => void copy("requests", "selected", "tsv")}>复制选中行</Button>
          <Button type="button" variant="secondary" disabled={requests.total === 0 || busy !== ""} onClick={() => void copy("requests", "filtered", "tsv")}>复制筛选 TSV</Button>
          <Button type="button" variant="secondary" disabled={requests.total === 0 || busy !== ""} onClick={() => void copy("requests", "filtered", "json")}>复制筛选 JSON</Button>
          <Button type="button" variant="secondary" disabled={busy !== ""} onClick={() => void copy("requests", "all", "tsv")}>复制全部请求 TSV</Button>
          <Button type="button" variant="secondary" disabled={busy !== ""} onClick={() => void copy("requests", "all", "json")}>复制全部请求 JSON</Button>
        </div>
        <div className="mt-3 overflow-x-auto">
          <table className="w-full min-w-[980px] text-left text-sm [&_td]:align-middle [&_th]:align-middle">
            <thead className="text-xs text-slate-400">
              <tr>
                <th className="py-2">选择</th>
                <th>方法</th>
                <th>路径</th>
                <th>查询参数</th>
                <th>采集阶段</th>
                <th>状态码</th>
                <th>Content-Type</th>
                <th>耗时</th>
                <th>发起页面</th>
                <th>观察时间</th>
                <th>来源</th>
              </tr>
            </thead>
            <tbody>
              {requests.items.length === 0 ? <tr><td className="py-3 text-slate-500" colSpan={11}>这个筛选条件下没有请求。静态资源已折叠成上面的数量。</td></tr> : requests.items.map((item) => (
                <tr key={item.id} className="border-t border-[#f1f3f8]">
                  <td className="py-2 align-middle"><input type="checkbox" aria-label={`选择 ${item.method} ${item.path}`} checked={selectedRequests.includes(item.id)} onChange={() => toggle(selectedRequests, item.id, setSelectedRequests)} /></td>
                  <td className="align-middle">{item.method || "未访问"}</td>
                  <td className="max-w-56 break-all font-mono text-xs align-middle">{item.path}</td>
                  <td className="break-all text-xs align-middle">{item.queryNames.join("、") || "—"}</td>
                  <td className="text-xs align-middle">{item.phase || "页面加载"}</td>
                  <td className="align-middle">{item.status || "—"}</td>
                  <td className="text-xs align-middle">{item.contentType || "—"}</td>
                  <td className="align-middle">{item.durationMs ? `${item.durationMs} ms` : "—"}</td>
                  <td className="max-w-40 break-all text-xs align-middle">{item.pagePath || "—"}</td>
                  <td className="text-xs text-slate-500 align-middle">{formatTime(item.firstSeen)}{item.lastSeen && item.lastSeen !== item.firstSeen ? ` / ${formatTime(item.lastSeen)}` : ""}</td>
                  <td className="text-xs align-middle">{item.review || "已观察"}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <Pagination align="end" page={requestQuery.page} pageSize={requestQuery.pageSize} total={requests.total} onPage={(page) => { const next = { ...requestQuery, page }; setRequestQuery(next); void reload("requests", next); }} />
      </details> : null}
      </>
      )}
    </div>
  );

}

function checkBadge(label?: string) {
  if (label === "画面已就绪" || label === "进入成功" || label === "启动成功" || label === "入口已打开" || label === "游戏入口已打开") return "PASSED";
  if (label === "进入失败" || label === "加载失败" || label === "定位失败" || label === "没找到卡片" || label === "启动失败") return "FAILED";
  if (label === "加载超时" || label === "超时" || label === "启动超时" || label === "加载中") return "TIMEOUT";
  if (label === "待确认" || label === "待人工确认" || label === "未确认") return "NEEDS_HUMAN";
  if (label?.startsWith("已跳过")) return "SKIPPED";
  if (label === "检查中") return "CHECKING";
  return "UNCHECKED";
}

function Stat({ label, value }: { label: string; value: number }) {
  return <div className="rounded-md bg-[#f6f7fb] px-2 py-2"><div className="text-xs text-slate-500">{label}</div><div className="text-lg font-semibold">{value}</div></div>;
}
