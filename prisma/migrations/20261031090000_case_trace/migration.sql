ALTER TABLE "TestCase" ADD COLUMN "originKey" TEXT;
ALTER TABLE "TestCase" ADD COLUMN "trace" JSONB;
CREATE UNIQUE INDEX "TestCase_projectId_originKey_key" ON "TestCase"("projectId", "originKey");

ALTER TABLE "AnalysisSnapshot" ADD COLUMN "clientKey" TEXT;
CREATE UNIQUE INDEX "AnalysisSnapshot_projectId_clientKey_key" ON "AnalysisSnapshot"("projectId", "clientKey");
