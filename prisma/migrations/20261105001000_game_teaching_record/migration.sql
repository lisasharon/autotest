CREATE TABLE "GameTeachingRecord" (
    "id" TEXT NOT NULL,
    "projectId" TEXT NOT NULL,
    "environmentId" TEXT NOT NULL,
    "grantId" TEXT,
    "userId" TEXT NOT NULL,
    "startedAt" TIMESTAMP(3) NOT NULL,
    "finishedAt" TIMESTAMP(3) NOT NULL,
    "outcome" TEXT NOT NULL,
    "reason" TEXT NOT NULL DEFAULT '',
    "clickCount" INTEGER NOT NULL DEFAULT 0,
    "pageChangeCount" INTEGER NOT NULL DEFAULT 0,
    "requestCount" INTEGER NOT NULL DEFAULT 0,
    "hasContainer" BOOLEAN NOT NULL DEFAULT false,
    "hasLoadSignal" BOOLEAN NOT NULL DEFAULT false,
    "hasSuccess" BOOLEAN NOT NULL DEFAULT false,
    "hasFailure" BOOLEAN NOT NULL DEFAULT false,
    "summary" JSONB,
    "candidate" JSONB,
    "match" JSONB,
    "discardedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "GameTeachingRecord_pkey" PRIMARY KEY ("id")
);

CREATE INDEX "GameTeachingRecord_projectId_environmentId_finishedAt_idx" ON "GameTeachingRecord"("projectId", "environmentId", "finishedAt");
CREATE INDEX "GameTeachingRecord_grantId_idx" ON "GameTeachingRecord"("grantId");
CREATE INDEX "GameTeachingRecord_userId_idx" ON "GameTeachingRecord"("userId");

ALTER TABLE "GameTeachingRecord" ADD CONSTRAINT "GameTeachingRecord_projectId_fkey" FOREIGN KEY ("projectId") REFERENCES "Project"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "GameTeachingRecord" ADD CONSTRAINT "GameTeachingRecord_environmentId_fkey" FOREIGN KEY ("environmentId") REFERENCES "Environment"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "GameTeachingRecord" ADD CONSTRAINT "GameTeachingRecord_grantId_fkey" FOREIGN KEY ("grantId") REFERENCES "LoginGrant"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "GameTeachingRecord" ADD CONSTRAINT "GameTeachingRecord_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
