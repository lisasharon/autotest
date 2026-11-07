import { Queue } from "bullmq";
import { createRedis } from "@/lib/redis";

export const TEST_RUN_QUEUE = "test-runs";
export type TestRunJob = {
  testRunId?: string;
  discoveryTaskId?: string;
  readCheckId?: string;
  perfTaskId?: string;
  gameCheckTaskId?: string;
};

let queue: Queue<TestRunJob> | null = null;

export function getTestRunQueue() {
  if (!queue) {
    queue = new Queue<TestRunJob>(TEST_RUN_QUEUE, {
      connection: createRedis(),
      defaultJobOptions: {
        attempts: 3,
        backoff: { type: "exponential", delay: 2000 },
        removeOnComplete: 1000,
        removeOnFail: 5000,
      },
    });
  }
  return queue;
}

export async function enqueueTestRun(testRunId: string) {
  await enqueue("execute", { testRunId }, testRunId, 3);
}

export async function enqueueDiscovery(discoveryTaskId: string) {
  await enqueue("discovery", { discoveryTaskId }, `discovery-${discoveryTaskId}`, 1);
}

export async function enqueueReadCheck(readCheckId: string) {
  await enqueue("read-check", { readCheckId }, `read-${readCheckId}`, 1);
}

export async function enqueuePerf(perfTaskId: string) {
  await enqueue("perf", { perfTaskId }, `perf-${perfTaskId}`, 1);
}

export async function enqueueGameCheck(gameCheckTaskId: string) {
  await enqueue("game-check", { gameCheckTaskId }, `game-${gameCheckTaskId}`, 1);
}

async function enqueue(name: string, data: TestRunJob, jobId: string, attempts: number) {
  try {
    await getTestRunQueue().add(name, data, { jobId, attempts });
  } catch (error) {
    const message = error instanceof Error ? error.message : "";
    if (/already exists|already waiting|JobId/i.test(message)) return;
    throw error;
  }
}
