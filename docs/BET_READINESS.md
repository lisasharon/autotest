# 投注能力就绪度（只读）

本文只整理现有代码和已保存的巡检数据。没有改巡检逻辑，没有打开真实站点，没有点击游戏内控件。不确定的地方写成「不确定」。

数据来源：

- 目录：`data/artifacts/game-catalogs/betbus-web.71j6cw89o01y.com/games.json`，`generatedAt` 为 `2026-11-07T07:09:36.540Z`，共 4554 款、18 个 `providerCode`。
- 历史巡检：本地库 `GameCheckItem` 18311 行。只汇总厂商、主机名和路径，不记录数值、令牌或完整查询串。
- 巡检日志：`src/lib/observe-log.ts` 的 `observeGame` 只在 `OPENOBSERVE_ENABLED` 为真且接收端配置完整时入队。仓库 `data/` 下没有 observe 日志文件。因此「来自 observe 日志的接口路径」是不确定的。下面接口路径来自巡检条目的 `network` 字段，不是 observe 日志。

## 1. 授权会话与页面生命周期

`liveLogins` 是进程内的 `Map<grantId, LiveLogin>`，挂在 `globalThis.__autotestLiveLogins`。定义在 `src/runner/game-login.ts` 的 `liveLogins`。

`LiveLogin` 同一文件内的字段：

| 字段 | 含义 |
| --- | --- |
| `grantId` / `userId` / `origin` | 这一次授权、用户、授权源站 |
| `browser` / `browserServer` / `context` / `page` | 一套 Chromium。`beginManualLogin` 只 `newContext()` 一次，再 `newPage()` 一次 |
| `timer` / `heart` | 登录等待定时器和 5 秒心跳 |
| `boundTaskId` | 一个字符串，不是任务列表 |
| `pageAuth` / `closingReason` / `phase` | 页面登录观感、关闭原因、`pending` 或 `authorized` |
| `loginWaitUntil` / `loginWaitTimedOut` / `expiryNoted` / `browserNote` | 10 分钟登录等待和授权时钟提示 |

创建点是 `beginManualLogin`：`chromium.launchServer` 后 `connect`，`guardContext` 装到这一个 context 上，然后 `liveLogins().set`。`closeUserLive` 会先关掉该用户已有的 live 会话，所以同一用户不会同时留两套 live 浏览器。

### 同一个 page 能被几个任务使用

任务级互斥有两处：

- `createGameCheck`（`src/server/game-check.ts`）数同一环境里 `QUEUED` 或 `RUNNING` 的任务，大于 0 就拒绝，文案是「这个环境已有进行中的游戏检查」。
- `processGameCheck` 用 `updateMany` 把 `QUEUED` 抢成 `RUNNING`。`claimed.count === 0` 就返回。因此同一任务不会有两个执行体同时进入检查循环。

页面级没有第二把锁：

- `bindLiveTask` 只把 `boundTaskId` 写成当前任务 id，后写覆盖前写。
- `requireLive` 把同一个 `live.page` 交给目录预览、示教等调用。它不看是否已有巡检在使用这页。
- `attachAuthorizedPage` 在 page 仍连接且 origin 一致时返回这同一个 page。

结论：同一环境同时只会有一个进行中的游戏检查任务。这个 page 本身没有互斥。预览或示教若在巡检循环期间调用 `requireLive`，会和巡检共用这一页。不确定这种重叠在真实操作里是否发生过，代码没有禁止。

`gameCheckPolicyReason` 里有「同时只允许一个游戏检查」，但 `createGameCheck` 调用它时传入的 `runningOthers` 固定是 `0`，这条分支当前不会生效。真正生效的是上面的环境计数。

Worker 进程里的 `processGameCheck` 在 `hasLiveLogin` 为假时立刻返回（`src/server/game-check.ts`）。浏览器只存在于打开它的那个 Next 进程。`acceptsRemoteBrowserEndpoint`（`src/lib/browser-session.ts`）固定返回 `false`，不能凭保存的调试地址连上这套浏览器。

### 同一进程里另开 page 或 context

