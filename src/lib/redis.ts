import { Redis } from "ioredis";

export function createRedis() {
  const url = process.env.REDIS_URL;
  if (!url) throw new Error("缺少 REDIS_URL");
  return new Redis(url, {
    maxRetriesPerRequest: null,
    enableReadyCheck: false,
  });
}

let shared: Redis | null = null;

export function getRedis() {
  if (!shared) shared = createRedis();
  return shared;
}
