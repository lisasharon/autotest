# 项目现状

核对范围是当前仓库源码、一次 `npm test`，以及对本地开发库 `GameCheckItem` 的只读统计。只记录从页面、Route Handler 或 Worker 能调用到的行为。函数名以当前源码为准。上一版文档里的行号不再沿用。

没有对本轮真实站点重跑巡检，也没有改源码。

## 运行与版本

技术栈以 `package.json` 为准：Next.js 16.4.3、React 19.3.1、TypeScript 5.9.3、Tailwind 4.3.3、Prisma 7.10.1、PostgreSQL 驱动 `pg` 8.23.1、Auth.js `next-auth` 5.0.0-beta.32、BullMQ 6.5.1、Playwright ^1.56.1、Vitest 5.0.5。

启动方式：

| 方式 | 命令 | 端口 |
| --- | --- | --- |
| 开发 | `npm run dev`，脚本是 `next dev`。`README.md` 写明浏览器打开 `http://localhost:3000` | Next 默认 3000。脚本本身没有写 `--hostname` 或 `--port` |
| 生产 | `npm run build`（`prisma generate && next build`），再由 `scripts/start-web.sh` 执行迁移后 `next start -H 0.0.0.0 -p 3000` | 3000 |
| 执行器 | `npm run worker`，即 `tsx src/worker/boot.ts`。健康检查在 `src/worker/main.ts` 的 `health.listen(3001, "0.0.0.0")` | 3001 |
| 接口 Mock | `npm run mock:api`。`README.md` 写它只监听本机 3099。这不是游戏目录 | 3099 |

游戏检查要同时有持有授权浏览器的 Next 进程和 Worker。Worker 收到 `gameCheckTaskId` 时调用 `processGameCheck`；本进程没有浏览器时直接返回，不把任务写成完成。持有者循环是 `startGameOwnerLoop`。

Git：当前目录没有 `.git`。分支、最近 30 条提交和 `git status` 都读不到。

`npm test`（`vitest run`）在子进程里把数据库名改成以 `_test` 结尾后再跑，避免打到开发库。退出码 1。

| 项 | 数量 |
| --- | --- |
| 测试文件 | 24，其中通过 23、失败 1 |
| 测试 | 128，其中通过 124、失败 3、跳过 1 |
| 耗时 | 252 秒 |

失败的 3 条都在 `tests/game-check.test.ts`：

- 「本地 Mock 完成授权、目录预览、跳过和停止，并且不保存明文登录态」。保留下来的断言是期望某条检查状态为 `FAILED`。
- 「取消排队中的任务后不会打开游戏」。断言原文这次日志没有留下，不确定。
- 「查看全部和分页会合并去重，资金链接不进入，发现完成也不等于检查通过」。断言原文这次日志没有留下，不确定。

## 能力矩阵

