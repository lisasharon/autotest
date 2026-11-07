"use client";

import { signIn } from "next-auth/react";
import { useRouter, useSearchParams } from "next/navigation";
import { Suspense, useEffect, useState } from "react";
import { Alert, Button, Field, TextInput } from "@/components/ui";

function LoginForm() {
  const router = useRouter();
  const params = useSearchParams();
  const callback = params.get("callbackUrl") || "/";
  const safeCallback = callback.startsWith("/") && !callback.startsWith("//") ? callback : "/";
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [error, setError] = useState(params.get("error") ? "登录失败。SSO 账号需要管理员预先开通。" : "");
  const [pending, setPending] = useState(false);
  const [oidc, setOidc] = useState(false);
  const [showPassword, setShowPassword] = useState(false);

  useEffect(() => {
    void fetch("/api/auth/providers")
      .then((response) => response.json())
      .then((data) => setOidc(Boolean(data?.["company-oidc"])))
      .catch(() => setOidc(false));
  }, []);

  async function onSubmit(event: React.FormEvent) {
    event.preventDefault();
    setError("");
    if (!email.trim() || !password) {
      setError("请填写邮箱和密码");
      return;
    }
    setPending(true);
    const result = await signIn("credentials", { email: email.trim(), password, redirect: false, callbackUrl: safeCallback });
    setPending(false);
    if (result?.error) {
      const code = "code" in result ? String(result.code || "") : "";
      setError(code === "rate_limit" || result.error === "rate_limit" ? "请求过于频繁，请稍后再试" : "邮箱或密码错误");
      return;
    }
    router.push(safeCallback);
    router.refresh();
  }

  return (
    <main className="flex min-h-screen items-center justify-center px-4">
      <div className="w-full max-w-md rounded-xl border border-[#e4dccf] bg-white p-8 shadow-sm">
        <div className="text-[11px] tracking-[0.18em] text-[#0e6b4f]">INTERNAL QA</div>
        <h1 className="mt-1 text-2xl font-semibold">质测平台</h1>
        <p className="mt-2 text-sm text-stone-600">使用管理员开通的账号登录。平台不开放自行注册。</p>
        <form className="mt-6 space-y-4" onSubmit={onSubmit}>
          {error ? <Alert>{error}</Alert> : null}
          <Field label="邮箱">
            <TextInput autoComplete="username" type="email" value={email} onChange={(event) => setEmail(event.target.value)} required />
          </Field>
          <Field label="密码">
            <div className="relative">
              <TextInput
                autoComplete="current-password"
                className="pr-10"
                type={showPassword ? "text" : "password"}
                value={password}
                onChange={(event) => setPassword(event.target.value)}
                required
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
          </Field>
          <Button className="w-full" disabled={pending} type="submit">{pending ? "登录中…" : "登录"}</Button>
        </form>
        {oidc ? (
          <Button className="mt-3 w-full" variant="secondary" type="button" onClick={() => signIn("company-oidc", { callbackUrl: safeCallback })}>
            使用公司 SSO 登录
          </Button>
        ) : (
          <p className="mt-4 text-xs text-stone-500">未配置公司 OIDC 时，仅显示账号密码登录。配置 AUTH_OIDC_* 后这里会出现 SSO 入口。</p>
        )}
      </div>
    </main>
  );
}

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

export default function LoginPage() {
  return (
    <Suspense fallback={<main className="p-10 text-sm text-stone-500">正在打开登录页…</main>}>
      <LoginForm />
    </Suspense>
  );
}
