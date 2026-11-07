# 质测平台

公司内部的自动化测试管理平台。员工使用个人账号登录同一套内网服务，共同管理项目、环境、用例、提测单和执行报告。

第一版跑通这条链路：创建项目和环境，添加成员，编写用例，创建提测单，发起执行，由 Worker 在后台跑接口用例，再查看每条用例的结果、日志和响应文件。

## 技术栈

- Next.js 16、React 19、TypeScript、Tailwind CSS
- 同一应用内的 Route Handlers
- PostgreSQL 17、Prisma 7
- Auth.js 5：本地账号密码，并预留公司 OIDC
- Redis 7、BullMQ
- 结构化 JSON 的 API Runner，不执行 shell

Auth.js 5 目前发布在 `next-auth@5.0.0-beta.32`。npm 的 `latest` 标签仍指向 v4，本仓库显式锁定 v5。

## 本地启动

需要 Node.js 22 和 Docker。

```bash
cp .env.example .env
# 把 change-me 换成自己的密码。AUTH_SECRET 用下面的命令生成：
openssl rand -base64 32

docker compose -f docker-compose.yml -f docker-compose.dev.yml up -d postgres redis
npm install
npm run db:deploy
npm run db:seed
npm run dev
```

另开一个终端启动执行器：

```bash
npm run worker
```

浏览器打开 `http://localhost:3000`。PostgreSQL 和 Redis 只绑定在 `127.0.0.1`，不会对局域网或公网监听。

## 演示账号

`npm run db:seed` 会写入明确标记为 Seed 的数据。重复执行会把这些账号的密码重置为下表中的值。

| 邮箱 | 密码 | 说明 |
| --- | --- | --- |
| admin@seed.local | SeedAdmin#2026 | 平台管理员，也是演示项目的管理员 |
| lead@seed.local | SeedLead#2026 | 演示项目的项目管理员 |
| member@seed.local | SeedMember#2026 | 演示项目成员 |
| guest@seed.local | SeedGuest#2026 | 已开通但未加入任何项目，用来核对权限隔离 |

演示项目标识是 `SEED_DEMO`。提测单 `TR-0001` 已提交，关联一条健康检查接口用例和一条手工用例。把环境地址保持为正在运行的平台，例如 `http://127.0.0.1:3000`，然后点击“开始执行”。接口用例应通过，手工用例记为跳过，报告显示“待人工确认”，提测单保持“测试中”。补录人工结论后，执行和提测单才会变成通过或失败。`TC-0003` 是故意失败的示例，默认不在提测单里。

## 本地接口自动化

接口自动化任务只访问平台管理员配置并启用的基础地址。没有这样的环境时，执行按钮不可用。当前没有配置真实外部环境。

另开一个终端启动本地 mock，它只监听本机 `3099` 端口：

```bash
npm run mock:api
```

用平台管理员登录后，在“系统设置”里添加 `http://127.0.0.1:3099`，名称可以写“本地 Mock”，然后启用它。到项目的环境页新建环境并选择这个地址。回到系统设置，允许该环境执行。

在项目里新建一条有效接口用例，例如：

- 方法 `GET`
- 路径 `/health`
- 断言状态码 `200`，JSON 路径 `$.ok` 期望 `true`

打开“接口自动化任务 → 新建任务”，选择项目、这个环境和用例。执行计划会列出方法和路径。点击执行后页面立即返回，Worker 在后台请求 mock。报告里可以看到通过、失败、跳过、未执行的数量，以及状态码、耗时和断言结果。

环境变量里的 Token、密码会加密保存。响应和日志会把同类字段打码。用例只能填相对路径，不能填写完整 URL。

## 创建正式管理员

不要把演示账号用于正式环境。

```bash
npm run admin:create -- --email admin@company.local --name 管理员 --password '至少10位且含字母和数字'
```

平台不提供公开注册。普通账号由平台管理员在“用户管理”里创建，项目管理员再按邮箱把已有账号加入项目。

## 测试 Agent

侧栏「测试 Agent」可以按自然语言生成用例草稿。保存、浏览器检查和创建接口任务都要在结果页再次确认，生成时不会自动执行。模型可以选平台规则、OpenAI 兼容接口、Anthropic 或本机 Ollama。Agent 跑在本机平台进程里，模型跑在所选服务上。配置说明见 `docs/agent.md`。

## 测试

测试会清空目标库，因此数据库名必须以 `_test` 结尾。用户名里的 `test` 不算数。

```bash
docker compose -f docker-compose.yml -f docker-compose.dev.yml exec postgres \
  psql -U autotest -d postgres -c "CREATE DATABASE autotest_test;"
DATABASE_URL="postgresql://autotest:<密码>@127.0.0.1:5432/autotest_test" \
AUTH_SECRET="test-auth-secret-must-be-32-characters-long" \
npm test
```

