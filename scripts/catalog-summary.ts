import { mkdir, rm } from "node:fs/promises";
import path from "node:path";
import { chromium } from "playwright";
import { catalogSummary } from "@/lib/game-list-sync";
import { buildApiGameCatalog } from "@/runner/api-catalog";
import { preferInstalledPlaywrightBrowsers } from "@/runner/playwright-browsers";

const origin = new URL(required("TARGET_ORIGIN")).origin;
const storage = process.env.STORAGE_STATE || "";
const keepFile = process.env.CATALOG_WRITE === "1";
const directory = path.join("/tmp", `catalog-summary-${Date.now()}`);
process.env.GAME_CATALOG_DIR = directory;
preferInstalledPlaywrightBrowsers();
const browser = await chromium.launch({ headless: false });

try {
  await mkdir(directory, { recursive: true });
  const context = await browser.newContext(storage ? { storageState: storage } : {});
  const page = await context.newPage();
  await context.route("**/*", async (route) => {
    const request = route.request();
    if (request.isNavigationRequest()) {
      const target = new URL(request.url());
      if (target.origin !== origin) {
        await route.abort("blockedbyclient");
        return;
      }
    }
    await route.continue();
  });
  const built = await buildApiGameCatalog({ page, origin, startPath: "/casino" });
  const summary = built?.catalog ? catalogSummary(built.catalog) : { error: "清单没有生成" };
  process.stdout.write(`${JSON.stringify(summary, null, 2)}\n`);
} finally {
  await browser.close();
  if (!keepFile) await rm(directory, { recursive: true, force: true });
}

function required(name: string) {
  const value = process.env[name];
  if (!value) throw new Error(`缺少 ${name}`);
  return value;
}