| 能力 | 状态 | 证据 | 限制 |
| --- | --- | --- | --- |
| 接口建游戏清单 | 已实现 | `readGameCatalog` 在娱乐场路径上调用 `buildApiGameCatalog`（`src/runner/api-catalog.ts`）。成功后 `persistGameCatalog`（`src/lib/game-list-sync.ts`）写入 `games.json` | 起始路径不是娱乐场时走 `readBoard`，不写这份清单。`runGameCheck` 只读已有 `games.json`，不重新写 |
| 全部厂商列表 | 已实现 | `buildApiGameCatalog` 调用 `openProviderDirectory`。打不开时写入「全部厂商列表没有打开，不以大厅列出的部分厂商为准」。厂商链接由 `providerCodesFromAnchors` 只收厂商页锚点 | 大厅条上多出来的厂商不会进入清单。点不开「查看全部」时不会改用大厅厂商 |
| 分页与对账 | 部分实现 | `catalogIntegrity`、`persistGameCatalog` 里的 `mergeCatalogGames` 比较新增和消失。页面用 `preview.integrity` 展示缺页和三项计数 | 三项计数不一致时目录标成不完整，`createGameCheck` 会拒绝开始。没有「已显示 X/Y」时 DOM 兜底能否收全，不确定 |
| 与上次清单的差异 | 已实现 | `persistGameCatalog` 对上一份 `games` 做 `mergeCatalogGames`，说明里带新增和消失 | 只在重新预览并成功写入时更新。检查任务本身不产出这份差异 |
| 遍历策略 | 已实现 | 页面确认框把 `perVendor` 交给 `createGameCheck`。`runGameCheck` 用 `sampleCardsPerVendor` / `buildVendorClickQueue` 按厂商抽样，再串行 `clickAndJudge` | 每个厂商 1 到 100，页面默认 10。抽满或本批时间到就暂停，任务保持 `QUEUED`，由 `startGameOwnerLoop` 再叫 `processGameCheck`。同一环境已有 `QUEUED`/`RUNNING` 时 `createGameCheck` 返回 409 |
| 进入判定 | 已实现 | 能走到的路径是 `clickAndJudge` → `assessLaunchSignals`（`src/lib/game-catalog.ts`）。通过还要 `decisionAllowsPass`：截图有内容且不是占位 | 地址、标题、iframe 出现或「游戏中」单独出现时是 pending，不会通过。`judgeEntry`、`finishFromFrame`、`finishLegacy` 仍在文件里，但没有调用方，未接入当前点击路径 |
| 截图像素 | 已实现 | `captureViewport` 调用 `judgeGameScreenshot` → `scanPng` / `paintIsMeaningful`（`src/lib/screenshot-judge.ts`） | 每款最多 `SHOTS_PER_GAME` 张，间隔 `PAINT_GAP_MS`。超过 500KB 不保存。空白或纯色占位不能通过 |
| 视觉模型 | 未接入 | `judgeGameScreenshot` 只有在设置 `GAME_VISION_URL` 时才请求远程接口，并仍把 `betExecuted` 写成 false | 当前 `.env` 没有这个键。未设置时只用本地像素，`provider` 为 `local-pixel` |
| 「继续」遮罩 | 已实现 | `findContinueOverlay`、`isContinueControl`。看见后 `clickAndJudge` 记 `NEEDS_HUMAN`，摘要是「游戏已加载，等待继续确认」 | 不点击。文案命中旋转、下注、购买、存款、提款、领取、重试时不当作继续 |
| PLAY 屏 | 部分实现 | 示教备注可选 `PLAY`（`GameRulePanel`）。快照只记录当时画面，见 `captureTeachSnapshot` | 巡检不会把 PLAY 文案当成通过，也不会去点它 |
| 新标签页 | 已实现 | `clickAndJudge` 里查看同 context 的其他页。通过后 `closeStrayGamePages` 关掉主页面以外的页 | 不确定晚于观察循环才打开的标签是否都能被跟上 |
| iframe 读取 | 部分实现 | `describeSurface` 最多记 6 个 frame。跨域或读失败写成「跨域不可访问」。示教快照走另一条 `readFrameTree`（`src/runner/teach-snapshot.ts`），读失败会留下原因 | 巡检结论不把「iframe 可见」单独当成进入成功 |
| 自动重试 | 未接入 | `evidenceDetail` 仍有 `retried` 字段，当前点击路径没有把它设为 true，也没有第二次调用 `clickAndJudge` | 页面上的「重新检测已失败的游戏」是另一件事：`processGameCheck` 在 `recheckFailed` 为真时，续跑会把已失败键从断点里拿掉 |
| 批次与断点续跑 | 已实现 | `runGameCheck` 用 `batchSize` / `batchMs` 暂停并带 `checkedKeys`、`samplePlan`。`processGameCheck` 只在创建时用数量上限；续跑按已保存的抽样或清单继续，不再拿任务的 `maxGames` 和本批上限比一次然后整单失败 | 本批没有新进度时会停，并写「本批没有新的检查进度，已停止」。取消、授权失效、验证挑战会停住，不自动续 |
| 并发 | 未实现 | `runGameCheck` 是顺序循环。`gameCheckPolicyReason` 的 `runningOthers` 分支存在，但 `createGameCheck` 传入的是 0，这条文案从入口走不到 | 同环境互斥靠上面的 409。Worker 的 `WORKER_CONCURRENCY` 默认 2，是队列进程并发，不是同一检查里并行点游戏 |
| 示教与规则绑定 | 已实现 | `startGameTeaching` → `beginTeaching`；`finishGameTeaching` → `finishTeaching`；确认走 `confirmGameCriterion` → `saveObservedRule`。规则写在 `GameParserRule`，`vendorScope` 取候选的厂商 | 一条已确认规则只记下当时的厂商。`vendorRuleCovers` 没有被其他函数调用。批量检查是否还按厂商拒绝，当前入口不确定；库里的旧摘要见下文 |
| 记录当前状态 | 已实现 | 页面 `recordTeachingState` → `POST` 动作 `record-teaching-state` → `recordTeachingState` → `captureTeachSnapshot` | 只在示教进行中、且阶段备注已选时按钮可点。只读页面，不点击游戏内控件。注单页才会记接口字段名和列名 |
| 历史页接口观察 | 部分实现 | `captureTeachSnapshot` 在页面路径正好是 `/member/history/games-history` 时保留请求字段名、分页类字段值和列名 | 现有 11 份快照都不是这个路径，`history` 为空。详见 `docs/SNAPSHOT_SUMMARY.md` |
| 页面租约 | 未接入 | `LiveLogin`（`src/runner/game-login.ts`）没有租约字段。`requireLive` 只检查浏览器还连着 | 预览、示教和巡检可以先后使用同一页。没有「这一页正忙」的 409 |
| 报告与页面 | 已实现 | `getGameCheck` 给 `/automation/games/[taskId]`。结果表在 `GameResultTable`。站点离开用展示码 `LEFT`，条目状态仍是 `FAILED` | 报告在数据库和页面上，没有独立的 HTML 或 PDF。返回检查页时，选择写在 `sessionStorage`，函数是 `readGamePageState` / `writeGamePageState` |
| 投注 | 未实现 | `classifyControl` 与 `buildSurfaceReport` 把 `agentClick` 固定为「禁止」，`betExecuted` 固定为 false。`SIDE_EFFECT_CONTROL` 和 `UNSAFE_PATH` 用来跳过或拒绝资金文案 | 不读余额数字，不下注，不核注单，不读限额。`assertNoCoordinateRule` 只拒绝带坐标的规则，没有执行投注 |

