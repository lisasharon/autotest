CREATE TABLE "SportsBetRun" (
    "id" TEXT NOT NULL,
    "projectId" TEXT NOT NULL,
    "environmentId" TEXT NOT NULL,
    "startedById" TEXT NOT NULL,
    "grantId" TEXT NOT NULL,
    "status" "GameTaskStatus" NOT NULL DEFAULT 'QUEUED',
    "executionMode" TEXT NOT NULL DEFAULT 'MOCK',
    "selection" TEXT NOT NULL DEFAULT '',
    "ticketNo" TEXT NOT NULL DEFAULT '',
    "stake" TEXT NOT NULL DEFAULT '',
    "payout" TEXT NOT NULL DEFAULT '',
    "steps" JSONB,
    "summary" TEXT NOT NULL DEFAULT '',
    "errorMessage" TEXT,
    "startedAt" TIMESTAMP(3),
    "finishedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "SportsBetRun_pkey" PRIMARY KEY ("id")
);

CREATE INDEX "SportsBetRun_projectId_createdAt_idx" ON "SportsBetRun"("projectId", "createdAt");
CREATE INDEX "SportsBetRun_environmentId_idx" ON "SportsBetRun"("environmentId");
CREATE INDEX "SportsBetRun_startedById_idx" ON "SportsBetRun"("startedById");
CREATE INDEX "SportsBetRun_grantId_idx" ON "SportsBetRun"("grantId");

ALTER TABLE "SportsBetRun" ADD CONSTRAINT "SportsBetRun_projectId_fkey" FOREIGN KEY ("projectId") REFERENCES "Project"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "SportsBetRun" ADD CONSTRAINT "SportsBetRun_environmentId_fkey" FOREIGN KEY ("environmentId") REFERENCES "Environment"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "SportsBetRun" ADD CONSTRAINT "SportsBetRun_startedById_fkey" FOREIGN KEY ("startedById") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "SportsBetRun" ADD CONSTRAINT "SportsBetRun_grantId_fkey" FOREIGN KEY ("grantId") REFERENCES "LoginGrant"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
