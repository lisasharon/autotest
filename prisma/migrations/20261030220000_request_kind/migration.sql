-- CreateEnum
CREATE TYPE "RequestKind" AS ENUM ('REGULAR', 'GAME', 'MERCHANT');

-- AlterTable
ALTER TABLE "TestRequest" ADD COLUMN "kind" "RequestKind" NOT NULL DEFAULT 'REGULAR';

-- CreateIndex
CREATE INDEX "TestRequest_projectId_kind_idx" ON "TestRequest"("projectId", "kind");