现有游戏巡检没有第二页，也没有 `newContext({ storageState })`。`authorizeManualLogin` 会 `live.context.storageState()`，经 `scopeStorage`（`src/lib/login-grant-crypto.ts`）只保留授权源站的 cookie 和该 origin 的 localStorage，再加密进 `storageEnc`。之后巡检不再读取这份密文来开新窗口。

可行的接法有两种，都还没写：

1. 在现有 `live.context` 上 `newPage()`。登录态自然共享，不必解密 `storageEnc`。`guardContext` 已经装在这个 context 上，新页也会走同一套路由拦截。利：不复制登录态，游戏 iframe 若已经在这个 context 里种过 cookie，新页能用到。弊：两个 page 共享一个浏览器和一套路由拦截；巡检的 `recoverToCatalog` 和投注页会抢焦点和导航。需要新的占用标记，不能只靠现在的 `boundTaskId`。
2. `browser.newContext({ storageState: decryptLoginState(storageEnc) })` 再 `newPage()`。利：和巡检页隔离。弊：`scopeStorage` 不包含授权源站以外的 cookie，第三方游戏 iframe 的登录态不在这份快照里；新 context 必须自己再挂 `guardContext`，否则连现有的资金地址拦截都没有。快照是授权当时的，不是当前页的最新状态。

改动点会落在 `src/runner/game-login.ts` 的 `LiveLogin` 和 `attachAuthorizedPage` 附近，以及 `src/server/game-check.ts` 的 `requireLive` / `processGameCheck`。不要在 Worker 里开这个 page。

## 2. 门禁清单

### `SIDE_EFFECT_CONTROL`

位置：`src/runner/game-check-runner.ts`，常量。

规则：`/旋转|下注|确认投注|购买免费|存款|提款|领取/`。

调用：

- `isContinueControl`：命中这个正则，或另外命中 `/重试|充值|提现|购买/`，或文案超过 24 字，就不算「继续」。
- `locateGameCard`：卡片可见文字命中就停止，原因是「定位到的控件像是下注、存款或领取」。

`recoverToCatalog` 的 `markCloseControl` 不用这个常量。它只点击文字恰好是「关闭 / 返回 / 退出 / 关闭游戏」的控件，并排除含「下注、旋转、存款、提款、充值、提现、领取、购买、重试」的文字。

### `classifyControl`

位置：`src/lib/game-surface.ts`。

规则：

- `SIDE_EFFECT`：`确认投注|购买免费|免费旋转|旋转|spin|wager|下注`，以及前后不是「额 / 信息」的「投注」。命中则种类为「可能产生业务副作用」，原因写明代点被拒绝。
- `NAVIGATION`：关闭、返回、退出、菜单、close、back。种类为「导航/关闭」。
- `INFO`：余额、投注额、投注信息、赔率、赔付、规则、帮助。种类为「信息展示」。数字会被 `redactSurfaceText` 换成「已脱敏」。
- 其余为「待确认」。
- 返回值里的 `agentClick` 一律是「禁止」。这个函数本身不点击。

调用：`buildSurfaceReport` 对传入控件做 `classifyControl`。`buildSurfaceReport` 由 `describeSurface` 调用。`describeSurface` 的现用调用在 `clickAndJudge`。`finishFromFrame` 和 `finishLegacy` 也会调它，但这两个函数没有被 `runGameCheck` 调用。

`describeSurface` 只读传入 page 顶层最多 20 个 `button, a, [role='button'], [data-testid]`，不读 iframe 内部控件。

### `assertNoCoordinateRule`

位置：`src/lib/game-surface.ts`。

规则：对象上有 `x`、`y`、`coordinates`，或 `action` 为 `click` / `bet`，就抛出「不会代点，也不会把截图坐标保存成所有游戏通用规则。」

调用：只有 `confirmGameSurface`（`src/server/game-check.ts`）。那是人工确认「看见画面」的接口，不是巡检点击循环。

### `guardContext`

位置：`src/runner/game-login.ts`，只在 `beginManualLogin` 里装到当时新建的 context。

规则，按请求顺序：

1. URL 解析失败则中断请求。
2. 与授权 origin 相同，且 `decideHref` 结果为 `unsafe`，则中断。`decideHref`（`src/lib/game-catalog.ts`）在同站路径上用 `UNSAFE_PATH`：含「存款、提款、提现、充值、下注、投注、领取、资金」，或路径段 `/bet`、`/wager`、`/deposit`、`/withdraw`、`/cash`、`/claim`、`/bonus`。
3. origin 不同，且主机不在 `GAME_CHECK_ALLOWED_HOSTS`（`isAllowedGameHost`）里：只有「顶层 document 导航」才中断。子 frame 的其他请求放行。
4. 其余请求继续。

