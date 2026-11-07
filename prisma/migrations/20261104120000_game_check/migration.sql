CREATE TYPE "LoginGrantStatus" AS ENUM ('PENDING', 'AUTHORIZED', 'REVOKED', 'EXPIRED');
CREATE TYPE "GameCatalogStatus" AS ENUM ('OPEN', 'MAINTENANCE', 'CLOSED', 'UNKNOWN');
CREATE TYPE "GameCheckItemStatus" AS ENUM ('PASSED', 'FAILED', 'SKIPPED', 'NEEDS_HUMAN');
CREATE TYPE "GameTaskStatus" AS ENUM ('QUEUED', 'RUNNING', 'PASSED', 'FAILED', 'CANCELLED', 'TIMEOUT', 'NEEDS_HUMAN');
CREATE TYPE "GameCheckStop" AS ENUM ('NONE', 'AUTH', 'CHALLENGE', 'CROSS_ORIGIN', 'CANCEL');

CREATE TABLE "LoginGrant" (
  "id" TEXT NOT NULL,
  "projectId" TEXT NOT NULL,
  "environmentId" TEXT NOT NULL,
  "userId" TEXT NOT NULL,
  "status" "LoginGrantStatus" NOT NULL DEFAULT 'PENDING',
  "origin" TEXT NOT NULL,
  "storageEnc" TEXT,
  "expiresAt" TIMESTAMP(3),
  "authorizedAt" TIMESTAMP(3),
  "revokedAt" TIMESTAMP(3),
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "LoginGrant_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "GameCheckTask" (
  "id" TEXT NOT NULL,
  "projectId" TEXT NOT NULL,
  "environmentId" TEXT NOT NULL,
  "startedById" TEXT NOT NULL,
  "grantId" TEXT NOT NULL,
  "maxGames" INTEGER NOT NULL,
  "status" "GameTaskStatus" NOT NULL DEFAULT 'QUEUED',
  "executionMode" TEXT NOT NULL DEFAULT 'MOCK',
  "catalog" JSONB,
  "stopKind" "GameCheckStop" NOT NULL DEFAULT 'NONE',
  "errorMessage" TEXT,
  "cancelRequested" BOOLEAN NOT NULL DEFAULT false,
  "startedAt" TIMESTAMP(3),
  "finishedAt" TIMESTAMP(3),
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "GameCheckTask_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "GameCheckItem" (
  "id" TEXT NOT NULL,
  "taskId" TEXT NOT NULL,
  "name" TEXT NOT NULL,
  "gameKey" TEXT NOT NULL DEFAULT '',
  "vendor" TEXT NOT NULL DEFAULT '',
  "catalogStatus" "GameCatalogStatus" NOT NULL,
  "statusText" TEXT NOT NULL DEFAULT '',
  "source" TEXT NOT NULL DEFAULT '页面目录',
  "checkStatus" "GameCheckItemStatus" NOT NULL,
  "durationMs" INTEGER,
  "summary" TEXT NOT NULL DEFAULT '',
  "skipReason" TEXT NOT NULL DEFAULT '',
  "stopKind" "GameCheckStop" NOT NULL DEFAULT 'NONE',
  "screenshotPath" TEXT NOT NULL DEFAULT '',
  "discoveredAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "GameCheckItem_pkey" PRIMARY KEY ("id")
);

CREATE INDEX "LoginGrant_projectId_environmentId_userId_idx" ON "LoginGrant"("projectId", "environmentId", "userId");
CREATE INDEX "LoginGrant_userId_status_idx" ON "LoginGrant"("userId", "status");
CREATE INDEX "GameCheckTask_projectId_createdAt_idx" ON "GameCheckTask"("projectId", "createdAt");
CREATE INDEX "GameCheckTask_environmentId_idx" ON "GameCheckTask"("environmentId");
CREATE INDEX "GameCheckTask_startedById_idx" ON "GameCheckTask"("startedById");
CREATE INDEX "GameCheckTask_grantId_idx" ON "GameCheckTask"("grantId");
CREATE INDEX "GameCheckItem_taskId_createdAt_idx" ON "GameCheckItem"("taskId", "createdAt");

ALTER TABLE "LoginGrant" ADD CONSTRAINT "LoginGrant_projectId_fkey" FOREIGN KEY ("projectId") REFERENCES "Project"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "LoginGrant" ADD CONSTRAINT "LoginGrant_environmentId_fkey" FOREIGN KEY ("environmentId") REFERENCES "Environment"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "LoginGrant" ADD CONSTRAINT "LoginGrant_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "GameCheckTask" ADD CONSTRAINT "GameCheckTask_projectId_fkey" FOREIGN KEY ("projectId") REFERENCES "Project"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "GameCheckTask" ADD CONSTRAINT "GameCheckTask_environmentId_fkey" FOREIGN KEY ("environmentId") REFERENCES "Environment"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "GameCheckTask" ADD CONSTRAINT "GameCheckTask_startedById_fkey" FOREIGN KEY ("startedById") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "GameCheckTask" ADD CONSTRAINT "GameCheckTask_grantId_fkey" FOREIGN KEY ("grantId") REFERENCES "LoginGrant"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "GameCheckItem" ADD CONSTRAINT "GameCheckItem_taskId_fkey" FOREIGN KEY ("taskId") REFERENCES "GameCheckTask"("id") ON DELETE CASCADE ON UPDATE CASCADE;