授权时钟：检查、预览或示教还占着已连接的浏览器时，`touchGrantClock` / `renewGrantActivity` 会把到期时间往后推 `grantTtlMs`。一轮结束且浏览器闲置后，再开新任务要「重新连接」。授权视图已不是 `AUTHORIZED`，或连接不是当前进程持有时，`releaseTeaching` 会结束示教，页面不再停在「结束示教」。

## 硬编码限制

`gameCheckLimits` 会读环境变量；空值或不是正数时用默认值。下表「否」表示没有对应环境变量。

| 项 | 默认 | 证据 | 可配置 |
| --- | --- | --- | --- |
| 单任务游戏上限 | 2000 | `GAME_CHECK_LIMITS.maxGames` | `GAME_CHECK_MAX_GAMES`。创建时才检查；续跑不再用它把整单判失败 |
| 未指定数量时的默认款数 | 8 | `defaultGames` | 否。抽查实际用每个厂商的数量 |
| 每批款数 | 20 | `batchSize` | `GAME_CHECK_BATCH_SIZE` |
| 每批时长 | 180000 ms | `batchMs` | `GAME_CHECK_BATCH_MS` |
| 单款等待 | 60000 ms | `perGameMs`。页面「单款启动超时」经 `parsePatrolOptions` 夹在 5 到 120 秒 | `GAME_CHECK_PER_GAME_MS`。请求里的秒数优先于环境变量 |
| 每个厂商抽查 | 页面默认 10，范围 1 到 100 | `parsePatrolOptions`、`sampleCardsPerVendor` | 否。只来自请求 |
| 目录打开超时 | 60000 ms | `catalogMs` | `GAME_CHECK_CATALOG_MS` |
| 目录稳定等待 | 2500 ms | `catalogSettleMs` | 否 |
| 分类页数 / 深度 / 滚动次数 / 加载更多 | 40 / 4 / 40 / 40 | 同名常量 | `GAME_CHECK_MAX_CATALOG_PAGES`、`GAME_CHECK_MAX_CATALOG_DEPTH`、`GAME_CHECK_MAX_CATALOG_SCROLLS`、`GAME_CHECK_MAX_LOAD_MORE` |
| 目录行走总时长 | 30 分钟 | `catalogWalkMs` | `GAME_CATALOG_WALK_MS` |
| 加载更多安全上限 | 2000 | `loadMoreSafetyCap` | `GAME_CATALOG_LOAD_MORE_CAP` |
| 连续不增长 | 3 | `stallLimit` | `GAME_CHECK_CATALOG_STALLS` |
| 滚动间隔 | 400 ms | `catalogScrollGapMs` | 否 |
| 记录条数 | 2000 | `maxRecorded` | `GAME_CHECK_MAX_RECORDED` |
| 单款启动请求条数 | 12 | `clickAndJudge` 里调用 `watchRequests` | 否 |
| 示教观察请求条数 | 20 | `beginTeaching` | 否 |
| 样本观察请求条数 | 6 | `observeSampleGame` | 否 |
| 控制台错误 | 5 条，每条 120 字 | `clickAndJudge` | 否 |
| 截图张数 / 间隔 | 3 张 / 4000 ms | `SHOTS_PER_GAME`、`PAINT_GAP_MS` | 否 |
| 截图元素超时 / 体积 | 800 ms / 500KB | `captureViewport` | 否 |
| 画面尺寸门槛 | 宽至少 160 且高至少 120 | `captureViewport`、`visibleGameFrame` | 否 |
| 像素空白 / 纯色 | 空白占比至少 0.97；有内容要求空白低于 0.85 且纯色低于 0.82 | `visionFromPixels`、`paintIsMeaningful` | 否 |
| 两次截图色差 | 24 | `SCREEN_DIFF_MEAN` | 否。当前点击路径用 `paintIsMeaningful`，`pngDifference` 在没有调用方的 `finishLegacy` 里 |
| 视觉接口超时 | 4000 ms | `judgeGameScreenshot` | 仅当设置 `GAME_VISION_URL`。当前 `.env` 没有这个键 |
| 允许的外部主机 | 空 | `isAllowedGameHost` | `GAME_CHECK_ALLOWED_HOSTS`，逗号分隔。当前 `.env` 没有这个键 |
| 进入失败自动重试 | 无 | 见上表「自动重试」 | 否 |
| 站点离开稳定时间 | 1500 ms | `SITE_LEAVE_STABLE_MS` | 否 |
| 沙箱请求间隔 | 1000 ms | `sandboxGapMs`。`processGameCheck` 再与目标的 `minIntervalMs` 取较大值 | 常量本身否 |
| 授权有效期 / 登录等待 | 20 分钟 / 10 分钟 | `grantTtlMs`、`loginHoldMs` | 否。进行中的检查或示教会顺延授权 |
| 授权快到期窗口 | 剩余不足 3 分钟就顺延 | `touchGrantClock` | 否 |
| 持有者轮询 | 5000 ms | `startGameOwnerLoop` | 否 |
| 心跳新鲜度 | 30000 ms | `HEARTBEAT_FRESH_MS` | 否 |
| 队列进程并发 | 2 | `intEnv("WORKER_CONCURRENCY", 2)` | `WORKER_CONCURRENCY` |
| 游戏检查队列尝试 | 1 | `enqueueGameCheck` | 否 |
| iframe 记录条数 | 6 | `describeSurface` | 否 |
| 恢复目录等待 | 15000 ms | `recoverMs` | 否 |
| 同环境进行中的检查 | 1 | `createGameCheck` 的 409 | 否 |
| 阶段备注长度 | 40 | `cleanStageNote` | 否 |
| 示教快照请求缓冲 | 30 | `src/runner/teach-snapshot.ts` 的缓冲上限 | 目录可用 `TEACH_SNAPSHOT_DIR`，条数否 |

