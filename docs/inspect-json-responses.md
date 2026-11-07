# 一次性查看游戏目录页的 JSON 响应结构

脚本 `scripts/inspect-json-responses.mjs` 只会在可见 Chromium 中打开指定的大厅页和一个同源分类页，不点击游戏或页面控件。它被动观察页面正常加载时的 JSON 响应，并只输出 URL（查询值脱敏）、状态码、Content-Type、顶层字段名、顶层数组长度和页面中“已显示 X/Y”一类的计数文字。

脚本使用全新浏览器上下文，不导入本机 Cookie、登录状态或账号数据。响应原文只在内存中短暂解析，永不写入报告；不记录请求头，不重放请求。输出位于被 Git 忽略的 `data/` 目录。

在项目目录执行：

```sh
TARGET_ORIGIN='https://betbus-web.71j6cw89o01y.com' \
LOBBY_PATH='/casino' \
CATEGORY_PATH='/casino/category/popular' \
npm run inspect:json-responses
```

`CATEGORY_PATH` 应替换为你要检查的分类“查看全部”页面路径。运行后 Chromium 会显示打开的两个页面，等待每页默认 5 秒收集异步加载请求，然后自动关闭并写出 JSON 摘要。可用 `SETTLE_MS=8000` 增加页面等待时间；范围为 1 至 15 秒。若要修改输出位置，可设置 `OUTPUT_PATH=/绝对路径/报告.json`。

脚本不会登录、点击“加载更多”、遍历其他分类或进入游戏。因此结果只代表这两个页面在当前加载状态下产生的 JSON 响应，不代表完整游戏目录。若分类页面初始列表采用滚动/加载更多，需先确认该页面默认加载了多少条；本脚本按要求不点击页面控件。
