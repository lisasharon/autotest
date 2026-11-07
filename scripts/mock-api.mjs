import http from "node:http";

const port = Number(process.env.MOCK_API_PORT || 3099);
const host = "127.0.0.1";

let writes = 0;

const server = http.createServer((request, response) => {
  const url = new URL(request.url || "/", `http://${host}`);
  response.setHeader("content-type", "application/json; charset=utf-8");
  if (request.method === "GET" && url.pathname === "/health") {
    response.end(JSON.stringify({ ok: true, service: "local-mock" }));
    return;
  }
  if (request.method === "GET" && url.pathname === "/api/items") {
    response.end(JSON.stringify({ items: [{ id: "demo-1", status: url.searchParams.get("status") || "open" }] }));
    return;
  }
  if (request.method === "POST" && url.pathname === "/api/items") {
    writes += 1;
    response.end(JSON.stringify({ ok: true }));
    return;
  }
  if (request.method === "GET" && url.pathname === "/api/write-count") {
    response.end(JSON.stringify({ writes }));
    return;
  }
  if (request.method === "GET" && url.pathname === "/ui/app.js") {
    response.setHeader("content-type", "text/javascript; charset=utf-8");
    response.end("const unused = \"/api/inferred-only\";\n");
    return;
  }
  if (request.method === "GET" && url.pathname === "/ui/login") {
    response.setHeader("content-type", "text/html; charset=utf-8");
    response.end("<!doctype html><title>登录</title><body>请输入验证码</body>");
    return;
  }
  if (request.method === "GET" && url.pathname === "/api/sensitive") {
    response.end(JSON.stringify({ ok: true, token: "mock-token-value", password: "mock-password" }));
    return;
  }
  if (request.method === "GET" && url.pathname === "/api/echo-headers") {
    const headers = {};
    for (const [key, value] of Object.entries(request.headers)) {
      const secret = /authorization|cookie|token|password/.test(key);
      headers[key] = secret ? (value ? "present" : "absent") : value;
    }
    response.end(JSON.stringify({ headers }));
    return;
  }
  if (request.method === "GET" && url.pathname === "/api/large-sensitive") {
    const rows = Array.from({ length: 4000 }, (_, index) => ({
      index,
      note: "x".repeat(80),
      token: "mock-token-value",
      email: "person@example.com",
      phone: "13800138000",
      balance: 100,
      orderNo: "ORD-10001",
    }));
    response.end(JSON.stringify({ rows }));
    return;
  }
  if (request.method === "GET" && (url.pathname === "/ui/home" || url.pathname === "/ui/games" || url.pathname === "/ui/search")) {
    response.setHeader("content-type", "text/html; charset=utf-8");
    const page = url.pathname === "/ui/games"
      ? "games"
      : url.pathname === "/ui/search"
        ? "search"
        : "home";
    const query = url.searchParams.get("q") || "";
    response.end(mockPage(page, query));
    return;
  }
  response.statusCode = 404;
  response.end(JSON.stringify({ ok: false, error: "not-found" }));
});

function mockPage(page, query) {
  const title = page === "games" ? "游戏列表" : page === "search" ? "搜索结果" : "本地演示站";
  const result = page === "search" ? `找到 ${query || "空"}` : "";
  return `<!doctype html><html lang="zh"><head><meta charset="utf-8"><title>${title}</title></head><body>
<nav>
  <a data-testid="nav-games" href="/ui/games">游戏</a>
  <a href="/ui/login">登录</a>
  <a href="https://example.com/vendor">外部供应商</a>
</nav>
<h1 data-testid="page-title">${title}</h1>
<form action="/ui/search" method="get"><input data-testid="search" name="q" value="${query.replace(/"/g, "")}" /><button data-testid="search-submit" type="submit">搜索</button></form>
<p data-testid="result">${result}</p>
<script src="/ui/app.js"></script>
<script>fetch("/api/items?status=open"); fetch("/api/items", { method: "POST" });</script>
</body></html>`;
}

server.listen(port, host, () => {
  console.log(`本地 mock API 已监听 http://${host}:${port}`);
});
