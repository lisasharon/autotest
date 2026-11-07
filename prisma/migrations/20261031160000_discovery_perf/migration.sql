CREATE TYPE "FindingClass" AS ENUM ('OBSERVED_READ_CANDIDATE', 'OBSERVED_MUTATION', 'INFERRED', 'UNKNOWN', 'APPROVED_READ_ONLY');
CREATE TYPE "PerfKind" AS ENUM ('SMOKE', 'BASELINE', 'LOAD');
CREATE TYPE "PerfPhase" AS ENUM ('PLAN', 'QUEUED', 'RUNNING', 'PASSED', 'FAILED', 'CANCELLED', 'TIMEOUT');

CREATE TABLE "DiscoveryTask" (
  "id" TEXT NOT NULL,
  "projectId" TEXT NOT NULL,
  "environmentId" TEXT NOT NULL,
  "startedById" TEXT NOT NULL,
  "status" "RunStatus" NOT NULL DEFAULT 'QUEUED',
  "startPath" TEXT NOT NULL DEFAULT '/',
  "maxPages" INTEGER NOT NULL,
  "maxDepth" INTEGER NOT NULL,
  "maxDurationMs" INTEGER NOT NULL,
  "pagesVisited" INTEGER NOT NULL DEFAULT 0,
  "pagesSkipped" INTEGER NOT NULL DEFAULT 0,
  "requestCount" INTEGER NOT NULL DEFAULT 0,
  "summary" JSONB,
  "errorMessage" TEXT,
  "cancelRequested" BOOLEAN NOT NULL DEFAULT false,
  "startedAt" TIMESTAMP(3),
  "finishedAt" TIMESTAMP(3),
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "DiscoveryTask_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "DiscoveryPage" (
  "id" TEXT NOT NULL,
  "taskId" TEXT NOT NULL,
  "path" TEXT NOT NULL,
  "depth" INTEGER NOT NULL DEFAULT 0,
  "visited" BOOLEAN NOT NULL DEFAULT false,
  "reason" TEXT NOT NULL DEFAULT '',
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "DiscoveryPage_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "DiscoveryFinding" (
  "id" TEXT NOT NULL,
  "taskId" TEXT NOT NULL,
  "method" TEXT NOT NULL,
  "path" TEXT NOT NULL,
  "queryNames" JSONB NOT NULL,
  "sourcePage" TEXT NOT NULL DEFAULT '',
  "requestType" TEXT NOT NULL DEFAULT '',
  "contentType" TEXT NOT NULL DEFAULT '',
  "statusCode" INTEGER,
  "responseContentType" TEXT NOT NULL DEFAULT '',
  "durationMs" INTEGER,
  "schemaSummary" JSONB,
  "classification" "FindingClass" NOT NULL,
  "hostNote" TEXT NOT NULL DEFAULT '',
  "firstSeenAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "lastSeenAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "DiscoveryFinding_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "ReadCheckRun" (
  "id" TEXT NOT NULL,
  "projectId" TEXT NOT NULL,
  "environmentId" TEXT NOT NULL,
  "startedById" TEXT NOT NULL,
  "status" "RunStatus" NOT NULL DEFAULT 'QUEUED',
  "results" JSONB,
  "errorMessage" TEXT,
  "cancelRequested" BOOLEAN NOT NULL DEFAULT false,
  "startedAt" TIMESTAMP(3),
  "finishedAt" TIMESTAMP(3),
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "ReadCheckRun_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "PerfTask" (
  "id" TEXT NOT NULL,
  "projectId" TEXT NOT NULL,
  "environmentId" TEXT NOT NULL,
  "startedById" TEXT NOT NULL,
  "kind" "PerfKind" NOT NULL,
  "phase" "PerfPhase" NOT NULL DEFAULT 'PLAN',
  "targetPath" TEXT NOT NULL,
  "plan" JSONB NOT NULL,
  "summary" JSONB,
  "scriptVersion" TEXT NOT NULL DEFAULT 'k6-mvp-1',
  "stopReason" TEXT NOT NULL DEFAULT '',
  "errorMessage" TEXT,
  "cancelRequested" BOOLEAN NOT NULL DEFAULT false,
  "startedAt" TIMESTAMP(3),
  "finishedAt" TIMESTAMP(3),
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "PerfTask_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "DiscoveryFinding_taskId_method_path_classification_key" ON "DiscoveryFinding"("taskId", "method", "path", "classification");
CREATE INDEX "DiscoveryTask_projectId_createdAt_idx" ON "DiscoveryTask"("projectId", "createdAt");
CREATE INDEX "DiscoveryTask_environmentId_idx" ON "DiscoveryTask"("environmentId");
CREATE INDEX "DiscoveryTask_startedById_idx" ON "DiscoveryTask"("startedById");
CREATE INDEX "DiscoveryPage_taskId_idx" ON "DiscoveryPage"("taskId");
CREATE INDEX "DiscoveryFinding_taskId_classification_idx" ON "DiscoveryFinding"("taskId", "classification");
CREATE INDEX "ReadCheckRun_projectId_createdAt_idx" ON "ReadCheckRun"("projectId", "createdAt");
CREATE INDEX "ReadCheckRun_environmentId_idx" ON "ReadCheckRun"("environmentId");
CREATE INDEX "PerfTask_projectId_createdAt_idx" ON "PerfTask"("projectId", "createdAt");
CREATE INDEX "PerfTask_environmentId_phase_idx" ON "PerfTask"("environmentId", "phase");
CREATE INDEX "PerfTask_startedById_idx" ON "PerfTask"("startedById");

ALTER TABLE "DiscoveryTask" ADD CONSTRAINT "DiscoveryTask_projectId_fkey" FOREIGN KEY ("projectId") REFERENCES "Project"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "DiscoveryTask" ADD CONSTRAINT "DiscoveryTask_environmentId_fkey" FOREIGN KEY ("environmentId") REFERENCES "Environment"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "DiscoveryTask" ADD CONSTRAINT "DiscoveryTask_startedById_fkey" FOREIGN KEY ("startedById") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "DiscoveryPage" ADD CONSTRAINT "DiscoveryPage_taskId_fkey" FOREIGN KEY ("taskId") REFERENCES "DiscoveryTask"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "DiscoveryFinding" ADD CONSTRAINT "DiscoveryFinding_taskId_fkey" FOREIGN KEY ("taskId") REFERENCES "DiscoveryTask"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "ReadCheckRun" ADD CONSTRAINT "ReadCheckRun_projectId_fkey" FOREIGN KEY ("projectId") REFERENCES "Project"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "ReadCheckRun" ADD CONSTRAINT "ReadCheckRun_environmentId_fkey" FOREIGN KEY ("environmentId") REFERENCES "Environment"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "ReadCheckRun" ADD CONSTRAINT "ReadCheckRun_startedById_fkey" FOREIGN KEY ("startedById") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "PerfTask" ADD CONSTRAINT "PerfTask_projectId_fkey" FOREIGN KEY ("projectId") REFERENCES "Project"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "PerfTask" ADD CONSTRAINT "PerfTask_environmentId_fkey" FOREIGN KEY ("environmentId") REFERENCES "Environment"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "PerfTask" ADD CONSTRAINT "PerfTask_startedById_fkey" FOREIGN KEY ("startedById") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
