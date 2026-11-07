"use client";

import { useEffect, useState } from "react";
import { PageFrame } from "@/components/page-frame";
import { Alert, Badge, Button, Empty, Field, Pagination, Panel, Select, TextInput } from "@/components/ui";
import { api } from "@/lib/client";
import { formatTime, platformRoleLabel } from "@/lib/labels";

type UserItem = {
  id: string;
  email: string;
  name: string;
  platformRole: keyof typeof platformRoleLabel;
  disabled: boolean;
  isSeed: boolean;
  createdAt: string;
};

function EyeIcon() {
  return (
    <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" aria-hidden="true">
      <path d="M2 12s3.5-6 10-6 10 6 10 6-3.5 6-10 6S2 12 2 12Z" />
      <circle cx="12" cy="12" r="3" />
    </svg>
  );
}

function EyeOffIcon() {
  return (
    <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" aria-hidden="true">
      <path d="M3 3l18 18" />
      <path d="M10.6 10.6A3 3 0 0 0 12 15a3 3 0 0 0 2.4-4.4" />
      <path d="M9.9 5.2A10.8 10.8 0 0 1 12 5c6.5 0 10 7 10 7a18.4 18.4 0 0 1-3.2 4.2" />
      <path d="M6.1 6.1C3.8 7.8 2 12 2 12s3.5 6 10 6c1.6 0 3-.4 4.2-1" />
    </svg>
  );
}