`runGameCheck` 在点击前还会用 `decideHref`：卡片链接跨到白名单外的主机则该款待人工确认；`unsafe` 则跳过不打开。这是巡检循环自己的判断，不是 `guardContext` 的函数调用。

### 给投注模块单独的策略对象，且不改巡检门禁

可以加一个新的策略对象，例如只被新的投注函数读取，不改上面四个实现，也不改 `clickAndJudge` 里对它们的调用。

仍会碰到的现成限制：

- 投注如果跑在现有 context 的任何 page 上，`guardContext` 仍会中断授权源站上的 `unsafe` 请求。不改 `guardContext` 的前提下，同站 `/bet` 一类导航到不了。发生在跨域 iframe 里、且不是顶层 document 的操作，当前 `guardContext` 不会因为「下注」二字去拦。
- `assertNoCoordinateRule` 只守 `confirmGameSurface`。新的投注函数只要不走这个接口，就不会被它拦住。新接口不应复用它来表达投注许可。
- `classifyControl` 和 `SIDE_EFFECT_CONTROL` 只在巡检定位、继续按钮判断和表面报告里生效。新函数不调用它们，巡检门禁就保持原样。
- 策略对象应自己列出允许的厂商、允许的控件文案和禁止的资金导航，不要把许可写回 `SIDE_EFFECT_CONTROL`。

## 3. frame 访问

Playwright 的 `page.frames()` 能列出子 frame。当前代码是否把跨域 frame 当成可读取，由下面几处决定。

`describeSurface`（`src/runner/game-check-runner.ts`）：

1. `frame.evaluate(() => Boolean(document.body))` 抛错则 `accessible` 先为 false。
2. 即使 evaluate 成功，frame 的 origin 不是授权 origin 时，url 被写成「跨域不可访问」。
3. 入列条件是 `accessible && url !== "跨域不可访问"`。因此跨域 frame 在报告里是 `accessible: false`。

`buildSurfaceReport`（`src/lib/game-surface.ts`）再次把 `accessible` 为假的 frame 地址显示成「跨域不可访问」。

`readFrameTree`：对每个子 frame 执行 `frame.evaluate`。失败时该层 iframe 列表为空，不单独记「跨域」。它只收集 iframe 元素的尺寸和 src，不收集按钮或 input。

`readLaunchSurface`：只 `page.evaluate` 顶层文档，能看到顶层 iframe 元素的尺寸，看不到 iframe 内部 DOM。

`findContinueOverlay`：对每个 frame 找继续按钮，失败就当没有。它不看 `accessible` 标志。不确定跨域 frame 里 Playwright 的 `getByRole` 在当前 Chromium 上是否总能成功；代码没有把失败原因留下来。

`visibleGameFrame` 和 `captureViewport` 用的是顶层 `page.locator("canvas, iframe")`，不进入 iframe 文档。

历史条目里，多个厂商的 `network` 文本包含「跨域不可访问」。这只说明 `describeSurface` 的结果被存过，不能从这句话还原出当时的 iframe 主机名。

### 若只放开只读枚举

不改 `accessible: false` 的报告口径时，只读枚举应新写函数，不要把 `describeSurface` 的 accessible 改成 true。建议改或新增的位置：

- 在 `src/runner/game-check-runner.ts` 增加只读函数：遍历 `page.frames()`，对每个 frame `evaluate` 统计 `button` 文字、`canvas` 数量、`input` 数量。evaluate 失败则该 frame 记为不可读，不要抛到巡检外面。
- `readFrameTree` 的 `collect` 现在只查 `iframe`。要统计 canvas 和 input，得改这个 collect，或不要复用它。
- `readLaunchSurface` 若仍只跑在顶层，则不能用来做 iframe 内枚举。
- `findContinueOverlay` 已经会进 frame，但只认继续按钮，不能当成通用枚举。
- 枚举结果若写入 `buildSurfaceReport`，要经过 `redactSurfaceText`，避免把余额数字存下来。