发现任务和性能任务的上限在 `src/lib/task-limits.ts`，不参与游戏检查。

## 「游戏接入检查」页面

页面是 `src/app/(app)/automation/games/page.tsx`。从上到下：

1. 标题「游戏接入检查」，以及「安全模式」说明。出错时在标题下显示红条。
2. 状态条：环境、授权状态、目录数量、规则版本。授权进行中显示「检查进行中，授权会顺延」；否则有剩余时间时显示未操作剩余分钟。
3. 按钮行，从左到右：
   - 「登录并授权」或「重新打开登录」。已选环境才出现。授权待确认或已授权时，文案是「重新打开登录」。
   - 「登录完成，授权本次检查」或「已授权本次检查」。只有授权状态是 `PENDING` 时能点。
   - 「开始抽查进入」。始终显示；只有主操作正好是开始抽查时能点。
   - 条件主按钮：未授权时是「登录并授权」；待确认时是「登录完成，授权本次检查」；授权时间已到且浏览器仍开时是「重新连接」；已过期或已撤销且浏览器不算打开时是「重新授权」；目录缺失或不完整时是「刷新目录」。和前面重复的文案不再单独画一次。
   - 「更多」：有授权且主按钮不是「重新连接」时才有「重新连接」；有授权就有「撤销授权」；已授权且目录不是过期状态时有「预览目录」；浏览器仍开或当前进程持有连接时有「关闭浏览器」。