覆盖登录校验、项目成员隔离、创建提测单、发起执行，以及通过、失败、超时、取消和手工补录后的结果更新。

## 内网部署

1. 在内网服务器安装 Docker Compose。
2. 复制 `.env.example` 为 `.env`，更换数据库密码、`WORKER_DB_PASSWORD` 和 `AUTH_SECRET`。
3. 把 `AUTH_URL` 设成员工浏览器实际访问的地址。内网如果是 `http://qa.internal:3000`，就不要写成 https，否则登录 Cookie 无法写入。
4. 不要把 PostgreSQL 和 Redis 的端口发布到宿主机。默认 `docker-compose.yml` 已经这样做。只有叠加 `docker-compose.dev.yml` 时，数据库和 Redis 才会出现在本机回环地址。
5. 用防火墙把 Web 的 `3000` 端口限制在办公网。不要把端口映射到公网。

```bash
docker compose up -d --build
docker compose exec web npx prisma db seed
docker compose logs -f web worker
```

启动时 Web 会执行迁移，并创建只能读写执行相关表的 `autotest_worker`。Worker 使用这个账号，不能读取用户密码哈希。Runner 只发起 HTTP 请求，不挂载 Docker 套接字，也不以 root 运行。

健康检查：

- Web：`GET /api/health`，同时检查数据库和 Redis
- Worker：容器内 `http://127.0.0.1:3001/health`
- PostgreSQL：`pg_isready`
- Redis：`PING`

公司 OIDC 在 `.env` 中配置后重启即可，不需要改代码：

```bash
AUTH_OIDC_ISSUER=https://login.company.local/realms/staff
AUTH_OIDC_CLIENT_ID=
AUTH_OIDC_CLIENT_SECRET=
```

SSO 只会登录已经存在且未停用的邮箱，不会自动开户。`email_verified` 为 false 时拒绝登录。

## 备份和恢复

```bash
./scripts/backup.sh
./scripts/verify-restore.sh backups/autotest-时间.dump
```

验证脚本会把备份恢复到临时库 `autotest_restore`，比较 `User`、`Project`、`TestCase`、`TestRequest`、`TestRun` 的行数，然后删除临时库。行数一致只说明备份可读。上线前再做一次人工核对：记住某个项目名称，备份后在页面上改掉它，执行 `./scripts/restore.sh backups/文件.dump`，确认名称回到备份时的值。

`restore.sh` 会覆盖当前库，执行前先再做一份备份。附件在 `artifacts` 卷里，不在数据库中，恢复数据库后还要一起保留该卷或它的文件备份。

## 权限

- `PLATFORM_ADMIN`：用户、全部项目、系统设置。
- `PROJECT_ADMIN`：自己项目的成员、环境、用例和提测单。
- `MEMBER`：查看项目，编辑用例，创建提测单，发起执行，查看报告。

接口按当前用户和 `projectId` 检查成员关系。用户被移出项目后，成员记录删除，之后再请求该项目会返回 403。只隐藏按钮不算权限控制。

## 环境变量

完整模板见 `.env.example`。不要提交 `.env`。日志会隐藏密码、Token、Cookie 和密钥字段。

`RUNNER_HOST_ALLOWLIST` 可以限制 Runner 能访问的主机。默认仍禁止云元数据地址 `169.254.169.254`。`RUNNER_BLOCK_PRIVATE=true` 时额外禁止访问内网和本机，内部环境一般保持 `false`。

## 已知限制

- 自动执行目前只有 HTTP API Runner。手工用例会记为跳过，报告显示“待人工确认”，补录结论后提测单才结束。
- 测试 Agent 默认只生成草稿。没有配置模型密钥时，只能使用「平台规则」。浏览器检查需要本机已安装 Playwright Chromium，并且环境地址已由管理员启用。Agent 不能执行 shell，也不能读写任意磁盘文件。
- 接口自动化任务必须使用管理员启用的基础地址。真实外部环境尚未配置，本地只用 mock。
- 提测单里原有的执行仍使用项目环境地址；新建或修改环境时，新的地址必须来自管理员配置的列表。
- 页面用轮询显示进度，没有 WebSocket。
- Worker 在单条用例已经发出请求但还没写回结果时崩溃，恢复后会再请求一次。已完成的用例不会重跑。
- 取消会中止当前请求，并在下一条用例前生效。
- 环境变量会复制进该次执行的快照，便于复现；备份因此可能含有凭据，需要按敏感数据保管。
- 附件保存在共享磁盘卷，不适合多台没有共享存储的 Worker 同时写同一目录。
