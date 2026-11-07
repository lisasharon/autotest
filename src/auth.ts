import NextAuth, { CredentialsSignin } from "next-auth";
import type { NextAuthConfig, User } from "next-auth";
import Credentials from "next-auth/providers/credentials";
import { ApiError } from "@/lib/errors";
import { prisma } from "@/lib/prisma";
import { authenticateWithPassword } from "@/server/credentials";

class LoginRateLimit extends CredentialsSignin {
  code = "rate_limit";
}

function requestIp(request?: Request) {
  const forwarded = request?.headers.get("x-forwarded-for");
  if (forwarded) return forwarded.split(",")[0]?.trim() || null;
  return request?.headers.get("x-real-ip") || null;
}

const providers: NextAuthConfig["providers"] = [
  Credentials({
    credentials: {
      email: { label: "邮箱", type: "email" },
      password: { label: "密码", type: "password" },
    },
    authorize: async (credentials, request) => {
      try {
        const user = await authenticateWithPassword(
          String(credentials?.email ?? ""),
          String(credentials?.password ?? ""),
          requestIp(request),
        );
        return user;
      } catch (error) {
        if (error instanceof ApiError && error.status === 429) throw new LoginRateLimit();
        throw error;
      }
    },
  }),
];

if (process.env.AUTH_OIDC_ISSUER && process.env.AUTH_OIDC_CLIENT_ID && process.env.AUTH_OIDC_CLIENT_SECRET) {
  providers.push({
    id: "company-oidc",
    name: "公司 SSO",
    type: "oidc",
    issuer: process.env.AUTH_OIDC_ISSUER,
    clientId: process.env.AUTH_OIDC_CLIENT_ID,
    clientSecret: process.env.AUTH_OIDC_CLIENT_SECRET,
    checks: ["pkce", "state"],
  });
}

export const { handlers, auth, signIn, signOut } = NextAuth({
  trustHost: true,
  secret: process.env.AUTH_SECRET,
  session: { strategy: "jwt", maxAge: 60 * 60 * 12 },
  pages: { signIn: "/login", error: "/login" },
  providers,
  callbacks: {
    async signIn({ account, profile }) {
      if (account?.provider !== "company-oidc") return true;
      const email = typeof profile?.email === "string" ? profile.email.toLowerCase() : "";
      if (!email || profile?.email_verified === false) return false;
      const user = await prisma.user.findUnique({ where: { email } });
      return Boolean(user && !user.disabled);
    },
    async jwt({ token, user, account, profile }) {
      if (user && account?.provider === "credentials") {
        const typed = user as User & { platformRole?: "PLATFORM_ADMIN" | "USER" };
        token.sub = typed.id;
        token.email = typed.email;
        token.name = typed.name;
        token.platformRole = typed.platformRole;
      }
      if (account?.provider === "company-oidc") {
        const email = String(profile?.email || token.email || "").toLowerCase();
        const existing = email ? await prisma.user.findUnique({ where: { email } }) : null;
        if (!existing || existing.disabled) return { ...token, sub: undefined };
        token.sub = existing.id;
        token.email = existing.email;
        token.name = existing.name;
        token.platformRole = existing.platformRole;
      }
      return token;
    },
    async session({ session, token }) {
      session.user.id = token.sub || "";
      session.user.email = token.email || "";
      session.user.name = token.name || "";
      session.user.platformRole = token.platformRole === "PLATFORM_ADMIN" ? "PLATFORM_ADMIN" : "USER";
      return session;
    },
  },
});
