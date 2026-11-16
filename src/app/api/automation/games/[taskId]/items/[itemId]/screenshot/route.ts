import { handle } from "@/lib/http";
import { requireUser } from "@/server/access";
import { readGameScreenshot } from "@/server/game-check";

export const GET = handle(async (request, context) => {
  const user = await requireUser();
  const { taskId, itemId } = await context.params;
  const image = await readGameScreenshot(user, taskId, itemId);
  const view = new URL(request.url).searchParams.get("view");
  if (view === "file") return image;
  return screenshotPage(taskId, itemId);
});

function safeId(value: string) {
  return /^[a-z0-9_-]+$/i.test(value) ? value : "";
}

function screenshotPage(taskId: string, itemId: string) {
  const task = safeId(taskId);
  const item = safeId(itemId);
  const src = `/api/automation/games/${task}/items/${item}/screenshot?view=file`;
  const back = task ? `/automation/games/${task}#results` : "/automation/games";
  const html = `<!doctype html>
<html lang="zh-CN">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <title>诊断截图</title>
  <style>
    html, body { margin: 0; height: 100%; background: #111; color: #fff; }
    body { display: flex; align-items: center; justify-content: center; }
    img { max-width: 100vw; max-height: 100vh; object-fit: contain; }
    button {
      position: fixed; top: 16px; right: 16px; z-index: 2;
      border: 0; border-radius: 6px; background: #fff; color: #111;
      padding: 8px 14px; font: 14px/1.2 sans-serif; cursor: pointer;
    }
  </style>
</head>
<body>
  <button type="button" id="close">关闭</button>
  <img alt="诊断截图" src="${src}">
  <script>
    const back = ${JSON.stringify(back)};
    function closePage() {
      if (history.length > 1) history.back();
      else location.href = back;
    }
    document.getElementById("close").addEventListener("click", closePage);
    document.addEventListener("keydown", (event) => {
      if (event.key === "Escape") closePage();
    });
  </script>
</body>
</html>`;
  return new Response(html, {
    headers: {
      "Content-Type": "text/html; charset=utf-8",
      "Cache-Control": "private, no-store",
      "Content-Security-Policy": "default-src 'none'; img-src 'self'; style-src 'unsafe-inline'; script-src 'unsafe-inline'",
    },
  });
}