不确定：跨域 frame 上 `frame.evaluate` 在目标站点是否被浏览器拒绝。现有代码把抛错当成空结果，没有分「跨域拒绝」和「frame 已卸载」。

## 4. 余额与注单

### 顶层余额元素的选择器

现有代码没有记录或匹配余额元素的 CSS 选择器。`classifyControl` 只按按钮文字里的「余额」分类，且这些按钮来自顶层最多 20 个控件。选择器：不确定。

### 与余额、注单相关的接口

observe 日志没有落盘，来自 observe 日志的路径和字段名：不确定。

巡检条目 `GameCheckItem.network` 里，同站且路径匹配余额或转账的记录只有：

| 方法与路径 | 条目数 | 厂商 | 保存的 query 名 |
| --- | --- | --- | --- |
| `POST /fd/api/v1/transfer/getBalance` | 2 | BG、CQ9 | 无 |

没有保存响应字段名，也没有金额。代码里的 `observationFromUrl` 只存方法、路径或跨域主机、query 名、状态码和耗时，不存响应体。`queryNames` 会丢掉名称匹配 `balance|order|account|token|cookie|auth|session` 的参数名，所以即使请求带过这类参数，存下来的名字里也看不到。

没有看到路径中单独的注单、spin、stake 接口。含 `merobet` 的 `/assets/` 静态文件被排除，它们不是余额接口。

## 5. 日志与证据

### observe 事件

`src/lib/observe-log.ts` 的 `OBSERVE_EVENTS`：

- `task.started`、`task.completed`、`task.paused`
- `game.click.started`
- `iframe.detected`、`iframe.load`、`surface.visible`、`ready.confirmed`
- `game.loading.timeout`、`game.console.error`、`game.request.failed`、`game.directory.restored`
- `browser.authorization.completed`、`browser.authorization.expired`、`browser.process.closed`

`observeGame` 在能发送时给事件加上 `event`、`event_id`、`task_id`、`attempt_id`、`time`，并经 `sanitizeObserve` 脱敏。键名匹配 password、token、cookie、balance、bet、amount 等时，值写成「已隐藏」。队列最多 200 条，普通事件可被丢掉，关键事件见 `CRITICAL`。发送失败只留最多 20 条诊断，不含口令。

`nextFrameEvents` 用 `FrameMarks` 保证 iframe 出现、load、画面可见、主体就绪各记一次。`iframe.load` 不等于主体就绪。

### 截图

`captureViewport`（`src/runner/game-check-runner.ts`）选择顶层最大的、至少 160×120 的 canvas 或 iframe 做元素截图。判定用的截图没有合格元素时不退回整页。`judgeGameScreenshot` 只做像素空白和纯色判断，`betExecuted` 在类型里固定为 `false`（`src/lib/screenshot-judge.ts`）。单款最多 3 张，间隔 4 秒。文件在 `data/artifacts/game-checks/{taskId}/{游戏键}.png`，同键覆盖。大于 500KB 不保存。

### 审计字段

登录与关闭浏览器写 `writeAudit`：`game.login.open`、`game.login.authorize`、`game.login.revoke`、`game.login.close`（`src/runner/game-login.ts`）。

每条巡检结果在 `GameCheckItem`：`name`、`gameKey`、`vendor`、`catalogStatus`、`checkStatus`、`durationMs`、`summary`、`skipReason`、`stopKind`、`screenshotPath`、`entryPath`、`pageTitle`、`evidence`、`network`。`network` 里可附带 `describeSurface` 的表面对象。表面对象的 `betExecuted` 固定 `false`，`agentClick` 固定「禁止」（`buildSurfaceReport`）。

### 新增投注事件要加什么

在 `OBSERVE_EVENTS` 增加事件名，否则类型上不能调用 `observeGame`。若投注失败或完成需要可靠送达，把事件名放进 `CRITICAL`。字段继续走 `sanitizeObserve`，金额、余额、注单号要用会被打码的键名，不要新开未脱敏字段。

建议的事件名（尚未实现）：投注开始、控件已识别、已点击、结果已观察、被门禁拒绝、超时。每条带 `task_id`、`game_id`、`provider`、frame 是否可读、截图相对路径。不要带余额数值和注单内容。