export default function UsersPage() {
  const [items, setItems] = useState<UserItem[]>([]);
  const [total, setTotal] = useState(0);
  const [page, setPage] = useState(1);
  const [q, setQ] = useState("");
  const [error, setError] = useState("");
  const [form, setForm] = useState({ email: "", name: "", password: "", platformRole: "USER" });
  const [editing, setEditing] = useState<UserItem | null>(null);
  const [draft, setDraft] = useState({ platformRole: "USER", disabled: false, password: "" });
  const [showPassword, setShowPassword] = useState(false);
  const [dialogError, setDialogError] = useState("");
  const [saving, setSaving] = useState(false);

  async function load(nextPage = page, nextQ = q) {
    const data = await api<{ items: UserItem[]; total: number }>(`/api/admin/users?q=${encodeURIComponent(nextQ)}&page=${nextPage}`);
    setItems(data.items);
    setTotal(data.total);
  }

  useEffect(() => {
    void load(1, "").catch((err) => setError(err.message));
  }, []);

  useEffect(() => {
    if (!editing) return;
    function onKey(event: KeyboardEvent) {
      if (event.key === "Escape") setEditing(null);
    }
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [editing]);

  function openEditor(user: UserItem) {
    setEditing(user);
    setDraft({ platformRole: user.platformRole, disabled: user.disabled, password: "" });
    setShowPassword(false);
    setDialogError("");
  }

  async function create(event: React.FormEvent) {
    event.preventDefault();
    setError("");
    try {
      await api("/api/admin/users", { method: "POST", body: JSON.stringify(form) });
      setForm({ email: "", name: "", password: "", platformRole: "USER" });
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : "创建失败");
    }
  }

  async function saveEditor(event: React.FormEvent) {
    event.preventDefault();
    if (!editing) return;
    setDialogError("");
    setSaving(true);
    const body: Record<string, unknown> = { platformRole: draft.platformRole, disabled: draft.disabled };
    if (draft.password.trim()) body.password = draft.password;
    try {
      await api(`/api/admin/users/${editing.id}`, { method: "PATCH", body: JSON.stringify(body) });
      setEditing(null);
      await load();
    } catch (err) {
      setDialogError(err instanceof Error ? err.message : "更新失败");
    } finally {
      setSaving(false);
    }
  }

  return (
    <PageFrame
      header={(
        <>
          <div>
            <h1 className="text-2xl font-semibold">用户管理</h1>
            <p className="mt-1 text-sm text-stone-600">账号由平台管理员创建。这里不会开放公开注册。</p>
          </div>
          {error ? <Alert>{error}</Alert> : null}
          <form className="flex gap-2" onSubmit={(event) => { event.preventDefault(); setPage(1); void load(1, q).catch((err) => setError(err.message)); }}>
            <TextInput placeholder="搜索姓名或邮箱" value={q} onChange={(event) => setQ(event.target.value)} />
            <Button variant="secondary" type="submit">搜索</Button>
          </form>
        </>
      )}
    >
      <Panel>
        {items.length === 0 ? <Empty>没有用户。</Empty> : (
          <table className="w-full text-left text-sm">
            <thead className="text-stone-500"><tr><th className="py-2">姓名</th><th>邮箱</th><th>角色</th><th>状态</th><th>创建时间</th><th>操作</th></tr></thead>
            <tbody>
              {items.map((user) => (
                <tr key={user.id} className="border-t border-[#f0e9de]">
                  <td className="py-3">{user.name}{user.isSeed ? "（Seed）" : ""}</td>
                  <td>{user.email}</td>
                  <td><Badge value={user.platformRole}>{platformRoleLabel[user.platformRole]}</Badge></td>
                  <td>{user.disabled ? "已停用" : "可用"}</td>
                  <td>{formatTime(user.createdAt)}</td>
                  <td className="py-3">
                    <Button variant="secondary" type="button" onClick={() => openEditor(user)}>管理</Button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
        <Pagination page={page} pageSize={20} total={total} onPage={(next) => { setPage(next); void load(next).catch((err) => setError(err.message)); }} />
      </Panel>
      <Panel>
        <h2 className="font-semibold">创建账号</h2>
        <form className="mt-4 grid gap-3 md:grid-cols-2" onSubmit={create}>
          <Field label="姓名"><TextInput value={form.name} onChange={(event) => setForm({ ...form, name: event.target.value })} required /></Field>
          <Field label="邮箱"><TextInput type="email" value={form.email} onChange={(event) => setForm({ ...form, email: event.target.value })} required /></Field>
          <Field label="初始密码"><TextInput type="password" value={form.password} onChange={(event) => setForm({ ...form, password: event.target.value })} required /></Field>
          <Field label="平台角色">
            <Select value={form.platformRole} onChange={(event) => setForm({ ...form, platformRole: event.target.value })}>
              <option value="USER">普通用户</option>
              <option value="PLATFORM_ADMIN">平台管理员</option>
            </Select>
          </Field>
          <div className="md:col-span-2"><Button type="submit">创建</Button></div>
        </form>
      </Panel>
      {editing ? (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-4" onClick={() => setEditing(null)}>
          <div
            role="dialog"
            aria-modal="true"
            aria-labelledby="user-edit-title"
            className="w-full max-w-md rounded-xl border border-[#e4dccf] bg-white p-5 shadow-lg"
            onClick={(event) => event.stopPropagation()}
          >
            <h2 id="user-edit-title" className="text-lg font-semibold">管理账号</h2>
            <p className="mt-1 text-sm text-stone-600">{editing.name} · {editing.email}</p>
            <form className="mt-4 space-y-3" onSubmit={saveEditor}>
              {dialogError ? <Alert>{dialogError}</Alert> : null}
              <Field label="平台角色">
                <Select value={draft.platformRole} onChange={(event) => setDraft({ ...draft, platformRole: event.target.value })}>
                  <option value="USER">普通用户</option>
                  <option value="PLATFORM_ADMIN">平台管理员</option>
                </Select>
              </Field>
              <Field label="账号状态">
                <Select value={draft.disabled ? "disabled" : "active"} onChange={(event) => setDraft({ ...draft, disabled: event.target.value === "disabled" })}>
                  <option value="active">可用</option>
                  <option value="disabled">停用</option>
                </Select>
              </Field>
              <Field label="重置密码">
                <div className="relative">
                  <TextInput
                    autoComplete="new-password"
                    className="pr-10"
                    placeholder="留空则不修改"
                    type={showPassword ? "text" : "password"}
                    value={draft.password}
                    onChange={(event) => setDraft({ ...draft, password: event.target.value })}
                  />
                  <button
                    type="button"
                    className="absolute inset-y-0 right-0 flex w-10 items-center justify-center text-stone-500 hover:text-stone-800"
                    aria-label={showPassword ? "隐藏密码" : "显示密码"}
                    aria-pressed={showPassword}
                    onMouseDown={(event) => event.preventDefault()}
                    onClick={() => setShowPassword((value) => !value)}
                  >
                    {showPassword ? <EyeOffIcon /> : <EyeIcon />}
                  </button>
                </div>
                <p className="mt-1 text-xs text-stone-500">至少 10 位，并且同时包含字母和数字。</p>
              </Field>
              <div className="flex justify-end gap-2 pt-1">
                <Button variant="secondary" type="button" onClick={() => setEditing(null)}>取消</Button>
                <Button disabled={saving} type="submit">{saving ? "保存中…" : "保存"}</Button>
              </div>
            </form>
          </div>
        </div>
      ) : null}
    </PageFrame>
  );
}
