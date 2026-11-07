-- CreateEnum
CREATE TYPE "RunSource" AS ENUM ('REQUEST', 'AUTOMATION');

-- AlterTable
ALTER TABLE "Environment" ADD COLUMN "variablesEnc" TEXT;
ALTER TABLE "Environment" ADD COLUMN "automationEnabled" BOOLEAN NOT NULL DEFAULT false;

ALTER TABLE "TestRun" ALTER COLUMN "testRequestId" DROP NOT NULL;
ALTER TABLE "TestRun" ADD COLUMN "source" "RunSource" NOT NULL DEFAULT 'REQUEST';
ALTER TABLE "TestRun" ADD COLUMN "title" TEXT NOT NULL DEFAULT '';

ALTER TABLE "CaseResult" ADD COLUMN "statusCode" INTEGER;
ALTER TABLE "CaseResult" ADD COLUMN "assertions" JSONB;

-- CreateTable
CREATE TABLE "AllowedBaseUrl" (
    "id" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "baseUrl" TEXT NOT NULL,
    "enabled" BOOLEAN NOT NULL DEFAULT false,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "AllowedBaseUrl_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "AllowedBaseUrl_baseUrl_key" ON "AllowedBaseUrl"("baseUrl");
CREATE INDEX "AllowedBaseUrl_enabled_idx" ON "AllowedBaseUrl"("enabled");
CREATE INDEX "TestRun_source_createdAt_idx" ON "TestRun"("source", "createdAt");
