const running = new Map<string, number>();
const lastStart = new Map<string, number>();

export async function acquireSandboxSlot(origin: string, maxConcurrency: number, minIntervalMs: number, shouldCancel: () => Promise<boolean>) {
  const started = Date.now();
  const limit = Math.max(1, Math.min(maxConcurrency, 2));
  const gap = Math.max(0, Math.min(minIntervalMs, 10000));
  while (true) {
    if (await shouldCancel()) throw new Error("cancel");
    const current = running.get(origin) || 0;
    const elapsed = Date.now() - (lastStart.get(origin) || 0);
    if (current < limit && elapsed >= gap) {
      running.set(origin, current + 1);
      lastStart.set(origin, Date.now());
      return () => {
        running.set(origin, Math.max(0, (running.get(origin) || 1) - 1));
      };
    }
    if (Date.now() - started > 20000) throw new Error("沙箱并发或请求间隔已达上限");
    await new Promise((resolve) => setTimeout(resolve, 200));
  }
}
