CREATE TABLE "SportsParlayRun" (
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
    "legs" INTEGER NOT NULL DEFAULT 0,
    "steps" JSONB,
    "summary" TEXT NOT NULL DEFAULT '',
    "errorMessage" TEXT,
    "startedAt" TIMESTAMP(3),
    "finishedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "SportsParlayRun_pkey" PRIMARY KEY ("id")
);

CREATE INDEX "SportsParlayRun_projectId_createdAt_idx" ON "SportsParlayRun"("projectId", "createdAt");
CREATE INDEX "SportsParlayRun_environmentId_idx" ON "SportsParlayRun"("environmentId");
CREATE INDEX "SportsParlayRun_startedById_idx" ON "SportsParlayRun"("startedById");
CREATE INDEX "SportsParlayRun_grantId_idx" ON "SportsParlayRun"("grantId");

ALTER TABLE "SportsParlayRun" ADD CONSTRAINT "SportsParlayRun_projectId_fkey" FOREIGN KEY ("projectId") REFERENCES "Project"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "SportsParlayRun" ADD CONSTRAINT "SportsParlayRun_environmentId_fkey" FOREIGN KEY ("environmentId") REFERENCES "Environment"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "SportsParlayRun" ADD CONSTRAINT "SportsParlayRun_startedById_fkey" FOREIGN KEY ("startedById") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "SportsParlayRun" ADD CONSTRAINT "SportsParlayRun_grantId_fkey" FOREIGN KEY ("grantId") REFERENCES "LoginGrant"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
