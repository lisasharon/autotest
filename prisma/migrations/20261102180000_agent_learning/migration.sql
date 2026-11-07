CREATE TYPE "AgentFeedbackDecision" AS ENUM ('ACCEPTED', 'REVISED', 'REJECTED');
CREATE TYPE "KnowledgeKind" AS ENUM ('TERM', 'RULE', 'CONVENTION', 'BOUNDARY', 'CASE_STYLE', 'ENVIRONMENT', 'LIMIT');
CREATE TYPE "KnowledgeStatus" AS ENUM ('ACTIVE', 'SUGGESTED');
CREATE TYPE "PromptVersionStatus" AS ENUM ('PUBLISHED', 'RETIRED');
CREATE TYPE "PromptSuggestionStatus" AS ENUM ('PENDING', 'APPLIED', 'DISMISSED');

ALTER TABLE "AgentTask" ADD COLUMN "promptVersion" INTEGER NOT NULL DEFAULT 1;

CREATE TABLE "AgentCaseFeedback" (
  "id" TEXT NOT NULL,
  "projectId" TEXT NOT NULL,
  "taskId" TEXT NOT NULL,
  "caseIndex" INTEGER NOT NULL,
  "caseTitle" TEXT NOT NULL,
  "decision" "AgentFeedbackDecision" NOT NULL,
  "reason" TEXT NOT NULL DEFAULT '',
  "revision" TEXT NOT NULL DEFAULT '',
  "provider" "AgentProvider" NOT NULL,
  "modelName" TEXT NOT NULL,
  "modelLabel" TEXT NOT NULL,
  "promptVersion" INTEGER NOT NULL,
  "userId" TEXT NOT NULL,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "AgentCaseFeedback_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "ProjectKnowledge" (
  "id" TEXT NOT NULL,
  "projectId" TEXT NOT NULL,
  "kind" "KnowledgeKind" NOT NULL,
  "title" TEXT NOT NULL,
  "body" TEXT NOT NULL,
  "status" "KnowledgeStatus" NOT NULL DEFAULT 'ACTIVE',
  "createdById" TEXT NOT NULL,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "ProjectKnowledge_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "AgentPromptVersion" (
  "id" TEXT NOT NULL,
  "version" INTEGER NOT NULL,
  "body" TEXT NOT NULL,
  "note" TEXT NOT NULL DEFAULT '',
  "status" "PromptVersionStatus" NOT NULL,
  "createdById" TEXT,
  "publishedAt" TIMESTAMP(3),
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "AgentPromptVersion_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "AgentPromptSuggestion" (
  "id" TEXT NOT NULL,
  "projectId" TEXT,
  "baseVersion" INTEGER NOT NULL,
  "body" TEXT NOT NULL,
  "note" TEXT NOT NULL DEFAULT '',
  "status" "PromptSuggestionStatus" NOT NULL DEFAULT 'PENDING',
  "createdById" TEXT NOT NULL,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "AgentPromptSuggestion_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "AgentCaseFeedback_taskId_caseIndex_key" ON "AgentCaseFeedback"("taskId", "caseIndex");
CREATE INDEX "AgentCaseFeedback_projectId_createdAt_idx" ON "AgentCaseFeedback"("projectId", "createdAt");
CREATE INDEX "AgentCaseFeedback_userId_idx" ON "AgentCaseFeedback"("userId");
CREATE INDEX "ProjectKnowledge_projectId_status_updatedAt_idx" ON "ProjectKnowledge"("projectId", "status", "updatedAt");
CREATE INDEX "ProjectKnowledge_createdById_idx" ON "ProjectKnowledge"("createdById");
CREATE UNIQUE INDEX "AgentPromptVersion_version_key" ON "AgentPromptVersion"("version");
CREATE INDEX "AgentPromptVersion_status_idx" ON "AgentPromptVersion"("status");
CREATE INDEX "AgentPromptSuggestion_status_createdAt_idx" ON "AgentPromptSuggestion"("status", "createdAt");
CREATE INDEX "AgentPromptSuggestion_createdById_idx" ON "AgentPromptSuggestion"("createdById");

ALTER TABLE "AgentCaseFeedback" ADD CONSTRAINT "AgentCaseFeedback_projectId_fkey" FOREIGN KEY ("projectId") REFERENCES "Project"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "AgentCaseFeedback" ADD CONSTRAINT "AgentCaseFeedback_taskId_fkey" FOREIGN KEY ("taskId") REFERENCES "AgentTask"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "AgentCaseFeedback" ADD CONSTRAINT "AgentCaseFeedback_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "ProjectKnowledge" ADD CONSTRAINT "ProjectKnowledge_projectId_fkey" FOREIGN KEY ("projectId") REFERENCES "Project"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "ProjectKnowledge" ADD CONSTRAINT "ProjectKnowledge_createdById_fkey" FOREIGN KEY ("createdById") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "AgentPromptVersion" ADD CONSTRAINT "AgentPromptVersion_createdById_fkey" FOREIGN KEY ("createdById") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "AgentPromptSuggestion" ADD CONSTRAINT "AgentPromptSuggestion_projectId_fkey" FOREIGN KEY ("projectId") REFERENCES "Project"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "AgentPromptSuggestion" ADD CONSTRAINT "AgentPromptSuggestion_createdById_fkey" FOREIGN KEY ("createdById") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

INSERT INTO "AgentPromptVersion" ("id", "version", "body", "note", "status", "publishedAt", "createdAt", "updatedAt")
VALUES (
  'prompt-version-1',
  1,
  $prompt$你是测试设计助手，只输出一个 JSON 对象，不要输出 Markdown。字段为 summary、questions、cases。cases 每项包含 title、module、type、priority、precondition、steps、expectedResult、attention。type 只能是 API 或 MANUAL。API 还必须给出 method 和以 / 开头的相对 path，不能写完整网址。不要编造接口地址、账号、密码、Token 或生产环境操作。信息不足时把问题写入 questions，不要用猜测填成已确认事实。$prompt$,
  '初始版本，与现有生成提示词一致。',
  'PUBLISHED',
  CURRENT_TIMESTAMP,
  CURRENT_TIMESTAMP,
  CURRENT_TIMESTAMP
);
