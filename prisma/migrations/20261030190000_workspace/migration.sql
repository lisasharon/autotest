-- AlterEnum
ALTER TYPE "RequestStatus" ADD VALUE 'RELEASED';
ALTER TYPE "RequestStatus" ADD VALUE 'REJECTED';

-- CreateEnum
CREATE TYPE "RuleCategory" AS ENUM ('API', 'UI', 'PERFORMANCE');

-- CreateTable
CREATE TABLE "CoverageRule" (
    "id" TEXT NOT NULL,
    "category" "RuleCategory" NOT NULL,
    "sortOrder" INTEGER NOT NULL,
    "ruleKey" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "meaning" TEXT NOT NULL,
    "scenario" TEXT NOT NULL DEFAULT '',
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "CoverageRule_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "CoverageRule_ruleKey_key" ON "CoverageRule"("ruleKey");
CREATE INDEX "CoverageRule_category_sortOrder_idx" ON "CoverageRule"("category", "sortOrder");

INSERT INTO "CoverageRule" ("id", "category", "sortOrder", "ruleKey", "name", "meaning", "scenario", "updatedAt")
VALUES
  ('rule-api-happy-path', 'API', 1, 'happy_path', '正常路径', '正常参数、正常账号、正常前置数据下，请求应返回预期成功结果。', '每条接口用例的主成功路径', CURRENT_TIMESTAMP),
  ('rule-api-auth-fail', 'API', 2, 'auth_fail', '鉴权失败', '未登录、令牌过期或无权限用户访问时，应返回 401/403 或明确的业务错误，不能返回受保护数据。', '需要登录或特定角色的接口', CURRENT_TIMESTAMP),
  ('rule-api-param-required', 'API', 3, 'param_required', '必填参数缺失', '必填字段缺失时，接口返回 400 或明确错误码，不进入后续业务写入。', '有必填字段的写接口', CURRENT_TIMESTAMP),
  ('rule-api-param-type', 'API', 4, 'param_type', '参数类型错误', '字段类型错误（字符串给数值、布尔给字符串等）时，能被识别并返回明确错误。', '有类型约束的请求体或查询参数', CURRENT_TIMESTAMP),
  ('rule-api-param-boundary', 'API', 5, 'param_boundary', '参数长度与范围边界', '字段超长、越界，或取 0 与临界值时，返回 400 或符合约定的边界结果。', '有长度、数量或数值范围的字段', CURRENT_TIMESTAMP),
  ('rule-api-param-injection', 'API', 6, 'param_injection', '参数注入与特殊字符', '含单双引号、SQL 注入片段、脚本标签或换行时，不执行非预期语句，也不破坏响应格式。', '会入库或拼进查询的文本字段', CURRENT_TIMESTAMP),
  ('rule-api-idempotency', 'API', 7, 'idempotency', '幂等', '相同请求（含 request_id 或 trace_id）重复调用时，副作用只发生一次。', '创建、支付、状态变更类接口', CURRENT_TIMESTAMP),
  ('rule-api-concurrent', 'API', 8, 'concurrent', '并发', '同一资源被并发修改时，最终状态一致，不出现重复扣减或覆盖丢失。', '库存、余额、状态机', CURRENT_TIMESTAMP),
  ('rule-api-rate-limit', 'API', 9, 'rate_limit', '限流与熔断', '超频调用返回 429 或熔断响应，恢复后能继续调用。', '对外或高频接口', CURRENT_TIMESTAMP),
  ('rule-ui-main-flow', 'UI', 1, 'ui_main_flow', '主流程可完成', '从入口到成功结果的主路径可以走完，关键按钮和校验可见。', '页面级功能的冒烟', CURRENT_TIMESTAMP),
  ('rule-ui-empty-error', 'UI', 2, 'ui_empty_error', '空态与错误态', '无数据、无权限和请求失败时有明确说明，不能只显示空白。', '列表、详情和表单页', CURRENT_TIMESTAMP),
  ('rule-ui-permission', 'UI', 3, 'ui_permission', '权限可见性', '无权限的操作不可用，且直接访问地址时由服务端拒绝。', '按角色区分的页面', CURRENT_TIMESTAMP),
  ('rule-ui-reload', 'UI', 4, 'ui_reload', '刷新后状态保持', '提交或筛选后刷新，结果与服务端数据一致，不依赖仅存在于内存的状态。', '列表筛选和详情页', CURRENT_TIMESTAMP),
  ('rule-perf-baseline', 'PERFORMANCE', 1, 'perf_baseline', '基线时延', '约定并发下接口或页面的响应时间不超过基线。', '核心查询和提交接口', CURRENT_TIMESTAMP),
  ('rule-perf-error-rate', 'PERFORMANCE', 2, 'perf_error_rate', '错误率', '压测期间 5xx 和超时占比不超过约定阈值。', '容量验证', CURRENT_TIMESTAMP),
  ('rule-perf-recovery', 'PERFORMANCE', 3, 'perf_recovery', '压力恢复', '停止施压后，服务能恢复到可接受的响应时间，没有持续积压。', '施压任务结束之后', CURRENT_TIMESTAMP)
ON CONFLICT ("ruleKey") DO NOTHING;