4. 项目、环境、目录页面。换项目或环境会清掉授权和预览。
5. 页签：检查、游戏目录、示教与规则、历史任务。
6. 「检查」页：使用说明、不能开始时的原因、「诊断详情」和「复制诊断信息」。抽查数量不在这一页，而在点击「开始抽查进入」后的确认框里。
7. 「游戏目录」页：有预览时列出完整性和 `GameDiscoveryPanel`；没有预览时提示用顶部「刷新目录」。
8. 「示教与规则」页：`GameRulePanel`。
9. 「历史任务」页：最近任务链接。
10. 确认框「按厂商抽查进入」：每个厂商抽查数量、单款启动超时、是否再测已失败、是否跳过已成功，以及「取消」「确认开始」。

「记录当前状态」在「示教与规则」页，`GameRulePanel` 里，位于「结束示教」下面，和「阶段备注」同一行。出现条件是示教阶段为 `observing`。`teachingUiPhase` 要求会话授权仍是 `AUTHORIZED`，且连接是当前进程持有；否则不显示这一行，按钮回到「开始示教」。阶段备注是下拉：请选择、启动页、PLAY、可玩、旋转后。未选择，或有别的操作进行中时，「记录当前状态」不可点。

## 本地库 GameCheckItem

只读开发库，没有写入。共 18311 条。状态合计：通过 67、失败 357、待确认 17876、跳过 11。

| 厂商 | 通过 | 失败 | 待确认 | 跳过 |
| --- | --- | --- | --- | --- |
| BG | 5 | 20 | 1060 | 0 |
| BGaming | 5 | 20 | 1250 | 0 |
| BTG | 5 | 20 | 313 | 0 |
| CQ9 | 1 | 24 | 742 | 3 |
| ENE | 0 | 5 | 0 | 0 |
| EVO | 6 | 28 | 239 | 0 |
| MB | 0 | 0 | 1 | 4 |
| NE | 4 | 21 | 848 | 0 |
| NLC | 5 | 0 | 0 | 0 |
| OAFC | 5 | 20 | 296 | 0 |
| OAHSD | 3 | 31 | 3066 | 0 |
| OAJDB | 5 | 20 | 360 | 0 |
| PG | 4 | 21 | 722 | 0 |
| PP | 6 | 26 | 2978 | 4 |
| RT | 0 | 25 | 1624 | 0 |
| SG | 6 | 24 | 3140 | 0 |
| TADA | 7 | 49 | 1232 | 0 |
| XMTY | 0 | 3 | 5 | 0 |

失败和待确认的摘要按开头归类。原文里的数字和具体游戏路径已去掉。归类后只有 6 种，没有第 7 到第 10 种。

| 归类 | 状态 | 条数 |
| --- | --- | --- |
| 待示教/待人工确认：已确认规则只适用于原来的厂商 | 待确认 | 17868 |
| 进入失败 | 失败 | 302 |
| 加载超时/待确认 | 失败 | 28 |
| 站点已离开游戏路由 | 失败 | 20 |
| 游戏页已打开，未能确认可投注画面 | 待确认 | 8 |
| 游戏主体白屏 | 失败 | 7 |

