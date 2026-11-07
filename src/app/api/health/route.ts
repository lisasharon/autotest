import { NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { getRedis } from "@/lib/redis";
import { logError } from "@/lib/logger";

export const dynamic = "force-dynamic";

export async function GET() {
  const body: { ok: boolean; db: string; redis: string; time: string } = {
    ok: true,
    db: "up",
    redis: "up",
    time: new Date().toISOString(),
  };
  try {
    await prisma.$queryRaw`SELECT 1`;
  } catch (error) {
    logError("数据库健康检查失败", error);
    body.db = "down";
    body.ok = false;
  }
  try {
    const pong = await getRedis().ping();
    if (pong !== "PONG") {
      body.redis = "down";
      body.ok = false;
    }
  } catch (error) {
    logError("Redis 健康检查失败", error);
    body.redis = "down";
    body.ok = false;
  }
  return NextResponse.json(body, { status: body.ok ? 200 : 503 });
}
