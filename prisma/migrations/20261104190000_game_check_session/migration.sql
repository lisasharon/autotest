ALTER TABLE "LoginGrant" ADD COLUMN "preview" JSONB;

ALTER TABLE "GameCheckTask" ADD COLUMN "resultKind" TEXT NOT NULL DEFAULT '';
ALTER TABLE "GameCheckTask" ADD COLUMN "ruleVersion" INTEGER NOT NULL DEFAULT 0;

ALTER TABLE "GameCheckItem" ADD COLUMN "network" JSONB;

CREATE TABLE "GameParserRule" (
    "id" TEXT NOT NULL,
    "projectId" TEXT NOT NULL,
    "environmentId" TEXT NOT NULL,
    "version" INTEGER NOT NULL,
    "status" TEXT NOT NULL,
    "cardSelector" TEXT NOT NULL,
    "errorText" TEXT NOT NULL DEFAULT '游戏打开失败',
    "readySelector" TEXT NOT NULL DEFAULT '[data-game-ready=''ok'']',
    "note" TEXT NOT NULL DEFAULT '',
    "createdById" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    CONSTRAINT "GameParserRule_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "GameParserRule_projectId_environmentId_version_key" ON "GameParserRule"("projectId", "environmentId", "version");
CREATE INDEX "GameParserRule_projectId_environmentId_status_idx" ON "GameParserRule"("projectId", "environmentId", "status");
CREATE INDEX "GameParserRule_createdById_idx" ON "GameParserRule"("createdById");

ALTER TABLE "GameParserRule" ADD CONSTRAINT "GameParserRule_projectId_fkey" FOREIGN KEY ("projectId") REFERENCES "Project"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "GameParserRule" ADD CONSTRAINT "GameParserRule_environmentId_fkey" FOREIGN KEY ("environmentId") REFERENCES "Environment"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "GameParserRule" ADD CONSTRAINT "GameParserRule_createdById_fkey" FOREIGN KEY ("createdById") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