「已确认规则只适用于原来的厂商」这句在当前 `src` 里不存在，只出现在测试夹具和这些历史行里。`vendorRuleCovers` 没有调用方。因此这 17868 条是过去写入的结果，不能当成当前 `clickAndJudge` 还会打出的结论。

## 已知问题与缺口

严重程度从高到低。

1. 历史检查里绝大多数待确认来自上面那句旧规则范围说明。当前入口不再写这句话，但报告数字仍会被这些行占满。
2. 页面租约未接入。巡检暂停期间，预览或示教仍可能使用同一页。
3. `gameCheckPolicyReason` 的「同时只允许一个游戏检查」从 `createGameCheck` 走不到，因为 `runningOthers` 固定传 0。同环境互斥只靠 409。两个环境各跑一单，当前代码允许。
4. 视觉模型和 OpenObserve 未接入。`.env` 没有 `GAME_VISION_URL`、`OPENOBSERVE_ENABLED`、`OPENOBSERVE_URL`。`observeGame` 会在巡检里被调用，远程是否送达取决于那个开关。
5. 自动重试未接入。失败后不会在同一款里再点一次。
6. `judgeEntry` 以及 `finishFromFrame`、`finishLegacy` 没有调用方。文档和测试如果还按这条旧路径理解通过条件，会和 `clickAndJudge` 不一致。
7. 投注、余额数字、注单核验都未实现。注单页观察要人自己打开 `/member/history/games-history` 再按「记录当前状态」；现有快照没有这份记录。
8. 全部厂商列表点不开时，预览不会退回大厅厂商。已保存的 `games.json` 要重新预览才会按新规则重写。
9. `npm test` 有 3 条失败，见上文。这次没有保留后两条的断言原文。
10. 没有 git 仓库，不能对照提交确认上一版之后还有哪些文件被改过。

和上一版相比，已经接上或改掉的部分：

- 单任务上限默认从 20 改为 2000，并且续跑不再因为这个上限把整单打成失败。
- 厂商清单改为点击「查看全部」后的厂商页，并写入 `games.json`，同时比较新增和消失。
- 进入判定改为可见画面加有内容的截图。继续遮罩只记录、不点击。站点离开单独记失败。
- 按厂商抽样、按批暂停、断点续跑已经从 `runGameCheck` 和 `processGameCheck` 走通。
- 示教增加阶段备注和「记录当前状态」。授权结束后不再停在「结束示教」。
- 授权在检查或示教进行时会顺延；闲置后再开新任务要重新连接。
- 上一版写的「每遍 80 个锚点 / 100 张卡片」在当前入口上没有再找到同样的截断。DOM 兜底 `readBoard` 是否还有别的节点上限，不确定。
- 上一版写的进入失败自动重试 1 次，当前点击路径已经没有。

仍和上一版一样没有做的：投注、视觉模型默认接入、游戏检查并行、独立 PDF 报告。

## 本次变更

自上一版文档以来的状态变化：

- 目录：娱乐场预览走 `buildApiGameCatalog` 和 `persistGameCatalog`，厂商以全部厂商列表为准。
- 巡检：按厂商抽样，按批暂停后续跑；创建时才卡游戏数量上限。
- 判定：当前路径是 `assessLaunchSignals` 加截图像素。继续遮罩和站点离开已接入。`judgeEntry` 未接入当前点击路径。
- 示教：可记录阶段快照；授权失效时结束示教。
- 页面：检查页增加条件主按钮；「记录当前状态」只在示教进行且授权仍被当前进程持有时出现。
- 报告：站点离开可按 `LEFT` 筛选。返回检查页会恢复 `sessionStorage` 里的选择。
- 测试：全量 128 条，124 通过，3 失败，1 跳过。
- 开发库只读统计见上一节。没有改库。

没有 git，不能给出上一版之后的完整 diff。和上一版描述已经对不上、且当前入口能调用到的文件有：

