import { beforeEach, describe, expect, it } from "vitest";
import { authenticateWithPassword } from "@/server/credentials";
import { prisma } from "@/lib/prisma";
import { createUser, resetDatabase } from "./helpers";

beforeEach(resetDatabase);

describe("账号密码认证", () => {
  it("正确密码可以登录，数据库不保存明文", async () => {
    const user = await createUser({
      email: "alice@test.local",
      name: "Alice",
      password: "CorrectPass1",
    });
    const stored = await prisma.user.findUniqueOrThrow({ where: { id: user.id } });
    expect(stored.passwordHash).not.toBe("CorrectPass1");
    expect(stored.passwordHash?.startsWith("$2")).toBe(true);
    const result = await authenticateWithPassword("alice@test.local", "CorrectPass1");
    expect(result?.id).toBe(user.id);
  });

  it("错误密码、停用账号和没有密码的账号都拒绝登录", async () => {
    await createUser({ email: "bob@test.local", name: "Bob", password: "CorrectPass1" });
    await createUser({ email: "off@test.local", name: "Off", password: "CorrectPass1", disabled: true });
    await createUser({ email: "sso@test.local", name: "SSO" });
    expect(await authenticateWithPassword("bob@test.local", "WrongPass1")).toBeNull();
    expect(await authenticateWithPassword("off@test.local", "CorrectPass1")).toBeNull();
    expect(await authenticateWithPassword("sso@test.local", "CorrectPass1")).toBeNull();
    expect(await authenticateWithPassword("missing@test.local", "CorrectPass1")).toBeNull();
  });
});
