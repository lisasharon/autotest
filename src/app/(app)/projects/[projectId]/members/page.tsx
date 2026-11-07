"use client";

import { PageFrame } from "@/components/page-frame";
import { useParams } from "next/navigation";
import { useEffect, useState } from "react";
import { Alert, Badge, Button, Empty, Field, Panel, Select, TextInput } from "@/components/ui";
import { api } from "@/lib/client";
import { projectRoleLabel } from "@/lib/labels";

type Member = {
  id: string;
  role: keyof typeof projectRoleLabel;
  user: { id: string; email: string; name: string; disabled: boolean };
};

export default function MembersPage() {
  const { projectId } = useParams<{ projectId: string }>();
  const [items, setItems] = useState<Member[]>([]);
  const [email, setEmail] = useState("");
  const [role, setRole] = useState("MEMBER");
  const [error, setError] = useState("");
  const [canManage, setCanManage] = useState(false);

  async function load() {
    const data = await api<{ items: Member[] }>(`/api/projects/${projectId}/members`);
    setItems(data.items);
  }

  useEffect(() => {
    void load().catch((err) => setError(err.message));
    void api<{ role: string }>(`/api/projects/${projectId}`)
      .then((data) => setCanManage(data.role === "PROJECT_ADMIN" || data.role === "PLATFORM_ADMIN"))
      .catch(() => undefined);
  }, [projectId]);

  async function add(event: React.FormEvent) {
    event.preventDefault();
    setError("");
    try {
      await api(`/api/projects/${projectId}/members`, { method: "POST", body: JSON.stringify({ email, role }) });
      setEmail("");
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : "添加失败");
    }
  }

  async function changeRole(userId: string, nextRole: string) {
    setError("");
    try {
      await api(`/api/projects/${projectId}/members/${userId}`, { method: "PATCH", body: JSON.stringify({ role: nextRole }) });
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : "更新失败");
    }
  }

  async function remove(userId: string) {
    if (!window.confirm("确定将该用户移出项目？移出后将不能再访问项目数据。")) return;
    setError("");
    try {
      await api(`/api/projects/${projectId}/members/${userId}`, { method: "DELETE" });
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : "移除失败");
    }
  }

  return (
    <PageFrame>
    <div className="space-y-4">
      {error ? <Alert>{error}</Alert> : null}
      <Panel>
        <table className="w-full text-left text-sm">
          <thead className="text-stone-500"><tr><th className="py-2">姓名</th><th>邮箱</th><th>角色</th><th></th></tr></thead>
          <tbody>
            {items.map((member) => (
              <tr key={member.id} className="border-t border-[#f0e9de]">
                <td className="py-2">{member.user.name}{member.user.disabled ? "（已停用）" : ""}</td>
                <td>{member.user.email}</td>
                <td><Badge value={member.role}>{projectRoleLabel[member.role]}</Badge></td>
                <td className="text-right">
                  {canManage ? (
                    <span className="inline-flex gap-2">
                      <Button variant="ghost" type="button" onClick={() => changeRole(member.user.id, member.role === "PROJECT_ADMIN" ? "MEMBER" : "PROJECT_ADMIN")}>
                        {member.role === "PROJECT_ADMIN" ? "降为成员" : "设为管理员"}
                      </Button>
                      <Button variant="danger" type="button" onClick={() => remove(member.user.id)}>移除</Button>
                    </span>
                  ) : null}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
        {items.length === 0 ? <Empty>暂无成员</Empty> : null}
      </Panel>
      {canManage ? (
        <Panel>
          <h2 className="font-semibold">添加已有账号</h2>
          <p className="mt-1 text-sm text-stone-500">不能在这里注册新用户。如果邮箱不存在，请联系平台管理员创建。</p>
          <form className="mt-4 grid gap-3 md:grid-cols-[1fr_180px_auto]" onSubmit={add}>
            <Field label="邮箱"><TextInput type="email" value={email} onChange={(event) => setEmail(event.target.value)} required /></Field>
            <Field label="角色">
              <Select value={role} onChange={(event) => setRole(event.target.value)}>
                <option value="MEMBER">成员</option>
                <option value="PROJECT_ADMIN">项目管理员</option>
              </Select>
            </Field>
            <div className="flex items-end"><Button type="submit">添加</Button></div>
          </form>
        </Panel>
      ) : <p className="text-sm text-stone-500">只有项目管理员可以调整成员。</p>}
    </div>
    </PageFrame>
  );
}