- `src/lib/game-catalog.ts`
- `src/lib/game-list-sync.ts`
- `src/lib/game-discovery-view.ts`
- `src/lib/game-page-state.ts`
- `src/lib/game-rule-state.ts`
- `src/lib/teach-snapshot.ts`
- `src/runner/api-catalog.ts`
- `src/runner/game-check-runner.ts`
- `src/runner/game-login.ts`
- `src/runner/teach-snapshot.ts`
- `src/server/game-check.ts`
- `src/app/(app)/automation/games/page.tsx`
- `src/components/game-rule-panel.tsx`
- `docs/BET_READINESS.md`
- `docs/SNAPSHOT_SUMMARY.md`

新增或改过默认值的写死限制：`maxGames` 默认 2000，`perGameMs` 默认 60000，`batchSize` 20，`batchMs` 180000，`catalogWalkMs` 30 分钟，`loadMoreSafetyCap` 2000，`SHOTS_PER_GAME` 3，`PAINT_GAP_MS` 4000，`SITE_LEAVE_STABLE_MS` 1500，每个厂商抽查默认 10。自动重试那一次已经不在点击路径上。投注仍然没有。

## 诊断补充

这次只读。没有改源码，没有写开发库。三条失败用例在测试库上单独重跑，完整输出分别在：

- `/tmp/game-check-fail-1-mock-stop.log`
- `/tmp/game-check-fail-2-cancel-queued.log`
- `/tmp/game-check-fail-3-shelf-merge.log`

三条都仍然失败。下面按这次的完整断言说明。

### 三条失败用例

**本地 Mock 完成授权、目录预览、跳过和停止，并且不保存明文登录态。** 停在第 998 行。前面的 `byKey.mystery.checkStatus` 期望 `FAILED`，这次已经通过。下一句期望 `byKey.mystery.evidence` 包含「启动请求失败」。实际证据是：「失败阶段：加载期限。加载超时/待确认。还没有游戏主体已就绪的证据 已到单款 4 秒期限……状态码 404。失败请求 GET /games/mystery 404。」后面的 `retried === true` 和「启动请求失败」原因没有执行到。当前 `clickAndJudge` 不把 404 写成「启动请求失败」，也不设置 `evidenceDetail.retried`；404 仍留在证据里，结论按加载期限写成失败。这是测试还在要求已经从点击路径拿掉的自动重试文案，属于测试过时。

**取消排队中的任务后不会打开游戏。** 第 1081 行期望任务状态 `CANCELLED`，这次通过。第 1082 行期望 `hasLiveLogin` 为 false，实际为 true。第 1083 行「没有打开 `/games/lucky`」没有执行到。`cancelGameCheck` 对仍处于 `QUEUED` 的任务会写成 `CANCELLED`、`cancelRequested` 和 `finishedAt`，并调用 `noteBrowserStillOpen`，浏览器保持打开。同文件里「用户取消任务后浏览器仍然打开」要求的就是这个结果。所以「取消后浏览器必须关掉」是测试过时。这次用例自己没有调用 `processGameCheck`，失败点也不是游戏被点开。

排队中的取消如何保证不开游戏：`processGameCheck` 见到 `finishedAt` 立刻返回；认领条件同时要求状态仍是 `QUEUED`、`finishedAt` 为空、`cancelRequested` 为 false。持有者循环每 5 秒只取 `QUEUED` 且 `finishedAt` 为空的任务。取消先落库时，这三处都不会进入点击。

只读推演里的窗口：认领已经把状态改成 `RUNNING` 之后，取消只写 `cancelRequested`，不写 `finishedAt`。`runGameCheck` 在每款点击前查一次 `shouldCancel`，`clickAndJudge` 里下一次检查在 `locator.click` 之后。已经通过点击前检查的那一款仍会点开；后面的款会在下一轮点击前被跳过，记成「任务已停止，未启动」。`waitGap` 只在间隔开始时查一次取消，间隔本身不点游戏。因此漏洞限于「已经认领、并且当前这一款已经走过点击前检查」；纯排队、尚未认领的取消不会开游戏。

