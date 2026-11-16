import { NextResponse } from "next/server";

/** Dev-only: let the Next process exit so it can be restarted when kill is blocked. */
export async function POST() {
  if (process.env.NODE_ENV === "production") {
    return NextResponse.json({ error: "forbidden" }, { status: 403 });
  }
  setTimeout(() => {
    process.exit(0);
  }, 300);
  return NextResponse.json({ ok: true, message: "shutting down" });
}