巡检条目若要留下投注结果，需要新的 summary 文案和 `network` 里的证据对象。现有 `checkStatus` 没有「已投注」这种值。不确定是否要新枚举；不加枚举也可以先把投注写成独立证据，不改进入成功的判定。

## 6. 任务模型

`src/app/api/automation/games/route.ts` 的 `POST`：`createGameCheck` 之后 `startGameOwnerLoop`，立刻在本进程 `processGameCheck`，同时 `enqueueGameCheck`。

`enqueueGameCheck`（`src/lib/queue.ts`）把 `{ gameCheckTaskId }` 放进 BullMQ 队列 `test-runs`，`attempts` 为 1。

`src/worker/main.ts` 的 Worker 收到 `gameCheckTaskId` 也会调用 `processGameCheck`。该进程没有 `liveLogins`，`hasLiveLogin` 为假，函数返回，不把任务判失败。Worker 失败回调对游戏检查任务也不调用 `failRunFromQueue`。

持有浏览器的进程里，`startGameOwnerLoop` 每 5 秒对 `ownedGrantIds()` 找一条 `QUEUED` 且未结束的任务并执行。抢占仍靠 `processGameCheck` 的 `updateMany`。

投注任务应放在持有授权浏览器的 Next 进程，和 `processGameCheck` 一样。放在 BullMQ Worker 里拿不到 page。若仍入队，只能作为唤醒，不能在 Worker 里开浏览器或拨已保存的 websocket。

## 7. 厂商信息

目录文件同上，按 `providerCode` 计数：

下面的数量来自游戏记录里的 `providerCode`，不是大厅条上的厂商个数。大厅只露出一部分厂商；厂商名单以点击「查看全部」后的 `/casino/category/provider` 为准。`buildApiGameCatalog` 会点这个入口，再用该页上的厂商链接决定要访问哪些厂商。已保存的这份 `games.json` 是这次改动之前采集的，没有重跑。

| providerCode | 游戏数 |
| --- | --- |
| SG | 785 |
| OAHSD | 746 |
| PP | 740 |
| RT | 406 |
| BGaming | 311 |
| TADA | 286 |
| BG | 265 |
| NE | 212 |
| CQ9 | 181 |
| PG | 179 |
| NLC | 140 |
| OAJDB | 90 |
| BTG | 78 |
| OAFC | 73 |
| EVO | 35 |
| ENE | 25 |
| MB | 1 |
| XMTY | 1 |

历史巡检里能对应到厂商、且像主机名的字符串如下。除单独注明的以外，不能确定它们就是该厂商 iframe 文档的域名；它们出现在 `evidence` 或 `network` 里，也可能是脚本、图片或接口主机。

| 厂商 | 主机 | 出现的条目约数 | 判断 |
| --- | --- | --- | --- |
| TADA | `uat-wbgame.tadagaming.com` | 7 | 证据文本中的完整 https 主机 |
| TADA | `uat-wbslot-fd.tadagaming.com` | 5 | 同上 |
| EVO | `isgdrow.uat1.evo-test.com` | 1 | 同上 |
| RT | `gserver-stable-dev.dopamine-gaming.com` 所在文本 | 2 | 只确认文本里有 `dopamine-gaming.com`，未再拆成 iframe 文档域名 |
| ENE | 同上 | 1 | 同上 |
| NE | `uat1.egcdn.com` 所在文本 | 1 | 只确认有 `egcdn.com` |
| XMTY | `api.dbsportxxx278gwf4.com` 所在文本 | 1 | 只确认有 `dbsport`，更像接口主机 |
| PP、SG、TADA、CQ9、OAHSD、RT | `siweha.c8d2t9m0t5.cc` | 1 到 2 | `network` 里 `crossOrigin === true` 的 `host`，不确定是 iframe 文档 |

`img.71j6cw89o01y.com` 和 `s3img.s3dosdnad.com` 在条目里更多，已当作站点图片或对象存储，不列入游戏 iframe。

表面报告里写了「跨域不可访问」但没有主机名的厂商还有：TADA、EVO、PP、BG、BTG、NLC、OAJDB、PG、SG、BGaming、OAHSD、NE。这些厂商发生过跨域 frame，域名不确定。
