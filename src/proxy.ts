import { NextResponse } from "next/server";
import { auth } from "@/auth";
import { prisma } from "@/lib/prisma";

const SESSION_COOKIES = ["authjs.session-token", "__Secure-authjs.session-token"];

async function accountStillExists(session: { user?: { id?: string | null } } | null) {
  const id = session?.user?.id;
  if (!id) return false;
  const user = await prisma.user.findUnique({ where: { id }, select: { disabled: true } });
  return Boolean(user && !user.disabled);
}

function dropSession(response: NextResponse) {
  for (const name of SESSION_COOKIES) {
    response.cookies.set(name, "", { path: "/", maxAge: 0 });
    for (let index = 0; index < 4; index += 1) response.cookies.set(`${name}.${index}`, "", { path: "/", maxAge: 0 });
  }
  return response;
}

export const proxy = auth(async (req) => {
  const { pathname } = req.nextUrl;
  const isPublic =
    pathname === "/login" ||
    pathname.startsWith("/api/auth") ||
    pathname === "/api/health" ||
    pathname === "/api/dev/shutdown";
  const signedIn = await accountStillExists(req.auth);
  if (isPublic) {
    if (pathname === "/login" && signedIn) return NextResponse.redirect(new URL("/", req.nextUrl));
    if (pathname === "/login" && req.auth && !signedIn) return dropSession(NextResponse.next());
    return NextResponse.next();
  }
  if (!signedIn) {
    if (pathname.startsWith("/api/")) return dropSession(NextResponse.json({ error: "请先登录" }, { status: 401 }));
    const url = req.nextUrl.clone();
    url.pathname = "/login";
    if (pathname !== "/") url.searchParams.set("callbackUrl", pathname);
    return dropSession(NextResponse.redirect(url));
  }
  return NextResponse.next();
});

export const config = {
  matcher: ["/((?!_next/static|_next/image|favicon.ico|icon.svg).*)"],
};
