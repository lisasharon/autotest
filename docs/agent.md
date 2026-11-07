# 测试 Agent

Agent 跑在本机的平台进程里（`npm run dev` 的 Next.js 服务）。模型可以是远程 API，也可以是本机 Ollama。不要把这两件事看成同一个“本地”。

## 配置

1. 复制 `.env.example` 里的 Agent 相关变量到本机 `.env`。`.env` 不要提交。
2. 需要远程模型时，只把密钥写进对应环境变量，例如 `OPENAI_API_KEY`、`ANTHROPIC_API_KEY` 或 `CURSOR_API_KEY`。Cursor 密钥在 Cursor 的 Integrations 页面创建。选择 Cursor 时，平台只取回文本，不把文件读写和命令工具交给它。
3. 本机模型把 `OLLAMA_BASE_URL` 保持为 `http://127.0.0.1:11434`，并先在本机启动 Ollama、拉取所选模型。Ollama 不需要密钥。
4. 平台管理员可以在「Agent 模型」里追加模型。自定义清单写到 `data/agent-models.json`（已忽略）或 `AGENT_MODELS_FILE` 指向的文件。格式见 `docs/agent-models.example.json`。文件里只填环境变量名，不能填写密钥。

不配置任何密钥时，仍可选择「平台规则（不调用大模型）」。它复用现有的活动说明分析，不访问模型服务。

## 使用

1. 启动数据库、Redis、`npm run dev` 和 `npm run worker`。要做本地接口执行时再启动 `npm run mock:api`。
2. 用已有账号登录，打开「测试 Agent」。
3. 选择项目、模型，以及本次允许的工具。默认会生成草稿，并允许稍后确认保存。
4. 填写需求或活动说明。原型链接可选；服务端读不到页面正文时，会说明原因，不会编造原型内容。
5. 在结果页勾选草稿，点击「确认保存所选草稿」。用例写入当前项目的用例库，状态为草稿，不会自动执行。
6. 浏览器检查和创建接口任务默认不勾选。勾选后也要在结果页再次确认。浏览器只打开所选环境内的相对路径，生产环境和未启用的地址会被现有门禁拒绝。接口任务只接受已经在用例库里启用的接口用例。

浏览器检查使用项目自己的 Playwright，不依赖 Cursor 或 Codex 的浏览器。首次使用前在项目目录执行：

```bash
npx playwright install chromium
```

## 不会做的事

- 不执行 shell，不读取任意本地文件。
- 不把 Cookie、密码、Token 或 API Key 写入数据库、日志和页面。
- 不在生成草稿时自动保存、自动下单或自动压测。
- 不绕过验证码、登录风控或生产环境保护。