**查看全部和分页会合并去重，资金链接不进入，发现完成也不等于检查通过。** 停在第 1311 行。期望预览键包含 `partial-1`、`new-1`、`new-2`、`new-3`、`new-4`、`new-5`。实际只有前四个，缺第 2 页的 `new-4` 和 `new-5`。`selectCatalogLinks` 仍会把「下一页」放进队列，测试期望和这条选择逻辑一致。`openCatalog` 用 `sameCatalog` 只比较路径名，忽略查询串；第 1 页已经停在 `/casino/category/new` 时，`?page=2` 被当成已经打开并直接返回。第 2 页没有加载。这是代码缺陷，不是测试过时。

### 超过 500KB 的截图

`captureViewport` 先调用 `judgeGameScreenshot`，再看字节数。超过 500KB 时返回空路径和「截图过大，未保存。」，同时仍带上这次的 `judgment` 和原始 `bytes`。`samplePaint` 对非空字节继续做 `scanPng` 和 `paintIsMeaningful`。像素判定会做。落盘被跳过。超限时 `paint.path` 为空，超时分支里的 `readable` 只看路径是否存在，所以超限截图到期限时更容易落成「画面证据不足」，即便像素已经读过。

示教保存是另一条：`screenshotLargestSurface` 超过 500KB 就丢弃字节并记下未保存，那些字节不会再交给 `judgeGameScreenshot`。11 份示教快照里没有厂商代码 BG。按页面标题归类：Booming Games 4 份、BGaming 3 份、TADA 4 份。磁盘上的 `surface.png` 只有 2 个，都低于 500KB：Booming 的 `2026-11-07T10-08-34-057Z` 为 288128 字节，TADA 的 `2026-11-07T10-12-17-246Z` 为 152347 字节。其余 9 份的 `screenshotNote` 写明超过体积上限，没有文件可量。按这个记录估算：Booming 4 份里 3 份超限，BGaming 3 份全部超限，TADA 4 份里 3 份超限。

### 示教规则和 clickAndJudge

`clickAndJudge` 不查询 `GameParserRule`。`processGameCheck` 用 `activeObservedCriteria` 读出当前 `ACTIVE` 且 `basis` 为 `OBSERVED` 的规则，但传给 `runGameCheck` 的选择器仍是内置 `BUILTIN_PARSER.cardSelector`，`requireCanvas` 和 `requireTitle` 固定为 true。`vendorScope`、`ruleConfirmed` 只出现在入参类型上，函数体内没有读取。`requireCanvas` 和 `requireTitle` 只传给没有调用者的 `finishLegacy` 里的 `judgeEntry`。`batchBlockedReason` 固定返回空字符串。已保存规则会显示在规则版本和任务目录的 `ruleVersion`、`ruleLabel` 上。它不改变 `clickAndJudge` 的进入、失败或待确认结论。

### 旧摘要标为 legacy 的方案

开发库当前 `GameCheckItem` 共 18318 条。摘要以「待示教/待人工确认：已确认规则只适用于原来的厂商」开头的有 17868 条，状态都是 `NEEDS_HUMAN`。这次没有更新它们。

建议加一列可空布尔 `legacy`，默认 false，只新增列，不删行。另一次明确执行的回填把上述开头的 17868 条设为 true。报告、导出和统计的默认查询加 `legacy = false`；单任务报告同时给出「已隐藏的旧摘要条数」，需要时再用显式参数把它们算进来。续跑断点仍按游戏键，不靠这列决定是否重测。在回填之前，也可以先在 `presentCheckResults` 和 `tallyStoredResults` 里用同一条摘要开头过滤，这样默认统计立刻排除它们，仍然不写库。

### 最近一个任务

只统计 `createdAt` 最新的任务 `cmw6b7rc6002lfxguh0uchytg`。状态 `FAILED`，目录 `/casino`，记录时间 `2026-11-07T19:17:59.718Z`，上限 2000，条目 7。没有待确认，没有跳过。

| 厂商 | 通过 | 失败 | 待确认 | 跳过 |
| --- | --- | --- | --- | --- |
| SG | 3 | 2 | 0 | 0 |
| TADA | 1 | 1 | 0 | 0 |

失败原因按摘要开头归类。数字和游戏路径已去掉。

| 摘要开头 | 状态 | 条数 |
| --- | --- | --- |
| 进入失败 | 失败 | 2 |
| 加载超时/待确认 | 失败 | 1 |
