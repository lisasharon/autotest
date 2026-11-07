CREATE TYPE "AgentProvider" AS ENUM ('RULES', 'OPENAI', 'ANTHROPIC', 'OLLAMA');

CREATE TYPE "AgentTaskStatus" AS ENUM ('DRAFTING', 'AWAITING_CONFIRM', 'DONE', 'FAILED');

CREATE TABLE "AgentTask" (
  "id" TEXT NOT NULL,
  "projectId" TEXT NOT NULL,
  "environmentId" TEXT,
  "createdById" TEXT NOT NULL,
  "title" TEXT NOT NULL,
  "prompt" TEXT NOT NULL,
  "provider" "AgentProvider" NOT NULL,
  "modelName" TEXT NOT NULL,
  "modelLabel" TEXT NOT NULL,
  "baseUrl" TEXT NOT NULL DEFAULT '',
  "tools" JSONB NOT NULL DEFAULT '[]',
  "status" "AgentTaskStatus" NOT NULL DEFAULT 'DRAFTING',
  "summary" TEXT NOT NULL DEFAULT '',
  "questions" JSONB NOT NULL DEFAULT '[]',
  "draft" JSONB,
  "savedCaseIds" JSONB NOT NULL DEFAULT '[]',
  "errorMessage" TEXT,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "AgentTask_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "AgentEvent" (
  "id" TEXT NOT NULL,
  "taskId" TEXT NOT NULL,
  "kind" TEXT NOT NULL,
  "name" TEXT NOT NULL,
  "summary" TEXT NOT NULL,
  "status" TEXT NOT NULL,
  "durationMs" INTEGER,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "AgentEvent_pkey" PRIMARY KEY ("id")
);

CREATE INDEX "AgentTask_projectId_createdAt_idx" ON "AgentTask"("projectId", "createdAt");
CREATE INDEX "AgentTask_createdById_idx" ON "AgentTask"("createdById");
CREATE INDEX "AgentTask_status_idx" ON "AgentTask"("status");
CREATE INDEX "AgentEvent_taskId_createdAt_idx" ON "AgentEvent"("taskId", "createdAt");

ALTER TABLE "AgentTask" ADD CONSTRAINT "AgentTask_projectId_fkey" FOREIGN KEY ("projectId") REFERENCES "Project"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "AgentTask" ADD CONSTRAINT "AgentTask_environmentId_fkey" FOREIGN KEY ("environmentId") REFERENCES "Environment"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "AgentTask" ADD CONSTRAINT "AgentTask_createdById_fkey" FOREIGN KEY ("createdById") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "AgentEvent" ADD CONSTRAINT "AgentEvent_taskId_fkey" FOREIGN KEY ("taskId") REFERENCES "AgentTask"("id") ON DELETE CASCADE ON UPDATE CASCADE;
