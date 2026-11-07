import { ApiError } from "@/lib/errors";
import { logWarn } from "@/lib/logger";
import { getRedis } from "@/lib/redis";

const memory = new Map<string, { count: number; resetAt: number }>();

function memoryLimit(key: string, limit: number, windowSec: number) {
  const now = Date.now();
  const current = memory.get(key);
  if (!current || current.resetAt <= now) {
    memory.set(key, { count: 1, resetAt: now + windowSec * 1000 });
    return;
  }
  current.count += 1;
  if (current.count > limit) throw new ApiError(429, "请求过于频繁，请稍后再试");
}

export async function rateLimit(key: string, limit: number, windowSec: number) {
  if (!process.env.REDIS_URL) {
    memoryLimit(key, limit, windowSec);
    return;
  }
  try {
    const redis = getRedis();
    const redisKey = `rl:${key}`;
    const count = await redis.incr(redisKey);
    if (count === 1) await redis.expire(redisKey, windowSec);
    if (count > limit) throw new ApiError(429, "请求过于频繁，请稍后再试");
  } catch (error) {
    if (error instanceof ApiError) throw error;
    logWarn("Redis 速率限制不可用，已改用进程内限制");
    memoryLimit(key, limit, windowSec);
  }
}
